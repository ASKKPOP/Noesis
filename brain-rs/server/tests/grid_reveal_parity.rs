//! The reveal cycle on a Grid against what the Python Brain recorded
//! (`brain/parity/fixtures/ticks_grid_reveal.json`, `brain/scripts/parity_grid_reveal.py`,
//! P-VOTE-05): the same ballot file, proposal lists and answers, tick by tick, give the same list
//! reads, reveals posted byte for byte, marker, ballot file and its mode, `/local/state`, state
//! hashes and memories.

mod stub;

use std::collections::HashMap;
use std::os::unix::fs::PermissionsExt;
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

const PROPOSALS: &str = "/api/v1/governance/proposals";

#[derive(Default)]
struct World {
    clock: i64,
    listed: (u16, String),
    /// The answer to a reveal by proposal id; any other is taken.
    by_id: HashMap<String, (u16, String)>,
    posts: Vec<String>,
    reads: Vec<String>,
}

/// A path segment's `%XX` taken back.
fn unquote(text: &str) -> String {
    let b = text.as_bytes();
    let mut out = Vec::new();
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() {
            out.push(u8::from_str_radix(&text[i + 1..i + 3], 16).unwrap());
            i += 3;
        } else {
            out.push(b[i]);
            i += 1;
        }
    }
    String::from_utf8(out).unwrap()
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
        ("GET", PROPOSALS) => {
            w.reads.push(parts.uri.to_string());
            answer(w.listed.0, w.listed.1.clone())
        }
        ("POST", p) if p.starts_with(PROPOSALS) => {
            w.posts.push(format!("{} {body}", parts.uri));
            let id = unquote(p[PROPOSALS.len() + 1..].strip_suffix("/ballots/reveal").unwrap());
            let (status, text) = w.by_id.get(&id).cloned().unwrap_or((200, "{}".into()));
            answer(status, text)
        }
        _ => answer(404, "not found".into()),
    }
}

async fn model() -> Response {
    answer(500, String::new())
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

fn ballot_file(dir: &Path) -> J {
    let path = dir.join("ballots.json");
    match std::fs::read_to_string(&path) {
        Ok(text) => json!([text, std::fs::metadata(&path).unwrap().permissions().mode() & 0o7777]),
        Err(_) => json!([null, null]),
    }
}

fn pair(v: &J) -> (u16, String) {
    (v[0].as_u64().unwrap() as u16, v[1].as_str().unwrap().to_string())
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn ballots_on_a_grid_are_revealed_as_python_does() {
    let path = format!("{}/../../brain/parity/fixtures/ticks_grid_reveal.json", env!("CARGO_MANIFEST_DIR"));
    let doc: J = serde_json::from_str(&std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{path}: {e}"))).unwrap();
    let seed: Vec<u8> = (0..32).collect();
    let (mut steps_checked, mut posts_checked) = (0, 0);
    for scenario in doc["scenarios"].as_array().unwrap() {
        let name = scenario["name"].as_str().unwrap();
        let did = nous_did("kai", None).unwrap();
        assert_eq!(did, scenario["did"].as_str().unwrap(), "{name}");
        let world = Arc::new(Mutex::new(World::default()));
        let (grid_url, s1) = listen(axum::Router::new().fallback(grid).with_state(world.clone())).await;
        let (model_url, s2) = listen(axum::Router::new().fallback(model)).await;
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().join("brain-data");
        std::fs::create_dir_all(&dir).unwrap();
        if let Some(text) = scenario["file"].as_str() {
            std::fs::write(dir.join("ballots.json"), text).unwrap();
            std::fs::set_permissions(dir.join("ballots.json"), std::fs::Permissions::from_mode(0o644)).unwrap();
        }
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
            {
                let mut w = world.lock().unwrap();
                w.clock = tick;
                w.listed = pair(&ticks[i][1]);
                w.by_id = ticks[i][2].as_object().unwrap().iter().map(|(k, v)| (k.clone(), pair(v))).collect();
                w.posts.clear();
                w.reads.clear();
            }
            follow_once(&brain, &mut last, &|_| {}).await;
            brain.settle().await;
            let what = format!("{name} tick {tick}");
            let (posts, reads) = {
                let w = world.lock().unwrap();
                (w.posts.clone(), w.reads.clone())
            };
            assert_eq!(json!(posts), step["posts"], "{what}: reveals posted");
            assert_eq!(json!(reads), step["reads"], "{what}: proposal reads");
            assert_eq!(json!(brain.lock_mind().last_reveal_tick), step["marker"], "{what}: marker");
            assert_eq!(ballot_file(&dir), step["file"], "{what}: ballots.json");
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
            posts_checked += posts.len();
        }
        s1.abort();
        s2.abort();
    }
    assert!(steps_checked >= 26 && posts_checked >= 13, "{steps_checked} steps, {posts_checked} posts");
}
