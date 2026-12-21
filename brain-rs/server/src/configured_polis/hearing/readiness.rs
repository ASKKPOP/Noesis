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
use std::{path::Path, sync::Mutex};
use tower::ServiceExt;
const DID: &str = "did:noesis:nous:hearing-fixture";
const CIVIC: &str = "did:civic:noesis:genesis:hearing-fixture";
const BILL: &str = "11111111-1111-4111-8111-111111111111";
const SESSION: &str = "44444444-4444-4444-8444-444444444444";
const PROPOSAL_ID: &str = "33333333-3333-4333-8333-333333333333";
fn proposal(kind: &str) -> Proposal {
    let bill = Bill {
        bill_id: BILL.into(),
        grid_name: "genesis".into(),
        author_civic_did_hash: sha(CIVIC),
        title: "Open deck".into(),
        title_hash: sha("Open deck"),
        body_text: r#"{"action":"open_deck","deck":2}"#.into(),
        body_hash: sha(r#"{"action":"open_deck","deck":2}"#),
        category: "zoning".into(),
        created_at_tick: 5,
    };
    let candidate = Candidate {
        session_id: SESSION.into(),
        bill_sha256: sha(&serde_json::to_string(&bill).unwrap()),
        bill,
        opened_tick: 10,
        deadline_tick: 20,
        closed_tick: (kind == "proposal").then_some(21),
    };
    Proposal {
        hearing_sha256: sha(&serde_json::to_string(&candidate).unwrap()),
        candidate,
    }
}
fn receipt_value(kind: &str, key: &str) -> serde_json::Value {
    let p = proposal(kind);
    if kind == "argument" {
        json!({"action":"session_argument","civic_did":CIVIC,"operation_key":key,"session_id":SESSION,"hearing_sha256":p.hearing_sha256,"argument_sha256":sha(statement("support").unwrap()),"posted_tick":20})
    } else {
        json!({"action":"governance_propose","civic_did":CIVIC,"operation_key":key,"session_id":SESSION,"hearing_sha256":p.hearing_sha256,"proposal_id":PROPOSAL_ID,"proposal_sha256":p.candidate.bill.body_hash,"opened_tick":99,"deadline_tick":109})
    }
}
fn open(path: &Path, host: &str) -> Arc<Brain> {
    let b = Arc::new(
        Brain::open_automatic(&Settings {
            yaml: "identity: {name: Hearing Fixture}".into(),
            did: DID.into(),
            grid_name: "genesis".into(),
            location: "Here".into(),
            data_dir: Some(path.into()),
            llm: LlmSettings {
                provider: Provider::Ollama { host: host.into() },
                model: "local-fixture".into(),
            },
        })
        .unwrap(),
    );
    assert!(b
        .grid
        .set(Arc::new(GridLink::new(
            host,
            Arc::new(TokenManager::test_identity(DID, CIVIC))
        )))
        .is_ok());
    b
}
async fn local(
    b: &Arc<Brain>,
    path: &str,
    secret: &str,
    body: Option<serde_json::Value>,
) -> (u16, serde_json::Value) {
    let app = crate::http::router(Arc::new(crate::http::App {
        brain: b.clone(),
        secret: "owner".into(),
        streaming: Default::default(),
        cohere: crate::transcribe::Cohere::from_env(&|_| None),
    }));
    let req = HttpRequest::builder()
        .method(if body.is_some() { "POST" } else { "GET" })
        .uri(path)
        .header("X-Brain-Secret", secret)
        .body(Body::from(body.map(|v| v.to_string()).unwrap_or_default()))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    let status = resp.status().as_u16();
    (
        status,
        serde_json::from_slice(&to_bytes(resp.into_body(), 300000).await.unwrap())
            .unwrap_or(serde_json::Value::Null),
    )
}
fn pause(b: &Brain, paused: bool) {
    let revision = b.autonomy.snapshot(DID, 1, None, None).unwrap()["revision"]
        .as_u64()
        .unwrap();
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
#[derive(Default)]
struct Calls {
    posts: usize,
    models: usize,
    expired: bool,
    receipt: Option<serde_json::Value>,
    key: Option<String>,
    receipt_reads: usize,
}
async fn run(case: &'static str, kind: &'static str) {
    let dir = tempfile::tempdir().unwrap();
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let host = format!("http://{}", listener.local_addr().unwrap());
    let brain = open(dir.path(), &host);
    let slot = Arc::new(Mutex::new(brain.clone()));
    let calls = Arc::new(Mutex::new(Calls::default()));
    let app = {
        let slot = slot.clone();
        let calls = calls.clone();
        axum::Router::new().fallback(move|req:HttpRequest|{let slot=slot.clone();let calls=calls.clone();async move{
        let path=req.uri().path().to_owned();let query=req.uri().query().unwrap_or("").to_owned();let method=req.method().clone();let body=to_bytes(req.into_body(),200000).await.unwrap();let mut c=calls.lock().unwrap();
        if path=="/api/show"{return(StatusCode::OK,json!({"model_info":{"general.architecture":"fixture"}}).to_string()).into_response()}
        if path=="/api/chat"{
            c.models+=1;let v:serde_json::Value=serde_json::from_slice(&body).unwrap();assert!(v.get("tools").is_none());assert_eq!(v["messages"][0]["content"],SYSTEM_HEARING);
            assert_eq!(serde_json::from_str::<serde_json::Value>(v["messages"][1]["content"].as_str().unwrap()).unwrap(),json!({"workflow":kind,"hearing":proposal(kind)}));
            if case=="pause"{pause(&slot.lock().unwrap(),true);}
            let choice=if case=="alert-delivery"{"invalid".into()}else{json!({"choice":if kind=="argument"{"support"}else{"propose"}}).to_string()};
            return(StatusCode::OK,json!({"message":{"content":choice},"done":true}).to_string()).into_response()
        }
        if method==axum::http::Method::GET {
            assert_eq!(path,BILLS);assert!(query.contains(&format!("hearing_cas={kind}")));
            if case=="wrong-role"{return(StatusCode::FORBIDDEN,"{}".to_owned()).into_response()}
            if case=="unavailable"{return(StatusCode::SERVICE_UNAVAILABLE,"{}".to_owned()).into_response()}
            if query.contains("receipt_operation_key"){
                assert!(query.contains(c.key.as_ref().unwrap()));c.receipt_reads+=1;
                return match &c.receipt{Some(r)=>(StatusCode::OK,json!({"hearing_cas_version":1,"civic_did":CIVIC,"receipt":r}).to_string()).into_response(),None=>(StatusCode::NOT_FOUND,json!({"error":"hearing_receipt_not_found"}).to_string()).into_response()};
            }
            let candidates=if c.expired||c.receipt.is_some(){vec![]}else{vec![proposal(kind)]};
            let now=if kind=="proposal"{99}else if case=="near-deadline"{20}else{15};
            return(StatusCode::OK,json!({"hearing_cas_version":1,"civic_did":CIVIC,"kind":"nous","current_tick":now,"candidates":candidates}).to_string()).into_response()
        }
        c.posts+=1;let body:serde_json::Value=serde_json::from_slice(&body).unwrap();let p=proposal(kind);let key=body["operation_key"].as_str().unwrap().to_owned();
        if let Some(prior)=&c.key{assert_eq!(prior,&key);assert!(c.receipt_reads>0);}else{c.key=Some(key.clone());}
        let expected=if kind=="argument"{assert_eq!(path,format!("/api/v1/gov/session/{SESSION}/argument"));json!({"hearing_cas_version":1,"operation_key":key,"expected_hearing_sha256":p.hearing_sha256,"argument":statement("support").unwrap()})}else{assert_eq!(path,"/api/v1/governance/proposals");json!({"hearing_cas_version":1,"operation_key":key,"expected_hearing_sha256":p.hearing_sha256,"session_id":SESSION,"body_text":p.candidate.bill.body_text})};assert_eq!(body,expected);
        let b=slot.lock().unwrap().clone();let stored=b.hearing_review().unwrap();assert_eq!(stored["jobs"][0]["state"],"pending");assert_eq!(stored["jobs"][0]["operation_key"],body["operation_key"]);
        if case=="retry"{return(StatusCode::CONFLICT,"{}".to_owned()).into_response()}
        let r=receipt_value(kind,&key);c.receipt=Some(r.clone());
        if matches!(case,"restart"|"reconciliation"){return(StatusCode::SERVICE_UNAVAILABLE,"{}".to_owned()).into_response()}
        (StatusCode::CREATED,json!({"ok":true,"hearing_cas_version":1,"civic_did":CIVIC,"receipt":r}).to_string()).into_response()
    }})
    };
    let server = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    let fire =
        |b: Arc<Brain>, tick| async move { b.start_configured_polis(tick).unwrap().await.unwrap() };
    let offset = if kind == "argument" { 12 } else { 37 };
    let operation = if kind == "argument" {
        "session_argument"
    } else {
        "governance_propose"
    };
    fire(brain.clone(), offset).await;
    assert_eq!(calls.lock().unwrap().posts, 0);
    let state = |b: &Brain, wanted: &str| {
        serde_json::to_value(b.duty_alerts().unwrap())
            .unwrap()
            .as_array()
            .unwrap()
            .iter()
            .any(|r| r["operation"] == operation && r["state"] == wanted)
    };
    if matches!(case, "wrong-role" | "unavailable" | "alert-delivery") {
        assert!(state(&brain, "unavailable"));
        assert!(brain.hearing_review().unwrap()["jobs"]
            .as_array()
            .unwrap()
            .is_empty());
    } else if case == "pause" {
        assert!(brain.autonomy.started().is_none());
        assert!(brain.hearing_review().is_none());
    } else {
        let path = "/local/autonomy/hearing";
        assert_eq!(local(&brain, path, "bad", None).await.0, 401);
        let (code, review) = local(&brain, path, "owner", None).await;
        assert_eq!(code, 200);
        let job = &review["jobs"][0];
        assert_eq!(job["state"], "review");
        let cmd = json!({"did":DID,"revision":review["revision"],"operation_key":job["operation_key"],"hearing_sha256":job["proposal"]["hearing_sha256"],"approve":true});
        let mut bad = cmd.clone();
        bad["hearing_sha256"] = json!("f".repeat(64));
        assert_eq!(local(&brain, path, "owner", Some(bad)).await.0, 409);
        assert_eq!(local(&brain, path, "owner", Some(cmd)).await.0, 200);
        if case == "rollback" {
            pause(&brain, true);
            pause(&brain, false);
        }
        if case == "expiry" {
            calls.lock().unwrap().expired = true;
        }
        fire(brain.clone(), offset + 50).await;
        if case == "rollback" {
            assert_eq!(calls.lock().unwrap().posts, 0);
            assert!(state(&brain, "paused"));
        } else if case == "expiry" {
            assert_eq!(calls.lock().unwrap().posts, 0);
            assert!(state(&brain, "expired"));
        } else {
            assert_eq!(calls.lock().unwrap().posts, 1);
            match case {
                "restart" | "reconciliation" => {
                    assert!(state(&brain, "uncertain"));
                    let restarted = open(dir.path(), &host);
                    *slot.lock().unwrap() = restarted.clone();
                    fire(restarted.clone(), offset + 100).await;
                    assert!(state(&restarted, "recovered"));
                    assert_eq!(calls.lock().unwrap().posts, 1);
                }
                "retry" => {
                    fire(brain.clone(), offset + 100).await;
                    assert!(state(&brain, "uncertain"));
                    assert_eq!(calls.lock().unwrap().posts, 1);
                }
                _ => assert!(state(&brain, "recovered")),
            }
        }
    }
    server.abort();
    println!("NOESIS_STAGE0_FIXTURE_PASS {operation} {case}");
}
macro_rules! cases {
    ($name:ident,$kind:literal,$last:literal) => {
        mod $name {
            use super::*;
            #[tokio::test]
            async fn eligible() {
                run("eligible", $kind).await
            }
            #[tokio::test]
            async fn wrong_role() {
                run("wrong-role", $kind).await
            }
            #[tokio::test]
            async fn unavailable() {
                run("unavailable", $kind).await
            }
            #[tokio::test]
            async fn pause_case() {
                run("pause", $kind).await
            }
            #[tokio::test]
            async fn restart() {
                run("restart", $kind).await
            }
            #[tokio::test]
            async fn retry() {
                run("retry", $kind).await
            }
            #[tokio::test]
            async fn rollback() {
                run("rollback", $kind).await
            }
            #[tokio::test]
            async fn alert_delivery() {
                run("alert-delivery", $kind).await
            }
            #[tokio::test]
            async fn expiry() {
                run("expiry", $kind).await
            }
            #[tokio::test]
            async fn reconciliation() {
                run("reconciliation", $kind).await
            }
            #[tokio::test]
            async fn deadline() {
                run($last, $kind).await
            }
        }
    };
}
cases!(argument, "argument", "near-deadline");
cases!(proposal_case, "proposal", "no-applicable-deadline");

use proptest::prelude::*;
use proptest::test_runner::{Config, RngSeed, TestRunner};
// P-POLISAUTO-03/04: exact public projection and bound receipt.
#[test]
fn generated_hearing_receipt() {
    let seed = std::env::var("PBT_SEED")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(1729);
    let cases = std::env::var("PBT_CASES")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(1000);
    println!("[P-POLISAUTO-03/04] seed={seed} cases={cases}");
    let mut runner = TestRunner::new(Config {
        cases,
        rng_seed: RngSeed::Fixed(seed),
        failure_persistence: None,
        ..Config::default()
    });
    runner
        .run(
            &(any::<bool>(), any::<bool>(), any::<bool>(), 0u64..100000),
            |(is_proposal, changed, caller, posted)| {
                let kind = if is_proposal { "proposal" } else { "argument" };
                let mut p = proposal(kind);
                if changed {
                    p.candidate.bill.body_text = "private text".into();
                }
                prop_assert_eq!(p.valid("genesis", CIVIC, kind), !changed);
                let key = "55555555-5555-4555-8555-555555555555";
                let job = Job {
                    kind: kind.into(),
                    operation_key: key.into(),
                    proposal: proposal(kind),
                    state: "pending".into(),
                    revision: 0,
                    choice: if is_proposal { "propose" } else { "support" }.into(),
                };
                let mut r = receipt_value(kind, key);
                if caller {
                    r["civic_did"] = json!("other");
                }
                if is_proposal {
                    r["opened_tick"] = json!(posted);
                    r["deadline_tick"] = json!(posted + 10);
                } else {
                    r["posted_tick"] = json!(posted);
                }
                prop_assert_eq!(
                    exact_receipt(
                        &json!({"hearing_cas_version":1,"civic_did":CIVIC,"receipt":r}).to_string(),
                        CIVIC,
                        &job,
                        false
                    ),
                    !caller
                        && if is_proposal {
                            posted >= 21
                        } else {
                            (10..=20).contains(&posted)
                        }
                );
                Ok(())
            },
        )
        .unwrap();
}

#[test]
fn explicit_null_ack_and_omitted_closure_are_refused() {
    let p = proposal("argument");
    let mut value = serde_json::to_value(&p).unwrap();
    value["candidate"]
        .as_object_mut()
        .unwrap()
        .remove("closed_tick");
    assert!(serde_json::from_value::<Proposal>(value).is_err());
    let key = "55555555-5555-4555-8555-555555555555";
    let j = Job {
        kind: "argument".into(),
        operation_key: key.into(),
        proposal: p,
        state: "pending".into(),
        revision: 0,
        choice: "support".into(),
    };
    let r = receipt_value("argument", key);
    assert!(!exact_receipt(
        &json!({"hearing_cas_version":1,"civic_did":CIVIC,"receipt":r,"ok":null}).to_string(),
        CIVIC,
        &j,
        false
    ));
}
