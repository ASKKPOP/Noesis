//! The offline action queue (port piece P4, PR 9), as `wire/queue.py` and `GridWireClient.post_actions`,
//! `_enqueue_all` and `_maybe_replay` do it: a batch the Grid did not take (a transport error or a 5xx) is
//! kept, one row per action, and sent again through the batch route after the next batch the Grid takes.
//!
//! Parity: `brain/parity/fixtures/wire_queue.json` (`brain/scripts/parity_wire_queue.py`). The properties
//! (`verification/PROPERTIES.md`, `P-WIREQ-01..05`):
//!
//! - no key is sent again after the Grid took it (an acknowledged row is deleted in the same step);
//! - the queue file keeps its rows across a restart;
//! - at the cap the oldest row goes first;
//! - a 4xx is not kept (retrying will not fix it).
//!
//! **It can lose events, by design.** The cap evicts the oldest; a duplicate of a kept event at the cap still
//! evicts the oldest (Python checks the cap before it ignores the duplicate); and the Grid records a key
//! *before* it dispatches the event, so a dispatch that failed on the Grid is not retried when the same key
//! comes again. A kept event is sent at least once; it is never promised to have taken effect.
//!
//! One difference from Python: the file lives in the Brain's data folder (`wire-queue.db`), not in
//! `SOCKET_DIR` (`/tmp` by default), so a restart really finds it.

use std::path::Path;
use std::sync::Mutex;

use noesis_brain::json::{dumps_canonical, parse, Value};
use rusqlite::{params, Connection};
use sha2::{Digest, Sha256};

use crate::grid_tools::{GridCaller, Request};

/// `QUEUE_CAPACITY`.
pub const QUEUE_CAPACITY: usize = 10_000;
/// `replay_batch_size`.
pub const REPLAY_BATCH_SIZE: usize = 100;
pub const QUEUE_FILE: &str = "wire-queue.db";

fn sha256_hex(text: &str) -> String {
    Sha256::digest(text.as_bytes()).iter().map(|b| format!("{b:02x}")).collect()
}

/// `derive_idempotency_key`: `sha256("{did}:{tick}:{event_type}:{sha256(canonical payload)}")`. The formula is
/// the Grid's primary key in `brain_event_ingest`; it never changes without a migration.
pub fn derive_idempotency_key(brain_did: &str, tick: i64, event_type: &str, payload: &Value) -> String {
    let payload_hash = sha256_hex(&dumps_canonical(payload, true));
    sha256_hex(&format!("{brain_did}:{tick}:{event_type}:{payload_hash}"))
}

/// One row, as `dequeue_batch` returns it.
#[derive(Debug, Clone, PartialEq)]
pub struct Queued {
    pub row_id: i64,
    pub idempotency_key: String,
    pub brain_did: String,
    pub tick: i64,
    pub event_type: String,
    pub payload: Value,
}

pub struct WireQueue {
    conn: Mutex<Connection>,
    capacity: usize,
}

fn fault(e: rusqlite::Error) -> String {
    e.to_string()
}

impl WireQueue {
    pub fn open(path: &Path) -> Result<WireQueue, String> {
        WireQueue::open_with_capacity(path, QUEUE_CAPACITY)
    }

    /// A smaller cap than `QUEUE_CAPACITY` is for tests (the fixture's small-cap scripts).
    pub fn open_with_capacity(path: &Path, capacity: usize) -> Result<WireQueue, String> {
        let conn = Connection::open(path).map_err(fault)?;
        let _: String = conn.query_row("PRAGMA journal_mode=WAL", [], |r| r.get(0)).map_err(fault)?;
        conn.execute_batch(
            "PRAGMA synchronous=NORMAL;
             CREATE TABLE IF NOT EXISTS wire_queue (
                 id              INTEGER PRIMARY KEY AUTOINCREMENT,
                 idempotency_key TEXT    NOT NULL UNIQUE,
                 brain_did       TEXT    NOT NULL,
                 tick            INTEGER NOT NULL,
                 event_type      TEXT    NOT NULL,
                 payload_json    TEXT    NOT NULL,
                 enqueued_at     INTEGER NOT NULL
             );
             CREATE INDEX IF NOT EXISTS idx_enqueued_at ON wire_queue (enqueued_at);",
        )
        .map_err(fault)?;
        Ok(WireQueue { conn: Mutex::new(conn), capacity })
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, Connection> {
        self.conn.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub fn size(&self) -> usize {
        self.lock().query_row("SELECT COUNT(*) FROM wire_queue", [], |r| r.get::<_, i64>(0)).map(|n| n as usize).unwrap_or(0)
    }

    /// `enqueue`: evict the oldest rows until under the cap, then insert (a repeated key is ignored). The
    /// eviction happens even when the insert is then ignored, as in Python.
    pub fn enqueue(&self, brain_did: &str, tick: i64, event_type: &str, payload: &Value) -> Result<String, String> {
        let key = derive_idempotency_key(brain_did, tick, event_type, payload);
        let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0);
        let mut conn = self.lock();
        let tx = conn.transaction().map_err(fault)?;
        loop {
            let count: i64 = tx.query_row("SELECT COUNT(*) FROM wire_queue", [], |r| r.get(0)).map_err(fault)?;
            if (count as usize) < self.capacity {
                break;
            }
            tx.execute("DELETE FROM wire_queue WHERE id = (SELECT MIN(id) FROM wire_queue)", []).map_err(fault)?;
        }
        tx.execute(
            "INSERT OR IGNORE INTO wire_queue (idempotency_key, brain_did, tick, event_type, payload_json, enqueued_at) VALUES (?, ?, ?, ?, ?, ?)",
            params![key, brain_did, tick, event_type, dumps_canonical(payload, true), now],
        )
        .map_err(fault)?;
        tx.commit().map_err(fault)?;
        Ok(key)
    }

    /// `dequeue_batch`: up to `n` rows, lowest id first; none is deleted.
    pub fn dequeue_batch(&self, n: usize) -> Vec<Queued> {
        let conn = self.lock();
        let Ok(mut stmt) = conn.prepare("SELECT id, idempotency_key, brain_did, tick, event_type, payload_json FROM wire_queue ORDER BY id ASC LIMIT ?") else {
            return Vec::new();
        };
        let rows = stmt.query_map([n as i64], |r| {
            Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?, r.get::<_, i64>(3)?, r.get::<_, String>(4)?, r.get::<_, String>(5)?))
        });
        let Ok(rows) = rows else { return Vec::new() };
        rows.flatten()
            .map(|(row_id, idempotency_key, brain_did, tick, event_type, json)| Queued {
                row_id, idempotency_key, brain_did, tick, event_type, payload: parse(&json).unwrap_or(Value::Null),
            })
            .collect()
    }

    /// `mark_acked`: delete those rows.
    pub fn mark_acked(&self, row_ids: &[i64]) {
        let mut conn = self.lock();
        if let Ok(tx) = conn.transaction() {
            for id in row_ids {
                let _ = tx.execute("DELETE FROM wire_queue WHERE id = ?", [id]);
            }
            let _ = tx.commit();
        };
    }
}

/// What a post leaves behind: the queue and the replay lock (`_replay_lock`).
pub struct Outbox {
    pub queue: WireQueue,
    pub brain_did: String,
    pub batch_size: usize,
    replaying: tokio::sync::Mutex<()>,
}

impl Outbox {
    pub fn new(queue: WireQueue, brain_did: &str) -> Outbox {
        Outbox { queue, brain_did: brain_did.to_string(), batch_size: REPLAY_BATCH_SIZE, replaying: tokio::sync::Mutex::new(()) }
    }

    pub fn with_batch_size(mut self, n: usize) -> Outbox {
        self.batch_size = n;
        self
    }

    /// `_enqueue_all`: one row per action; a failed insert is said, not raised.
    fn keep_all(&self, tick: i64, actions: &[Value]) {
        for act in actions {
            let event_type = match act {
                Value::Object(o) => match noesis_brain::json::get(o, "action_type") {
                    Some(Value::Str(s)) => s.clone(),
                    Some(other) => noesis_brain::json::dumps_python(other),
                    None => "unknown".to_string(),
                },
                _ => "unknown".to_string(),
            };
            if let Err(e) = self.queue.enqueue(&self.brain_did, tick, &event_type, act) {
                eprintln!("[Brain] wire_queue enqueue failed for action_type={event_type}: {e}");
            }
        }
    }

    /// `_maybe_replay`: drain the queue through `/api/v1/brain/events/batch`; stop at the first transport
    /// error or non-2xx, leaving the rest kept. One drain at a time.
    pub async fn replay(&self, caller: &dyn GridCaller) {
        if self.queue.size() == 0 {
            return;
        }
        let Ok(_guard) = self.replaying.try_lock() else { return };
        loop {
            let batch = self.queue.dequeue_batch(self.batch_size);
            if batch.is_empty() {
                break;
            }
            // Kept from before Stage 0 closed the act: dropped, never sent.
            let closed: Vec<i64> = batch
                .iter()
                .filter(|e| crate::stage0_policy::refuses_verb(&e.event_type) || crate::stage0_policy::refuses_action(&e.payload))
                .map(|e| e.row_id)
                .collect();
            if !closed.is_empty() {
                self.queue.mark_acked(&closed);
                continue;
            }
            let events = batch
                .iter()
                .map(|e| {
                    Value::Object(vec![
                        ("idempotency_key".into(), Value::Str(e.idempotency_key.clone())),
                        ("brain_did".into(), Value::Str(e.brain_did.clone())),
                        ("tick".into(), Value::Int(e.tick)),
                        ("event_type".into(), Value::Str(e.event_type.clone())),
                        ("payload".into(), e.payload.clone()),
                    ])
                })
                .collect();
            let body = Value::Object(vec![("events".into(), Value::List(events))]);
            let request = Request { method: "POST".into(), path: "/api/v1/brain/events/batch".into(), query: Vec::new(), body: Some(body) };
            match caller.call(request).await {
                Err(_) => return,
                Ok((status, _)) if (200..300).contains(&status) => {
                    let ids: Vec<i64> = batch.iter().map(|e| e.row_id).collect();
                    self.queue.mark_acked(&ids);
                }
                Ok((status, text)) => {
                    eprintln!("[Brain] grid_wire batch replay rejected: status={status} body={}", text.chars().take(200).collect::<String>());
                    return;
                }
            }
        }
    }
}

/// `GridWireClient.post_actions`: deliver now; on success drain what was kept; on a transport error or a
/// 5xx keep each action; a 4xx is said and dropped. With no outbox a failure is dropped (said). An act Stage 0
/// closes is dropped first: neither sent nor kept.
pub async fn post_actions(caller: &dyn GridCaller, outbox: Option<&Outbox>, tick: i64, actions: Vec<Value>) {
    let actions = crate::stage0_policy::permitted(actions);
    if actions.is_empty() {
        return;
    }
    let body = Value::Object(vec![("tick".into(), Value::Int(tick)), ("actions".into(), Value::List(actions.clone()))]);
    let request = Request { method: "POST".into(), path: "/api/v1/brain/actions".into(), query: Vec::new(), body: Some(body) };
    let keep = |why: &str| match outbox {
        Some(o) => o.keep_all(tick, &actions),
        None => eprintln!("[Brain] grid_wire actions failed ({why}) but no queue configured — DROPPED {} actions", actions.len()),
    };
    match caller.call(request).await {
        Ok((status, _)) if (200..300).contains(&status) => {
            if let Some(o) = outbox {
                o.replay(caller).await;
            }
        }
        Ok((status, _)) if status >= 500 => keep(&format!("status={status}")),
        Ok((status, text)) => eprintln!("[Brain] grid_wire actions rejected: status={status} body={}", text.chars().take(200).collect::<String>()),
        Err(e) => {
            eprintln!("[Brain] grid_wire actions transport error, queueing: {e}");
            keep(&e);
        }
    }
}
