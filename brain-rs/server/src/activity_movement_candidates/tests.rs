//! P-MOVPLAN-01 and P-MOVPLAN-02 actual configured tick, shared resource budgets, receipts.
use super::*;
use crate::{
    brain::{LlmSettings, Provider, Settings},
    grid::TokenManager,
};
use axum::{
    body::{to_bytes, Body},
    extract::Request as HttpRequest,
    response::IntoResponse,
};
use std::{
    sync::atomic::{AtomicUsize, Ordering},
    sync::Mutex,
};
use tower::ServiceExt;
const DID: &str = "did:noesis:nous:movement-fixture";
const CIVIC: &str = "did:civic:noesis:genesis:nous:movement";
fn target(a: &str) -> &str {
    match a {
        "act_move" => "library",
        "parcel_join" => "genesis:residential:0001",
        _ => "genesis:residential:0002",
    }
}
fn key(a: &str) -> &str {
    match a {
        "act_move" => "11111111-1111-4111-8111-111111111111",
        "parcel_join" => "22222222-2222-4222-8222-222222222222",
        _ => "33333333-3333-4333-8333-333333333333",
    }
}
fn view(a: &str, hidden: bool) -> Value {
    let p = json!({"action":a,"target":target(a),"origin_region":if a=="act_move"{json!("agora")}else{Value::Null},"hidden":hidden,"eligible":true,"permission":match a{"act_move"=>"public_region","parcel_join"=>"open",_=>"present"},"structure_visibility":if a=="act_move"{Value::Null}else{json!("open")},"present":a=="parcel_leave","travel_cost_ticks":if a=="act_move"{2.0}else{0.0},"travel_budget_ticks":if a=="act_move"{2}else{0},"cost_wei":"0"});
    json!({"movement_cas_version":1,"grid_name":"genesis","civic_did":CIVIC,"lifetime_tick":100,"clock_tick":5,"projection_sha256":projection_hash(&p).unwrap(),"projection":p})
}
fn grant(a: &str, goal: &str, rev: u64, task: u64) -> Grant {
    Grant {
        did: DID.into(),
        policy_revision: 0,
        goal_id: goal.into(),
        goal_revision: rev,
        task_id: task,
        plan_id: key(a).into(),
        action: a.into(),
        target: target(a).into(),
        expected_projection_sha256: view(a, false)["projection_sha256"].as_str().unwrap().into(),
        move_budget: 5,
        travel_tick_budget: 10,
        relevance: 8000,
        visibility_consent: true,
        arrive_by_lifetime_tick: None,
    }
}
fn receipt(g: &Grant) -> Value {
    json!({"receipt":{"movement_cas_version":1,"grid_name":"genesis","civic_did":CIVIC,"operation_key":g.plan_id,"action":g.action,"target":g.target,"projection_sha256":g.expected_projection_sha256,"executed_lifetime_tick":101,"travel_budget_ticks":if g.action=="act_move"{2}else{0},"cost_wei":"0","status":"completed","audit_event_hash":"a".repeat(64)}})
}
fn full_destination(g: &Grant) -> Value {
    let mut body = receipt(g);
    let r = &mut body["receipt"];
    r.as_object_mut().unwrap().remove("audit_event_hash");
    r["status"] = json!("failed");
    r["failure_reason"] = json!("destination_full");
    body
}

async fn local(b: Arc<Brain>, secret: &str, path: &str, body: Option<Value>) -> (u16, Value) {
    let app = crate::http::router(Arc::new(crate::http::App {
        brain: b,
        secret: "fixture-secret".into(),
        streaming: Default::default(),
        cohere: crate::transcribe::Cohere::from_env(&|_| None),
    }));
    let r = app
        .oneshot(
            HttpRequest::builder()
                .method(if body.is_some() { "POST" } else { "GET" })
                .uri(path)
                .header("X-Brain-Secret", secret)
                .body(Body::from(body.map(|v| v.to_string()).unwrap_or_default()))
                .unwrap(),
        )
        .await
        .unwrap();
    let s = r.status().as_u16();
    let bytes = to_bytes(r.into_body(), 300000).await.unwrap();
    (s, serde_json::from_slice(&bytes).unwrap_or(Value::Null))
}
async fn drain(b: &Brain) {
    let handles: Vec<_> = b
        .background
        .lock()
        .unwrap_or_else(|p| p.into_inner())
        .drain(..)
        .collect();
    for h in handles {
        let _ = h.await;
    }
}
#[tokio::test]
async fn actual_three_configured_candidates_pending_and_real_receipt() {
    configured_recovery(false, None).await;
}

#[tokio::test]
async fn full_destination_recovery_spends_one_slot() {
    configured_recovery(true, Some(104)).await;
}

#[tokio::test]
async fn deadline_recovery_learns_actual_completion_once() {
    configured_recovery(false, Some(104)).await;
    configured_recovery(false, Some(103)).await;
}

async fn configured_recovery(full: bool, executed: Option<u64>) {
    let failed = full || executed.is_some_and(|tick| tick > 103);
    let dir = tempfile::tempdir().unwrap();
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let host = format!("http://{}", listener.local_addr().unwrap());
    let brain = Arc::new(
        Brain::open_automatic(&Settings {
            yaml: "identity: {name: Movement fixture}\ntelos: {long_term: [Private goal]}".into(),
            did: DID.into(),
            grid_name: "genesis".into(),
            location: "Here".into(),
            data_dir: Some(dir.path().into()),
            llm: LlmSettings {
                provider: Provider::Ollama { host: host.clone() },
                model: "never-call-model".into(),
            },
        })
        .unwrap(),
    );
    assert!(brain
        .grid
        .set(Arc::new(GridLink::new(
            &host,
            Arc::new(TokenManager::test_identity(DID, CIVIC))
        )))
        .is_ok());
    let (goal, rev) = {
        let goals = brain.lock_telos();
        let g = goals.goals.iter().find(|x| x.is_active()).unwrap();
        (g.id.clone(), g.revision)
    };
    let task = {
        let c = brain.lock_ledger();
        c.execute(
            "INSERT INTO goal_tasks(goal_key,description,status) VALUES (?,?,'pending')",
            params![goal, "private movement task"],
        )
        .unwrap();
        c.last_insert_rowid() as u64
    };
    let mut grants: Vec<_> = ACTIONS.iter().map(|a| grant(a, &goal, rev, task)).collect();
    grants[0].arrive_by_lifetime_tick = executed.map(|_| 103);
    let state = Arc::new(Mutex::new((false, BTreeMap::<String, Value>::new())));
    let posts = Arc::new(AtomicUsize::new(0));
    let app = {
        let state = state.clone();
        let posts = posts.clone();
        axum::Router::new().fallback(move |r: HttpRequest| {
            let state = state.clone();
            let posts = posts.clone();
            async move {
                let method = r.method().clone();
                let path = r.uri().path().to_owned();
                let query = r.uri().query().unwrap_or("").to_owned();
                if method == "POST"
                    && (path.ends_with("/join")
                        || path.ends_with("/leave")
                        || path == "/api/v1/brain/actions")
                {
                    let body = to_bytes(r.into_body(), 300000).await.unwrap();
                    if path != "/api/v1/brain/actions"
                        || String::from_utf8_lossy(&body).contains("\"move\"")
                    {
                        posts.fetch_add(1, Ordering::SeqCst);
                    }
                    return (axum::http::StatusCode::OK, "{}".to_owned()).into_response();
                }
                if path != PATH || !query.contains("movement_cas=1") {
                    return (axum::http::StatusCode::OK, "{}".to_owned()).into_response();
                }
                assert_eq!(method, "GET");
                assert!(r.headers().get("authorization").is_some());
                let q: BTreeMap<_, _> = url::form_urlencoded::parse(query.as_bytes())
                    .into_owned()
                    .collect();
                let st = state.lock().unwrap();
                if let Some(k) = q.get("receipt_operation_key") {
                    return st
                        .1
                        .get(k)
                        .map(|v| {
                            if v == "pending" {
                                (
                                    axum::http::StatusCode::CONFLICT,
                                    json!({"error":"movement_receipt_pending"}).to_string(),
                                )
                            } else {
                                (axum::http::StatusCode::OK, v.to_string())
                            }
                        })
                        .unwrap_or((
                            axum::http::StatusCode::NOT_FOUND,
                            json!({"error":"movement_receipt_not_found"}).to_string(),
                        ))
                        .into_response();
                }
                let a = &q["action"];
                assert_eq!(q["target"], target(a));
                (axum::http::StatusCode::OK, view(a, st.0).to_string()).into_response()
            }
        })
    };
    let server = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    let path = "/local/activity-comparison/movement";
    assert_eq!(local(brain.clone(), "wrong", path, None).await.0, 401);
    for g in &grants {
        let uri = format!(
            "{path}?action={}&target={}",
            g.action,
            crate::grid_tools::quote(&g.target)
        );
        let (status, review)=local(brain.clone(), "fixture-secret", &uri, None).await;
        assert_eq!(status, 200);
        assert_eq!(review["goals"][0].get("deadline_tick"),Some(&Value::Null));
        let mut bad = json!(g);
        bad["visibility_consent"] = json!(false);
        assert_eq!(
            local(brain.clone(), "fixture-secret", path, Some(bad))
                .await
                .0,
            409
        );
        assert_eq!(
            local(brain.clone(), "fixture-secret", path, Some(json!(g)))
                .await
                .0,
            200
        );
    }
    assert!(brain.tick(1).await);
    drain(&brain).await;
    let result = crate::activity_comparison::snapshot(&brain.lock_ledger(), DID).unwrap();
    assert_eq!(result["completed_slots"], 0);
    assert_eq!(result["comparison_only"], true);
    for a in ACTIONS {
        let c = result["latest"]["assessments"]
            .as_array()
            .unwrap()
            .iter()
            .find(|r| r["method"] == a)
            .unwrap();
        assert_eq!(c["blocked"], Value::Null, "{result}");
        assert_eq!(c["components"]["resource_cost"], 2000);
    }
    state.lock().unwrap().0 = true;
    assert!(brain.tick(2).await);
    drain(&brain).await;
    let result = crate::activity_comparison::snapshot(&brain.lock_ledger(), DID).unwrap();
    assert_eq!(result["grid_candidates_available"], false);
    {
        let mut s = state.lock().unwrap();
        s.0 = false;
        s.1.insert(key("act_move").into(), json!("pending"));
        s.1.insert(key("parcel_join").into(), receipt(&grants[1]));
    }
    assert!(brain.tick(3).await);
    drain(&brain).await;
    let result = crate::activity_comparison::snapshot(&brain.lock_ledger(), DID).unwrap();
    assert_eq!(result["completed_slots"], 1);
    assert_eq!(result["methods"]["parcel_join"], 5500);
    let leave = result["latest"]["assessments"]
        .as_array()
        .unwrap()
        .iter()
        .find(|r| r["method"] == "parcel_leave")
        .unwrap();
    assert_eq!(leave["components"]["resource_cost"], 2500);
    let mut body = if full { full_destination(&grants[0]) } else { receipt(&grants[0]) };
    if let Some(tick) = executed {
        body["receipt"]["executed_lifetime_tick"] = json!(tick);
    }
    state.lock().unwrap().1.insert(key("act_move").into(), body);
    assert!(brain.tick(4).await);
    drain(&brain).await;
    assert_eq!(
        crate::activity_comparison::snapshot(&brain.lock_ledger(), DID).unwrap()["completed_slots"],
        2
    );
    assert!(brain.tick(5).await);
    drain(&brain).await;
    assert_eq!(
        crate::activity_comparison::snapshot(&brain.lock_ledger(), DID).unwrap()["completed_slots"],
        2
    );
    let result = crate::activity_comparison::snapshot(&brain.lock_ledger(), DID).unwrap();
    if let Some(tick) = executed.filter(|_| !full) {
        assert_eq!(result["latest_movement_timing"], json!({
            "plan_id":key("act_move"), "arrive_by_lifetime_tick":103,
            "executed_lifetime_tick":tick, "missed":failed
        }));
    } else {
        assert!(result["latest_movement_timing"].is_null());
    }
    assert_eq!(result["methods"]["act_move"], if failed { 4500 } else { 5500 });
    assert_eq!(result["strategies"]["habitual"], if failed { 4950 } else { 5950 });
    let leave = result["latest"]["assessments"].as_array().unwrap().iter()
        .find(|r| r["method"] == "parcel_leave").unwrap();
    assert_eq!(leave["components"]["resource_cost"], 3333);
    assert_eq!(posts.load(Ordering::SeqCst), 0);
    server.abort();
}
#[test]
fn generated_scope_consent_receipt() {
    use proptest::prelude::*;
    use proptest::test_runner::{Config, RngAlgorithm, TestRng, TestRunner};
    let seed = std::env::var("PBT_SEED")
        .ok()
        .and_then(|v| v.parse::<u64>().ok())
        .unwrap_or(1729);
    let runs = std::env::var("PBT_CASES")
        .ok()
        .and_then(|v| v.parse::<u32>().ok())
        .unwrap_or(1000);
    println!("P-MOVPLAN-01 P-MOVPLAN-02 seed={seed} cases={runs}");
    let mut runner = TestRunner::new_with_rng(
        Config {
            cases: runs,
            failure_persistence: None,
            ..Config::default()
        },
        TestRng::from_seed(RngAlgorithm::ChaCha, &[seed.to_le_bytes(); 4].concat()),
    );
    runner
        .run(
            &(
                0u8..3,
                any::<bool>(),
                any::<bool>(),
                any::<bool>(),
                any::<bool>(),
            ),
            |(i, consent, actor, key, exact)| {
                let a = ACTIONS[i as usize];
                let mut g = grant(a, "g-1", 1, 1);
                g.visibility_consent = consent;
                prop_assert_eq!(g.projection(5).is_some(), consent);
                let mut r = receipt(&g);
                if !actor {
                    r["receipt"]["civic_did"] = json!("other");
                }
                if !key {
                    r["receipt"]["operation_key"] = json!("bad");
                }
                if !exact {
                    r["receipt"]["projection_sha256"] = json!("b".repeat(64));
                }
                let p = Plan {
                    grant: g,
                    grid: "genesis".into(),
                    civic: CIVIC.into(),
                    endpoint: "grid".into(),
                    issued: 100,
                    origin: 95,
                    travel: if a == "act_move" { 2 } else { 0 },
                    active: true,
                };
                prop_assert_eq!(
                    exact_receipt(&r, &p).is_some(),
                    consent && actor && key && exact
                );
                Ok(())
            },
        )
        .unwrap();
}

#[test]
fn actual_budget_deadline_and_clock_origin_hold() {
    use noesis_brain::activity_weighting::{compare, BlockReason, Turn};
    use noesis_brain::telos::{GoalDomain, GoalType};
    let c = Connection::open_in_memory().unwrap();
    c.execute_batch(crate::schema::LEDGER_SCHEMA).unwrap();
    crate::activity_comparison::snapshot(&c, DID).unwrap();
    let mut goals = TelosManager::default();
    let goal = goals.add_goal("deadline", GoalType::LongTerm, 0.8, GoalDomain::General, 0);
    goal.deadline_tick = Some(6);
    let id = goal.id.clone();
    let rev = goal.revision;
    c.execute(
        "INSERT INTO goal_tasks(goal_key,description,status) VALUES (?,?,'pending')",
        params![id, "private task"],
    )
    .unwrap();
    let task = c.last_insert_rowid() as u64;
    let g = grant("act_move", &id, rev, task);
    let v = view("act_move", false);
    assert!(register(&c, "genesis", CIVIC, "grid", &goals, &g, &v).unwrap());
    let mut obs = Observation {
        views: BTreeMap::from([(g.plan_id.clone(), v)]),
        receipts: vec![],
        revision: 0,
        endpoint: "grid".into(),
    };
    let candidates: Vec<_> = collect(&c, DID, &goals, &MethodHistory::default(), &obs, 5)
        .unwrap()
        .into_iter()
        .map(|(c, _)| c)
        .collect();
    assert_eq!(
        compare(
            Turn {
                tick: 5,
                ..Turn::default()
            },
            &candidates
        )
        .assessments[0]
            .result,
        Err(BlockReason::Resource)
    );
    obs.views.get_mut(&g.plan_id).unwrap()["lifetime_tick"] = json!(200);
    let candidates: Vec<_> = collect(&c, DID, &goals, &MethodHistory::default(), &obs, 1)
        .unwrap()
        .into_iter()
        .map(|(c, _)| c)
        .collect();
    assert_eq!(
        compare(
            Turn {
                tick: 1,
                ..Turn::default()
            },
            &candidates
        )
        .assessments[0]
            .result,
        Err(BlockReason::Unauthorized)
    );
}

// P-ARB-01. A subsequent outcome or idle tick must not rewrite decision-time attribution.
#[test]
fn strategy_decisions_survive_idle_ticks_and_reopen() {
    use crate::activity_comparison::{observe_with_physics, selected, snapshot};
    use noesis_brain::activity_weighting::Turn;
    use noesis_brain::telos::{GoalDomain, GoalType};
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("ledger.db");
    let c = Connection::open(&path).unwrap();
    c.execute_batch(crate::schema::LEDGER_SCHEMA).unwrap();
    snapshot(&c, DID).unwrap();
    let mut goals = TelosManager::default();
    let goal = goals.add_goal("private", GoalType::LongTerm, 0.8, GoalDomain::General, 0);
    let id = goal.id.clone();
    let rev = goal.revision;
    c.execute(
        "INSERT INTO goal_tasks(goal_key,description,status) VALUES (?,?,'pending')",
        params![id, "private task"],
    ).unwrap();
    let task = c.last_insert_rowid() as u64;
    let g = grant("act_move", &id, rev, task);
    let v = view("act_move", false);
    assert!(register(&c, "genesis", CIVIC, "grid", &goals, &g, &v).unwrap());
    let movement = Observation {
        views: BTreeMap::from([(g.plan_id.clone(), v)]),
        receipts: vec![],
        revision: 0,
        endpoint: "grid".into(),
    };
    let physics = crate::activity_grid_candidates::tests::paired_observation(&c, &goals, DID, CIVIC, task);
    let receipt = |key: &str, method: &str, outcome| VerifiedReceipt {
        id: key.into(), goal_id: id.clone(), goal_revision: rev, plan_id: key.into(),
        method: method.into(), tick: 1, arrive_by_lifetime_tick: None, outcome,
    };
    let review = format!("review:{id}:task:{task}:revision:{rev}");
    let previous = [
        receipt(&review, "review_plan", Receipt::VerifiedSuccess),
        receipt("earlier", "act_move", Receipt::VerifiedFailure),
    ];
    for tick in 1..=4 {
        let plans = if tick == 4 { (None, None) } else { (Some(&physics), Some(&movement)) };
        let result = observe_with_physics(&c, DID, "grid", Turn { tick, ..Turn::default() },
            &goals, &previous, plans).unwrap();
        if tick <= 3 {
            let latest = &result["latest"];
            assert_eq!(latest["decision_basis"], "strategy_reliability");
            assert_eq!(selected(&c, DID, tick as i64).as_deref(), latest["chosen"].as_str());
            assert!(latest["chosen"].as_str().unwrap().starts_with("physics:"));
            for a in latest["assessments"].as_array().unwrap() {
                assert_eq!(a["strategy_reliability"], if a["method"] == "act_move" { 4500 } else { 5500 });
                assert_eq!(a["raw_signals"], json!([{"value":10000,"precision":1}]));
            }
        }
    }
    drop(c);
    let reopened = Connection::open(path).unwrap();
    let data = snapshot(&reopened, DID).unwrap();
    assert_eq!(data["latest"]["decision_basis"], "none");
    let recent = data["recent_arbitrations"].as_array().unwrap();
    assert_eq!(recent.len(), 2);
    assert_eq!(recent[0]["tick"], 2);
    assert_eq!(recent[1]["tick"], 3);
    assert_eq!(snapshot(&reopened, "other").unwrap()["recent_arbitrations"], json!([]));
}

// P-HFAIL-01. Only an exact, terminal destination-capacity receipt can
// lower habitual reliability. Dispatch and recovery share one operation ID.
#[test]
fn generated_habitual_failure_receipts() {
    use crate::activity_comparison::{history, record_dispatch_receipt, snapshot};
    use noesis_brain::activity_weighting::{compare, Turn};
    use proptest::prelude::*;
    use proptest::test_runner::{Config, RngAlgorithm, TestRng, TestRunner};
    let seed = std::env::var("PBT_SEED").ok().and_then(|v| v.parse::<u64>().ok()).unwrap_or(1729);
    let cases = std::env::var("PBT_CASES").ok().and_then(|v| v.parse::<u32>().ok()).unwrap_or(1000);
    println!("P-HFAIL-01 seed={seed} cases={cases}");
    let mut runner = TestRunner::new_with_rng(
        Config { cases, failure_persistence: None, ..Config::default() },
        TestRng::from_seed(RngAlgorithm::ChaCha, &[seed.to_le_bytes(); 4].concat()),
    );
    // Keep the shrunk regression for recovery of a same-tick inactive plan.
    let cases = prop_oneof![
        1 => Just((100, 0, 1, false)),
        99 => (100u64..=LIMIT, 0u8..13, 1u8..5, any::<bool>()),
    ];
    runner.run(&cases, |(tick, fault, repeats, active)| {
        let plan = |action| Plan {
            grant: grant(action, "g-1", 1, 1), grid: "genesis".into(),
            civic: CIVIC.into(), endpoint: "grid".into(),
            issued: 100, origin: 95, travel: if action == "act_move" { 2 } else { 0 }, active,
        };
        let p = plan("act_move");
        let mut body = full_destination(&p.grant);
        body["receipt"]["executed_lifetime_tick"] = json!(tick);
        let mut invalid = body.clone();
        let r = &mut invalid["receipt"];
        match fault {
            0 => r["failure_reason"] = json!("permission_denied"),
            1 => r["failure_reason"] = json!("timeout"),
            2 => r["status"] = json!("pending"),
            3 => r["operation_key"] = json!(key("parcel_join")),
            4 => r["target"] = json!("market"),
            5 => r["projection_sha256"] = json!("b".repeat(64)),
            6 => r["civic_did"] = json!("other"),
            7 => r["executed_lifetime_tick"] = json!(99),
            8 => r["audit_event_hash"] = json!("a".repeat(64)),
            9 => r["cost_wei"] = json!("1"),
            10 => r["travel_budget_ticks"] = json!(1),
            11 => r["grid_name"] = json!("other"),
            _ => r["status"] = json!("completed"),
        }
        prop_assert!(exact_receipt(&invalid, &p).is_none());
        for action in ["parcel_join", "parcel_leave"] {
            let other = plan(action);
            prop_assert!(exact_receipt(&full_destination(&other.grant), &other).is_none());
        }
        let c = Connection::open_in_memory().unwrap();
        snapshot(&c, DID).unwrap();
        for (key, method) in [("a", "act_move"), ("b", "act_move"), ("c", "physics_check")] {
            record_dispatch_receipt(&c, DID, VerifiedReceipt {
                id: key.into(), goal_id: "g-1".into(), goal_revision: 1, plan_id: key.into(),
                method: method.into(), tick: 1, arrive_by_lifetime_tick: None, outcome: Receipt::VerifiedSuccess,
            }).unwrap();
        }
        let decide = || {
            let h = history(&c, DID).unwrap();
            let candidates = ["act_move", "physics_check"].map(|method| {
                let raw = [Signal { source: method.into(), value: Unit::ONE, precision: 1 }];
                let signals = h.calibrated_signals("g-1", method, &raw);
                Candidate {
                    id: method.into(), goal_id: "g-1".into(), priority: Unit::ONE, relevance: Unit::ONE,
                    strategy_input: h.strategy_input(method, &raw),
                    method_success: h.strategy_score("g-1", method, &signals), signals,
                    eligible_wait: 1, deadline_tick: None, resources: vec![],
                    eligibility: Eligibility { authorized: true, dependencies_ready: true,
                        cooldown_ready: true, commitments_clear: true, safe_information: false },
                }
            });
            compare(Turn::default(), &candidates)
        };
        let first = decide();
        prop_assert_eq!(first.decision_basis, "strategy_reliability");
        prop_assert_eq!(first.chosen.as_deref(), Some("act_move"));
        c.execute("INSERT INTO activity_selected_pending VALUES (?,?)", params![DID, id(&p)]).unwrap();
        for _ in 0..repeats {
            let result = exact_receipt(&body, &p);
            prop_assert!(result.is_some());
            record_dispatch_receipt(&c, DID, result.unwrap()).unwrap();
        }
        let second = decide();
        prop_assert_eq!(second.decision_basis, "strategy_reliability");
        prop_assert_eq!(second.chosen.as_deref(), Some("physics_check"));
        let result = snapshot(&c, DID).unwrap();
        prop_assert_eq!(result["completed_slots"].as_u64(), Some(4));
        prop_assert_eq!(result["methods"]["act_move"].as_u64(), Some(5355));
        prop_assert_eq!(result["strategies"]["habitual"].as_u64(), Some(5355));
        prop_assert_eq!(result["strategies"]["deliberate"].as_u64(), Some(5500));
        prop_assert!(!c.query_row("SELECT EXISTS(SELECT 1 FROM activity_selected_pending)", [], |r| r.get::<_,bool>(0)).unwrap());
        Ok(())
    }).unwrap();
}

// P-MDEAD-01. Grid execution time, never polling time, decides timeliness.
#[test]
fn movement_deadline_reopen_and_scope() {
    use crate::activity_comparison::{record_dispatch_receipt, snapshot};
    use noesis_brain::telos::{GoalDomain, GoalType};
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("ledger.db");
    let c = Connection::open(&path).unwrap();
    c.execute_batch(crate::schema::LEDGER_SCHEMA).unwrap();
    snapshot(&c, DID).unwrap();
    let mut goals = TelosManager::default();
    let goal = goals.add_goal("delivery", GoalType::LongTerm, 0.8, GoalDomain::General, 0);
    goal.deadline_tick = Some(8);
    let id = goal.id.clone();
    let rev = goal.revision;
    c.execute("INSERT INTO goal_tasks(goal_key,description,status) VALUES (?,?,'pending')",
              params![id, "private task"]).unwrap();
    let task = c.last_insert_rowid() as u64;
    let v = view("act_move", false); // lifetime 100, clock 5, travel 2, hard deadline 103
    let parse = |action: &str, by: Value| {
        let mut raw = json!(grant(action, &id, rev, task));
        raw["arrive_by_lifetime_tick"] = by;
        parse_grant(&serde_json::to_vec(&raw).unwrap())
    };
    let g = parse("act_move", json!(103)).expect("valid deadline");
    for invalid in [Value::Null, json!(true), json!("103"), json!(1.5), json!(-1), json!(0), json!(LIMIT + 1)] {
        assert!(!parse("act_move", invalid).is_some_and(|g| g.valid()));
    }
    for action in ["parcel_join", "parcel_leave"] {
        assert!(!parse(action, json!(103)).is_some_and(|g| g.valid()));
    }
    for bad in [99, 100, 101, 104] {
        let invalid = parse("act_move", json!(bad)).unwrap();
        assert!(!register(&c, "genesis", CIVIC, "grid", &goals, &invalid, &v).unwrap());
    }
    assert!(register(&c, "genesis", CIVIC, "grid", &goals, &g, &v).unwrap());
    let other = parse("act_move", json!(102)).unwrap();
    assert!(!register(&c, "genesis", CIVIC, "grid", &goals, &other, &v).unwrap());
    let mut later = v.clone();
    later["lifetime_tick"] = json!(103);
    later["clock_tick"] = json!(8);
    assert!(!register(&c, "genesis", CIVIC, "grid", &goals, &g, &later).unwrap());
    let p = plans(&c, DID).unwrap().remove(0);
    let mut r = receipt(&g);
    r["receipt"]["executed_lifetime_tick"] = json!(104);
    record_dispatch_receipt(&c, DID, exact_receipt(&r, &p).unwrap()).unwrap();
    drop(c);
    let c = Connection::open(&path).unwrap();
    record_dispatch_receipt(&c, DID, exact_receipt(&r, &p).unwrap()).unwrap();
    let saved = snapshot(&c, DID).unwrap();
    assert_eq!(saved["completed_slots"], 1);
    assert_eq!(saved["strategies"]["habitual"], 4500);
    assert_eq!(saved["latest_movement_timing"], json!({
        "plan_id":g.plan_id, "arrive_by_lifetime_tick":103,
        "executed_lifetime_tick":104, "missed":true
    }));
    assert!(snapshot(&c, "other").unwrap()["latest_movement_timing"].is_null());
}

// P-MDEAD-01. Equal timestamps are on time. No unconfirmed or duplicate learning.
#[test]
fn generated_deadline_sequences() {
    use crate::activity_comparison::{record_dispatch_receipt, snapshot};
    use proptest::prelude::*;
    use proptest::test_runner::{Config, RngAlgorithm, TestRng, TestRunner};
    let seed = std::env::var("PBT_SEED").ok().and_then(|v| v.parse::<u64>().ok()).unwrap_or(1729);
    let cases = std::env::var("PBT_CASES").ok().and_then(|v| v.parse::<u32>().ok()).unwrap_or(1000);
    println!("P-MDEAD-01 seed={seed} cases={cases}");
    let mut runner = TestRunner::new_with_rng(
        Config { cases, failure_persistence: None, ..Config::default() },
        TestRng::from_seed(RngAlgorithm::ChaCha, &[seed.to_le_bytes(); 4].concat()),
    );
    let cases = prop_oneof![
        1 => Just((102, 0, 1, false)),
        99 => (102u64..LIMIT, -1i8..=1, 1u8..5, any::<bool>()),
    ];
    runner.run(&cases, |(by, delta, repeats, active)| {
        let mut raw = json!(grant("act_move", "g-1", 1, 1));
        raw["arrive_by_lifetime_tick"] = json!(by);
        let mut p = Plan {
            grant: parse_grant(&serde_json::to_vec(&raw).unwrap()).unwrap(),
            grid: "genesis".into(), civic: CIVIC.into(), endpoint: "grid".into(),
            issued: 100, origin: 95, travel: 2, active,
        };
        let tick = by.checked_add_signed(i64::from(delta)).unwrap();
        let mut r = receipt(&p.grant);
        r["receipt"]["executed_lifetime_tick"] = json!(tick);
        let mut invalid = r.clone();
        invalid["receipt"]["status"] = json!("pending");
        prop_assert!(exact_receipt(&invalid, &p).is_none());
        let c = Connection::open_in_memory().unwrap();
        snapshot(&c, DID).unwrap();
        for _ in 0..repeats {
            record_dispatch_receipt(&c, DID, exact_receipt(&r, &p).unwrap()).unwrap();
        }
        let s = snapshot(&c, DID).unwrap();
        prop_assert_eq!(s["completed_slots"].as_u64(), Some(1));
        prop_assert_eq!(s["strategies"]["habitual"].as_u64(), Some(if delta > 0 { 4500 } else { 5500 }));
        prop_assert_eq!(s["latest_movement_timing"]["missed"].as_bool(), Some(delta > 0));
        prop_assert_eq!(s["latest_movement_timing"]["executed_lifetime_tick"].as_u64(), Some(tick));
        p.grant.arrive_by_lifetime_tick = Some(101);
        prop_assert!(exact_receipt(&r, &p).is_none());
        Ok(())
    }).unwrap();
}
