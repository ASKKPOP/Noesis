//! The offline action queue, on the real code against a scripted Grid and a plain-list reference
//! (`verification/PROPERTIES.md`; parity with Python is `wire_queue_parity.rs`). Python twin:
//! brain/test/test_wire_queue_properties.py.
//!
//! - P-WIREQ-01 a key the Grid took (2xx on the batch route) is not sent again unless it was kept anew.
//! - P-WIREQ-02 a restart keeps every row.
//! - P-WIREQ-03 never more than the cap; at the cap the oldest goes first.
//! - P-WIREQ-04 only a transport error or a 5xx keeps a batch; a 2xx, 3xx and 4xx do not.
//! - P-WIREQ-05 only kept rows are sent, oldest first, in batches of at most the batch size. The queue CAN lose
//!   events (evicted at the cap; a taken batch whose answer was lost is sent again): two fixed tests show it.
//!
//! Same rules as verification/tla/WireQueue.tla and verification/lean/Verification/WireQueue.lean.
//! Seed `PBT_SEED` (printed). Cases `PBT_CASES` (default 1000).

use std::collections::HashSet;
use std::sync::{Arc, Mutex};

use noesis_brain::json::Value;
use noesis_brain_server::grid_tools::{GridCaller, Request};
use noesis_brain_server::hooks::BoxFuture;
use noesis_brain_server::queue::{post_actions, Outbox, WireQueue};
use proptest::prelude::*;
use proptest::test_runner::{Config, RngAlgorithm, TestRng, TestRunner};
use sha2::{Digest, Sha256};

const DID: &str = "did:noesis:nous:alpha";
const KINDS: [&str; 4] = ["speak", "move", "vote", "lore"];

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

fn hex(text: &str) -> String {
    Sha256::digest(text.as_bytes()).iter().map(|b| format!("{b:02x}")).collect()
}

/// The idempotency key, written out here from the rule (D-38-A8), not read from the code.
fn key_of(tick: i64, kind: &str, n: usize) -> String {
    let body = hex(&format!("{{\"action_type\":\"{kind}\",\"n\":{n}}}"));
    hex(&format!("{DID}:{tick}:{kind}:{body}"))
}

fn action(kind: &str, n: usize) -> Value {
    Value::Object(vec![("action_type".into(), Value::Str(kind.into())), ("n".into(), Value::Int(n as i64))])
}

/// What the Grid answers: a status, or `None` for no answer.
type Reply = Option<i64>;

#[derive(Debug, Clone)]
enum Step {
    Post { tick: i64, kinds: Vec<&'static str>, reply: Reply, batch: Vec<Reply> },
    Restart,
}

struct Grid {
    actions: Mutex<Option<Reply>>,
    batch: Mutex<Vec<Reply>>,
    sent: Mutex<Vec<(Vec<String>, Reply)>>,
}

impl GridCaller for Grid {
    fn call(&self, request: Request) -> BoxFuture<Result<(i64, String), String>> {
        let reply: Reply = if request.path == "/api/v1/brain/actions" {
            self.actions.lock().unwrap().take().expect("one scripted reply per post")
        } else {
            let mut b = self.batch.lock().unwrap();
            let r = if b.is_empty() { Some(200) } else { b.remove(0) };
            let Some(Value::Object(body)) = &request.body else { panic!("no body") };
            let Some(Value::List(events)) = noesis_brain::json::get(body, "events") else { panic!("no events") };
            let keys = events.iter().map(|e| match e {
                Value::Object(o) => match noesis_brain::json::get(o, "idempotency_key") { Some(Value::Str(s)) => s.clone(), _ => panic!() },
                _ => panic!(),
            }).collect();
            self.sent.lock().unwrap().push((keys, r));
            r
        };
        Box::pin(async move { reply.map(|s| (s, String::new())).ok_or_else(|| "down".to_string()) })
    }
}

fn keys(q: &WireQueue) -> Vec<String> {
    q.dequeue_batch(1_000_000).into_iter().map(|e| e.idempotency_key).collect()
}

/// One generated sequence on the real code beside a plain-list reference; the first property that fails.
fn run_case(rt: &tokio::runtime::Runtime, steps: &[Step], cap: usize, batch_size: usize) -> Result<(), String> {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("q.db");
    let open = || Outbox::new(WireQueue::open_with_capacity(&path, cap).unwrap(), DID).with_batch_size(batch_size);
    let mut outbox = open();
    let grid = Arc::new(Grid { actions: Mutex::new(None), batch: Mutex::new(vec![]), sent: Mutex::new(vec![]) });
    let mut rows: Vec<String> = Vec::new();
    let mut ever_kept: HashSet<String> = HashSet::new();
    let mut fresh_acked: HashSet<String> = HashSet::new();
    for step in steps {
        match step {
            Step::Restart => {
                let before = keys(&outbox.queue);
                drop(outbox);
                outbox = open();
                let after = keys(&outbox.queue);
                if after != before || after != rows {
                    return Err(format!("P-WIREQ-02: a restart changed the rows: {before:?} -> {after:?} (reference {rows:?})"));
                }
            }
            Step::Post { tick, kinds, reply, batch } => {
                let actions: Vec<Value> = kinds.iter().enumerate().map(|(i, k)| action(k, i)).collect();
                *grid.actions.lock().unwrap() = Some(*reply);
                *grid.batch.lock().unwrap() = batch.clone();
                let mark = grid.sent.lock().unwrap().len();
                let mut view = rows.clone();
                let acked_start = fresh_acked.clone();
                rt.block_on(post_actions(&*grid, Some(&outbox), *tick, actions));
                if !kinds.is_empty() {
                    match reply {
                        Some(s) if (200..300).contains(s) => {
                            let mut rest = batch.clone();
                            while !rows.is_empty() {
                                let n = rows.len().min(batch_size);
                                let r = if rest.is_empty() { Some(200) } else { rest.remove(0) };
                                match r {
                                    Some(s) if (200..300).contains(&s) => {
                                        fresh_acked.extend(rows.drain(..n));
                                    }
                                    _ => break,
                                }
                            }
                        }
                        None | Some(500..) => {
                            for (i, k) in kinds.iter().enumerate() {
                                let key = key_of(*tick, k, i);
                                if rows.len() >= cap {
                                    rows.remove(0);
                                }
                                if !rows.contains(&key) {
                                    rows.push(key.clone());
                                }
                                ever_kept.insert(key.clone());
                                fresh_acked.remove(&key);
                            }
                        }
                        Some(_) => {} // 1xx, 3xx, 4xx: not kept (P-WIREQ-04)
                    }
                }
                for (ks, r) in grid.sent.lock().unwrap()[mark..].iter() {
                    if ks.len() > batch_size {
                        return Err("P-WIREQ-05: a batch larger than the batch size".into());
                    }
                    if ks[..] != view[..ks.len().min(view.len())] || ks.len() > view.len() {
                        return Err(format!("P-WIREQ-05: a batch is not the oldest rows in order: {ks:?} vs {view:?}"));
                    }
                    if ks.iter().any(|k| !ever_kept.contains(k)) {
                        return Err("P-WIREQ-05: a row was sent that was never kept".into());
                    }
                    if ks.iter().any(|k| acked_start.contains(k)) {
                        return Err("P-WIREQ-01: a key the Grid took was sent again".into());
                    }
                    if matches!(r, Some(s) if (200..300).contains(s)) {
                        view.drain(..ks.len());
                    }
                }
                let real = keys(&outbox.queue);
                if real != rows {
                    return Err(format!("queue differs from the reference: {real:?} != {rows:?}"));
                }
                if real.len() > cap {
                    return Err("P-WIREQ-03: more rows than the cap".into());
                }
                if real.iter().collect::<HashSet<_>>().len() != real.len() {
                    return Err("a key twice in the queue".into());
                }
            }
        }
    }
    Ok(())
}

fn replies() -> impl Strategy<Value = Reply> {
    prop::sample::select(vec![Some(200), Some(201), Some(204), Some(301), Some(400), Some(401), Some(404), Some(429), Some(500), Some(502), Some(503), None])
}

fn steps() -> impl Strategy<Value = Vec<Step>> {
    let post = (0i64..4, prop::collection::vec(prop::sample::select(KINDS.to_vec()), 0..5), replies(),
        prop::collection::vec(prop::sample::select(vec![Some(200), Some(200), Some(200), Some(400), Some(500), None]), 0..4))
        .prop_map(|(tick, kinds, reply, batch)| Step::Post { tick, kinds, reply, batch });
    prop::collection::vec(prop_oneof![3 => post, 1 => Just(Step::Restart)], 1..13)
}

#[test]
fn p_wireq_01_to_05_a_kept_batch_is_sent_in_order_and_never_after_the_grid_took_it() {
    noesis_brain_server::stage0_policy::hold_open_for_tests();
    let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
    runner("P-WIREQ-01..05")
        .run(&(steps(), 1usize..7, prop::sample::select(vec![1usize, 2, 3, 100])), |(steps, cap, batch_size)| {
            run_case(&rt, &steps, cap, batch_size).map_err(TestCaseError::fail)
        })
        .unwrap();
}

#[test]
fn p_wireq_05_the_cap_evicts_the_oldest_and_it_is_gone() {
    noesis_brain_server::stage0_policy::hold_open_for_tests();
    let dir = tempfile::tempdir().unwrap();
    let q = WireQueue::open_with_capacity(&dir.path().join("q.db"), 3).unwrap();
    for t in 0..5 {
        q.enqueue(DID, t, "speak", &action("speak", t as usize)).unwrap();
    }
    let ticks: Vec<i64> = q.dequeue_batch(10).iter().map(|e| e.tick).collect();
    assert_eq!(ticks, vec![2, 3, 4]); // ticks 0 and 1 are lost
}

#[test]
fn p_wireq_05_a_taken_batch_whose_answer_was_lost_is_sent_again() {
    noesis_brain_server::stage0_policy::hold_open_for_tests();
    let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
    let steps = vec![
        Step::Post { tick: 1, kinds: vec!["speak"], reply: Some(503), batch: vec![] },
        Step::Post { tick: 2, kinds: vec!["move"], reply: Some(200), batch: vec![None, Some(200)] },
        Step::Post { tick: 3, kinds: vec!["vote"], reply: Some(200), batch: vec![Some(200)] },
    ];
    run_case(&rt, &steps, 5, 100).unwrap();
}
