//! P-GOALCONT-01. The per-Nous ledger is the only durable plan history.
use crate::store;
use rusqlite::{Connection, TransactionBehavior};
use std::collections::HashSet;

fn key(task: &str) -> String {
    let text = task
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .to_lowercase();
    // P-REPEAT-22. Keep the ordered object and every qualifier. In particular,
    // a shared bag of words need not imply the same direction or polarity.
    let Some((verb, object)) = text.split_once(' ') else {
        return text;
    };
    let action = match verb {
        "verify" | "confirm" | "validate" => "verify",
        "identify" | "find" | "locate" => "find",
        "create" | "build" | "make" => "create",
        "calculate" | "compute" => "calculate",
        _ => return text,
    };
    let subject = object
        .strip_prefix("a ")
        .or_else(|| object.strip_prefix("an "))
        .or_else(|| object.strip_prefix("the "))
        .unwrap_or(object);
    if action == "find" && general_work_search(subject) {
        return "find computing work matching skills and community demand".into();
    }
    format!("{action} {object}")
}

// Generic work searches often vary the wording of skill fit and demand.
// Only fold these when the entire constraint is understood. Illustrative
// examples are optional, but retain numbers, negations and extra clauses.
fn general_work_search(object: &str) -> bool {
    let object = object.strip_prefix("specific ").unwrap_or(object);
    let Some((work, criteria)) = object.split_once(" that aligns with ") else {
        return false;
    };
    if !matches!(
        work,
        "computing task" | "compute-labor task" | "computing role" | "compute-labor role"
    ) {
        return false;
    }
    let criteria = match criteria.split_once(" (e.g., ") {
        Some((base, examples))
            if examples.strip_suffix(')').is_some_and(|list| {
                list.chars()
                    .all(|c| c.is_ascii_alphabetic() || matches!(c, ' ' | ','))
                    && !list.split([',', ' ']).any(|w| {
                        matches!(
                            w,
                            "no" | "not" | "except" | "excluding" | "without" | "only"
                        )
                    })
            }) =>
        {
            base
        }
        _ => criteria,
    };
    let Some((skills, demand)) = criteria.split_once(" and ") else {
        return false;
    };
    matches!(skills, "my skills" | "current skills" | "my current skills")
        && matches!(
            demand,
            "the needs of the nous community"
                | "the needs of others in the nous community"
                | "has demand in the nous ecosystem"
        )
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
    fn repeated_actions_in_one_batch() {
        // Seed 20270101 shrank to [(0,0,[0]),(0,2,[0]),(0,0,[3,3])].
        let mut db = store::open_ledger(None, "iris").unwrap();
        append(
            &mut db,
            "g",
            vec!["Verify the east gate is open for 1 hour".into()],
            0,
        )
        .unwrap();
        let task = store::next_task(&db, "g").unwrap().unwrap();
        store::mark_done(&db, task.task_id, 1).unwrap();
        let steps = vec![
            "Validate the west gate is open for 2 hours".into(),
            "Verify the west gate is open for 2 hours".into(),
        ];
        assert_eq!(append(&mut db, "g", steps, 2).unwrap(), 1);
    }

    #[test]
    fn equivalent_work_discovery_does_not_restart_planning() {
        // Two consecutive plans from each of two local runs.
        for (prior, next) in [
            (
                "Identify a specific compute-labor role that aligns with my skills and the needs of the Nous community",
                "Identify a specific compute-labor task that aligns with my skills and the needs of the Nous community (e.g., data analysis, API development, automation scripts)",
            ),
            (
                "Identify a specific computing task that aligns with my skills and the needs of others in the Nous community",
                "Identify a specific compute-labor task that aligns with current skills and has demand in the Nous ecosystem",
            ),
        ] {
            assert_eq!(key(prior), key(next));
            for detail in [" for Iris", " excluding scripts", " in zone 5", " (only APIs)"] {
                assert_ne!(key(prior), key(&format!("{prior}{detail}")));
            }
        }
    }

    #[test]
    fn p_goalcont_01() {
        goal_sequences(false);
    }

    // P-REPEAT-22. Equivalent actions share one slot per goal, retaining
    // differences in target, count and negation across queue transitions.
    #[test]
    fn p_repeat_22() {
        goal_sequences(true);
    }

    fn gate(id: u8) -> String {
        let target = if id.is_multiple_of(2) { "east" } else { "west" };
        let condition = if id % 6 >= 4 { "not " } else { "" };
        let duration = if matches!(id % 6, 2 | 3) {
            "2 hours"
        } else {
            "1 hour"
        };
        format!("the {target} gate is {condition}open for {duration}")
    }

    fn goal_sequences(paraphrase: bool) {
        let seed = std::env::var("PBT_SEED")
            .ok()
            .and_then(|s| s.parse::<u64>().ok())
            .unwrap_or(20270101);
        let property = if paraphrase {
            "P-REPEAT-22"
        } else {
            "P-GOALCONT-01"
        };
        eprintln!("{property} seed={seed} cases=1000");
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
            (
                0..2usize,
                0..4u8,
                prop::collection::vec(0..if paraphrase { 12u8 } else { 6 }, 1..5),
            ),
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
                                if paraphrase {
                                    let verbs = if *n < 6 {
                                        ["Verify", "Confirm", "Validate"]
                                    } else {
                                        ["Find", "Identify", "Locate"]
                                    };
                                    let verb = verbs[(tick as usize + j) % verbs.len()];
                                    format!("{verb} {}", gate(*n))
                                } else if j % 2 == 0 {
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
                        if paraphrase {
                            prop_assert!(task.description.ends_with(&gate(n)));
                        } else {
                            prop_assert!(task.description.ends_with(&n.to_string()));
                        }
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
