use super::*;
use noesis_brain::telos::{GoalDomain, GoalType};
use proptest::prelude::*;

#[test]
fn p_actcompare_02_and_03_generated_durable_observations() {
    use proptest::test_runner::{Config, RngAlgorithm, TestRng, TestRunner};
    let seed = std::env::var("PBT_SEED")
        .ok()
        .and_then(|v| v.parse::<u64>().ok())
        .unwrap_or(1729);
    let cases = std::env::var("PBT_CASES")
        .ok()
        .and_then(|v| v.parse::<u32>().ok())
        .unwrap_or(1000);
    eprintln!("P-ACTCOMPARE-02 P-ACTCOMPARE-03 seed={seed} cases={cases}");
    let mut bytes = [0; 32];
    bytes[..8].copy_from_slice(&seed.to_le_bytes());
    let mut runner = TestRunner::new_with_rng(
        Config {
            cases,
            failure_persistence: None,
            ..Config::default()
        },
        TestRng::from_seed(RngAlgorithm::ChaCha, &bytes),
    );
    runner
        .run(
            &prop::collection::vec(
                (
                    0u64..20,
                    any::<bool>(),
                    any::<bool>(),
                    any::<bool>(),
                    0u8..4,
                    any::<bool>(),
                ),
                1..16,
            ),
            |ops| {
                let dir = tempfile::tempdir().unwrap();
                let path = dir.path().join("ledger.db");
                let conn = Connection::open(&path).unwrap();
                conn.execute_batch(crate::schema::LEDGER_SCHEMA).unwrap();
                let mut goals = TelosManager::default();
                goals.add_goal("private", GoalType::LongTerm, 0.8, GoalDomain::General, 0);
                let mut marks = BTreeMap::new();
                let mut seen = BTreeSet::new();
                let mut scope = "";
                let mut age = 0u64;
                let mut observations = 0;
                let mut estimate = 5000u16;
                for (tick, paused, busy, ineligible, key, switch) in ops {
                    let domain = if switch { "grid" } else { "own" };
                    goals.goals[0].status = if ineligible {
                        GoalStatus::Blocked
                    } else {
                        GoalStatus::Active
                    };
                    let id = format!("r-{}", key / 2);
                    let success = key % 2 == 0;
                    let receipt = VerifiedReceipt {
                        arrive_by_lifetime_tick: None,
                        id: id.clone(),
                        goal_id: "g-1".into(),
                        goal_revision: 1,
                        plan_id: "note:g-1".into(),
                        method: NOTE.into(),
                        tick: tick as i64,
                        outcome: if success {
                            Receipt::VerifiedSuccess
                        } else {
                            Receipt::VerifiedFailure
                        },
                    };
                    if seen.insert(id) {
                        let target = if success { 10000 } else { 0 };
                        let step = estimate.abs_diff(target).div_ceil(10);
                        estimate = if estimate < target {
                            estimate + step
                        } else {
                            estimate - step
                        };
                    }
                    if marks.get(domain).is_none_or(|last| tick > *last) {
                        if scope != domain {
                            age = 0;
                        }
                        if !paused && !busy {
                            age = if ineligible { 0 } else { age + 1 };
                        }
                        marks.insert(domain, tick);
                        scope = domain;
                        observations += 1;
                    }
                    let turn = Turn {
                        tick,
                        paused,
                        foreground_busy: busy,
                        ..Turn::default()
                    };
                    let result = observe(
                        &conn,
                        "test",
                        domain,
                        turn,
                        &goals,
                        std::slice::from_ref(&receipt),
                    )
                    .unwrap();
                    prop_assert_eq!(result["observations"].as_u64(), Some(observations));
                    prop_assert_eq!(result["completed_slots"].as_u64(), Some(seen.len() as u64));
                    prop_assert_eq!(result["methods"][NOTE].as_u64(), Some(estimate as u64));
                    // P-BRAINWEIGHT-03/04: the real durable replay records only
                    // verified receipts and retains their goal and strategy.
                    prop_assert_eq!(result["strategies"]["deliberate"].as_u64(), Some(estimate as u64));
                    prop_assert_eq!(result["strategies"]["habitual"].as_u64(), Some(5000));
                    prop_assert_eq!(result["associations"][0]["goal_id"].as_str(), Some("g-1"));
                    prop_assert_eq!(result["associations"][0]["method"].as_str(), Some(NOTE));
                    prop_assert_eq!(result["associations"][0]["weight"].as_u64(), Some(estimate as u64));
                    let graph = result["network"].as_array().unwrap();
                    prop_assert_eq!(graph.iter().map(|edge|edge["count"].as_u64().unwrap()).sum::<u64>(),3*seen.len() as u64);
                    prop_assert_eq!(result["latest"]["assessments"][0]["strategy"].as_str(), Some("deliberate"));
                    prop_assert_eq!(
                        result["latest"]["assessments"][0]["eligible_wait"].as_u64(),
                        Some(age)
                    );
                    prop_assert_eq!(result["ranking_active"].as_bool(), Some(false));
                    let reopen = Connection::open(&path).unwrap();
                    prop_assert_eq!(snapshot(&reopen, "test").unwrap(), result.clone());
                    prop_assert_eq!(
                        observe(&reopen, "test", domain, turn, &goals, &[receipt]).unwrap(),
                        result
                    );
                }
                Ok(())
            },
        )
        .unwrap();
}

#[test]
fn real_note_receipt_and_plan_review_are_private_and_exact() {
    let memory = crate::store::memory_only().unwrap();
    let ledger = crate::store::open_ledger(None, "test").unwrap();
    let mut goals = TelosManager::default();
    let goal = goals
        .add_goal(
            "secret title",
            GoalType::LongTerm,
            0.8,
            GoalDomain::General,
            0,
        )
        .clone();
    crate::store::add_tasks(&ledger, &goal.id, &["untrusted private task".into()], 1).unwrap();
    save_note(
        &memory,
        "test",
        &goal,
        1,
        "private draft",
        "2026-12-20T00:00:00Z",
    )
    .unwrap();
    let receipts = note_receipts(&memory, "test").unwrap();
    assert_eq!(receipts.len(), 1);
    assert!(note_receipts(&memory, "other").unwrap().is_empty());
    let turn = Turn {
        tick: 2,
        ..Turn::default()
    };
    let result = observe(&ledger, "test", "own", turn, &goals, &receipts).unwrap();
    assert_eq!(result["completed_slots"], 1);
    assert_eq!(result["methods"][NOTE], 5500);
    assert_eq!(result["latest"]["chosen"], "review:g-1:task:1");
    assert_eq!(result["latest"]["decision_basis"], "sole_eligible");
    assert_eq!(result["latest"]["assessments"][0]["strategy_reliability"], 5500);
    assert_eq!(result["latest"]["assessments"][0]["raw_signals"], json!([{"value":10000,"precision":1}]));
    assert_eq!(result["recent_arbitrations"], json!([]));
    assert!(!result.to_string().contains("private"));
    assert_eq!(
        observe(&ledger, "test", "own", turn, &goals, &receipts).unwrap(),
        result
    );
}

#[tokio::test]
async fn configured_brain_tick_runs_shadow_comparison_and_http_is_read_only() {
    use crate::brain::{Brain, LlmSettings, Provider, Settings};
    use axum::{
        body::{to_bytes, Body},
        http::{Request, StatusCode},
    };
    use std::sync::Arc;
    use tower::ServiceExt;
    let dir = tempfile::tempdir().unwrap();
    let settings = Settings {
        yaml: "identity: {name: Comparison fixture}\ntelos: {long_term: [Private review]}".into(),
        did: "did:noesis:nous:comparison-fixture".into(),
        grid_name: "genesis".into(),
        location: "Here".into(),
        data_dir: Some(dir.path().into()),
        llm: LlmSettings {
            provider: Provider::Ollama {
                host: "http://127.0.0.1:9".into(),
            },
            model: "unused".into(),
        },
    };
    let brain = Arc::new(Brain::open_automatic(&settings).unwrap());
    assert!(brain.tick(1).await);
    let router = crate::http::router(Arc::new(crate::http::App {
        brain: brain.clone(),
        secret: "fixture-secret".into(),
        streaming: Default::default(),
        cohere: crate::transcribe::Cohere::from_env(&|_| None),
    }));
    let req = |method: &str, uri: &str, secret: &str| {
        Request::builder()
            .method(method)
            .uri(uri)
            .header("X-Brain-Secret", secret)
            .body(Body::empty())
            .unwrap()
    };
    assert_eq!(
        router
            .clone()
            .oneshot(req("GET", "/local/activity-comparison", "wrong"))
            .await
            .unwrap()
            .status(),
        StatusCode::UNAUTHORIZED
    );
    assert_eq!(
        router
            .clone()
            .oneshot(req("POST", "/local/activity-comparison", "fixture-secret"))
            .await
            .unwrap()
            .status(),
        StatusCode::METHOD_NOT_ALLOWED
    );
    assert_eq!(
        router
            .clone()
            .oneshot(req(
                "GET",
                "/local/activity-comparison?did=other",
                "fixture-secret"
            ))
            .await
            .unwrap()
            .status(),
        StatusCode::FORBIDDEN
    );
    let response = router
        .clone()
        .oneshot(req("GET", "/local/activity-comparison", "fixture-secret"))
        .await
        .unwrap();
    let first = to_bytes(response.into_body(), 100_000).await.unwrap();
    let data: J = serde_json::from_slice(&first).unwrap();
    assert_eq!(data["observations"], 1);
    assert_eq!(data["completed_slots"], 0);
    assert_eq!(data["ranking_active"], false);
    let second = router
        .clone()
        .oneshot(req("GET", "/local/activity-comparison", "fixture-secret"))
        .await
        .unwrap();
    assert_eq!(to_bytes(second.into_body(), 100_000).await.unwrap(), first);
}

// P-WEIGHTDISPATCH-01: a selected operation is the only operation that can reserve
// the durable outgoing slot; a different key cannot replace an uncertain send.
proptest! {
    #[test]
    fn generated_exact_selection_reservation_and_receipt(priority in 1u16..=9000, tick in 1u64..1000, changed in any::<bool>()) {
        let conn=Connection::open_in_memory().unwrap();conn.execute_batch(crate::schema::LEDGER_SCHEMA).unwrap();
        let mut goals=TelosManager::default();
        goals.add_goal("first",GoalType::LongTerm,f64::from(priority)/10000.0,GoalDomain::General,0);
        goals.add_goal("second",GoalType::LongTerm,1.0,GoalDomain::General,0);
        let result=observe(&conn,"test","grid",Turn{tick,..Default::default()},&goals,&[]).unwrap();
        let chosen=result["latest"]["chosen"].as_str().unwrap().to_owned();
        prop_assert!(!reserve_selected(&conn,"test",tick as i64,"unselected"));
        prop_assert!(!reserve_selected(&conn,"test",tick as i64+1,&chosen));
        prop_assert!(reserve_selected(&conn,"test",tick as i64,&chosen));
        prop_assert!(reserve_selected(&conn,"test",tick as i64,&chosen));
        let goal=goals.goals.iter().find(|g|chosen==format!("review:{}",g.id)).unwrap().clone();
        if changed {goals.goals.iter_mut().find(|g|g.id==goal.id).unwrap().status=GoalStatus::Blocked;}
        let next=observe(&conn,"test","grid",Turn{tick:tick+1,..Default::default()},&goals,&[]).unwrap();
        let new=next["latest"]["chosen"].as_str().unwrap();
        prop_assert_eq!(reserve_selected(&conn,"test",(tick+1) as i64,new),new==chosen);
        let receipt=VerifiedReceipt{arrive_by_lifetime_tick:None,id:"receipt-fixture".into(),goal_id:goal.id,goal_revision:goal.revision,plan_id:chosen.clone(),method:"physics_check".into(),tick:tick as i64,outcome:Receipt::VerifiedSuccess};
        record_dispatch_receipt(&conn,"test",VerifiedReceipt{arrive_by_lifetime_tick:None,id:receipt.id.clone(),goal_id:receipt.goal_id.clone(),goal_revision:receipt.goal_revision,plan_id:receipt.plan_id.clone(),method:receipt.method.clone(),tick:receipt.tick,outcome:receipt.outcome}).unwrap();
        record_dispatch_receipt(&conn,"test",receipt).unwrap();
        prop_assert_eq!(snapshot(&conn,"test").unwrap()["completed_slots"].as_u64(),Some(1));
        prop_assert!(reserve_selected(&conn,"test",(tick+1) as i64,new));
    }
}

// P-WRITELEARN-01. Replay cannot turn terminal writing outcomes into extra slots.
#[test]
fn p_writelearn_receipts() {
    use proptest::test_runner::{Config, RngAlgorithm, TestRng, TestRunner};
    let seed = std::env::var("PBT_SEED")
        .ok()
        .and_then(|s| s.parse::<u64>().ok())
        .unwrap_or(1729);
    eprintln!("P-WRITELEARN-01 seed={seed} cases=1000");
    let mut bytes = [0; 32];
    bytes[..8].copy_from_slice(&seed.to_le_bytes());
    let mut runner = TestRunner::new_with_rng(
        Config {
            cases: 1000,
            ..Default::default()
        },
        TestRng::from_seed(RngAlgorithm::ChaCha, &bytes),
    );
    runner
        .run(
            &(1u64..100000, 0u8..3, 1u8..5, any::<bool>()),
            |(tick, attempts, replays, archive)| {
                check_writelearn(tick, attempts, replays, archive);
                Ok(())
            },
        )
        .unwrap();
}

#[test]
fn exhausted_writing_failure_is_imported() {
    check_writelearn(1, 0, 1, false);
}

fn check_writelearn(tick: u64, attempts: u8, replays: u8, archive: bool) {
    let conn = Connection::open_in_memory().unwrap();
    conn.execute_batch(crate::schema::LEDGER_SCHEMA).unwrap();
    conn.execute_batch(r#"
        CREATE TABLE IF NOT EXISTS durable_telos(singleton INTEGER, did TEXT);
        INSERT INTO durable_telos(singleton,did) VALUES(1,'test');
        CREATE TABLE IF NOT EXISTS autonomous_tasks(task_id INTEGER PRIMARY KEY,origin TEXT,status TEXT,evidence TEXT);
        CREATE TABLE IF NOT EXISTS autonomous_writing_plans(work_id INTEGER PRIMARY KEY,plan TEXT);
        INSERT INTO autonomous_tasks(task_id,origin,status,evidence) VALUES
          (1,'retry-history:goal:g-1:1','blocked','The model did not return a valid step artifact.'),
          (2,'goal:g-1','ready',NULL),(3,'goal:g-1','blocked','unverified'),
          (4,'goal:g-1','done','missing plan');
        INSERT INTO autonomous_writing_plans VALUES
          (1,'{"steps":["a","Review the completed steps and assemble the final local deliverable"],"artifacts":["draft"],"attempts":3}'),
          (2,'{"steps":["a","Review the completed steps and assemble the final local deliverable"],"artifacts":["draft"],"attempts":1}'),
          (3,'{"steps":["a","Review the completed steps and assemble the final local deliverable"],"artifacts":["draft"],"attempts":3}');
    "#).unwrap();
    if !archive {
        conn.execute(
            "UPDATE autonomous_tasks SET origin='goal:g-1' WHERE task_id=1",
            [],
        )
        .unwrap();
    }
    conn.execute(
        "UPDATE autonomous_writing_plans SET plan=json_set(plan,'$.attempts',?) WHERE work_id=3",
        [attempts],
    )
    .unwrap();
    let mut goals = TelosManager::default();
    goals.add_goal("private", GoalType::ShortTerm, 0.8, GoalDomain::General, 0);
    let run = |did, tick| {
        observe(
            &conn,
            did,
            "own",
            Turn {
                tick,
                ..Default::default()
            },
            &goals,
            &[],
        )
        .unwrap()
    };
    assert_eq!(run("other", 1)["strategies"]["deliberate"], 5000);
    let failed = run("test", tick);
    assert_eq!(failed["methods"]["local_writing"], 4500);
    assert_eq!(failed["strategies"]["deliberate"], 4500);
    assert_eq!(failed["completed_slots"], 0);
    assert_eq!(failed["confirmed_completions"], json!([]));
    assert_eq!(failed, run("test", tick));
    conn.execute_batch(r#"UPDATE autonomous_tasks SET status='done',evidence='final' WHERE task_id=2;
        UPDATE autonomous_writing_plans SET plan='{"steps":["a","Review the completed steps and assemble the final local deliverable"],"artifacts":["draft","final"],"attempts":0}' WHERE work_id=2;"#).unwrap();
    let recovered = run("test", tick + 1);
    assert_eq!(recovered["methods"]["local_writing"], 5050);
    assert_eq!(recovered["completed_slots"], 0);
    for offset in 2..=replays + 1 {
        assert_eq!(
            recovered["network"],
            run("test", tick + u64::from(offset))["network"]
        );
    }
}
