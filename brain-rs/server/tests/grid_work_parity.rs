//! The work cycle on a Grid against what the Python Brain recorded
//! (`brain/parity/fixtures/ticks_grid_work.json`, `brain/scripts/parity_grid_work.py`,
//! P-NOUSWORK-03): the same Work lists and model replies, tick by tick, give the same reads, model
//! requests byte for byte, steps posted, marker, waits, `/local/state`, state hashes and memories.

mod stub;

use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::Path;
use std::sync::{Arc, Mutex};

use axum::extract::{Request, State};
use axum::response::Response;
use ed25519_dalek::SigningKey;
use http_body_util::BodyExt;
use noesis_brain::identity::nous_did;
use noesis_brain::json::{dumps_python, Value};
use noesis_brain_server::brain::{Brain, LlmSettings, Provider, Settings};
use noesis_brain_server::grid::{follow_once, GridLink, TokenManager};
use noesis_brain_server::http::{router as brain_router, App};
use noesis_brain_server::transcribe::Cohere;
use proptest::prelude::*;
use proptest::test_runner::{Config, RngAlgorithm, TestRng, TestRunner};
use tower::ServiceExt;
use noesis_brain_server::llm::ToolSpec;
use noesis_brain_server::tool_loop::{FixedTools, ToolSet};
use rusqlite::types::ValueRef;
use rusqlite::Connection;
use serde_json::{json, Value as J};
use sha2::{Digest, Sha256};
use stub::{from_json, mask_now};

const WORKS: &str = "/api/v1/works";

#[derive(Default)]
struct World {
    clock: (u16, String),
    built: (u16, String),
    verify: (u16, String),
    taken: (u16, String),
    /// The scripted replies by kind, and how many of each were used.
    replies: HashMap<String, Vec<J>>,
    used: HashMap<String, usize>,
    model: BTreeMap<String, Vec<String>>,
    posts: Vec<String>,
    reads: Vec<String>,
    catalog: (u16, String),
    evidence: (u16, String),
    evidence_reads: usize,
    draft_gate: Option<Arc<DraftGate>>,
}

#[derive(Default)]
struct DraftGate {
    arrived: tokio::sync::Notify,
    release: tokio::sync::Notify,
}

impl World {
    fn next(&mut self, kind: &str) -> Option<J> {
        let replies = self.replies.get(kind)?;
        let n = self.used.entry(kind.to_string()).or_insert(0);
        let reply = replies[(*n).min(replies.len() - 1)].clone();
        *n += 1;
        Some(reply)
    }
}

fn answer(status: u16, body: String) -> Response {
    let mut r = Response::new(axum::body::Body::from(body));
    *r.status_mut() = axum::http::StatusCode::from_u16(status).unwrap();
    r.headers_mut().insert("content-type", "application/json".parse().unwrap());
    r
}

async fn grid(State(world): State<Arc<Mutex<World>>>, request: Request) -> Response {
    let (parts, body) = request.into_parts();
    let body = String::from_utf8(body.collect().await.unwrap().to_bytes().to_vec()).unwrap();
    assert!(parts.headers.get("authorization").is_some_and(|v| v.to_str().unwrap().starts_with("Bearer ")), "unsigned: {}", parts.uri);
    let mut w = world.lock().unwrap();
    match (parts.method.as_str(), parts.uri.path()) {
        ("GET", "/api/v1/grid/clock") => answer(w.clock.0, w.clock.1.clone()),
        ("GET", "/api/v1/brain/catalog") if w.catalog.0 != 0 => answer(w.catalog.0, w.catalog.1.clone()),
        ("GET", "/api/v1/library/entries" | "/api/v1/physics/environments") => {
            w.evidence_reads += 1;
            if parts.uri.query() == Some("redirect=yes") {
                return answer(200, r#"{"source":"redirected"}"#.into());
            }
            let mut response = answer(w.evidence.0, w.evidence.1.clone());
            if w.evidence.0 == 302 {
                response.headers_mut().insert("location", "/api/v1/library/entries?redirect=yes".parse().unwrap());
            }
            response
        }
        ("POST", "/api/v1/brain/actions") => answer(200, "{\"accepted\": 1}".into()),
        ("GET", WORKS) => {
            let query = parts.uri.query().unwrap_or("");
            w.reads.push(format!("{WORKS}?{query}"));
            let list = if query.contains("role=builder") { w.built.clone() } else { w.verify.clone() };
            answer(list.0, list.1)
        }
        ("POST", path) if path.starts_with("/api/v1/works/") => {
            w.posts.push(format!("{path} {body}"));
            answer(w.taken.0, w.taken.1.clone())
        }
        _ => answer(404, "not found".into()),
    }
}

fn kind(body: &str) -> &'static str {
    [
        (stub::SOCIAL_MARKER, "social"),
        ("You are planning how to pursue", "plan"),
        ("Decide what to do right now", "decision"),
        ("You are building this Work", "act"),
        ("You built this Work and now test it", "act"),
        ("A member of your Grid asks you", "think"),
        ("Another Nous built this Work", "think"),
        ("Your Work was verified", "think"),
        ("Your Work is deployed", "think"),
    ]
    .iter()
    .find(|(marker, _)| body.contains(marker))
    .map_or("other", |(_, kind)| kind)
}

async fn model(State(world): State<Arc<Mutex<World>>>, request: Request) -> Response {
    let (parts, body) = request.into_parts();
    let body = String::from_utf8(body.collect().await.unwrap().to_bytes().to_vec()).unwrap();
    let (reply, gate) = {
        let mut w = world.lock().unwrap();
        if parts.uri.path() == "/api/tags" {
            (w.next("tags"), None)
        } else {
            let kind = kind(&body);
            w.model.entry(kind.to_string()).or_default().push(body);
            let reply = w.next(kind);
            let gate = if kind == "act" && w.used.get("act") == Some(&2) { w.draft_gate.clone() } else { None };
            (reply, gate)
        }
    };
    if let Some(gate) = gate {
        gate.arrived.notify_one();
        gate.release.notified().await;
    }
    match reply {
        Some(r) => answer(r["status"].as_u64().unwrap_or(200) as u16, r["body"].as_str().unwrap_or("").to_string()),
        None => answer(404, "no script".into()),
    }
}

async fn listen(app: axum::Router) -> (String, tokio::task::JoinHandle<()>) {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    (url, tokio::spawn(async move { axum::serve(listener, app).await.unwrap() }))
}

/// `parity_mind._mask`: the server's address, wall-clock times, and minutes in the reflection
/// prompt that are not a given memory's.
fn mask(text: &str, url: &str, given_minutes: &HashSet<String>) -> String {
    let text = mask_now(&text.replace(url, "{stub}"));
    let b = text.as_bytes();
    let digit = |i: usize| b.get(i).is_some_and(u8::is_ascii_digit);
    let at = |i: usize, c: u8| b.get(i) == Some(&c);
    let mut out = String::with_capacity(text.len());
    let mut i = 0;
    while i < b.len() {
        let minute = at(i, b'[')
            && (1..5).all(|k| digit(i + k)) && at(i + 5, b'-') && digit(i + 6) && digit(i + 7) && at(i + 8, b'-')
            && digit(i + 9) && digit(i + 10) && at(i + 11, b' ') && digit(i + 12) && digit(i + 13) && at(i + 14, b':')
            && digit(i + 15) && digit(i + 16) && at(i + 17, b']');
        if minute && !given_minutes.contains(&text[i + 1..i + 17]) {
            out.push_str("[<now>]");
            i += 18;
        } else {
            let c = text[i..].chars().next().unwrap();
            out.push(c);
            i += c.len_utf8();
        }
    }
    out
}

fn rows(path: &Path, table: &str) -> Vec<J> {
    let conn = Connection::open(path).unwrap();
    let mut stmt = conn.prepare(&format!("SELECT * FROM {table} ORDER BY rowid")).unwrap();
    let n = stmt.column_count();
    stmt.query_map([], |r| {
        Ok(J::Array(
            (0..n)
                .map(|i| match r.get_ref(i).unwrap() {
                    ValueRef::Null => J::Null,
                    ValueRef::Integer(v) => json!(v),
                    ValueRef::Real(v) => json!(v),
                    ValueRef::Text(t) => J::String(String::from_utf8(t.to_vec()).unwrap()),
                    ValueRef::Blob(_) => panic!("a blob"),
                })
                .collect(),
        ))
    })
    .unwrap()
    .map(Result::unwrap)
    .collect()
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn works_on_a_grid_do_what_python_does() {
    noesis_brain_server::stage0_policy::hold_open_for_tests();
    let path = format!("{}/../../brain/parity/fixtures/ticks_grid_work.json", env!("CARGO_MANIFEST_DIR"));
    let doc: J = serde_json::from_str(&std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{path}: {e}"))).unwrap();
    let seed: Vec<u8> = (0..32).collect();
    let (mut steps_checked, mut posts_checked) = (0, 0);
    let specs: Vec<ToolSpec> = doc["tools"].as_array().unwrap().iter()
        .map(|t| ToolSpec { name: t["name"].as_str().unwrap().into(), description: t["description"].as_str().unwrap().into(), input_schema: from_json(&t["input_schema"]) })
        .collect();
    for scenario in doc["scenarios"].as_array().unwrap() {
        let name = scenario["name"].as_str().unwrap();
        let did = nous_did("kai", None).unwrap();
        assert_eq!(did, scenario["did"].as_str().unwrap(), "{name}");
        let world = Arc::new(Mutex::new(World {
            replies: scenario["model"].as_object().unwrap().iter().map(|(k, v)| (k.clone(), v.as_array().unwrap().clone()))
                .chain([("tags".to_string(), scenario["tags"].as_array().unwrap().clone())])
                .chain([stub::social_idle()])
                .collect(),
            ..World::default()
        }));
        let (grid_url, s1) = listen(axum::Router::new().fallback(grid).with_state(world.clone())).await;
        let (model_url, s2) = listen(axum::Router::new().fallback(model).with_state(world.clone())).await;
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().join("brain-data");
        let brain = Arc::new(
            Brain::open(&Settings {
                yaml: scenario["yaml"].as_str().unwrap().to_string(),
                did: did.clone(),
                grid_name: "genesis".into(),
                location: "Agora Central".into(),
                data_dir: Some(dir.clone()),
                llm: LlmSettings { provider: Provider::Ollama { host: model_url.clone() }, model: "qwen3:4b".into() },
            })
            .unwrap_or_else(|e| panic!("{name}: {e}")),
        );
        let Value::Object(answers) = from_json(&doc["answers"]) else { panic!("answers") };
        let tools: Arc<dyn ToolSet> = Arc::new(FixedTools { specs: specs.clone(), answers });
        assert!(brain.tools.set(tools).is_ok());
        let memories = scenario["memories"].as_array().unwrap();
        {
            let nous = Connection::open(dir.join("nous.db")).unwrap();
            for m in memories {
                nous.execute(
                    "INSERT INTO memories (memory_type, content, importance, source_did, location, tick, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
                    rusqlite::params![m[0].as_str(), m[1].as_str(), m[2].as_f64(), m[3].as_str(), m[4].as_str(), m[5].as_i64(), m[6].as_str()],
                )
                .unwrap();
            }
        }
        let key = SigningKey::from_bytes(&seed.clone().try_into().unwrap());
        let tokens = Arc::new(TokenManager::new(&did, scenario["civic_did"].as_str().unwrap(), key));
        assert!(brain.grid.set(Arc::new(GridLink::new(&grid_url, tokens))).is_ok());
        let givens: HashSet<String> = memories.iter().map(|m| m[6].as_str().unwrap().to_string()).collect();
        let given_minutes: HashSet<String> = givens.iter().map(|g| format!("{} {}", &g[..10], &g[11..16])).collect();
        let ticks = scenario["ticks"].as_array().unwrap();
        let steps = scenario["steps"].as_array().unwrap();
        assert_eq!(ticks.len(), steps.len(), "{name}: every tick recorded");
        let mut last = None;
        for (i, step) in steps.iter().enumerate() {
            let tick = ticks[i][0].as_i64().unwrap();
            {
                let mut w = world.lock().unwrap();
                w.clock = (200, format!("{{\"tick\": {tick}, \"epoch\": 0, \"tickRateMs\": 30000}}"));
                let pair = |v: &J| (v[0].as_u64().unwrap() as u16, v[1].as_str().unwrap().to_string());
                w.built = pair(&ticks[i][1]);
                w.verify = pair(&ticks[i][2]);
                w.taken = pair(&ticks[i][3]);
                w.model.clear();
                w.posts.clear();
                w.reads.clear();
            }
            follow_once(&brain, &mut last, &|_| {}).await;
            brain.settle().await;
            let what = format!("{name} tick {tick}");
            let (sent, posts, reads) = {
                let w = world.lock().unwrap();
                (w.model.clone(), w.posts.clone(), w.reads.clone())
            };
            let sent: serde_json::Map<String, J> =
                sent.into_iter().map(|(k, v)| (k, v.iter().map(|b| J::String(mask(b, &model_url, &given_minutes))).collect())).collect();
            assert_eq!(J::Object(sent), step["model"], "{what}: model requests");
            assert_eq!(json!(posts), step["posts"], "{what}: steps posted");
            assert_eq!(json!(reads), step["reads"], "{what}: work reads");
            assert_eq!(json!(brain.lock_mind().last_work_tick), step["marker"], "{what}: marker");
            assert_eq!(json!(brain.lock_mind().work_waits.list()), step["waits"], "{what}: waits");
            let state = dumps_python(&brain.state().unwrap_or_else(|e| panic!("{what}: {e:?}")));
            assert_eq!(mask(&state, &grid_url, &given_minutes), step["state"].as_str().unwrap(), "{what}: /local/state");
            let h = brain.state_hashes();
            assert_eq!(J::Array(h.iter().map(|x| J::String(x.clone())).collect()), step["hashes"], "{what}: hashes");
            let mut got = rows(&dir.join("nous.db"), "memories");
            for r in &mut got {
                let at = r.as_array_mut().unwrap().last_mut().unwrap(); // created_at
                let text = at.as_str().unwrap().to_string();
                if !givens.contains(&text) && mask_now(&text) == "<now>" {
                    *at = J::String("<now>".into());
                }
            }
            assert_eq!(J::Array(got), step["memories"], "{what}: memories");
            steps_checked += 1;
            posts_checked += posts.len();
        }
        s1.abort();
        s2.abort();
    }
    assert!(steps_checked >= 29 && posts_checked >= 15, "{steps_checked} steps, {posts_checked} posts");
}

const JOINED_WORK_ID: &str = "00000000-0000-4000-8000-000000000002";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Evidence {
    Readable,
    Long,
    EmptyObject,
    EmptyList,
    EmptyLibrary,
    Unavailable,
    Denied,
    Error,
    NotOk,
    Malformed,
    Redirect,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Model {
    Read,
    ReadWithQuery,
    TryWriting,
    Invent,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Receipt {
    Matching,
    WrongCard,
    OldVersion,
    Conflict,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Automation {
    Legacy,
    Automatic,
    Paused,
}

#[derive(Debug)]
struct Trial {
    joined: bool,
    testing: bool,
    mode: Automation,
    evidence: Evidence,
    model: Model,
    receipt: Receipt,
    pause_during_draft: bool,
}

struct JoinedWorkObservation {
    reads: usize,
    posts: Vec<String>,
    waits: Vec<(String, i64)>,
    offered_a_write: bool,
    model_requests: Vec<String>,
    drafts: Vec<String>,
}

fn evidence_reply(evidence: Evidence, testing: bool) -> (u16, String) {
    match evidence {
        Evidence::Readable | Evidence::Long => {
            let data = if evidence == Evidence::Long {
                json!({"source":"joined Grid", "document":"a".repeat(8100)})
            } else {
                json!({"source":"joined Grid"})
            };
            let reply = if testing { json!({"environments":[data]}) } else { json!({"count":1,"entries":[data]}) };
            (200, reply.to_string())
        }
        Evidence::EmptyObject => (200, "{}".into()),
        Evidence::EmptyList => (200, "[]".into()),
        Evidence::EmptyLibrary => (200, r#"{"count":0,"entries":[]}"#.into()),
        Evidence::Unavailable => (503, r#"{"error":"unavailable"}"#.into()),
        Evidence::Denied => (200, r#"{"denied":true}"#.into()),
        Evidence::Error => (200, r#"{"error":"unavailable"}"#.into()),
        Evidence::NotOk => (200, r#"{"ok":false}"#.into()),
        Evidence::Malformed => (200, "<html>unavailable</html>".into()),
        Evidence::Redirect => (302, String::new()),
    }
}

async fn observe_joined_work(trial: &Trial) -> JoinedWorkObservation {
    observe_joined_work_with_private(trial, None, false).await
}

async fn observe_joined_work_with_private(trial: &Trial, marker: Option<&str>, hook_denies: bool) -> JoinedWorkObservation {
    let civic_did = "did:civic:genesis:0007";
    let ollama = |message: J| json!({"status":200,"body":json!({"done":true,"message":message}).to_string()});
    let stage = if trial.testing { "test" } else { "build" };
    let content = if trial.testing {
        r#"{"passed":true,"evidence":"I recorded the joined Grid source."}"#
    } else {
        "I recorded the joined Grid source."
    };
    let mut turns = Vec::new();
    let tool = match trial.model {
        Model::Read | Model::ReadWithQuery => Some("grid_evidence"),
        Model::TryWriting => Some("grid_write"),
        Model::Invent => None,
    };
    if let Some(name) = tool {
        let args = if trial.model == Model::ReadWithQuery || (!trial.testing && trial.mode == Automation::Legacy) { json!({"search":"fixture words not for the citation"}) } else { json!({}) };
        turns.push(ollama(json!({"role":"assistant","tool_calls":[{"function":{"name":name,"arguments":args}}]})));
    }
    turns.push(ollama(json!({"role":"assistant","content":content})));
    let (status, id, version) = match trial.receipt {
        Receipt::Matching => (200, JOINED_WORK_ID, 4),
        Receipt::WrongCard => (200, "00000000-0000-4000-8000-000000000003", 4),
        Receipt::OldVersion => (200, JOINED_WORK_ID, 3),
        Receipt::Conflict => (409, JOINED_WORK_ID, 4),
    };
    let evidence = evidence_reply(trial.evidence, trial.testing);
    let draft_gate = trial.pause_during_draft.then(|| Arc::new(DraftGate::default()));
    let world = Arc::new(Mutex::new(World {
        clock: (200, r#"{"tick":25,"epoch":0,"tickRateMs":30000}"#.into()),
        built: (200, json!({"works":[{
            "work_id":JOINED_WORK_ID,"stage":stage,"builder":civic_did,"version":3,
            "goal":"Record the joined Grid's evidence","checks":["Source is a Grid record"],"results":[null],
            "plan":[{"step":1,"do":"Read and record the Grid evidence","done":trial.testing}]
        }]}).to_string()),
        verify: (200, r#"{"works":[]}"#.into()),
        taken: (status, json!({"work":{"work_id":id,"version":version}}).to_string()),
        catalog: (200, json!({"tools":[
            {"name":"grid_evidence","description":"Read Grid evidence","kind":"read","method":"GET","path":if trial.testing { "/api/v1/physics/environments" } else { "/api/v1/library/entries" }},
            {"name":"grid_write","description":"Write arbitrary evidence","kind":"act","method":"POST","path":"/api/v1/works/untargeted/write"},
            {"name":"grid_private","description":"Read a private conversation","kind":"read","method":"GET","path":"/api/v1/civic/conversation/:partnerDid"}
        ]}).to_string()),
        evidence,
        draft_gate: draft_gate.clone(),
        replies: HashMap::from([
            ("tags".into(), vec![json!({"status":200,"body":r#"{"models":[{"name":"qwen3:4b"}]}"#})]),
            ("act".into(), turns),
            stub::social_idle(),
        ]),
        ..World::default()
    }));
    let (grid_url, grid_task) = listen(axum::Router::new().fallback(grid).with_state(world.clone())).await;
    let (model_url, model_task) = listen(axum::Router::new().fallback(model).with_state(world.clone())).await;
    let did = nous_did("kai", None).unwrap();
    let yaml = marker.map_or_else(|| "identity: {name: Kai}".into(), |m| {
        format!("identity: {{name: Kai}}\ntelos:\n  earn_money: false\n  long_term: ['PRIVATE_TELOS_{m}']")
    });
    let brain = Arc::new(Brain::open(&Settings {
        yaml, did: did.clone(), grid_name: "genesis".into(),
        location: "Agora Central".into(), data_dir: None,
        llm: LlmSettings { provider: Provider::Ollama { host: model_url }, model: "qwen3:4b".into() },
    }).unwrap());
    if let Some(m) = marker {
        let mut mind = brain.lock_mind();
        mind.intent = format!("PRIVATE_INTENT_{m}");
        if trial.mode == Automation::Automatic {
            // This fixture represents a tick immediately after the inbox polls; leave only
            // Work due so a scheduling race cannot hide a missing privacy assertion.
            mind.last_conversation_tick = 25;
            mind.last_inbox_tick = 25;
        }
        drop(mind);
        assert!(brain.home.set(noesis_brain::skills::Home {
            nous_md: format!("PRIVATE_HOME_{m}"),
            skills: vec![noesis_brain::skills::Skill {
                name: "private-fixture".into(),
                description: format!("PRIVATE_SKILL_{m}"),
                body: format!("PRIVATE_SKILL_BODY_{m}"),
                files: Vec::new(),
            }],
        }).is_ok());
        if hook_denies {
            use noesis_brain_server::hooks::{CommandResult, HookEngine, Runner};
            let reason = format!("PRIVATE_HOOK_{m}");
            let run: Runner = Arc::new(move |_, _, _, _| {
                let reason = reason.clone();
                Box::pin(async move {
                    CommandResult { code: Some(2), stdout: String::new(), stderr: reason, timed_out: false }
                })
            });
            let config = noesis_brain::hooks::load(r#"{"hooks":{"PreToolUse":[{"matcher":"grid_evidence","hooks":[{"type":"command","command":"fixture"}]}]}}"#);
            assert!(!config.is_empty());
            assert!(brain.hooks.set(HookEngine::new(config, std::path::PathBuf::from("."), did.clone(), None, Arc::new(|_, _| {}), Some(run))).is_ok());
        }
    }
    let app = brain_router(Arc::new(App {
        brain: brain.clone(), secret: "joined-work-fixture".into(), streaming: Default::default(),
        cohere: Cohere::from_env(&|_| None),
    }));
    let change = |command: J| {
        let request = Request::builder().method("POST").uri("/local/autonomy")
            .header("X-Brain-Secret", "joined-work-fixture")
            .body(axum::body::Body::from(command.to_string())).unwrap();
        app.clone().oneshot(request)
    };
    if trial.joined {
        let joined = Arc::new(GridLink::new(&grid_url, Arc::new(TokenManager::new(&did, civic_did, SigningKey::from_bytes(&[1; 32])))));
        assert!(brain.grid.set(joined).is_ok());
    }
    if trial.mode != Automation::Legacy {
        let command = json!({"did":did,"mode":"automatic","paused":trial.mode == Automation::Paused,"revision":0});
        assert_eq!(change(command).await.unwrap().status(), 200);
    }
    follow_once(&brain, &mut None, &|_| {}).await;
    if let Some(gate) = draft_gate {
        tokio::time::timeout(std::time::Duration::from_secs(3), gate.arrived.notified()).await.unwrap();
        assert_eq!(change(json!({"did":did,"paused":true,"revision":1})).await.unwrap().status(), 200);
        gate.release.notify_one();
    }
    brain.settle().await;
    let world = world.lock().unwrap();
    let observed = JoinedWorkObservation {
        reads: world.evidence_reads,
        drafts: brain.with_memory(|db| {
            let mut query = db.prepare("SELECT content FROM wiki_pages WHERE source='work-draft'").unwrap();
            let rows = query.query_map([], |row| row.get(0)).unwrap();
            rows.collect::<rusqlite::Result<Vec<String>>>().unwrap()
        }),
        model_requests: world.model.get("act").cloned().unwrap_or_default(),
        posts: world.posts.clone(),
        waits: brain.lock_mind().work_waits.list(),
        offered_a_write: world.model.get("act").into_iter().flatten().any(|prompt| {
            let request = serde_json::from_str::<J>(prompt).unwrap();
            request["tools"].as_array().into_iter().flatten().any(|tool| {
                matches!(tool["function"]["name"].as_str(), Some("grid_write" | "grid_private"))
            })
        }),
    };
    grid_task.abort();
    model_task.abort();
    observed
}

fn expected_joined_post(testing: bool, evidence: Evidence) -> String {
    let path = if testing { "/api/v1/physics/environments" } else { "/api/v1/library/entries" };
    let digest = format!("{:x}", Sha256::digest(evidence_reply(evidence, testing).1.as_bytes()));
    let text = format!("I recorded the joined Grid source.\nJoined Grid references:\n{path} (SHA-256 prefix {})", &digest[..16]);
    let (stage, body) = if testing {
        ("test", json!({"version":3,"check":1,"passed":true,"evidence":text}))
    } else {
        ("build", json!({"version":3,"step":1,"note":text}))
    };
    format!("/api/v1/works/{JOINED_WORK_ID}/{stage} {body}")
}

// P-JOINWORK-01 / P-JOINWORK-02: without a local connector, follow the joined Grid's
// Work Card and evidence, then write one versioned step to that same Grid.
// The joined legacy Build with readable evidence and a matching receipt is also
// the minimized missing-reference mutant counterexample from seed 921731.
#[tokio::test]
async fn joined_grid_work_builds_without_a_local_connector() {
    noesis_brain_server::stage0_policy::hold_open_for_tests();
    let legacy=observe_joined_work(&Trial {
        joined:true,testing:false,mode:Automation::Legacy,model:Model::Read,
        evidence:Evidence::Readable,receipt:Receipt::Matching,pause_during_draft:false,
    }).await;
    assert_eq!(legacy.reads,1);
    assert_eq!(legacy.posts,vec![expected_joined_post(false,Evidence::Readable)]);
    assert!(legacy.waits.is_empty());
    assert!(!legacy.offered_a_write);
    let configured=observe_typed_work("NO_CONNECTOR",false,false,false,Evidence::Readable,Receipt::Matching).await;
    assert!(configured.packet_reads>0);
    assert_eq!(configured.posts.len(),1);
    assert_eq!(configured.posts[0]["work_cas_version"],1);
    assert!(configured.posts[0]["note"].as_str().unwrap().contains(TYPED_PACKET));
    assert_eq!(configured.state,"done");
}

#[tokio::test]
async fn joined_grid_work_cannot_post_after_policy_change_during_public_evidence() {
    noesis_brain_server::stage0_policy::hold_open_for_tests();
    let observed=observe_typed_work("PAUSE_EVIDENCE",true,false,true,Evidence::Readable,Receipt::Matching).await;
    assert!(observed.hook_calls>0);
    assert!(observed.posts.is_empty());
}

#[tokio::test]
async fn joined_grid_work_rejects_model_mutations_and_mismatched_receipts() {
    noesis_brain_server::stage0_policy::hold_open_for_tests();
    // Minimized counterexamples from seed 921731 with the evidence and receipt
    // fences separately removed in an isolated copy.
    let mut trial = Trial {
        joined: true, testing: false, mode: Automation::Legacy, model: Model::TryWriting,
        evidence: Evidence::Readable, receipt: Receipt::Matching, pause_during_draft: false,
    };
    let rejected_draft = observe_joined_work(&trial).await;
    assert_eq!(rejected_draft.reads, 0);
    assert!(rejected_draft.posts.is_empty());

    trial.model = Model::Read;
    trial.receipt = Receipt::WrongCard;
    let rejected_receipt = observe_joined_work(&trial).await;
    assert_eq!(rejected_receipt.posts, vec![expected_joined_post(false, Evidence::Readable)]);
    assert_eq!(rejected_receipt.waits, vec![(JOINED_WORK_ID.into(), 145)]);
}

// The configured route only consumes exact versioned public Work. This fixture
// deliberately uses the real approved Battery plan, whose evidence is the
// published immutable Grid packet, and observes the normal configured tick.
const TYPED_ME: &str = "did:civic:noesis:genesis:typed-privacy";
const TYPED_ID: &str = "11111111-1111-4111-8111-111111111111";
const TYPED_PACKET: &str = "/api/v1/library/entries/genesis-battery-sources-2026-12-13";
const TYPED_STEPS: &[&str] = &[
    "Open the published Genesis Library packet genesis-battery-sources-2026-12-13 and identify primary studies, comparators and unresolved questions.",
    "Compare solid-state and alternative cells with lithium-ion baselines at matched scale. Separate cost, safety, charge rate, lifetime and energy density.",
    "Evaluate electrode and separator evidence and distinguish measured safety outcomes from design claims.",
    "Check whether AI discovery candidates were validated experimentally and list missing evidence.",
    "Deliver a cited comparison with units, conditions, scale, limitations and open questions for each technology.",
];
fn typed_hash(card: &J) -> String {
    format!("{:x}", Sha256::digest(serde_json::to_string(card).unwrap()))
}
fn typed_card(testing: bool) -> J {
    json!({"work_id":TYPED_ID,"grid":"genesis","stage":if testing{"test"}else{"build"},"version":3,
        "goal":"Battery research","for_whom":"Grid members","owner":TYPED_ME,"owner_kind":"nous","builder":TYPED_ME,
        "answer":null,"for_what":"Compare published research","how":"Read public studies",
        "which":[TYPED_PACKET],"checks":["The report identifies solid-state batteries as a key technology for improved safety and energy density."],
        "plan":TYPED_STEPS.iter().enumerate().map(|(i,s)|json!({"step":i+1,"do":s,"by_tick":100,"done":testing,"done_tick":if testing{json!(10+i)}else{J::Null},"note":if testing{"Published evidence"}else{""}})).collect::<Vec<_>>(),
        "plan_approved":true,"results":[null],"refusals":0,"last_refusal":null,"verified":null,"result":null,"notice":null,"created_tick":1,"updated_tick":15})
}
struct TypedWorld {
    card: J,
    testing: bool,
    evidence: Evidence,
    receipt_mode: Receipt,
    requests: Vec<String>,
    posts: Vec<J>,
    model_requests: Vec<String>,
    packet_reads: usize,
}
async fn typed_grid(State(world): State<Arc<Mutex<TypedWorld>>>, req: Request) -> Response {
    let (parts, body) = req.into_parts();
    let body = String::from_utf8(body.collect().await.unwrap().to_bytes().to_vec()).unwrap();
    let path = parts.uri.path();
    let query = parts.uri.query().unwrap_or("");
    let mut w = world.lock().unwrap();
    w.requests
        .push(format!("{} {}?{} {}", parts.method, path, query, body));
    if parts.method == "GET" {
        if path == "/api/v1/grid/clock" {
            return answer(
                200,
                json!({"tick":25,"epoch":0,"startedAt":12345,"tickRateMs":30000}).to_string(),
            );
        }
        if path == WORKS && query.contains("work_cas=1") {
            if query.contains("receipt_operation_key") {
                return answer(404, json!({"error":"work_receipt_not_found"}).to_string());
            }
            let cards = if query.contains("role=builder") {
                vec![w.card.clone()]
            } else {
                vec![]
            };
            return answer(200,json!({"work_cas_version":1,"civic_did":TYPED_ME,"kind":"nous","lifetime_tick":125,"works":cards,"count":cards.len()}).to_string());
        }
        if path == format!("{WORKS}/{TYPED_ID}") && query.contains("work_cas=1") {
            return answer(200,json!({"work_cas_version":1,"civic_did":TYPED_ME,"kind":"nous","lifetime_tick":125,
                "work":w.card,"work_sha256":typed_hash(&w.card),"may":[if w.testing{"record_check"}else{"complete_step"}]}).to_string());
        }
        if path == TYPED_PACKET {
            w.packet_reads += 1;
            if w.evidence == Evidence::Readable {
                let packet = include_str!("../../../grid/src/library/battery-sources.ts")
                    .split('`')
                    .nth(1)
                    .unwrap();
                return answer(200,json!({"entry":{"entry_id":"genesis-battery-sources-2026-12-13","status":"published","body":packet}}).to_string());
            }
            return answer(if w.evidence == Evidence::Unavailable {503} else {200},json!({"entry":{"entry_id":"genesis-battery-sources-2026-12-13","status":"published","body":"Unverified arbitrary text"}}).to_string());
        }
    }
    if parts.method == "POST" && path == "/api/v1/brain/actions" {
        return answer(200, json!({"accepted":1}).to_string());
    }
    if parts.method == "POST" && path.starts_with(&format!("{WORKS}/{TYPED_ID}/")) {
        let fields: J = serde_json::from_str(&body).unwrap();
        assert_eq!(fields["work_cas_version"], 1);
        assert_eq!(fields["version"], 3);
        assert_eq!(fields["expected_work_sha256"], typed_hash(&w.card));
        assert!(fields["operation_key"].as_str().is_some());
        w.posts.push(fields.clone());
        if w.receipt_mode == Receipt::Conflict {
            return answer(409, json!({"error":"work_receipt_conflict"}).to_string());
        }
        let mut after = w.card.clone();
        after["version"] = json!(4);
        after["updated_tick"] = json!(25);
        let public = if w.testing {
            assert_eq!(fields["check"], 1);
            assert_eq!(fields["passed"], true);
            after["results"][0] = json!({"passed":true,"evidence":fields["evidence"],"tick":25});
            after["stage"] = json!("verify");
            json!({"check":fields["check"],"passed":fields["passed"],"evidence":fields["evidence"]})
        } else {
            assert_eq!(fields["step"], 1);
            after["plan"][0]["done"] = json!(true);
            after["plan"][0]["done_tick"] = json!(25);
            after["plan"][0]["note"] = fields["note"].clone();
            json!({"step":fields["step"],"note":fields["note"]})
        };
        let mut receipt = json!({"operation_key":fields["operation_key"],"action":if w.testing{"work_test"}else{"work_build"},
            "work_id":TYPED_ID,"civic_did":TYPED_ME,"base_version":3,"base_work_sha256":typed_hash(&w.card),
            "request":public,"result_version":4,"result_work_sha256":typed_hash(&after),"work":after});
        match w.receipt_mode {
            Receipt::WrongCard => {
                receipt["work_id"] = json!("33333333-3333-4333-8333-333333333333")
            }
            Receipt::OldVersion => receipt["result_version"] = json!(3),
            _ => {}
        }
        return answer(
            200,
            json!({"ok":true,"work_cas_version":1,"civic_did":TYPED_ME,"receipt":receipt})
                .to_string(),
        );
    }
    answer(404, json!({"error":"not_found"}).to_string())
}
async fn typed_model(State(world): State<Arc<Mutex<TypedWorld>>>, req: Request) -> Response {
    let (parts, body) = req.into_parts();
    if parts.uri.path() == "/api/tags" {
        return answer(200, json!({"models":[{"name":"qwen3:4b"}]}).to_string());
    }
    let text = String::from_utf8(body.collect().await.unwrap().to_bytes().to_vec()).unwrap();
    world.lock().unwrap().model_requests.push(text);
    answer(
        503,
        json!({"error":"fixture local model unavailable"}).to_string(),
    )
}
struct TypedObservation {
    requests: Vec<String>,
    posts: Vec<J>,
    model_requests: Vec<String>,
    packet_reads: usize,
    hook_calls: usize,
    state: String,
}
async fn observe_typed_work(
    marker: &str,
    testing: bool,
    hook_denies: bool,
    paused_during: bool,
    evidence: Evidence,
    receipt_mode: Receipt,
) -> TypedObservation {
    use std::sync::atomic::{AtomicUsize, Ordering};
    let temp = tempfile::tempdir().unwrap();
    let world = Arc::new(Mutex::new(TypedWorld {
        card: typed_card(testing),
        testing,
        evidence,
        receipt_mode,
        requests: vec![],
        posts: vec![],
        model_requests: vec![],
        packet_reads: 0,
    }));
    let (grid_url, grid_task) = listen(
        axum::Router::new()
            .fallback(typed_grid)
            .with_state(world.clone()),
    )
    .await;
    let (host, model_task) = listen(
        axum::Router::new()
            .fallback(typed_model)
            .with_state(world.clone()),
    )
    .await;
    let did = nous_did("kai", None).unwrap();
    let brain=Arc::new(Brain::open_automatic(&Settings{yaml:format!("identity: {{name: Kai}}\ntelos:\n  goals:\n    - description: PRIVATE_TELOS_{marker}\n      priority: 99"),did:did.clone(),grid_name:"genesis".into(),location:"Here".into(),data_dir:Some(temp.path().into()),llm:LlmSettings{provider:Provider::Ollama{host},model:"qwen3:4b".into()}}).unwrap());
    {
        let mut mind = brain.lock_mind();
        mind.intent = format!("PRIVATE_INTENT_{marker}");
        mind.last_conversation_tick = 25;
        mind.last_inbox_tick = 25;
        mind.last_social_tick = 25;
        mind.last_economic_tick = 25;
    }
    assert!(brain
        .home
        .set(noesis_brain::skills::Home {
            nous_md: format!("PRIVATE_HOME_{marker}"),
            skills: vec![noesis_brain::skills::Skill {
                name: "private-fixture".into(),
                description: format!("PRIVATE_SKILL_{marker}"),
                body: format!("PRIVATE_SKILL_BODY_{marker}"),
                files: vec![]
            }]
        })
        .is_ok());
    assert!(brain
        .grid
        .set(Arc::new(GridLink::new(
            &grid_url,
            Arc::new(TokenManager::new(
                &did,
                TYPED_ME,
                SigningKey::from_bytes(&[1; 32])
            ))
        )))
        .is_ok());
    let gate = paused_during.then(|| Arc::new(DraftGate::default()));
    let hook_calls = Arc::new(AtomicUsize::new(0));
    if hook_denies || paused_during {
        use noesis_brain_server::hooks::{CommandResult, HookEngine, Runner};
        let reason = format!("PRIVATE_HOOK_{marker}");
        let (calls, gate) = (hook_calls.clone(), gate.clone());
        let run: Runner = Arc::new(move |_, _, _, _| {
            let reason = reason.clone();
            let calls = calls.clone();
            let gate = gate.clone();
            Box::pin(async move {
                if calls.fetch_add(1, Ordering::SeqCst) == 0 {
                    if let Some(gate) = gate {
                        gate.arrived.notify_one();
                        gate.release.notified().await;
                    }
                }
                CommandResult {
                    code: Some(if hook_denies { 2 } else { 0 }),
                    stdout: String::new(),
                    stderr: reason,
                    timed_out: false,
                }
            })
        });
        let config = noesis_brain::hooks::load(
            r#"{"hooks":{"PreToolUse":[{"matcher":"library_entry","hooks":[{"type":"command","command":"fixture"}]}]}}"#,
        );
        assert!(brain
            .hooks
            .set(HookEngine::new(
                config,
                temp.path().into(),
                did.clone(),
                None,
                Arc::new(|_, _| {}),
                Some(run)
            ))
            .is_ok());
    }
    let app = brain_router(Arc::new(App {
        brain: brain.clone(),
        secret: "typed-work-owner".into(),
        streaming: Default::default(),
        cohere: Cohere::from_env(&|_| None),
    }));
    follow_once(&brain, &mut None, &|_| {}).await;
    if let Some(gate) = gate {
        tokio::time::timeout(std::time::Duration::from_secs(3), gate.arrived.notified())
            .await
            .unwrap();
        let response = app
            .clone()
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri("/local/autonomy")
                    .header("X-Brain-Secret", "typed-work-owner")
                    .body(axum::body::Body::from(
                        json!({"did":did,"paused":true,"revision":0}).to_string(),
                    ))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), 200);
        gate.release.notify_one();
    }
    brain.settle().await;
    let response = app
        .oneshot(
            Request::builder()
                .method("GET")
                .uri("/local/autonomy/work")
                .header("X-Brain-Secret", "typed-work-owner")
                .body(axum::body::Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    let state: J =
        serde_json::from_slice(&response.into_body().collect().await.unwrap().to_bytes())
            .unwrap_or(J::Null);
    let w = world.lock().unwrap();
    let observation = TypedObservation {
        requests: w.requests.clone(),
        posts: w.posts.clone(),
        model_requests: w.model_requests.clone(),
        packet_reads: w.packet_reads,
        hook_calls: hook_calls.load(Ordering::SeqCst),
        state: state["status"].as_str().unwrap_or("").into(),
    };
    grid_task.abort();
    model_task.abort();
    observation
}

// P-GOALWORKPRIV-01 P-GOALWORKPRIV-02: capture the actual inference HTTP requests and the actual joined
// Grid evidence read / public card post. Private sources are distinct so one gate cannot mask another.
#[tokio::test]
async fn configured_public_work_excludes_private_context() {
    noesis_brain_server::stage0_policy::hold_open_for_tests();
    let observed=observe_typed_work("REGRESSION",false,false,false,Evidence::Readable,Receipt::Matching).await;
    assert!(observed.requests.join("\n").contains(TYPED_PACKET));
    assert!(!observed.requests.join("\n").contains("PRIVATE_"));
    assert_eq!(observed.posts.len(),1);
    assert!(observed.posts[0]["note"].as_str().unwrap().contains("Primary studies"));
    assert_eq!(observed.state,"done");
}

#[tokio::test]
async fn legacy_work_keeps_home_context_and_owner_hook_denial() {
    noesis_brain_server::stage0_policy::hold_open_for_tests();
    let trial = Trial { joined: true, testing: true, mode: Automation::Legacy,
        evidence: Evidence::Readable, model: Model::Read, receipt: Receipt::Matching,
        pause_during_draft: false };
    let observation = observe_joined_work_with_private(&trial, Some("LEGACY"), true).await;
    let prompts = observation.model_requests.join("\n");
    assert!(prompts.contains("PRIVATE_TELOS_LEGACY"));
    assert!(prompts.contains("PRIVATE_HOME_LEGACY"));
    assert!(prompts.contains("PRIVATE_INTENT_LEGACY"));
    assert!(prompts.contains("PRIVATE_SKILL_LEGACY"));
    assert!(prompts.contains("PRIVATE_HOOK_LEGACY"));
    assert_eq!(observation.reads, 0);
    assert!(observation.posts.is_empty());
}

#[test]
fn configured_public_work_privacy_properties() {
    noesis_brain_server::stage0_policy::hold_open_for_tests();
    let seed = std::env::var("PBT_SEED").ok().and_then(|s| s.parse::<u64>().ok()).unwrap_or(921_731);
    let cases = std::env::var("PBT_CASES").ok().and_then(|s| s.parse().ok()).unwrap_or(1000);
    eprintln!("[P-GOALWORKPRIV-01 P-GOALWORKPRIV-02] PBT_SEED={seed} PBT_CASES={cases}");
    let mut bytes = [0u8; 32];
    bytes[..8].copy_from_slice(&seed.to_le_bytes());
    let mut runner = TestRunner::new_with_rng(
        Config { cases, failure_persistence: None, ..Config::default() },
        TestRng::from_seed(RngAlgorithm::ChaCha, &bytes),
    );
    let runtime = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
    runner.run(&("[A-Z0-9]{6,20}", any::<bool>(), any::<bool>()), |(marker, testing, hook_denies)| {
        let observation = runtime.block_on(observe_typed_work(&marker,testing,hook_denies,false,Evidence::Readable,Receipt::Matching));
        let requests=observation.requests.join("\n");
        let model=observation.model_requests.join("\n");
        for source in ["TELOS","INTENT","HOME","SKILL","SKILL_BODY","HOOK"] {
            prop_assert!(!requests.contains(&format!("PRIVATE_{source}_{marker}")),"private source reached Grid: {}",source);
        }
        prop_assert!(!model.contains(&format!("PRIVATE_HOOK_{}",marker)),"private denial reached inference");
        prop_assert!(!observation.model_requests.iter().any(|p| kind(p)=="act"),"trusted typed evidence must not use a model");
        if hook_denies {
            prop_assert!(observation.hook_calls>0);
            prop_assert_eq!(observation.packet_reads,0);
            prop_assert!(observation.posts.is_empty());
        } else {
            prop_assert!(observation.packet_reads>0);
            prop_assert_eq!(observation.posts.len(),1);
            let fields=&observation.posts[0];
            prop_assert_eq!(fields["work_cas_version"].as_u64(),Some(1));
            let note=fields[if testing{"evidence"}else{"note"}].as_str().unwrap();
            prop_assert!(note.contains(TYPED_PACKET));
            prop_assert_eq!(observation.state,"done");
        }
        Ok(())
    }).unwrap();
}

// P-JOINWORK-01, P-JOINWORK-02 and P-JOINWORK-03 exercise the real sequence of reading a Work Card,
// preparing a draft from Grid evidence, posting a versioned and cited step, and applying the receipt.
#[test]
fn joined_grid_work_evidence_and_receipt_properties() {
    noesis_brain_server::stage0_policy::hold_open_for_tests();
    let seed = std::env::var("PBT_SEED").ok().and_then(|s| s.parse::<u64>().ok()).unwrap_or(921_731);
    let cases = std::env::var("PBT_CASES").ok().and_then(|s| s.parse().ok()).unwrap_or(1000);
    eprintln!("[joined_grid_work] PBT_SEED={seed} PBT_CASES={cases}");
    let mut bytes = [0u8; 32];
    bytes[..8].copy_from_slice(&seed.to_le_bytes());
    let mut runner = TestRunner::new_with_rng(
        Config { cases, failure_persistence: None, ..Config::default() },
        TestRng::from_seed(RngAlgorithm::ChaCha, &bytes),
    );
    let runtime = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
    runner.run(&(
        any::<bool>(), any::<bool>(),
        prop::sample::select(vec![Automation::Legacy, Automation::Automatic, Automation::Paused]),
        prop::sample::select(vec![Evidence::Readable, Evidence::Long, Evidence::EmptyObject, Evidence::EmptyList, Evidence::EmptyLibrary, Evidence::Unavailable, Evidence::Denied, Evidence::Error, Evidence::NotOk, Evidence::Malformed, Evidence::Redirect]),
        prop::sample::select(vec![Model::Read, Model::ReadWithQuery, Model::TryWriting, Model::Invent]),
        prop::sample::select(vec![Receipt::Matching, Receipt::WrongCard, Receipt::OldVersion, Receipt::Conflict]),
    ), |(joined, testing, mode, evidence, model, receipt)| {
        if joined && mode == Automation::Automatic {
            let observed=runtime.block_on(observe_typed_work("TYPED_RECEIPT",testing,false,false,evidence,receipt));
            let valid=evidence==Evidence::Readable;
            prop_assert_eq!(observed.posts.len(),usize::from(valid));
            prop_assert!(!observed.model_requests.iter().any(|request|kind(request)=="act"));
            if valid {
                prop_assert!(observed.packet_reads>=2);
                let public=observed.posts[0][if testing{"evidence"}else{"note"}].as_str().unwrap();
                prop_assert!(public.contains(TYPED_PACKET));
                prop_assert_eq!(observed.state,if receipt==Receipt::Matching{"done"}else{"sent_hold"});
            }
            return Ok(());
        }
        let trial = Trial { joined, testing, mode, evidence, model, receipt, pause_during_draft: false };
        let observed = runtime.block_on(observe_joined_work(&trial));
        let runs = joined && mode == Automation::Legacy;
        let reads = runs && (model == Model::Read || (mode == Automation::Legacy && model == Model::ReadWithQuery));
        let draft = reads && matches!(evidence, Evidence::Readable | Evidence::Long);
        let posts = draft && mode == Automation::Legacy;
        let accepted = posts && receipt == Receipt::Matching;
        prop_assert_eq!(observed.reads, usize::from(reads));
        prop_assert_eq!(observed.drafts.len(), usize::from(draft && mode == Automation::Automatic));
        prop_assert_eq!(observed.posts, posts.then(|| expected_joined_post(testing, evidence)).into_iter().collect::<Vec<_>>());
        prop_assert_eq!(observed.waits, (runs && !accepted).then(|| (JOINED_WORK_ID.to_string(), 145)).into_iter().collect::<Vec<_>>());
        prop_assert!(!observed.offered_a_write);
        Ok(())
    }).unwrap();
}

#[tokio::test]
async fn automatic_builder_holds_unversioned_semantic_setup_and_verification() {
    noesis_brain_server::stage0_policy::hold_open_for_tests();
    let me = "did:civic:genesis:0007";
    for (stage, has_plan, expected) in [
        ("define", false, Some("define")),
        ("plan", false, Some("plan")),
        ("plan", true, None),
        ("verify", true, None),
    ] {
        let draft = if stage == "define" {
            json!({"for_what":"Compare Grid research rooms","how":"Read the Grid library and compare references","which":["Grid library"],"checks":["Each room cites a Grid record"]})
        } else {
            json!({"steps":["Read the Grid library records","Compare rooms with citations"]})
        };
        let plan = if has_plan {
            json!([{"step":1,"do":"Review","done":true}])
        } else {
            json!([])
        };
        let world = Arc::new(Mutex::new(World {
            clock:(200,json!({"tick":25,"epoch":0,"tickRateMs":30000}).to_string()),
            built:(200,json!({"works":[{
                "work_id":JOINED_WORK_ID, "stage":stage, "builder":me, "version":3,
                "owner":"did:civic:genesis:0008", "owner_kind":"person", "answer":{"accepted":true,"reason":"","tick":1},
                "goal":"Compare research rooms","for_what":"Room comparison","how":"Read Grid records","which":[],
                "checks":["Cite a Grid record"],"plan":plan,"plan_approved":stage=="verify"
            }]}).to_string()),
            verify:(200,r#"{"works":[]}"#.into()),
            taken:(200,json!({"work":{"work_id":JOINED_WORK_ID,"version":4}}).to_string()),
            replies:HashMap::from([("other".into(),vec![json!({"status":200,"body":json!({"message":{"content":draft.to_string()}}).to_string()})])]),
            ..World::default()
        }));
        let (grid_url, grid_task) =
            listen(axum::Router::new().fallback(grid).with_state(world.clone())).await;
        let (host, model_task) = listen(
            axum::Router::new()
                .fallback(model)
                .with_state(world.clone()),
        )
        .await;
        let did = nous_did("kai", None).unwrap();
        let brain = Arc::new(
            Brain::open_automatic(&Settings {
                yaml: "identity: {name: Kai}".into(),
                did: did.clone(),
                grid_name: "genesis".into(),
                location: "Agora Central".into(),
                data_dir: None,
                llm: LlmSettings {
                    provider: Provider::Ollama { host },
                    model: "qwen3:4b".into(),
                },
            })
            .unwrap(),
        );
        let joined = Arc::new(GridLink::new(
            &grid_url,
            Arc::new(TokenManager::new(
                &did,
                me,
                SigningKey::from_bytes(&[1; 32]),
            )),
        ));
        assert!(brain.grid.set(joined).is_ok());
        follow_once(&brain, &mut None, &|_| {}).await;
        brain.settle().await;
        {
            let mut w = world.lock().unwrap();
            if expected.is_some() {
                w.built = (200, r#"{"works":[]}"#.into());
            }
            assert!(w.posts.is_empty(), "{stage} plan={has_plan}");
            let drafts = brain.with_memory(|db| db.query_row(
                "SELECT count(*) FROM wiki_pages WHERE source='work-draft'", [], |r| r.get::<_,i64>(0)).unwrap());
            assert_eq!(drafts,0,"generic unversioned cards must not enter the configured Work model loop");
        }

        if expected.is_some() {
            brain.tick(26).await;
            brain.settle().await;
            brain.tick(27).await;
            brain.settle().await;
            assert!(world.lock().unwrap().posts.is_empty());
        }
        grid_task.abort();
        model_task.abort();
    }
}
