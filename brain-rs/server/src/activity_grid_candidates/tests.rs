//! P-GRIDPLAN-01 and P-GRIDPLAN-02 actual shadow comparison and receipt accounting.
use super::*;
use crate::brain::{LlmSettings, Provider, Settings};
use crate::grid::TokenManager;
use axum::{
    body::{to_bytes, Body},
    extract::Request as HttpRequest,
    response::IntoResponse,
};
use std::sync::Mutex;
use tower::ServiceExt;
const DID: &str = "did:noesis:nous:physics-fixture";
const CIVIC: &str = "did:civic:noesis:genesis:nous:physics";
const KEY: &str = "11111111-1111-4111-8111-111111111111";
fn spec() -> Value {
    json!({"mass_kg":1000,"massIn_kg":1000,"massOut_kg":900,"energyIn_J":5000,"energyOut_J":4000,"load_N":100,"yield_N":300,"dissipated_W":50,"radiated_W":80,"generation_W":200,"consumption_W":150,"altitude_km":420})
}
fn env() -> Value {
    json!({"name":"Earth-orbit","gravity_ms2":9.81,"solar_constant_wm2":1361,"orbital_ref_radius_km":6371,"light_delay_ms":0,"min_stable_altitude_km":160})
}
fn env_hash() -> String {
    hash_numbers(&env(), &ENV_KEYS, b"Earth-orbit\0").unwrap()
}
fn view(eligible: bool) -> Value {
    json!({"comparison_cas_version":1,"grid_name":"genesis","civic_did":CIVIC,"lifetime_tick":100,"eligible":eligible,"environments":[{"environment":env(),"environment_sha256":env_hash()}],"count":1})
}
fn grant(id: &str, revision: u64, task: u64) -> Grant {
    Grant {
        did: DID.into(),
        policy_revision: 0,
        goal_id: id.into(),
        goal_revision: revision,
        task_id: task,
        plan_id: KEY.into(),
        env: "Earth-orbit".into(),
        expected_environment_sha256: env_hash(),
        spec: spec(),
        check_budget: 5,
        relevance: 8000,
        public_spec: true,
    }
}
fn receipt(g: &Grant) -> Value {
    json!({"receipt":{"comparison_cas_version":1,"grid_name":"genesis","civic_did":CIVIC,"operation_key":g.plan_id,"environment_sha256":g.expected_environment_sha256,"spec_sha256":hash_numbers(&g.spec,&SPEC_KEYS,b"").unwrap(),"env":"Earth-orbit","checked_lifetime_tick":101,"ok":true,"violations":[]}})
}
async fn local(b: Arc<Brain>, secret: &str, path: &str, body: Option<Value>) -> (u16, Value) {
    let app = crate::http::router(Arc::new(crate::http::App {
        brain: b,
        secret: "fixture-secret".into(),
        streaming: Default::default(),
        cohere: crate::transcribe::Cohere::from_env(&|_| None),
    }));
    let r = app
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
    let s = r.status().as_u16();
    let bytes = to_bytes(r.into_body(), 300000).await.unwrap();
    (s, serde_json::from_slice(&bytes).unwrap_or(Value::Null))
}
#[tokio::test]
async fn actual_configured_owner_review_no_dispatch_and_receipt() {
    let dir = tempfile::tempdir().unwrap();
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let host = format!("http://{}", listener.local_addr().unwrap());
    let b = Arc::new(
        Brain::open_automatic(&Settings {
            yaml: "identity: {name: Physics fixture}\ntelos: {long_term: [Private goal]}".into(),
            did: DID.into(),
            grid_name: "genesis".into(),
            location: "Here".into(),
            data_dir: Some(dir.path().into()),
            llm: LlmSettings {
                provider: Provider::Ollama { host: host.clone() },
                model: "never-call-model".into(),
            },
        })
        .unwrap(),
    );
    assert!(b
        .grid
        .set(Arc::new(GridLink::new(
            &host,
            Arc::new(TokenManager::test_identity(DID, CIVIC))
        )))
        .is_ok());
    let (goal, rev) = {
        let goals = b.lock_telos();
        let goal = goals.goals.iter().find(|g| g.is_active()).unwrap();
        (goal.id.clone(), goal.revision)
    };
    let task = {
        let c = b.lock_ledger();
        c.execute(
            "INSERT INTO goal_tasks (goal_key,description,status) VALUES (?,?,'pending')",
            params![goal, "private task"],
        )
        .unwrap();
        c.last_insert_rowid() as u64
    };
    let g = grant(&goal, rev, task);
    let state = Arc::new(Mutex::new((true, None::<Value>)));
    let posts = Arc::new(std::sync::atomic::AtomicUsize::new(0));
    let app = {
        let state = state.clone();
        let posts = posts.clone();
        axum::Router::new().fallback(move |r: HttpRequest| {
            let state = state.clone();
            let posts = posts.clone();
            async move {
                let path = r.uri().path();
                if path == "/api/v1/physics/check" {
                    posts.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
                    return (
                        axum::http::StatusCode::INTERNAL_SERVER_ERROR,
                        "{}".to_owned(),
                    )
                        .into_response();
                }
                if path != PATH {
                    return (axum::http::StatusCode::OK, "{}".to_owned()).into_response();
                }
                assert_eq!(r.method(), "GET");
                assert!(r.headers().get("authorization").is_some());
                let query = r.uri().query().unwrap_or("");
                assert!(query.contains("comparison_cas=1"));
                let st = state.lock().unwrap();
                if query.contains("receipt_operation_key=") {
                    assert!(query.ends_with(KEY));
                    return st
                        .1
                        .as_ref()
                        .map(|v| (axum::http::StatusCode::OK, v.to_string()))
                        .unwrap_or((
                            axum::http::StatusCode::NOT_FOUND,
                            json!({"error":"physics_receipt_not_found"}).to_string(),
                        ))
                        .into_response();
                }
                (axum::http::StatusCode::OK, view(st.0).to_string()).into_response()
            }
        })
    };
    let server = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    let path = "/local/activity-comparison/physics";
    assert_eq!(local(b.clone(), "wrong", path, None).await.0, 401);
    let (status, review) = local(b.clone(), "fixture-secret", path, None).await;
    assert_eq!(status, 200);
    assert_eq!(review["goals"][0].get("deadline_tick"), Some(&Value::Null));
    let mut wrong = json!(g);
    wrong["spec"]["private"] = json!("secret");
    assert_eq!(
        local(b.clone(), "fixture-secret", path, Some(wrong))
            .await
            .0,
        409
    );
    assert_eq!(
        local(b.clone(), "fixture-secret", path, Some(json!(g)))
            .await
            .0,
        200
    );
    assert!(b.tick(1).await);
    let result = crate::activity_comparison::snapshot(&b.lock_ledger(), DID).unwrap();
    assert_eq!(result["completed_slots"], 0);
    assert_eq!(result["comparison_only"], true);
    assert_eq!(result["ranking_active"], false);
    let cand = result["latest"]["assessments"]
        .as_array()
        .unwrap()
        .iter()
        .find(|r| r["method"] == METHOD)
        .unwrap();
    assert_eq!(cand["components"]["resource_cost"], 2000, "{result}");
    assert_eq!(result["grid_candidates_available"], true);
    state.lock().unwrap().1 = Some(receipt(&g));
    assert!(b.tick(2).await);
    let result = crate::activity_comparison::snapshot(&b.lock_ledger(), DID).unwrap();
    assert_eq!(result["completed_slots"], 1);
    assert_eq!(result["methods"][METHOD], 5500);
    assert_eq!(result["grid_candidates_available"], false);
    assert!(b.tick(3).await);
    assert_eq!(
        crate::activity_comparison::snapshot(&b.lock_ledger(), DID).unwrap()["completed_slots"],
        1
    );
    assert_eq!(posts.load(std::sync::atomic::Ordering::SeqCst), 0);
    server.abort();
}
#[test]
fn generated_exact_receipt_and_public_spec() {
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
    println!("P-GRIDPLAN-01 P-GRIDPLAN-02 seed={seed} cases={runs}");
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
                0u64..10000,
                any::<bool>(),
                any::<bool>(),
                any::<bool>(),
                any::<bool>(),
            ),
            |(n, public, actor, key, payload)| {
                let mut g = grant("g-1", 1, 1);
                g.public_spec = public;
                g.spec["mass_kg"] = json!(n);
                prop_assert_eq!(g.projection().is_some(), public);
                let mut r = receipt(&g);
                if !actor {
                    r["receipt"]["civic_did"] = json!("other");
                }
                if !key {
                    r["receipt"]["operation_key"] = json!("bad");
                }
                if !payload {
                    r["receipt"]["spec_sha256"] = json!("a".repeat(64));
                }
                let p = Plan {
                    grant: g,
                    grid: "genesis".into(),
                    civic: CIVIC.into(),
                    endpoint: "grid".into(),
                    issued: 100,
                    active: true,
                };
                prop_assert_eq!(
                    exact_receipt(&r, &p).is_some(),
                    public && actor && key && payload
                );
                Ok(())
            },
        )
        .unwrap();
}

pub(crate) fn paired_observation(
    c: &Connection,
    goals: &TelosManager,
    did: &str,
    civic: &str,
    task: u64,
) -> Observation {
    let goal = &goals.goals[0];
    let mut g = grant(&goal.id, goal.revision, task);
    g.did = did.into();
    let mut v = view(true);
    v["civic_did"] = json!(civic);
    assert!(register(c, "genesis", civic, "grid", goals, &g, &v).unwrap());
    Observation {
        view: Some(v),
        receipts: vec![],
        revision: 0,
        endpoint: "grid".into(),
    }
}
