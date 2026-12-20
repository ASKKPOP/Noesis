//! Actual configured scheduler and Grid transport fixtures for P-RUSTDUTY-02 and P-RUSTDUTY-03.
use super::*;
use crate::{
    autonomy::Change,
    brain::{LlmSettings, Provider, Settings},
    grid::TokenManager,
};
use axum::{
    body::{to_bytes, Body},
    extract::Request as HttpRequest,
    response::IntoResponse,
};
use serde_json::{json, Value};
use std::sync::Mutex;
use tower::ServiceExt;

const DID: &str = "did:noesis:nous:duty-readiness";
const ME: &str = "did:civic:noesis:genesis:nous:duty";
const OTHER: &str = "did:civic:noesis:genesis:nous:other";
const DUE: &str = "823b1e76-1830-487b-8cdd-000000000001";
const IOU: &str = "iou:17";

#[derive(Clone, Copy, PartialEq, Eq)]
enum Case {
    Eligible,
    WrongRole,
    Unavailable,
    Pause,
    Restart,
    Retry,
    Rollback,
    Alert,
    Expiry,
    Reconcile,
    Deadline,
    ReceiptAbsent,
    ReceiptMismatch,
}
#[derive(Default)]
struct Calls {
    reads: usize,
    posted_at: Vec<usize>,
    settled: bool,
}

fn open_brain(path: &std::path::Path, host: &str) -> Arc<Brain> {
    let brain = Arc::new(
        Brain::open_automatic(&Settings {
            yaml: "identity: {name: Fixture duty}".into(),
            did: DID.into(),
            grid_name: "genesis".into(),
            location: "Here".into(),
            data_dir: Some(path.into()),
            llm: LlmSettings {
                provider: Provider::Ollama { host: host.into() },
                model: "never-call-model".into(),
            },
        })
        .unwrap(),
    );
    assert!(brain
        .grid
        .set(Arc::new(GridLink::new(
            host,
            Arc::new(TokenManager::test_identity(DID, ME))
        )))
        .is_ok());
    brain
}

fn pause(brain: &Brain, paused: bool, revision: u64) {
    assert!(brain.autonomy.change(
        Change {
            did: DID.into(),
            revision,
            mode: None,
            paused: Some(paused),
            approve: None,
            decline: None
        },
        1
    ));
}

async fn alerts_http(brain: Arc<Brain>) -> Value {
    let router = crate::http::router(Arc::new(crate::http::App {
        brain,
        secret: "fixture-owner-secret".into(),
        streaming: Default::default(),
        cohere: crate::transcribe::Cohere::from_env(&|_| None),
    }));
    let request = |secret: &str| {
        HttpRequest::builder()
            .uri("/local/autonomy")
            .header("X-Brain-Secret", secret)
            .body(Body::empty())
            .unwrap()
    };
    assert_eq!(
        router
            .clone()
            .oneshot(request("bad"))
            .await
            .unwrap()
            .status()
            .as_u16(),
        401
    );
    let response = router
        .oneshot(request("fixture-owner-secret"))
        .await
        .unwrap();
    assert_eq!(response.status().as_u16(), 200);
    serde_json::from_slice(&to_bytes(response.into_body(), 200000).await.unwrap()).unwrap()
}

async fn run(iou: bool, case: Case) {
    let path = tempfile::tempdir().unwrap();
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let host = format!("http://{}", listener.local_addr().unwrap());
    let brain = open_brain(path.path(), &host);
    let brain_slot = Arc::new(Mutex::new(brain.clone()));
    let calls = Arc::new(Mutex::new(Calls::default()));
    let app = {
        let slot = brain_slot.clone();
        let calls = calls.clone();
        axum::Router::new().fallback(move |request: HttpRequest| {
            let (slot, calls) = (slot.clone(), calls.clone());
            async move {
                let path = request.uri().path().to_owned();
                let query = request.uri().query().unwrap_or("").to_owned();
                assert!(request.headers().get("authorization").is_some_and(|h| h.to_str().unwrap().starts_with("Bearer ")));
                let method = request.method().clone();
                let body = to_bytes(request.into_body(), 10000).await.unwrap();
                let mut c = calls.lock().unwrap();
                if method == axum::http::Method::GET {
                    c.reads += 1;
                    let value = match path.as_str() {
                        "/api/v1/civic/account" => {
                            if case == Case::Unavailable || case == Case::Alert { return (axum::http::StatusCode::SERVICE_UNAVAILABLE, "{}".to_owned()).into_response(); }
                            json!({"civic_did":if case==Case::WrongRole {OTHER}else{ME},"balance_wei":if c.settled {"0"} else {"80"}})
                        }
                        "/api/v1/civic/credit" => json!({"civic_did":ME,"credit_balance":"0"}),
                        "/api/v1/civic/dues" => {
                            assert_eq!(query,"obligation_cas=1");
                            let dues = if iou { vec![] } else { vec![json!({"due_id":DUE,"status":if c.settled {"paid"} else {"assessed"},"period":"first","amount_wei":"80","amount_credit":"1","due_tick":10,"paid_in":if c.settled {Some("wei")} else {None}})] };
                            let lifetime = if case==Case::Expiry {11} else if case==Case::Deadline {10} else {5};
                            json!({"count":dues.len(),"dues":dues,"standing":"met","lifetime_tick":lifetime,"obligation_cas_version":1,"civic_did":ME})
                        }
                        "/api/v1/civic/ious" => {
                            if query.contains("receipt_iou_id=") {
                                assert!(iou && c.settled);
                                assert!(query.contains("obligation_cas=1") && (query.contains("receipt_iou_id=iou%3A17") || query.contains("receipt_iou_id=iou:17")));
                                if case==Case::ReceiptAbsent {return (axum::http::StatusCode::NOT_FOUND,r#"{"error":"iou_receipt_not_found"}"#.to_owned()).into_response();}
                                let amount=if case==Case::ReceiptMismatch {"81"}else{"80"};
                                return (axum::http::StatusCode::OK,json!({"obligation_cas_version":1,"civic_did":ME,"iou_id":IOU,"counterparty_civic_did":OTHER,"amount_wei":amount,"paid_tick":6,"paid":true}).to_string()).into_response();
                            }
                            assert_eq!(query,"obligation_cas=1");
                            if matches!(case, Case::Pause|Case::Rollback) && c.reads == 4 {
                                let brain = slot.lock().unwrap().clone();
                                let revision = brain.autonomy.started().unwrap();
                                pause(&brain,true,revision);
                                if case==Case::Rollback { pause(&brain,false,revision+1); }
                            }
                            let debt = if iou && !c.settled { vec![json!({"iou_id":IOU,"counterparty_civic_did":OTHER,"amount_wei":"80","created_tick":1})] } else { vec![] };
                            json!({"i_owe":debt,"owed_to_me":[],"obligation_cas_version":1,"civic_did":ME})
                        }
                        _ => panic!("unexpected route {path}"),
                    };
                    return (axum::http::StatusCode::OK,value.to_string()).into_response();
                }
                assert_eq!(method, axum::http::Method::POST);
                let expected = if iou { format!("/api/v1/civic/ious/{IOU}/pay") } else { format!("/api/v1/civic/dues/{DUE}/pay") }; // percent-encoded colon may appear in raw URI
                assert_eq!(path.replace("%3A", ":"),expected);
                assert!(!c.settled);
                assert!(c.reads >= c.posted_at.last().copied().unwrap_or(0)+4);
                let reads=c.reads; c.posted_at.push(reads);
                let payload:Value=serde_json::from_slice(&body).unwrap();
                let expected = if iou { json!({"expected_amount":"80","expected_civic_did":ME,"expected_counterparty":OTHER,"obligation_cas_version":1}) } else {json!({"method":"wei","expected_amount":"80","expected_civic_did":ME,"obligation_cas_version":1})};
                assert_eq!(payload,expected);
                if case==Case::Retry && c.posted_at.len()==1 { return (axum::http::StatusCode::SERVICE_UNAVAILABLE,"{}".to_owned()).into_response(); }
                c.settled=true;
                let receipt = if matches!(case, Case::Restart|Case::Reconcile|Case::ReceiptAbsent|Case::ReceiptMismatch) {json!({"ok":true})} else if iou {json!({"paid":true,"iou_id":IOU,"amount_wei":80,"obligation_cas_version":1,"civic_did":ME,"counterparty_civic_did":OTHER})} else {json!({"ok":true,"paid_in":"wei","due_id":DUE,"amount":"80","obligation_cas_version":1,"civic_did":ME})};
                (axum::http::StatusCode::OK,receipt.to_string()).into_response()
            }
        })
    };
    let server = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    brain
        .start_configured_obligations(100)
        .unwrap()
        .await
        .unwrap();
    let operation = if iou { "iou_pay" } else { "dues_pay" };
    let no_write = matches!(
        case,
        Case::WrongRole | Case::Unavailable | Case::Pause | Case::Rollback | Case::Alert
    ) || (!iou && case == Case::Expiry);
    assert_eq!(
        calls.lock().unwrap().posted_at.len(),
        usize::from(!no_write)
    );
    assert!(brain.start_configured_obligations(101).is_none());
    let alert_state = |brain: &Brain, state: &str| {
        brain
            .duty_alerts()
            .unwrap()
            .iter()
            .any(|row| row.operation == operation && row.state == state)
    };
    match case {
        Case::WrongRole | Case::Unavailable | Case::Alert => {
            assert!(alert_state(&brain, "unavailable"))
        }
        Case::Pause | Case::Rollback => assert!(alert_state(&brain, "paused")),
        Case::Expiry if !iou => assert!(alert_state(&brain, "expired")),
        Case::Restart
        | Case::Retry
        | Case::Reconcile
        | Case::ReceiptAbsent
        | Case::ReceiptMismatch => assert!(alert_state(&brain, "uncertain")),
        _ => assert!(alert_state(&brain, "recovered")),
    }
    if case == Case::Alert {
        let snapshot = alerts_http(brain.clone()).await;
        let rows = snapshot["duty_alerts"].as_array().unwrap();
        assert!(rows
            .iter()
            .any(|r| r["operation"] == operation && r["state"] == "unavailable"));
        assert!(!snapshot["duty_alerts"].to_string().contains(OTHER));
    }
    if case == Case::Deadline {
        let rows = brain.duty_alerts().unwrap();
        let row = rows
            .iter()
            .find(|r| r.operation == operation && r.state == "recovered")
            .unwrap();
        assert_eq!(
            row.deadline_tick.as_deref(),
            if iou { None } else { Some("10") }
        );
    }
    if matches!(
        case,
        Case::Restart
            | Case::Reconcile
            | Case::Retry
            | Case::Rollback
            | Case::ReceiptAbsent
            | Case::ReceiptMismatch
    ) {
        let brain = if case == Case::Restart {
            let reopened = open_brain(path.path(), &host);
            assert!(alert_state(&reopened, "uncertain"));
            *brain_slot.lock().unwrap() = reopened.clone();
            reopened
        } else {
            brain
        };
        brain
            .start_configured_obligations(200)
            .unwrap()
            .await
            .unwrap();
        assert_eq!(
            calls.lock().unwrap().posted_at.len(),
            if case == Case::Retry { 2 } else { 1 }
        );
        if matches!(case, Case::ReceiptAbsent | Case::ReceiptMismatch) {
            assert!(alert_state(&brain, "uncertain"));
            assert_eq!(brain.pending_iou_bindings().unwrap().len(), 1);
        } else {
            assert!(alert_state(&brain, "recovered"));
        }
    }
    server.abort();
}

macro_rules! fixture {
    ($name:ident,$iou:expr,$case:ident,$label:literal) => {
        #[tokio::test]
        async fn $name() {
            run($iou, Case::$case).await;
            println!(
                "NOESIS_STAGE0_FIXTURE_PASS {} {}",
                if $iou { "iou_pay" } else { "dues_pay" },
                $label
            );
        }
    };
}
fixture!(dues_eligible, false, Eligible, "eligible");
fixture!(dues_wrong_role, false, WrongRole, "wrong-role");
fixture!(dues_unavailable, false, Unavailable, "unavailable");
fixture!(dues_pause, false, Pause, "pause");
fixture!(dues_restart, false, Restart, "restart");
fixture!(dues_retry, false, Retry, "retry");
fixture!(dues_rollback, false, Rollback, "rollback");
fixture!(dues_alert, false, Alert, "alert-delivery");
fixture!(dues_expiry, false, Expiry, "expiry");
fixture!(dues_reconciliation, false, Reconcile, "reconciliation");
fixture!(dues_deadline, false, Deadline, "near-deadline");
fixture!(iou_eligible, true, Eligible, "eligible");
fixture!(iou_wrong_role, true, WrongRole, "wrong-role");
fixture!(iou_unavailable, true, Unavailable, "unavailable");
fixture!(iou_pause, true, Pause, "pause");
fixture!(iou_restart, true, Restart, "restart");
fixture!(iou_retry, true, Retry, "retry");
fixture!(iou_rollback, true, Rollback, "rollback");
fixture!(iou_alert, true, Alert, "alert-delivery");
fixture!(iou_expiry, true, Expiry, "expiry");
fixture!(iou_reconciliation, true, Reconcile, "reconciliation");
fixture!(iou_deadline, true, Deadline, "no-applicable-deadline");

#[test]
fn p_rustduty_02_03_fixed_alert_projection_and_receipt_state() {
    use proptest::{
        prelude::*,
        test_runner::{Config, RngAlgorithm, TestRng, TestRunner},
    };
    let seed = std::env::var("PBT_SEED")
        .ok()
        .and_then(|s| s.parse::<u64>().ok())
        .unwrap_or(173);
    let cases = std::env::var("PBT_CASES")
        .ok()
        .and_then(|s| s.parse::<u32>().ok())
        .unwrap_or(10000);
    eprintln!("P-RUSTDUTY-02 and P-RUSTDUTY-03 seed={seed} cases={cases}");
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
    let brain = Brain::open_automatic(&Settings {
        yaml: "identity: {name: Alert fixture}".into(),
        did: DID.into(),
        grid_name: "genesis".into(),
        location: "Here".into(),
        data_dir: None,
        llm: LlmSettings {
            provider: Provider::Ollama {
                host: "http://127.0.0.1:9".into(),
            },
            model: "never-use".into(),
        },
    })
    .unwrap();
    let initial_memory_count: i64 = brain
        .with_memory(|conn| conn.query_row("SELECT COUNT(*) FROM memories", [], |r| r.get(0)))
        .unwrap();
    runner
        .run(
            &(
                0u8..4,
                any::<bool>(),
                any::<bool>(),
                any::<bool>(),
                any::<u32>(),
                "[a-zA-Z0-9_-]{4,20}",
            ),
            |(op, ack, current, valid_deadline, tick, private)| {
                let operation = [
                    DutyOperation::Dues,
                    DutyOperation::Iou,
                    DutyOperation::BallotCommit,
                    DutyOperation::BallotReveal,
                ][op as usize];
                let subject = format!("PRIVATE_SUBJECT_{private}");
                let raw_deadline = if valid_deadline {
                    tick.to_string()
                } else {
                    format!("PRIVATE_DEADLINE_{private}")
                };
                let state = DutyState::receipt(ack, current);
                brain.duty_alert(
                    operation,
                    state,
                    Some(&subject),
                    Some(&raw_deadline),
                    i64::from(tick),
                );
                let rows = brain.duty_alerts().unwrap();
                prop_assert_eq!(rows.len(), 1);
                prop_assert_eq!(&rows[0].operation, operation.name());
                prop_assert_eq!(
                    rows[0].state.as_str(),
                    if ack {
                        "recovered"
                    } else if current {
                        "uncertain"
                    } else {
                        "paused"
                    }
                );
                prop_assert_eq!(
                    rows[0].deadline_tick.as_deref(),
                    if valid_deadline {
                        Some(raw_deadline.as_str())
                    } else {
                        None
                    }
                );
                let projected = serde_json::to_string(&rows).unwrap();
                prop_assert!(
                    !projected.contains(&subject) && !projected.contains("PRIVATE_DEADLINE")
                );
                let memory_count: i64 = brain
                    .with_memory(|conn| {
                        conn.query_row("SELECT COUNT(*) FROM memories", [], |r| r.get(0))
                    })
                    .unwrap();
                prop_assert_eq!(initial_memory_count, memory_count);
                brain
                    .with_memory(|conn| conn.execute("DELETE FROM local_duty_alerts", []))
                    .unwrap();
                Ok(())
            },
        )
        .unwrap();
}

#[tokio::test]
async fn p_rustduty_04_absence_or_mismatched_receipt_does_not_recover() {
    run(true, Case::ReceiptAbsent).await;
    run(true, Case::ReceiptMismatch).await;
}

#[test]
fn p_rustduty_04_generated_exact_iou_receipt_binding() {
    use proptest::{
        prelude::*,
        test_runner::{Config, RngAlgorithm, TestRng, TestRunner},
    };
    let seed = std::env::var("PBT_SEED")
        .ok()
        .and_then(|v| v.parse::<u64>().ok())
        .unwrap_or(173);
    let cases = std::env::var("PBT_CASES")
        .ok()
        .and_then(|v| v.parse::<u32>().ok())
        .unwrap_or(10000);
    eprintln!("P-RUSTDUTY-04 seed={seed} cases={cases}");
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
    runner.run(&(1u64..100000000,0u64..10000000,0u8..11),|(amount,tick,fault)|{
        let binding=PendingIouReceipt{id:IOU.into(),amount:amount.to_string(),counterparty:OTHER.into()};
        let mut receipt=json!({"obligation_cas_version":1,"civic_did":ME,"iou_id":IOU,"counterparty_civic_did":OTHER,
            "amount_wei":amount.to_string(),"paid_tick":tick,"paid":true});
        let status=if fault==1{404}else{200};
        match fault {2=>receipt["civic_did"]=json!(OTHER),3=>receipt["iou_id"]=json!("iou:0"),4=>receipt["counterparty_civic_did"]=json!(ME),
            5=>receipt["amount_wei"]=json!((amount+1).to_string()),6=>receipt["amount_wei"]=json!(amount),7=>receipt["paid"]=json!(false),
            8=>receipt["paid_tick"]=json!(-1),9=>receipt["obligation_cas_version"]=json!(2),10=>receipt["extra"]=json!(true),_=>{}}
        prop_assert_eq!(binding.reconciled(ME,status,&receipt.to_string()),fault==0);
        Ok(())
    }).unwrap();
}

#[test]
fn p_rustduty_04_pending_changed_debt_does_not_block_other_debt() {
    use proptest::prelude::*;
    use proptest::test_runner::{Config, RngAlgorithm, TestRng, TestRunner};
    let seed = std::env::var("PBT_SEED").ok().and_then(|s| s.parse::<u64>().ok()).unwrap_or(1729);
    let cases = std::env::var("PBT_CASES").ok().and_then(|s| s.parse::<u32>().ok()).unwrap_or(10000);
    eprintln!("P-RUSTDUTY-04 keyed selection seed={seed} cases={cases}");
    let mut bytes = [0; 32];
    bytes[..8].copy_from_slice(&seed.to_le_bytes());
    let mut runner = TestRunner::new_with_rng(Config { cases, failure_persistence: None, ..Config::default() }, TestRng::from_seed(RngAlgorithm::ChaCha, &bytes));
    runner.run(&(1u64..1000, 1u64..1000, any::<bool>()), |(initial, other, changed)| {
        let account = json!({"civic_did":ME,"balance_wei":"5000"}).to_string();
        let credit = json!({"civic_did":ME,"credit_balance":"0"}).to_string();
        let dues = json!({"civic_did":ME,"dues":[],"count":0,"standing":"met","lifetime_tick":5,"obligation_cas_version":1}).to_string();
        let ious = json!({"civic_did":ME,"i_owe":[{"iou_id":IOU,"counterparty_civic_did":OTHER,"amount_wei":initial + u64::from(changed),"created_tick":1},{"iou_id":"iou:18","counterparty_civic_did":OTHER,"amount_wei":other,"created_tick":2}],"owed_to_me":[],"obligation_cas_version":1}).to_string();
        fn auth(body: &str) -> AuthenticatedResponse<'_> { AuthenticatedResponse { civic_did: ME, status: 200, body } }
        let pending = PendingIouReceipt { id: IOU.into(), amount: initial.to_string(), counterparty: OTHER.into() };
        let (payment, _) = assess_configured_obligations(ME, Responses { account: auth(&account), credit: auth(&credit), dues: auth(&dues), ious: auth(&ious) }, &[pending]).unwrap();
        let selected = payment.unwrap();
        prop_assert!(matches!(selected.candidate(), Candidate::Iou { id, .. } if id == if changed { "iou:18" } else { IOU }), "selected wrong debt");
        Ok(())
    }).unwrap();
}
