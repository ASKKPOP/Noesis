//! The social cycle on a Grid against what the Python Brain recorded
//! (`brain/parity/fixtures/ticks_grid_social.json`, `brain/scripts/parity_grid_social.py`,
//! P-NOUSVOTE-02, P-SOCIAL-01..04): the same proposals, ties, Groups and model answers, tick by
//! tick, give the same model requests, action batches posted, reads, marker, ballots held, lore
//! rows, `/local/state`, state hashes and memories. A commit hash is made from a fresh nonce, so it
//! is checked against the saved ballot and then blanked, on both sides.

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
use noesis_brain_server::reveal::Ballot;
use rusqlite::types::ValueRef;
use rusqlite::Connection;
use serde_json::{json, Value as J};
use sha2::{Digest, Sha256};
use stub::mask_now;

const ACTIONS: &str = "/api/v1/brain/actions";

#[derive(Default)]
struct World {
    clock: i64,
    proposals: (u16, String),
    ties: (u16, String),
    groups: (u16, String),
    /// The scripted replies by kind, and how many of each were used.
    replies: HashMap<String, Vec<J>>,
    used: HashMap<String, usize>,
    model: BTreeMap<String, Vec<String>>,
    batches: Vec<String>,
    reads: Vec<String>,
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
    let feed = match path {
        "/api/v1/governance/proposals" => Some(w.proposals.clone()),
        "/api/v1/groups" => Some(w.groups.clone()),
        p if p.ends_with("/relationships") => Some(w.ties.clone()),
        _ => None,
    };
    match (parts.method.as_str(), path) {
        ("GET", "/api/v1/grid/clock") => answer(200, format!("{{\"tick\": {}, \"epoch\": 0, \"tickRateMs\": 30000}}", w.clock)),
        ("POST", ACTIONS) => {
            w.batches.push(body);
            answer(200, "{\"accepted\": 1}".into())
        }
        ("GET", _) if feed.is_some() => {
            w.reads.push(parts.uri.to_string());
            let (status, text) = feed.unwrap();
            answer(status, text)
        }
        _ => answer(404, "not found".into()),
    }
}

fn kind(body: &str) -> &'static str {
    [
        ("You have a moment for social and civic life", "social"),
        ("You are planning how to pursue", "plan"),
        ("Decide what to do right now", "decision"),
    ]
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

/// Each commit in a batch checked against its saved ballot, then blanked.
fn blind(batch: &str, ballots: &[(String, Ballot)], did: &str, checked: &mut usize) -> String {
    let mut out = batch.to_string();
    let parsed: J = serde_json::from_str(batch).unwrap();
    for action in parsed["actions"].as_array().unwrap() {
        if action["action_type"] != "vote_commit" {
            continue;
        }
        let id = action["metadata"]["proposal_id"].as_str().expect("a text proposal id");
        let (_, saved) = ballots.iter().find(|(held, _)| held == id).expect("a commit without its saved ballot");
        let text = format!("{}|{}|{did}", saved.choice, saved.nonce.to_lowercase());
        let expected: String = Sha256::digest(text.as_bytes()).iter().map(|b| format!("{b:02x}")).collect();
        assert_eq!(action["metadata"]["commit_hash"], expected, "the commit hash is not the saved ballot's");
        out = out.replace(&expected, "<commit>");
        *checked += 1;
    }
    out
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn social_life_on_a_grid_is_what_python_does() {
    noesis_brain_server::stage0_policy::hold_open_for_tests();
    let path = format!("{}/../../brain/parity/fixtures/ticks_grid_social.json", env!("CARGO_MANIFEST_DIR"));
    let doc: J = serde_json::from_str(&std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{path}: {e}"))).unwrap();
    let seed: Vec<u8> = (0..32).collect();
    let (mut steps_checked, mut acts, mut commits) = (0, 0, 0);
    for scenario in doc["scenarios"].as_array().unwrap() {
        let name = scenario["name"].as_str().unwrap();
        let did = nous_did("kai", None).unwrap();
        assert_eq!(did, scenario["did"].as_str().unwrap(), "{name}");
        let world = Arc::new(Mutex::new(World {
            replies: scenario["model"].as_object().unwrap().iter().map(|(k, v)| (k.clone(), v.as_array().unwrap().clone()))
                .chain([("tags".to_string(), scenario["tags"].as_array().unwrap().clone())])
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
                let pair = |v: &J| (v[0].as_u64().unwrap() as u16, v[1].as_str().unwrap().to_string());
                w.proposals = pair(&ticks[i][1]);
                w.ties = pair(&ticks[i][2]);
                w.groups = pair(&ticks[i][3]);
                w.model.clear();
                w.batches.clear();
                w.reads.clear();
            }
            follow_once(&brain, &mut last, &|_| {}).await;
            brain.settle().await;
            let what = format!("{name} tick {tick}");
            let (sent, batches, mut reads) = {
                let w = world.lock().unwrap();
                (w.model.clone(), w.batches.clone(), w.reads.clone())
            };
            reads.sort(); // cycles run at once: their order is not the Brain's
            let sent: serde_json::Map<String, J> = sent
                .into_iter()
                .map(|(k, v)| (k, v.iter().map(|b| J::String(mask_now(&b.replace(&model_url, "{stub}")))).collect()))
                .collect();
            assert_eq!(J::Object(sent), step["model"], "{what}: model requests");
            let ballots = brain.ballots();
            acts += batches.iter().filter(|b| !b.contains("\"noop\"")).count();
            let batches: Vec<String> = batches.iter().map(|b| blind(b, &ballots, &did, &mut commits)).collect();
            assert_eq!(json!(batches), step["batches"], "{what}: actions posted");
            assert_eq!(json!(reads), step["reads"], "{what}: reads");
            assert_eq!(json!(brain.lock_mind().last_social_tick), step["marker"], "{what}: marker");
            let held: Vec<J> = ballots.iter().map(|(id, b)| json!([id, b.choice])).collect();
            assert_eq!(J::Array(held), step["ballots"], "{what}: ballots held");
            assert_eq!(J::Array(rows(&dir.join("nous.db"), "lore_entries")), step["lore"], "{what}: lore");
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
    assert!(steps_checked >= 47 && acts >= 9 && commits >= 3, "{steps_checked} steps, {acts} acting batches, {commits} commits");
}
