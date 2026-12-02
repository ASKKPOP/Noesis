//! A Nous's hooks (D-MIND-11), the running half: commands, prompts, the engine. The rules come from
//! `noesis_brain::hooks` (pure, pinned to the Python Brain by `brain/parity/fixtures/hooks.json`).
//!
//! Mirrors `brain/src/noesis_brain/hooks/engine.py`:
//! - every hook but PreToolUse runs in the background and nothing it does reaches the caller (P-HOOKS-05);
//! - one run per hook at a time (P-HOOKS-03); the Tick schedule is `noesis_brain::hooks::Schedule` (P-HOOKS-02);
//! - a command runs as `sh -c` in `NOUS_HOME`, in its own process group, the event JSON on stdin; a timeout,
//!   or the run being dropped at any point (Brain stopping), kills the whole group.
//!
//! Entry points for the tick loop and the chat turn (port piece P4): `HookEngine::from_home`, `on_tick`,
//! `fire`, `pre_tool`, `post_tool`, `close`.

use std::collections::HashSet;
use std::future::Future;
use std::path::{Path, PathBuf};
use std::pin::Pin;
use std::process::Stdio;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use noesis_brain::hooks::{self, Config, Hook, Kind, Schedule};
use noesis_brain::json::{Object, Value};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::task::JoinSet;

/// How a command ended. `code` is None for a timeout or a launch failure.
#[derive(Debug, Clone, PartialEq)]
pub struct CommandResult {
    pub code: Option<i32>,
    pub stdout: String,
    pub stderr: String,
    pub timed_out: bool,
}

/// Kills the command's whole process group when dropped, unless the command already finished.
struct GroupGuard(Option<i32>);

impl GroupGuard {
    fn disarm(&mut self) {
        self.0 = None;
    }
}

impl Drop for GroupGuard {
    fn drop(&mut self) {
        if let Some(pid) = self.0 {
            // SAFETY: killpg only sends a signal; a group that is already gone is ESRCH, ignored.
            unsafe {
                libc::killpg(pid, libc::SIGKILL);
            }
        }
    }
}

/// Run one command hook. Never fails; a timeout kills the process group.
pub async fn run_command(command: &str, cwd: &Path, stdin: &str, timeout: Duration) -> CommandResult {
    let mut cmd = tokio::process::Command::new("/bin/sh");
    cmd.arg("-c").arg(command).current_dir(cwd).process_group(0).kill_on_drop(true)
        .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
    let mut child = match cmd.spawn() {
        Ok(c) => c,
        Err(e) => return CommandResult { code: None, stdout: String::new(), stderr: format!("could not start: {e}"), timed_out: false },
    };
    let mut guard = GroupGuard(child.id().map(|p| p as i32));
    let (mut sin, mut sout, mut serr) = (child.stdin.take(), child.stdout.take(), child.stderr.take());
    let input = stdin.as_bytes().to_vec();
    let work = async {
        let write = async {
            if let Some(mut s) = sin.take() {
                let _ = s.write_all(&input).await;
            }
        };
        let mut out = Vec::new();
        let mut err = Vec::new();
        let read_out = async {
            if let Some(s) = sout.as_mut() {
                let _ = s.read_to_end(&mut out).await;
            }
        };
        let read_err = async {
            if let Some(s) = serr.as_mut() {
                let _ = s.read_to_end(&mut err).await;
            }
        };
        tokio::join!(write, read_out, read_err);
        let status = child.wait().await;
        (status, out, err)
    };
    match tokio::time::timeout(timeout, work).await {
        Ok((status, out, err)) => {
            guard.disarm();
            let code = status.ok().and_then(|s| s.code());
            CommandResult {
                code,
                stdout: hooks::cut_output(&String::from_utf8_lossy(&out)).to_string(),
                stderr: hooks::cut_output(&String::from_utf8_lossy(&err)).to_string(),
                timed_out: false,
            }
        }
        Err(_) => {
            drop(guard); // kill the whole group now
            CommandResult { code: None, stdout: String::new(), stderr: "timed out".into(), timed_out: true }
        }
    }
}

pub type BoxFuture<T> = Pin<Box<dyn Future<Output = T> + Send>>;

/// The Nous's model, for prompt hooks: the reply text, or an error.
pub trait HookModel: Send + Sync {
    fn ask(&self, prompt: String) -> BoxFuture<Result<String, String>>;
}

/// Runs a command (the real `run_command`, or a stand-in in tests).
pub type Runner = Arc<dyn Fn(String, PathBuf, String, Duration) -> BoxFuture<CommandResult> + Send + Sync>;
/// Keeps a memory: (text, tick).
pub type Remember = Arc<dyn Fn(String, i64) + Send + Sync>;

type Key = (&'static str, usize, usize);

pub struct HookEngine {
    config: Config,
    home: PathBuf,
    nous: String,
    model: Option<Arc<dyn HookModel>>,
    remember: Remember,
    run: Runner,
    running: Arc<Mutex<HashSet<Key>>>,
    schedule: Mutex<Schedule>,
    tasks: Mutex<JoinSet<()>>,
}

fn event_key(event: &str) -> &'static str {
    hooks::EVENTS.iter().copied().find(|e| *e == event).unwrap_or("Unknown")
}

impl HookEngine {
    pub fn new(config: Config, home: PathBuf, nous: String, model: Option<Arc<dyn HookModel>>, remember: Remember,
               run: Option<Runner>) -> Self {
        let run = run.unwrap_or_else(|| Arc::new(|c: String, d: PathBuf, s: String, t: Duration| {
            Box::pin(async move { run_command(&c, &d, &s, t).await }) as BoxFuture<CommandResult>
        }));
        HookEngine { config, home, nous, model, remember, run, running: Arc::default(),
                     schedule: Mutex::default(), tasks: Mutex::new(JoinSet::new()) }
    }

    /// `NOUS_HOME/hooks.json`, or no engine at all (no home, no file, an invalid file: P-HOOKS-01).
    pub fn from_home(home: &Path, nous: String, model: Option<Arc<dyn HookModel>>, remember: Remember) -> Option<Self> {
        let text = std::fs::read_to_string(home.join("hooks.json")).ok()?;
        let config = hooks::load(&text);
        (!config.is_empty()).then(|| HookEngine::new(config, home.to_path_buf(), nous, model, remember, None))
    }

    pub fn running(&self) -> usize {
        self.running.lock().unwrap().len()
    }

    /// Tick: start every Tick hook that is due and free (P-HOOKS-02/03).
    pub fn on_tick(&self, tick: i64) {
        let busy = self.running.lock().unwrap().clone();
        let starts = self.schedule.lock().unwrap().on_tick(&self.config, tick, |(g, h)| busy.contains(&("Tick", g, h)));
        for (g, h) in starts {
            let hook = self.config.for_event("Tick")[g].hooks[h].clone();
            self.launch(("Tick", g, h), hook, "Tick", tick, Vec::new());
        }
    }

    /// Any other event: run, in the background, every hook whose matcher finds `subject`.
    pub fn fire(&self, event: &str, subject: &str, tick: i64, fields: Object) {
        let key_event = event_key(event);
        for (g, group) in self.config.for_event(event).iter().enumerate() {
            if !group.matches(subject) {
                continue;
            }
            for (h, hook) in group.hooks.iter().enumerate() {
                if !self.running.lock().unwrap().contains(&(key_event, g, h)) {
                    self.launch((key_event, g, h), hook.clone(), key_event, tick, fields.clone());
                }
            }
        }
    }

    /// PreToolUse: the reason the tool is blocked, or None to run it (P-HOOKS-04).
    pub async fn pre_tool(&self, tool: &str, input: Value, tick: i64) -> Option<String> {
        let fields: Object = vec![("tool".into(), Value::Str(tool.into())), ("input".into(), input)];
        for (g, group) in self.config.for_event("PreToolUse").iter().enumerate() {
            if !group.matches(tool) {
                continue;
            }
            for (h, hook) in group.hooks.iter().enumerate() {
                let key = ("PreToolUse", g, h);
                if !self.running.lock().unwrap().insert(key) {
                    continue;
                }
                let payload = hooks::payload("PreToolUse", &self.nous, tick, &fields);
                let reason = match hook.kind {
                    Kind::Command => {
                        let r = (self.run)(hook.text.clone(), self.home.clone(), payload, secs(hook.timeout)).await;
                        hooks::decide_command(r.code, &r.stderr)
                    }
                    Kind::Prompt => match self.ask(&hook, &payload).await {
                        Some(reply) => hooks::decide_prompt(&reply),
                        None => None,
                    },
                };
                self.running.lock().unwrap().remove(&key);
                if reason.is_some() {
                    return reason;
                }
            }
        }
        None
    }

    pub fn post_tool(&self, tool: &str, input: Value, output: &str, is_error: bool, tick: i64) {
        let fields: Object = vec![
            ("tool".into(), Value::Str(tool.into())),
            ("input".into(), input),
            ("output".into(), Value::Str(hooks::cut_output(output).into())),
            ("is_error".into(), Value::Bool(is_error)),
        ];
        self.fire("PostToolUse", tool, tick, fields);
    }

    /// Wait for every background hook (tests).
    pub async fn drain(&self) {
        loop {
            let mut set = std::mem::take(&mut *self.tasks.lock().unwrap());
            if set.is_empty() {
                return;
            }
            while set.join_next().await.is_some() {}
        }
    }

    /// Brain stopping: every hook still running is dropped, which kills its commands (P-HOOKS-05).
    pub async fn close(&self) {
        let mut set = std::mem::take(&mut *self.tasks.lock().unwrap());
        set.abort_all();
        while set.join_next().await.is_some() {}
        self.running.lock().unwrap().clear();
    }

    async fn ask(&self, hook: &Hook, payload: &str) -> Option<String> {
        let model = self.model.as_ref()?;
        let prompt = format!("{}\n\nThe event, as JSON:\n{payload}", hook.text);
        match tokio::time::timeout(secs(hook.timeout), model.ask(prompt)).await {
            Ok(Ok(reply)) => Some(reply),
            _ => None,
        }
    }

    fn launch(&self, key: Key, hook: Hook, event: &'static str, tick: i64, fields: Object) {
        self.running.lock().unwrap().insert(key);
        let payload = hooks::payload(event, &self.nous, tick, &fields);
        let (run, home, remember, running, model) =
            (self.run.clone(), self.home.clone(), self.remember.clone(), self.running.clone(), self.model.clone());
        let release = ReleaseOnDrop(running, key);
        self.tasks.lock().unwrap().spawn(async move {
            let _release = release;
            let text = match hook.kind {
                Kind::Command => {
                    let r = run(hook.text.clone(), home, payload, secs(hook.timeout)).await;
                    hooks::command_text(r.code, &r.stdout)
                }
                Kind::Prompt => match model {
                    Some(m) => {
                        let prompt = format!("{}\n\nThe event, as JSON:\n{payload}", hook.text);
                        match tokio::time::timeout(secs(hook.timeout), m.ask(prompt)).await {
                            Ok(Ok(reply)) => hooks::prompt_text(&reply),
                            _ => None,
                        }
                    }
                    None => None,
                },
            };
            if let Some(t) = text {
                remember(hooks::memory(event, &t), tick);
            }
        });
    }
}

/// Frees the hook's "running" slot however its task ends (finished, failed or aborted).
struct ReleaseOnDrop(Arc<Mutex<HashSet<Key>>>, Key);

impl Drop for ReleaseOnDrop {
    fn drop(&mut self) {
        if let Ok(mut r) = self.0.lock() {
            r.remove(&self.1);
        }
    }
}

fn secs(t: f64) -> Duration {
    Duration::from_secs_f64(t.clamp(0.001, hooks::MAX_TIMEOUT))
}
