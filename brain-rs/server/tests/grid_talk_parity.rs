//! The conversation cycle on a Grid against what the Python Brain recorded
//! (`brain/parity/fixtures/ticks_grid_talk.json`, `brain/scripts/parity_grid_talk.py`, P-CONV):
//! the same Grid inbox and model replies, tick by tick, give the same inbox reads, availability
//! probes, model requests byte for byte, replies posted, marker, `/local/state`, state hashes and
//! memories.

mod stub;

use std::collections::{BTreeMap, HashMap, HashSet};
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

const INBOX: &str = "/api/v1/civic/conversation-inbox";
const REPLY: &str = "/api/v1/civic/conversation-inbox/reply";

#[derive(Default)]
struct World {
    clock: (u16, String),
    inbox: (u16, String),
    post_status: u16,
    /// The scripted replies by kind, and how many of each were used.
    replies: HashMap<String, Vec<J>>,
    used: HashMap<String, usize>,
    model: BTreeMap<String, Vec<String>>,
    posts: Vec<String>,
    reads: Vec<String>,
    probes: usize,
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
        ("POST", "/api/v1/brain/actions") => answer(200, "{\"accepted\": 1}".into()),
        ("GET", INBOX) => {
            w.reads.push(INBOX.into());
            answer(w.inbox.0, w.inbox.1.clone())
        }
        ("POST", REPLY) => {
            w.posts.push(body);
            answer(w.post_status, "{\"ok\": true}".into())
        }
        _ => answer(404, "not found".into()),
    }
}

fn kind(body: &str) -> &'static str {
    [(stub::SOCIAL_MARKER, "social"), ("You are planning how to pursue", "plan"), ("Decide what to do right now", "decision"), ("A human is talking with you in the Portal", "conversation")]
        .iter()
        .find(|(marker, _)| body.contains(marker))
        .map_or("other", |(_, kind)| kind)
}

async fn model(State(world): State<Arc<Mutex<World>>>, request: Request) -> Response {
    let (parts, body) = request.into_parts();
    let body = String::from_utf8(body.collect().await.unwrap().to_bytes().to_vec()).unwrap();
    let reply = {
        let mut w = world.lock().unwrap();
        if parts.uri.path() == "/api/tags" {
            w.probes += 1;
            w.next("tags")
        } else {
            let kind = kind(&body);
            w.model.entry(kind.to_string()).or_default().push(body);
            w.next(kind)
        }
    };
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
async fn conversation_on_a_grid_does_what_python_does() {
    noesis_brain_server::stage0_policy::hold_open_for_tests();
    let path = format!("{}/../../brain/parity/fixtures/ticks_grid_talk.json", env!("CARGO_MANIFEST_DIR"));
    let doc: J = serde_json::from_str(&std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{path}: {e}"))).unwrap();
    let seed: Vec<u8> = (0..32).collect();
    let (mut steps_checked, mut posts_checked) = (0, 0);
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
            let tick = i as i64 + 1;
            {
                let mut w = world.lock().unwrap();
                w.clock = (200, format!("{{\"tick\": {tick}, \"epoch\": 0, \"tickRateMs\": 30000}}"));
                let inbox = &ticks[i][0];
                w.inbox = (inbox[0].as_u64().unwrap() as u16, inbox[1].as_str().unwrap().to_string());
                w.post_status = ticks[i][1].as_u64().unwrap() as u16;
                w.model.clear();
                w.posts.clear();
                w.reads.clear();
                w.probes = 0;
            }
            follow_once(&brain, &mut last, &|_| {}).await;
            brain.settle().await;
            let what = format!("{name} tick {tick}");
            let (sent, posts, reads, probes) = {
                let w = world.lock().unwrap();
                (w.model.clone(), w.posts.clone(), w.reads.clone(), w.probes)
            };
            let sent: serde_json::Map<String, J> =
                sent.into_iter().map(|(k, v)| (k, v.iter().map(|b| J::String(mask(b, &model_url, &given_minutes))).collect())).collect();
            assert_eq!(J::Object(sent), step["model"], "{what}: model requests");
            assert_eq!(json!(posts), step["posts"], "{what}: replies posted");
            assert_eq!(json!(reads), step["reads"], "{what}: inbox reads");
            assert_eq!(json!(probes), step["probes"], "{what}: availability probes");
            assert_eq!(json!(brain.lock_mind().last_conversation_tick), step["marker"], "{what}: marker");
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
    assert!(steps_checked >= 35 && posts_checked >= 15, "{steps_checked} steps, {posts_checked} posts");
}
