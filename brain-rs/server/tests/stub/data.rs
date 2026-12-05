//! A tick fixture's data folder (`brain/scripts/parity_ticks.py`): filled as the recorder fills
//! it, and its rows read back the way it records them.

use std::path::Path;

use noesis_brain_server::store;
use rusqlite::types::Value as Sql;
use rusqlite::Connection;
use serde_json::{json, Value as J};

use super::mask_now;

fn sql(v: &J) -> Sql {
    match v {
        J::Null => Sql::Null,
        J::Number(n) => n.as_i64().map_or_else(|| Sql::Real(n.as_f64().unwrap()), Sql::Integer),
        J::String(s) => Sql::Text(s.clone()),
        other => panic!("not a cell: {other}"),
    }
}

/// The data folder as the recorder filled it, before the first tick.
pub fn fill(dir: &Path, did: &str, scenario: &J) {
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
pub fn rows(path: &Path, given: &[String]) -> J {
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
