//! The offline queue against what the Python Brain recorded (`brain/parity/fixtures/wire_queue.json`,
//! `brain/scripts/parity_wire_queue.py`, P-WIREQ-01..05): the same idempotency keys, the same rows after
//! every enqueue / dequeue / ack / reopen at small caps, the same eviction at the real cap, and the same calls
//! and kept rows after every post (200 / 4xx / 5xx / transport error, a restart in between).

use std::sync::{Arc, Mutex};

use noesis_brain::json::{dumps_canonical, parse, Value};
use noesis_brain_server::grid_tools::{GridCaller, Request};
use noesis_brain_server::hooks::BoxFuture;
use noesis_brain_server::queue::{derive_idempotency_key, Outbox, Queued, WireQueue, QUEUE_CAPACITY};
use serde_json::Value as J;

const DID: &str = "did:noesis:nous:alpha";

fn fixture() -> J {
    let path = format!("{}/../../brain/parity/fixtures/wire_queue.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
}

fn canon(text: &str) -> Value {
    parse(text).unwrap()
}

fn rows(q: &WireQueue) -> Vec<J> {
    q.dequeue_batch(1_000_000).iter().map(row).collect()
}

fn row(e: &Queued) -> J {
    serde_json::json!([e.row_id, e.idempotency_key, e.tick, e.event_type, dumps_canonical(&e.payload, true)])
}

#[test]
fn keys_match() {
    noesis_brain_server::stage0_policy::hold_open_for_tests();
    let f = fixture();
    for c in f["keys"].as_array().unwrap() {
        let key = derive_idempotency_key(c["did"].as_str().unwrap(), c["tick"].as_i64().unwrap(), c["event_type"].as_str().unwrap(), &canon(c["payload"].as_str().unwrap()));
        assert_eq!(key, c["key"].as_str().unwrap(), "{c}");
    }
}

#[test]
fn queue_scripts_match() {
    noesis_brain_server::stage0_policy::hold_open_for_tests();
    let f = fixture();
    for (n, c) in f["queues"].as_array().unwrap().iter().enumerate() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("q.db");
        let cap = c["cap"].as_u64().unwrap() as usize;
        let mut q = WireQueue::open_with_capacity(&path, cap).unwrap();
        for (i, (op, want)) in c["ops"].as_array().unwrap().iter().zip(c["trace"].as_array().unwrap()).enumerate() {
            let at = format!("queue {n} op {i} {op}");
            match op["op"].as_str().unwrap() {
                "enqueue" => {
                    let key = q.enqueue(DID, op["tick"].as_i64().unwrap(), op["event_type"].as_str().unwrap(), &canon(op["payload"].as_str().unwrap())).unwrap();
                    assert_eq!(J::String(key), *want, "{at}");
                }
                "dequeue" => {
                    let got: Vec<J> = q.dequeue_batch(op["n"].as_u64().unwrap() as usize).iter().map(|e| serde_json::json!([e.row_id, e.idempotency_key])).collect();
                    assert_eq!(J::Array(got), *want, "{at}");
                }
                "ack" => {
                    let ids: Vec<i64> = op["row_ids"].as_array().unwrap().iter().map(|v| v.as_i64().unwrap()).collect();
                    q.mark_acked(&ids);
                }
                "reopen" => {
                    drop(q);
                    q = WireQueue::open_with_capacity(&path, cap).unwrap();
                }
                "size" => assert_eq!(want.as_u64().unwrap() as usize, q.size(), "{at}"),
                other => panic!("{other}"),
            }
        }
        assert_eq!(J::Array(rows(&q)), c["rows"], "queue {n} rows");
        assert_eq!(q.size() as u64, c["size"].as_u64().unwrap());
    }
}

#[test]
fn the_real_cap_evicts_the_oldest() {
    noesis_brain_server::stage0_policy::hold_open_for_tests();
    let f = fixture();
    let c = &f["cap"];
    let dir = tempfile::tempdir().unwrap();
    let q = WireQueue::open(&dir.path().join("q.db")).unwrap();
    for i in 0..c["count"].as_i64().unwrap() {
        q.enqueue(DID, i, "speak", &Value::Object(vec![("i".into(), Value::Int(i))])).unwrap();
    }
    let all = q.dequeue_batch(1_000_000);
    assert_eq!(all.len(), QUEUE_CAPACITY);
    assert_eq!(all.len() as u64, c["size"].as_u64().unwrap());
    assert_eq!((all[0].tick, all.last().unwrap().tick), (c["first_tick"].as_i64().unwrap(), c["last_tick"].as_i64().unwrap()));
    assert_eq!((all[0].row_id, all.last().unwrap().row_id), (c["first_row_id"].as_i64().unwrap(), c["last_row_id"].as_i64().unwrap()));
}

/// A Grid that answers what the script says and writes down what it was sent.
struct Scripted {
    actions: Mutex<Vec<J>>,
    batch: Mutex<Vec<J>>,
    calls: Mutex<Vec<J>>,
}

impl GridCaller for Scripted {
    fn call(&self, request: Request) -> BoxFuture<Result<(i64, String), String>> {
        let body = dumps_canonical(&request.body.clone().unwrap_or(Value::Null), true);
        self.calls.lock().unwrap().push(serde_json::json!({"path": request.path, "body": body}));
        let list = if request.path == "/api/v1/brain/actions" { &self.actions } else { &self.batch };
        let reply = {
            let mut l = list.lock().unwrap();
            if l.is_empty() { J::from(200) } else { l.remove(0) }
        };
        Box::pin(async move {
            match reply.as_i64() {
                Some(s) => Ok((s, String::new())),
                None => Err("down".to_string()),
            }
        })
    }
}

#[tokio::test]
async fn client_scripts_match() {
    noesis_brain_server::stage0_policy::hold_open_for_tests();
    let f = fixture();
    for (n, c) in f["clients"].as_array().unwrap().iter().enumerate() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("q.db");
        let size = c["batch_size"].as_u64().unwrap() as usize;
        let open = || Outbox::new(WireQueue::open(&path).unwrap(), DID).with_batch_size(size);
        let mut outbox = open();
        let grid = Arc::new(Scripted { actions: Mutex::new(vec![]), batch: Mutex::new(vec![]), calls: Mutex::new(vec![]) });
        for (i, s) in c["steps"].as_array().unwrap().iter().enumerate() {
            let at = format!("client {n} step {i}");
            if s["op"] == "restart" {
                drop(outbox);
                outbox = open();
                assert_eq!(J::Array(rows(&outbox.queue)), s["rows"], "{at}");
                continue;
            }
            *grid.actions.lock().unwrap() = vec![s["reply"].clone()];
            *grid.batch.lock().unwrap() = s["batch"].as_array().unwrap().clone();
            grid.calls.lock().unwrap().clear();
            let Value::List(actions) = canon(s["actions"].as_str().unwrap()) else { panic!() };
            noesis_brain_server::queue::post_actions(&*grid, Some(&outbox), s["tick"].as_i64().unwrap(), actions).await;
            assert_eq!(J::Array(grid.calls.lock().unwrap().clone()), s["calls"], "{at} calls");
            assert_eq!(J::Array(rows(&outbox.queue)), s["rows"], "{at} rows");
            assert_eq!(outbox.queue.size() as u64, s["size"].as_u64().unwrap(), "{at}");
        }
    }
}
