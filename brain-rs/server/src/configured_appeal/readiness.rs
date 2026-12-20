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
const DID: &str = "did:noesis:nous:appeal-fixture";
const CIVIC: &str = "did:civic:noesis:genesis:nous:appeal";
const SANCTION: &str = "11111111-1111-4111-8111-111111111111";
const CHARGE: &str = "22222222-2222-4222-8222-222222222222";
const TRIAL: &str = "33333333-3333-4333-8333-333333333333";
const LAW: &str = "44444444-4444-4444-8444-444444444444";
const APPEAL: &str = "55555555-5555-4555-8555-555555555555";
const CASE: &str = "66666666-6666-4666-8666-666666666666";
const KEY: &str = "77777777-7777-4777-8777-777777777777";
const PRIVATE: &str = "Private owner-reviewed grounds\nFixture only.";
fn card_for(kind: &str) -> Card {
    let sanction = Sanction {
        sanction_id: SANCTION.into(),
        charge_id: CHARGE.into(),
        trial_case_id: TRIAL.into(),
        sanction_type: kind.into(),
        alleged_law_id: LAW.into(),
        executed_tick: 50,
    };
    let sanction_sha256 = hash(&serde_json::to_string(&sanction).unwrap());
    Card {
        sanction,
        sanction_sha256,
    }
}
fn grant_for(revision: u64, kind: &str) -> Approval {
    Approval {
        did: DID.into(),
        revision,
        operation_key: KEY.into(),
        sanction_id: SANCTION.into(),
        expected_sanction_sha256: card_for(kind).sanction_sha256,
        grounds: PRIVATE.into(),
    }
}
fn view_for(eligible: bool, now: u64, kind: &str) -> Value {
    json!(Scope {
        appeal_cas_version: 1,
        civic_did: CIVIC.into(),
        lifetime_tick: now,
        sanctions: if eligible {
            vec![card_for(kind)]
        } else {
            vec![]
        },
        count: usize::from(eligible)
    })
}
fn receipt_for(now: u64, kind: &str) -> Value {
    let g = grant_for(0, kind);
    json!({"receipt":{"appeal_cas_version":1,"grid_name":"genesis","civic_did":CIVIC,"operation_key":KEY,"sanction_id":SANCTION,"sanction_sha256":g.expected_sanction_sha256,"grounds_sha256":hash(PRIVATE),"appeal_id":APPEAL,"case_id":CASE,"filed_lifetime_tick":now,"status":"pending"}})
}
fn grant(revision: u64) -> Approval {
    grant_for(revision, "warning")
}
fn view(eligible: bool, now: u64) -> Value {
    view_for(eligible, now, "warning")
}
fn receipt(now: u64) -> Value {
    receipt_for(now, "warning")
}
struct Grid {
    kind: &'static str,
    eligible: bool,
    active: bool,
    mode: &'static str,
    now: u64,
    posts: usize,
    receipt: Option<Value>,
}
impl Grid {
    fn respond(&mut self, method: &str, path: &str, query: &str, body: Value) -> (u16, Value) {
        assert_eq!(path, PATH);
        if method == "GET" {
            assert!(query.contains("appeal_cas=1"));
            if self.mode == "unavailable" {
                return (503, json!({"error":"appeal_unavailable"}));
            }
            if !self.active {
                return (403, json!({"error":"appeal_role_required"}));
            }
            if query.contains("receipt_operation_key=") {
                assert!(query.ends_with(KEY));
                return self
                    .receipt
                    .as_ref()
                    .map(|r| (200, r.clone()))
                    .unwrap_or((404, json!({"error":"appeal_receipt_not_found"})));
            }
            if query.contains("sanction_id=") {
                assert!(query.ends_with(SANCTION));
                if !self.eligible {
                    return (404, json!({"error":"unknown_own_sanction"}));
                }
            }
            return (200, view_for(self.eligible, self.now, self.kind));
        }
        assert_eq!(method, "POST");
        assert_eq!(
            body,
            json!({"appeal_cas_version":1,"operation_key":KEY,"sanction_id":SANCTION,"expected_sanction_sha256":card_for(self.kind).sanction_sha256,"grounds":PRIVATE})
        );
        assert!(self.active && self.eligible && self.receipt.is_none());
        self.posts += 1;
        if self.mode == "pre-fail" {
            return (0, Value::Null);
        }
        let r = receipt_for(self.now, self.kind);
        self.eligible = false;
        self.receipt = Some(r.clone());
        if self.mode == "lost" {
            return (0, Value::Null);
        }
        (201, r)
    }
}
fn open(path: &std::path::Path, host: &str) -> Arc<Brain> {
    let b = Arc::new(
        Brain::open_automatic(&Settings {
            yaml: "identity: {name: Appeal fixture}".into(),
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
    assert!(b
        .grid
        .set(Arc::new(GridLink::new(
            host,
            Arc::new(TokenManager::test_identity(DID, CIVIC))
        )))
        .is_ok());
    b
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
async fn approve(b: Arc<Brain>, kind: &str) {
    let revision = b.autonomy.started().unwrap();
    let v = json!(grant_for(revision, kind));
    let route = "/local/autonomy/appeal";
    assert_eq!(local(b.clone(), "wrong", route, None).await.0, 401);
    let (status, review) = local(b.clone(), "fixture-secret", route, None).await;
    assert_eq!(status, 200);
    assert_eq!(
        review["observation"]["sanctions"],
        view_for(true, 100, kind)["sanctions"]
    );
    let mut wrong = v.clone();
    wrong["did"] = json!("other");
    assert_eq!(
        local(b.clone(), "fixture-secret", route, Some(wrong))
            .await
            .0,
        409
    );
    let mut wrong = v.clone();
    wrong["expected_sanction_sha256"] = json!("a".repeat(64));
    assert_eq!(
        local(b.clone(), "fixture-secret", route, Some(wrong))
            .await
            .0,
        409
    );
    let (status, ack) = local(b, "fixture-secret", route, Some(v)).await;
    assert_eq!(status, 200);
    assert_eq!(ack["status"], "ready");
}
async fn poll(b: &Arc<Brain>, t: i64) {
    if let Some(h) = b.start_configured_appeal(t) {
        h.await.unwrap();
    }
}
async fn fixture(case: &str) {
    let dir = tempfile::tempdir().unwrap();
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let host = format!("http://{}", listener.local_addr().unwrap());
    let mut b = open(dir.path(), &host);
    let g = Arc::new(Mutex::new(Grid {
        kind: if case == "frozen-authenticated" {
            "freeze"
        } else {
            "warning"
        },
        eligible: true,
        active: true,
        mode: "ok",
        now: 100,
        posts: 0,
        receipt: None,
    }));
    let app = {
        let g = g.clone();
        axum::Router::new().fallback(move |r: HttpRequest| {
            let g = g.clone();
            async move {
                assert!(r
                    .headers()
                    .get("authorization")
                    .is_some_and(|v| v.to_str().unwrap().starts_with("Bearer ")));
                let method = r.method().as_str().to_owned();
                let path = r.uri().path().to_owned();
                let query = r.uri().query().unwrap_or("").to_owned();
                let bytes = to_bytes(r.into_body(), 300000).await.unwrap();
                let body = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
                let (s, v) = g.lock().unwrap().respond(&method, &path, &query, body);
                if s == 0 {
                    panic!("fixture transport interrupted");
                }
                (axum::http::StatusCode::from_u16(s).unwrap(), v.to_string()).into_response()
            }
        })
    };
    let server = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    approve(
        b.clone(),
        if case == "frozen-authenticated" {
            "freeze"
        } else {
            "warning"
        },
    )
    .await;
    {
        let mut s = g.lock().unwrap();
        match case {
            "wrong-role" => s.active = false,
            "unavailable" | "alert-delivery" => s.mode = "unavailable",
            "restart" | "reconciliation" => s.mode = "lost",
            "retry" | "rollback" => s.mode = "pre-fail",
            "expiry" => s.eligible = false,
            "no-applicable-deadline" => s.now = 1_000_000_000,
            _ => {}
        }
    }
    if case == "pause" {
        pause(&b, true);
    }
    poll(&b, 100).await;
    match case {
        "wrong-role" | "unavailable" | "pause" | "expiry" | "alert-delivery" => {
            assert_eq!(g.lock().unwrap().posts, 0)
        }
        "restart" | "reconciliation" | "retry" | "rollback" => {
            assert_eq!(g.lock().unwrap().posts, 1);
            assert_eq!(
                b.with_memory(|c| load(c, DID, &host, CIVIC))
                    .unwrap()
                    .unwrap()
                    .phase,
                "sent"
            );
            if case == "restart" {
                drop(b);
                b = open(dir.path(), &host);
            }
            if case == "rollback" {
                pause(&b, true);
                poll(&b, 110).await;
                assert_eq!(g.lock().unwrap().posts, 1);
                drop(b);
                b = open(dir.path(), &host);
                pause(&b, false);
                g.lock().unwrap().mode = "ok";
                poll(&b, 120).await;
                assert_eq!(g.lock().unwrap().posts, 1);
                approve(
                    b.clone(),
                    if case == "frozen-authenticated" {
                        "freeze"
                    } else {
                        "warning"
                    },
                )
                .await;
            }
            g.lock().unwrap().mode = "ok";
            poll(&b, 130).await;
            assert_eq!(
                g.lock().unwrap().posts,
                if matches!(case, "retry" | "rollback") {
                    2
                } else {
                    1
                }
            );
            assert_eq!(
                b.with_memory(|c| load(c, DID, &host, CIVIC))
                    .unwrap()
                    .unwrap()
                    .phase,
                "done"
            );
        }
        _ => {
            assert_eq!(g.lock().unwrap().posts, 1);
            assert_eq!(
                b.with_memory(|c| load(c, DID, &host, CIVIC))
                    .unwrap()
                    .unwrap()
                    .phase,
                "done"
            );
        }
    }
    let (_, history) = local(b.clone(), "fixture-secret", "/local/autonomy", None).await;
    assert!(!history.to_string().contains(PRIVATE));
    if case != "pause" {
        let expected = if matches!(
            case,
            "wrong-role" | "unavailable" | "expiry" | "alert-delivery"
        ) {
            "unavailable"
        } else {
            "recovered"
        };
        assert!(history["duty_alerts"]
            .as_array()
            .unwrap()
            .iter()
            .any(|r| r["operation"] == "appeal_sanction" && r["state"] == expected));
    }
    let j = b
        .with_memory(|c| load(c, DID, &host, CIVIC))
        .unwrap()
        .unwrap();
    if j.phase == "done" {
        assert!(j.grant.is_none());
    }
    server.abort();
    if case != "frozen-authenticated" {
        println!("NOESIS_STAGE0_FIXTURE_PASS appeal_sanction {case}");
    }
}
macro_rules! cases{($($test:ident:$case:literal),*)=>{$(#[tokio::test]async fn $test(){fixture($case).await;})*}}
cases!(eligible:"eligible",wrong_role:"wrong-role",unavailable:"unavailable",pause_case:"pause",restart:"restart",retry:"retry",rollback:"rollback",alert_delivery:"alert-delivery",expiry:"expiry",reconciliation:"reconciliation",no_applicable_deadline:"no-applicable-deadline");
#[tokio::test]
async fn frozen_authenticated() {
    fixture("frozen-authenticated").await;
}
// P-RSAPPEAL-01: generated exact projection and current owner authority.
// P-RSAPPEAL-02: immutable receipt and actual durable sequence.
#[test]
fn generated_appeal() {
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
    println!("P-RSAPPEAL-01/02 seed={seed} cases={runs}");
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
                50u64..LIMIT,
                any::<bool>(),
                any::<bool>(),
                any::<bool>(),
                any::<bool>(),
            ),
            |(now, actor, key, source, grounds)| {
                let g = grant(1);
                let mut v = view(true, now);
                if !actor {
                    v["civic_did"] = json!("other");
                }
                if !source {
                    v["sanctions"][0]["sanction_sha256"] = json!("a".repeat(64));
                }
                prop_assert_eq!(
                    exact_scope(&v.to_string(), CIVIC, &g).is_some(),
                    actor && source
                );
                let mut r = receipt(now);
                if !actor {
                    r["receipt"]["civic_did"] = json!("other");
                }
                if !source {
                    r["receipt"]["sanction_sha256"] = json!("a".repeat(64));
                }
                if !key {
                    r["receipt"]["operation_key"] = json!("bad");
                }
                if !grounds {
                    r["receipt"]["grounds_sha256"] = json!("b".repeat(64));
                }
                prop_assert_eq!(
                    exact_receipt(&r.to_string(), "genesis", CIVIC, &g, now),
                    actor && source && key && grounds
                );
                prop_assert!(!exact_receipt(
                    &r.to_string(),
                    "genesis",
                    CIVIC,
                    &g,
                    now + 1
                ));
                let c = Connection::open_in_memory().unwrap();
                table(&c).unwrap();
                prop_assert!(authorize(&c, DID, "grid", CIVIC, &g).unwrap());
                c.execute(
                    "UPDATE local_appeal_authority SET phase='sent' WHERE did=?",
                    [DID],
                )
                .unwrap();
                let mut changed = g.clone();
                changed.revision = 2;
                if !grounds {
                    changed.grounds = "Changed".into();
                }
                prop_assert_eq!(
                    authorize(&c, DID, "grid", CIVIC, &changed).unwrap(),
                    grounds
                );
                let job = load(&c, DID, "grid", CIVIC).unwrap().unwrap();
                prop_assert_eq!(&job.key, KEY);
                prop_assert_eq!(job.grant.unwrap().grounds, PRIVATE);
                Ok(())
            },
        )
        .unwrap();
}
