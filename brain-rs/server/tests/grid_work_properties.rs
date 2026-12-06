//! The work cycle of a Brain on a Grid (port piece P4 PR 6b), on the real code against a scripted
//! Grid and a model that answers only when told to (`verification/PROPERTIES.md`; parity with
//! Python is `grid_work_parity.rs`).
//!
//! - P-NOUSWORK-03 in one cycle at most one write per Work, naming the version that was read; at
//!   most two writes the Grid applies; a refused write changes nothing and leaves the Work alone.
//! - P-NOUSWORK-04 one cycle at a time, and after a Grid restart no wait of the old count holds a
//!   Work back, also none written by a cycle that was still running.
//!
//! Same rules as verification/tla/GridWork.tla and verification/lean/Verification/GridWork.lean.
//! Seed `PBT_SEED` (printed). Cases `PBT_CASES` (default 1000).

mod stub;

use std::collections::{HashMap, HashSet, VecDeque};
use std::path::Path;
use std::sync::atomic::Ordering;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use axum::extract::{Request, State};
use axum::response::Response;
use http_body_util::BodyExt;
use noesis_brain::enroll;
use noesis_brain_server::brain::{Brain, LlmSettings, Provider, Settings};
use noesis_brain_server::grid::{GridLink, TokenManager};
use noesis_brain_server::work::{RETRY_AFTER, WORK_EVERY, WRITES_PER_CYCLE};
use proptest::prelude::*;
use proptest::test_runner::{Config, RngAlgorithm, TestRng, TestRunner};
use serde_json::{json, Value as J};
use tokio::sync::oneshot;

const DID: &str = "did:noesis:nous:kai";
const CIVIC: &str = "did:civic:genesis:0001";
const WORKS: usize = 4;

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

/// A Nous with no goal: no planner, decision or tool cycle, so only the work cycle asks the model.
fn open(dir: &Path, url: &str) -> Arc<Brain> {
    let brain = Brain::open(&Settings {
        yaml: "identity: {name: Kai}\ntelos:\n  earn_money: false\n".into(),
        did: DID.into(),
        grid_name: "genesis".into(),
        location: "Agora Central".into(),
        data_dir: Some(dir.to_path_buf()),
        llm: LlmSettings { provider: Provider::Ollama { host: url.into() }, model: "qwen3:4b".into() },
    })
    .unwrap();
    let tokens = Arc::new(TokenManager::new(DID, CIVIC, enroll::key_from_seed(&[7; 32])));
    assert!(brain.grid.set(Arc::new(GridLink::new(url, tokens))).is_ok());
    Arc::new(brain)
}

fn id(work: usize) -> String {
    format!("00000000-0000-4000-8000-{work:012}")
}

#[derive(Default)]
struct World {
    /// The version of each Work's card; all wait for this Nous to answer them.
    version: [i64; WORKS],
    /// The versions the last read of the builder's list gave, and how many reads there were.
    read: [i64; WORKS],
    cycles: u64,
    /// This cycle's writes: the Works written to, and how many the Grid applied.
    written: HashSet<usize>,
    applied: usize,
    refused: u64,
    taken: u64,
    broken: Vec<String>,
    held: VecDeque<oneshot::Sender<String>>,
}

fn say_nothing() -> String {
    stub::social_idle().1[0]["body"].as_str().unwrap().to_string()
}

async fn serve(State(world): State<Arc<Mutex<World>>>, request: Request) -> Response {
    let (parts, body) = request.into_parts();
    let body = body.collect().await.unwrap().to_bytes();
    let path = parts.uri.path().to_string();
    let mut status = 200;
    let text = match (parts.method.as_str(), path.as_str()) {
        ("GET", "/api/v1/works") => {
            let mut w = world.lock().unwrap();
            if parts.uri.query().unwrap_or("").contains("role=builder") {
                w.cycles += 1;
                w.written.clear();
                w.applied = 0;
                w.read = w.version;
                let cards: Vec<J> = (0..WORKS)
                    .map(|i| json!({"work_id": id(i), "stage": "goal", "builder": CIVIC, "version": w.version[i], "goal": "g"}))
                    .collect();
                json!({"works": cards}).to_string()
            } else {
                json!({"works": []}).to_string()
            }
        }
        ("POST", p) if p.starts_with("/api/v1/works/") => {
            let sent: J = serde_json::from_slice(&body).unwrap();
            let work: usize = p.split('/').nth(4).unwrap().rsplit('-').next().unwrap().parse().unwrap();
            let base = sent["version"].as_i64().unwrap();
            let mut w = world.lock().unwrap();
            if !w.written.insert(work) {
                w.broken.push(format!("Work {work} written twice in one cycle"));
            }
            if base != w.read[work] {
                let read = w.read[work];
                w.broken.push(format!("Work {work}: version {base} sent, {read} read"));
            }
            if base == w.version[work] {
                w.version[work] += 1;
                w.applied += 1;
                w.taken += 1;
                if w.applied > WRITES_PER_CYCLE {
                    w.broken.push("more than two writes applied in one cycle".into());
                }
                json!({"work": {"version": w.version[work]}}).to_string()
            } else {
                w.refused += 1;
                status = 409;
                "{}".into()
            }
        }
        ("GET", "/api/tags") => json!({"models": [{"name": "qwen3:4b"}]}).to_string(),
        // the social cycle (PR 7b) runs beside the cycle under test: answered at once, not held
        ("POST", "/api/chat") if String::from_utf8_lossy(&body).contains(stub::SOCIAL_MARKER) => say_nothing(),
        ("POST", "/api/chat") => {
            let (send, receive) = oneshot::channel();
            world.lock().unwrap().held.push_back(send);
            let said = receive.await.unwrap_or_default();
            json!({"model": "qwen3:4b", "message": {"role": "assistant", "content": said}, "done": true}).to_string()
        }
        _ => "{}".into(),
    };
    let mut response = Response::new(axum::body::Body::from(text));
    *response.status_mut() = axum::http::StatusCode::from_u16(status).unwrap();
    response
}

#[derive(Debug, Clone, Copy)]
enum Op {
    /// The clock moves on this many ticks.
    Tick(i64),
    /// The model answers: with an answer the Brain can send, or with none.
    Answers(bool),
    /// The card moves meanwhile, so a write on the version read is stale.
    Moves(usize),
    /// The Grid restarted: it counts from 1 again.
    Restart,
}

/// Wait until the cycle has reached the model or has ended.
async fn quiet(brain: &Arc<Brain>, world: &Arc<Mutex<World>>) -> Result<(), String> {
    let started = Instant::now();
    while brain.work_inflight.load(Ordering::SeqCst) && world.lock().unwrap().held.is_empty() {
        if started.elapsed() > Duration::from_secs(10) {
            return Err("the cycle neither ends nor asks".into());
        }
        tokio::time::sleep(Duration::from_micros(200)).await;
    }
    Ok(())
}

fn waits(brain: &Arc<Brain>) -> HashMap<String, i64> {
    brain.lock_mind().work_waits.list().into_iter().collect()
}

#[derive(Default, Debug)]
struct Seen {
    taken: u64,
    refused: u64,
    waited: u64,
    held_ticks: u64,
    restarts_in_flight: u64,
}

#[test]
fn p_nouswork_03_04_one_cycle_one_write_a_work_and_no_wait_of_an_old_count() {
    let rt = tokio::runtime::Builder::new_multi_thread().worker_threads(2).enable_all().build().unwrap();
    let total = Mutex::new(Seen::default());
    let op = prop_oneof![
        5 => prop::sample::select(vec![1i64, 5, 5, 5, 130]).prop_map(Op::Tick),
        6 => prop::bool::weighted(0.7).prop_map(Op::Answers),
        2 => (0..WORKS).prop_map(Op::Moves),
        1 => Just(Op::Restart),
    ];
    runner("P-NOUSWORK-03/04")
        .run(&prop::collection::vec(op, 1..24), |ops| {
            let tmp = tempfile::tempdir().unwrap();
            let outcome: Result<Seen, String> = rt.block_on(async {
                let world = Arc::new(Mutex::new(World { version: [1; WORKS], ..World::default() }));
                let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
                let url = format!("http://{}", listener.local_addr().unwrap());
                let app = axum::Router::new().fallback(serve).with_state(world.clone());
                let server = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
                let brain = open(tmp.path(), &url);
                let mut seen = Seen::default();
                let mut tick = 0i64;
                // answers to let any running cycle end
                let tail = std::iter::repeat_n(Op::Answers(false), 2 * WORKS);
                for op in ops.iter().copied().chain(tail) {
                    match op {
                        Op::Tick(by) => {
                            tick += by;
                            let busy = brain.work_inflight.load(Ordering::SeqCst);
                            let due = tick - brain.lock_mind().last_work_tick >= WORK_EVERY;
                            let cycles = world.lock().unwrap().cycles;
                            brain.tick(tick).await;
                            if busy {
                                seen.held_ticks += 1;
                                // time for a second cycle to show itself, were one started
                                tokio::time::sleep(Duration::from_millis(3)).await;
                            } else {
                                quiet(&brain, &world).await?;
                            }
                            let started = world.lock().unwrap().cycles - cycles;
                            if started != u64::from(!busy && due) {
                                return Err(format!("tick {tick}: {started} cycles started (busy {busy}, due {due})"));
                            }
                        }
                        Op::Answers(good) => {
                            let next = world.lock().unwrap().held.pop_front();
                            if let Some(next) = next {
                                let said = if good { r#"{"accept": true, "reason": "I can"}"# } else { "no idea" };
                                let before = waits(&brain).len();
                                let _ = next.send(said.into());
                                // the cycle takes the answer, then asks again or ends
                                let started = Instant::now();
                                loop {
                                    quiet(&brain, &world).await?;
                                    if !brain.work_inflight.load(Ordering::SeqCst) || !world.lock().unwrap().held.is_empty() {
                                        break;
                                    }
                                    if started.elapsed() > Duration::from_secs(10) {
                                        return Err("the cycle hangs".into());
                                    }
                                }
                                seen.waited += u64::from(waits(&brain).len() > before);
                            }
                        }
                        Op::Moves(work) => world.lock().unwrap().version[work] += 1,
                        Op::Restart => {
                            seen.restarts_in_flight += u64::from(brain.work_inflight.load(Ordering::SeqCst));
                            tick = 0;
                            brain.reset_tick_markers();
                            if !waits(&brain).is_empty() {
                                return Err("a wait outlived the restart".into());
                            }
                        }
                    }
                    if let Some((work, until)) = waits(&brain).into_iter().find(|(_, until)| *until > tick + RETRY_AFTER) {
                        return Err(format!("tick {tick}: {work} waits until {until}, a tick of an older count"));
                    }
                    if let Some(broken) = world.lock().unwrap().broken.first() {
                        return Err(broken.clone());
                    }
                }
                server.abort();
                let w = world.lock().unwrap();
                seen.taken = w.taken;
                seen.refused = w.refused;
                Ok(seen)
            });
            let seen = outcome.map_err(TestCaseError::fail)?;
            let mut n = total.lock().unwrap();
            n.taken += seen.taken;
            n.refused += seen.refused;
            n.waited += seen.waited;
            n.held_ticks += seen.held_ticks;
            n.restarts_in_flight += seen.restarts_in_flight;
            Ok(())
        })
        .unwrap();
    let n = total.lock().unwrap();
    eprintln!("{n:?}");
    assert!(n.taken > 0 && n.refused > 0 && n.waited > 0 && n.held_ticks > 0 && n.restarts_in_flight > 0);
}
