//! P-GOALCONT-01. The per-Nous ledger is the only durable plan history.
use crate::store;
use rusqlite::{Connection, TransactionBehavior};
use std::collections::HashSet;

fn key(task: &str) -> String {
    task.split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .to_lowercase()
}

pub(crate) struct History {
    done: usize,
    failed: usize,
    seen: HashSet<String>,
}

impl History {
    pub(crate) fn read(db: &Connection, goal: &str) -> store::Result<Option<Self>> {
        if store::pending_count(db, goal)? > 0 {
            return Ok(None);
        }
        let mut stmt = db.prepare(
            "SELECT status,description FROM goal_tasks
             WHERE goal_key=? AND status IN ('done','failed')
             ORDER BY updated_tick DESC,task_id DESC LIMIT 32",
        )?;
        let mut rows = stmt.query([goal])?;
        let mut history = Self {
            done: 0,
            failed: 0,
            seen: HashSet::new(),
        };
        while let Some(row) = rows.next()? {
            if row.get::<_, String>(0)? == "done" {
                history.done += 1;
            } else {
                history.failed += 1;
            }
            history.seen.insert(key(&row.get::<_, String>(1)?));
        }
        Ok(Some(history))
    }

    pub(crate) fn guidance(&self) -> Option<String> {
        (!self.seen.is_empty()).then(|| format!(
            "Recent tasks for this goal: {} done, {} failed. Plan the next milestone. Build on completed steps and change the approach for failed steps.",
            self.done, self.failed
        ))
    }
}

// A task may have arrived during inference, even through another connection.
pub(crate) fn append(
    db: &mut Connection,
    goal: &str,
    mut tasks: Vec<String>,
    tick: i64,
) -> store::Result<usize> {
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let Some(mut history) = History::read(&tx, goal)? else {
        return Ok(0);
    };
    tasks.retain(|task| history.seen.insert(key(task)));
    let n = store::add_tasks(&tx, goal, &tasks, tick)?;
    tx.commit()?;
    Ok(n)
}

#[cfg(test)]
mod tests {
    use super::*;
    use proptest::prelude::*;
    use proptest::test_runner::{Config, RngAlgorithm, TestRng, TestRunner};

    #[test]
    fn window_counts_terminal_events_even_when_names_repeat() {
        let mut db = store::open_ledger(None, "iris").unwrap();
        for i in 0..33 {
            db.execute("INSERT INTO goal_tasks(goal_key,description,status,updated_tick) VALUES ('g',?, 'done',?)",
                rusqlite::params![if i == 0 { "old" } else { "recent" },i]).unwrap();
        }
        let prior = History::read(&db, "g").unwrap().unwrap();
        assert!(prior.guidance().unwrap().contains("32 done, 0 failed"));
        assert_eq!(
            append(&mut db, "g", vec!["RECENT".into(), "old".into()], 34).unwrap(),
            1
        );
        assert_eq!(
            store::next_task(&db, "g").unwrap().unwrap().description,
            "old"
        );
    }

    #[test]
    fn arriving_work_blocks_stale_plan() {
        let dir = tempfile::tempdir().unwrap();
        let mut planner = store::open_ledger(Some(dir.path()), "iris").unwrap();
        let writer = store::open_ledger(Some(dir.path()), "iris").unwrap();
        assert!(History::read(&planner, "g").unwrap().is_some());
        store::add_tasks(&writer, "g", &["urgent".into()], 1).unwrap();
        assert_eq!(
            append(&mut planner, "g", vec!["stale".into()], 2).unwrap(),
            0
        );
        assert_eq!(store::pending_count(&writer, "g").unwrap(), 1);
    }

    #[test]
    fn p_goalcont_01() {
        let seed = std::env::var("PBT_SEED")
            .ok()
            .and_then(|s| s.parse::<u64>().ok())
            .unwrap_or(20270101);
        eprintln!("P-GOALCONT-01 seed={seed} cases=1000");
        let mut bytes = [0; 32];
        bytes[..8].copy_from_slice(&seed.to_le_bytes());
        let mut runner = TestRunner::new_with_rng(
            Config {
                cases: 1000,
                failure_persistence: None,
                ..Config::default()
            },
            TestRng::from_seed(RngAlgorithm::ChaCha, &bytes),
        );
        let steps = prop::collection::vec(
            (0..2usize, 0..4u8, prop::collection::vec(0..6u8, 1..5)),
            1..24,
        );
        runner
            .run(&steps, |events| {
                let mut db = store::open_ledger(None, "iris").unwrap();
                let mut pending = [Vec::new(), Vec::new()];
                let mut history = [Vec::new(), Vec::new()];
                for (tick, (i, op, items)) in events.into_iter().enumerate() {
                    let goal = ["g", "h"][i];
                    let tick = tick as i64;
                    let queue = &mut pending[i];
                    let past = &mut history[i];
                    if op < 2 {
                        let candidates = items
                            .iter()
                            .enumerate()
                            .map(|(j, n)| {
                                if j % 2 == 0 {
                                    format!("Inspect {n}")
                                } else {
                                    format!("  INSPECT\t  {n}  ")
                                }
                            })
                            .collect();
                        let before = queue.len();
                        if before == 0 {
                            for n in items {
                                if !past.contains(&n) && !queue.contains(&n) {
                                    queue.push(n);
                                }
                            }
                        }
                        prop_assert_eq!(
                            append(&mut db, goal, candidates, tick).unwrap(),
                            queue.len() - before
                        );
                    } else if !queue.is_empty() {
                        let task = store::next_task(&db, goal).unwrap().unwrap();
                        let n = queue.remove(0);
                        prop_assert!(task.description.ends_with(&n.to_string()));
                        if op == 2 {
                            store::mark_done(&db, task.task_id, tick).unwrap();
                        } else {
                            for _ in 0..3 {
                                store::mark_attempt(&db, task.task_id, tick).unwrap();
                            }
                        }
                        past.push(n);
                    }
                    prop_assert_eq!(store::pending_count(&db, goal).unwrap(), queue.len() as i64);
                    prop_assert_eq!(
                        History::read(&db, goal).unwrap().is_some(),
                        queue.is_empty()
                    );
                }
                Ok(())
            })
            .unwrap();
    }
}
