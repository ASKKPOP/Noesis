//! MCP connectors (D-MIND-13), the running half: one process per server in `NOUS_HOME/mcp.json`, JSON-RPC over
//! stdio, `ToolSearch`, the gate and the journal. The rules are `noesis_brain::mcp` (pure).
//!
//! - A server process gets an EMPTY environment plus PATH, HOME, LANG, UV_CACHE_DIR and only the variables its
//!   own `env` names (so never the Brain's model key or another connector's secrets — P-MCP-05).
//! - It runs in its own process group, killed when the Brain drops it.
//! - Whatever it does, it can only fail one call or go down; a down server is tried again after a capped,
//!   doubling wait (P-MCP-02).
//!
//! Entry points: `McpHub::unstarted` + `bring_up_all` (the running Brain, `connectors.rs`) or `start`,
//! `prompt_section`, `search` (the `ToolSearch` tool), `call` (`mcp__<server>__<tool>`), `report`,
//! `close`. A `Conversation` holds what a tool loop found.

use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex as StdMutex, MutexGuard};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use noesis_brain::json::{dumps_compact, Value};
use noesis_brain::mcp::{self, Server, Tool};
use sha2::{Digest, Sha256};
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::process::{Child, ChildStdin, ChildStdout};
use tokio::sync::Mutex;

pub const START_TIMEOUT: Duration = Duration::from_secs(20);
pub const CALL_TIMEOUT: Duration = Duration::from_secs(60);
pub const LINE_MAX: u64 = 1_000_000;
const PASS_THROUGH: [&str; 4] = ["PATH", "HOME", "LANG", "UV_CACHE_DIR"];

struct Conn {
    child: Child,
    /// The process group, kept: `child.id()` is gone once the process has been waited for.
    group: Option<u32>,
    stdin: ChildStdin,
    stdout: BufReader<ChildStdout>,
    next_id: i64,
}

impl Drop for Conn {
    fn drop(&mut self) {
        if let Some(pid) = self.group {
            // SAFETY: only sends a signal to the server's own process group.
            unsafe {
                libc::killpg(pid as i32, libc::SIGKILL);
            }
        }
    }
}

impl Conn {
    async fn send(&mut self, line: &str) -> Result<(), String> {
        self.stdin.write_all(format!("{line}\n").as_bytes()).await.map_err(|e| format!("write: {e}"))?;
        self.stdin.flush().await.map_err(|e| format!("write: {e}"))
    }

    /// Read lines until the reply to `id`. A line over 1 MB, end of output or a timeout fails.
    async fn reply(&mut self, id: i64, timeout: Duration) -> Result<Value, String> {
        let deadline = Instant::now() + timeout;
        loop {
            let mut buf = Vec::new();
            let left = deadline.saturating_duration_since(Instant::now());
            let n = tokio::time::timeout(left, (&mut self.stdout).take(LINE_MAX + 1).read_until(b'\n', &mut buf))
                .await.map_err(|_| "the connector did not answer in time".to_string())?
                .map_err(|e| format!("read: {e}"))?;
            if n == 0 {
                return Err("the connector stopped".into());
            }
            if buf.len() as u64 > LINE_MAX {
                return Err("the connector's reply is over 1 MB".into());
            }
            let line = String::from_utf8_lossy(&buf);
            if let Some(r) = mcp::reply_for(line.trim_end(), id) {
                return r;
            }
        }
    }

    async fn request(&mut self, build: impl FnOnce(i64) -> String, timeout: Duration) -> Result<Value, String> {
        self.next_id += 1;
        let id = self.next_id;
        self.send(&build(id)).await?;
        self.reply(id, timeout).await
    }
}

fn program(server: &Server, uv: Option<&str>) -> (String, Vec<String>) {
    if server.command == "uvx" {
        if let Some(uv) = uv {
            let mut args = vec!["tool".to_string(), "run".to_string()];
            args.extend(server.args.iter().cloned());
            return (uv.to_string(), args);
        }
    }
    (server.command.clone(), server.args.clone())
}

/// The environment a server process starts with (P-MCP-05).
pub fn server_env(server: &Server, inherited: &dyn Fn(&str) -> Option<String>) -> Vec<(String, String)> {
    let mut env: Vec<(String, String)> = PASS_THROUGH.iter()
        .filter_map(|k| inherited(k).map(|v| (k.to_string(), v))).collect();
    for (k, v) in &server.env {
        env.retain(|(e, _)| e != k);
        env.push((k.clone(), v.clone()));
    }
    env
}

/// How long a server may take to start (initialize + tools/list, each) and to answer a call.
#[derive(Debug, Clone, Copy)]
pub struct Timeouts {
    pub start: Duration,
    pub call: Duration,
}

impl Default for Timeouts {
    fn default() -> Self {
        Timeouts { start: START_TIMEOUT, call: CALL_TIMEOUT }
    }
}

async fn connect(server: &Server, home: &Path, uv: Option<&str>, start: Duration)
                 -> Result<(Conn, Vec<Tool>, Option<String>), String> {
    let (prog, args) = program(server, uv);
    let mut cmd = tokio::process::Command::new(&prog);
    cmd.args(&args).current_dir(home).env_clear().process_group(0).kill_on_drop(true)
        .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
    for (k, v) in server_env(server, &|k| std::env::var(k).ok()) {
        cmd.env(k, v);
    }
    let mut child = cmd.spawn().map_err(|e| format!("could not start {prog}: {e}"))?;
    let (stdin, stdout, stderr) = (child.stdin.take().unwrap(), child.stdout.take().unwrap(), child.stderr.take().unwrap());
    let name = server.name.clone();
    tokio::spawn(async move {
        // stderr is drained (a full pipe would block the server) and dropped, but for the built-in tools
        // connector's own note on why run_code is on or off (P-TOOLNOTE-02)
        let mut r = BufReader::new(stderr);
        let mut sink = Vec::new();
        while r.read_until(b'\n', &mut sink).await.map(|n| n > 0).unwrap_or(false) {
            if let Some(note) = mcp::stderr_note(&name, &String::from_utf8_lossy(&sink)) {
                eprintln!("[Brain] {note}");
            }
            sink.clear();
        }
    });
    let group = child.id();
    let mut conn = Conn { child, group, stdin, stdout: BufReader::new(stdout), next_id: 0 };
    let init = conn.request(mcp::initialize, start).await?;
    conn.send(&mcp::initialized()).await?;
    let listed = conn.request(mcp::list_tools, start).await?;
    let tools = mcp::tools(&server.name, &listed);
    let instructions = if server.instructions { mcp::instructions(&init) } else { None };
    Ok((conn, tools, instructions))
}

struct State {
    conn: Option<Conn>,
    backoff: u64,
    retry_at: Option<Instant>,
    last_error: Option<String>,
}

/// What others may read of a server without waiting for a start or a call to end.
#[derive(Default, Clone)]
struct Shown {
    up: bool,
    tools: Vec<Tool>,
    instructions: Option<String>,
}

struct Slot {
    spec: Server,
    state: Mutex<State>,
    shown: StdMutex<Shown>,
}

impl Slot {
    fn shown(&self) -> MutexGuard<'_, Shown> {
        self.shown.lock().unwrap_or_else(|p| p.into_inner())
    }
}

/// What one tool loop has found with `ToolSearch` (P-MCP-03).
#[derive(Debug, Default, Clone)]
pub struct Conversation {
    found: HashSet<String>,
}

impl Conversation {
    /// A conversation in which these tools are already found: for a first-party connector whose tools
    /// are listed to the model up front (built-in, not deferred — the tool cycle's `noesis-tools`).
    pub fn with_tools(names: impl IntoIterator<Item = String>) -> Conversation {
        Conversation { found: names.into_iter().collect() }
    }
}

pub struct McpHub {
    slots: Vec<Slot>,
    home: PathBuf,
    uv: Option<String>,
    journal: Option<PathBuf>,
    timeouts: Timeouts,
    /// Set by `close`: nothing is started again.
    closed: AtomicBool,
}

fn sha(text: &str) -> String {
    Sha256::digest(text.as_bytes()).iter().map(|b| format!("{b:02x}")).collect()
}

fn now() -> f64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs_f64()).unwrap_or(0.0)
}

impl McpHub {
    /// Read `NOUS_HOME/mcp.json` and start its servers. None when there is no valid server (P-MCP-01).
    /// `uv` is the Mac app's own uv (`NOUS_UV`); `secret` reads `NOUS_SECRET_*`.
    pub async fn start(home: &Path, data_dir: Option<&Path>, uv: Option<String>,
                       secret: &dyn Fn(&str) -> Option<String>) -> Option<McpHub> {
        Self::start_with(home, data_dir, uv, secret, Timeouts::default()).await
    }

    pub async fn start_with(home: &Path, data_dir: Option<&Path>, uv: Option<String>,
                            secret: &dyn Fn(&str) -> Option<String>, timeouts: Timeouts) -> Option<McpHub> {
        let text = std::fs::read_to_string(home.join("mcp.json")).ok()?;
        Self::start_servers(mcp::parse(&text, secret), home, data_dir, uv, timeouts).await
    }

    /// Start the given servers (none: no hub), one after another, and wait for them.
    pub async fn start_servers(servers: Vec<Server>, home: &Path, data_dir: Option<&Path>, uv: Option<String>,
                               timeouts: Timeouts) -> Option<McpHub> {
        let hub = Self::unstarted(servers, home, data_dir, uv, timeouts)?;
        for slot in &hub.slots {
            hub.bring_up(slot, &mut *slot.state.lock().await).await;
        }
        Some(hub)
    }

    /// The hub of these servers with none started yet (none: no hub).
    pub fn unstarted(servers: Vec<Server>, home: &Path, data_dir: Option<&Path>, uv: Option<String>,
                     timeouts: Timeouts) -> Option<McpHub> {
        if servers.is_empty() {
            return None;
        }
        Some(McpHub {
            slots: servers.into_iter().map(|spec| Slot { spec, state: Mutex::new(State {
                conn: None, backoff: 0, retry_at: None, last_error: None,
            }), shown: StdMutex::new(Shown::default()) }).collect(),
            home: home.to_path_buf(),
            uv,
            journal: data_dir.map(|d| d.join("mcp-journal.jsonl")),
            timeouts,
            closed: AtomicBool::new(false),
        })
    }

    /// Start every server at once, so a slow one holds up no other.
    pub async fn bring_up_all(self: &Arc<Self>) {
        let mut set = tokio::task::JoinSet::new();
        for i in 0..self.slots.len() {
            let hub = self.clone();
            set.spawn(async move {
                let slot = &hub.slots[i];
                let mut st = slot.state.lock().await;
                if st.conn.is_none() {
                    hub.bring_up(slot, &mut st).await;
                }
            });
        }
        while set.join_next().await.is_some() {}
    }

    async fn bring_up(&self, slot: &Slot, st: &mut State) {
        if self.closed.load(Ordering::SeqCst) {
            return;
        }
        match connect(&slot.spec, &self.home, self.uv.as_deref(), self.timeouts.start).await {
            Ok((conn, tools, instructions)) => {
                // the server's name only: what a server says may hold its keys (P-MCP-05)
                eprintln!("[Brain] connector {}: running, {} tool(s)", slot.spec.name, tools.len());
                *st = State { conn: Some(conn), backoff: 0, retry_at: None, last_error: None };
                *slot.shown() = Shown { up: true, tools, instructions };
            }
            Err(e) => self.mark_down(slot, st, e),
        }
    }

    fn mark_down(&self, slot: &Slot, st: &mut State, error: String) {
        if st.backoff == 0 {
            eprintln!("[Brain] connector {}: not running", slot.spec.name);
        }
        st.conn = None; // dropping it kills the process group
        {
            let mut shown = slot.shown();
            shown.up = false;
            shown.tools.clear();
        }
        st.backoff = mcp::next_backoff(st.backoff);
        st.retry_at = Some(Instant::now() + Duration::from_secs(st.backoff));
        st.last_error = Some(error);
    }

    /// Try the down servers whose wait has passed (one that is starting or in a call is left alone).
    pub async fn revive_due(&self) {
        for slot in &self.slots {
            let Ok(mut st) = slot.state.try_lock() else { continue };
            if st.conn.is_none() && st.retry_at.is_some_and(|t| Instant::now() >= t) {
                self.bring_up(slot, &mut st).await;
            }
        }
    }

    /// Each server's name, whether it is running now, and the tools it offers. Never waits: a server
    /// whose process has exited is marked down here; one busy starting or answering reads as it was.
    pub fn report(&self) -> Vec<(String, bool, Vec<Tool>)> {
        self.slots.iter().map(|slot| {
            if let Ok(mut st) = slot.state.try_lock() {
                if st.conn.as_mut().is_some_and(|c| !matches!(c.child.try_wait(), Ok(None))) {
                    self.mark_down(slot, &mut st, "the connector stopped".into());
                }
            }
            let shown = slot.shown();
            (slot.spec.name.clone(), shown.up, shown.tools.clone())
        }).collect()
    }

    /// Up servers, with when a down one will be tried again (seconds) — for logs and tests.
    pub async fn status(&self) -> Vec<(String, bool, u64)> {
        let mut out = Vec::new();
        for slot in &self.slots {
            let st = slot.state.lock().await;
            out.push((slot.spec.name.clone(), st.conn.is_some(), st.backoff));
        }
        out
    }

    /// The tools of the servers that are up.
    pub async fn tools(&self) -> Vec<Tool> {
        self.slots.iter().flat_map(|slot| slot.shown().tools.clone()).collect()
    }

    /// The prompt section with the connectors' instructions, if any.
    pub fn prompt_section(&self) -> Option<String> {
        let mut parts = Vec::new();
        for slot in &self.slots {
            if let Some(i) = &slot.shown().instructions {
                parts.push((slot.spec.name.clone(), i.clone()));
            }
        }
        mcp::prompt_section(&parts)
    }

    /// `ToolSearch`: up to 5 tools of running servers; each becomes callable in this conversation.
    pub async fn search(&self, conv: &mut Conversation, query: &str) -> Vec<Tool> {
        self.revive_due().await;
        let all = self.tools().await;
        let found: Vec<Tool> = mcp::search(&all, query).into_iter().cloned().collect();
        for t in &found {
            conv.found.insert(t.name.clone());
        }
        found
    }

    fn journal(&self, line: String) {
        if let Some(path) = &self.journal {
            use std::io::Write;
            if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(path) {
                let _ = writeln!(f, "{line}");
            }
        }
    }

    /// Call `mcp__<server>__<tool>` through the gate (P-MCP-03/04); journalled (P-MCP-06).
    pub async fn call(&self, conv: &Conversation, name: &str, input: Value) -> Result<String, String> {
        let Some((server, tool)) = mcp::split_tool_name(name) else { return Err(format!("no connector tool {name:?}")) };
        let Some(slot) = self.slots.iter().find(|s| s.spec.name == server) else {
            return Err(format!("no connector named {server:?}"));
        };
        let mut st = slot.state.lock().await;
        let up = st.conn.is_some() && slot.shown().tools.iter().any(|t| t.name == name);
        if let Some(why) = mcp::gate(up, conv.found.contains(name), mcp::allowed(&slot.spec, tool)) {
            return Err(why.to_string());
        }
        let input_text = dumps_compact(&input).unwrap_or_default();
        let input_sha = sha(&input_text);
        self.journal(mcp::journal_line(now(), server, tool, "sent", &input_sha, None, None));
        let tool_owned = tool.to_string();
        let result = match st.conn.as_mut() {
            Some(conn) => conn.request(move |id| mcp::call_tool(id, &tool_owned, input), self.timeouts.call).await,
            None => Err("this connector is not running right now".into()),
        };
        let (answer, outcome) = match result {
            Ok(r) => {
                let a = mcp::call_result(&r);
                let o = if a.is_ok() { "ok" } else { "tool_error" };
                (a, o)
            }
            Err(e) => {
                self.mark_down(slot, &mut st, e.clone());
                (Err(format!("the connector failed: {e}")), "failed")
            }
        };
        let out_sha = sha(answer.as_ref().map_or_else(|e| e.as_str(), |t| t.as_str()));
        self.journal(mcp::journal_line(now(), server, tool, "ended", &input_sha, Some(outcome), Some(&out_sha)));
        answer
    }

    /// Stop every server (their process groups are killed).
    pub async fn close(&self) {
        self.closed.store(true, Ordering::SeqCst);
        for slot in &self.slots {
            slot.state.lock().await.conn = None;
            *slot.shown() = Shown::default();
        }
    }
}
