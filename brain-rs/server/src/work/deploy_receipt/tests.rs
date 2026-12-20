use super::*;
use crate::autonomy::{Change, Mode};
use crate::brain::{LlmSettings, Provider, Settings};
use crate::grid::TokenManager;
use axum::body::to_bytes;
use axum::extract::Request as HttpRequest;
use axum::http::{Method, StatusCode};
use axum::response::IntoResponse;
use axum::serve::ListenerExt;
use proptest::prelude::*;
use proptest::test_runner::{Config, RngAlgorithm, TestRng, TestRunner};
use serde_json::{json, Value as J};
use std::sync::{Arc, Mutex};

const ME: &str = "did:civic:noesis:genesis:nous:builder";
const OWNER: &str = "did:civic:noesis:genesis:human:owner";
const VERIFIER: &str = "did:civic:noesis:genesis:nous:verifier";
const DID: &str = "did:noesis:nous:builder";
// These tests share the machine's finite outbound TCP port pool. Keep this set
// of network-heavy generated tests sequential even when the Rust harness runs
// test functions concurrently.
static LOOPBACK_CASES: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

// Generated HTTP cases open thousands of short-lived test-only connections. Release
// accepted loopback sockets when their stub connection closes so a run does not consume
// the host's finite TCP TIME_WAIT port pool. Every response is read and checked first.
fn loopback_test_listener(
    listener: tokio::net::TcpListener,
) -> impl axum::serve::Listener<Addr = std::net::SocketAddr> {
    listener.tap_io(|stream| {
        if let Err(error) = stream.set_zero_linger() {
            // macOS can report EINVAL after a loopback peer has already closed.
            // Keep serving the test request; this option is only port-pool cleanup.
            assert_eq!(
                error.raw_os_error(),
                Some(libc::EINVAL),
                "socket linger: {error}"
            );
        }
    })
}

// Let the synthetic server close the connection after its complete response. This
// prevents each short-lived client from actively closing a different ephemeral port.
async fn close_loopback_connection(
    request: HttpRequest,
    next: axum::middleware::Next,
) -> axum::response::Response {
    let mut response = next.run(request).await;
    response.headers_mut().insert(
        axum::http::header::CONNECTION,
        axum::http::HeaderValue::from_static("close"),
    );
    response
}

fn runner(name: &str) -> TestRunner {
    let seed = std::env::var("PBT_SEED")
        .ok()
        .and_then(|s| s.parse::<u64>().ok())
        .unwrap_or(5210);
    let cases = std::env::var("PBT_CASES")
        .ok()
        .and_then(|s| s.parse().ok())
        .unwrap_or(1000);
    eprintln!("[{name}] PBT_SEED={seed} PBT_CASES={cases}");
    let mut bytes = [0u8; 32];
    bytes[..8].copy_from_slice(&seed.to_le_bytes());
    TestRunner::new_with_rng(
        Config {
            cases,
            failure_persistence: None,
            ..Config::default()
        },
        TestRng::from_seed(RngAlgorithm::ChaCha, &bytes),
    )
}

fn card(id: &str, version: i64, note: &str) -> J {
    let evidence = format!("{note}\nJoined Grid references:\n/api/v1/library/entries/field-study (SHA-256 prefix 1234567890abcdef)");
    json!({
        "work_id":id,"version":version,"grid":"genesis","stage":"deploy","owner":OWNER,
        "owner_kind":"person","builder":ME,"goal":"Public report", "for_whom":"Reader",
        "for_what":"Study","how":"Gather public observations","which":["library"],
        "answer":{"accepted":true,"reason":"Accepted report","tick":1},
        "plan":[{"step":1,"do":"Record source","done":true,"done_tick":2,"by_tick":10,"note":evidence}],
        "plan_approved":true,"checks":["Recorded source"],"results":[{"passed":true,"evidence":evidence,"tick":3}],
        "verified":{"by":VERIFIER,"reason":"Independently checked evidence","tick":4},
        "result":null,"notice":null,"updated_tick":4,"created_tick":1,"refusals":0,"last_refusal":null
    })
}

fn receipt(card: &J, version: i64, fault: u8) -> J {
    let mut result = card.clone();
    result["version"] = json!(version + 1);
    result["stage"] = json!("notice");
    result["updated_tick"] = json!(5);
    result["result"] = json!({"where":WHERE,"changed":CHANGED,"built_by":ME,"verified_by":VERIFIER,"built_from":["library"],"tick":5});
    match fault {
        1 => result["version"] = json!(version),
        2 => result["stage"] = json!("deploy"),
        3 => result["work_id"] = json!("ffffffff-ffff-4fff-8fff-ffffffffffff"),
        4 => result["result"]["where"] = json!("external destination"),
        5 => result["result"]["verified_by"] = json!(ME),
        6 => result["result"]["changed"] = json!("unproven changes"),
        7 => result["result"]["built_from"] = json!(["private"]),
        8 => result["results"][0]["evidence"] = json!("different"),
        9 => result["result"] = J::Null,
        10 => result["result"]["tick"] = json!(4),
        _ => {}
    }
    json!({"work":result})
}

#[derive(Default, Debug)]
struct Calls {
    gets: usize,
    posts: Vec<(String, J)>,
    other: usize,
}

fn change(brain: &Brain, revision: u64, mode: Option<Mode>, paused: Option<bool>) {
    assert!(brain.autonomy.change(
        Change {
            did: DID.into(),
            revision,
            mode,
            paused,
            approve: None,
            decline: None
        },
        10
    ));
}

/// A route-shaped signed real HTTP stub. A mode change during the GET intentionally
/// happens before the response hits the executor. POST returns the same next-card
/// schema as Grid WorkService, or a deliberately incorrect receipt.
async fn trial(version: i64, salt: u64, bad_input: u8, bad_ack: u8) -> (ReceiptOutcome, Calls) {
    let id = format!("12345678-1234-4abc-8def-{:012x}", salt % (1u64 << 48));
    let marker = format!("private-must-not-copy-{salt}");
    let mut card = card(&id, version, &marker);
    let mut you = json!({"civic_did":ME,"kind":"nous","may":["deploy"]});
    match bad_input {
        1 => card["version"]=json!(version+1),
        2 => card["stage"]=json!("test"),
        3 => card["builder"]=json!(VERIFIER),
        4 => card["verified"]["by"]=json!(ME),
        5 => card["plan_approved"]=json!(false),
        6 => card["plan"][0]["done"]=json!(false),
        7 => card["plan"][0]["note"]=json!("Unsubstantiated note"),
        8 => card["results"][0]["passed"]=json!(false),
        9 => card["results"][0]["evidence"]=json!("No evidence"),
        10 => card["verified"]=J::Null,
        11 => you["may"]=json!([]),
        12 => you["civic_did"]=json!(VERIFIER),
        13 => you["kind"]=json!("person"),
        14 => card["grid"]=json!("another-grid"),
        15 => card["owner_kind"]=json!("nous"),
        16 => card["answer"]["accepted"]=json!(false),
        17 => card["notice"]=json!({"sent":true}),
        18 => card["work_id"]=json!("ffffffff-ffff-4fff-8fff-ffffffffffff"),
        19 => card["results"]=json!([]),
        20 => card["plan"][0]["note"]=json!(format!("{marker}\nJoined Grid references:\n/api/v1/civic/account (SHA-256 prefix 1234567890abcdef)")),
        21 => card["plan"][0]["note"]=json!(format!("{marker}\nJoined Grid references:\n/api/v1/grid/clock (SHA-256 prefix not-a-valid-hash)")),
        29 => { card.as_object_mut().unwrap().remove("result"); }
        30 => card["verified"]["by"]=json!(OWNER),
        _ => {}
    }
    let calls = Arc::new(Mutex::new(Calls::default()));
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let host = format!("http://{}", listener.local_addr().unwrap());
    let brain = Arc::new(
        Brain::open_automatic(&Settings {
            yaml: "identity: {name: Receipt tester}".into(),
            did: DID.into(),
            grid_name: "genesis".into(),
            location: "Here".into(),
            data_dir: None,
            llm: LlmSettings {
                provider: Provider::Ollama { host: host.clone() },
                model: "fake-model".into(),
            },
        })
        .unwrap(),
    );
    let link = Arc::new(GridLink::new(
        &host,
        Arc::new(TokenManager::test_identity(DID, ME)),
    ));
    assert!(brain.grid.set(link.clone()).is_ok());
    let revision = brain.autonomy.started().unwrap();
    if bad_input == 23 {
        change(&brain, revision, Some(Mode::Confirm), None);
    }
    if bad_input == 24 {
        change(&brain, revision, None, Some(true));
    }
    let app = {
        let (brain, calls, id, marker) = (brain.clone(), calls.clone(), id.clone(), marker.clone());
        axum::Router::new().fallback(move |request: HttpRequest| {
            let (brain, calls, id, card, you, marker) = (
                brain.clone(),
                calls.clone(),
                id.clone(),
                card.clone(),
                you.clone(),
                marker.clone(),
            );
            async move {
                let path = request.uri().path().to_string();
                if !(request
                    .headers()
                    .get("authorization")
                    .is_some_and(|h| h.to_str().is_ok_and(|s| s.starts_with("Bearer "))))
                {
                    calls.lock().unwrap().other += 1;
                    return (StatusCode::UNAUTHORIZED, String::new()).into_response();
                }
                if request.method() == Method::GET && path == format!("/api/v1/works/{id}") {
                    calls.lock().unwrap().gets += 1;
                    if bad_input == 22 {
                        change(&brain, revision, None, Some(true));
                    }
                    if bad_input == 26 {
                        change(&brain, revision, Some(Mode::Automatic), None);
                    }
                    if bad_input == 27 {
                        return (StatusCode::FORBIDDEN, String::new()).into_response();
                    }
                    let mut body = json!({"work":card,"you":you}).to_string();
                    if bad_input == 28 {
                        body = body.replacen("\"version\":", "\"version\":1,\"version\":", 1);
                    }
                    return (StatusCode::OK, body).into_response();
                }
                if request.method() == Method::POST && path == format!("/api/v1/works/{id}/deploy")
                {
                    let data = to_bytes(request.into_body(), 8192).await.unwrap();
                    let body = serde_json::from_slice::<J>(&data).unwrap();
                    assert!(!String::from_utf8_lossy(&data).contains(&marker));
                    calls.lock().unwrap().posts.push((path, body));
                    if bad_ack == 11 {
                        return (StatusCode::CONFLICT, String::new()).into_response();
                    }
                    let mut body = receipt(&card, version, bad_ack).to_string();
                    if bad_ack == 12 {
                        body = body.replacen("\"version\":", "\"version\":1,\"version\":", 1);
                    }
                    return (StatusCode::OK, body).into_response();
                }
                calls.lock().unwrap().other += 1;
                (StatusCode::NOT_FOUND, String::new()).into_response()
            }
        })
    };
    let server = tokio::spawn(async move {
        axum::serve(
            loopback_test_listener(listener),
            app.layer(axum::middleware::from_fn(close_loopback_connection)),
        )
        .await
        .unwrap()
    });
    let id = if bad_input == 25 {
        format!("{id}/../deploy")
    } else {
        id
    };
    let result = record_card_receipt(&brain, &link, &id, version, revision).await;
    server.abort();
    let _ = server.await;
    let snapshot = std::mem::take(&mut *calls.lock().unwrap());
    (result, snapshot)
}

#[test]
fn p_goaldeploy_01_authority_and_freshness_before_dispatch() {
    let _serial = LOOPBACK_CASES.blocking_lock();
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .unwrap();
    runner("P-GOALDEPLOY-01 route and revision")
        .run(
            &(1i64..1_000_000, any::<u64>(), 0u8..31),
            |(version, salt, bad_input)| {
                let (outcome, calls) = runtime.block_on(trial(version, salt, bad_input, 0));
                prop_assert_eq!(calls.other, 0);
                if bad_input == 0 {
                    prop_assert_eq!(outcome, ReceiptOutcome::Recorded);
                    prop_assert_eq!(calls.posts.len(), 1);
                } else {
                    prop_assert_eq!(
                        outcome,
                        ReceiptOutcome::Refused,
                        "input fault {}",
                        bad_input
                    );
                    prop_assert!(calls.posts.is_empty(), "input fault {}", bad_input);
                }
                Ok(())
            },
        )
        .unwrap();
}

#[test]
fn p_goaldeploy_02_only_fixed_payload_and_exact_acknowledgment() {
    let _serial = LOOPBACK_CASES.blocking_lock();
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .unwrap();
    runner("P-GOALDEPLOY-02 fixed receipt and exact acknowledgment")
        .run(
            &(1i64..1_000_000, any::<u64>(), 0u8..13),
            |(version, salt, bad_ack)| {
                let (outcome, calls) = runtime.block_on(trial(version, salt, 0, bad_ack));
                prop_assert_eq!(calls.other, 0);
                prop_assert_eq!(calls.gets, 1);
                prop_assert_eq!(calls.posts.len(), 1);
                let id = format!("12345678-1234-4abc-8def-{:012x}", salt % (1u64 << 48));
                prop_assert_eq!(&calls.posts[0].0, &format!("/api/v1/works/{id}/deploy"));
                prop_assert_eq!(
                    &calls.posts[0].1,
                    &json!({"version":version,"where":WHERE,"changed":CHANGED})
                );
                prop_assert_eq!(
                    outcome,
                    if bad_ack == 0 {
                        ReceiptOutcome::Recorded
                    } else {
                        ReceiptOutcome::Unacknowledged
                    },
                    "ack fault {}",
                    bad_ack
                );
                Ok(())
            },
        )
        .unwrap();
}

#[tokio::test]
async fn every_named_fault_and_valid_route_are_exercised() {
    let _serial = LOOPBACK_CASES.lock().await;
    for fault in 0..31 {
        let (outcome, calls) = trial(90, 17, fault, 0).await;
        assert_eq!(
            outcome,
            if fault == 0 {
                ReceiptOutcome::Recorded
            } else {
                ReceiptOutcome::Refused
            },
            "{fault}"
        );
        assert_eq!(calls.other, 0, "{fault}");
        assert_eq!(calls.posts.len(), usize::from(fault == 0), "{fault}");
    }
    for fault in 0..13 {
        let (outcome, calls) = trial(90, 17, 0, fault).await;
        assert_eq!(
            outcome,
            if fault == 0 {
                ReceiptOutcome::Recorded
            } else {
                ReceiptOutcome::Unacknowledged
            },
            "ack {fault}"
        );
        assert_eq!(calls.posts.len(), 1, "ack {fault}");
    }
}

#[tokio::test]
async fn mutation_counterexamples_stay_rejected() {
    let _serial = LOOPBACK_CASES.lock().await;
    // Seed 5210 shrank the removed-revision-check mutant to a pause during the GET.
    let (outcome, calls) = trial(1, 0, 22, 0).await;
    assert_eq!(outcome, ReceiptOutcome::Refused);
    assert!(calls.posts.is_empty());
    // The removed-lineage-check mutant falsely accepted a receipt naming its own builder as verifier.
    let (outcome, calls) = trial(1, 0, 0, 5).await;
    assert_eq!(outcome, ReceiptOutcome::Unacknowledged);
    assert_eq!(calls.posts.len(), 1);
}

// The previous tests call the typed executor directly. These exercise its configured
// Work scheduler caller with a stateful Grid stub, so lost replies and stale lists
// are checked through the real list/detail/write cycle and wait table.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum ScheduleFault {
    None,
    LostCommitted,
    LostUncommitted,
    StaleDetail,
    PauseOnDetail,
    RevisionOnDetail,
    WrongBuilder,
    WrongStage,
    InvalidVersion,
    EpochOnPost,
    EpochOnRecorded,
    BusyForeground,
    PausedBefore,
}

#[derive(Default, Debug)]
struct ScheduleCalls {
    lists: usize,
    details: usize,
    posts: usize,
    other: usize,
    events: Vec<&'static str>,
}

struct ScheduleWorld {
    list: J,
    current: J,
    calls: ScheduleCalls,
    receipt: Option<J>,
    operation_key: Option<String>,
}

#[derive(Debug)]
struct ScheduleObservation {
    attempted: bool,
    details: usize,
    posts: usize,
    memories: i64,
    wait: Option<i64>,
    follow_up: bool,
}

// Match the Grid WorkCard canonical field order used for receipt hashing.
fn canonical_scheduler_card(c: &J) -> J {
    let mut fields = serde_json::Map::new();
    for k in [
        "work_id",
        "grid",
        "stage",
        "version",
        "goal",
        "for_whom",
        "owner",
        "owner_kind",
        "builder",
        "answer",
        "for_what",
        "how",
        "which",
        "checks",
        "plan",
        "plan_approved",
        "results",
        "refusals",
        "last_refusal",
        "verified",
        "result",
        "notice",
        "created_tick",
        "updated_tick",
    ] {
        fields.insert(k.into(), c[k].clone());
    }
    fields.insert("plan".into(),json!(c["plan"].as_array().unwrap().iter().map(|p|json!({"step":p["step"],"do":p["do"],"by_tick":p["by_tick"],"done":p["done"],"done_tick":p["done_tick"],"note":p["note"]})).collect::<Vec<_>>()));
    J::Object(fields)
}
fn scheduler_hash(c: &J) -> String {
    use sha2::{Digest, Sha256};
    format!("{:x}", Sha256::digest(c.to_string().as_bytes()))
}
fn observe(brain: &Brain, world: &Mutex<ScheduleWorld>, attempted: bool) -> ScheduleObservation {
    let calls = world.lock().unwrap();
    let mind = brain.lock_mind();
    let wait = mind
        .work_waits
        .list()
        .into_iter()
        .next()
        .map(|(_, tick)| tick);
    let follow_up = mind.work_waits.follow_up;
    drop(mind);
    let memories = brain.with_memory(|db| {
        db.query_row(
            "SELECT count(*) FROM local_duty_alerts WHERE operation='work_deploy' AND state='recovered'",
            [],
            |row| row.get(0),
        )
        .unwrap_or(0)
    });
    ScheduleObservation {
        attempted,
        details: calls.calls.details,
        posts: calls.calls.posts,
        memories,
        wait,
        follow_up,
    }
}

async fn schedule_trial(
    version: i64,
    salt: u64,
    tick: i64,
    fault: ScheduleFault,
) -> (
    ScheduleObservation,
    ScheduleObservation,
    ScheduleObservation,
    ScheduleCalls,
) {
    let id = format!("12345678-1234-4abc-8def-{:012x}", salt % (1u64 << 48));
    let initial = canonical_scheduler_card(&card(&id, version, "Existing recorded observation"));
    let mut listed = initial.clone();
    let mut current = initial.clone();
    match fault {
        ScheduleFault::StaleDetail => current["version"] = json!(version + 1),
        ScheduleFault::WrongBuilder => listed["builder"] = json!(VERIFIER),
        ScheduleFault::WrongStage => listed["stage"] = json!("notice"),
        ScheduleFault::InvalidVersion => listed["version"] = json!(version.to_string()),
        _ => {}
    }
    let world = Arc::new(Mutex::new(ScheduleWorld {
        list: listed,
        current,
        calls: ScheduleCalls::default(),
        receipt: None,
        operation_key: None,
    }));
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let host = format!("http://{}", listener.local_addr().unwrap());
    let brain = Arc::new(
        Brain::open_automatic(&Settings {
            yaml: "identity: {name: scheduler tester}".into(),
            did: DID.into(),
            grid_name: "genesis".into(),
            location: "Here".into(),
            data_dir: None,
            llm: LlmSettings {
                provider: Provider::Ollama { host: host.clone() },
                model: "fake-model".into(),
            },
        })
        .unwrap(),
    );
    let link = Arc::new(GridLink::new(
        &host,
        Arc::new(TokenManager::test_identity(DID, ME)),
    ));
    assert!(brain.grid.set(link.clone()).is_ok());
    let revision = brain.autonomy.started().unwrap();
    if fault == ScheduleFault::PausedBefore {
        change(&brain, revision, None, Some(true));
    }
    let _foreground = if fault == ScheduleFault::BusyForeground {
        Some(brain.foreground.read().await)
    } else {
        None
    };
    let app = {
        let (brain, world, id) = (brain.clone(), world.clone(), id.clone());
        axum::Router::new().fallback(move |request:HttpRequest| {
            let (brain,world,id)=(brain.clone(),world.clone(),id.clone());
            async move {
                let path=request.uri().path().to_string();
                if !request.headers().get("authorization").is_some_and(|h|h.to_str().is_ok_and(|s|s.starts_with("Bearer "))) {
                    world.lock().unwrap().calls.other+=1;
                    return (StatusCode::UNAUTHORIZED,String::new()).into_response();
                }
                if request.method()==Method::GET && path=="/api/v1/works" {
                    let mut w=world.lock().unwrap();
                    let query=request.uri().query().unwrap_or("");assert!(query.contains("work_cas=1"));
                    if let Some((_,key))=query.split_once("receipt_operation_key="){
                        w.calls.events.push("receipt");
                        if let Some(receipt)=&w.receipt{assert_eq!(receipt["operation_key"],key);return (StatusCode::OK,json!({"work_cas_version":1,"civic_did":ME,"receipt":receipt}).to_string()).into_response();}
                        return(StatusCode::NOT_FOUND,json!({"error":"work_receipt_not_found"}).to_string()).into_response();
                    }
                    w.calls.lists+=1;w.calls.events.push("list");
                    let works=if query.contains("role=builder"){vec![w.list.clone()]}else{vec![]};
                    return (StatusCode::OK,json!({"work_cas_version":1,"civic_did":ME,"kind":"nous","lifetime_tick":10,"count":works.len(),"works":works}).to_string()).into_response();
                }
                if request.method()==Method::GET && path==format!("/api/v1/works/{id}") {
                    let mut w=world.lock().unwrap();
                    w.calls.details+=1;
                    w.calls.events.push("detail");
                    if w.calls.details==1 {
                        match fault {
                            ScheduleFault::PauseOnDetail=>change(&brain,revision,None,Some(true)),
                            ScheduleFault::RevisionOnDetail=>change(&brain,revision,Some(Mode::Automatic),None),
                            _=>{}
                        }
                    }
                    return (StatusCode::OK,json!({"work_cas_version":1,"civic_did":ME,"kind":"nous","lifetime_tick":10,"work":w.current,"work_sha256":scheduler_hash(&w.current),"may":[if w.current["stage"]=="notice"{"announce"}else{"deploy"}]}).to_string()).into_response();
                }
                if request.method()==Method::POST && path==format!("/api/v1/works/{id}/deploy") {
                    let data=to_bytes(request.into_body(),8192).await.unwrap();
                    let body=serde_json::from_slice::<J>(&data).unwrap();
                    assert_eq!(body["version"],version);assert_eq!(body["where"],WHERE);assert_eq!(body["changed"],CHANGED);assert_eq!(body["work_cas_version"],1);
                    let mut w=world.lock().unwrap();let key=body["operation_key"].as_str().unwrap().to_owned();
                    assert_eq!(body["expected_work_sha256"],scheduler_hash(&w.current));
                    if let Some(old)=&w.operation_key{assert_eq!(old,&key);}else{w.operation_key=Some(key.clone());}
                    w.calls.posts+=1;w.calls.events.push("post");assert_eq!(w.current["version"],version);
                    if w.calls.posts==1 && matches!(fault,ScheduleFault::EpochOnPost|ScheduleFault::EpochOnRecorded){brain.lock_mind().work_waits.forget();}
                    if w.calls.posts==1 && fault==ScheduleFault::LostUncommitted {drop(w);panic!("fixture transport closed before status");}
                    let base_hash=scheduler_hash(&w.current);let after=receipt(&w.current,version,0)["work"].clone();
                    let receipt=json!({"operation_key":key,"action":"work_deploy","work_id":id,"civic_did":ME,"base_version":version,"base_work_sha256":base_hash,"request":{"where":WHERE,"changed":CHANGED},"result_version":version+1,"result_work_sha256":scheduler_hash(&after),"work":after});
                    w.receipt=Some(receipt.clone());w.current=after;
                    if w.calls.posts==1 && matches!(fault,ScheduleFault::LostCommitted|ScheduleFault::EpochOnPost){return(StatusCode::OK,"{}".to_string()).into_response();}
                    w.list=w.current.clone();return(StatusCode::OK,json!({"ok":true,"work_cas_version":1,"civic_did":ME,"receipt":receipt}).to_string()).into_response();
                }
                world.lock().unwrap().calls.other+=1;
                (StatusCode::NOT_FOUND,String::new()).into_response()
            }
        })
    };
    let server = tokio::spawn(async move {
        axum::serve(
            loopback_test_listener(listener),
            app.layer(axum::middleware::from_fn(close_loopback_connection)),
        )
        .await
        .unwrap()
    });
    // The success and uncertain paths run through the real scheduler reservation,
    // including its configured_peer_step caller. Refused paths test its Work branch
    // directly so unrelated invitation/clock duties do not affect the route assertions.
    let first_attempted = if matches!(
        fault,
        ScheduleFault::None
            | ScheduleFault::LostCommitted
            | ScheduleFault::LostUncommitted
            | ScheduleFault::EpochOnPost
            | ScheduleFault::EpochOnRecorded
    ) {
        let held = brain
            .configured_peer_due(tick)
            .expect("scheduled Work slot");
        assert!(brain.configured_peer_due(tick + 1).is_none());
        brain.poll_configured_peer(&held, tick, revision).await
    } else {
        brain.configured_joined_work(tick, &link, revision).await
    };
    let first = observe(&brain, &world, first_attempted);
    let later = |brain: &Arc<Brain>, at: i64| {
        brain
            .autonomy
            .current(revision)
            .then(|| brain.configured_peer_due(at))
            .flatten()
    };
    let early_attempted = if let Some(held) = later(&brain, tick + 1) {
        brain.poll_configured_peer(&held, tick + 1, revision).await
    } else {
        false
    };
    let early = observe(&brain, &world, early_attempted);
    let late_tick = tick + super::super::RETRY_AFTER;
    let late_attempted = if let Some(held) = later(&brain, late_tick) {
        brain.poll_configured_peer(&held, late_tick, revision).await
    } else {
        false
    };
    let late = observe(&brain, &world, late_attempted);
    server.abort();
    let _ = server.await;
    let calls = std::mem::take(&mut world.lock().unwrap().calls);
    (first, early, late, calls)
}

/// P-GOALDEPLOYCALL-01 — the configured scheduler uses the typed receipt only for an
/// assigned exact Deploy snapshot; it records success only for the confirmed receipt.
#[test]
fn p_goaldeploycall_01_real_scheduler_exact_caller() {
    let _serial = LOOPBACK_CASES.blocking_lock();
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .unwrap();
    runner("P-GOALDEPLOYCALL-01 exact scheduler caller")
        .run(
            &(1i64..1_000_000, any::<u64>(), 25i64..10_000, 0u8..9),
            |(version, salt, tick, choice)| {
                let fault = [
                    ScheduleFault::None,
                    ScheduleFault::StaleDetail,
                    ScheduleFault::PauseOnDetail,
                    ScheduleFault::RevisionOnDetail,
                    ScheduleFault::WrongBuilder,
                    ScheduleFault::WrongStage,
                    ScheduleFault::InvalidVersion,
                    ScheduleFault::BusyForeground,
                    ScheduleFault::PausedBefore,
                ][choice as usize];
                let (first, early, late, calls) =
                    runtime.block_on(schedule_trial(version, salt, tick, fault));
                prop_assert_eq!(calls.other, 0);
                if fault == ScheduleFault::None {
                    prop_assert!(first.attempted, "first={:?}, calls={:?}", first, calls);
                    prop_assert_eq!(
                        (first.posts, first.memories, first.wait, first.follow_up),
                        (1, 1, None, true)
                    );
                    prop_assert_eq!((early.posts, late.posts, late.memories), (1, 1, 1));
                    prop_assert_eq!(
                        &calls.events[..5],
                        &["list", "detail", "receipt", "detail", "post"]
                    );
                } else {
                    prop_assert!(!first.attempted, "{fault:?}");
                    prop_assert_eq!(
                        (first.posts, first.memories, late.posts, late.memories),
                        (0, 0, 0, 0),
                        "{:?}",
                        fault
                    );
                    if matches!(
                        fault,
                        ScheduleFault::StaleDetail
                            | ScheduleFault::PauseOnDetail
                            | ScheduleFault::RevisionOnDetail
                    ) {
                        prop_assert_eq!(first.details, 1);
                        prop_assert_eq!(first.wait, None);
                    } else {
                        prop_assert_eq!(first.details, 0);
                    }
                }
                Ok(())
            },
        )
        .unwrap();
}

/// P-GOALDEPLOYCALL-02 — unacknowledged dispatch waits for a fresh list and detail;
/// old-epoch outcomes cannot write a new wait or claim success.
#[test]
fn p_goaldeploycall_02_ambiguous_delivery_rechecks_and_epoch() {
    let _serial = LOOPBACK_CASES.blocking_lock();
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .unwrap();
    runner("P-GOALDEPLOYCALL-02 uncertain delivery")
        .run(
            &(1i64..1_000_000, any::<u64>(), 25i64..10_000, 0u8..3),
            |(version, salt, tick, choice)| {
                let fault = [
                    ScheduleFault::LostCommitted,
                    ScheduleFault::LostUncommitted,
                    ScheduleFault::EpochOnPost,
                ][choice as usize];
                let (first, early, late, calls) =
                    runtime.block_on(schedule_trial(version, salt, tick, fault));
                prop_assert_eq!(calls.other, 0);
                prop_assert!(first.attempted, "first={:?}, calls={:?}", first, calls);
                prop_assert_eq!(
                    (first.posts, first.memories, first.follow_up),
                    (1, 0, false)
                );
                prop_assert_eq!(first.wait, None);
                prop_assert_eq!(early.posts, 1);
                prop_assert_eq!(early.memories, 0);
                if fault == ScheduleFault::LostUncommitted {
                    prop_assert!(late.attempted);
                    prop_assert_eq!((late.posts, late.memories, late.wait), (2, 1, None));
                    let posts: Vec<_> = calls
                        .events
                        .iter()
                        .enumerate()
                        .filter_map(|(i, event)| (*event == "post").then_some(i))
                        .collect();
                    prop_assert_eq!(
                        &calls.events[posts[1] - 2..posts[1] + 1],
                        &["receipt", "detail", "post"]
                    );
                } else {
                    prop_assert_eq!((late.posts, late.memories), (1, 1));
                    prop_assert!(calls.events.iter().filter(|e| **e == "receipt").count() >= 2);
                }
                Ok(())
            },
        )
        .unwrap();
}

#[tokio::test]
async fn possible_commits_count_toward_each_work_cycle_budget() {
    let _serial = LOOPBACK_CASES.lock().await;
    let cards: Vec<J> = (1..=5)
        .map(|n| {
            card(
                &format!("12345678-1234-4abc-8def-{n:012x}"),
                1,
                "Recorded observation",
            )
        })
        .collect();
    let posts = Arc::new(Mutex::new(Vec::<String>::new()));
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let host = format!("http://{}", listener.local_addr().unwrap());
    let app = {
        let posts = posts.clone();
        axum::Router::new().fallback(move |request: HttpRequest| {
            let (cards, posts) = (cards.clone(), posts.clone());
            async move {
                assert!(request.headers().contains_key("authorization"));
                let path = request.uri().path().to_owned();
                if request.method() == Method::GET && path == "/api/v1/works" {
                    let is_builder = request
                        .uri()
                        .query()
                        .is_some_and(|q| q.contains("role=builder"));
                    return (
                        StatusCode::OK,
                        json!({"works":if is_builder {cards} else {vec![]}}).to_string(),
                    )
                        .into_response();
                }
                if request.method() == Method::GET {
                    let id = path.strip_prefix("/api/v1/works/").unwrap();
                    let c = cards.iter().find(|c| c["work_id"] == id).unwrap();
                    return (
                        StatusCode::OK,
                        json!({"work":c,"you":{"civic_did":ME,"kind":"nous","may":["deploy"]}})
                            .to_string(),
                    )
                        .into_response();
                }
                assert!(path.ends_with("/deploy"));
                posts.lock().unwrap().push(path);
                (StatusCode::SERVICE_UNAVAILABLE, String::new()).into_response()
            }
        })
    };
    let server = tokio::spawn(async move {
        axum::serve(
            loopback_test_listener(listener),
            app.layer(axum::middleware::from_fn(close_loopback_connection)),
        )
        .await
        .unwrap()
    });
    let brain = Brain::open_automatic(&Settings {
        yaml: "identity: {name: scheduler budget tester}".into(),
        did: DID.into(),
        grid_name: "genesis".into(),
        location: "Here".into(),
        data_dir: None,
        llm: LlmSettings {
            provider: Provider::Ollama { host: host.clone() },
            model: "fake-model".into(),
        },
    })
    .unwrap();
    let link = Arc::new(GridLink::new(
        &host,
        Arc::new(TokenManager::test_identity(DID, ME)),
    ));
    assert!(brain.grid.set(link.clone()).is_ok());
    let revision = brain.autonomy.started().unwrap();
    for (tick, count) in [(40, 2), (41, 4), (42, 5)] {
        assert!(
            brain
                .configured_joined_work_preflight(tick, &link, revision)
                .await
        );
        assert_eq!(posts.lock().unwrap().len(), count);
    }
    {
        let posts = posts.lock().unwrap();
        assert_eq!(
            posts.iter().collect::<std::collections::HashSet<_>>().len(),
            5
        );
    }
    assert_eq!(brain.lock_mind().work_waits.list().len(), 5);
    server.abort();
    let _ = server.await;
}

#[tokio::test]
async fn scheduler_mutation_counterexamples_stay_rejected() {
    let _serial = LOOPBACK_CASES.lock().await;
    // Lost committed response must not claim success until immutable receipt read.
    let (first, _, late, _) = schedule_trial(1, 0, 25, ScheduleFault::LostCommitted).await;
    assert_eq!(
        (first.posts, first.memories, late.posts, late.memories),
        (1, 0, 1, 1)
    );
    let (first, early, late, _) = schedule_trial(1, 0, 25, ScheduleFault::EpochOnPost).await;
    assert_eq!(first.wait, None);
    assert_eq!((early.posts, late.posts, late.memories), (1, 1, 1));
    let (first, _, late, _) = schedule_trial(1, 0, 25, ScheduleFault::EpochOnRecorded).await;
    assert_eq!(
        (first.posts, first.memories, first.wait, first.follow_up),
        (1, 1, None, false)
    );
    assert_eq!((late.posts, late.memories), (1, 1));
}
