//! Independent ballot commit readiness fixtures, driven by configured ballot polling.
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
use serde_json::{json, Value as J};
use std::{path::Path, sync::Mutex};
use tower::ServiceExt;
const DID: &str = "did:noesis:nous:commit-fixture";
const CIVIC: &str = "did:civic:noesis:genesis:commit-fixture";
const PROPOSAL: &str = "proposal-private-marker";
const TEXT: &str = "private-proposal-body-marker";
#[derive(Clone, Copy, PartialEq)]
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
}
#[derive(Default)]
struct Calls {
    reads: usize,
    model: usize,
    posts: usize,
    hash: Option<String>,
    withheld: bool,
    expired: bool,
}
fn open(path: &Path, host: &str) -> Arc<Brain> {
    let b = Arc::new(
        Brain::open_automatic(&Settings {
            yaml: "identity: {name: Commit Fixture}".into(),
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
fn toggle(b: &Brain, paused: bool, revision: u64) {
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
async fn cycle(b: &Brain, tick: i64) {
    let rev = b.autonomy.started().unwrap();
    b.poll_informed_ballot(tick, rev).await;
}
async fn run(case: Case) {
    let dir = tempfile::tempdir().unwrap();
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let host = format!("http://{}", listener.local_addr().unwrap());
    let brain = open(dir.path(), &host);
    let slot = Arc::new(Mutex::new(brain.clone()));
    let calls = Arc::new(Mutex::new(Calls::default()));
    let app = {
        let slot = slot.clone();
        let calls = calls.clone();
        axum::Router::new().fallback(move|request:HttpRequest|{let slot=slot.clone();let calls=calls.clone();async move{
        let path=request.uri().path().to_owned();let method=request.method().clone();let body=to_bytes(request.into_body(),200_000).await.unwrap();let mut c=calls.lock().unwrap();
        if path==PROPOSALS && method==axum::http::Method::GET {
            c.reads+=1;
            if case==Case::WrongRole{return(axum::http::StatusCode::FORBIDDEN,"{}".to_owned()).into_response();}
            if case==Case::Unavailable{return(axum::http::StatusCode::SERVICE_UNAVAILABLE,"{}".to_owned()).into_response();}
            let actual_hash=if c.withheld { c.withheld=false; None } else { c.hash.as_deref() };
            let current_tick=if c.expired {21}else if case==Case::Deadline {20}else{5};
            let phase=if c.expired {"reveal"}else{"open"};
            let row=json!({"proposal_id":PROPOSAL,"status":phase,"opened_at_tick":1,"deadline_tick":20,"reveal_deadline_tick":140,
                "commit_count":usize::from(actual_hash.is_some()),"reveal_count":0,"outcome":null,"own_commit_hash":actual_hash,"proposal_hash":digest(TEXT),
                "body_text":if actual_hash.is_none()&&!c.expired{Some(TEXT)}else{None},"quorum_pct":50,"supermajority_pct":67});
            return(axum::http::StatusCode::OK,json!({"commit_self_version":1,"voter_did":DID,"civic_did":CIVIC,"current_tick":current_tick,"proposals":[row]}).to_string()).into_response();
        }
        if path=="/api/show" {
            return (axum::http::StatusCode::OK, json!({"model_info":{"general.architecture":"fixture"}}).to_string()).into_response();
        }
        if path=="/api/chat" {
            c.model+=1;let request:J=serde_json::from_slice(&body).unwrap();
            assert!(request["messages"].as_array().unwrap().iter().any(|r|r["content"]==BALLOT_SYSTEM));assert!(request.get("tools").is_none());
            if matches!(case,Case::Pause|Case::Rollback)&&c.model==1{let b=slot.lock().unwrap().clone();let rev=b.autonomy.started().unwrap();toggle(&b,true,rev);if case==Case::Rollback{toggle(&b,false,rev+1);}}
            let output=if matches!(case,Case::Alert|Case::Expiry){"invalid vote"}else{"{\"choice\":\"yes\"}"};
            return(axum::http::StatusCode::OK,json!({"message":{"content":output},"model":"fixture","done":true}).to_string()).into_response();
        }
        assert_eq!(path,format!("{PROPOSALS}/{PROPOSAL}/ballots/commit"));assert_eq!(method,axum::http::Method::POST);
        c.posts+=1;assert_eq!(c.posts,1,"never replay independent commit");assert!(c.reads>=2);
        let b=slot.lock().unwrap().clone();let ballots=b.ballots();assert_eq!(ballots.len(),1);assert_eq!(ballots[0].0,PROPOSAL);
        let hash=commit_hash(&ballots[0].1.choice,&ballots[0].1.nonce,DID).unwrap();
        let request:J=serde_json::from_slice(&body).unwrap();assert_eq!(request,json!({"voter_did":DID,"commit_hash":hash,"expected_proposal_hash":digest(TEXT),"commit_self_version":1}));
        if case==Case::Retry{return(axum::http::StatusCode::SERVICE_UNAVAILABLE,"{}".to_owned()).into_response();}
        c.hash=Some(hash.clone());
        if matches!(case,Case::Restart|Case::Reconcile){c.withheld=true;return(axum::http::StatusCode::SERVICE_UNAVAILABLE,"{}".to_owned()).into_response();}
        (axum::http::StatusCode::CREATED,json!({"commit_self_version":1,"proposal_id":PROPOSAL,"voter_did":DID,"civic_did":CIVIC,"commit_hash":hash,"proposal_hash":digest(TEXT)}).to_string()).into_response()
    }})
    };
    let server = tokio::spawn(async move {
        axum::serve(listener, app).await.unwrap();
    });
    cycle(&brain, 100).await;
    let no_write = matches!(
        case,
        Case::WrongRole
            | Case::Unavailable
            | Case::Pause
            | Case::Rollback
            | Case::Alert
            | Case::Expiry
    );
    assert_eq!(calls.lock().unwrap().posts, usize::from(!no_write));
    assert_eq!(brain.ballots().len(), usize::from(!no_write));
    let state = |b: &Brain, wanted: &str| {
        serde_json::to_value(b.duty_alerts().unwrap())
            .unwrap()
            .as_array()
            .unwrap()
            .iter()
            .any(|r| r["operation"] == "governance_ballot_commit" && r["state"] == wanted)
    };
    match case {
        Case::WrongRole | Case::Unavailable | Case::Alert | Case::Expiry => {
            assert!(state(&brain, "unavailable"))
        }
        Case::Pause | Case::Rollback => assert!(state(&brain, "paused")),
        Case::Retry | Case::Restart | Case::Reconcile => assert!(state(&brain, "uncertain")),
        _ => assert!(state(&brain, "recovered")),
    }
    if case == Case::Alert {
        let router = crate::http::router(Arc::new(crate::http::App {
            brain: brain.clone(),
            secret: "fixture-owner-secret".into(),
            streaming: Default::default(),
            cohere: crate::transcribe::Cohere::from_env(&|_| None),
        }));
        let get = |secret: &str| {
            HttpRequest::builder()
                .uri("/local/autonomy")
                .header("X-Brain-Secret", secret)
                .body(Body::empty())
                .unwrap()
        };
        assert_eq!(
            router
                .clone()
                .oneshot(get("bad"))
                .await
                .unwrap()
                .status()
                .as_u16(),
            401
        );
        let resp = router.oneshot(get("fixture-owner-secret")).await.unwrap();
        assert_eq!(resp.status().as_u16(), 200);
        let snapshot: J =
            serde_json::from_slice(&to_bytes(resp.into_body(), 200000).await.unwrap()).unwrap();
        let alerts = snapshot["duty_alerts"].to_string();
        assert!(
            alerts.contains("governance_ballot_commit")
                && alerts.contains("unavailable")
                && alerts.contains("20")
        );
        assert!(!alerts.contains(TEXT) && !alerts.contains(PROPOSAL));
    }
    if case == Case::Expiry {
        calls.lock().unwrap().expired = true;
        cycle(&brain, 200).await;
        assert_eq!(calls.lock().unwrap().posts, 0);
        assert!(state(&brain, "expired"));
    }
    if matches!(
        case,
        Case::Restart | Case::Retry | Case::Reconcile | Case::Rollback
    ) {
        let b = if case == Case::Restart {
            let reopened = open(dir.path(), &host);
            assert_eq!(reopened.ballots(), brain.ballots());
            assert!(state(&reopened, "uncertain"));
            *slot.lock().unwrap() = reopened.clone();
            reopened
        } else {
            brain.clone()
        };
        cycle(&b, 200).await;
        assert_eq!(calls.lock().unwrap().posts, 1);
        assert_eq!(b.ballots().len(), 1);
        if case == Case::Retry {
            assert!(state(&b, "uncertain"));
        } else {
            assert!(state(&b, "recovered"));
        }
    }
    server.abort();
}
macro_rules! fixture {
    ($name:ident,$case:ident,$label:literal) => {
        #[tokio::test]
        async fn $name() {
            run(Case::$case).await;
            println!(
                "NOESIS_STAGE0_FIXTURE_PASS governance_ballot_commit {}",
                $label
            );
        }
    };
}
fixture!(eligible, Eligible, "eligible");
fixture!(wrong_role, WrongRole, "wrong-role");
fixture!(unavailable, Unavailable, "unavailable");
fixture!(pause, Pause, "pause");
fixture!(restart, Restart, "restart");
fixture!(retry, Retry, "retry");
fixture!(rollback, Rollback, "rollback");
fixture!(alert, Alert, "alert-delivery");
fixture!(expiry, Expiry, "expiry");
fixture!(reconciliation, Reconcile, "reconciliation");
fixture!(deadline, Deadline, "near-deadline");
