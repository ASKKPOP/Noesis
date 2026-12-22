use super::*;
use proptest::prelude::*;

// P-DURTELOS-01 and P-DURTELOS-02: actual SQLite restart and stale revision checks across generated mutations.
#[test]
fn profile_restart_and_stale_edits() {
    use proptest::test_runner::{Config, RngAlgorithm, TestRng, TestRunner};
    let seed = std::env::var("PBT_SEED")
        .ok()
        .and_then(|v| v.parse::<u64>().ok())
        .unwrap_or(1729);
    let cases = std::env::var("PBT_CASES")
        .ok()
        .and_then(|v| v.parse::<u32>().ok())
        .unwrap_or(1000);
    eprintln!("P-DURTELOS seed={seed} cases={cases}");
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
    runner.run(&prop::collection::vec((0u8..3, "[a-z]{1,12}"),1..12), |ops| {
        let folder=tempfile::tempdir().unwrap();let path=folder.path().join("ledger.db");
        let mut conn=Connection::open(&path).unwrap();
        conn.execute_batch(crate::schema::LEDGER_SCHEMA).unwrap();
        let config=TelosManager::from_config(&["same", "same"],&[],&[]);
        let mut profile=open(&mut conn,"test",&config,false).unwrap();
        for (op,text) in ops {
            let rev=profile.revision;
            change(&conn,"test",&mut profile,rev,|next| match op {
                0=>{next.add_goal(&text,GoalType::ShortTerm,0.5,GoalDomain::General,0);},
                1=>{next.goals[0].abandon();},
                _=>{next.goals[0].description=text;},
            }).unwrap();
            let mut reopened=Connection::open(&path).unwrap();
            let changed_config=TelosManager::from_config(&[],&[],&["Do not reseed"]);
            let loaded=open(&mut reopened,"test",&changed_config,false).unwrap();
            prop_assert_eq!(&loaded,&profile);
            let stale=profile.revision+1;
            prop_assert!(change(&reopened,"test",&mut profile,stale,|_|()).is_err());
            prop_assert!(profile.goals.iter().enumerate().all(|(i,g)|g.sequence==i as u64+1));
        }
        // P-DURTELOS-04: same request replays original outcome, mismatched reuse is refused.
        let rev=profile.revision;
        let command=serde_json::json!({"did":"test","request_id":"one","expected_revision":rev,"action":"add","description":"new","goal_type":"short_term","priority":0.5});
        let original=request(&conn,"test",&mut profile,&command).unwrap();
        let mut reopened=Connection::open(&path).unwrap();
        let mut loaded=open(&mut reopened,"test",&config,false).unwrap();
        prop_assert_eq!(request(&reopened,"test",&mut loaded,&command).unwrap(),original);
        let mut changed=command.clone();changed["description"]=serde_json::json!("changed");
        prop_assert!(request(&reopened,"test",&mut loaded,&changed).is_err());
        prop_assert_eq!(loaded.revision,rev+1);
        let replacement=serde_json::json!({"did":"test","request_id":"replace","expected_revision":rev+1,"action":"replace","goals":[{"description":"B","goal_type":"long_term","priority":0.2},{"description":"A","goal_type":"short_term","priority":0.8}]});
        let receipt=request(&reopened,"test",&mut loaded,&replacement).unwrap();
        prop_assert!(receipt["telos_hash_before"]!=receipt["telos_hash_after"]);
        prop_assert_eq!(loaded.active_goals().iter().map(|g|g.description.as_str()).collect::<Vec<_>>(),vec!["B","A"]);
        Ok(())
    }).unwrap();
}

#[test]
fn cross_runtime_profile_fixture_when_requested() {
    let Ok(path) = std::env::var("NOESIS_TEST_TELOS_INTEROP_DB") else {
        return;
    };
    let mut conn = Connection::open(path).unwrap();
    let mut profile = open(&mut conn, "interop", &TelosManager::default(), true).unwrap();
    assert_eq!(
        profile
            .goals
            .iter()
            .map(|g| g.description.as_str())
            .collect::<Vec<_>>(),
        vec!["Duplicate", "Duplicate", "Renamed"]
    );
    assert_eq!(profile.goals[1].status, GoalStatus::Abandoned);
    let rev = profile.revision;
    let command = serde_json::json!({"did":"interop","request_id":"from-rust","expected_revision":rev,"action":"edit","goal_id":"g-3","expected_goal_revision":profile.goals[2].revision,"description":"Rust rename","priority":0.7});
    request(&conn, "interop", &mut profile, &command).unwrap();
    assert_eq!(profile.goals[2].description, "Rust rename");
}

#[test]
fn legacy_profile_requires_explicit_review() {
    let mut conn = Connection::open_in_memory().unwrap();
    conn.execute_batch(crate::schema::LEDGER_SCHEMA).unwrap();
    let mut profile = open(
        &mut conn,
        "legacy",
        &TelosManager::from_config(&["uncertain"], &[], &[]),
        true,
    )
    .unwrap();
    assert!(profile.active_goals().is_empty());
    let command = serde_json::json!({"did":"legacy","request_id":"review","expected_revision":0,"action":"activate","goal_id":"g-1","expected_goal_revision":1});
    request(&conn, "legacy", &mut profile, &command).unwrap();
    assert_eq!(profile.active_goals()[0].id, "g-1");
}

#[tokio::test]
async fn local_owner_route_is_scoped_and_cannot_force_h4_replacement() {
    use crate::brain::{Brain, LlmSettings, Provider, Settings};
    use axum::{
        body::{to_bytes, Body},
        http::{Request, StatusCode},
    };
    use std::sync::Arc;
    use tower::ServiceExt;
    let dir = tempfile::tempdir().unwrap();
    let settings = Settings {
        yaml: "identity: {name: Owner fixture}\n".into(),
        did: "did:noesis:nous:owner-fixture".into(),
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
    let brain = Arc::new(Brain::open(&settings).unwrap());
    let app = crate::http::router(Arc::new(crate::http::App {
        brain,
        secret: "test-secret".into(),
        streaming: Default::default(),
        cohere: crate::transcribe::Cohere::from_env(&|_| None),
    }));
    let get = |secret: &str, uri: &str| {
        Request::builder()
            .uri(uri)
            .header("X-Brain-Secret", secret)
            .body(Body::empty())
            .unwrap()
    };
    assert_eq!(
        app.clone()
            .oneshot(get("wrong", "/local/telos"))
            .await
            .unwrap()
            .status(),
        StatusCode::UNAUTHORIZED
    );
    assert_eq!(
        app.clone()
            .oneshot(get("test-secret", "/local/telos?did=other"))
            .await
            .unwrap()
            .status(),
        StatusCode::FORBIDDEN
    );
    let post = |body: &serde_json::Value| {
        Request::builder()
            .uri("/local/telos")
            .method("POST")
            .header("X-Brain-Secret", "test-secret")
            .body(Body::from(body.to_string()))
            .unwrap()
    };
    let command = serde_json::json!({"did":settings.did,"request_id":"one","expected_revision":0,"action":"add","description":"Owner private goal","goal_type":"long_term","priority":0.5});
    let first = app.clone().oneshot(post(&command)).await.unwrap();
    assert_eq!(first.status(), StatusCode::OK);
    let body = to_bytes(first.into_body(), 65536).await.unwrap();
    let replay = app.clone().oneshot(post(&command)).await.unwrap();
    assert_eq!(replay.status(), StatusCode::OK);
    assert_eq!(to_bytes(replay.into_body(), 65536).await.unwrap(), body);
    let replace = serde_json::json!({"did":settings.did,"request_id":"force","expected_revision":1,"action":"replace","goals":[]});
    assert_eq!(
        app.clone().oneshot(post(&replace)).await.unwrap().status(),
        StatusCode::FORBIDDEN
    );
}

#[test]
fn retry_writing_requires_exact_blocked_work() {
    let mut conn = Connection::open_in_memory().unwrap();
    conn.execute_batch(crate::schema::LEDGER_SCHEMA).unwrap();
    let config = TelosManager::from_config(&["owner"], &[], &[]);
    let mut profile = open(&mut conn, "test", &config, false).unwrap();
    let command = serde_json::json!({
        "did": "test", "request_id": "retry", "action": "retry_writing",
        "expected_revision": profile.revision, "goal_id": profile.goals[0].id,
        "expected_goal_revision": profile.goals[0].revision
    });
    assert_eq!(local_command(command.to_string().as_bytes()).unwrap(), command);
    let original = profile.clone();
    assert!(request(&conn, "test", &mut profile, &command).is_err());
    assert_eq!(profile, original);
    assert!(request_as(&conn, "test", &mut profile, &command, "nous").is_err());
    assert_eq!(profile, original);
}

#[test]
fn retry_writing_is_atomic_and_replays_the_owner_receipt() {
    let mut conn = Connection::open_in_memory().unwrap();
    conn.execute_batch(crate::schema::LEDGER_SCHEMA).unwrap();
    crate::brain::Brain::init_autonomous_tasks(&conn).unwrap();
    let config = TelosManager::from_config(&["owner"], &[], &[]);
    let mut profile = open(&mut conn, "test", &config, false).unwrap();
    let rev = profile.revision;
    change(&conn, "test", &mut profile, rev, |p| p.goals[0].block()).unwrap();
    conn.execute_batch(r#"
        INSERT INTO autonomous_tasks(task_id,origin,goal,task,status,evidence)
        VALUES(1,'goal:g-1','owner','Local plan blocked','blocked','The model did not return a valid step artifact.');
        INSERT INTO autonomous_writing_plans(work_id,plan)
        VALUES(1,'{"steps":["Draft","Review the completed steps and assemble the final local deliverable"],"artifacts":["saved"],"attempts":3,"revision":1}');
    "#).unwrap();
    let command = serde_json::json!({
        "did":"test","request_id":"resume","action":"retry_writing","goal_id":"g-1",
        "expected_revision":profile.revision,"expected_goal_revision":profile.goals[0].revision
    });
    assert!(request_as(&conn, "test", &mut profile, &command, "nous").is_err());
    let mut stale = command.clone();
    stale["expected_revision"] = serde_json::json!(rev);
    assert!(request(&conn, "test", &mut profile, &stale).is_err());
    let receipt = request(&conn, "test", &mut profile, &command).unwrap();
    assert_eq!(request(&conn, "test", &mut profile, &command).unwrap(), receipt);
    assert!(profile.goals[0].is_active());
    assert_eq!(conn.query_row("SELECT count(*) FROM autonomous_tasks", [], |row| row.get::<_, i64>(0)).unwrap(), 2);
}
