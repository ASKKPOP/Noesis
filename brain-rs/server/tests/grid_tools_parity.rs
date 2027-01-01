//! The Grid's tools inside the mind's cycles against what the Python Brain recorded
//! (`brain/parity/fixtures/ticks_grid_tools.json`, `brain/scripts/parity_grid_tools.py`,
//! P-CYCLEGRID-01..02): the same Nous API catalog, tool routes, place feeds and model replies, tick
//! by tick, give the same model requests byte for byte (the two tool loops apart), the same posts,
//! Grid tool requests and catalog reads, markers, `/local/state`, state hashes, memories and goal
//! ledger. A tick the recording does not list asks the model nothing, posts no step action, reads
//! no place feed and sends nothing through a Grid tool.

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
use noesis_brain_server::llm::ToolSpec;
use noesis_brain_server::tool_loop::{FixedTools, ToolSet};
use rusqlite::types::ValueRef;
use rusqlite::Connection;
use serde_json::{json, Value as J};
use stub::{from_json, mask_now};

const ROSTER: &str = "/api/v1/grid/nous";
const CATALOG: &str = "/api/v1/brain/catalog";
const REGIONS: &str = "/api/v1/grid/regions";

#[derive(Default)]
struct World {
    clock: (u16, String),
    feeds: J,
    did: String,
    /// The scripted replies by kind, and how many of each were used.
    replies: HashMap<String, Vec<J>>,
    used: HashMap<String, usize>,
    model: BTreeMap<String, Vec<String>>,
    posts: Vec<String>,
    reads: Vec<String>,
    held_ms: u64,
    catalog: (u16, String),
    grid_answers: J,
    grid_calls: Vec<(String, String)>,
    catalog_reads: usize,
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
    let path = parts.uri.path().to_string();
    match (parts.method.as_str(), path.as_str()) {
        ("GET", "/api/v1/grid/clock") => answer(w.clock.0, w.clock.1.clone()),
        ("GET", CATALOG) => {
            w.catalog_reads += 1;
            answer(w.catalog.0, w.catalog.1.clone())
        }
        (m, p) if w.grid_answers.get(format!("{m} {p}")).is_some() => {
            let (status, text) = {
                let a = &w.grid_answers[format!("{m} {p}")];
                (a[0].as_u64().unwrap() as u16, a[1].as_str().unwrap().to_string())
            };
            w.grid_calls.push((format!("{m} {p}"), body));
            answer(status, text)
        }
        ("POST", "/api/v1/brain/actions") => {
            let batch: J = serde_json::from_str(&body).unwrap();
            if batch["actions"].as_array().unwrap().iter().any(|a| ["speak", "move", "tool_used"].contains(&a["action_type"].as_str().unwrap())) {
                w.posts.push(body);
            }
            answer(200, "{\"accepted\": 1}".into())
        }
        ("GET", ROSTER | REGIONS) => {
            w.reads.push(path.clone());
            let feed = &w.feeds[&path];
            answer(feed[0].as_u64().unwrap() as u16, feed[1].as_str().unwrap().replace("{did}", &w.did))
        }
        _ => answer(404, "not found".into()),
    }
}

fn kind(body: &str) -> &'static str {
    if body.contains("\"tools\":") {
        return if body.contains("Act on your goal with your Grid's tools") { "tools_use" } else { "tools_research" };
    }
    [(stub::SOCIAL_MARKER, "social"), ("You are planning how to pursue", "plan"), ("Decide what to do right now", "decision"), ("Review these recent experiences", "reflection")]
        .iter()
        .find(|(marker, _)| body.contains(marker))
        .map_or("other", |(_, kind)| kind)
}

async fn model(State(world): State<Arc<Mutex<World>>>, request: Request) -> Response {
    let (parts, body) = request.into_parts();
    let body = String::from_utf8(body.collect().await.unwrap().to_bytes().to_vec()).unwrap();
    let (reply, held) = {
        let mut w = world.lock().unwrap();
        if parts.uri.path() == "/api/tags" {
            (w.next("tags"), 0)
        } else {
            let kind = kind(&body);
            w.model.entry(kind.to_string()).or_default().push(body);
            (w.next(kind), if kind == "reflection" { w.held_ms } else { 0 })
        }
    };
    tokio::time::sleep(std::time::Duration::from_millis(held)).await;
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
async fn the_grids_tools_in_the_cycles_are_what_python_does() {
    noesis_brain_server::stage0_policy::hold_open_for_tests();
    let path = format!("{}/../../brain/parity/fixtures/ticks_grid_tools.json", env!("CARGO_MANIFEST_DIR"));
    let doc: J = serde_json::from_str(&std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{path}: {e}"))).unwrap();
    let seed: Vec<u8> = (0..32).collect();
    let per_decision = doc["per_decision"].as_i64().unwrap();
    let (mut steps_checked, mut posts_checked) = (0, 0);
    for scenario in doc["scenarios"].as_array().unwrap() {
        let name = scenario["name"].as_str().unwrap();
        let did = nous_did("kai", None).unwrap();
        assert_eq!(did, scenario["did"].as_str().unwrap(), "{name}");
        let world = Arc::new(Mutex::new(World {
            did: did.clone(),
            replies: scenario["model"].as_object().unwrap().iter().map(|(k, v)| (k.clone(), v.as_array().unwrap().clone()))
                .chain([("tags".to_string(), scenario["tags"].as_array().unwrap().clone())])
                .chain([stub::social_idle()])
                .collect(),
            held_ms: (doc["reflection_held_s"].as_f64().unwrap() * 1000.0) as u64,
            catalog: (scenario["catalog"][0].as_u64().unwrap() as u16, scenario["catalog"][1].as_str().unwrap().to_string()),
            grid_answers: scenario["grid_answers"].clone(),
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
        let specs: Vec<ToolSpec> = scenario["tools"]
            .as_array()
            .unwrap()
            .iter()
            .map(|t| ToolSpec { name: t["name"].as_str().unwrap().into(), description: t["description"].as_str().unwrap().into(), input_schema: from_json(&t["input_schema"]) })
            .collect();
        let Value::Object(answers) = from_json(&scenario["answers"]) else { panic!("answers") };
        let tools: Arc<dyn ToolSet> = Arc::new(FixedTools { specs, answers });
        assert!(brain.tools.set(tools).is_ok());
        let key = SigningKey::from_bytes(&seed.clone().try_into().unwrap());
        let tokens = Arc::new(TokenManager::new(&did, scenario["civic_did"].as_str().unwrap(), key));
        assert!(brain.grid.set(Arc::new(GridLink::new(&grid_url, tokens))).is_ok());
        let givens: HashSet<String> = HashSet::new(); // the recording starts with no memory
        let given_minutes: HashSet<String> = HashSet::new();
        let safe = did.replace(':', "_");
        let places = scenario["places"].as_array().unwrap();
        let steps = scenario["steps"].as_array().unwrap();
        let mut next = 0;
        let mut last = None;
        for tick in 1..=scenario["ticks"].as_i64().unwrap() {
            {
                let mut w = world.lock().unwrap();
                w.clock = (200, format!("{{\"tick\": {tick}, \"epoch\": 0, \"tickRateMs\": 30000}}"));
                w.feeds = places[(((tick - 1) / per_decision) as usize).min(places.len() - 1)].clone();
                w.model.clear();
                w.posts.clear();
                w.reads.clear();
                w.grid_calls.clear();
                w.catalog_reads = 0;
            }
            follow_once(&brain, &mut last, &|_| {}).await;
            brain.settle().await;
            let what = format!("{name} tick {tick}");
            let (sent, posts, reads, called, catalogs) = {
                let w = world.lock().unwrap();
                (w.model.clone(), w.posts.clone(), w.reads.clone(), w.grid_calls.clone(), w.catalog_reads)
            };
            let Some(step) = steps.get(next).filter(|s| s["tick"].as_i64() == Some(tick)) else {
                assert!(
                    sent.is_empty() && posts.is_empty() && reads.is_empty() && called.is_empty() && catalogs == 0,
                    "{what}: unrecorded {sent:?} {posts:?} {reads:?} {called:?} {catalogs}"
                );
                continue;
            };
            next += 1;
            let sent: serde_json::Map<String, J> =
                sent.into_iter().map(|(k, v)| (k, v.iter().map(|b| J::String(mask(b, &model_url, &given_minutes))).collect())).collect();
            assert_eq!(J::Object(sent), step["model"], "{what}: model requests");
            assert_eq!(json!(posts), step["posts"], "{what}: step posts");
            assert_eq!(json!(reads), step["reads"], "{what}: place feeds read");
            assert_eq!(json!(called.iter().map(|(k, b)| json!([k, b])).collect::<Vec<_>>()), step["grid_calls"], "{what}: Grid tool requests");
            assert_eq!(json!(catalogs), step["catalog_reads"], "{what}: catalog reads");
            {
                let mind = brain.lock_mind();
                assert_eq!(json!([mind.last_synopsis_tick, mind.last_plan_tick, mind.last_decision_tick, mind.last_tool_tick]), step["markers"], "{what}: markers");
            }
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
            assert_eq!(J::Array(rows(&dir.join(format!("ledger_{safe}.db")), "goal_tasks")), step["ledger"], "{what}: ledger");
            steps_checked += 1;
            posts_checked += posts.len();
        }
        assert_eq!(next, steps.len(), "{name}: every recorded tick replayed");
        s1.abort();
        s2.abort();
    }
    let recorded: Vec<&J> = doc["scenarios"].as_array().unwrap().iter().flat_map(|s| s["steps"].as_array().unwrap()).collect();
    assert_eq!(steps_checked, recorded.len());
    assert_eq!(posts_checked, recorded.iter().map(|s| s["posts"].as_array().unwrap().len()).sum::<usize>());
    let tool_calls: usize = recorded.iter().map(|s| s["grid_calls"].as_array().unwrap().len()).sum();
    assert!(steps_checked >= 70 && posts_checked >= 8 && tool_calls >= 6, "{steps_checked} steps, {posts_checked} posts, {tool_calls} tool calls");
}
