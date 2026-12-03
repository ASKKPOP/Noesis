//! A local Nous's mind on its own clock, replayed against the Python Brain's recording
//! (`brain/parity/fixtures/ticks_mind.json`, `brain/scripts/parity_mind.py`): after every tick
//! (its background steps finished), the requests the model server was sent byte for byte,
//! `/local/state`, the four state hashes, and the rows of the memories table and the goal ledger.

mod stub;

use std::collections::HashSet;
use std::path::Path;
use std::sync::Arc;

use noesis_brain::identity::nous_did;
use noesis_brain::json::dumps_python;
use noesis_brain_server::brain::{Brain, Settings};
use noesis_brain_server::env::llm_settings;
use rusqlite::types::ValueRef;
use rusqlite::Connection;
use serde_json::{json, Value as J};
use stub::{mask_now, Stub};

fn fixture(name: &str) -> J {
    let path = format!("{}/../../brain/parity/fixtures/{name}.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{path}: {e}"))).unwrap()
}

/// `parity_mind._mask`: the stub's address, wall-clock times, and minutes in the reflection
/// prompt (`[2026-12-02 14:05]`) that are not a given memory's.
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

/// A given memory's time to the minute, as `strftime("%Y-%m-%d %H:%M")` writes it.
fn minute(created_at: &str) -> String {
    format!("{} {}", &created_at[..10], &created_at[11..16])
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

fn insert_memories(dir: &Path, memories: &[J]) {
    let nous = Connection::open(dir.join("nous.db")).unwrap();
    for m in memories {
        let m = m.as_array().unwrap();
        nous.execute(
            "INSERT INTO memories (memory_type, content, importance, source_did, location, tick, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
            rusqlite::params![m[0].as_str(), m[1].as_str(), m[2].as_f64(), m[3].as_str(), m[4].as_str(), m[5].as_i64(), m[6].as_str()],
        )
        .unwrap();
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn the_mind_steps_as_python_stepped() {
    let doc = fixture("ticks_mind");
    let mut checked = 0;
    for scenario in doc["scenarios"].as_array().unwrap() {
        let name = scenario["name"].as_str().unwrap();
        let stub = Stub::start(&scenario["script"]).await;
        let env = &scenario["env"];
        let get = |k: &str| env[k].as_str().map(|v| v.replace("{stub}", &stub.url));
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().join("brain-data");
        let with_data = scenario["data_dir"].as_bool().unwrap();
        let did = nous_did(scenario["nous_name"].as_str().unwrap(), None).unwrap();
        assert_eq!(did, scenario["did"].as_str().unwrap(), "{name}");
        let brain = Arc::new(
            Brain::open(&Settings {
                yaml: scenario["yaml"].as_str().unwrap().to_string(),
                did: did.clone(),
                grid_name: "genesis".into(),
                location: "Agora Central".into(),
                data_dir: with_data.then(|| dir.clone()),
                llm: llm_settings(&get).unwrap(),
            })
            .unwrap_or_else(|e| panic!("{name}: {e}")),
        );
        let memories = scenario["memories"].as_array().unwrap();
        if with_data {
            insert_memories(&dir, memories);
        }
        let givens: HashSet<String> = memories.iter().map(|m| m[6].as_str().unwrap().to_string()).collect();
        let given_minutes: HashSet<String> = givens.iter().map(|g| minute(g)).collect();
        let safe = did.replace(':', "_");
        let mut seen = 0;
        for step in scenario["steps"].as_array().unwrap() {
            let tick = step["tick"].as_i64().unwrap();
            let what = format!("{name} tick {tick}");
            assert!(brain.tick(tick).await, "{what}: skipped");
            brain.settle().await;
            let all = stub.sent();
            let sent: Vec<J> = all[seen..]
                .iter()
                .map(|r| {
                    json!({"method": r["method"], "path": r["path"],
                           "body": mask(r["body"].as_str().unwrap(), &stub.url, &given_minutes)})
                })
                .collect();
            seen = all.len();
            assert_eq!(J::Array(sent), step["sent"], "{what}: sent");
            let state = dumps_python(&brain.state().unwrap_or_else(|e| panic!("{what}: {e:?}")));
            assert_eq!(mask(&state, &stub.url, &given_minutes), step["state"].as_str().unwrap(), "{what}: /local/state");
            let h = brain.state_hashes();
            assert_eq!(J::Array(h.iter().map(|x| J::String(x.clone())).collect()), step["hashes"], "{what}: hashes");
            if with_data {
                let mut got = rows(&dir.join("nous.db"), "memories");
                for r in &mut got {
                    let at = r.as_array_mut().unwrap().last_mut().unwrap(); // created_at
                    let text = at.as_str().unwrap().to_string();
                    if !givens.contains(&text) && mask_now(&text) == "<now>" {
                        *at = J::String("<now>".into());
                    }
                }
                assert_eq!(J::Array(got), step["memories"], "{what}: memories");
                let ledger = rows(&dir.join(format!("ledger_{safe}.db")), "goal_tasks");
                assert_eq!(J::Array(ledger), step["ledger"], "{what}: ledger");
            }
            checked += 1;
        }
    }
    assert_eq!(checked, 244, "ticks checked");
}
