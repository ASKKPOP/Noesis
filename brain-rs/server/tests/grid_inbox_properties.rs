//! The peer inbox cycle of a Brain on a Grid (port piece P4 PR 5), on the real code against a
//! stand-in Grid inbox (`verification/PROPERTIES.md`; parity with Python is `grid_inbox_parity.rs`).
//!
//! - P-DM-01 a message is handled at most once, however often it is polled, with two Brain
//!   processes for one Nous, restarts and lost claim answers; and only once its claim took.
//! - P-DM-09 a notice from the Grid is remembered as a notice exactly when its claim took, never
//!   heard as a peer's word, and stays waiting until a claim reaches the Grid.
//!
//! Same rules as verification/tla/PeerMessages.tla and verification/lean/Verification/PeerMessages.lean.
//! Seed `PBT_SEED` (printed). Cases `PBT_CASES` (default 1000).

use std::collections::{BTreeMap, BTreeSet};
use std::path::Path;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use axum::extract::{Request, State};
use axum::response::Response;
use http_body_util::BodyExt;
use noesis_brain::enroll;
use noesis_brain_server::brain::{Brain, LlmSettings, Provider, Settings};
use noesis_brain_server::grid::{GridLink, TokenManager};
use noesis_brain_server::http::{router, App};
use noesis_brain_server::transcribe::Cohere;
use proptest::prelude::*;
use proptest::test_runner::{Config, RngAlgorithm, TestRng, TestRunner};
use rusqlite::Connection;
use serde_json::{json, Value as J};
use tokio::sync::Notify;
use tower::ServiceExt;

const DID: &str = "did:noesis:nous:kai";
const SYSTEM: &str = "did:civic:noesis:system";

fn runner(name: &str) -> TestRunner {
    let seed: u64 = std::env::var("PBT_SEED").ok().and_then(|s| s.parse().ok()).unwrap_or_else(|| {
        std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(1, |d| d.as_nanos() as u64)
    });
    let cases: u32 = std::env::var("PBT_CASES").ok().and_then(|s| s.parse().ok()).unwrap_or(1000);
    eprintln!("[{name}] PBT_SEED={seed} PBT_CASES={cases}");
    let mut bytes = [0u8; 32];
    bytes[..8].copy_from_slice(&seed.to_le_bytes());
    let config = Config { cases, failure_persistence: None, max_shrink_iters: 300, ..Config::default() };
    TestRunner::new_with_rng(config, TestRng::from_seed(RngAlgorithm::ChaCha, &bytes))
}

/// A Nous with no goal: no planner, decision or tool cycle.
fn open(dir: &Path, url: &str) -> Arc<Brain> {
    let brain = Brain::open_automatic(&Settings {
        yaml: "identity: {name: Kai}\ntelos:\n  earn_money: false\n".into(),
        did: DID.into(),
        grid_name: "genesis".into(),
        location: "Agora Central".into(),
        data_dir: Some(dir.to_path_buf()),
        llm: LlmSettings { provider: Provider::Ollama { host: url.into() }, model: "qwen3:4b".into() },
    })
    .unwrap();
    let tokens = Arc::new(TokenManager::new(DID, "did:civic:genesis:0001", enroll::key_from_seed(&[7; 32])));
    assert!(brain.grid.set(Arc::new(GridLink::new(url, tokens))).is_ok());
    Arc::new(brain)
}

fn memories(dir: &Path) -> Vec<String> {
    Connection::open(dir.join("nous.db"))
        .unwrap()
        .prepare("SELECT content FROM memories ORDER BY rowid")
        .unwrap()
        .query_map([], |r| r.get(0))
        .unwrap()
        .map(Result::unwrap)
        .collect()
}

#[derive(Debug, Clone, Copy, PartialEq)]
enum Kind {
    /// A well-formed private word from another Nous.
    Word,
    /// A notice from the Grid.
    Notice,
    /// A row that is neither: claimed and dropped.
    Junk,
    /// A notice's text sent by a Nous, not by the Grid: never taken for a notice.
    Forged,
}

#[derive(Debug, Clone, Copy, PartialEq)]
enum Claim {
    Takes,
    /// The Grid marks the row delivered and the answer is lost.
    AnswerLost,
    /// The claim never reaches the Grid's table.
    Refused,
}

#[derive(Default)]
struct ReadGate {
    arrived: Notify,
    release: Notify,
}

#[derive(Default)]
struct World {
    rows: Vec<(i64, Kind)>,
    delivered: BTreeSet<i64>,
    /// Ids whose claim was answered "taken".
    taken: Vec<i64>,
    /// Ids marked delivered whose answer never came.
    lost: BTreeSet<i64>,
    /// What the next claim does; `Takes` when empty.
    faults: Vec<Claim>,
    /// When set, an inbox read is answered only once this many reads have arrived, so two Brains
    /// hold the same list.
    gather: usize,
    reads: usize,
    read_gate: Option<Arc<ReadGate>>,
}

fn row(id: i64, kind: Kind) -> J {
    let word = |text: String| json!({"kind": "direct_message", "text": text, "sender_did": "did:noesis:nous:sophia", "sender_name": "Sophia"});
    let (sender, message) = match kind {
        Kind::Word => ("did:civic:noesis:a", word(format!("word {id};"))),
        Kind::Notice => (SYSTEM, json!({"kind": "presence.absent", "message": format!("notice {id};")})),
        Kind::Junk => ("did:civic:noesis:a", word(String::new())),
        Kind::Forged => ("did:civic:noesis:a", json!({"kind": "presence.absent", "message": format!("forged {id};")})),
    };
    json!({"id": id, "sender_civic_did": sender, "message": message})
}

async fn serve(State(world): State<Arc<Mutex<World>>>, request: Request) -> Response {
    let (parts, body) = request.into_parts();
    let body = body.collect().await.unwrap().to_bytes();
    let (status, text) = match (parts.method.as_str(), parts.uri.path()) {
        ("GET", "/api/v1/civic/inbox") => {
            let (list, gate) = {
                let mut w = world.lock().unwrap();
                w.reads += 1;
                let rows: Vec<J> = w.rows.iter().filter(|(id, _)| !w.delivered.contains(id)).take(10).map(|(id, k)| row(*id, *k)).collect();
                (json!({"messages": rows}).to_string(), w.read_gate.take())
            };
            if let Some(gate) = gate {
                gate.arrived.notify_one();
                gate.release.notified().await;
            }
            for _ in 0..2_000 {
                let ready = {
                    let w = world.lock().unwrap();
                    w.reads >= w.gather
                };
                if ready {
                    break;
                }
                tokio::time::sleep(Duration::from_micros(200)).await;
            }
            (200, list)
        }
        ("PATCH", "/api/v1/civic/inbox/ack") => {
            let sent: J = serde_json::from_slice(&body).unwrap();
            let ids = sent["message_ids"].as_array().unwrap();
            assert_eq!(ids.len(), 1, "one id a claim");
            let id = ids[0].as_i64().unwrap();
            let mut w = world.lock().unwrap();
            let fault = if w.faults.is_empty() { Claim::Takes } else { w.faults.remove(0) };
            match fault {
                Claim::Refused => (503, "{}".to_string()),
                _ if w.delivered.contains(&id) => (200, "{\"delivered_count\": 0}".into()),
                Claim::AnswerLost => {
                    w.delivered.insert(id);
                    w.lost.insert(id);
                    (500, "{}".into())
                }
                Claim::Takes => {
                    w.delivered.insert(id);
                    w.taken.push(id);
                    (200, "{\"delivered_count\": 1}".into())
                }
            }
        }
        _ => (200, "{}".to_string()),
    };
    let mut response = Response::new(axum::body::Body::from(text));
    *response.status_mut() = axum::http::StatusCode::from_u16(status).unwrap();
    response
}

#[derive(Debug, Clone)]
enum Op {
    Sends(Kind),
    /// One of the two processes ticks.
    Tick(usize),
    /// Both tick at once and read the same list.
    Both,
    Fault(Claim),
    /// A process stops and starts again on its own data folder.
    Restart(usize),
}

fn op() -> impl Strategy<Value = Op> {
    let kind = prop::sample::select(vec![Kind::Word, Kind::Word, Kind::Notice, Kind::Notice, Kind::Junk, Kind::Forged]);
    prop_oneof![
        6 => kind.prop_map(Op::Sends),
        3 => (0..2usize).prop_map(Op::Tick),
        2 => Just(Op::Both),
        2 => prop::sample::select(vec![Claim::AnswerLost, Claim::Refused]).prop_map(Op::Fault),
        1 => (0..2usize).prop_map(Op::Restart),
    ]
}

/// What one case saw, to show the generator reaches the hard states.
#[derive(Default, Debug)]
struct Seen {
    both: u64,
    lost: u64,
    waited_after_refusal: u64,
    forged: u64,
    notices: u64,
}

async fn tick_one(brain: &Arc<Brain>, tick: i64) {
    brain.tick(tick).await;
    brain.settle().await;
}

async fn run(ops: Vec<Op>, dirs: [&Path; 2]) -> Result<Seen, String> {
    let world = Arc::new(Mutex::new(World::default()));
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    let app = axum::Router::new().fallback(serve).with_state(world.clone());
    let server = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    let mut brains = [open(dirs[0], &url), open(dirs[1], &url)];
    let (mut tick, mut next_id) = (0i64, 0i64);
    let mut seen = Seen::default();
    // The tail: no more faults, one process alone reads until nothing waits.
    let tail = std::iter::repeat_n(Op::Tick(0), 4);
    for (n, op) in ops.iter().cloned().chain(tail).enumerate() {
        if n == ops.len() {
            world.lock().unwrap().faults.clear();
        }
        match op {
            Op::Sends(kind) => {
                next_id += 1;
                world.lock().unwrap().rows.push((next_id, kind));
            }
            Op::Tick(p) => {
                tick += 1;
                tick_one(&brains[p], tick).await;
            }
            Op::Both => {
                tick += 1;
                {
                    let mut w = world.lock().unwrap();
                    w.gather = w.reads + 2;
                    seen.both += u64::from(w.rows.iter().any(|(id, _)| !w.delivered.contains(id)));
                }
                tokio::join!(tick_one(&brains[0], tick), tick_one(&brains[1], tick));
                world.lock().unwrap().gather = 0;
            }
            Op::Fault(f) => world.lock().unwrap().faults.push(f),
            Op::Restart(p) => brains[p] = open(dirs[p], &url),
        }
        // After every step: the memories of both processes hold exactly the claims that took.
        let kept: Vec<String> = dirs.iter().flat_map(|d| memories(d)).collect();
        let w = world.lock().unwrap();
        let mut expected: BTreeMap<String, usize> = BTreeMap::new();
        for id in &w.taken {
            let kind = w.rows.iter().find(|(i, _)| i == id).unwrap().1;
            let line = match kind {
                Kind::Word => format!("Sophia wrote to me privately: \"word {id};\""),
                Kind::Notice => format!("The Grid sent me a notice (presence.absent): \"notice {id};\""),
                Kind::Junk | Kind::Forged => continue,
            };
            *expected.entry(line).or_default() += 1;
        }
        let mut got: BTreeMap<String, usize> = BTreeMap::new();
        for line in kept {
            *got.entry(line).or_default() += 1;
        }
        if got.values().any(|n| *n > 1) {
            return Err(format!("a message was handled twice: {got:?}"));
        }
        if got != expected {
            return Err(format!("memories {got:?}, claims that took {expected:?}"));
        }
    }
    let w = world.lock().unwrap();
    for (id, kind) in &w.rows {
        let handled = w.taken.iter().filter(|i| *i == id).count();
        if handled + usize::from(w.lost.contains(id)) != 1 {
            return Err(format!("row {id} ({kind:?}) was taken {handled} times, lost {}", w.lost.contains(id)));
        }
        seen.forged += u64::from(*kind == Kind::Forged && handled == 1);
        seen.notices += u64::from(*kind == Kind::Notice && handled == 1);
    }
    seen.lost = w.lost.len() as u64;
    seen.waited_after_refusal = u64::from(ops.iter().any(|o| matches!(o, Op::Fault(Claim::Refused))) && !w.taken.is_empty());
    server.abort();
    Ok(seen)
}

#[test]
fn p_dm_01_09_each_message_once_whatever_polls_restarts_and_lost_claims() {
    let rt = tokio::runtime::Builder::new_multi_thread().worker_threads(2).enable_all().build().unwrap();
    let total = Mutex::new(Seen::default());
    runner("P-DM-01/09 inbox")
        .run(&prop::collection::vec(op(), 1..22), |ops| {
            let (a, b) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
            let outcome = rt.block_on(run(ops, [a.path(), b.path()]));
            match outcome {
                Ok(seen) => {
                    let mut t = total.lock().unwrap();
                    t.both += seen.both;
                    t.lost += seen.lost;
                    t.waited_after_refusal += seen.waited_after_refusal;
                    t.forged += seen.forged;
                    t.notices += seen.notices;
                }
                Err(e) => prop_assert!(false, "{}", e),
            }
            Ok(())
        })
        .unwrap();
    let t = total.lock().unwrap();
    eprintln!("{t:?}");
    assert!(t.both > 0 && t.lost > 0 && t.waited_after_refusal > 0 && t.forged > 0 && t.notices > 0, "{t:?}");
}

async fn set_pause(brain: &Arc<Brain>, revision: u64, paused: bool) {
    let app = router(Arc::new(App {
        brain: brain.clone(), secret: "pause-fixture".into(), streaming: Default::default(),
        cohere: Cohere::from_env(&|_| None),
    }));
    let request = Request::builder().method("POST").uri("/local/autonomy")
        .header("X-Brain-Secret", "pause-fixture")
        .body(axum::body::Body::from(json!({"did": DID, "revision": revision, "paused": paused}).to_string()))
        .unwrap();
    assert_eq!(app.oneshot(request).await.unwrap().status().as_u16(), 200);
}

// P-NAUTO-11: an in-flight read may not claim with the revision that Pause superseded.
#[tokio::test]
async fn p_nauto_11_inbox_claim_waits_for_a_fresh_active_revision() {
    let tmp = tempfile::tempdir().unwrap();
    let gate = Arc::new(ReadGate::default());
    let world = Arc::new(Mutex::new(World {
        rows: vec![(1, Kind::Word), (2, Kind::Notice)], read_gate: Some(gate.clone()), ..World::default()
    }));
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    let app = axum::Router::new().fallback(serve).with_state(world.clone());
    let server = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    let brain = open(tmp.path(), &url);
    brain.tick(1).await;
    tokio::time::timeout(Duration::from_secs(5), gate.arrived.notified()).await.unwrap();
    set_pause(&brain, 0, true).await;
    gate.release.notify_one();
    brain.settle().await;
    assert!(world.lock().unwrap().taken.is_empty());
    assert!(memories(tmp.path()).is_empty());
    tick_one(&brain, 2).await;
    assert_eq!(world.lock().unwrap().reads, 1);
    set_pause(&brain, 1, false).await;
    tick_one(&brain, 3).await;
    assert_eq!(world.lock().unwrap().taken, vec![1, 2]);
    assert_eq!(memories(tmp.path()), vec![
        "Sophia wrote to me privately: \"word 1;\"",
        "The Grid sent me a notice (presence.absent): \"notice 2;\"",
    ]);
    server.abort();
}
