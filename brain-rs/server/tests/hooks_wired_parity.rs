//! A Nous's hooks wired into the Rust Brain, replayed against the Python Brain's recording
//! (`brain/parity/fixtures/hooks_wired.json`, `brain/scripts/parity_hooks_wired.py`): BrainStart when
//! the hooks start, Tick, ReminderFired, TaskCompleted and ChatReceived where Python fires them. After
//! the start and after every tick or chat (steps and hooks finished): the requests the model server
//! was sent, `/local/state`, the four state hashes and the memory rows.

mod stub;

use std::sync::Arc;

use noesis_brain::identity::nous_did;
use noesis_brain::json::dumps_python;
use noesis_brain_server::brain::{Brain, Settings};
use noesis_brain_server::chat::ChatRequest;
use noesis_brain_server::env::llm_settings;
use rusqlite::types::ValueRef;
use rusqlite::Connection;
use serde_json::{json, Value as J};
use stub::{mask_now, Stub};

fn fixture(name: &str) -> J {
    let path = format!("{}/../../brain/parity/fixtures/{name}.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{path}: {e}"))).unwrap()
}

fn memories(path: &std::path::Path) -> J {
    let conn = Connection::open(path).unwrap();
    let mut stmt = conn.prepare("SELECT * FROM memories ORDER BY rowid").unwrap();
    let n = stmt.column_count();
    J::Array(
        stmt.query_map([], |r| {
            Ok(J::Array(
                (0..n)
                    .map(|i| match r.get_ref(i).unwrap() {
                        ValueRef::Null => J::Null,
                        ValueRef::Integer(v) => json!(v),
                        ValueRef::Real(v) => json!(v),
                        ValueRef::Text(t) => {
                            let t = String::from_utf8(t.to_vec()).unwrap();
                            J::String(if i == n - 1 && mask_now(&t) == "<now>" { "<now>".into() } else { t })
                        }
                        ValueRef::Blob(_) => panic!("a blob"),
                    })
                    .collect(),
            ))
        })
        .unwrap()
        .map(Result::unwrap)
        .collect(),
    )
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn hooks_fire_where_python_fires_them() {
    let doc = fixture("hooks_wired");
    let mut checked = 0;
    for scenario in doc["scenarios"].as_array().unwrap() {
        let name = scenario["name"].as_str().unwrap();
        let stub = Stub::start(&scenario["script"]).await;
        let env = &scenario["env"];
        let get = |k: &str| env[k].as_str().map(|v| v.replace("{stub}", &stub.url));
        let tmp = tempfile::tempdir().unwrap();
        let (dir, home) = (tmp.path().join("brain-data"), tmp.path().join("home"));
        std::fs::create_dir_all(&home).unwrap();
        std::fs::write(home.join("hooks.json"), scenario["hooks"].to_string()).unwrap();
        let did = nous_did(scenario["nous_name"].as_str().unwrap(), None).unwrap();
        assert_eq!(did, scenario["did"].as_str().unwrap(), "{name}");
        let brain = Arc::new(
            Brain::open(&Settings {
                yaml: scenario["yaml"].as_str().unwrap().to_string(),
                did: did.clone(),
                grid_name: "genesis".into(),
                location: "Agora Central".into(),
                data_dir: Some(dir.clone()),
                llm: llm_settings(&get).unwrap(),
            })
            .unwrap_or_else(|e| panic!("{name}: {e}")),
        );
        let scheduler = Connection::open(dir.join(format!("scheduler_{}.db", did.replace(':', "_")))).unwrap();
        for t in scenario["tasks"].as_array().unwrap() {
            let t = t.as_array().unwrap();
            scheduler
                .execute(
                    "INSERT INTO scheduled_tasks (nous_did, kind, payload, due_tick, priority, status, reason) VALUES (?, ?, ?, ?, ?, ?, ?)",
                    rusqlite::params![did, t[0].as_str(), t[1].as_str(), t[2].as_i64(), t[3].as_i64(), t[4].as_str(), t[5].as_str()],
                )
                .unwrap();
        }
        brain.start_hooks(&home);
        brain.drain_hooks().await;
        let mut seen = 0;
        for step in scenario["steps"].as_array().unwrap() {
            let what = format!("{name} step {}", step["step"]);
            match &step["step"] {
                J::Number(t) => {
                    assert!(brain.tick(t.as_i64().unwrap()).await, "{what}: skipped");
                }
                J::String(s) if s.starts_with("chat:") => {
                    let request = ChatRequest { text: s["chat:".len()..].to_string(), history: Vec::new(), images: Vec::new() };
                    let _ = brain.chat(&request).await;
                }
                _ => {} // "start"
            }
            brain.settle().await;
            brain.drain_hooks().await;
            let all = stub.sent();
            let sent: Vec<J> = all[seen..]
                .iter()
                .map(|r| json!({"method": r["method"], "path": r["path"], "body": mask_now(r["body"].as_str().unwrap())}))
                .collect();
            seen = all.len();
            assert_eq!(J::Array(sent), step["sent"], "{what}: sent");
            let state = mask_now(&dumps_python(&brain.state().unwrap()).replace(&stub.url, "{stub}"));
            assert_eq!(state, step["state"].as_str().unwrap(), "{what}: /local/state");
            let h = brain.state_hashes();
            assert_eq!(J::Array(h.iter().map(|x| J::String(x.clone())).collect()), step["hashes"], "{what}: hashes");
            assert_eq!(memories(&dir.join("nous.db")), step["memories"], "{what}: memories");
            checked += 1;
        }
        brain.close_hooks().await;
    }
    assert_eq!(checked, 32, "steps checked");
}
