//! P-HYPNOS-01. Rebuilding a summary counts each source row once, isolates
//! versions and marks mixed evidence exactly when both outcomes occurred.
use rusqlite::{Connection, Result};

#[derive(Debug, Clone, Eq, PartialEq)]
pub(crate) struct Evidence {
    pub(crate) subject: String,
    pub(crate) version: Option<i64>,
    pub(crate) successes: u64,
    pub(crate) failures: u64,
}

impl Evidence {
    pub(crate) fn mixed(&self) -> bool {
        self.successes > 0 && self.failures > 0
    }
}

const TASK_EVENTS: &str = "memory_type='event' AND
    (content GLOB 'Lesson: failed ''*'' — *' OR content GLOB 'Completed task ''*'' toward ''*')";

fn current(conn: &Connection, did: &str) -> Result<bool> {
    if !conn.table_exists(None, "hypnos_snapshot")? {
        return Ok(false);
    }
    conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM hypnos_snapshot,pragma_data_version
                       WHERE owner=? AND writes=total_changes() AND generation=data_version)",
        [did],
        |row| row.get(0),
    )
}

// Raw memories and versioned reports remain authoritative. The connection-local
// cache disappears on restart and stores neither failure reasons nor chat text.
pub(crate) fn consolidate(conn: &Connection, did: &str) -> Result<()> {
    let tx = conn.unchecked_transaction()?;
    if current(&tx, did)? {
        return tx.commit();
    }
    // Only the owner and row ID enter the partial index. Old task evidence
    // remains reachable without scanning the intervening chat transcript.
    tx.execute_batch(&format!(
        "CREATE INDEX IF NOT EXISTS idx_hypnos_events ON memories(source_did,id)
         WHERE {TASK_EVENTS};"
    ))?;
    tx.execute_batch(
        "CREATE TEMP TABLE IF NOT EXISTS hypnos_summary(
            subject TEXT, version INTEGER, successes INTEGER, failures INTEGER);
         CREATE TEMP TABLE IF NOT EXISTS hypnos_snapshot(owner TEXT, writes INTEGER, generation INTEGER);
         DELETE FROM hypnos_summary;
         DELETE FROM hypnos_snapshot;"
    )?;
    let mut tasks = std::collections::BTreeMap::<String, (u64, u64)>::new();
    {
        let mut recent = tx.prepare(&format!(
            "SELECT content FROM memories WHERE source_did=? AND {TASK_EVENTS}
             ORDER BY id DESC LIMIT 256"
        ))?;
        let mut rows = recent.query([did])?;
        while let Some(row) = rows.next()? {
            let text = row.get::<_, String>(0)?;
            let (subject, success) = if let Some((name, _)) = text
                .strip_prefix("Lesson: failed '")
                .and_then(|s| s.split_once("' — "))
            {
                (name, false)
            } else if let Some((name, _)) = text
                .strip_prefix("Completed task '")
                .and_then(|s| s.split_once("' toward '"))
            {
                (name, true)
            } else {
                continue;
            };
            if !subject.trim().is_empty() {
                let counts = tasks.entry(subject.to_owned()).or_default();
                if success {
                    counts.0 += 1;
                } else {
                    counts.1 += 1;
                }
            }
        }
    }
    {
        let mut insert = tx.prepare("INSERT INTO hypnos_summary VALUES(?,NULL,?,?)")?;
        for (subject, (wins, losses)) in tasks {
            insert.execute(rusqlite::params![subject, wins, losses])?;
        }
    }
    // The version tables are created lazily by the first skill edit or report.
    if tx.table_exists(None, "skill_outcomes")? {
        tx.execute_batch(
            "INSERT INTO hypnos_summary
             WITH reports AS (
                SELECT s.id,s.name,o.version,o.success FROM skill_outcomes o
                JOIN skills s ON s.id=o.skill_id
                WHERE s.source_did='' AND s.peer_verified=1 AND o.success IN (0,1)
                ORDER BY o.rowid DESC LIMIT 256
             )
             SELECT name,version,SUM(success),SUM(1-success) FROM reports r
             WHERE version=(SELECT MAX(v.version) FROM skill_versions v WHERE v.skill_id=r.id)
             GROUP BY id,version;",
        )?;
    }
    // Count this final insert too. A later local write or another connection's
    // commit invalidates the snapshot until the next consolidation.
    tx.execute(
        "INSERT INTO hypnos_snapshot SELECT ?,total_changes()+1,data_version FROM pragma_data_version",
        [did],
    )?;
    tx.commit()
}

pub(crate) fn evidence(conn: &Connection, did: &str) -> Result<Vec<Evidence>> {
    if !current(conn, did)? {
        return Ok(Vec::new());
    }
    let mut stmt = conn.prepare(
        "SELECT subject,version,successes,failures FROM hypnos_summary
         ORDER BY version,subject",
    )?;
    let rows = stmt.query_map([], |row| {
        Ok(Evidence {
            subject: row.get(0)?,
            version: row.get(1)?,
            successes: row.get(2)?,
            failures: row.get(3)?,
        })
    })?;
    rows.collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store;
    use proptest::{
        prelude::*,
        test_runner::{Config, RngAlgorithm, TestRng, TestRunner},
    };
    use rusqlite::params;

    fn sources() -> Connection {
        let c = store::memory_only().unwrap();
        store::skill_add(&c, "check_cracks", "check tiles", "private", "2027-01-01").unwrap();
        c.execute_batch("CREATE TABLE skill_versions(skill_id INTEGER,version INTEGER);
            CREATE TABLE skill_outcomes(skill_id INTEGER,version INTEGER,success INTEGER);
            INSERT INTO skill_versions VALUES(1,1);
            INSERT INTO skills(name,description,instructions,source_did) VALUES('peer','other','private','other');
            INSERT INTO skill_versions VALUES(2,1);
            INSERT INTO skill_outcomes VALUES(2,1,0);").unwrap();
        c
    }

    // Seed 20270101. Removing the current-version check shrank to a failure
    // on version 1 followed by a revision, [(0,false), (2,false)].
    #[test]
    fn old_failure_does_not_follow_revision() {
        let c = sources();
        c.execute("INSERT INTO skill_outcomes VALUES(1,1,0)", [])
            .unwrap();
        consolidate(&c, "me").unwrap();
        assert_eq!(evidence(&c, "me").unwrap()[0].failures, 1);
        c.execute("INSERT INTO skill_versions VALUES(1,2)", [])
            .unwrap();
        consolidate(&c, "me").unwrap();
        assert!(evidence(&c, "me").unwrap().is_empty());
    }

    #[test]
    fn recent_evidence_has_independent_limits() {
        let c = sources();
        for index in 0..257 {
            c.execute("INSERT INTO skill_outcomes VALUES(1,1,?)", [index > 0])
                .unwrap();
            let event = if index == 0 {
                "Completed task 'roof' toward 'shop'"
            } else {
                "Lesson: failed 'roof' — missing tiles"
            };
            store::record_event(&c, event, "me", 1, "2027-01-01").unwrap();
        }
        for _ in 0..300 {
            store::record_event(
                &c,
                "Lesson: failed 'roof' — other",
                "other",
                1,
                "2027-01-01",
            )
            .unwrap();
            store::record_event(&c, "Chat: unrelated", "me", 1, "2027-01-01").unwrap();
        }
        consolidate(&c, "me").unwrap();
        let writes = c.total_changes();
        consolidate(&c, "me").unwrap();
        assert_eq!(c.total_changes(), writes);
        let rows = evidence(&c, "me").unwrap();
        assert_eq!(rows.len(), 2);
        assert_eq!((rows[0].successes, rows[0].failures), (0, 256));
        assert_eq!((rows[1].successes, rows[1].failures), (256, 0));
        let plan:String=c.query_row(&format!("EXPLAIN QUERY PLAN SELECT content FROM memories WHERE source_did=? AND {TASK_EVENTS} ORDER BY id DESC LIMIT 256"),["me"],|r|r.get(3)).unwrap();
        eprintln!("Hypnos task query: {plan}");
        assert!(plan.contains("idx_hypnos_events"));
    }

    #[test]
    fn external_deletion_and_restart_drop_stale_evidence() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("nous.db");
        let c = Connection::open(&path).unwrap();
        c.execute_batch(crate::schema::MEMORY_SCHEMA).unwrap();
        store::record_event(&c, "Lesson: failed 'check' — fault", "me", 7, "2027-01-01").unwrap();
        consolidate(&c, "me").unwrap();
        assert_eq!(evidence(&c, "me").unwrap().len(), 1);
        drop(c);
        let c = Connection::open(&path).unwrap();
        consolidate(&c, "me").unwrap();
        assert_eq!(evidence(&c, "me").unwrap()[0].failures, 1);
        Connection::open(&path)
            .unwrap()
            .execute("DELETE FROM memories", [])
            .unwrap();
        assert!(evidence(&c, "me").unwrap().is_empty());
        consolidate(&c, "me").unwrap();
        assert!(evidence(&c, "me").unwrap().is_empty());
    }

    // P-HYPNOS-01
    #[test]
    fn replay_and_version_isolation() {
        let seed = std::env::var("PBT_SEED")
            .ok()
            .and_then(|s| s.parse::<u64>().ok())
            .unwrap_or(20270101);
        println!("P-HYPNOS-01 seed={seed} cases=1000");
        let mut runner = TestRunner::new_with_rng(
            Config {
                cases: 1000,
                failure_persistence: None,
                ..Config::default()
            },
            TestRng::from_seed(RngAlgorithm::ChaCha, &[seed.to_le_bytes(); 4].concat()),
        );
        runner
            .run(
                &prop::collection::vec((0u8..8, any::<bool>()), 1..13),
                |actions| {
                    let c = sources();
                    let mut head = 1;
                    let mut reports = vec![];
                    let mut tasks = vec![];
                    for (op, win) in actions {
                        match op {
                            0 | 1 => {
                                let version = if op == 0 { head } else { 1 };
                                reports.push((version, win));
                                c.execute(
                                    "INSERT INTO skill_outcomes VALUES(1,?,?)",
                                    params![version, win],
                                )
                                .unwrap();
                            }
                            2 => {
                                head += 1;
                                c.execute("INSERT INTO skill_versions VALUES(1,?)", [head])
                                    .unwrap();
                                prop_assert!(!evidence(&c, "me")
                                    .unwrap()
                                    .iter()
                                    .any(|r| r.version.is_some()));
                            }
                            3..=5 => {
                                let event = if win {
                                    "Completed task '지붕 점검' toward 'private'"
                                } else {
                                    "Lesson: failed '지붕 점검' — private"
                                };
                                let owner = if op == 5 {
                                    "peer"
                                } else {
                                    tasks.push(win);
                                    "me"
                                };
                                store::record_event(&c, event, owner, 1, "2027-01-01").unwrap();
                            }
                            6 => {
                                c.execute("DELETE FROM skill_outcomes", []).unwrap();
                                reports.clear();
                                prop_assert!(!evidence(&c, "me")
                                    .unwrap()
                                    .iter()
                                    .any(|r| r.version.is_some()));
                            }
                            _ => {}
                        }
                        let mut expected = vec![];
                        for (subject, version, observations) in [
                            ("지붕 점검", None, tasks.clone()),
                            (
                                "check_cracks",
                                Some(head),
                                reports
                                    .iter()
                                    .filter(|(v, _)| *v == head)
                                    .map(|(_, win)| *win)
                                    .collect(),
                            ),
                        ] {
                            let successes = observations.iter().filter(|&&win| win).count() as u64;
                            if !observations.is_empty() {
                                expected.push(Evidence {
                                    subject: subject.to_string(),
                                    version,
                                    successes,
                                    failures: observations.len() as u64 - successes,
                                });
                            }
                        }
                        for _ in 0..2 {
                            consolidate(&c, "me").unwrap();
                            let mut got = evidence(&c, "me").unwrap();
                            got.sort_by_key(|row| row.version);
                            prop_assert_eq!(&got, &expected);
                            for row in got {
                                prop_assert_eq!(row.mixed(), row.failures.min(row.successes) > 0);
                            }
                            prop_assert!(evidence(&c, "other").unwrap().is_empty());
                        }
                    }
                    Ok(())
                },
            )
            .unwrap();
    }
}
