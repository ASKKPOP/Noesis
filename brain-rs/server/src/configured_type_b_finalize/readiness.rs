use super::*;
use crate::{
    autonomy::Change,
    brain::{LlmSettings, Provider, Settings},
    grid::TokenManager,
};
use axum::{
    body::{to_bytes, Body},
    extract::Request as HttpRequest,
    http::StatusCode,
    response::IntoResponse,
};
use std::sync::Mutex;
use tower::ServiceExt;
const DID: &str = "did:noesis:nous:finalization-fixture";
const ME: &str = "did:civic:noesis:genesis:nous:sponsor";
const ID: &str = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const TYPE_B: &str = "did:noesis:nous:typeb:bbbbbbbbbbbbbbbb";
const MATURITY: u64 = 20160;
fn card() -> Card {
    let decision = Decision {
        request_id: ID.into(),
        type_b_did: TYPE_B.into(),
        sponsor_civic_did: ME.into(),
        portal_approval_id: "11111111-1111-4111-8111-111111111111".into(),
        brain_key_sha256: "c".repeat(64),
        pq_key_sha256: None,
        filed_lifetime_tick: 1,
        eligible_lifetime_tick: MATURITY + 1,
        approval_lifetime_tick: MATURITY + 1,
        bond_amount_wei: "50".into(),
    };
    let approval_sha256 = hash(&serde_json::to_string(&decision).unwrap());
    Card {
        decision,
        approval_sha256,
    }
}
fn bond() -> serde_json::Value {
    json!(card())
}
fn evidence(now: u64) -> serde_json::Value {
    let b = card();
    json!({"receipt":{"finalization_cas_version":1,"grid_name":"genesis","sponsor_civic_did":ME,"operation_key":b.key(),"request_id":ID,"type_b_did":TYPE_B,"portal_approval_id":b.decision.portal_approval_id,"approval_sha256":b.approval_sha256,"finalized_lifetime_tick":now,"status":"sponsored"}})
}
fn open(path: &std::path::Path, host: &str) -> Arc<Brain> {
    let b = Arc::new(
        Brain::open_automatic(&Settings {
            yaml: "identity: {name: Fixture finalization}".into(),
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
    assert!(b
        .grid
        .set(Arc::new(GridLink::new(
            host,
            Arc::new(TokenManager::test_identity(DID, ME))
        )))
        .is_ok());
    b
}
fn pause(b: &Brain, paused: bool, revision: u64) {
    assert!(b.autonomy.change(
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
async fn status(b: Arc<Brain>) -> serde_json::Value {
    let router = crate::http::router(Arc::new(crate::http::App {
        brain: b,
        secret: "fixture-secret".into(),
        streaming: Default::default(),
        cohere: crate::transcribe::Cohere::from_env(&|_| None),
    }));
    let req = |secret: &str| {
        HttpRequest::builder()
            .uri("/local/autonomy")
            .header("X-Brain-Secret", secret)
            .body(Body::empty())
            .unwrap()
    };
    assert_eq!(
        router.clone().oneshot(req("bad")).await.unwrap().status(),
        401
    );
    let r = router.oneshot(req("fixture-secret")).await.unwrap();
    assert_eq!(r.status(), 200);
    serde_json::from_slice(&to_bytes(r.into_body(), 200000).await.unwrap()).unwrap()
}
#[derive(Default)]
struct State {
    posts: usize,
    settled: Option<u64>,
    now: u64,
}
async fn run(case: &str) {
    let path = tempfile::tempdir().unwrap();
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let host = format!("http://{}", listener.local_addr().unwrap());
    let mut brain = open(path.path(), &host);
    let state = Arc::new(Mutex::new(State {
        now: if case == "expiry" {
            MATURITY
        } else if case == "no-applicable-deadline" {
            1_000_000_000_000
        } else {
            MATURITY + 1
        },
        ..Default::default()
    }));
    let calls = state.clone();
    let mode = case.to_owned();
    let app=axum::Router::new().fallback(move|request:HttpRequest|{let calls=calls.clone();let mode=mode.clone();async move{
            assert!(request.headers().contains_key("authorization"));
            let path=request.uri().path().to_owned();let query=request.uri().query().unwrap_or("").to_owned();
            let method=request.method().clone();let bytes=to_bytes(request.into_body(),10000).await.unwrap();
            let mut c=calls.lock().unwrap();
            if method==axum::http::Method::GET{
                assert_eq!(path,MINE);assert!(query.contains("finalization_cas=1"));
                if mode=="wrong-role" || mode=="unavailable" || mode=="alert-delivery" {return (if mode=="wrong-role"{StatusCode::FORBIDDEN}else{StatusCode::SERVICE_UNAVAILABLE},"{}".to_owned()).into_response();}
                if query.contains("receipt_operation_key="){
                    assert!(query.contains(&card().key()));
                    return match c.settled {Some(n)=>(StatusCode::OK,evidence(n).to_string()),None=>(StatusCode::NOT_FOUND,r#"{"error":"finalization_receipt_not_found"}"#.into())}.into_response()
                }
                let bonds=if c.settled.is_some(){vec![]}else{vec![bond()]};
                return (StatusCode::OK,json!({"finalization_cas_version":1,"sponsor_civic_did":ME,"lifetime_tick":c.now,"count":bonds.len(),"decisions":bonds}).to_string()).into_response();
            }
            assert_eq!(path,format!("/api/v1/registry/type-b/sponsor/{ID}/finalize"));
            assert_eq!(serde_json::from_slice::<serde_json::Value>(&bytes).unwrap(),json!({"finalization_cas_version":1,"operation_key":card().key(),"expected_approval_sha256":card().approval_sha256}));
            assert!(c.settled.is_none());c.posts+=1;
            if (mode=="retry" || mode=="rollback") && c.posts==1{return (StatusCode::SERVICE_UNAVAILABLE,"{}".to_owned()).into_response()}
            c.settled=Some(c.now);
            if mode=="restart" || mode=="reconciliation"{return (StatusCode::CREATED,"{}".to_owned()).into_response()}
            (StatusCode::CREATED,evidence(c.now).to_string()).into_response()
        }});
    let server = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    brain.economic_inflight.store(true, Ordering::SeqCst);
    if case == "pause" {
        pause(&brain, true, brain.autonomy.started().unwrap());
        assert!(brain.start_configured_type_b_finalize(100).is_none());
        assert_eq!(state.lock().unwrap().posts, 0);
        assert!(status(brain.clone()).await["paused"]
            .as_bool()
            .unwrap_or(false));
    } else {
        brain
            .start_configured_type_b_finalize(100)
            .unwrap()
            .await
            .unwrap();
        let blocked = ["wrong-role", "unavailable", "alert-delivery", "expiry"].contains(&case);
        assert_eq!(state.lock().unwrap().posts, usize::from(!blocked));
        if blocked {
            assert!(status(brain.clone())
                .await
                .to_string()
                .contains("registry_type_b_finalize"));
        } else {
            if ["restart", "retry", "rollback", "reconciliation"].contains(&case) {
                if case == "rollback" {
                    pause(&brain, true, brain.autonomy.started().unwrap());
                    assert!(brain.start_configured_type_b_finalize(110).is_none());
                }
                if case == "restart" || case == "rollback" {
                    drop(brain);
                    brain = open(path.path(), &host);
                }
                if case == "rollback" {
                    let revision = status(brain.clone()).await["revision"].as_u64().unwrap();
                    pause(&brain, false, revision);
                }
                state.lock().unwrap().now += COOLDOWN;
                brain
                    .start_configured_type_b_finalize(160)
                    .unwrap()
                    .await
                    .unwrap();
                assert_eq!(
                    state.lock().unwrap().posts,
                    if case == "retry" || case == "rollback" {
                        2
                    } else {
                        1
                    }
                );
            }
            let alerts = serde_json::to_string(&brain.duty_alerts().unwrap()).unwrap();
            assert!(alerts.contains("registry_type_b_finalize") && alerts.contains("recovered"));
        }
    }
    server.abort();
    println!("NOESIS_STAGE0_FIXTURE_PASS registry_type_b_finalize {case}");
}
macro_rules! fixture {
    ($name:ident,$case:literal) => {
        #[tokio::test]
        async fn $name() {
            run($case).await;
        }
    };
}
fixture!(eligible, "eligible");
fixture!(wrong_role, "wrong-role");
fixture!(unavailable, "unavailable");
fixture!(pause_case, "pause");
fixture!(restart, "restart");
fixture!(retry, "retry");
fixture!(rollback, "rollback");
fixture!(alert, "alert-delivery");
fixture!(expiry, "expiry");
fixture!(reconciliation, "reconciliation");
fixture!(deadline, "no-applicable-deadline");

// P-RSTYPEBFINAL-01
#[test]
fn generated_finalize() {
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
    println!("P-RSTYPEBFINAL-01 seed={seed} cases={runs}");
    let mut runner = TestRunner::new_with_rng(
        Config {
            cases: runs,
            failure_persistence: None,
            ..Default::default()
        },
        TestRng::from_seed(RngAlgorithm::ChaCha, &[seed.to_le_bytes(); 4].concat()),
    );
    runner
        .run(
            &(0u64..40322, any::<bool>(), any::<bool>()),
            |(now, actor, source)| {
                let mut c = card();
                if !source {
                    c.approval_sha256 = "a".repeat(64);
                }
                let v = json!(Snapshot {
                    finalization_cas_version: 1,
                    sponsor_civic_did: if actor { ME } else { "other" }.into(),
                    lifetime_tick: now,
                    decisions: vec![c],
                    count: 1
                });
                prop_assert_eq!(
                    snapshot(&v.to_string(), ME).is_some(),
                    now > MATURITY && actor && source
                );
                prop_assert_eq!(
                    receipt(
                        &evidence(now).to_string(),
                        "genesis",
                        ME,
                        &card(),
                        MATURITY + 1
                    ),
                    now > MATURITY
                );
                prop_assert!(!receipt(
                    &evidence(now).to_string(),
                    "other-grid",
                    ME,
                    &card(),
                    MATURITY + 1
                ));
                Ok(())
            },
        )
        .unwrap();
}
