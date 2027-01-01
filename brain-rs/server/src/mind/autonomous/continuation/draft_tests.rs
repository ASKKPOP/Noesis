use super::*;
use crate::brain::{LlmSettings, Provider, Settings};
use std::path::Path;

fn settings(path: &Path) -> Settings {
    Settings {
        yaml: "identity: {name: Writer}\ntelos:\n  long_term: [Explore ethics]\n".into(),
        did: "did:noesis:nous:writer".into(),
        grid_name: "genesis".into(),
        location: "Here".into(),
        data_dir: Some(path.to_owned()),
        llm: LlmSettings {
            provider: Provider::Ollama {
                host: "http://127.0.0.1:9".into(),
            },
            model: "qwen3:4b".into(),
        },
    }
}

#[test]
fn observed_claim_and_legacy_drafts_do_not_become_experience() {
    let dir = tempfile::tempdir().unwrap();
    let settings = settings(dir.path());
    let brain = Brain::open_automatic(&settings).unwrap();
    let goal = brain
        .lock_telos()
        .goals
        .iter()
        .find(|g| g.description == "Explore ethics")
        .unwrap()
        .clone();
    let prefix = format!(
        "Goal notebook draft · {}\n[goal:{}]\n",
        goal.purpose, goal.id
    );
    let revision = brain.autonomy.started().unwrap();
    brain.save_bound_note(
        1,
        revision,
        &goal,
        &prefix,
        &[],
        r#"{"entry":"When I first tried to count the apple trees, the rows were uneven."}"#,
    );
    assert!(brain.recent(10).unwrap().is_empty());
    brain.save_bound_note(
        2,
        revision,
        &goal,
        &prefix,
        &[],
        r#"{"entry":"Suppose orchard baskets have labels."}"#,
    );
    let rows = brain.recent(10).unwrap();
    assert_eq!(rows.len(), 1);
    assert!(
        matches!(&rows[0].content, Value::Str(s) if s.ends_with("[Unverified hypothetical draft]\nSuppose orchard baskets have labels."))
    );
    brain.remember("Goal notebook draft · Old orchard\nI counted trees.", 3);
    brain.remember("Confirmed ticket", 4);
    assert!(brain.prepare_reflection().is_none());
    brain.remember("Confirmed quantity", 5);
    brain.remember("Confirmed delivery", 6);
    drop(brain);
    let brain = Brain::open_automatic(&settings).unwrap();
    let reflection = brain.prepare_reflection().unwrap();
    assert!(reflection.contains("Confirmed ticket"));
    assert!(!reflection.contains("orchard"));
    let ranked = brain.ranked("orchard", 8, 20, None).unwrap();
    assert!(ranked.iter().all(|s| !s.contains("orchard")));
    assert!(ranked.iter().any(|s| s == "Confirmed ticket"));
    assert_eq!(brain.recent(10).unwrap().len(), 5);
    drop(brain);
    let replay = Brain::open(&settings).unwrap();
    assert!(replay.prepare_reflection().unwrap().contains("Old orchard"));
}

// P-DRAFTSAFE-01. Drive notebook writes through the durable path with generated
// first-person markers and freshness changes, then compare the visible records.
#[test]
fn p_draftsafe_01() {
    use proptest::prelude::*;
    use proptest::test_runner::{Config, RngAlgorithm, TestRng, TestRunner};
    let seed: u64 = std::env::var("PBT_SEED")
        .unwrap_or_else(|_| "20270101".into())
        .parse()
        .unwrap();
    eprintln!("P-DRAFTSAFE-01 seed={seed} cases=1000");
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
    let dir = tempfile::tempdir().unwrap();
    let brain = Brain::open_automatic(&settings(dir.path())).unwrap();
    let goal = brain
        .lock_telos()
        .goals
        .iter()
        .find(|g| g.description == "Explore ethics")
        .unwrap()
        .clone();
    let prefix = format!(
        "Goal notebook draft · {}\n[goal:{}]\n",
        goal.purpose, goal.id
    );
    let revision = brain.autonomy.started().unwrap();
    let marker = prop_oneof![
        Just(("imagine", false)),
        Just(("museum", false)),
        Just(("orchard", false)),
        prop::sample::select(vec![
            "I",
            "me",
            "mY",
            "MINE",
            "myself",
            "WE",
            "us",
            "Our",
            "ours",
            "ourselves",
            "I’ve",
            "we're"
        ])
        .prop_map(|w| (w, true)),
    ];
    let steps = prop::collection::vec((marker, 0u8..6, any::<u16>()), 1..7);
    brain.with_memory(|db| db.execute_batch("PRAGMA synchronous=OFF;").unwrap());
    runner
        .run(&steps, |events| {
            // Isolate each generated memory pool, including shrink attempts.
            brain.with_memory(|db| db.execute("DELETE FROM memories", []).unwrap());
            let mut prior = Vec::new();
            for (i, ((word, personal), state, n)) in events.into_iter().enumerate() {
                let body = format!("Suppose ({word}) — sample {n} could be checked?");
                if state == 0 {
                    prior.push(body.clone());
                }
                let active = if state == 1 { revision + 1 } else { revision };
                let allowed = !personal && active == revision && !prior.contains(&body);
                let before = brain.recent(1).unwrap();
                brain.save_bound_note(
                    i as i64,
                    active,
                    &goal,
                    &prefix,
                    &prior,
                    &serde_json::json!({"entry":body}).to_string(),
                );
                let after = brain.recent(1).unwrap();
                if allowed {
                    let expected = format!("{prefix}[Unverified hypothetical draft]\n{body}");
                    prop_assert_eq!(&after[0].content, &Value::Str(expected));
                    prop_assert_ne!(before.first().map(|m| &m.id), after.first().map(|m| &m.id));
                    prior.push(body);
                } else {
                    prop_assert_eq!(before.first().map(|m| &m.id), after.first().map(|m| &m.id));
                }
            }
            prop_assert!(brain.ranked("sample", 8, 20, None).unwrap().is_empty());
            prop_assert!(brain.prepare_reflection().is_none());
            Ok(())
        })
        .unwrap();
}
