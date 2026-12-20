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
const DID: &str = "did:noesis:nous:police-readiness";
const CIVIC: &str = "did:civic:noesis:genesis:nous:police";
const TARGET: &str = "11111111-1111-4111-8111-111111111111";
const LAW: &str = "22222222-2222-4222-8222-222222222222";
const RESULT: &str = "33333333-3333-4333-8333-333333333333";
const KEY: &str = "44444444-4444-4444-8444-444444444444";
fn row(action: Action) -> Candidate {
    Candidate {
        action,
        target_id: TARGET.into(),
        officer_law_id: LAW.into(),
        source_sha256: "a".repeat(64),
        sanction_type: (action == Action::ExecuteSanction).then(|| "warning".into()),
    }
}
fn view(rows: &[Candidate], now: u64) -> Value {
    json!({"police_cas_version":1,"civic_did":CIVIC,"lifetime_tick":now,"candidates":rows,"count":rows.len()})
}
fn envelope(r: &Value) -> Value {
    json!({"police_cas_version":1,"civic_did":CIVIC,"receipt":r})
}
fn receipt(row: &Candidate, key: &str, tick: u64) -> Value {
    let mut r = serde_json::to_value(row).unwrap();
    r["operation_key"] = json!(key);
    r["civic_did"] = json!(CIVIC);
    r["result_id"] = json!(RESULT);
    r["executed_lifetime_tick"] = json!(tick);
    r
}
struct Grid {
    row: Candidate,
    now: u64,
    active: bool,
    eligible: bool,
    mode: &'static str,
    posts: Vec<String>,
    receipt: Option<Value>,
}
impl Grid {
    fn respond(&mut self, method: &str, path: &str, query: &str, body: Value) -> (u16, Value) {
        if method == "GET" {
            assert_eq!(path, PATH);
            assert!(query.contains("police_cas=1"));
            if self.mode == "unavailable" {
                return (503, json!({"error":"police_unavailable"}));
            }
            if let Some((_, key)) = query.split_once("receipt_operation_key=") {
                return self
                    .receipt
                    .as_ref()
                    .filter(|r| r["operation_key"].as_str() == Some(key))
                    .map(|r| (200, envelope(r)))
                    .unwrap_or((404, json!({"error":"police_receipt_not_found"})));
            }
            if !self.active {
                return (403, json!({"error":"police_officer_required"}));
            }
            return (
                200,
                view(
                    if self.eligible {
                        std::slice::from_ref(&self.row)
                    } else {
                        &[]
                    },
                    self.now,
                ),
            );
        }
        assert_eq!(method, "POST");
        assert!(self.active && self.eligible);
        let key = body["operation_key"].as_str().unwrap().to_owned();
        let (request, _) = self.row.request(&key).unwrap();
        assert_eq!(path, request.path);
        assert_eq!(
            body,
            serde_json::from_str::<Value>(
                &noesis_brain::json::dumps_compact(request.body.as_ref().unwrap()).unwrap()
            )
            .unwrap()
        );
        self.posts.push(key.clone());
        if self.mode == "pre-fail" {
            return (0, Value::Null);
        }
        assert!(self.receipt.is_none());
        let r = receipt(&self.row, &key, self.now);
        self.receipt = Some(r.clone());
        self.eligible = false;
        if self.mode == "lost" {
            return (0, Value::Null);
        }
        (201, envelope(&r))
    }
}
fn open(path: &std::path::Path, host: &str) -> Arc<Brain> {
    let brain = Arc::new(
        Brain::open_automatic(&Settings {
            yaml: "identity: {name: Police fixture}".into(),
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
    assert!(brain
        .grid
        .set(Arc::new(GridLink::new(
            host,
            Arc::new(TokenManager::test_identity(DID, CIVIC))
        )))
        .is_ok());
    brain
}
fn pause(brain: &Brain, paused: bool) {
    let revision = brain.autonomy.snapshot(DID, 0, None, None).unwrap()["revision"]
        .as_u64()
        .unwrap();
    assert!(brain.autonomy.change(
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
async fn poll(brain: &Arc<Brain>, tick: i64) {
    if let Some(t) = brain.start_configured_police(tick) {
        t.await.unwrap();
    }
}
async fn alerts(brain: Arc<Brain>, action: Action, state: &str) {
    let app = crate::http::router(Arc::new(crate::http::App {
        brain,
        secret: "fixture-secret".into(),
        streaming: Default::default(),
        cohere: crate::transcribe::Cohere::from_env(&|_| None),
    }));
    let response = app
        .oneshot(
            HttpRequest::builder()
                .uri("/local/autonomy")
                .header("X-Brain-Secret", "fixture-secret")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), 200);
    let body = to_bytes(response.into_body(), 300000).await.unwrap();
    let v: Value = serde_json::from_slice(&body).unwrap();
    assert!(
        v["duty_alerts"]
            .as_array()
            .unwrap()
            .iter()
            .any(|r| r["operation"] == action.duty().name() && r["state"] == state),
        "{v}"
    );
}
async fn fixture(action: Action, case: &str) {
    let dir = tempfile::tempdir().unwrap();
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let host = format!("http://{}", listener.local_addr().unwrap());
    let mut brain = open(dir.path(), &host);
    let grid = Arc::new(Mutex::new(Grid {
        row: row(action),
        now: if case == "no-applicable-deadline" {
            1_000_000_000
        } else {
            100
        },
        active: case != "wrong-role",
        eligible: true,
        mode: match case {
            "unavailable" => "unavailable",
            "restart" | "reconciliation" => "lost",
            "retry" | "rollback" | "alert-delivery" | "expiry" => "pre-fail",
            _ => "ok",
        },
        posts: vec![],
        receipt: None,
    }));
    let app = {
        let grid = grid.clone();
        axum::Router::new().fallback(move |r: HttpRequest| {
            let grid = grid.clone();
            async move {
                assert!(r
                    .headers()
                    .get("authorization")
                    .is_some_and(|h| h.to_str().unwrap().starts_with("Bearer ")));
                let method = r.method().as_str().to_owned();
                let path = r.uri().path().to_owned();
                let query = r.uri().query().unwrap_or("").to_owned();
                let bytes = to_bytes(r.into_body(), 300000).await.unwrap();
                let body = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
                let (s, v) = grid.lock().unwrap().respond(&method, &path, &query, body);
                if s == 0 {
                    panic!("fixture transport interrupted");
                }
                (axum::http::StatusCode::from_u16(s).unwrap(), v.to_string()).into_response()
            }
        })
    };
    let server = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    if case == "pause" {
        pause(&brain, true);
    }
    poll(&brain, 100).await;
    match case {
        "wrong-role" | "unavailable" | "pause" => assert!(grid.lock().unwrap().posts.is_empty()),
        "restart" | "reconciliation" | "retry" | "rollback" | "alert-delivery" | "expiry" => {
            assert_eq!(grid.lock().unwrap().posts.len(), 1);
            if case == "restart" {
                drop(brain);
                brain = open(dir.path(), &host);
            }
            if case == "rollback" {
                pause(&brain, true);
                poll(&brain, 110).await;
                assert_eq!(grid.lock().unwrap().posts.len(), 1);
                drop(brain);
                brain = open(dir.path(), &host);
                pause(&brain, false);
            }
            {
                let mut g = grid.lock().unwrap();
                g.mode = if case == "alert-delivery" {
                    "unavailable"
                } else {
                    "ok"
                };
                if case == "expiry" {
                    g.eligible = false;
                }
            }
            poll(&brain, 120).await;
            {
                let g = grid.lock().unwrap();
                if matches!(case, "retry" | "rollback") {
                    assert_eq!(g.posts.len(), 2);
                    assert_eq!(g.posts[0], g.posts[1]);
                    assert!(g.receipt.is_some());
                } else {
                    assert_eq!(g.posts.len(), 1);
                }
            }
            alerts(
                brain.clone(),
                action,
                if matches!(case, "alert-delivery" | "expiry") {
                    "unavailable"
                } else {
                    "recovered"
                },
            )
            .await;
        }
        _ => {
            assert_eq!(grid.lock().unwrap().posts.len(), 1);
            alerts(brain.clone(), action, "recovered").await;
        }
    }
    server.abort();
    println!(
        "NOESIS_STAGE0_FIXTURE_PASS {} {}",
        action.duty().name(),
        case
    );
}
macro_rules! cases {
    ($action:ident,$mod:ident) => {
        mod $mod {
            use super::*;
            #[tokio::test]
            async fn eligible() {
                fixture(Action::$action, "eligible").await;
            }
            #[tokio::test]
            async fn wrong_role() {
                fixture(Action::$action, "wrong-role").await;
            }
            #[tokio::test]
            async fn unavailable() {
                fixture(Action::$action, "unavailable").await;
            }
            #[tokio::test]
            async fn pause() {
                fixture(Action::$action, "pause").await;
            }
            #[tokio::test]
            async fn restart() {
                fixture(Action::$action, "restart").await;
            }
            #[tokio::test]
            async fn retry() {
                fixture(Action::$action, "retry").await;
            }
            #[tokio::test]
            async fn rollback() {
                fixture(Action::$action, "rollback").await;
            }
            #[tokio::test]
            async fn alert_delivery() {
                fixture(Action::$action, "alert-delivery").await;
            }
            #[tokio::test]
            async fn expiry() {
                fixture(Action::$action, "expiry").await;
            }
            #[tokio::test]
            async fn reconciliation() {
                fixture(Action::$action, "reconciliation").await;
            }
            #[tokio::test]
            async fn no_applicable_deadline() {
                fixture(Action::$action, "no-applicable-deadline").await;
            }
        }
    };
}
cases!(ExecuteSanction, sanction);
cases!(InvestigateComplaint, complaint);
cases!(InvestigateDispute, dispute);

// P-POLCONFIG-01/02: generated authoritative projection and receipt mutations.
#[test]
fn generated_projection_receipt() {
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
    println!("P-POLCONFIG-01/02 seed={seed} cases={runs}");
    let mut runner = TestRunner::new_with_rng(
        Config {
            cases: runs,
            failure_persistence: None,
            ..Config::default()
        },
        TestRng::from_seed(RngAlgorithm::ChaCha, &[seed.to_le_bytes(); 4].concat()),
    );
    runner
        .run(
            &(
                0u8..3,
                1u64..LIMIT,
                any::<bool>(),
                any::<bool>(),
                any::<bool>(),
            ),
            |(a, t, actor, key, hash)| {
                let row = row([
                    Action::ExecuteSanction,
                    Action::InvestigateComplaint,
                    Action::InvestigateDispute,
                ][a as usize]);
                let mut v = view(std::slice::from_ref(&row), t);
                if !actor {
                    v["civic_did"] = json!("other");
                }
                if !hash {
                    v["candidates"][0]["source_sha256"] = json!("bad");
                }
                prop_assert_eq!(snapshot(&v.to_string(), CIVIC).is_some(), actor && hash);
                let mut r = receipt(&row, KEY, t);
                if !actor {
                    r["civic_did"] = json!("other");
                }
                if !key {
                    r["operation_key"] = json!("bad");
                }
                if !hash {
                    r["source_sha256"] = json!("b".repeat(64));
                }
                prop_assert_eq!(
                    exact_receipt(&envelope(&r).to_string(), CIVIC, &row, KEY, t),
                    actor && key && hash
                );
                r["executed_lifetime_tick"] = json!(t - 1);
                prop_assert!(!exact_receipt(
                    &envelope(&r).to_string(),
                    CIVIC,
                    &row,
                    KEY,
                    t
                ));
                Ok(())
            },
        )
        .unwrap();
}

// P-POLCONFIG-02: generated sequences exercise the actual durable selection logic.
#[test]
fn generated_journal_sequence() {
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
    println!("P-POLCONFIG-02 journal sequence seed={seed} cases={runs}");
    let mut runner = TestRunner::new_with_rng(
        Config {
            cases: runs,
            failure_persistence: None,
            ..Config::default()
        },
        TestRng::from_seed(RngAlgorithm::ChaCha, &[seed.to_le_bytes(); 4].concat()),
    );
    runner.run(&proptest::collection::vec((0u8..3,any::<bool>(),any::<bool>()),1..7), |seq| {
        let c=Connection::open_in_memory().unwrap();
        let mut keys=std::collections::HashMap::new();
        for (i,(a,available,changed)) in seq.into_iter().enumerate() {
            let mut r=row([Action::ExecuteSanction,Action::InvestigateComplaint,Action::InvestigateDispute][a as usize]);
            if changed{r.source_sha256="b".repeat(64);}
            let view=(i as u64+100,vec![r]);
            let got=choose(&c,"grid",DID,CIVIC,available.then_some(&view)).unwrap();
            if let Some(job)=got {
                let fingerprint=serde_json::to_string(&job.row).unwrap();
                if let Some((key,floor))=keys.insert(fingerprint,(job.key.clone(),job.floor)) {
                    prop_assert_eq!(&job.key,&key);prop_assert_eq!(job.floor,floor);
                }
                prop_assert!(job.floor<=view.0);
                let count:i64=c.query_row("SELECT COUNT(*) FROM local_police_pending WHERE grid='grid' AND did=? AND civic=? AND key=?",params![DID,CIVIC,job.key],|r|r.get(0)).unwrap();
                prop_assert_eq!(count,1);
                prop_assert!(choose(&c,"other-grid",DID,CIVIC,None).unwrap().is_none());
            }
        }
        Ok(())
    }).unwrap();
}
