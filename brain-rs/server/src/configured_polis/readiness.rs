// Actual configured scheduler, local inference and restricted HTTP caller.
use super::*;
use crate::{
    autonomy::Change,
    brain::{LlmSettings, Provider, Settings},
    grid::TokenManager,
};
use axum::{
    body::to_bytes, extract::Request as HttpRequest, http::StatusCode, response::IntoResponse,
};
use std::{path::Path, sync::Mutex};
const DID: &str = "did:noesis:nous:polis-fixture";
const CIVIC: &str = "did:civic:noesis:genesis:polis-fixture";
const BILL: &str = "11111111-1111-4111-8111-111111111111";
const TEXT: &str = "A public bill allowing civic review of street repairs.";
fn projection() -> Projection {
    Projection {
        bill_id: BILL.into(),
        grid_name: "genesis".into(),
        author_civic_did_hash: sha("did:civic:noesis:peer"),
        title: "Street repair".into(),
        title_hash: sha("Street repair"),
        body_text: TEXT.into(),
        body_hash: sha(TEXT),
        category: "infrastructure".into(),
        created_at_tick: 1,
    }
}
fn bill() -> serde_json::Value {
    let p = projection();
    let hash = sha(&serde_json::to_string(&p).unwrap());
    let mut b = serde_json::to_value(p).unwrap();
    b["bill_sha256"] = json!(hash);
    b["status"] = json!("drafted");
    b
}
fn open(path: &Path, host: &str) -> Arc<Brain> {
    let b = Arc::new(
        Brain::open_automatic(&Settings {
            yaml: "identity: {name: Polis Fixture}".into(),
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
#[derive(Default)]
struct Calls {
    models: usize,
    posts: Vec<serde_json::Value>,
    receipt: Option<serde_json::Value>,
    closed: bool,
    reads: usize,
}
async fn run(case: &'static str) {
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
            let path=request.uri().path().to_owned();let query=request.uri().query().unwrap_or("").to_owned();let method=request.method().clone();
            let body=to_bytes(request.into_body(),200_000).await.unwrap();let mut c=calls.lock().unwrap();
            if path=="/api/show"{return(StatusCode::OK,json!({"model_info":{"general.architecture":"fixture"}}).to_string()).into_response()}
            if path=="/api/chat"{
                c.models+=1;let payload:serde_json::Value=serde_json::from_slice(&body).unwrap();
                assert!(payload.get("tools").is_none());assert_eq!(payload["messages"][0]["content"],SYSTEM);
                assert_eq!(serde_json::from_str::<serde_json::Value>(payload["messages"][1]["content"].as_str().unwrap()).unwrap(),serde_json::to_value(projection()).unwrap());
                if matches!(case,"pause"|"rollback")&&c.models==1{let b=slot.lock().unwrap().clone();let rev=b.autonomy.started().unwrap();pause(&b,true,rev);if case=="rollback"{pause(&b,false,rev+1);}}
                if case=="expiry"{c.closed=true;}
                let choice=if case=="alert-delivery"{"malformed"}else if case=="decline"{"{\"choice\":\"decline\"}"}else{"{\"choice\":\"support\"}"};
                return(StatusCode::OK,json!({"message":{"content":choice},"model":"fixture","done":true}).to_string()).into_response()
            }
            if method==axum::http::Method::GET{
                c.reads+=1;assert!(query.contains("polis_cas=1"));
                if case=="wrong-role"{return(StatusCode::FORBIDDEN,"{}".to_owned()).into_response()}
                if case=="unavailable"{return(StatusCode::SERVICE_UNAVAILABLE,"{}".to_owned()).into_response()}
                if query.contains("receipt_operation_key"){
                    return match &c.receipt{Some(r)=>(StatusCode::OK,json!({"polis_cas_version":1,"civic_did":CIVIC,"receipt":r}).to_string()).into_response(),
                        None=>(StatusCode::NOT_FOUND,json!({"error":"polis_receipt_not_found"}).to_string()).into_response()}
                }
                if path==BILLS{
                    let bills=if c.receipt.is_some(){vec![]}else{vec![bill()]};
                    return(StatusCode::OK,json!({"polis_cas_version":1,"civic_did":CIVIC,"kind":"nous","count":bills.len(),"bills":bills}).to_string()).into_response()
                }
                assert_eq!(path,format!("{BILLS}/{BILL}"));
                if c.closed{return(StatusCode::CONFLICT,json!({"error":"bill_not_open_for_cosponsor"}).to_string()).into_response()}
                return(StatusCode::OK,json!({"polis_cas_version":1,"civic_did":CIVIC,"kind":"nous","bill":bill()}).to_string()).into_response()
            }
            assert_eq!(path,format!("/api/v1/gov/bill/{BILL}/cosponsor"));let body:serde_json::Value=serde_json::from_slice(&body).unwrap();
            assert_eq!(body["expected_bill_sha256"],bill()["bill_sha256"]);assert!(uuid(body["operation_key"].as_str().unwrap()));assert_eq!(body.as_object().unwrap().len(),3);
            assert_eq!(c.models,1);assert!(c.reads>=2);
            let b=slot.lock().unwrap().clone();let pending:String=b.with_memory(|conn|conn.query_row("SELECT state FROM local_polis_cosponsors WHERE bill_id=?",[BILL],|r|r.get(0))).unwrap();assert_eq!(pending,"pending");
            c.posts.push(body.clone());
            // Deliberately terminate the synthetic HTTP connection before response headers;
            // the real restricted caller sees transport ambiguity, never a response code.
            if case=="ambiguous"&&c.posts.len()==1{drop(c);panic!("fixture disconnect before response");}
            if case=="retry"{return(StatusCode::CONFLICT,"{}".to_owned()).into_response()}
            let receipt=json!({"action":"bill_cosponsor","operation_key":body["operation_key"],"bill_id":BILL,"civic_did":CIVIC,"bill_sha256":body["expected_bill_sha256"],"cosponsor_count":1,"eligible":false,"cosponsored_at_tick":5});
            c.receipt=Some(receipt.clone());
            if matches!(case,"restart"|"reconciliation"){return(StatusCode::SERVICE_UNAVAILABLE,"{}".to_owned()).into_response()}
            (StatusCode::CREATED,json!({"ok":true,"polis_cas_version":1,"civic_did":CIVIC,"receipt":receipt}).to_string()).into_response()
        }})
    };
    let server = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    brain.start_configured_polis(51).unwrap().await.unwrap();
    let no_write = matches!(
        case,
        "wrong-role"
            | "unavailable"
            | "pause"
            | "rollback"
            | "alert-delivery"
            | "expiry"
            | "decline"
    );
    assert_eq!(calls.lock().unwrap().posts.len(), usize::from(!no_write));
    let state = |b: &Brain, wanted: &str| {
        serde_json::to_value(b.duty_alerts().unwrap())
            .unwrap()
            .as_array()
            .unwrap()
            .iter()
            .any(|r| {
                r["operation"] == "bill_cosponsor"
                    && r["state"] == wanted
                    && r["deadline_tick"].is_null()
            })
    };
    match case {
        "restart" | "reconciliation" => {
            assert!(state(&brain, "uncertain"));
            let restarted = open(dir.path(), &host);
            *slot.lock().unwrap() = restarted.clone();
            restarted
                .start_configured_polis(101)
                .unwrap()
                .await
                .unwrap();
            assert!(state(&restarted, "recovered"));
            assert_eq!(calls.lock().unwrap().posts.len(), 1);
        }
        "retry" => {
            assert!(state(&brain, "uncertain"));
            brain.start_configured_polis(101).unwrap().await.unwrap();
            assert_eq!(calls.lock().unwrap().posts.len(), 1);
        }
        "ambiguous" => {
            assert!(state(&brain, "uncertain"));
            brain.start_configured_polis(101).unwrap().await.unwrap();
            let c = calls.lock().unwrap();
            assert_eq!(c.posts.len(), 2);
            assert_eq!(c.posts[0], c.posts[1]);
            assert_eq!(c.models, 1);
            assert!(state(&brain, "recovered"));
        }
        "decline" => {
            brain.start_configured_polis(101).unwrap().await.unwrap();
            let c = calls.lock().unwrap();
            assert_eq!(c.models, 1);
            assert!(c.posts.is_empty());
        }
        "pause" | "rollback" => assert!(state(&brain, "paused")),
        "wrong-role" | "unavailable" | "alert-delivery" => assert!(state(&brain, "unavailable")),
        "expiry" => assert!(state(&brain, "expired")),
        _ => assert!(state(&brain, "recovered")),
    }
    server.abort();
    if !matches!(case, "ambiguous" | "decline") {
        println!("NOESIS_STAGE0_FIXTURE_PASS bill_cosponsor {case}");
    }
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
fixture!(alert_delivery, "alert-delivery");
fixture!(expiry, "expiry");
fixture!(reconciliation, "reconciliation");
fixture!(no_applicable_deadline, "no-applicable-deadline");
fixture!(ambiguous, "ambiguous");
fixture!(decline, "decline");

use proptest::prelude::*;
use proptest::test_runner::{Config, RngSeed, TestRunner};

// P-POLISCOS-01 strict decision; P-POLISCOS-02 exact receipt; P-POLISCOS-03 terminal states.
#[test]
fn generated_polis_decision_receipt_sequence() {
    let seed = std::env::var("PBT_SEED")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(1729);
    let cases = std::env::var("PBT_CASES")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(1000);
    println!("[P-POLISCOS-01/02/03] seed={seed} cases={cases}");
    let mut runner = TestRunner::new(Config {
        cases,
        rng_seed: RngSeed::Fixed(seed),
        failure_persistence: None,
        ..Config::default()
    });
    let states = [
        "ready",
        "pending",
        "held",
        "complete",
        "expired",
        "declined",
        "abstained",
    ];
    runner.run(&(0usize..6,any::<bool>(),any::<bool>(),0u64..1000000,proptest::collection::vec(0usize..7,1..20)),|(input,extra,wrong,count,actions)|{
        let choices=["support","decline","abstain","yes","SUPPORT",""];
        let mut selected=json!({"choice":choices[input]});
        if extra{selected["extra"]=json!("raw write");}
        prop_assert_eq!(choice(&selected.to_string()).is_some(),input<3&&!extra);
        let job=Job{id:BILL.into(),hash:sha(TEXT),key:"22222222-2222-4222-8222-222222222222".into(),state:"ready".into()};
        let r=json!({"action":"bill_cosponsor","bill_id":BILL,"operation_key":job.key,"bill_sha256":job.hash,
                     "civic_did":if wrong{"other"}else{CIVIC},"cosponsor_count":count,"eligible":false,"cosponsored_at_tick":5});
        let e=json!({"polis_cas_version":1,"civic_did":CIVIC,"receipt":r});
        prop_assert_eq!(receipt(&e.to_string(),CIVIC,&job,false),!wrong&&count>0);
        let mut state="ready";
        let mut ever_sent=false;
        for index in actions {
            let next=states[index];
            if transition(state,next){
                if next=="pending"{prop_assert!(state=="ready"||state=="pending");ever_sent=true;}
                if next=="complete"{prop_assert!(ever_sent);}
                prop_assert!(!matches!(state,"complete"|"expired"|"declined"|"abstained"));
                if state=="held"{prop_assert_eq!(next,"complete");}
                state=next;
            }
        }
        Ok(())
    }).unwrap();
}
