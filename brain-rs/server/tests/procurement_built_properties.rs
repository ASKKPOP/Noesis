use std::sync::Mutex;
use noesis_brain_server::grid_tools::{GridCaller, Request};
use noesis_brain_server::hooks::BoxFuture;
use noesis_brain_server::procurement_built::{complete_first_design, AcceptedFirstDesign, BuildResult};
use noesis_brain::json::{dumps_compact, Value};
use proptest::prelude::*;
use proptest::test_runner::{Config, TestRunner, TestRng, RngAlgorithm};
use serde_json::json;

const ID: &str = "12345678-1234-1234-1234-123456789abc";
fn hash(n: u8) -> String { format!("{n:064x}") }
struct Mock {
    reads: Mutex<Vec<Request>>,
    mine: String,
    result: String,
    status: i64,
}
impl GridCaller for Mock {
    fn call(&self, request: Request) -> BoxFuture<Result<(i64, String), String>> {
        let read = request.method == "GET";
        self.reads.lock().unwrap().push(request);
        let answer = if read { (200, self.mine.clone()) } else { (self.status, self.result.clone()) };
        Box::pin(async move { Ok(answer) })
    }
}

#[test]
fn first_design_sender_properties() {
    let cases = std::env::var("PBT_RUNS").ok().and_then(|s| s.parse().ok()).unwrap_or(1000);
    let seed: u64 = std::env::var("PBT_SEED").ok().and_then(|s| s.parse().ok()).unwrap_or(1729);
    println!("P-GOALBUILD-01 and P-GOALBUILD-02 seed={seed} cases={cases}");
    let mut rng_seed = [0; 32];
    rng_seed[..8].copy_from_slice(&seed.to_le_bytes());
    let mut runner = TestRunner::new_with_rng(Config { cases, ..Config::default() }, TestRng::from_seed(RngAlgorithm::ChaCha, &rng_seed));
    let runtime = tokio::runtime::Runtime::new().unwrap();
    let strategy = (0u8..=255, 0u8..11);
    runner.run(&strategy, |(value, scenario)| {
        let expected = hash(value);
        let other = hash(value.wrapping_add(1));
        let stored = if scenario == 1 { &other } else { &expected };
        let reply_hash = if scenario == 7 { &other } else { &expected };
        let returns = if scenario == 3 { 1 } else { 0 };
        let active = scenario != 6;
        let present = scenario != 4;
        let version = scenario != 2;
        let duplicate = scenario == 5;
        let receipt = scenario != 9;
        let design = AcceptedFirstDesign::from_design_response(ID, 200, &json!({"ok":true,"design_sha256":expected}).to_string()).unwrap();
        let card = json!({"contract_id": ID, "design_sha256":stored, "returned_count":returns, "parcel_id":if present {Some("parcel")}else{None}, "status": if active {"active"} else {"built"}});
        let cards = if duplicate {vec![card.clone(),card]} else {vec![card]};
        let mine = json!({"first_design_cas_version":if version {1} else {0}, "contracts":cards});
        let exact = version && !duplicate && present && returns == 0 && stored == &expected;
        let status = if scenario == 8 { 409 } else { 200 };
        let response = json!({"ok":receipt,"status":"built","design_sha256":reply_hash,"returned_count":0});
        let mock = Mock { reads: Mutex::new(vec![]), mine:mine.to_string(), result:response.to_string(), status };
        let reads = &mock.reads;
        let result = runtime.block_on(complete_first_design(&mock, &design, || scenario != 10 || reads.lock().unwrap().is_empty()));
        let requests = mock.reads.lock().unwrap();
        prop_assert_eq!(requests[0].path.as_str(), "/api/v1/procurement/contracts/mine");
        prop_assert_eq!(&requests[0].query, &vec![("first_design_cas".into(), "1".into())]);
        let sent = exact && active && scenario != 10;
        prop_assert_eq!(requests.len(), if sent {2}else{1});
        if sent {
            prop_assert_eq!(requests[1].path.as_str(), format!("/api/v1/procurement/contracts/{ID}/built"));
            let body: serde_json::Value = serde_json::from_str(&dumps_compact(requests[1].body.as_ref().unwrap_or(&Value::Null)).unwrap()).unwrap();
            prop_assert_eq!(body, json!({"expected_design_sha256":expected,"expected_returned_count":0}));
        }
        let wanted = if exact && !active {BuildResult::AlreadyBuilt}
            else if sent && status == 200 && receipt && reply_hash == &expected {BuildResult::Built}
            else {BuildResult::Pending};
        prop_assert_eq!(result, wanted);
        Ok(())
    }).unwrap();
    assert!(AcceptedFirstDesign::from_design_response("../escape", 200, &json!({"ok":true,"design_sha256":hash(0)}).to_string()).is_none());
    assert!(AcceptedFirstDesign::from_design_response(ID, 409, &json!({"ok":true,"design_sha256":hash(0)}).to_string()).is_none());
}

#[tokio::test]
async fn lost_reply_reconciles_via_real_grid_transport() {
    use std::sync::Arc;
    use axum::{Router, extract::{Request as HttpRequest, State}, response::IntoResponse, http::StatusCode};
    use http_body_util::BodyExt;
    use noesis_brain_server::grid::{GridLink, TokenManager};
    use noesis_brain::enroll::key_from_seed;

    #[derive(Default)]
    struct ServerState { built: bool, posts: usize, token: Option<String> }
    async fn serve(State(state): State<Arc<Mutex<ServerState>>>, request: HttpRequest) -> impl IntoResponse {
        let (parts, body) = request.into_parts();
        let token = parts.headers.get("authorization").unwrap().to_str().unwrap().to_string();
        assert!(token.starts_with("Bearer "));
        let bytes = body.collect().await.unwrap().to_bytes();
        let mut state = state.lock().unwrap();
        match &state.token {
            Some(earlier) => assert_eq!(earlier, &token),
            None => state.token = Some(token),
        }
        if parts.method == axum::http::Method::GET {
            assert_eq!(parts.uri.path_and_query().unwrap().as_str(), "/api/v1/procurement/contracts/mine?first_design_cas=1");
            let current = if state.built { "built" } else { "active" };
            (StatusCode::OK, json!({"first_design_cas_version":1,"contracts":[{"contract_id":ID,"design_sha256":hash(8),"returned_count":0,"parcel_id":"parcel","status":current}]}).to_string())
        } else {
            assert_eq!(parts.method, axum::http::Method::POST);
            assert_eq!(parts.uri.path(), format!("/api/v1/procurement/contracts/{ID}/built"));
            assert_eq!(serde_json::from_slice::<serde_json::Value>(&bytes).unwrap(), json!({"expected_design_sha256":hash(8),"expected_returned_count":0}));
            state.posts += 1;
            state.built = true;
            (StatusCode::SERVICE_UNAVAILABLE, "{}".into())
        }
    }

    let state = Arc::new(Mutex::new(ServerState::default()));
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap();
    let router = Router::new().fallback(serve).with_state(state.clone());
    let task = tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
    let tokens = Arc::new(TokenManager::new("did:noesis:nous:builder", "did:civic:noesis:builder", key_from_seed(&[7;32])));
    let grid = GridLink::new(&format!("http://{address}"), tokens);
    let design = AcceptedFirstDesign::from_design_response(ID, 200, &json!({"ok":true,"design_sha256":hash(8)}).to_string()).unwrap();
    assert_eq!(complete_first_design(&grid.caller(), &design, || true).await, BuildResult::Pending);
    assert_eq!(complete_first_design(&grid.caller(), &design, || true).await, BuildResult::AlreadyBuilt);
    assert_eq!(state.lock().unwrap().posts, 1);
    task.abort();
}
