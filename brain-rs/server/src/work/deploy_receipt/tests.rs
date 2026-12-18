use super::*;
use crate::autonomy::{Change, Mode};
use crate::brain::{LlmSettings, Provider, Settings};
use crate::grid::TokenManager;
use axum::body::to_bytes;
use axum::extract::Request as HttpRequest;
use axum::http::{Method, StatusCode};
use axum::response::IntoResponse;
use proptest::prelude::*;
use proptest::test_runner::{Config, RngAlgorithm, TestRng, TestRunner};
use serde_json::{json, Value as J};
use std::sync::{Arc, Mutex};

const ME: &str = "did:civic:noesis:genesis:nous:builder";
const OWNER: &str = "did:civic:noesis:genesis:human:owner";
const VERIFIER: &str = "did:civic:noesis:genesis:nous:verifier";
const DID: &str = "did:noesis:nous:builder";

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
    let server = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    let id = if bad_input == 25 {
        format!("{id}/../deploy")
    } else {
        id
    };
    let result = record_card_receipt(&brain, &link, &id, version, revision).await;
    server.abort();
    let snapshot = std::mem::take(&mut *calls.lock().unwrap());
    (result, snapshot)
}

#[test]
fn p_goaldeploy_01_authority_and_freshness_before_dispatch() {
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
    // Seed 5210 shrank the removed-revision-check mutant to a pause during the GET.
    let (outcome, calls) = trial(1, 0, 22, 0).await;
    assert_eq!(outcome, ReceiptOutcome::Refused);
    assert!(calls.posts.is_empty());
    // The removed-lineage-check mutant falsely accepted a receipt naming its own builder as verifier.
    let (outcome, calls) = trial(1, 0, 0, 5).await;
    assert_eq!(outcome, ReceiptOutcome::Unacknowledged);
    assert_eq!(calls.posts.len(), 1);
}
