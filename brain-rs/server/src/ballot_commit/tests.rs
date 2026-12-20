use super::*;
use crate::autonomy::Change;
use crate::brain::{LlmSettings, Provider, Settings};
use crate::grid::TokenManager;
use crate::reveal::Ballots;
use proptest::{
    prelude::*,
    test_runner::{Config, RngAlgorithm, TestRng, TestRunner},
};
use serde_json::{json, Value as J};
use std::sync::Mutex;
const DID: &str = "did:noesis:nous:vote-test";
const CIVIC: &str = "did:civic:noesis:vote-test";
const OTHER: &str = "did:noesis:nous:other";
const PROPOSAL: &str = "a12c3517-2074-43f4-8f26-b707ae4c14b0";

fn runner(name: &str) -> TestRunner {
    let seed = std::env::var("PBT_SEED")
        .ok()
        .and_then(|s| s.parse::<u64>().ok())
        .unwrap_or(221);
    let cases = std::env::var("PBT_CASES")
        .ok()
        .and_then(|s| s.parse().ok())
        .unwrap_or(10000);
    eprintln!("{name}: cases={cases} seed={seed}");
    let mut bytes = [0; 32];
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
fn view(body: &str, hash: Option<&str>, phase: &str) -> J {
    json!({"commit_self_version":1,"voter_did":DID,"civic_did":CIVIC,"current_tick":if phase=="open" {5}else{21},
        "proposals":[{"proposal_id":PROPOSAL,"status":phase,"opened_at_tick":1,"deadline_tick":20,"reveal_deadline_tick":140,
        "commit_count":if hash.is_some(){1}else{0},"reveal_count":0,"outcome":null,"own_commit_hash":hash,"proposal_hash":digest(body),
        "body_text":if hash.is_none()&&phase=="open" {Some(body)}else{None},"quorum_pct":50,"supermajority_pct":67}]})
}
fn receipt(proposal: &InformedProposal, hash: &str) -> J {
    json!({"commit_self_version":1,"voter_did":DID,"civic_did":CIVIC,"proposal_id":proposal.id,"proposal_hash":proposal.hash,"commit_hash":hash})
}

#[test]
fn p_goalvotecom_01_scoped_exact_informed_view_and_request() {
    runner("P-GOALVOTECOM-01").run(&("[a-zA-Z0-9 ]{1,80}",0u8..14, any::<u128>(), 0u8..3), |(body,fault,nonce,which)| {
        let mut wire=view(&body,None,"open"); let mut status=200;
        match fault {
            1 => wire["voter_did"]=json!(OTHER), 2=>wire["civic_did"]=json!(OTHER), 3=>wire["commit_self_version"]=json!(2),
            4=>wire["proposals"][0].as_object_mut().unwrap().remove("own_commit_hash").map(|_|()).unwrap(),
            5=>wire["proposals"][0]["proposal_hash"]=json!("0".repeat(64)), 6=>wire["current_tick"]=json!(21),
            7=>wire["proposals"][0]["own_commit_hash"]=json!("1".repeat(64)), 8=>wire["proposals"][0]["proposal_id"]=json!("../bad"),
            9=>wire["proposals"][0]["extra"]=json!(true), 10=>status=403,
            11=>{let row=wire["proposals"][0].clone();wire["proposals"].as_array_mut().unwrap().push(row);},
            12=>wire["proposals"][0]["body_text"]=json!(null),13=>wire["proposals"][0]["quorum_pct"]=json!(0),_=>{}
        }
        let decoded=decode_view(status,&wire.to_string(),DID,CIVIC);
        if fault!=0 { prop_assert!(decoded.is_none()); return Ok(()); }
        let proposals=decoded.unwrap().informed(7); prop_assert_eq!(proposals.len(),1);
        let proposal=&proposals[0]; prop_assert_eq!(proposal.body_text(),body.as_str());
        let choice=[VoteChoice::Yes,VoteChoice::No,VoteChoice::Abstain][which as usize];
        prop_assert_eq!(vote_choice(&json!({"choice":choice.text()}).to_string()),Some(choice));
        let malformed = json!({"choice":choice.text(),"extra":body}).to_string();
        prop_assert!(vote_choice(&malformed).is_none());
        let nonce=format!("{nonce:032x}"); let hash=commit_hash(choice.text(),&nonce,DID).unwrap();
        let request=commit_request(proposal,&hash);
        prop_assert_eq!(request.method,"POST");prop_assert_eq!(request.path,format!("{PROPOSALS}/{PROPOSAL}/ballots/commit"));
        let serialized=noesis_brain::json::dumps_compact(request.body.as_ref().unwrap()).unwrap();
        prop_assert_eq!(serde_json::from_str::<J>(&serialized).unwrap(),json!({"voter_did":DID,"commit_hash":hash,"expected_proposal_hash":digest(&body),"commit_self_version":1}));
        Ok(())
    }).unwrap();
}

#[test]
fn p_goalvotecom_02_exact_ack_and_no_replacement_sequences() {
    let dir = tempfile::tempdir().unwrap();
    let mut ballots = Ballots::open(Some(dir.path()));
    let held = Ballot {
        choice: "yes".into(),
        nonce: "1".repeat(32),
    };
    let reservation = ballots.reserve_commit(PROPOSAL, held.clone()).unwrap();
    let original = std::fs::read(dir.path().join("ballots.json")).unwrap();
    let ballots = Mutex::new(ballots);
    runner("P-GOALVOTECOM-02")
        .run(
            &(
                any::<u128>(),
                0u8..10,
                prop::collection::vec(any::<bool>(), 1..7),
            ),
            |(nonce, fault, steps)| {
                let mut ballots = ballots.lock().unwrap();
                let proposal =
                    decode_view(200, &view("text", None, "open").to_string(), DID, CIVIC)
                        .unwrap()
                        .informed(0)
                        .pop()
                        .unwrap();
                let hash = commit_hash("yes", &format!("{nonce:032x}"), DID).unwrap();
                let mut answer = receipt(&proposal, &hash);
                let mut status = 201;
                match fault {
                    1 => status = 409,
                    2 => status = 200,
                    3 => answer["commit_hash"] = json!("0".repeat(64)),
                    4 => answer["proposal_hash"] = json!("0".repeat(64)),
                    5 => answer["voter_did"] = json!(OTHER),
                    6 => answer["civic_did"] = json!(OTHER),
                    7 => answer["commit_self_version"] = json!(0),
                    8 => answer["extra"] = json!(true),
                    9 => answer["proposal_id"] = json!("other"),
                    _ => {}
                }
                prop_assert_eq!(
                    acknowledged(&proposal, &hash, status, &answer.to_string()),
                    fault == 0
                );
                for legacy in steps {
                    let other = Ballot {
                        choice: "no".into(),
                        nonce: format!("{nonce:032x}"),
                    };
                    if legacy {
                        prop_assert!(!ballots.remember_new_legacy(PROPOSAL, other));
                    } else {
                        prop_assert!(ballots.reserve_commit(PROPOSAL, other).is_none());
                    }
                }
                prop_assert!(ballots.current_commit(&reservation));
                prop_assert_eq!(ballots.all(), vec![(PROPOSAL.to_owned(), held.clone())]);
                prop_assert_eq!(
                    std::fs::read(dir.path().join("ballots.json")).unwrap(),
                    original.clone()
                );
                Ok(())
            },
        )
        .unwrap();
    let mut ballots = ballots.into_inner().unwrap();
    ballots.release_commit(&reservation);
    assert!(!ballots.current_commit(&reservation));
    let mut after_restart = Ballots::open(Some(dir.path()));
    assert!(!after_restart.remember_new_legacy(PROPOSAL, held.clone()));
    assert!(after_restart.reserve_commit(PROPOSAL, held).is_none());
}

#[test]
fn disk_failure_corruption_or_memory_only_refuses_before_dispatch() {
    let ballot = Ballot {
        choice: "yes".into(),
        nonce: "a".repeat(32),
    };
    assert!(Ballots::open(None)
        .reserve_commit(PROPOSAL, ballot.clone())
        .is_none());
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("ballots.json");
    std::fs::create_dir(&path).unwrap();
    assert!(Ballots::open(Some(dir.path()))
        .reserve_commit(PROPOSAL, ballot.clone())
        .is_none());
    std::fs::remove_dir(&path).unwrap();
    std::fs::write(&path, "broken").unwrap();
    let mut read = Ballots::open(Some(dir.path()));
    assert!(read.reserve_commit(PROPOSAL, ballot.clone()).is_none());
    assert!(!read.remember_new_legacy(PROPOSAL, ballot));
    assert_eq!(std::fs::read_to_string(path).unwrap(), "broken");
}

#[derive(Default)]
struct Calls {
    reads: usize,
    writes: usize,
    committed: Option<String>,
}

#[tokio::test]
async fn independent_commit_real_http_exact_saved_ballot_and_reconciliation() {
    use axum::{body::to_bytes, extract::Request as HttpRequest, response::IntoResponse};
    for fault in 0..5 {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("ballots.json");
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let host = format!("http://{}", listener.local_addr().unwrap());
        let brain = Arc::new(
            Brain::open_automatic(&Settings {
                yaml: "identity: {name: Voting Nous}".into(),
                did: DID.into(),
                grid_name: "genesis".into(),
                location: "Here".into(),
                data_dir: Some(dir.path().to_path_buf()),
                llm: LlmSettings {
                    provider: Provider::Ollama { host: host.clone() },
                    model: "never-used".into(),
                },
            })
            .unwrap(),
        );
        let link = Arc::new(GridLink::new(
            &host,
            Arc::new(TokenManager::test_identity(DID, CIVIC)),
        ));
        assert!(brain.grid.set(link.clone()).is_ok());
        let revision = brain.autonomy.started().unwrap();
        let calls = Arc::new(Mutex::new(Calls::default()));
        let app = {
            let (brain, calls) = (brain.clone(), calls.clone());
            axum::Router::new().fallback(move |request:HttpRequest| {
            let (brain,calls,path)=(brain.clone(),calls.clone(),path.clone()); async move {
                assert!(request.headers().get("authorization").is_some_and(|h|h.to_str().unwrap().starts_with("Bearer ")));
                let method=request.method().clone(); let uri=request.uri().clone();
                if method == axum::http::Method::GET && uri.path() == PROPOSALS {
                    assert_eq!(request.headers().get("x-noesis-independent-ballot").unwrap(), "1");
                }
                let bytes=to_bytes(request.into_body(),10000).await.unwrap();
                let mut c=calls.lock().unwrap();
                if method==axum::http::Method::GET {
                    assert_eq!(uri.path(),PROPOSALS);assert_eq!(uri.query(),Some("commit_self=1"));c.reads+=1;
                    if fault==3 && c.reads==2 {assert!(brain.autonomy.change(Change{did:DID.into(),revision,mode:None,paused:Some(true),approve:None,decline:None},1));}
                    let text=if fault==4 && c.reads==2 {"changed proposal"} else {"informed proposal"};
                    return (axum::http::StatusCode::OK,view(text,c.committed.as_deref(),"open").to_string()).into_response();
                }
                assert_eq!(uri.path(),format!("{PROPOSALS}/{PROPOSAL}/ballots/commit")); c.writes+=1;
                let saved: J=serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
                let nonce=saved[PROPOSAL]["nonce"].as_str().unwrap();assert_eq!(saved[PROPOSAL]["choice"],"no");
                let hash=commit_hash("no",nonce,DID).unwrap();
                assert_eq!(serde_json::from_slice::<J>(&bytes).unwrap(),json!({"voter_did":DID,"commit_hash":hash,"expected_proposal_hash":digest("informed proposal"),"commit_self_version":1}));
                let response=if fault==0 {json!({"commit_self_version":1,"voter_did":DID,"civic_did":CIVIC,"proposal_id":PROPOSAL,"proposal_hash":digest("informed proposal"),"commit_hash":hash})} else {json!({"proposal_id":PROPOSAL,"voter_did":DID})};
                c.committed=Some(if fault==2 {"0".repeat(64)} else {hash});
                (axum::http::StatusCode::CREATED,response.to_string()).into_response()
            }
        })
        };
        let server = tokio::spawn(async move {
            axum::serve(listener, app).await.unwrap();
        });
        let proposal = brain
            .informed_proposals(&link, revision)
            .await
            .unwrap()
            .pop()
            .unwrap();
        let outcome = brain
            .commit_informed_ballot(&link, &proposal, VoteChoice::No)
            .await;
        assert_eq!(
            outcome,
            match fault {
                0 | 1 => CommitOutcome::Recorded,
                2 => CommitOutcome::Unacknowledged,
                _ => CommitOutcome::Refused,
            }
        );
        assert_eq!(calls.lock().unwrap().writes, if fault <= 2 { 1 } else { 0 });
        assert_eq!(brain.ballots().len(), if fault <= 2 { 1 } else { 0 });
        if fault <= 2 {
            assert_eq!(
                brain
                    .commit_informed_ballot(&link, &proposal, VoteChoice::Yes)
                    .await,
                CommitOutcome::Refused
            );
            assert_eq!(calls.lock().unwrap().writes, 1);
        }
        server.abort();
    }
}

#[tokio::test]
async fn configured_mind_turn_votes_only_from_scoped_text_and_local_exact_choice() {
    use axum::{body::to_bytes, extract::Request as HttpRequest, response::IntoResponse};
    #[derive(Default)]
    struct Flow {
        vote_prompts: usize,
        other_prompts: usize,
        writes: usize,
        reads: usize,
    }
    for fault in 0..6 {
        let dir = tempfile::tempdir().unwrap();
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let host = format!("http://{}", listener.local_addr().unwrap());
        let brain = Arc::new(
            Brain::open_automatic(&Settings {
                yaml: "identity: {name: Voting Nous}\ntelos: {purpose: PRIVATE_OWNER_TEST_MARKER}"
                    .into(),
                did: DID.into(),
                grid_name: "genesis".into(),
                location: "Here".into(),
                data_dir: Some(dir.path().to_path_buf()),
                llm: LlmSettings {
                    provider: Provider::Ollama {
                        host: if fault == 3 {
                            "https://remote.invalid".into()
                        } else {
                            host.clone()
                        },
                    },
                    model: if fault == 5 { "test:cloud".into() } else { "test-local".into() },
                },
            })
            .unwrap(),
        );
        std::fs::write(dir.path().join("NOUS.md"), "PRIVATE_HOME_TEST_MARKER").unwrap();
        let skill = dir.path().join("skills/private-vote-test");
        std::fs::create_dir_all(&skill).unwrap();
        std::fs::write(skill.join("SKILL.md"), "---\nname: private-vote-test\ndescription: PRIVATE_SKILL_TEST_MARKER\n---\nPrivate instructions\n").unwrap();
        assert!(brain.home.set(crate::home::load_home(Some(dir.path()))).is_ok());
        assert!(brain.with_home("ordinary").contains("PRIVATE_HOME_TEST_MARKER"));
        assert!(brain.with_home("ordinary").contains("PRIVATE_SKILL_TEST_MARKER"));
        let link = Arc::new(GridLink::new(
            &host,
            Arc::new(TokenManager::test_identity(DID, CIVIC)),
        ));
        assert!(brain.grid.set(link).is_ok());
        let calls = Arc::new(Mutex::new(Flow::default()));
        let app = {
            let calls = calls.clone();
            axum::Router::new().fallback(move |request:HttpRequest|{let calls=calls.clone();async move {
            let method=request.method().clone();let uri=request.uri().clone();
                if method == axum::http::Method::GET && uri.path() == PROPOSALS {
                    assert_eq!(request.headers().get("x-noesis-independent-ballot").unwrap(), "1");
                }
            let bytes=to_bytes(request.into_body(),200_000).await.unwrap();
            let mut calls=calls.lock().unwrap();
            if uri.path()==PROPOSALS && method==axum::http::Method::GET {
                calls.reads+=1;
                let body=if fault==1 {json!({"proposals":[{"proposal_id":PROPOSAL,"status":"open"}]})}else{view("Exact restricted proposal text",None,"open")};
                return (axum::http::StatusCode::OK,body.to_string()).into_response();
            }
            if uri.path()=="/api/show" {
                let metadata = if fault == 4 { json!({"model_info":{"general.architecture":"fixture"},"remote_host":"https://cloud.invalid","remote_model":"test"}) } else { json!({"model_info":{"general.architecture":"fixture"}}) };
                return (axum::http::StatusCode::OK,metadata.to_string()).into_response();
            }
            if uri.path()=="/api/chat" {
                let request:J=serde_json::from_slice(&bytes).unwrap();
                if request["messages"].as_array().unwrap().iter().any(|m|m["content"]==BALLOT_SYSTEM) {
                    calls.vote_prompts+=1;
                    assert!(!request.to_string().contains("PRIVATE_OWNER_TEST_MARKER"));
                    assert!(!request.to_string().contains("PRIVATE_HOME_TEST_MARKER"));
                    assert!(!request.to_string().contains("PRIVATE_SKILL_TEST_MARKER"));
                    assert!(request.get("tools").is_none());
                    let content=request["messages"].as_array().unwrap().last().unwrap()["content"].as_str().unwrap();
                    let proposal:J=serde_json::from_str(content).unwrap();
                    assert_eq!(proposal["body_text"],"Exact restricted proposal text");
                    assert_eq!(proposal["proposal_id"],PROPOSAL);
                    let output=if fault==2 {"{\"choice\":\"yes\",\"extra\":true}"}else{"{\"choice\":\"yes\"}"};
                    return (axum::http::StatusCode::OK,json!({"message":{"content":output},"model":"test-local","done":true}).to_string()).into_response();
                }
                calls.other_prompts+=1;
            }
            if uri.path()==format!("{PROPOSALS}/{PROPOSAL}/ballots/commit") {
                calls.writes+=1;
                let body:J=serde_json::from_slice(&bytes).unwrap();
                return (axum::http::StatusCode::CREATED,json!({"commit_self_version":1,"proposal_id":PROPOSAL,"voter_did":DID,"civic_did":CIVIC,"commit_hash":body["commit_hash"],"proposal_hash":digest("Exact restricted proposal text")}).to_string()).into_response();
            }
            (axum::http::StatusCode::NOT_FOUND,"{}".to_owned()).into_response()
        }})
        };
        let server = tokio::spawn(async move {
            axum::serve(listener, app).await.unwrap();
        });
        brain.start_mind(100, crate::mind::MindDue::default()).await;
        let handles = std::mem::take(&mut *brain.background.lock().unwrap());
        for task in handles {
            tokio::time::timeout(std::time::Duration::from_secs(5), task)
                .await
                .unwrap()
                .unwrap();
        }
        let reads = calls.lock().unwrap().reads;
        assert!(reads >= 1);
        let expected_prompt = usize::from(matches!(fault, 0 | 2));
        assert_eq!(calls.lock().unwrap().vote_prompts, expected_prompt);
        assert_eq!(calls.lock().unwrap().writes, usize::from(fault == 0));
        if fault != 1 {
            assert_eq!(calls.lock().unwrap().other_prompts, 0);
        }
        assert_eq!(brain.ballots().len(), usize::from(fault == 0));
        server.abort();
    }
}

#[test]
fn generic_catalog_reads_cannot_opt_in_to_the_independent_ballot_view() {
    let tool = vec![
        ("method".into(), Value::Str("GET".into())),
        ("path".into(), Value::Str(PROPOSALS.into())),
    ];
    let ordinary = crate::grid_tools::relay_request(&tool, &Value::Object(vec![]), 0).unwrap();
    assert!(ordinary.query.is_empty());
    for supplied in [
        Value::Int(1),
        Value::Str("1".into()),
        Value::Bool(false),
        Value::Null,
    ] {
        let input = Value::Object(vec![("commit_self".into(), supplied)]);
        assert!(crate::grid_tools::relay_request(&tool, &input, 0).is_err());
    }
}


#[test]
fn generic_catalog_work_authority_is_reserved() {
    for key in ["work_cas", "receipt_operation_key", "work_cas_version", "operation_key", "expected_work_sha256"] {
        for (method, path) in [("GET", "/api/v1/works"), ("POST", "/api/v1/works/:workId/build")] {
            let tool = vec![("method".into(), Value::Str(method.into())), ("path".into(), Value::Str(path.into()))];
            let args = Value::Object(vec![("workId".into(), Value::Str("fixture".into())), (key.into(), Value::Str("fixture".into()))]);
            assert!(crate::grid_tools::relay_request(&tool, &args, 1).is_err());
        }
    }
}
