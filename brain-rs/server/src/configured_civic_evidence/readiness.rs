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
use std::sync::Mutex;
use tower::ServiceExt;
const DID: &str = "did:noesis:nous:evidence-fixture";
const CIVIC: &str = "did:civic:noesis:genesis:nous:evidence";
const OTHER: &str = "did:civic:noesis:other";
const ACCUSED: &str = "did:civic:noesis:accused";
const LAW: &str = "22222222-2222-4222-8222-222222222222";
const TARGET: &str = "11111111-1111-4111-8111-111111111111";
const KEY: &str = "77777777-7777-4777-8777-777777777777";
const PRIVATE: &str = "Exact private case evidence fixture";
fn sel() -> Selection {
    Selection {
        accused_civic_did: ACCUSED.into(),
        cited_law_id: LAW.into(),
        evidence_event_ids: vec![12],
    }
}
fn source(index: usize) -> Value {
    let sent = json!({"kind":"fine","amount_wei":"100","duration_ticks":null});
    let complaint = json!({"selection":sel(),"law":{"law":{"id":LAW,"status":"active","description":"Review exact law"},"proposal_id":TARGET,"law_sha256":"a".repeat(64),"sentence":sent},"evidence":[{"id":12,"event_type":"nous.direct_message","actor_did":if index==0{CIVIC}else{OTHER},"event_hash":"a".repeat(64),"payload":{"targetDid":ACCUSED,"marker":PRIVATE}}],"complainant":if index==0{CIVIC}else{OTHER}});
    let charge = json!({"investigation_id":TARGET,"complaint_id":TARGET,"officer_law_id":LAW,"complaint":complaint,"sentence":sent});
    [complaint,charge.clone(),json!({"case_id":TARGET,"charge_id":TARGET,"kind":"trial","deadline":150,"charge":charge,"appeal_grounds":null}),json!({"charge_id":TARGET,"trial_case_id":TARGET,"accused_civic_did":ACCUSED,"officer_law_id":LAW,"evidence_sha256":"a".repeat(64),"sentence":sent,"decided_tick":50})][index].clone()
}
fn source_hash(index: usize) -> String {
    hash(&source(index).to_string())
}
fn envelope(index: usize, now: u64, did: &str, eligible: bool) -> Value {
    let c = json!({"source_json":source(index).to_string(),"source_sha256":source_hash(index)});
    if index == 0 {
        json!({"civic_cas_version":1,"civic_did":did,"lifetime_tick":now,"candidate":c})
    } else {
        json!({"civic_cas_version":1,"civic_did":did,"lifetime_tick":now,"candidates":if eligible{vec![c]}else{vec![]},"count":usize::from(eligible)})
    }
}
fn grant(revision: u64) -> Approval {
    Approval {
        did: DID.into(),
        revision,
        operation_key: KEY.into(),
        selection: sel(),
        expected_source_sha256: source_hash(0),
    }
}
struct Grid {
    index: usize,
    active: bool,
    eligible: bool,
    mode: &'static str,
    now: u64,
    posts: Vec<Value>,
    receipt: Option<Value>,
    expire_after_read: bool,
    reads: usize,
    model_calls: usize,
}
impl Grid {
    fn respond(&mut self, method: &str, path: &str, query: &str, body: Value) -> (u16, Value) {
        if path == "/api/show" {
            return (
                200,
                json!({"model_info":{"general.architecture":"fixture"}}),
            );
        }
        if path == "/api/chat" {
            assert_eq!(body["messages"][0]["content"], SYSTEM);
            assert!(body.get("tools").is_none());
            let prompt: Value =
                serde_json::from_str(body["messages"][1]["content"].as_str().unwrap()).unwrap();
            assert_eq!(prompt["source"], source(self.index));
            self.model_calls += 1;
            return (
                200,
                json!({"message":{"content":if self.index==1{"{\"choice\":\"charge\"}"}else{"{\"choice\":\"guilty\"}"}},"done":true,"eval_count":1,"prompt_eval_count":1}),
            );
        }
        let action = if path == "/api/v1/police/complaint" || path == "/api/v1/police/complaints" {
            0
        } else if path.starts_with("/api/v1/court/") {
            2
        } else if path.ends_with("/execute-sanction")
            || query.contains("action=police_execute_sanction")
        {
            3
        } else if path == "/api/v1/police/charge" || query.contains("action=police_charge") {
            1
        } else {
            return (403, json!({"error":"different_role"}));
        };
        if action != self.index {
            return (403, json!({"error":"different_role"}));
        }
        if method == "GET" || (action == 0 && body["civic_preview_version"].as_u64() == Some(1)) {
            if method == "GET" {
                assert!(query.contains("civic_cas=1"));
            } else {
                assert_eq!(body, json!({"civic_preview_version":1,"selection":sel()}));
            }
            if self.mode == "unavailable" {
                return (503, json!({"error":"unavailable"}));
            }
            if !self.active {
                return (403, json!({"error":"wrong-role"}));
            }
            if query.contains("receipt_operation_key=") {
                return self
                    .receipt
                    .as_ref()
                    .map(|r| (200, r.clone()))
                    .unwrap_or((404, json!({"error":ERRORS[action]})));
            }
            self.reads += 1;
            let eligible = self.eligible && !(self.expire_after_read && self.reads >= 2);
            if action == 0 && !eligible {
                return (404, json!({"error":"complaint_source_not_found"}));
            }
            return (200, envelope(action, self.now, CIVIC, eligible));
        }
        let key = body["operation_key"].as_str().unwrap();
        assert!(op(key));
        let mut expected = json!({"civic_cas_version":1,"operation_key":key,"expected_source_sha256":source_hash(action)});
        if action == 0 {
            expected["selection"] = json!(sel())
        } else if action == 1 {
            expected["investigation_id"] = json!(TARGET)
        } else if action == 2 {
            expected["vote"] = json!("guilty")
        }
        assert_eq!(body, expected);
        assert!(self.active && self.eligible && self.receipt.is_none());
        self.posts.push(body.clone());
        if self.mode == "pre-fail" {
            return (0, Value::Null);
        }
        let r = json!({"receipt":{"civic_cas_version":1,"grid_name":"genesis","civic_did":CIVIC,"action":ACTIONS[action],"operation_key":key,"target_id":if action==0{key}else{TARGET},"source_sha256":source_hash(action),"result_id":TARGET,"lifetime_tick":self.now,"choice":if action==2{Some("guilty")}else if action==3{Some("fine")}else{None}}});
        self.receipt = Some(r.clone());
        self.eligible = false;
        if self.mode == "lost" {
            return (0, Value::Null);
        }
        (201, r)
    }
}
fn open(path: &std::path::Path, host: &str) -> Arc<Brain> {
    let b = Arc::new(
        Brain::open_automatic(&Settings {
            yaml: "identity: {name: Evidence fixture}".into(),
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
fn pause(b: &Brain, pressed: bool) {
    let revision = b.autonomy.snapshot(DID, 0, None, None).unwrap()["revision"]
        .as_u64()
        .unwrap();
    assert!(b.autonomy.change(
        Change {
            did: DID.into(),
            revision,
            mode: None,
            paused: Some(pressed),
            approve: None,
            decline: None
        },
        1
    ));
}
async fn local(b: Arc<Brain>, secret: &str, path: &str, body: Option<Value>) -> (u16, Value) {
    let app = crate::http::router(Arc::new(crate::http::App {
        brain: b,
        secret: "fixture-secret".into(),
        streaming: Default::default(),
        cohere: crate::transcribe::Cohere::from_env(&|_| None),
    }));
    let response = app
        .oneshot(
            HttpRequest::builder()
                .method(if body.is_some() { "POST" } else { "GET" })
                .uri(path)
                .header("X-Brain-Secret", secret)
                .body(Body::from(body.map(|v| v.to_string()).unwrap_or_default()))
                .unwrap(),
        )
        .await
        .unwrap();
    let status = response.status().as_u16();
    let bytes = to_bytes(response.into_body(), 300000).await.unwrap();
    (
        status,
        serde_json::from_slice(&bytes).unwrap_or(Value::Null),
    )
}
async fn approve(b: Arc<Brain>) {
    let encoded = url::form_urlencoded::Serializer::new(String::new())
        .append_pair("selected", &json!(sel()).to_string())
        .finish();
    let url = format!("/local/autonomy/complaint?{encoded}");
    let path = "/local/autonomy/complaint";
    assert_eq!(local(b.clone(), "wrong", &url, None).await.0, 401);
    let (status, review) = local(b.clone(), "fixture-secret", &url, None).await;
    assert_eq!(status, 200);
    assert_eq!(
        review["observation"]["candidate"]["source_sha256"],
        source_hash(0)
    );
    let g = json!(grant(b.autonomy.started().unwrap()));
    let mut wrong = g.clone();
    wrong["expected_source_sha256"] = json!("b".repeat(64));
    assert_eq!(
        local(b.clone(), "fixture-secret", path, Some(wrong))
            .await
            .0,
        409
    );
    assert_eq!(local(b, "fixture-secret", path, Some(g)).await.0, 200);
}
async fn poll(b: &Arc<Brain>, tick: i64) {
    if let Some(h) = b.start_civic_evidence(tick) {
        h.await.unwrap()
    }
}
async fn fixture(index: usize, case: &str) {
    let dir = tempfile::tempdir().unwrap();
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let host = format!("http://{}", listener.local_addr().unwrap());
    let mut b = open(dir.path(), &host);
    let g = Arc::new(Mutex::new(Grid {
        index,
        active: true,
        eligible: true,
        mode: "ok",
        now: 100,
        posts: vec![],
        receipt: None,
        expire_after_read: false,
        reads: 0,
        model_calls: 0,
    }));
    let app = {
        let g = g.clone();
        axum::Router::new().fallback(move |r: HttpRequest| {
            let g = g.clone();
            async move {
                let method = r.method().as_str().to_owned();
                let path = r.uri().path().to_owned();
                let query = r.uri().query().unwrap_or("").to_owned();
                if !path.starts_with("/api/show") && !path.starts_with("/api/chat") {
                    assert!(r
                        .headers()
                        .get("authorization")
                        .is_some_and(|v| v.to_str().unwrap().starts_with("Bearer ")))
                }
                let bytes = to_bytes(r.into_body(), 300000).await.unwrap();
                let body = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
                let (s, v) = g.lock().unwrap().respond(&method, &path, &query, body);
                if s == 0 {
                    panic!("fixture transport interrupted")
                }
                (axum::http::StatusCode::from_u16(s).unwrap(), v.to_string()).into_response()
            }
        })
    };
    let server = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    if index == 0 {
        approve(b.clone()).await
    }
    {
        let mut grid = g.lock().unwrap();
        match case {
            "wrong-role" => grid.active = false,
            "unavailable" | "alert-delivery" => grid.mode = "unavailable",
            "restart" | "reconciliation" => grid.mode = "lost",
            "retry" | "rollback" => grid.mode = "pre-fail",
            "expiry" => {
                if index == 0 {
                    grid.eligible = false
                } else {
                    grid.expire_after_read = true
                }
            }
            "near-deadline" => grid.now = 149,
            "no-applicable-deadline" => grid.now = 100_000_000,
            _ => {}
        }
    }
    if case == "pause" {
        pause(&b, true)
    }
    poll(&b, 100).await;
    match case {
        "wrong-role" | "unavailable" | "pause" | "expiry" | "alert-delivery" => {
            assert!(g.lock().unwrap().posts.is_empty())
        }
        "restart" | "reconciliation" | "retry" | "rollback" => {
            assert_eq!(g.lock().unwrap().posts.len(), 1);
            assert!(b
                .with_memory(|c| jobs(c, DID, &host, CIVIC))
                .unwrap()
                .iter()
                .any(|j| j.index == index && j.state == "sent"));
            if case == "restart" {
                drop(b);
                b = open(dir.path(), &host)
            }
            if case == "rollback" {
                pause(&b, true);
                poll(&b, 110).await;
                assert_eq!(g.lock().unwrap().posts.len(), 1);
                drop(b);
                b = open(dir.path(), &host);
                pause(&b, false);
                g.lock().unwrap().mode = "ok";
                if index == 0 {
                    poll(&b, 120).await;
                    assert_eq!(g.lock().unwrap().posts.len(), 1);
                    approve(b.clone()).await
                }
            }
            g.lock().unwrap().mode = "ok";
            poll(&b, 130).await;
            assert_eq!(
                g.lock().unwrap().posts.len(),
                if matches!(case, "retry" | "rollback") {
                    2
                } else {
                    1
                }
            );
            assert!(b
                .with_memory(|c| jobs(c, DID, &host, CIVIC))
                .unwrap()
                .iter()
                .any(|j| j.index == index && j.state == "done"));
        }
        _ => {
            assert_eq!(g.lock().unwrap().posts.len(), 1);
            assert!(b
                .with_memory(|c| jobs(c, DID, &host, CIVIC))
                .unwrap()
                .iter()
                .any(|j| j.index == index && j.state == "done"))
        }
    }
    let (_, history) = local(b.clone(), "fixture-secret", "/local/autonomy", None).await;
    assert!(!history.to_string().contains(PRIVATE));
    if matches!(case, "unavailable" | "alert-delivery") {
        assert!(history["duty_alerts"]
            .as_array()
            .unwrap()
            .iter()
            .any(|r| r["operation"] == ACTIONS[index] && r["state"] == "unavailable"));
    }
    if matches!(index, 1 | 2) && !g.lock().unwrap().posts.is_empty() {
        assert_eq!(g.lock().unwrap().model_calls, 1)
    }
    assert!(
        !serde_json::to_string(&b.with_memory(|c| jobs(c, DID, &host, CIVIC)).unwrap())
            .unwrap()
            .contains(PRIVATE)
    );
    server.abort();
    println!("NOESIS_STAGE0_FIXTURE_PASS {} {}", ACTIONS[index], case);
}
#[tokio::test]
async fn complaint_eligible() {
    fixture(0, "eligible").await;
}
#[tokio::test]
async fn complaint_wrong_role() {
    fixture(0, "wrong-role").await;
}
#[tokio::test]
async fn complaint_unavailable() {
    fixture(0, "unavailable").await;
}
#[tokio::test]
async fn complaint_pause() {
    fixture(0, "pause").await;
}
#[tokio::test]
async fn complaint_restart() {
    fixture(0, "restart").await;
}
#[tokio::test]
async fn complaint_retry() {
    fixture(0, "retry").await;
}
#[tokio::test]
async fn complaint_rollback() {
    fixture(0, "rollback").await;
}
#[tokio::test]
async fn complaint_alert() {
    fixture(0, "alert-delivery").await;
}
#[tokio::test]
async fn complaint_expiry() {
    fixture(0, "expiry").await;
}
#[tokio::test]
async fn complaint_reconciliation() {
    fixture(0, "reconciliation").await;
}
#[tokio::test]
async fn complaint_deadline() {
    fixture(0, "no-applicable-deadline").await;
}
#[tokio::test]
async fn charge_eligible() {
    fixture(1, "eligible").await;
}
#[tokio::test]
async fn charge_wrong_role() {
    fixture(1, "wrong-role").await;
}
#[tokio::test]
async fn charge_unavailable() {
    fixture(1, "unavailable").await;
}
#[tokio::test]
async fn charge_pause() {
    fixture(1, "pause").await;
}
#[tokio::test]
async fn charge_restart() {
    fixture(1, "restart").await;
}
#[tokio::test]
async fn charge_retry() {
    fixture(1, "retry").await;
}
#[tokio::test]
async fn charge_rollback() {
    fixture(1, "rollback").await;
}
#[tokio::test]
async fn charge_alert() {
    fixture(1, "alert-delivery").await;
}
#[tokio::test]
async fn charge_expiry() {
    fixture(1, "expiry").await;
}
#[tokio::test]
async fn charge_reconciliation() {
    fixture(1, "reconciliation").await;
}
#[tokio::test]
async fn charge_deadline() {
    fixture(1, "no-applicable-deadline").await;
}
#[tokio::test]
async fn court_eligible() {
    fixture(2, "eligible").await;
}
#[tokio::test]
async fn court_wrong_role() {
    fixture(2, "wrong-role").await;
}
#[tokio::test]
async fn court_unavailable() {
    fixture(2, "unavailable").await;
}
#[tokio::test]
async fn court_pause() {
    fixture(2, "pause").await;
}
#[tokio::test]
async fn court_restart() {
    fixture(2, "restart").await;
}
#[tokio::test]
async fn court_retry() {
    fixture(2, "retry").await;
}
#[tokio::test]
async fn court_rollback() {
    fixture(2, "rollback").await;
}
#[tokio::test]
async fn court_alert() {
    fixture(2, "alert-delivery").await;
}
#[tokio::test]
async fn court_expiry() {
    fixture(2, "expiry").await;
}
#[tokio::test]
async fn court_reconciliation() {
    fixture(2, "reconciliation").await;
}
#[tokio::test]
async fn court_deadline() {
    fixture(2, "near-deadline").await;
}
#[tokio::test]
async fn sanction_eligible() {
    fixture(3, "eligible").await;
}
#[tokio::test]
async fn sanction_wrong_role() {
    fixture(3, "wrong-role").await;
}
#[tokio::test]
async fn sanction_unavailable() {
    fixture(3, "unavailable").await;
}
#[tokio::test]
async fn sanction_pause() {
    fixture(3, "pause").await;
}
#[tokio::test]
async fn sanction_restart() {
    fixture(3, "restart").await;
}
#[tokio::test]
async fn sanction_retry() {
    fixture(3, "retry").await;
}
#[tokio::test]
async fn sanction_rollback() {
    fixture(3, "rollback").await;
}
#[tokio::test]
async fn sanction_alert() {
    fixture(3, "alert-delivery").await;
}
#[tokio::test]
async fn sanction_expiry() {
    fixture(3, "expiry").await;
}
#[tokio::test]
async fn sanction_reconciliation() {
    fixture(3, "reconciliation").await;
}
#[tokio::test]
async fn sanction_deadline() {
    fixture(3, "no-applicable-deadline").await;
}
// P-RSCIVICEVIDENCE-01/P-RSCIVICEVIDENCE-02: generated exact source and immutable receipt binding.
#[test]
fn generated_scope_and_receipt() {
    use proptest::{
        prelude::*,
        test_runner::{Config, RngSeed, TestRunner},
    };
    let seed = std::env::var("PBT_SEED")
        .ok()
        .and_then(|s| s.parse().ok())
        .unwrap_or(1729u64);
    let cases = std::env::var("PBT_CASES")
        .ok()
        .and_then(|s| s.parse().ok())
        .unwrap_or(1000u32);
    println!("[P-RSCIVICEVIDENCE-01/P-RSCIVICEVIDENCE-02] seed={seed} cases={cases}");
    let mut runner = TestRunner::new(Config {
        cases,
        rng_seed: RngSeed::Fixed(seed),
        failure_persistence: None,
        ..Config::default()
    });
    runner.run(&(0usize..4,1u64..150,any::<bool>(),any::<bool>(),any::<bool>()),|(index,now,actor,exact,key)|{
        let mut response=envelope(index,now,if actor{CIVIC}else{OTHER},true);
        let candidate=if index==0{&mut response["candidate"]}else{&mut response["candidates"][0]};
        if !exact{candidate["source_json"]=json!(format!("{} ",candidate["source_json"].as_str().unwrap()));}
        prop_assert_eq!(view(index,&response.to_string(),CIVIC).is_some(),actor&&exact&&(index!=3||now>=50));
        let j=Job{index:2,target:TARGET.into(),key:KEY.into(),hash:"a".repeat(64),floor:now,choice:Some("guilty".into()),state:"sent".into(),grant:None};
        let r=json!({"receipt":{"civic_cas_version":1,"grid_name":"genesis","civic_did":if actor{CIVIC}else{OTHER},"action":"court_vote","operation_key":if key{KEY}else{TARGET},"target_id":TARGET,"source_sha256":if exact{"a".repeat(64)}else{"b".repeat(64)},"result_id":TARGET,"lifetime_tick":now,"choice":"guilty"}});
        prop_assert_eq!(receipt(&r.to_string(),&j,"genesis",CIVIC),actor&&exact&&key);
        Ok(())
    }).unwrap();
}
