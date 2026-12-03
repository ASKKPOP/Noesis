//! A local Nous's quiet tick against what the Python Brain recorded
//! (`brain/parity/fixtures/ticks_quiet.json`): after every tick, the same `/local/state`
//! answer, the same four state hashes, the same drive and need values, the same pending
//! reminders and the same rows in every table.

mod stub;

use std::path::Path;

use noesis_brain::identity::nous_did;
use noesis_brain::json::dumps_python;
use noesis_brain_server::brain::{Brain, Settings};
use noesis_brain_server::store;
use rusqlite::types::Value as Sql;
use rusqlite::Connection;
use serde_json::{json, Value as J};
use stub::mask_now;

fn fixture(name: &str) -> J {
    let path = format!("{}/../../brain/parity/fixtures/{name}.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{path}: {e}"))).unwrap()
}

fn sql(v: &J) -> Sql {
    match v {
        J::Null => Sql::Null,
        J::Number(n) => n.as_i64().map_or_else(|| Sql::Real(n.as_f64().unwrap()), Sql::Integer),
        J::String(s) => Sql::Text(s.clone()),
        other => panic!("not a cell: {other}"),
    }
}

/// The data folder as the recorder filled it, before the first tick.
fn fill(dir: &Path, did: &str, scenario: &J) {
    let nous = Connection::open(dir.join("nous.db")).unwrap();
    for m in scenario["memories"].as_array().unwrap() {
        let cells: Vec<Sql> = m.as_array().unwrap().iter().map(sql).collect();
        nous.execute(
            "INSERT INTO memories (memory_type, content, importance, source_did, location, tick, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
            rusqlite::params_from_iter(cells),
        )
        .unwrap();
    }
    if !scenario["lore"].as_array().unwrap().is_empty() {
        store::ensure_lore(&nous).unwrap();
        for l in scenario["lore"].as_array().unwrap() {
            let cells: Vec<Sql> = l.as_array().unwrap().iter().map(sql).collect();
            nous.execute(
                "INSERT OR REPLACE INTO lore_entries (content_hash, contributor_did, category_tag, title, content, received_tick) VALUES (?, ?, ?, ?, ?, ?)",
                rusqlite::params_from_iter(cells),
            )
            .unwrap();
        }
    }
    let scheduler = Connection::open(dir.join(format!("scheduler_{}.db", did.replace(':', "_")))).unwrap();
    for t in scenario["tasks"].as_array().unwrap() {
        let mut cells = vec![Sql::Text(did.to_string())];
        cells.extend(t.as_array().unwrap().iter().map(sql));
        scheduler
            .execute(
                "INSERT INTO scheduled_tasks (nous_did, kind, payload, due_tick, priority, status, reason) VALUES (?, ?, ?, ?, ?, ?, ?)",
                rusqlite::params_from_iter(cells),
            )
            .unwrap();
    }
}

/// Every ordinary table's rows, a wall-clock time written during the run as `<now>`.
fn rows(path: &Path, given: &[String]) -> J {
    let conn = Connection::open(path).unwrap();
    let mut out = serde_json::Map::new();
    let tables: Vec<String> = conn
        .prepare("SELECT name FROM sqlite_master WHERE type='table' AND sql NOT LIKE 'CREATE VIRTUAL%' AND name NOT LIKE '%_fts%' AND name != 'sqlite_sequence' ORDER BY name")
        .unwrap()
        .query_map([], |r| r.get(0))
        .unwrap()
        .map(Result::unwrap)
        .collect();
    for t in tables {
        if t.starts_with("lore_entries_") {
            continue;
        }
        let mut stmt = conn.prepare(&format!("SELECT * FROM {t} ORDER BY rowid")).unwrap();
        let columns: Vec<String> = stmt.column_names().into_iter().map(str::to_string).collect();
        let n = columns.len();
        let data: Vec<J> = stmt
            .query_map([], |r| {
                Ok(J::Array(
                    (0..n)
                        .map(|i| match r.get_ref(i).unwrap() {
                            rusqlite::types::ValueRef::Null => J::Null,
                            rusqlite::types::ValueRef::Integer(v) => json!(v),
                            rusqlite::types::ValueRef::Real(v) => json!(v),
                            rusqlite::types::ValueRef::Text(b) => {
                                let s = String::from_utf8(b.to_vec()).unwrap();
                                if given.contains(&s) { J::String(s) } else { J::String(mask_now(&s)) }
                            }
                            rusqlite::types::ValueRef::Blob(_) => panic!("blob"),
                        })
                        .collect(),
                ))
            })
            .unwrap()
            .map(Result::unwrap)
            .collect();
        out.insert(t, json!({"columns": columns, "rows": data}));
    }
    J::Object(out)
}

#[test]
fn every_quiet_tick_leaves_what_python_left() {
    let doc = fixture("ticks_quiet");
    let mut checked = 0;
    let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
    for scenario in doc["scenarios"].as_array().unwrap() {
        let name = scenario["name"].as_str().unwrap();
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().join("brain-data");
        let did = nous_did(scenario["nous_name"].as_str().unwrap(), None).unwrap();
        assert_eq!(did, scenario["did"].as_str().unwrap(), "{name}");
        let with_data = scenario["data_dir"].as_bool().unwrap();
        let brain = Brain::open(&Settings {
            yaml: scenario["yaml"].as_str().unwrap().to_string(),
            did: did.clone(),
            grid_name: "genesis".into(),
            location: "Agora Central".into(),
            data_dir: with_data.then(|| dir.clone()),
            // the model is unreachable: nothing here may ask it
            llm: noesis_brain_server::brain::LlmSettings {
                provider: noesis_brain_server::brain::Provider::Ollama { host: stub::closed_port_url() },
                model: "qwen3:4b".into(),
            },
        })
        .unwrap_or_else(|e| panic!("{name}: {e}"));
        let brain = std::sync::Arc::new(brain);
        if with_data {
            fill(&dir, &did, scenario);
        }
        let given: Vec<String> = scenario["memories"].as_array().unwrap().iter().map(|m| m[6].as_str().unwrap().to_string()).collect();
        let safe = did.replace(':', "_");
        for step in scenario["steps"].as_array().unwrap() {
            let tick = step["tick"].as_i64().unwrap();
            assert!(rt.block_on(brain.tick(tick)), "{name}: tick {tick} skipped");
            rt.block_on(brain.settle());
            let what = format!("{name} tick {tick}");
            let state = brain.state().unwrap_or_else(|e| panic!("{what}: {e:?}"));
            assert_eq!(mask_now(&dumps_python(&state)), step["state"].as_str().unwrap(), "{what}: /local/state");
            let h = brain.state_hashes();
            let want = &step["hashes"];
            assert_eq!(
                [&h[0], &h[1], &h[2], &h[3]].map(|x| J::String(x.clone())),
                [&want["psyche_hash"], &want["thymos_hash"], &want["telos_hash"], &want["memory_stream_hash"]].map(|x| x.clone()),
                "{what}: state hashes"
            );
            let mind = brain.lock_mind();
            for (i, (key, value)) in step["drives"].as_object().unwrap().iter().enumerate() {
                assert_eq!(mind.body.drives.values[i], value[0].as_f64().unwrap(), "{what}: drive {key}");
                assert_eq!(mind.body.drives.levels[i].as_str(), value[1].as_str().unwrap(), "{what}: drive {key} level");
            }
            for (i, (key, value)) in step["needs"].as_object().unwrap().iter().enumerate() {
                assert_eq!(mind.body.needs.values[i], value[0].as_f64().unwrap(), "{what}: need {key}");
                assert_eq!(mind.body.needs.levels[i].as_str(), value[1].as_str().unwrap(), "{what}: need {key} level");
            }
            let pending: Vec<J> = mind.reminders.pending().iter().map(|r| json!([r.note, r.due_tick])).collect();
            assert_eq!(J::Array(pending), step["reminders"], "{what}: reminders");
            drop(mind);
            if with_data {
                assert_eq!(rows(&dir.join("nous.db"), &given), step["nous_db"], "{what}: nous.db");
                assert_eq!(rows(&dir.join(format!("scheduler_{safe}.db")), &given), step["scheduler_db"], "{what}: scheduler");
                assert_eq!(rows(&dir.join(format!("synopsis_{safe}.db")), &given), step["synopsis_db"], "{what}: synopsis");
            }
            checked += 1;
        }
    }
    assert!(checked >= 90, "only {checked} ticks replayed");
}

/// Regression (P-QUIETTICK-03, differential test seed PBT_SEED=5): the lore search keeps a word
/// only when Python's `str.isalnum()` does. "सितारे" holds vowel signs (Mc), which Python does not
/// count as letters, so the word is dropped and "stars" alone finds the entry. The first Rust
/// version used `char::is_alphanumeric`, kept the word, and found nothing.
#[test]
fn the_lore_search_reads_words_as_python_does() {
    for (word, python) in [("सितारे", false), ("দেখা", false), ("Ⓐ", false), ("ⅻ", true), ("²", true), ("٣", true), ("x_y", false), ("星", true)] {
        assert_eq!(store::py_isalnum(word), python, "{word}");
    }
    let conn = Connection::open_in_memory().unwrap();
    store::ensure_lore(&conn).unwrap();
    conn.execute(
        "INSERT INTO lore_entries (content_hash, contributor_did, category_tag, title, content, received_tick) VALUES ('h', 'd', 'c', 't', 'stars are far', 1)",
        [],
    )
    .unwrap();
    assert_eq!(store::lore_retrieve(&conn, "short-term:\n  - stars सितारे", 3), vec!["h".to_string()]);
    assert!(store::lore_retrieve(&conn, "   ", 3).is_empty());
    // a query FTS5 cannot read finds nothing, as in Python
    assert!(store::lore_retrieve(&conn, "x_y AND", 3).is_empty());
}

/// The own clock against `own_clock.py` (`brain/parity/fixtures/own_clock.json`): the switch,
/// the period, when a tick is due, damaged files, the file's text, the wait, and whole runs.
#[test]
fn the_own_clock_keeps_time_as_python_does() {
    use noesis_brain::clock::{look_wait, next_due, own_clock_enabled, parse_period, save_text, ClockState};
    use noesis_brain_server::clock::{look, read, write};
    let doc = fixture("own_clock");
    for c in doc["enabled"].as_array().unwrap() {
        assert_eq!(own_clock_enabled(c["raw"].as_str()), c["on"].as_bool().unwrap(), "{c}");
    }
    for c in doc["periods"].as_array().unwrap() {
        assert_eq!(parse_period(c["raw"].as_str()), c["period"].as_f64().unwrap(), "{c}");
    }
    let state_of = |v: &J| v.as_array().map(|s| ClockState { tick: s[0].as_i64().unwrap(), at: s[1].as_f64().unwrap() });
    for c in doc["next_due"].as_array().unwrap() {
        let s = state_of(&c["state"]);
        assert_eq!(next_due(s.as_ref(), c["now"].as_f64().unwrap(), c["period"].as_f64().unwrap()), c["due"].as_i64(), "{c}");
    }
    for c in doc["files"].as_array().unwrap() {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join("clock.json");
        if let Some(text) = c["file"].as_str() {
            std::fs::write(&path, text).unwrap();
        }
        assert_eq!(read(Some(&path), c["now"].as_f64().unwrap()), state_of(&c["state"]), "{c}");
    }
    for c in doc["saves"].as_array().unwrap() {
        let s = ClockState { tick: c["tick"].as_i64().unwrap(), at: c["at"].as_f64().unwrap() };
        assert_eq!(save_text(&s), c["text"].as_str().unwrap());
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join("clock.json");
        write(Some(&path), &s).unwrap();
        assert_eq!(std::fs::read_to_string(&path).unwrap(), c["text"].as_str().unwrap());
    }
    for c in doc["waits"].as_array().unwrap() {
        assert_eq!(look_wait(c["period"].as_f64().unwrap()), c["wait"].as_f64().unwrap(), "{c}");
    }
    for run in doc["runs"].as_array().unwrap() {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join("clock.json");
        if let Some(text) = run["file"].as_str() {
            std::fs::write(&path, text).unwrap();
        }
        let period = run["period"].as_f64().unwrap();
        let walls: Vec<f64> = run["walls"].as_array().unwrap().iter().map(|w| w.as_f64().unwrap()).collect();
        let mut state = read(Some(&path), walls[0]);
        let mut delivered: Vec<i64> = Vec::new();
        for (wall, want) in walls.iter().zip(run["looks"].as_array().unwrap()) {
            if let Some(tick) = look(&mut state, Some(&path), *wall, period).unwrap() {
                delivered.push(tick);
            }
            assert_eq!(json!(delivered), want["delivered"], "{run}");
            let file = std::fs::read_to_string(&path).ok();
            assert_eq!(file.as_deref(), want["file"].as_str(), "{run}");
            assert_eq!(look_wait(period), want["wait"].as_f64().unwrap());
        }
    }
}
