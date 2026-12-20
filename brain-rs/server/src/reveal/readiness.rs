//! Actual configured reveal fixtures with persisted ballot, pause and re-read.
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
use noesis_brain::social_logic::commit_hash;
use serde_json::{json, Value as J};
use sha2::{Digest, Sha256};
use std::sync::Mutex;
use tower::ServiceExt;
const DID: &str = "did:noesis:nous:reveal-fixture";
const CIVIC: &str = "did:civic:noesis:genesis:reveal-fixture";
const PROPOSAL: &str = "proposal-private-marker";
const NONCE: &str = "00000000000000000000000000000001";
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
    ListedExpired,
}
#[derive(Default)]
struct Calls {
    reads: usize,
    posts: usize,
    recorded: bool,
}

fn open(path: &Path, host: &str) -> Arc<Brain> {
    let b = Arc::new(
        Brain::open_automatic(&Settings {
            yaml: "identity: {name: Reveal Fixture}".into(),
            did: DID.into(),
            grid_name: "genesis".into(),
            location: "Here".into(),
            data_dir: Some(path.into()),
            llm: LlmSettings {
                provider: Provider::Ollama { host: host.into() },
                model: "no-model".into(),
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
async fn cycle(b: &Arc<Brain>, tick: i64) {
    let (link, revision) = b.reveal_due(tick).unwrap();
    b.lock_mind().last_reveal_tick = tick;
    b.reveal_cycle(tick, link, revision).await;
}
async fn run(case: Case) {
    let dir = tempfile::tempdir().unwrap();
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let host = format!("http://{}", listener.local_addr().unwrap());
    let brain = open(dir.path(), &host);
    brain.lock_ballots().remember(
        PROPOSAL,
        Ballot {
            choice: "yes".into(),
            nonce: NONCE.into(),
        },
    );
    let slot = Arc::new(Mutex::new(brain.clone()));
    let calls = Arc::new(Mutex::new(Calls::default()));
    let app = {
        let slot = slot.clone();
        let calls = calls.clone();
        axum::Router::new().fallback(move|request:HttpRequest|{let slot=slot.clone();let calls=calls.clone();async move{
        let path=request.uri().path().to_owned();let method=request.method().clone();
        assert!(request.headers().get("authorization").is_some_and(|h|h.to_str().unwrap().starts_with("Bearer ")));
        let body=to_bytes(request.into_body(),10000).await.unwrap(); let mut c=calls.lock().unwrap();
        if method==axum::http::Method::GET {
            assert_eq!(path,PROPOSALS); c.reads+=1;
            if matches!(case,Case::Unavailable|Case::Alert){return(axum::http::StatusCode::SERVICE_UNAVAILABLE,"{}".to_owned()).into_response();}
            if case==Case::WrongRole{return(axum::http::StatusCode::FORBIDDEN,"{}".to_owned()).into_response();}
            if matches!(case,Case::Pause|Case::Rollback)&&c.reads==1{let b=slot.lock().unwrap().clone();let rev=b.autonomy.started().unwrap();toggle(&b,true,rev);if case==Case::Rollback {toggle(&b,false,rev+1);}}
            let own = commit_hash("yes",NONCE,DID).unwrap();
            let proposal_hash=Sha256::digest(b"proposal body").iter().map(|b|format!("{b:02x}")).collect::<String>();
            let props=if case==Case::Expiry{vec![]}else{vec![json!({"proposal_id":PROPOSAL,"status":"reveal","opened_at_tick":1,"deadline_tick":20,
                "reveal_deadline_tick":100,"commit_count":1,"reveal_count":usize::from(c.recorded),"outcome":null,"own_commit_hash":own,
                "proposal_hash":proposal_hash,"body_text":null,"quorum_pct":50,"supermajority_pct":67})]};
            return(axum::http::StatusCode::OK,json!({"commit_self_version":1,"voter_did":DID,"civic_did":CIVIC,"current_tick":if case==Case::ListedExpired{101}else{100},"proposals":props}).to_string()).into_response();
        }
        assert_eq!(path,format!("{PROPOSALS}/{PROPOSAL}/ballots/reveal"));
        assert!(c.reads>c.posts); assert_eq!(serde_json::from_slice::<J>(&body).unwrap(),json!({"choice":"yes","nonce":NONCE}));
        c.posts+=1;
        if case==Case::Retry&&c.posts==1{return(axum::http::StatusCode::SERVICE_UNAVAILABLE,"{}".to_owned()).into_response();}
        if c.recorded{return(axum::http::StatusCode::CONFLICT,r#"{"error":"already_revealed"}"#.to_owned()).into_response();}
        c.recorded=true;
        if matches!(case,Case::Restart|Case::Reconcile){return(axum::http::StatusCode::SERVICE_UNAVAILABLE,"{}".to_owned()).into_response();}
        (axum::http::StatusCode::OK,"{}".to_owned()).into_response()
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
            | Case::ListedExpired
    );
    assert_eq!(calls.lock().unwrap().posts, usize::from(!no_write));
    let held = !matches!(case, Case::Eligible | Case::Deadline | Case::Expiry);
    assert_eq!(!brain.ballots().is_empty(), held);
    let states = || serde_json::to_value(brain.duty_alerts().unwrap()).unwrap();
    if matches!(case, Case::Expiry | Case::ListedExpired) {
        assert!(states().to_string().contains("expired"));
    }
    if matches!(case, Case::WrongRole | Case::Unavailable | Case::Alert) {
        assert!(states().to_string().contains("unavailable"));
    }
    if matches!(case, Case::Retry | Case::Reconcile | Case::Restart) {
        assert!(states().to_string().contains("uncertain"));
    }
    if case == Case::Deadline {
        assert!(states()
            .as_array()
            .unwrap()
            .iter()
            .any(|r| r["deadline_tick"] == "100" && r["state"] == "recovered"));
    }
    if case == Case::Pause {
        assert!(brain.reveal_due(120).is_none());
        assert!(states().to_string().contains("paused"));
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
        assert!(alerts.contains("governance_ballot_reveal"));
        assert!(alerts.contains("unavailable"));
        assert!(
            !alerts.contains(PROPOSAL) && !alerts.contains(NONCE) && !alerts.contains("choice")
        );
    }
    if matches!(
        case,
        Case::Retry | Case::Reconcile | Case::Restart | Case::Rollback
    ) {
        let b = if case == Case::Restart {
            let reopened = open(dir.path(), &host);
            assert_eq!(reopened.ballots()[0].1.nonce, NONCE);
            *slot.lock().unwrap() = reopened.clone();
            reopened
        } else {
            brain.clone()
        };
        cycle(&b, 120).await;
        assert_eq!(
            calls.lock().unwrap().posts,
            if case == Case::Rollback { 1 } else { 2 }
        );
        assert!(b.ballots().is_empty());
        assert!(serde_json::to_value(b.duty_alerts().unwrap())
            .unwrap()
            .to_string()
            .contains("recovered"));
    }
    server.abort();
}
macro_rules! fixture {
    ($test:ident,$case:ident,$label:literal) => {
        #[tokio::test]
        async fn $test() {
            run(Case::$case).await;
            println!(
                "NOESIS_STAGE0_FIXTURE_PASS governance_ballot_reveal {}",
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

#[tokio::test]
async fn p_rustduty_01_listed_expired_window_does_not_dispatch() {
    run(Case::ListedExpired).await;
}
