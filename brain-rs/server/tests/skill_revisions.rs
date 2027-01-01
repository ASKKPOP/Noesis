//! P-SKREV-01 — drive the owner's real streamed chat tools against SQLite.
use noesis_brain::json::parse;
use noesis_brain_server::brain::{Brain, LlmSettings, Provider, Settings};
use noesis_brain_server::own_tools::OwnTools;
use noesis_brain_server::tool_loop::ToolSet;
use proptest::prelude::*;
use proptest::test_runner::{Config, RngAlgorithm, TestRng, TestRunner};
use serde_json::{json, Value};
use std::sync::Arc;

fn tools(dir: Option<std::path::PathBuf>) -> OwnTools {
    let brain = Brain::open(&Settings {
        yaml: "identity: {name: June}\n".into(),
        did: "did:noesis:nous:june".into(),
        grid_name: "genesis".into(),
        location: "Agora Central".into(),
        data_dir: dir,
        llm: LlmSettings {
            provider: Provider::Ollama {
                host: "http://127.0.0.1:9".into(),
            },
            model: "qwen3:4b".into(),
        },
    })
    .unwrap();
    OwnTools {
        brain: Arc::new(brain),
        tick: Arc::new(|| 1),
        ask: Some(Arc::new(|_, _| {})),
        plan: None,
        propose: None,
    }
}

async fn call(tools: &OwnTools, tool: &str, args: Value) -> Result<Value, String> {
    tools
        .execute(tool.into(), parse(&args.to_string()).unwrap())
        .await
        .map(|v| serde_json::from_str(&v).unwrap())
}

fn runner(property: &str) -> TestRunner {
    let seed = std::env::var("PBT_SEED")
        .ok()
        .and_then(|s| s.parse::<u64>().ok())
        .unwrap_or(20261231);
    eprintln!("{property} seed={seed} cases=1000");
    let mut bytes = [0; 32];
    bytes[..8].copy_from_slice(&seed.to_le_bytes());
    TestRunner::new_with_rng(
        Config {
            cases: 1000,
            failure_persistence: None,
            ..Config::default()
        },
        TestRng::from_seed(RngAlgorithm::ChaCha, &bytes),
    )
}

#[test]
fn p_skrev_01() {
    let mut runner = runner("P-SKREV-01");
    let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
    let steps = prop::collection::vec((0..5u8, 0..8usize, any::<bool>(), "[a-z가-힣]{1,10}"), 1..9);
    runner
        .run(&steps, |steps| {
            rt.block_on(async {
                let t = tools(None);
                call(&t, "my_skill_learn", json!({"name":"s","description":"d","instructions":"first"}))
                    .await
                    .unwrap();
                let mut versions = vec![("first".to_owned(), 0, 0)];
                for (action, pick, flag, text) in steps {
                    let head = versions.len();
                    let target = pick % (head + 2);
                    let expected = if flag { head } else { head - 1 };
                    let (args, valid) = match action {
                        0 | 1 => (
                            json!({"action":"revise","expected_version":expected,"description":"d","instructions":text}),
                            expected == head,
                        ),
                        2 => (
                            json!({"action":"restore","expected_version":expected,"version":target}),
                            expected == head && target > 0 && target < head,
                        ),
                        3 => (
                            json!({"action":"outcome","version":target,"success":flag}),
                            target > 0 && target <= head,
                        ),
                        _ => (json!({"action":"revise","description":"d","instructions":text}), false),
                    };
                    let mut args = args;
                    args["name"] = json!("s");
                    args["source"] = json!("experience");
                    args["reason"] = json!("result observed");
                    let result = call(&t, "my_skill_learn", args).await;
                    prop_assert_eq!(result.is_ok(), valid);
                    if valid {
                        match action {
                            0 | 1 => versions.push((text, 0, 0)),
                            2 => versions.push((versions[target - 1].0.clone(), 0, 0)),
                            _ if flag => versions[target - 1].1 += 1,
                            _ => versions[target - 1].2 += 1,
                        }
                    }
                    for (idx, (body, ok, failed)) in versions.iter().enumerate() {
                        let snapshot = call(&t, "my_skills", json!({"name":"s","version":idx+1})).await.unwrap();
                        prop_assert_eq!(snapshot["version"].as_u64(), Some((idx + 1) as u64));
                        prop_assert_eq!(snapshot["instructions"].as_str(), Some(body.as_str()));
                        prop_assert_eq!(snapshot["reported_successes"].as_i64(), Some(*ok));
                        prop_assert_eq!(snapshot["reported_failures"].as_i64(), Some(*failed));
                    }
                    let latest = call(&t, "my_skills", json!({"name":"s","history":true})).await.unwrap();
                    prop_assert_eq!(latest["version"].as_u64(), Some(versions.len() as u64));
                    prop_assert_eq!(latest["instructions"].as_str(), Some(versions.last().unwrap().0.as_str()));
                }
                Ok(())
            })
        })
        .unwrap();
}

#[tokio::test]
async fn legacy_restore_survives_reopen_and_failed_update() {
    let dir = tempfile::tempdir().unwrap();
    let t = tools(Some(dir.path().to_owned()));
    t.brain.with_memory(|conn| {
        noesis_brain_server::store::skill_add(conn, "s", "d", "first", "2026-12-01").unwrap();
        conn.execute(
            "INSERT INTO skills(name,description,instructions,source_did) VALUES ('peer','d','shared','other')",
            [],
        )
        .unwrap();
    });
    assert!(t
        .specs()
        .iter()
        .any(|spec| spec.name == "my_skill_learn" && spec.description.contains("restore")));
    let mut edit = json!({"name":"s","action":"revise","description":"d2","instructions":"가","source":"experience","reason":"failure","expected_version":0});
    // Seed 20261231, mutation shrank to a stale write on the first version.
    assert!(call(&t, "my_skill_learn", edit.clone()).await.is_err());
    edit["expected_version"] = json!(1);
    for (key, invalid) in [
        ("name", json!("peer")),
        ("reason", json!("  ")),
        ("source", json!("other")),
        ("instructions", json!("가".repeat(1001))),
        ("expected_version", json!(true)),
    ] {
        let mut args = edit.clone();
        args[key] = invalid;
        assert!(call(&t, "my_skill_learn", args).await.is_err());
    }
    t.brain
        .with_memory(|conn| {
            conn.execute_batch("CREATE TRIGGER fail_edit BEFORE UPDATE ON skills BEGIN SELECT RAISE(ABORT,'write failed'); END;")
        })
        .unwrap();
    assert!(call(&t, "my_skill_learn", edit.clone()).await.is_err());
    t.brain.with_memory(|conn| conn.execute_batch("DROP TRIGGER fail_edit")).unwrap();
    assert_eq!(call(&t, "my_skill_learn", edit).await.unwrap()["version"], 2);
    let restore = json!({"name":"s","action":"restore","version":1,"expected_version":2,"reason":"regression","source":"owner"});
    assert_eq!(call(&t, "my_skill_learn", restore).await.unwrap()["version"], 3);
    drop(t);
    let t = tools(Some(dir.path().to_owned()));
    let snapshot = call(&t, "my_skills", json!({"name":"s","history":true})).await.unwrap();
    assert_eq!(snapshot["restored_from"], 1);
    assert_eq!(snapshot["reason"], "regression");
    assert_eq!(snapshot["source"], "owner");
    assert_eq!(
        call(&t, "my_skills", json!({"name":"s","version":2})).await.unwrap()["instructions"],
        "가"
    );
    assert_eq!(
        call(&t, "my_skills", json!({"name":"s"})).await.unwrap(),
        json!({"name":"s","description":"d","instructions":"first"})
    );
    assert_eq!(
        t.brain
            .with_memory(
                |conn| conn.query_row("SELECT count(*) FROM skills_fts WHERE skills_fts MATCH 'first'", [], |r| r
                    .get::<_, i64>(0))
            )
            .unwrap(),
        1
    );
}

#[test]
fn concurrent_revisions_accept_one_writer() {
    let dir = tempfile::tempdir().unwrap();
    let first = tools(Some(dir.path().to_owned()));
    first.brain.with_memory(|conn| {
        noesis_brain_server::store::skill_add(conn, "s", "d", "original", "2026-12-01").unwrap();
    });
    let second = tools(Some(dir.path().to_owned()));
    let barrier = Arc::new(std::sync::Barrier::new(2));
    let writers = [(first, "a"), (second, "b")].map(|(t, text)| {
        let barrier = barrier.clone();
        std::thread::spawn(move || {
            let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
            let args = json!({"name":"s","action":"revise","description":"d","instructions":text,
                "source":"experience","reason":"failure","expected_version":1});
            barrier.wait();
            rt.block_on(call(&t, "my_skill_learn", args)).ok().map(|_| text)
        })
    });
    let accepted: Vec<_> = writers.into_iter().filter_map(|w| w.join().unwrap()).collect();
    assert_eq!(accepted.len(), 1);
    let t = tools(Some(dir.path().to_owned()));
    let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
    let head = rt.block_on(call(&t, "my_skills", json!({"name":"s","history":true}))).unwrap();
    assert_eq!(head["version"], 2);
    assert_eq!(head["instructions"], accepted[0]);
}

// P-SKSAFE-01. Rejection leaves the current procedure and reports unchanged.
#[test]
fn p_sksafe_01() {
    let rt = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .unwrap();
    let marker = prop::sample::select(vec![
        "<think>",
        "< / THInk >",
        "</THINK>",
        "</think>",
        "<analysis>",
        "</reasoning>",
        "<think attr='x'>",
    ]);
    let steps = prop::collection::vec((0..5u8, marker, "[a-z가-힣]{1,10}"), 1..7);
    runner("P-SKSAFE-01").run(&steps, |steps| rt.block_on(async {
        let t = tools(None);
        for (op, tag, text) in steps {
            let dirty = format!("{text}{tag} 53");
            let args = match op {
                0 => json!({"name":"s","description":dirty,"instructions":"count"}),
                1 => json!({"name":"s","action":"create","description":"d","instructions":dirty}),
                2 => json!({"name":"s","action":"revise","description":"d","instructions":dirty,"expected_version":1,"source":"owner","reason":"update"}),
                3 => json!({"name":"s","action":"outcome","version":1,"source":"owner","reason":dirty,"success":true}),
                _ => json!({"name":"s","action":"create","description":"d","instructions":text}),
            };
            let before = call(&t, "my_skills", json!({"name":"s","history":true})).await.ok();
            let written = call(&t, "my_skill_learn", args).await;
            let after = call(&t, "my_skills", json!({"name":"s","history":true})).await.ok();
            if before.is_none() && op == 4 {
                prop_assert!(written.is_ok());
                prop_assert_eq!(&after.unwrap()["instructions"], &text);
            } else {
                prop_assert!(written.is_err());
                prop_assert_eq!(before, after);
            }
        }
        Ok(())
    })).unwrap();
}

// Seed 20270101 shrank to one explicit create. The orphan closing tag reproduces the local model failure.
#[tokio::test]
async fn explicit_create_cannot_replace_a_skill_or_store_orphan_thinking() {
    let t = tools(None);
    let mut input = json!({"name":"s","description":"d","instructions":"Count private reasoning</think>53 tiles."});
    assert!(call(&t, "my_skill_learn", input.clone()).await.is_err());
    input["action"] = json!("create");
    input["instructions"] = json!("Count 53 tiles.");
    assert!(call(&t, "my_skill_learn", input.clone()).await.is_ok());
    // Seed 20270101 without the write guard shrank to a create followed by a marked revision.
    let revision = json!({"name":"s","action":"revise","expected_version":1,"description":"d","instructions":"a<think> 53","source":"owner","reason":"update"});
    assert!(call(&t, "my_skill_learn", revision).await.is_err());
    input["instructions"] = json!("Count 54 tiles.");
    assert!(call(&t, "my_skill_learn", input).await.is_err());
    assert_eq!(
        call(&t, "my_skills", json!({"name":"s"})).await.unwrap()["instructions"],
        "Count 53 tiles."
    );
}

#[tokio::test]
async fn legacy_markers_can_be_read_and_repaired_but_not_restored() {
    let t = tools(None);
    t.brain.with_memory(|conn| {
        noesis_brain_server::store::skill_add(conn, "s", "d", "old</think>count", "2026-12-01").unwrap();
    });
    assert_eq!(call(&t, "my_skills", json!({"name":"s"})).await.unwrap()["instructions"], "old</think>count");
    let clean = json!({"name":"s","action":"revise","description":"d","instructions":"count","expected_version":1,"source":"owner","reason":"repair"});
    assert_eq!(call(&t, "my_skill_learn", clean).await.unwrap()["version"], 2);
    let restore = json!({"name":"s","action":"restore","version":1,"expected_version":2,"reason":"undo","source":"owner"});
    assert!(call(&t, "my_skill_learn", restore).await.is_err());
    let current = call(&t, "my_skills", json!({"name":"s","history":true})).await.unwrap();
    assert_eq!(current["version"], 2);
    assert_eq!(current["instructions"], "count");
}
