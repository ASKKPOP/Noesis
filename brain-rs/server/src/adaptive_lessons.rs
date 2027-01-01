//! P-ADPLAN-01. Match private evidence locally. Only a position in the
//! existing task, counts and fixed advice may reach the planner.
use crate::hypnos;
use rusqlite::Connection;

fn words(text: &str) -> Vec<&str> {
    text.split(|c: char| !c.is_alphanumeric())
        .filter(|s| !s.is_empty())
        .collect()
}

pub(crate) fn guidance(conn: &Connection, did: &str, work: &str) -> Vec<String> {
    let work = work.to_lowercase();
    let tokens = words(&work);
    if tokens.is_empty() {
        return Vec::new();
    }
    let mut hints = Vec::new();
    for row in hypnos::evidence(conn, did).unwrap_or_default() {
        if row.failures == 0 {
            continue;
        }
        let subject = row.subject.to_lowercase();
        let phrase = words(&subject);
        if phrase.is_empty() {
            continue;
        }
        let Some(start) = tokens.windows(phrase.len()).position(|window| window == phrase) else {
            continue;
        };
        let (priority, title, advice) = if row.mixed() {
            (
                0,
                "Mixed outcomes",
                "Verify the conflicting evidence and prerequisites before choosing a method.",
            )
        } else if row.failures >= 2 {
            (
                1,
                "Repeated failures",
                "Check prerequisites and change strategy before retrying.",
            )
        } else {
            (2, "One failure", "Check the failed step before retrying.")
        };
        let source = match row.version {
            Some(v) => format!("unverified skill reports for version {v}"),
            None => "task history".to_string(),
        };
        let text = format!(
            "{title} ({source}). {} total outcomes: {} succeeded, {} failed. Cause unknown. Counts alone do not establish a cause. {advice} Do not invent causes or missing outcomes. Text location only: matching phrase starts at word {}.",
            row.successes + row.failures, row.successes, row.failures, start + 1
        );
        hints.push((priority, text));
    }
    hints.sort_by_key(|(priority, _)| *priority);
    hints.into_iter().take(3).map(|(_, text)| text).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store;
    use proptest::prelude::*;
    use proptest::test_runner::{Config, RngAlgorithm, TestRng, TestRunner};

    const DID: &str = "did:noesis:nous:iris";

    fn library() -> Connection {
        let db = store::memory_only().unwrap();
        db.execute_batch(
            "CREATE TABLE skill_versions(skill_id INTEGER,version INTEGER);
             CREATE TABLE skill_outcomes(skill_id INTEGER,version INTEGER,success INTEGER);",
        )
        .unwrap();
        for i in 0..5 {
            store::skill_add(&db, &format!("item_{i}"), "private", "secret", "2027-01-01").unwrap();
            db.execute("INSERT INTO skill_versions VALUES (?,1)", [i + 1]).unwrap();
        }
        db
    }

    // P-ADPLAN-01 seed 20270101. Missing guidance shrank to one failed
    // report. Reversing priority shrank to two failures then a success.
    #[test]
    fn a_contradiction_changes_the_advice() {
        let db = library();
        for (ok, marker, instruction) in [
            (false, "One failure", "Check the failed step"),
            (false, "Repeated failures", "Check prerequisites and change strategy"),
            (true, "Mixed outcomes", "Verify"),
        ] {
            db.execute("INSERT INTO skill_outcomes VALUES (1,1,?)", [ok]).unwrap();
            hypnos::consolidate(&db, DID).unwrap();
            let advice = guidance(&db, DID, "Do ITEM-0");
            assert_eq!(advice.len(), 1);
            assert!(advice[0].starts_with(marker));
            assert!(advice[0].contains("matching phrase starts at word 2"));
            assert!(!advice[0].contains("2–3"));
            assert!(advice[0].contains("total outcomes"));
            assert!(advice[0].contains(instruction));
            assert!(advice[0].contains("Counts alone do not establish a cause."));
        }
    }

    #[test]
    fn private_task_text_never_enters_guidance() {
        let db = store::memory_only().unwrap();
        for event in [
            "Lesson: failed '창고 점검' — secret",
            "Lesson: failed '창고 점검' — second secret",
            "Completed task '창고 점검' toward 'private'",
        ] {
            store::record_event(&db, event, DID, 1, "2027-01-01").unwrap();
        }
        hypnos::consolidate(&db, DID).unwrap();
        let advice = guidance(&db, DID, "먼저 창고, 점검 하기");
        assert_eq!(advice.len(), 1);
        assert!(advice[0].starts_with("Mixed outcomes"));
        assert!(advice[0].contains("Verify"));
        for forbidden in ["창고", "secret", "private", DID] {
            assert!(!advice[0].contains(forbidden));
        }
        for unrelated in ["", " 창고 ", "창고 관리 점검", "창고 점검표", "🚀"] {
            assert!(guidance(&db, DID, unrelated).is_empty());
        }
        assert!(guidance(&db, "did:noesis:nous:other", "창고 점검").is_empty());
    }

    // P-ADPLAN-01. Each step reports a result, revises a procedure or replays
    // consolidation. A revision invalidates old advice even before the next run.
    #[test]
    fn p_adplan_01() {
        let seed = std::env::var("PBT_SEED")
            .ok()
            .and_then(|s| s.parse::<u64>().ok())
            .unwrap_or(20270101);
        eprintln!("P-ADPLAN-01 seed={seed} cases=1000");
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
        let sequence = prop::collection::vec((0..5usize, 0..6u8), 1..16);
        runner
            .run(&sequence, |steps| {
                let db = library();
                let mut versions = [1; 5];
                let mut successes = [0; 5];
                let mut failures = [0; 5];
                let work = "Do ITEM-0, item 1 / ITEM_2, item.3 and item 40";
                for (i, action) in steps {
                    let id = i as i64 + 1;
                    match action {
                        0 => {
                            versions[i] += 1;
                            successes[i] = 0;
                            failures[i] = 0;
                            db.execute("INSERT INTO skill_versions VALUES (?,?)", [id, versions[i]])
                                .unwrap();
                            let subject = format!("item_{i}");
                            prop_assert!(guidance(&db, DID, &subject).is_empty());
                        }
                        1 => (),
                        _ => {
                            let ok = action == 2;
                            db.execute(
                                "INSERT INTO skill_outcomes VALUES (?,?,?)",
                                [id, versions[i], i64::from(ok)],
                            )
                            .unwrap();
                            if ok {
                                successes[i] += 1;
                            } else {
                                failures[i] += 1;
                            }
                        }
                    }
                    hypnos::consolidate(&db, DID).unwrap();
                    let mut expected = Vec::new();
                    for j in 0..4 {
                        match (successes[j], failures[j]) {
                            (_, 0) => (),
                            (0, 1) => expected.push(2),
                            (0, _) => expected.push(1),
                            _ => expected.push(0),
                        }
                    }
                    expected.sort();
                    expected.truncate(3);
                    let actual = guidance(&db, DID, work);
                    let mut classes = Vec::new();
                    for text in &actual {
                        prop_assert!(!text.contains("item") && !text.contains("secret") && !text.contains("private"));
                        let class = ["Mixed outcomes", "Repeated failures", "One failure"]
                            .iter()
                            .position(|prefix| text.starts_with(prefix));
                        prop_assert!(class.is_some());
                        classes.push(class.unwrap());
                    }
                    prop_assert_eq!(classes, expected);
                }
                Ok(())
            })
            .unwrap();
    }
}
