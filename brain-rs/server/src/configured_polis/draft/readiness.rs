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
const DID: &str = "did:noesis:nous:draft-fixture";
const CIVIC: &str = "did:civic:noesis:genesis:draft-fixture";
const BILL: &str = "11111111-1111-4111-8111-111111111111";
fn proposal() -> Proposal {
    let candidate = Candidate {
        grid_name: "genesis".into(),
        deck: 2,
        missing_rooms: vec!["genesis:residential:0025".into()],
        title: "Open crew-built deck 2".into(),
        body: r#"{"action":"open_deck","deck":2}"#.into(),
        category: "zoning".into(),
    };
    Proposal {
        candidate_sha256: sha(&serde_json::to_string(&candidate).unwrap()),
        candidate,
    }
}
fn open(path: &Path, host: &str) -> Arc<Brain> {
    let b = Arc::new(
        Brain::open_automatic(&Settings {
            yaml: "identity: {name: Draft Fixture}".into(),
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
async fn run(case: &'static str) {
    let dir = tempfile::tempdir().unwrap();
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let host = format!("http://{}", listener.local_addr().unwrap());
    let brain = open(dir.path(), &host);
    let slot = Arc::new(Mutex::new(brain.clone()));
    let calls = Arc::new(Mutex::new(Calls::default()));
    let app = {
        let calls = calls.clone();
        let slot = slot.clone();
        axum::Router::new().fallback(move|req:HttpRequest|{let calls=calls.clone();let slot=slot.clone();async move{
        let path=req.uri().path().to_owned();let query=req.uri().query().unwrap_or("").to_owned();let method=req.method().clone();let body=to_bytes(req.into_body(),200000).await.unwrap();let mut c=calls.lock().unwrap();
        if path=="/api/show"{return(StatusCode::OK,json!({"model_info":{"general.architecture":"fixture"}}).to_string()).into_response()}
        if path=="/api/chat"{
            c.models+=1;let v:serde_json::Value=serde_json::from_slice(&body).unwrap();
            assert!(v.get("tools").is_none());assert_eq!(v["messages"][0]["content"],SYSTEM_DRAFT);
            assert_eq!(serde_json::from_str::<serde_json::Value>(v["messages"][1]["content"].as_str().unwrap()).unwrap(),serde_json::to_value(proposal()).unwrap());
            if case=="pause"{pause(&slot.lock().unwrap(),true);}
            let choice=if case=="alert-delivery"{"not a draft"}else{"{\"choice\":\"draft\"}"};
            return(StatusCode::OK,json!({"message":{"content":choice},"done":true}).to_string()).into_response()
        }
        if method==axum::http::Method::GET {
            assert_eq!(path,BILLS);assert!(query.contains("draft_cas=1"));
            if case=="wrong-role"{return(StatusCode::FORBIDDEN,"{}".to_owned()).into_response()}
            if case=="unavailable"{return(StatusCode::SERVICE_UNAVAILABLE,"{}".to_owned()).into_response()}
            if query.contains("receipt_operation_key"){
                assert!(query.contains(c.key.as_ref().unwrap()));
                c.receipt_reads+=1;
                return match &c.receipt{Some(r)=>(StatusCode::OK,json!({"draft_cas_version":1,"civic_did":CIVIC,"receipt":r}).to_string()).into_response(),None=>(StatusCode::NOT_FOUND,json!({"error":"draft_receipt_not_found"}).to_string()).into_response()}
            }
            let candidates=if c.expired||c.receipt.is_some(){vec![]}else{vec![proposal()]};
            return(StatusCode::OK,json!({"draft_cas_version":1,"civic_did":CIVIC,"kind":"nous","candidates":candidates}).to_string()).into_response()
        }
        assert_eq!(path,"/api/v1/gov/bill/draft");
        c.posts+=1;
        let body:serde_json::Value=serde_json::from_slice(&body).unwrap();let p=proposal();
        let key=body["operation_key"].as_str().unwrap().to_owned();
        if let Some(prior)=&c.key{assert_eq!(prior,&key);assert!(c.receipt_reads>0);}else{c.key=Some(key);}

        assert_eq!(body,json!({"draft_cas_version":1,"operation_key":body["operation_key"],"expected_candidate_sha256":p.candidate_sha256,"title":p.candidate.title,"body":p.candidate.body,"category":p.candidate.category}));
        let b=slot.lock().unwrap().clone();
        let stored=b.deck_draft_review().unwrap();assert_eq!(stored["draft"]["state"],"pending");assert_eq!(stored["draft"]["operation_key"],body["operation_key"]);
        if case=="retry"{return(StatusCode::CONFLICT,"{}".to_owned()).into_response()}
        if case=="ambiguous"&&c.posts==1{drop(c);panic!("fixture connection closed before response headers")}

        let r=json!({"action":"bill_draft","bill_id":BILL,"operation_key":body["operation_key"],"civic_did":CIVIC,"candidate_sha256":p.candidate_sha256,"title_hash":sha(&p.candidate.title),"content_hash":sha(&p.candidate.body),"created_at_tick":5});
        c.receipt=Some(r.clone());
        if matches!(case,"restart"|"reconciliation"){return(StatusCode::SERVICE_UNAVAILABLE,"{}".to_owned()).into_response()}
        (StatusCode::CREATED,json!({"ok":true,"draft_cas_version":1,"civic_did":CIVIC,"receipt":r}).to_string()).into_response()
    }})
    };
    let server = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    let fire = |b: Arc<Brain>, tick| async move {
        b.start_configured_polis(tick).unwrap().await.unwrap();
    };
    fire(brain.clone(), 26).await;
    assert_eq!(
        calls.lock().unwrap().posts,
        0,
        "never publish before disclosure approval"
    );
    let state = |b: &Brain, wanted: &str| {
        serde_json::to_value(b.duty_alerts().unwrap())
            .unwrap()
            .as_array()
            .unwrap()
            .iter()
            .any(|r| {
                r["operation"] == "bill_draft"
                    && r["state"] == wanted
                    && r["deadline_tick"].is_null()
            })
    };
    if matches!(case, "wrong-role" | "unavailable" | "alert-delivery") {
        assert!(state(&brain, "unavailable"));
        assert!(brain.deck_draft_review().unwrap()["draft"].is_null());
    } else if case == "pause" {
        assert!(brain.autonomy.started().is_none());
        assert!(brain.deck_draft_review().is_none());
    } else {
        assert_eq!(
            local(&brain, "/local/autonomy/deck-draft", "bad", None)
                .await
                .0,
            401
        );
        let (code, review) = local(&brain, "/local/autonomy/deck-draft", "owner", None).await;
        assert_eq!(code, 200);
        assert_eq!(review["draft"]["state"], "review");
        let command = json!({"did":DID,"revision":review["revision"],"operation_key":review["draft"]["operation_key"],"candidate_sha256":review["draft"]["proposal"]["candidate_sha256"],"approve":true});
        let mut bad = command.clone();
        bad["candidate_sha256"] = json!("f".repeat(64));
        assert_eq!(
            local(&brain, "/local/autonomy/deck-draft", "owner", Some(bad))
                .await
                .0,
            409
        );
        assert_eq!(
            local(&brain, "/local/autonomy/deck-draft", "owner", Some(command))
                .await
                .0,
            200
        );
        if case == "rollback" {
            pause(&brain, true);
            pause(&brain, false);
        }
        if case == "expiry" {
            calls.lock().unwrap().expired = true;
        }
        fire(brain.clone(), 76).await;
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
                    fire(restarted.clone(), 126).await;
                    assert!(state(&restarted, "recovered"));
                    assert_eq!(calls.lock().unwrap().posts, 1);
                }
                "retry" => {
                    fire(brain.clone(), 126).await;
                    assert!(state(&brain, "uncertain"));
                    assert_eq!(calls.lock().unwrap().posts, 1);
                }
                "ambiguous" => {
                    fire(brain.clone(), 126).await;
                    assert_eq!(calls.lock().unwrap().posts, 2);
                    assert_eq!(calls.lock().unwrap().models, 1);
                    assert!(state(&brain, "recovered"));
                }
                _ => assert!(state(&brain, "recovered")),
            }
        }
    }
    server.abort();
    if case != "ambiguous" {
        println!("NOESIS_STAGE0_FIXTURE_PASS bill_draft {case}");
    }
}
macro_rules! case {
    ($name:ident,$value:literal) => {
        #[tokio::test]
        async fn $name() {
            run($value).await;
        }
    };
}
case!(eligible, "eligible");
case!(wrong_role, "wrong-role");
case!(unavailable, "unavailable");
case!(pause_case, "pause");
case!(restart, "restart");
case!(retry, "retry");
case!(rollback, "rollback");
case!(alert_delivery, "alert-delivery");
case!(expiry, "expiry");
case!(reconciliation, "reconciliation");
case!(no_applicable_deadline, "no-applicable-deadline");
case!(ambiguous, "ambiguous");

use proptest::prelude::*;
use proptest::test_runner::{Config, RngSeed, TestRunner};
// P-DECKDRAFT-01 scoped authorized candidate; P-DECKDRAFT-02 exact disclosure projection;
// P-DECKDRAFT-03 immutable receipt and terminal states.
#[test]
fn generated_deck_draft() {
    let seed = std::env::var("PBT_SEED")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(1729);
    let cases = std::env::var("PBT_CASES")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(1000);
    println!("[P-DECKDRAFT-01/02/03] seed={seed} cases={cases}");
    let mut runner = TestRunner::new(Config {
        cases,
        rng_seed: RngSeed::Fixed(seed),
        failure_persistence: None,
        ..Config::default()
    });
    runner.run(&(any::<bool>(),any::<bool>(),any::<bool>(),0u64..100000,proptest::collection::vec(0usize..7,1..20)),|(alter_body,alter_hash,alter_caller,tick,actions)|{
        let mut p=proposal();
        if alter_body{p.candidate.body="private write".into();}
        if alter_hash{p.candidate_sha256="f".repeat(64);}
        prop_assert_eq!(p.valid("genesis"),!alter_body&&!alter_hash);
        let draft=Draft{key:"22222222-2222-4222-8222-222222222222".into(),proposal:proposal(),state:"approved".into(),revision:0};
        let r=json!({"action":"bill_draft","operation_key":draft.key,"civic_did":if alter_caller{"other"}else{CIVIC},"candidate_sha256":draft.proposal.candidate_sha256,"bill_id":BILL,"title_hash":sha(&draft.proposal.candidate.title),"content_hash":sha(&draft.proposal.candidate.body),"created_at_tick":tick});
        prop_assert_eq!(draft_receipt(&json!({"draft_cas_version":1,"civic_did":CIVIC,"receipt":r}).to_string(),CIVIC,&draft,false),!alter_caller);
        let states=["review","approved","pending","held","complete","declined","expired"];
        let mut state="approved";
        for action in actions{
            let next=states[action];
            if transition_draft(state,next){
                prop_assert!(!matches!(state,"complete"|"expired"|"declined"|"review"));
                if state=="held"{prop_assert_eq!(next,"complete");}
                state=next;
            }
        }
        Ok(())
    }).unwrap();
}
