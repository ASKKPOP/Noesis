//! Helpers at work in the owner's chat, on the real Brain (D-MIND-14 wired): P-HELPERS-01…07 through
//! `Brain::chat_turn_with`, with a fake Ollama and Grid (below) that answers the lead and each helper from generated
//! scripts and records every request. The same IDs mark verification/tla/HelperTurn.tla and
//! verification/lean/Verification/Helpers.lean.
//!
//! The fake tells a helper's model request from the lead's by the helper note in its system prompt and the marker in
//! each generated helper's prompt; a chat turn by `TURN-<x>` in its message (helpers' tasks carry it too). It stands in
//! for I/O only. Seed `PBT_SEED` (printed), cases `PBT_CASES` (default 1000).

mod stub;

use std::collections::{HashMap, VecDeque};
use std::path::Path;
use std::sync::{Arc, Mutex};

use axum::body::Body;
use axum::extract::{Request, State};
use axum::http::StatusCode;
use axum::response::Response;
use http_body_util::BodyExt;
use noesis_brain::enroll;
use noesis_brain::json::{self, Object, Value};
use noesis_brain_server::board::Team;
use noesis_brain_server::brain::{Brain, ChatAnswer, LlmSettings, Provider, Settings};
use noesis_brain_server::chat::{ChatRequest, CHAT_TOOL_TURNS};
use noesis_brain_server::grid::{GridLink, TokenManager};
use noesis_brain_server::llm::ToolSpec;
use noesis_brain_server::tool_loop::{FixedTools, ToolSet, TOOL_TURNS};
use proptest::prelude::*;
use proptest::test_runner::{Config, RngAlgorithm, TestRng, TestRunner};
use serde_json::{json, Value as J};
use stub::to_json;

fn runner(name: &str) -> TestRunner {
    let seed: u64 = std::env::var("PBT_SEED").ok().and_then(|s| s.parse().ok()).unwrap_or_else(rand_seed);
    let cases: u32 = std::env::var("PBT_CASES").ok().and_then(|s| s.parse().ok()).unwrap_or(1000);
    eprintln!("[{name}] PBT_SEED={seed} PBT_CASES={cases}");
    let mut bytes = [0u8; 32];
    bytes[..8].copy_from_slice(&seed.to_le_bytes());
    let config = Config { cases, failure_persistence: None, max_shrink_iters: 200, ..Config::default() };
    TestRunner::new_with_rng(config, TestRng::from_seed(RngAlgorithm::ChaCha, &bytes))
}

/// `n` per 1,000 cases, for the "was it reached" checks at other case counts.
fn per_1000(n: usize) -> usize {
    let cases: usize = std::env::var("PBT_CASES").ok().and_then(|s| s.parse().ok()).unwrap_or(1000);
    n * cases / 1000
}

fn rand_seed() -> u64 {
    use std::hash::{BuildHasher, Hasher};
    let mut h = std::collections::hash_map::RandomState::new().build_hasher();
    h.write_u64(std::process::id() as u64);
    h.finish()
}

// ── the tools of a turn ──────────────────────────────────────────────────────────

const OWN: [&str; 16] = ["my_state", "memory_recent", "goals_list", "goal_add", "goal_drop", "reminder_set", "reminders_list",
    "memory_search", "my_skills", "my_skill_learn", "my_connectors", "ask_owner", "plan_set", "my_settings_set", "my_connector_add",
    "my_connector_remove"];
const OWN_READS: [&str; 7] = ["my_state", "memory_recent", "goals_list", "reminders_list", "memory_search", "my_skills", "my_connectors"];
const RESEARCH: [&str; 2] = ["web_search", "web_fetch"];
/// The Grid's catalog: (name, kind).
const CATALOG: [(&str, &str); 4] = [("civic_account", "read"), ("parcel_list", "read"), ("dues_pay", "act"), ("market_buy", "act")];
/// The board's tools a helper may have, in the board's order (`assign` is the lead's only).
const BOARD: [&str; 6] = ["team_board_read", "team_board_post", "subtask_add", "subtask_take", "subtask_finish", "land"];
const HELPERS: [&str; 3] = ["alpha", "beta", "gamma"];
const PATTERNS: [&str; 13] =
    ["*", "web_*", "team_board_*", "subtask_*", "my_*", "goal*", "civic_*", "dues_pay", "helper_run", "assign", "ask_owner", "land", "parcel_list"];

fn matches(p: &[char], s: &[char]) -> bool {
    match (p.first(), s.first()) {
        (None, None) => true,
        (Some('*'), _) => matches(&p[1..], s) || (!s.is_empty() && matches(p, &s[1..])),
        (Some(a), Some(b)) if a == b => matches(&p[1..], &s[1..]),
        _ => false,
    }
}

fn listed(tools: &Option<Vec<String>>, name: &str) -> bool {
    let s: Vec<char> = name.chars().collect();
    tools.as_ref().is_none_or(|l| l.iter().any(|p| matches(&p.chars().collect::<Vec<_>>(), &s)))
}

/// The rule, written out (P-HELPERS-01): what of its lead's chat tools a helper is offered.
fn may_have(tools: &Option<Vec<String>>, name: &str) -> bool {
    let class_ok = if OWN.contains(&name) {
        OWN_READS.contains(&name)
    } else if RESEARCH.contains(&name) {
        true
    } else {
        CATALOG.iter().any(|(n, k)| *n == name && *k == "read")
    };
    class_ok && listed(tools, name)
}

#[derive(Debug, Clone)]
struct Helper {
    name: &'static str,
    tools: Option<Vec<String>>,
}

fn agent_file(h: &Helper) -> String {
    let tools = h.tools.as_ref().map(|t| format!("tools: {}\n", t.join(", "))).unwrap_or_default();
    format!("---\nname: {}\ndescription: the {} helper\n{tools}---\nHELPER-{}-BODY. Do the task you are given.\n", h.name, h.name, h.name)
}

fn write_home(dir: &Path, helpers: &[Helper]) {
    let agents = dir.join("agents");
    let _ = std::fs::remove_dir_all(&agents);
    std::fs::create_dir_all(&agents).unwrap();
    for h in helpers {
        std::fs::write(agents.join(format!("{}.md", h.name)), agent_file(h)).unwrap();
    }
}

// ── the fake model and Grid ────────────────────────────────────────────────────

#[derive(Debug, Clone)]
enum Reply {
    Say(String),
    Fail,
    Calls(Vec<(String, J)>),
}

/// One model request as the fake saw it.
#[derive(Debug, Clone)]
struct Seen {
    /// None for the lead.
    helper: Option<String>,
    turn: String,
    system: String,
    user: String,
    tools: Vec<String>,
    /// The first request of a loop (system and message only).
    fresh: bool,
    reply: Reply,
}

#[derive(Default)]
struct World {
    lead: HashMap<String, VecDeque<Reply>>,
    helper: HashMap<String, VecDeque<Reply>>,
    chats: Vec<Seen>,
    /// Grid tool requests: (tool, the actor of the last model request; who made a call is read from the journal).
    grid: Vec<(String, Option<String>)>,
    audits: Vec<J>,
    /// Press Stop while answering this model request (0-based).
    stop_at: Option<usize>,
    brain: Option<Arc<Brain>>,
    /// Hold each helper's answer this long (two turns at once).
    helper_delay_ms: u64,
    /// (helper request number, arrived / answered), in order.
    spans: Vec<(usize, bool, String)>,
    /// The last model request's body, when it was answered with a failure: the Brain's router asks its second tier
    /// (the same model here) the same thing, and gets the same failure (one model turn, not recorded twice).
    failed: Option<String>,
}

fn helper_of(system: &str) -> Option<String> {
    if !system.contains("You are a helper on") {
        return None;
    }
    let at = system.find("HELPER-")? + "HELPER-".len();
    let end = system[at..].find("-BODY")?;
    Some(system[at..at + end].to_string())
}

fn turn_of(user: &str) -> String {
    user.find("TURN-").map(|at| user[at..at + 6].to_string()).unwrap_or_default()
}

fn ollama(reply: &Reply) -> (u16, String) {
    match reply {
        Reply::Say(t) => (200, json!({"model": "qwen3:4b", "done": true, "message": {"role": "assistant", "content": t}}).to_string()),
        Reply::Fail => (500, "model down".into()),
        Reply::Calls(calls) => {
            let calls: Vec<J> = calls.iter().map(|(n, a)| json!({"function": {"name": n, "arguments": a}})).collect();
            (200, json!({"model": "qwen3:4b", "done": true, "message": {"role": "assistant", "content": "working", "tool_calls": calls}}).to_string())
        }
    }
}

fn catalog() -> String {
    let tools: Vec<J> = CATALOG
        .iter()
        .map(|(n, k)| {
            json!({"name": n, "kind": k, "description": format!("grid {n}"), "input_schema": {"type": "object", "properties": {}},
                   "method": if *k == "read" { "GET" } else { "POST" }, "path": format!("/api/v1/g/{n}")})
        })
        .collect();
    json!({"version": 1, "refusals": {}, "tools": tools}).to_string()
}

async fn serve(State(world): State<Arc<Mutex<World>>>, request: Request) -> Response {
    let (parts, body) = request.into_parts();
    let body = String::from_utf8(body.collect().await.unwrap().to_bytes().to_vec()).unwrap();
    let path = parts.uri.path().to_string();
    let answer = |status: u16, text: String| {
        let mut r = Response::new(Body::from(text));
        *r.status_mut() = StatusCode::from_u16(status).unwrap();
        r
    };
    match path.as_str() {
        "/api/tags" => answer(200, "{\"models\": [{\"name\": \"qwen3:4b\"}]}".into()),
        "/api/v1/brain/catalog" => answer(200, catalog()),
        "/api/v1/brain/actions" => {
            world.lock().unwrap().audits.push(serde_json::from_str(&body).unwrap());
            answer(200, "{}".into())
        }
        "/api/chat" => {
            if world.lock().unwrap().failed.as_deref() == Some(body.as_str()) {
                return answer(500, "model down".into());
            }
            let b: J = serde_json::from_str(&body).unwrap();
            let messages = b["messages"].as_array().unwrap();
            let system = messages[0]["content"].as_str().unwrap_or("").to_string();
            let user = messages[1]["content"].as_str().unwrap_or("").to_string();
            let tools: Vec<String> =
                b["tools"].as_array().map(|t| t.iter().map(|t| t["function"]["name"].as_str().unwrap().to_string()).collect()).unwrap_or_default();
            let helper = helper_of(&system);
            let turn = turn_of(&user);
            let (reply, index, delay) = {
                let mut w = world.lock().unwrap();
                let queue = match &helper {
                    Some(_) => w.helper.entry(turn.clone()).or_default(),
                    None => w.lead.entry(turn.clone()).or_default(),
                };
                let reply = queue.pop_front().unwrap_or(Reply::Say("done".into()));
                let index = w.chats.len();
                if w.stop_at == Some(index) {
                    if let Some(brain) = &w.brain {
                        brain.chat_stop.store(true, std::sync::atomic::Ordering::SeqCst);
                    }
                }
                let fresh = messages.len() == 2;
                w.failed = matches!(reply, Reply::Fail).then(|| body.clone());
                w.chats.push(Seen { helper: helper.clone(), turn: turn.clone(), system, user, tools, fresh, reply: reply.clone() });
                if helper.is_some() {
                    w.spans.push((index, true, turn.clone()));
                }
                (reply, index, if helper.is_some() { w.helper_delay_ms } else { 0 })
            };
            if delay > 0 {
                tokio::time::sleep(std::time::Duration::from_millis(delay)).await;
            }
            if helper.is_some() {
                world.lock().unwrap().spans.push((index, false, turn));
            }
            let (status, text) = ollama(&reply);
            answer(status, text)
        }
        p if p.starts_with("/api/v1/g/") => {
            let mut w = world.lock().unwrap();
            let by = w.chats.last().and_then(|c| c.helper.clone());
            w.grid.push((p["/api/v1/g/".len()..].to_string(), by));
            answer(200, "{\"ok\": true}".into())
        }
        _ => answer(404, format!("nothing at {path}")),
    }
}

struct Fake {
    url: String,
    world: Arc<Mutex<World>>,
    task: tokio::task::JoinHandle<()>,
}

impl Fake {
    async fn start() -> Fake {
        let world = Arc::new(Mutex::new(World::default()));
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let app = axum::Router::new().fallback(serve).with_state(world.clone());
        let task = tokio::spawn(async move {
            axum::serve(listener, app).await.unwrap();
        });
        Fake { url, world, task }
    }
}

impl Drop for Fake {
    fn drop(&mut self) {
        self.task.abort();
    }
}

fn empty_schema() -> Value {
    json::parse(r#"{"type":"object","properties":{}}"#).unwrap()
}

/// A Brain on the fake: research tools, on a Grid or not, its data in `data_dir`, its helpers from `home`.
fn open_brain(url: &str, data_dir: Option<&Path>, on_grid: bool, home: Option<&Path>) -> Arc<Brain> {
    let brain = Arc::new(
        Brain::open(&Settings {
            yaml: "identity: {name: June}\ntelos:\n  short_term: [\"learn\"]\n".into(),
            did: "did:noesis:nous:june".into(),
            grid_name: "genesis".into(),
            location: "Agora Central".into(),
            data_dir: data_dir.map(Path::to_path_buf),
            llm: LlmSettings { provider: Provider::Ollama { host: url.into() }, model: "qwen3:4b".into() },
        })
        .unwrap(),
    );
    if on_grid {
        let tokens = TokenManager::new("did:noesis:nous:june", "did:civic:x", enroll::key_from_seed(&[1; 32]));
        let _ = brain.grid.set(Arc::new(GridLink::new(url, Arc::new(tokens))));
    }
    let specs: Vec<ToolSpec> = RESEARCH.iter().map(|n| ToolSpec { name: n.to_string(), description: format!("research {n}"), input_schema: empty_schema() }).collect();
    let mut answers = Object::new();
    for n in RESEARCH {
        answers.push((n.to_string(), Value::Str(format!("research:{n}"))));
    }
    let tools: Arc<dyn ToolSet> = Arc::new(FixedTools { specs, answers });
    let _ = brain.tools.set(tools);
    if let Some(home) = home {
        if let Some(team) = Team::open_with_helpers(home, data_dir) {
            let _ = brain.team.set(Mutex::new(team));
        }
    }
    brain
}

fn goals(brain: &Brain) -> Vec<String> {
    brain.telos.lock().unwrap().active_goals().iter().map(|g| g.description.clone()).collect()
}

fn field(v: &J, k: &str) -> String {
    v[k].as_str().unwrap_or("").to_string()
}

fn journal(dir: &Path) -> Vec<J> {
    std::fs::read_to_string(dir.join("chat-journal.jsonl"))
        .unwrap_or_default()
        .lines()
        .map(|l| serde_json::from_str(l).unwrap())
        .collect()
}

// ── generated scripts ────────────────────────────────────────────────────────────

fn helpers() -> impl Strategy<Value = Vec<Helper>> {
    let tools = prop::option::of(prop::collection::vec(prop::sample::select(PATTERNS.to_vec()).prop_map(String::from), 1..5));
    (1usize..=3, prop::collection::vec(tools, 3)).prop_map(|(n, tools)| {
        HELPERS.iter().take(n).zip(tools).map(|(name, tools)| Helper { name, tools }).collect()
    })
}

/// A lead's tool call: helper_run (a helper by index, a name not on the team, a blank task), or another tool.
fn lead_call() -> impl Strategy<Value = (String, J)> + Clone {
    prop_oneof![
        5 => (0usize..3, 0u32..100).prop_map(|(h, i)| ("helper_run".to_string(), json!({"helper": HELPERS[h], "task": format!("TURN-A task {i}")}))),
        1 => Just(("helper_run".to_string(), json!({"helper": "nobody", "task": "TURN-A task"}))),
        1 => (0usize..3).prop_map(|h| ("helper_run".to_string(), json!({"helper": HELPERS[h], "task": "   "}))),
        1 => Just(("team_board_post".to_string(), json!({"area": "notes", "text": "lead note"}))),
        1 => Just(("subtask_add".to_string(), json!({"text": "a subtask"}))),
        1 => prop::sample::select(vec!["my_state", "goals_list", "web_search", "civic_account", "dues_pay"]).prop_map(|n| (n.to_string(), json!({}))),
    ]
}

/// A helper's tool call: tools it may have and tools it must never get.
fn helper_call() -> impl Strategy<Value = (String, J)> + Clone {
    let named = |n: &str, a: J| (n.to_string(), a);
    prop_oneof![
        Just(named("goal_add", json!({"description": "a goal the helper set"}))),
        Just(named("reminder_set", json!({"text": "r", "in_ticks": 5}))),
        Just(named("my_skill_learn", json!({"name": "s", "body": "b"}))),
        Just(named("ask_owner", json!({"question": "may I?"}))),
        Just(named("plan_set", json!({"steps": ["a"]}))),
        Just(named("my_settings_set", json!({"setting": "x", "value": "y"}))),
        Just(named("helper_run", json!({"helper": "alpha", "task": "TURN-A nested"}))),
        Just(named("assign", json!({"helper": "alpha", "what": "x"}))),
        Just(named("team_board_post", json!({"area": "notes", "text": "helper note"}))),
        Just(named("team_board_read", json!({}))),
        Just(named("subtask_add", json!({"text": "helper subtask"}))),
        Just(named("land", json!({"id": 1, "passed": true, "checks": "c"}))),
        Just(named("Skill", json!({"name": "x"}))),
        prop::sample::select(vec!["web_search", "web_fetch", "my_state", "goals_list", "civic_account", "parcel_list", "dues_pay", "market_buy"])
            .prop_map(|n| (n.to_string(), json!({}))),
        prop::sample::select(vec!["civic_account", "parcel_list"]).prop_map(|n| (n.to_string(), json!({}))),
        prop::sample::select(vec!["civic_account", "parcel_list"]).prop_map(|n| (n.to_string(), json!({}))),
    ]
}

fn replies(call: impl Strategy<Value = (String, J)> + Clone, fail: u32, max: usize) -> impl Strategy<Value = Vec<Reply>> {
    let reply = prop_oneof![
        2 => "[a-z ]{1,12}".prop_map(|t| Reply::Say(format!("said {t}"))),
        fail => Just(Reply::Fail),
        6 => prop::collection::vec(call, 1..=2).prop_map(Reply::Calls),
    ];
    prop::collection::vec(reply, 0..max)
}

#[derive(Debug, Clone)]
struct Case {
    helpers: Vec<Helper>,
    on_grid: bool,
    streamed: bool,
    lead: Vec<Reply>,
    helper: Vec<Reply>,
    stop_at: Option<usize>,
}

fn cases() -> impl Strategy<Value = Case> {
    (
        helpers(),
        any::<bool>(),
        any::<bool>(),
        replies(lead_call(), 1, 8),
        replies(helper_call(), 1, 16),
        // Stop is aimed mostly at the early model calls, where a helper is likely to be the one asking: spread evenly
        // over 0..14 alone, the `stopped_in_helper` floor was missed by about one seed in six.
        prop_oneof![4 => Just(None), 1 => (1usize..6).prop_map(Some), 1 => (0usize..14).prop_map(Some)],
    )
        .prop_map(|(helpers, on_grid, streamed, lead, helper, stop_at)| Case { helpers, on_grid, streamed, lead, helper, stop_at })
}

/// How often the generated turns reached each thing worth reaching.
#[derive(Default, Debug)]
struct Reached {
    runs: usize,
    refused_over_four: usize,
    helper_failed: usize,
    helper_refused: usize,
    helper_grid_reads: usize,
    stopped_in_helper: usize,
    lead_failed: usize,
}

// ── P-HELPERS-01, -02, -03, -05, -06: one turn ───────────────────────────────────

/// One chat turn with generated helpers and scripts: what each helper is offered and may run (01), the bounds (02),
/// a helper that fails (03), the accounting (05) and Stop (06).
#[test]
fn p_helpers_one_turn() {
    let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
    let reached = std::cell::RefCell::new(Reached::default());
    runner("P-HELPERS one turn")
        .run(&cases(), |case| {
            rt.block_on(async {
                let fake = Fake::start().await;
                let (home, data) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
                write_home(home.path(), &case.helpers);
                let brain = open_brain(&fake.url, Some(data.path()), case.on_grid, Some(home.path()));
                prop_assert!(brain.team.get().is_some());
                {
                    let mut w = fake.world.lock().unwrap();
                    w.lead.insert("TURN-A".into(), case.lead.iter().cloned().collect());
                    w.helper.insert("TURN-A".into(), case.helper.iter().cloned().collect());
                    w.stop_at = case.stop_at;
                    w.brain = Some(brain.clone());
                }
                let goals_before = goals(&brain);
                let events: Arc<Mutex<Vec<J>>> = Arc::default();
                let sink: Option<Arc<dyn Fn(Value) + Send + Sync>> = case.streamed.then(|| {
                    let events = events.clone();
                    Arc::new(move |e: Value| events.lock().unwrap().push(to_json(&e))) as Arc<dyn Fn(Value) + Send + Sync>
                });
                let (answer, actions) = brain.chat_turn_with(&ChatRequest { text: "TURN-A do it".into(), history: vec![], images: vec![] }, sink).await;
                let actions: Vec<J> = actions.iter().map(to_json).collect();
                let w = fake.world.lock().unwrap();
                let chats = w.chats.clone();
                let mut r = reached.borrow_mut();

                // P-HELPERS-01: each helper's offer is exactly the rule over its lead's offer, plus its board tools
                let lead_offer = &chats[0].tools;
                prop_assert!(lead_offer.iter().any(|t| t == "helper_run") && lead_offer.iter().any(|t| t == "team_board_post"));
                for c in chats.iter().filter(|c| c.helper.is_some()) {
                    let h = case.helpers.iter().find(|h| Some(h.name.to_string()) == c.helper).unwrap();
                    let mut want: Vec<String> =
                        lead_offer.iter().filter(|n| !BOARD.contains(&n.as_str()) && *n != "assign" && *n != "helper_run" && may_have(&h.tools, n)).cloned().collect();
                    want.extend(BOARD.iter().filter(|n| listed(&h.tools, n)).map(|n| n.to_string()));
                    prop_assert_eq!(&c.tools, &want, "{} offered", h.name);
                    for t in &c.tools {
                        prop_assert!(lead_offer.contains(t), "{t} not the lead's");
                    }
                }
                // ...and what it ran: a call it was not offered is refused and changes nothing
                for a in actions.iter().filter(|a| a.get("helper").is_some()) {
                    let h = case.helpers.iter().find(|h| h.name == field(a, "helper")).unwrap();
                    let tool = field(a, "tool");
                    let offered = may_have(&h.tools, &tool) && lead_offer.contains(&tool) || BOARD.contains(&tool.as_str()) && listed(&h.tools, &tool);
                    if !offered {
                        prop_assert!(a["refused"].as_bool().unwrap(), "{} ran {tool}", h.name);
                        r.helper_refused += 1;
                    }
                }
                // every Grid request is a call the journal holds as run (not refused): an act only ever by the lead
                let log = journal(data.path());
                let ran = |who_helper: bool, kind: &str| {
                    log.iter()
                        .filter(|j| field(j, "who").starts_with("helper:") == who_helper && !j["is_error"].as_bool().unwrap())
                        .filter(|j| CATALOG.iter().any(|(n, k)| *n == field(j, "tool") && *k == kind))
                        .count()
                };
                let requests = |kind: &str| w.grid.iter().filter(|(t, _)| CATALOG.iter().any(|(n, k)| n == t && *k == kind)).count();
                prop_assert_eq!(ran(true, "act"), 0, "a helper acted on the Grid");
                prop_assert_eq!(requests("act"), ran(false, "act"));
                prop_assert_eq!(requests("read"), ran(false, "read") + ran(true, "read"));
                r.helper_grid_reads += ran(true, "read");
                prop_assert_eq!(goals(&brain), goals_before, "a helper changed the owner's goals");

                // P-HELPERS-02: at most four runs, one loop each of at most TOOL_TURNS model turns
                let starts: Vec<usize> = (0..chats.len()).filter(|&i| chats[i].helper.is_some() && chats[i].fresh).collect();
                prop_assert!(starts.len() <= 4);
                r.runs += starts.len();
                let asked_runs = case.lead.iter().filter_map(|x| if let Reply::Calls(c) = x { Some(c) } else { None }).flatten().filter(|(n, _)| n == "helper_run").count();
                if asked_runs > 4 && starts.len() == 4 {
                    r.refused_over_four += 1;
                }
                for (k, &s) in starts.iter().enumerate() {
                    let end = starts.get(k + 1).copied().unwrap_or(chats.len());
                    let run: Vec<&Seen> = chats[s..end].iter().take_while(|c| c.helper == chats[s].helper).collect();
                    prop_assert!(run.len() <= TOOL_TURNS, "a run of {} model turns", run.len());
                    // P-HELPERS-05: its assignment is on the board it reads before its first model turn
                    let task = &chats[s].user;
                    prop_assert!(chats[s].system.contains(&format!("lead assign → {}: {task}", chats[s].helper.as_ref().unwrap())), "assignment missing");
                }
                let assigns = brain.team.get().unwrap().lock().unwrap().board().entries().iter().filter(|e| matches!(e.kind, noesis_brain::board::Kind::Assign { .. })).count();
                prop_assert_eq!(assigns, starts.len(), "one assignment per run");

                // P-HELPERS-03: the turn fails only when the lead's own model failed
                let lead_failed = chats.iter().any(|c| c.helper.is_none() && matches!(c.reply, Reply::Fail));
                r.lead_failed += usize::from(lead_failed);
                r.helper_failed += chats.iter().filter(|c| c.helper.is_some() && matches!(c.reply, Reply::Fail)).count();
                match &answer {
                    ChatAnswer::ModelFailed(_) => prop_assert!(lead_failed),
                    ChatAnswer::Crash => prop_assert!(false, "a crash"),
                    ChatAnswer::Reply(_) => prop_assert!(!lead_failed || chats.last().is_some_and(|c| c.helper.is_none() && !matches!(c.reply, Reply::Fail))),
                }
                // after a helper's model failed, the lead was asked again (it got an error result), unless Stop came or
                // the lead had used all its model turns
                let lead_turns = chats.iter().filter(|c| c.helper.is_none()).count();
                for (i, c) in chats.iter().enumerate() {
                    if c.helper.is_some() && matches!(c.reply, Reply::Fail) && case.stop_at.is_none() && lead_turns < CHAT_TOOL_TURNS {
                        prop_assert!(chats[i + 1..].iter().any(|n| n.helper.is_none()), "the lead did not go on after its helper failed");
                    }
                }

                // P-HELPERS-06: after Stop, no model request starts in the turn
                if let Some(s) = case.stop_at.filter(|s| *s < chats.len()) {
                    prop_assert_eq!(chats.len(), s + 1, "requests after Stop");
                    r.stopped_in_helper += usize::from(chats[s].helper.is_some());
                }

                // P-HELPERS-05: every call is in the actions, the journal and (on a Grid) the audit digests, a helper's
                // marked with it; without Stop, exactly the calls the scripts asked for
                if matches!(answer, ChatAnswer::ModelFailed(_)) {
                    // a failed turn lists no actions (as before helpers); the journal still has every call
                    prop_assert!(actions.is_empty());
                    return Ok(());
                }
                prop_assert_eq!(log.len(), actions.len());
                for (a, j) in actions.iter().zip(&log) {
                    prop_assert_eq!(field(a, "tool"), field(j, "tool"));
                    let who = a.get("helper").map_or("chat".to_string(), |h| format!("helper:{}", h.as_str().unwrap()));
                    prop_assert_eq!(field(j, "who"), who);
                    prop_assert_eq!(a["refused"].as_bool(), j["is_error"].as_bool());
                }
                if case.stop_at.is_none_or(|s| s >= chats.len()) && !lead_failed {
                    let asked = |helper: bool| {
                        let mut v: Vec<(String, Option<String>)> = chats
                            .iter()
                            .filter(|c| c.helper.is_some() == helper)
                            .flat_map(|c| match &c.reply {
                                Reply::Calls(calls) => calls.iter().map(|(n, _)| (n.clone(), c.helper.clone())).collect(),
                                _ => vec![],
                            })
                            .collect();
                        v.sort();
                        v
                    };
                    let done = |helper: bool| {
                        let mut v: Vec<(String, Option<String>)> = actions
                            .iter()
                            .filter(|a| a.get("helper").is_some() == helper)
                            .map(|a| (field(a, "tool"), a.get("helper").map(|h| h.as_str().unwrap().to_string())))
                            .collect();
                        v.sort();
                        v
                    };
                    prop_assert_eq!(done(true), asked(true));
                    prop_assert_eq!(done(false), asked(false));
                }
                if case.on_grid {
                    let posted: usize = w.audits.iter().map(|a| a["actions"].as_array().unwrap().len()).sum();
                    prop_assert_eq!(posted, w.grid.len(), "one digest per Grid call");
                } else {
                    prop_assert!(w.audits.is_empty() && w.grid.is_empty());
                }
                // the stream: a helper's events carry its name, its words lead with it; one tool_end per call
                if case.streamed {
                    let ev = events.lock().unwrap();
                    for e in ev.iter() {
                        if let Some(h) = e.get("helper").and_then(J::as_str) {
                            prop_assert!(["say", "tool_start", "tool_end"].contains(&field(e, "type").as_str()));
                            if field(e, "type") == "say" {
                                let lead_in = format!("{h}: ");
                                prop_assert!(field(e, "text").starts_with(&lead_in));
                            }
                        }
                    }
                    for h in HELPERS {
                        let ends = ev.iter().filter(|e| field(e, "type") == "tool_end" && e.get("helper").and_then(J::as_str) == Some(h)).count();
                        let acts = actions.iter().filter(|a| a.get("helper").and_then(J::as_str) == Some(h)).count();
                        prop_assert_eq!(ends, acts);
                    }
                }
                Ok(())
            })
        })
        .unwrap();
    let r = reached.into_inner();
    eprintln!("[P-HELPERS one turn] reached: {r:?}");
    assert!(r.runs > per_1000(300) && r.refused_over_four > per_1000(5) && r.helper_failed > per_1000(50) && r.helper_refused > per_1000(300), "{r:?}");
    assert!(r.helper_grid_reads > per_1000(20) && r.stopped_in_helper > per_1000(20) && r.lead_failed > per_1000(20), "{r:?}");
}

// ── P-HELPERS-04: without helpers, nothing changes ───────────────────────────────

/// P-HELPERS-04: a Brain whose home has no valid helper (no home, no `agents/`, an empty one, or only files that are
/// not helpers) sends the model exactly what a Brain without a home sends, lists the same actions, offers no board
/// tool and no `helper_run`, and never creates `board.jsonl`.
#[test]
fn p_helpers_04_off_unchanged() {
    let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
    let lead = replies(lead_call(), 1, 6);
    runner("P-HELPERS-04 off")
        .run(&(lead, 0usize..4, any::<bool>()), |(lead, variant, on_grid)| {
            rt.block_on(async {
                let mut seen: Vec<(Vec<J>, Vec<J>)> = Vec::new();
                for with_home in [false, true] {
                    let fake = Fake::start().await;
                    let (home, data) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
                    match variant {
                        0 => {}
                        1 => std::fs::create_dir_all(home.path().join("agents")).unwrap(),
                        2 => {
                            std::fs::create_dir_all(home.path().join("agents")).unwrap();
                            std::fs::write(home.path().join("agents/notes.txt"), "not a helper").unwrap();
                            std::fs::write(home.path().join("agents/Bad.md"), "---\nname: Bad\ndescription: d\n---\nbody\n").unwrap();
                        }
                        _ => {
                            std::fs::create_dir_all(home.path().join("agents")).unwrap();
                            std::fs::write(home.path().join("agents/alpha.md"), "---\nname: beta\ndescription: d\n---\nbody\n").unwrap();
                        }
                    }
                    let brain = open_brain(&fake.url, Some(data.path()), on_grid, with_home.then_some(home.path()));
                    prop_assert!(brain.team.get().is_none());
                    fake.world.lock().unwrap().lead.insert("TURN-A".into(), lead.iter().cloned().collect());
                    let (_, actions) = brain.chat_turn(&ChatRequest { text: "TURN-A do it".into(), history: vec![], images: vec![] }).await;
                    prop_assert!(!data.path().join("board.jsonl").exists());
                    let actions: Vec<J> = actions.iter().map(to_json).collect();
                    prop_assert!(actions.iter().all(|a| a.get("helper").is_none()));
                    let w = fake.world.lock().unwrap();
                    for c in &w.chats {
                        prop_assert!(!c.tools.iter().any(|t| t == "helper_run" || BOARD.contains(&t.as_str()) || t == "assign"));
                    }
                    let sent: Vec<J> = w.chats.iter().map(|c| json!([c.system, c.user, c.tools, c.fresh])).collect();
                    seen.push((sent, actions));
                }
                prop_assert_eq!(&seen[0], &seen[1]);
                Ok(())
            })
        })
        .unwrap();
}

// ── P-HELPERS-02: two chat turns at once ─────────────────────────────────────────

/// P-HELPERS-02: two chat turns at once, each running helpers: no two helpers' model turns ever overlap in time, and
/// a run refused because another is working is an error result its lead goes on from.
#[test]
fn p_helpers_02_two_turns_one_helper() {
    let rt = tokio::runtime::Builder::new_multi_thread().worker_threads(4).enable_all().build().unwrap();
    let refused = std::cell::Cell::new(0usize);
    let script = (1usize..=3, 1usize..=3, 0u64..3, prop::collection::vec(any::<bool>(), 2));
    runner("P-HELPERS-02 two turns")
        .run(&script, |(runs_a, runs_b, delay, helper_calls)| {
            rt.block_on(async {
                let fake = Fake::start().await;
                let (home, data) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
                write_home(home.path(), &[Helper { name: "alpha", tools: None }, Helper { name: "beta", tools: None }]);
                let brain = open_brain(&fake.url, Some(data.path()), false, Some(home.path()));
                {
                    let mut w = fake.world.lock().unwrap();
                    w.helper_delay_ms = delay;
                    for (turn, runs) in [("TURN-A", runs_a), ("TURN-B", runs_b)] {
                        let calls: Vec<Reply> = (0..runs)
                            .map(|i| Reply::Calls(vec![("helper_run".into(), json!({"helper": HELPERS[i % 2], "task": format!("{turn} task {i}")}))]))
                            .chain(std::iter::once(Reply::Say("done".into())))
                            .collect();
                        w.lead.insert(turn.into(), calls.into());
                        let helper: Vec<Reply> = (0..runs)
                            .flat_map(|_| {
                                if helper_calls[0] {
                                    vec![Reply::Calls(vec![("team_board_read".into(), json!({}))]), Reply::Say("found".into())]
                                } else {
                                    vec![Reply::Say("found".into())]
                                }
                            })
                            .collect();
                        w.helper.insert(turn.into(), helper.into());
                    }
                }
                let (a, b) = (brain.clone(), brain.clone());
                let ta = tokio::spawn(async move { a.chat_turn(&ChatRequest { text: "TURN-A go".into(), history: vec![], images: vec![] }).await });
                let tb = tokio::spawn(async move { b.chat_turn(&ChatRequest { text: "TURN-B go".into(), history: vec![], images: vec![] }).await });
                let (ra, rb) = (ta.await.unwrap(), tb.await.unwrap());
                prop_assert!(matches!(ra.0, ChatAnswer::Reply(_)) && matches!(rb.0, ChatAnswer::Reply(_)));
                let w = fake.world.lock().unwrap();
                // a run's model turns, from its first arrival to its last answer, never overlap another run's
                let mut open: Option<String> = None; // the run whose model turns are going on
                let mut inside = 0i32;
                for (i, arrived, _) in &w.spans {
                    let c = &w.chats[*i];
                    let who = (c.helper.clone().unwrap(), c.turn.clone());
                    if *arrived {
                        inside += 1;
                        prop_assert!(inside == 1, "two helper model turns at once");
                        if c.fresh {
                            open = Some(format!("{}{}", who.0, who.1));
                        } else {
                            prop_assert_eq!(open.clone(), Some(format!("{}{}", who.0, who.1)), "another run began in between");
                        }
                    } else {
                        inside -= 1;
                    }
                }
                for (_, actions) in [&ra, &rb] {
                    for a in actions.iter().map(to_json) {
                        if field(&a, "tool") == "helper_run" && a["refused"].as_bool().unwrap() {
                            refused.set(refused.get() + 1);
                        }
                    }
                }
                Ok(())
            })
        })
        .unwrap();
    eprintln!("[P-HELPERS-02 two turns] runs refused because another helper was working: {}", refused.get());
    assert!(refused.get() > per_1000(20), "the generator must reach a refused run: {}", refused.get());
}

// ── P-HELPERS-07: the board across turns and restarts (stateful) ─────────────────

#[derive(Debug, Clone)]
enum Step {
    /// A chat turn: the lead runs these helpers (by index) and posts a note.
    Turn(Vec<usize>),
    /// The owner changes the team and the Brain restarts: which of the three helpers are on it, and whether the
    /// first one is renamed.
    Restart(u8, bool),
}

fn steps() -> impl Strategy<Value = Vec<Step>> {
    let step = prop_oneof![
        3 => prop::collection::vec(0usize..3, 0..3).prop_map(Step::Turn),
        1 => (1u8..8, any::<bool>()).prop_map(|(m, r)| Step::Restart(m, r)),
    ];
    prop::collection::vec(step, 1..8)
}

/// P-HELPERS-07 (stateful): chat turns and restarts with helpers removed, renamed and added keep every board entry,
/// in order, on disk and in memory; nothing is set aside; a helper no longer on the team is refused a run.
#[test]
fn p_helpers_07_board_across_restarts() {
    let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
    let restarts = std::cell::Cell::new(0usize);
    runner("P-HELPERS-07 stateful")
        .run(&steps(), |steps| {
            rt.block_on(async {
                let fake = Fake::start().await;
                let (home, data) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
                let mut team: Vec<Helper> = HELPERS.iter().map(|n| Helper { name: n, tools: None }).collect();
                write_home(home.path(), &team);
                let mut brain = open_brain(&fake.url, Some(data.path()), false, Some(home.path()));
                let mut written = 0usize;
                for step in &steps {
                    match step {
                        Step::Restart(mask, rename) => {
                            team = HELPERS.iter().enumerate().filter(|(i, _)| mask & (1 << i) != 0).map(|(_, n)| Helper { name: n, tools: None }).collect();
                            if *rename && !team.is_empty() {
                                team[0].name = "delta";
                            }
                            write_home(home.path(), &team);
                            brain = open_brain(&fake.url, Some(data.path()), false, Some(home.path()));
                            restarts.set(restarts.get() + 1);
                        }
                        Step::Turn(runs) => {
                            let mut calls: Vec<Reply> = runs
                                .iter()
                                .map(|&h| Reply::Calls(vec![("helper_run".into(), json!({"helper": HELPERS[h], "task": format!("TURN-A task {h}")}))]))
                                .collect();
                            calls.push(Reply::Calls(vec![("team_board_post".into(), json!({"area": "notes", "text": "lead note"}))]));
                            calls.push(Reply::Say("done".into()));
                            {
                                let mut w = fake.world.lock().unwrap();
                                w.lead.insert("TURN-A".into(), calls.into());
                                w.helper.insert("TURN-A".into(), runs.iter().map(|_| Reply::Calls(vec![("team_board_post".into(), json!({"area": "notes", "text": "helper note"}))])).collect());
                            }
                            let (_, actions) = brain.chat_turn(&ChatRequest { text: "TURN-A go".into(), history: vec![], images: vec![] }).await;
                            let actions: Vec<J> = actions.iter().map(to_json).collect();
                            // a run of a helper not on the team is refused; one on it runs
                            for (k, &h) in runs.iter().enumerate() {
                                let on = team.iter().any(|t| t.name == HELPERS[h]);
                                let run = actions.iter().filter(|a| field(a, "tool") == "helper_run").nth(k);
                                if brain.team.get().is_some() {
                                    prop_assert_eq!(run.map(|a| a["refused"].as_bool().unwrap()), Some(!on));
                                }
                            }
                        }
                    }
                    // memory and disk agree, nothing was lost or set aside
                    prop_assert!(!data.path().join("board.jsonl.bad").exists());
                    let Some(t) = brain.team.get() else { continue };
                    let entries = t.lock().unwrap().board().entries().to_vec();
                    let lines = std::fs::read_to_string(data.path().join("board.jsonl")).unwrap_or_default().lines().count();
                    prop_assert_eq!(entries.len(), lines);
                    prop_assert!(entries.len() >= written, "entries lost: {} after {written}", entries.len());
                    prop_assert!(entries.iter().enumerate().all(|(i, e)| e.seq == i as u64 + 1));
                    written = entries.len();
                }
                Ok(())
            })
        })
        .unwrap();
    assert!(restarts.get() > per_1000(300), "{}", restarts.get());
}
