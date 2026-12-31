//! The economic cycle on a Grid against what the Python Brain recorded
//! (`brain/parity/fixtures/ticks_grid_economic.json`, `brain/scripts/parity_grid_economic.py`,
//! P-ECON-01..05): the same dues, notices, debts, account and model answers, tick by tick, give the
//! same reads, model requests, payments and bids posted, marker, notices bid on, debts left alone,
//! refusal count, world-sight calls, `/local/state`, state hashes and memories.

mod stub;

use std::collections::{BTreeMap, HashMap};
use std::path::Path;
use std::sync::{Arc, Mutex};

use axum::extract::{Request, State};
use axum::response::Response;
use ed25519_dalek::SigningKey;
use http_body_util::BodyExt;
use noesis_brain::identity::nous_did;
use noesis_brain::json::dumps_python;
use noesis_brain_server::brain::{Brain, LlmSettings, Provider, Settings};
use noesis_brain_server::grid::{follow_once, GridLink, TokenManager};
use rusqlite::types::ValueRef;
use rusqlite::Connection;
use serde_json::{json, Value as J};
use stub::mask_now;

/// Wall-clock times and the minutes of the memories in the reflection prompt (`parity_mind._mask`).
fn mask(text: &str) -> String {
    let mut out = mask_now(text);
    let minute = |t: &str| {
        let b = t.as_bytes();
        b.len() >= 18 && b[0] == b'[' && b[17] == b']'
            && "0000-00-00 00:00".bytes().zip(&b[1..17]).all(|(f, c)| if f == b'0' { c.is_ascii_digit() } else { *c == f })
    };
    let mut at = 0;
    while let Some(found) = out[at..].find('[').map(|i| i + at) {
        if minute(&out[found..]) {
            out.replace_range(found..found + 18, "[<now>]");
        }
        at = found + 1;
    }
    out
}

#[derive(Default)]
struct World {
    clock: i64,
    feeds: HashMap<String, (u16, String)>,
    answer: (u16, String),
    /// The scripted replies by kind, and how many of each were used.
    replies: HashMap<String, Vec<J>>,
    used: HashMap<String, usize>,
    model: BTreeMap<String, Vec<String>>,
    paid: Vec<(String, String)>,
    reads: Vec<String>,
    /// The Grid's catalog (for the work on a build job, P-ECON-09) and how often it was read.
    catalog: (u16, String),
    catalog_reads: usize,
    /// How long a reflection's answer is held (`REFLECTION_HELD_S`): the count of refusals is then
    /// reset after the economic cycle's own refusal of the same tick, as when Python recorded it.
    held_ms: u64,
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
    let path = parts.uri.path();
    match (parts.method.as_str(), path) {
        ("GET", "/api/v1/grid/clock") => answer(200, format!("{{\"tick\": {}, \"epoch\": 0, \"tickRateMs\": 30000}}", w.clock)),
        ("POST", "/api/v1/brain/actions") => answer(200, "{\"accepted\": 1}".into()),
        ("GET", "/api/v1/brain/catalog") => {
            w.catalog_reads += 1;
            let (status, text) = w.catalog.clone();
            answer(status, text)
        }
        ("POST", p) if ["/pay", "/bids", "/take", "/design", "/built"].iter().any(|end| p.ends_with(end)) => {
            w.paid.push((parts.uri.to_string(), body));
            let (status, text) = w.answer.clone();
            answer(status, text)
        }
        ("GET", p) if w.feeds.contains_key(p) => {
            w.reads.push(p.to_string());
            let (status, text) = w.feeds[p].clone();
            answer(status, text)
        }
        _ => answer(404, "not found".into()),
    }
}

fn kind(body: &str) -> &'static str {
    if body.contains("\"tools\":") && body.contains("Act on your goal with your Grid's tools") {
        return "tools_use";
    }
    [
        ("Your wei balance:", "economic"),
        ("You have a moment for social and civic life", "social"),
        ("You are planning how to pursue", "plan"),
        ("Decide what to do right now", "decision"),
        ("concise reflection", "reflection"),
    ]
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
async fn the_economic_life_on_a_grid_is_what_python_does() {
    noesis_brain_server::stage0_policy::hold_open_for_tests();
    let path = format!("{}/../../brain/parity/fixtures/ticks_grid_economic.json", env!("CARGO_MANIFEST_DIR"));
    let doc: J = serde_json::from_str(&std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{path}: {e}"))).unwrap();
    let seed: Vec<u8> = (0..32).collect();
    let (mut steps_checked, mut posts) = (0, 0);
    for scenario in doc["scenarios"].as_array().unwrap() {
        let name = scenario["name"].as_str().unwrap();
        let did = nous_did("kai", None).unwrap();
        assert_eq!(did, scenario["did"].as_str().unwrap(), "{name}");
        let world = Arc::new(Mutex::new(World {
            replies: scenario["model"].as_object().unwrap().iter().map(|(k, v)| (k.clone(), v.as_array().unwrap().clone()))
                .chain([("tags".to_string(), scenario["tags"].as_array().unwrap().clone())])
                .collect(),
            held_ms: (doc["reflection_held_s"].as_f64().unwrap() * 1000.0) as u64,
            catalog: match scenario.get("catalog") {
                Some(c) => (c[0].as_u64().unwrap() as u16, c[1].as_str().unwrap().to_string()),
                None => (404, "{\"error\": \"not_found\"}".into()),
            },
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
        let key = SigningKey::from_bytes(&seed.clone().try_into().unwrap());
        let tokens = Arc::new(TokenManager::new(&did, scenario["civic_did"].as_str().unwrap(), key));
        assert!(brain.grid.set(Arc::new(GridLink::new(&grid_url, tokens))).is_ok());
        let ticks = scenario["ticks"].as_array().unwrap();
        let steps = scenario["steps"].as_array().unwrap();
        assert_eq!(ticks.len(), steps.len(), "{name}: every tick recorded");
        let mut last = None;
        for (i, step) in steps.iter().enumerate() {
            let tick = ticks[i][0].as_i64().unwrap();
            let pair = |v: &J| (v[0].as_u64().unwrap() as u16, v[1].as_str().unwrap().to_string());
            {
                let mut w = world.lock().unwrap();
                w.clock = tick;
                w.feeds = ticks[i][1].as_object().unwrap().iter().map(|(k, v)| (k.clone(), pair(v))).collect();
                w.answer = pair(&ticks[i][2]);
                w.model.clear();
                w.paid.clear();
                w.reads.clear();
                w.catalog_reads = 0;
            }
            follow_once(&brain, &mut last, &|_| {}).await;
            brain.settle().await;
            let what = format!("{name} tick {tick}");
            let (sent, paid, mut reads, catalogs) = {
                let w = world.lock().unwrap();
                (w.model.clone(), w.paid.clone(), w.reads.clone(), w.catalog_reads)
            };
            reads.sort(); // cycles run at once: their order is not the Brain's
            let sent: serde_json::Map<String, J> = sent
                .into_iter()
                .map(|(k, v)| (k, v.iter().map(|b| J::String(mask(&b.replace(&model_url, "{stub}")))).collect()))
                .collect();
            assert_eq!(J::Object(sent), step["model"], "{what}: model requests");
            posts += paid.len();
            assert_eq!(json!(paid), step["paid"], "{what}: payments and bids posted");
            assert_eq!(json!(reads), step["reads"], "{what}: reads");
            // read or not: how often depends on whether the decision cycle's read overlaps the work step's
            assert_eq!(json!(catalogs > 0), step["catalog_read"], "{what}: catalog read");
            {
                let mind = brain.lock_mind();
                assert_eq!(json!(mind.last_economic_tick), step["marker"], "{what}: marker");
                assert_eq!(json!(mind.bid_notices), step["bids"], "{what}: notices bid on");
                let refused: Vec<(&String, &i64)> = mind.refused_debts.iter().collect();
                assert_eq!(json!(refused), step["refused"], "{what}: debts left alone");
                assert_eq!(json!(mind.failed_since_reflection), step["failed"], "{what}: refusals since a reflection");
                assert_eq!(json!(mind.sight_counter), step["sight_calls"], "{what}: world-sight calls");
            }
            let state = dumps_python(&brain.state().unwrap_or_else(|e| panic!("{what}: {e:?}")));
            assert_eq!(mask_now(&state.replace(&grid_url, "{stub}")), step["state"].as_str().unwrap(), "{what}: /local/state");
            let h = brain.state_hashes();
            assert_eq!(J::Array(h.iter().map(|x| J::String(x.clone())).collect()), step["hashes"], "{what}: hashes");
            let mut got = rows(&dir.join("nous.db"), "memories");
            for r in &mut got {
                let at = r.as_array_mut().unwrap().last_mut().unwrap(); // created_at
                if mask_now(at.as_str().unwrap()) == "<now>" {
                    *at = J::String("<now>".into());
                }
            }
            assert_eq!(J::Array(got), step["memories"], "{what}: memories");
            steps_checked += 1;
        }
        s1.abort();
        s2.abort();
    }
    assert!(steps_checked >= 71 && posts >= 18, "{steps_checked} steps, {posts} posts");
}
