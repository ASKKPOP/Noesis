//! P-CHATFIRST-01…05 (D-APP-19, operator 2026-12-09: "Nous is local AI engine, always must be chat with
//! user") on the Rust Brain's real `grid::spawn_join`, `Brain::attach_grid` and chat turn, against a Grid
//! whose every join answer is held until the test lets it go, and a scripted model server. Each case is a
//! generated script of Grid answers (approval pending, busy, an HTML error page, issued, refused; token,
//! ML-DSA and ML-KEM keys bound, a Grid without the route, refused; the owner's settings failing then read)
//! and a generated sequence of steps, each one Grid answer or one chat message. Checked after every step:
//!
//! - P-CHATFIRST-01: every chat message is answered with the Nous's own reply, in every join state;
//! - P-CHATFIRST-02: until the Nous is joined, the Grid receives nothing but the join's own requests (no
//!   presence, clock, catalog, action or post), and after a refusal nothing at all;
//! - P-CHATFIRST-03: a refusal ends joining with one `GRID_REFUSED:` line, never the Brain or its chat;
//! - P-CHATFIRST-04: once every join answer has come (approval among them), the Nous ends up joined, with
//!   the Civic-DID the Grid issued (or the one cached, or given): never one the Grid did not issue;
//! - P-CHATFIRST-05: chat thinks with the launch's models before the join and the Grid's choice after.
//!
//! A Grid that cannot be reached at all (connection refused) is the second test. Same rules as
//! verification/tla/ChatFirst.tla and verification/lean/Verification/ChatFirst.lean. Seed: `PBT_SEED`
//! (printed). Cases: `PBT_CASES` (default 1000).

mod stub;

use std::collections::HashMap;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;

use axum::body::Body;
use axum::extract::{Request, State};
use axum::http::StatusCode;
use axum::response::Response;
use noesis_brain::enroll;
use noesis_brain_server::brain::{Brain, ChatAnswer, LlmSettings, Provider, Settings};
use noesis_brain_server::chat::ChatRequest;
use noesis_brain_server::env::{GridLaunch, Launch};
use noesis_brain_server::grid;
use proptest::prelude::*;
use proptest::test_runner::{Config, RngAlgorithm, TestRng, TestRunner};
use serde_json::{json, Value as J};
use stub::Stub;

fn runner(name: &str) -> TestRunner {
    let seed: u64 = std::env::var("PBT_SEED").ok().and_then(|s| s.parse().ok()).unwrap_or_else(|| {
        std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(1, |d| d.as_nanos() as u64)
    });
    let cases: u32 = std::env::var("PBT_CASES").ok().and_then(|s| s.parse().ok()).unwrap_or(1000);
    eprintln!("[{name}] PBT_SEED={seed} PBT_CASES={cases}");
    let mut bytes = [0u8; 32];
    bytes[..8].copy_from_slice(&seed.to_le_bytes());
    TestRunner::new_with_rng(Config { cases, failure_persistence: None, ..Config::default() }, TestRng::from_seed(RngAlgorithm::ChaCha, &bytes))
}

const NOUS: &str = "did:noesis:nous:june";
const REPLY: &str = "Hello from June, on this Mac.";
const LAUNCH_MODEL: &str = "launch-model";
const GRID_MODELS: [&str; 3] = ["grid-small", "grid-primary", "grid-large"];
const ISSUED: &str = "did:civic:genesis:0001";
const CACHED: &str = "did:civic:genesis:cached";
const GIVEN: &str = "did:civic:genesis:given";

const CIVIC: &str = "POST /api/v1/registry/civic-did/request";
const REGISTER: &str = "POST /api/v1/brain/token/register";
const PQ: &str = "POST /api/v1/brain/token/register-pq";
const KEM: &str = "POST /api/v1/brain/token/register-kem";
const SETTINGS: &str = "GET /api/v1/operator/me/brain-settings";
/// The join's own requests: the only ones a Grid may see before the Nous is joined (P-CHATFIRST-02).
const JOIN_ROUTES: [&str; 5] = [CIVIC, REGISTER, PQ, KEM, SETTINGS];

/// One Grid answer, and whether it ends its step (and how).
#[derive(Debug, Clone, Copy, PartialEq)]
enum A {
    // civic-did request
    Pending,
    Busy429,
    Busy503,
    Html502,
    Issued201,
    Issued409,
    Refused400,
    Refused403,
    // token register / register-pq / register-kem
    Ok200,
    Legacy404,
    Wait500,
    No401,
    // owner's settings
    SettingsFail500,
    SettingsFail401,
    SettingsHtml,
    Settings200,
}

fn reply(a: A) -> (u16, String) {
    let s = |x: &str| x.to_string();
    match a {
        A::Pending => (403, s(r#"{"error":"portal_approval_required"}"#)),
        A::Busy429 => (429, s("{}")),
        A::Busy503 => (503, s(r#"{"error":"down"}"#)),
        A::Html502 => (502, s("<html>502 Bad Gateway</html>")),
        A::Issued201 => (201, format!(r#"{{"civic_did":"{ISSUED}"}}"#)),
        A::Issued409 => (409, format!(r#"{{"error":"already_registered","civic_did":"{ISSUED}"}}"#)),
        A::Refused400 => (400, s(r#"{"error":"bad_oath"}"#)),
        A::Refused403 => (403, s(r#"{"error":"key_mismatch"}"#)),
        A::Ok200 => (200, s(r#"{"ok":true}"#)),
        A::Legacy404 => (404, s("{}")),
        A::Wait500 => (500, s("oops")),
        A::No401 => (401, s(r#"{"error":"bad_signature"}"#)),
        A::SettingsFail500 => (500, s("{}")),
        A::SettingsFail401 => (401, s(r#"{"error":"unauthorized"}"#)),
        A::SettingsHtml => (502, s("<html>")),
        A::Settings200 => (
            200,
            format!(r#"{{"local_ai":{{"small_model":"{}","primary_model":"{}","large_model":"{}"}}}}"#, GRID_MODELS[0], GRID_MODELS[1], GRID_MODELS[2]),
        ),
    }
}

/// Waits, then the answer that ends the step.
fn steps(waits: Vec<A>, last: Vec<A>, max: usize) -> impl Strategy<Value = Vec<A>> {
    (prop::collection::vec(prop::sample::select(waits), 0..max), prop::sample::select(last)).prop_map(|(mut w, l)| {
        w.push(l);
        w
    })
}

/// Where the Civic-DID comes from: asked for, cached from an earlier run, or given (`CIVIC_DID`).
#[derive(Debug, Clone, Copy, PartialEq)]
enum Origin {
    Ask,
    Cached,
    Given,
}

#[derive(Debug, Clone)]
struct Script {
    from: Origin,
    civic: Vec<A>,
    register: Vec<A>,
    pq: Vec<A>,
    kem: Vec<A>,
    settings: Vec<A>,
}

fn script() -> impl Strategy<Value = Script> {
    (
        prop::sample::select(vec![Origin::Ask, Origin::Ask, Origin::Cached, Origin::Given]),
        steps(vec![A::Pending, A::Busy429, A::Busy503, A::Html502], vec![A::Issued201, A::Issued409, A::Refused400, A::Refused403], 5),
        steps(vec![A::Wait500, A::Busy429], vec![A::Ok200, A::Ok200, A::No401], 3),
        steps(vec![A::Wait500, A::Busy429], vec![A::Ok200, A::Legacy404, A::No401], 3),
        steps(vec![A::Wait500, A::Busy503], vec![A::Ok200, A::Legacy404, A::No401], 3),
        steps(vec![A::SettingsFail500, A::SettingsFail401, A::SettingsHtml], vec![A::Settings200], 4),
    )
        .prop_map(|(from, civic, register, pq, kem, settings)| Script { from, civic, register, pq, kem, settings })
}

impl Script {
    /// The join requests the Grid sees, in order, and whether the Nous ends up joined.
    fn expected(&self) -> (Vec<&'static str>, bool) {
        let mut seen = Vec::new();
        let mut take = |route: &'static str, answers: &[A], fatal: &[A]| -> bool {
            for a in answers {
                seen.push(route);
                if fatal.contains(a) {
                    return false;
                }
            }
            true
        };
        let mut ok = true;
        if self.from == Origin::Ask {
            ok = take(CIVIC, &self.civic, &[A::Refused400, A::Refused403]);
        }
        if ok && self.from != Origin::Given {
            ok = take(REGISTER, &self.register, &[A::No401]);
        }
        if ok {
            ok = take(PQ, &self.pq, &[A::No401]);
        }
        if ok {
            take(KEM, &self.kem, &[]); // a refused KEM key does not stop joining
            take(SETTINGS, &self.settings, &[]);
        }
        (seen, ok)
    }

    fn civic_did(&self) -> &'static str {
        match self.from {
            Origin::Ask => ISSUED,
            Origin::Cached => CACHED,
            Origin::Given => GIVEN,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq)]
enum Step {
    /// The Grid answers the join request it holds.
    Grid,
    /// The owner sends a chat message.
    Chat,
}

/// A Grid that holds every join request until the test lets one go, and answers anything else at once
/// (404). Records each request, and whether the Nous was joined when it arrived.
struct Held {
    replies: HashMap<&'static str, Vec<(u16, String)>>,
    used: HashMap<String, usize>,
    /// (route, joined when it arrived)
    log: Vec<(String, bool)>,
    arrived: usize,
    answered: usize,
}

#[derive(Clone)]
struct GridState {
    held: Arc<Mutex<Held>>,
    gate: Arc<tokio::sync::Semaphore>,
    brain: Arc<OnceLock<Arc<Brain>>>,
}

async fn grid_serve(State(state): State<GridState>, request: Request) -> Response {
    let key = format!("{} {}", request.method(), request.uri().path());
    let joined = state.brain.get().is_some_and(|b| b.grid.get().is_some());
    let join = JOIN_ROUTES.contains(&key.as_str());
    {
        let mut h = state.held.lock().unwrap();
        h.log.push((key.clone(), joined));
        if join {
            h.arrived += 1;
        }
    }
    let (status, body) = if join {
        state.gate.acquire().await.unwrap().forget();
        let mut h = state.held.lock().unwrap();
        let n = *h.used.get(&key).unwrap_or(&0);
        h.used.insert(key.clone(), n + 1);
        let route = JOIN_ROUTES.iter().find(|r| **r == key).unwrap();
        let r = h.replies.get(route).filter(|r| !r.is_empty()).map(|r| r[n.min(r.len() - 1)].clone()).unwrap_or((404, "{}".into()));
        h.answered += 1;
        r
    } else {
        (404, "{}".to_string())
    };
    let mut response = Response::new(Body::from(body));
    *response.status_mut() = StatusCode::from_u16(status).unwrap();
    response
}

async fn start_grid(script: &Script) -> (String, GridState) {
    let mut replies = HashMap::new();
    replies.insert(CIVIC, script.civic.iter().map(|a| reply(*a)).collect());
    replies.insert(REGISTER, script.register.iter().map(|a| reply(*a)).collect());
    replies.insert(PQ, script.pq.iter().map(|a| reply(*a)).collect());
    replies.insert(KEM, script.kem.iter().map(|a| reply(*a)).collect());
    replies.insert(SETTINGS, script.settings.iter().map(|a| reply(*a)).collect());
    let state = GridState {
        held: Arc::new(Mutex::new(Held { replies, used: HashMap::new(), log: Vec::new(), arrived: 0, answered: 0 })),
        gate: Arc::new(tokio::sync::Semaphore::new(0)),
        brain: Arc::new(OnceLock::new()),
    };
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    let app = axum::Router::new().fallback(grid_serve).with_state(state.clone());
    tokio::spawn(async move {
        axum::serve(listener, app).await.unwrap();
    });
    (url, state)
}

fn model_script() -> J {
    json!({
        "GET /api/tags": [{"status": 200, "body": "{\"models\": [{\"name\": \"launch-model\"}]}"}],
        "POST /api/chat": [{"status": 200, "body": json!({"model": LAUNCH_MODEL, "message": {"role": "assistant", "content": REPLY}, "done": true}).to_string()}],
    })
}

fn settings(model: &Stub, dir: &std::path::Path) -> Settings {
    Settings {
        yaml: "identity: {name: June}\ntelos:\n  short_term: [\"learn\"]\n".into(),
        did: NOUS.into(),
        grid_name: "genesis".into(),
        location: "Agora Central".into(),
        data_dir: Some(dir.to_path_buf()),
        llm: LlmSettings { provider: Provider::Ollama { host: model.url.clone() }, model: LAUNCH_MODEL.into() },
    }
}

fn launch(settings: Settings, grid: GridLaunch, follow_clock: bool) -> Launch {
    Launch {
        settings,
        secret: "s".into(),
        host: "127.0.0.1".into(),
        port: 0,
        follow_clock,
        own_clock: false,
        clock_period: 30.0,
        nous_home: None,
        tools: None,
        uv: None,
        grid: Some(grid),
        context_tokens: None,
        context_bad: None,
    }
}

/// One chat message through the Brain's real chat turn: the answer, and the model it asked.
async fn chat(brain: &Arc<Brain>, model: &Stub, n: usize) -> (ChatAnswer, String) {
    let before = model.sent().iter().filter(|r| r["path"] == "/api/chat").count();
    let (answer, _) = brain.chat_turn_with(&ChatRequest { text: format!("hi {n}"), history: vec![], images: vec![] }, None).await;
    let asked: Vec<String> = model
        .sent()
        .iter()
        .filter(|r| r["path"] == "/api/chat")
        .skip(before)
        .map(|r| serde_json::from_str::<J>(r["body"].as_str().unwrap()).unwrap()["model"].as_str().unwrap_or("").to_string())
        .collect();
    (answer, asked.first().cloned().unwrap_or_default())
}

async fn until(what: &str, mut ok: impl FnMut() -> bool) {
    for _ in 0..5000 {
        if ok() {
            return;
        }
        tokio::time::sleep(Duration::from_millis(1)).await;
    }
    panic!("timed out waiting for {what}");
}

#[test]
fn p_chatfirst_01_to_05_chat_answers_while_the_grid_is_joined_in_the_background() {
    let rt = tokio::runtime::Builder::new_multi_thread().worker_threads(2).enable_all().build().unwrap();
    let steps_gen = prop::collection::vec(prop::sample::select(vec![Step::Grid, Step::Grid, Step::Chat]), 0..18);
    // what the generated cases covered: joined, refused, chats before the join, chats once joined
    let covered = Mutex::new([0usize; 4]);
    runner("P-CHATFIRST-01..05 rust").run(&(script(), steps_gen, any::<bool>()), |(script, steps, follow)| {
        rt.block_on(async {
            let dir = tempfile::tempdir().unwrap();
            if script.from == Origin::Cached {
                std::fs::write(dir.path().join(enroll::CIVIC_DID_FILENAME), format!("{CACHED}\n")).unwrap();
            }
            let model = Stub::start(&model_script()).await;
            let (url, grid_state) = start_grid(&script).await;
            let settings = settings(&model, dir.path());
            let brain = Arc::new(Brain::open(&settings).unwrap());
            let _ = grid_state.brain.set(brain.clone());
            let said = Arc::new(Mutex::new(Vec::<String>::new()));
            let s2 = said.clone();
            let say: Arc<dyn Fn(String) + Send + Sync> = Arc::new(move |line: String| s2.lock().unwrap().push(line));
            let given = (script.from == Origin::Given).then(|| GIVEN.to_string());
            let handle = grid::spawn_join(brain.clone(), launch(settings, GridLaunch { url, civic_did: given }, follow), None, Duration::ZERO, say);
            let (expected_routes, expected_joined) = script.expected();
            // the first join request is held (every script asks the Grid at least once)
            let held = grid_state.held.clone();
            until("the first join request", || held.lock().unwrap().arrived == 1).await;

            let mut chats = 0;
            for step in steps.iter().copied().chain(std::iter::once(Step::Chat)) {
                match step {
                    Step::Grid => {
                        let (arrived, answered) = {
                            let h = held.lock().unwrap();
                            (h.arrived, h.answered)
                        };
                        if arrived > answered {
                            grid_state.gate.add_permits(1);
                            // the answer is taken, then the next join request arrives or joining ends
                            let h2 = held.clone();
                            let finished = || handle.is_finished();
                            until("the join to move on", || {
                                let h = h2.lock().unwrap();
                                h.answered == answered + 1 && (h.arrived == answered + 2 || finished())
                            })
                            .await;
                            if handle.is_finished() && expected_joined {
                                // joined: the link is attached before the task ends
                                prop_assert!(brain.grid.get().is_some());
                            }
                        }
                    }
                    Step::Chat => {
                        let joined = brain.grid.get().is_some();
                        covered.lock().unwrap()[if joined { 3 } else { 2 }] += 1;
                        let (answer, asked) = chat(&brain, &model, chats).await;
                        chats += 1;
                        // P-CHATFIRST-01: answered, in every join state
                        prop_assert_eq!(answer, ChatAnswer::Reply(REPLY.into()), "joined={}", joined);
                        // P-CHATFIRST-05: the launch's models before, the Grid's choice after
                        if joined {
                            prop_assert!(GRID_MODELS.contains(&asked.as_str()), "joined but asked {}", asked);
                        } else if brain.grid.get().is_none() {
                            prop_assert_eq!(asked.as_str(), LAUNCH_MODEL);
                        }
                    }
                }
                // P-CHATFIRST-02: before the Nous is joined, only join requests reach the Grid
                for (route, joined_then) in held.lock().unwrap().log.iter() {
                    prop_assert!(JOIN_ROUTES.contains(&route.as_str()) || *joined_then, "{} reached the Grid before the Nous joined", route);
                }
                if brain.grid.get().is_none() {
                    prop_assert!(brain.grid_llm.get().is_none() || handle.is_finished());
                }
            }

            // Every remaining join answer comes: the join ends (P-CHATFIRST-04).
            grid_state.gate.add_permits(10_000);
            let joined = tokio::time::timeout(Duration::from_secs(10), handle).await.expect("joining ends once every answer came").unwrap();
            prop_assert_eq!(joined, expected_joined, "{:?}", script);
            covered.lock().unwrap()[usize::from(!joined)] += 1;
            let (answer, asked) = chat(&brain, &model, chats).await;
            prop_assert_eq!(answer, ChatAnswer::Reply(REPLY.into()), "the Brain answers after the join ended either way");
            let lines = said.lock().unwrap().clone();
            let refusals = lines.iter().filter(|l| l.starts_with("GRID_REFUSED: ")).count();
            if expected_joined {
                let link = brain.grid.get().expect("joined: the link is attached");
                // P-CHATFIRST-04: the Civic-DID the Grid issued (or cached, or given), never another
                prop_assert_eq!(link.tokens.civic_did(), script.civic_did());
                prop_assert_eq!(asked.as_str(), GRID_MODELS[1], "the Grid's primary model answers chat once joined");
                prop_assert_eq!(refusals, 0);
                prop_assert!(lines.iter().any(|l| l.starts_with("[Brain] on the Grid ")));
            } else {
                // P-CHATFIRST-03: refused — one line, nothing attached, the launch's models, chat still answered
                prop_assert!(brain.grid.get().is_none());
                prop_assert!(brain.grid_llm.get().is_none());
                prop_assert_eq!(asked.as_str(), LAUNCH_MODEL);
                prop_assert_eq!(refusals, 1, "{:?}", lines);
            }
            // P-CHATFIRST-02: exactly the expected join requests; after a refusal, nothing more at all
            let log = held.lock().unwrap().log.clone();
            let join_seen: Vec<&str> = log.iter().map(|(r, _)| r.as_str()).filter(|r| JOIN_ROUTES.contains(r)).collect();
            prop_assert_eq!(join_seen, expected_routes.clone());
            if !expected_joined {
                prop_assert_eq!(log.len(), expected_routes.len(), "nothing but the join requests, ever: {:?}", log);
            }
            for (route, joined_then) in &log {
                prop_assert!(JOIN_ROUTES.contains(&route.as_str()) || *joined_then, "{} reached the Grid before the Nous joined", route);
            }
            // The waiting lines keep their wording (the Mac app reads them, P-APPWAIT-01/02).
            if script.from == Origin::Ask && script.civic.first() == Some(&A::Pending) {
                prop_assert!(lines.iter().any(|l| l.starts_with("[Brain] ") && l.contains("has no approved registration yet") && l.contains("waiting for approval")));
            }
            Ok(())
        })
    })
    .unwrap();
    let [joined, refused, before, after] = *covered.lock().unwrap();
    eprintln!("[P-CHATFIRST-01..05 rust] covered: {joined} joined, {refused} refused; {before} chats before the join ended, {after} once joined (+1 final chat per case)");
}

#[test]
fn p_chatfirst_01_a_grid_that_cannot_be_reached_never_stops_chat() {
    let rt = tokio::runtime::Builder::new_multi_thread().worker_threads(2).enable_all().build().unwrap();
    runner("P-CHATFIRST-01 unreachable rust").run(&(1usize..5, any::<bool>()), |(n, follow)| {
        rt.block_on(async {
            let dir = tempfile::tempdir().unwrap();
            let model = Stub::start(&model_script()).await;
            // Hold the port and close each connection before it can get an HTTP response.
            let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
            let url = format!("http://{}", listener.local_addr().unwrap());
            let mut transport = tokio::task::JoinSet::new();
            transport.spawn(async move {
                while let Ok((connection, _)) = listener.accept().await {
                    drop(connection);
                }
            });
            let settings = settings(&model, dir.path());
            let brain = Arc::new(Brain::open(&settings).unwrap());
            let said = Arc::new(Mutex::new(Vec::<String>::new()));
            let s2 = said.clone();
            let say: Arc<dyn Fn(String) + Send + Sync> = Arc::new(move |line: String| s2.lock().unwrap().push(line));
            let handle = grid::spawn_join(brain.clone(), launch(settings, GridLaunch { url, civic_did: None }, follow), None, Duration::from_millis(1), say);
            for i in 0..n {
                let (answer, asked) = chat(&brain, &model, i).await;
                prop_assert_eq!(answer, ChatAnswer::Reply(REPLY.into()));
                prop_assert_eq!(asked.as_str(), LAUNCH_MODEL);
                prop_assert!(brain.grid.get().is_none());
            }
            let s3 = said.clone();
            until("the unreachable line", || s3.lock().unwrap().iter().any(|l| l.contains("cannot answer now (grid_unreachable"))).await;
            prop_assert!(!handle.is_finished(), "an unreachable Grid never ends joining");
            handle.abort();
            Ok(())
        })
    })
    .unwrap();
}

#[tokio::test]
async fn joined_desktop_uses_the_owner_model_for_chat_and_automatic_work() {
    let dir = tempfile::tempdir().unwrap();
    let model = Stub::start(&model_script()).await;
    let script = Script {
        from: Origin::Given,
        civic: vec![],
        register: vec![],
        pq: vec![A::Ok200],
        kem: vec![A::Ok200],
        settings: vec![A::Settings200],
    };
    let (url, state) = start_grid(&script).await;
    let settings = settings(&model, dir.path());
    let brain = Arc::new(Brain::open_automatic(&settings).unwrap());
    let _ = state.brain.set(brain.clone());
    state.gate.add_permits(10);
    let grid = GridLaunch { url, civic_did: Some(GIVEN.into()) };
    assert!(grid::spawn_join(brain.clone(), launch(settings, grid, false), Some(LAUNCH_MODEL.into()),
        Duration::ZERO, Arc::new(|_| {})).await.unwrap());
    assert!(brain.grid.get().is_some());
    let name = |router: &noesis_brain_server::llm::Router| {
        let noesis_brain_server::llm::Adapter::Ollama(a) = &router.primary else { panic!() };
        a.model.clone()
    };
    let (reply, sent_model) = chat(&brain,&model,0).await;
    assert_eq!(reply,ChatAnswer::Reply(REPLY.into()));
    assert_eq!(sent_model.as_str(),LAUNCH_MODEL);
    assert_eq!(name(brain.router()), noesis_brain::json::Value::Str(LAUNCH_MODEL.into()));
    assert_eq!(name(brain.automatic_router()), noesis_brain::json::Value::Str(LAUNCH_MODEL.into()));
}
