//! P-DIRECT-02 — the desktop reads only a fixed section of its linked Grid.
use std::sync::{Arc, Mutex};

use axum::body::Body;
use axum::http::{header, Request, StatusCode};
use axum::{extract::State, Router};
use ed25519_dalek::SigningKey;
use http_body_util::BodyExt;
use noesis_brain_server::brain::{Brain, Settings};
use noesis_brain_server::grid::{GridLink, TokenManager};
use noesis_brain_server::http::{router, App};
use noesis_brain_server::transcribe::Cohere;
use proptest::prelude::*;
use proptest::test_runner::{Config, RngAlgorithm, TestRng, TestRunner};
use serde_json::{json, Value};
use tower::ServiceExt;

const PREFIX: &str = "/local/grid-explorer/";
const SECRET: &str = "explorer-test-app-secret";
const DID: &str = "did:noesis:nous:explorer";
const PATHS: [(&str, &str); 5] = [
    ("genesis", "/api/v1/grid/status"),
    ("civic-map", "/api/v1/civic-map/state"),
    ("polis", "/api/v1/polis/bills"),
    ("marketplace", "/api/v1/market/listings"),
    ("library", "/api/v1/library/entries"),
];

fn desktop(link: Option<GridLink>) -> Router {
    let brain = Brain::open(&Settings {
        yaml: "{}\n".into(),
        did: DID.into(),
        grid_name: "genesis".into(),
        location: "Agora Central".into(),
        data_dir: None,
        llm: Default::default(),
    })
    .unwrap();
    if let Some(link) = link {
        assert!(brain.grid.set(Arc::new(link)).is_ok());
    }
    router(Arc::new(App {
        brain: Arc::new(brain),
        secret: SECRET.into(),
        streaming: Default::default(),
        cohere: Cohere::from_env(&|_| None),
    }))
}

async fn local_request(
    app: &Router,
    method: &str,
    section: &str,
    query: &str,
    secret: Option<&str>,
) -> (u16, Vec<u8>) {
    let mut request = Request::builder()
        .method(method)
        .uri(format!("{PREFIX}{section}{query}"))
        .header(header::AUTHORIZATION, "Bearer ignored-desktop-value")
        .header(header::COOKIE, "portal=ignored-desktop-value");
    if let Some(secret) = secret {
        request = request.header("X-Brain-Secret", secret);
    }
    let response = app
        .clone()
        .oneshot(request.body(Body::empty()).unwrap())
        .await
        .unwrap();
    (
        response.status().as_u16(),
        response
            .into_body()
            .collect()
            .await
            .unwrap()
            .to_bytes()
            .to_vec(),
    )
}

#[derive(Default)]
struct Fixture {
    requests: Mutex<Vec<(String, String, String, bool)>>,
    response: Mutex<(StatusCode, String)>,
}

async fn grid(
    State(fixture): State<Arc<Fixture>>,
    request: Request<Body>,
) -> (StatusCode, [(header::HeaderName, &'static str); 1], String) {
    let auth = request
        .headers()
        .get(header::AUTHORIZATION)
        .and_then(|value| value.to_str().ok())
        .unwrap_or_default()
        .to_string();
    fixture.requests.lock().unwrap().push((
        request.method().to_string(),
        request.uri().to_string(),
        auth,
        request.headers().contains_key(header::COOKIE)
            || request.headers().contains_key("X-Brain-Secret"),
    ));
    let (status, body) = fixture.response.lock().unwrap().clone();
    if request.uri().path() == "/unexpected" {
        return (StatusCode::OK, [(header::LOCATION, "")], "{}".into());
    }
    (status, [(header::LOCATION, "/unexpected")], body)
}

#[test]
fn p_direct_02_only_the_authorized_linked_desktop_can_read_fixed_grid_sections() {
    let runtime = tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()
        .unwrap();
    let (address, fixture, handle) = runtime.block_on(async {
        let fixture = Arc::new(Fixture::default());
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let server = Router::new().fallback(grid).with_state(fixture.clone());
        let handle = tokio::spawn(async move { axum::serve(listener, server).await.unwrap() });
        (address, fixture, handle)
    });
    let tokens = Arc::new(TokenManager::new(
        DID,
        "did:civic:noesis:explorer",
        SigningKey::from_bytes(&[8; 32]),
    ));
    let link = GridLink::new(
        &format!("http://discard:credentials@{address}/old?discard=1#discard"),
        tokens.clone(),
    );
    let connected = desktop(Some(link));
    let disconnected = desktop(None);

    let seed: u64 = std::env::var("PBT_SEED")
        .ok()
        .and_then(|value| value.parse().ok())
        .unwrap_or(826201);
    let cases: u32 = std::env::var("PBT_CASES")
        .ok()
        .and_then(|value| value.parse().ok())
        .unwrap_or(1000);
    eprintln!("[P-DIRECT-02] PBT_SEED={seed} PBT_CASES={cases}");
    let mut seed_bytes = [0; 32];
    seed_bytes[..8].copy_from_slice(&seed.to_le_bytes());
    let config = Config {
        cases,
        failure_persistence: None,
        ..Config::default()
    };
    let mut runner = TestRunner::new_with_rng(
        config,
        TestRng::from_seed(RngAlgorithm::ChaCha, &seed_bytes),
    );
    let methods =
        prop_oneof![4 => Just("GET"), 1 => Just("HEAD"), 1 => Just("POST"), 1 => Just("DELETE")];
    let invalid = prop_oneof![
        "[a-zA-Z0-9][a-zA-Z0-9/_%-]{0,23}",
        Just("genesis/api/v1/market/listings".into()),
        Just("https:%2F%2Fexample.invalid".into()),
    ];
    let sections = prop_oneof![
        4 => proptest::sample::select(PATHS.to_vec()).prop_map(|(section, path)| (section.to_string(), Some(path))),
        1 => invalid.prop_filter("not a section", |input| !PATHS.iter().any(|(name, _)| name == input))
            .prop_map(|section| (section, None)),
    ];
    runner
        .run(
            &(sections, methods, 0..8u8, any::<u16>(), 0..8u8),
            |((section, path), method, access, stamp, answer)| {
                let linked = access != 0;
                let local_secret = match access {
                    1 => None,
                    2 => Some("different-secret"),
                    _ => Some(SECRET),
                };
                let upstream = [200, 401, 403, 409, 502, 200, 404, 302][usize::from(answer)];
                let payload = json!({"stamp": stamp});
                let body = if answer == 5 {
                    "unparseable JSON".into()
                } else {
                    payload.to_string()
                };
                *fixture.response.lock().unwrap() = (StatusCode::from_u16(upstream).unwrap(), body);
                let app = if linked { &connected } else { &disconnected };
                let query = format!("?url=https%3A%2F%2Fexample.invalid%2F{stamp}");
                let (code, body) =
                    runtime.block_on(local_request(app, method, &section, &query, local_secret));
                let requests = std::mem::take(&mut *fixture.requests.lock().unwrap());

                let Some(path) = path else {
                    prop_assert_eq!(code, 404);
                    prop_assert!(requests.is_empty());
                    return Ok(());
                };
                if method != "GET" {
                    prop_assert_eq!(code, 405);
                } else if local_secret != Some(SECRET) {
                    prop_assert_eq!(code, 401);
                } else {
                    prop_assert_eq!(code, 200);
                    let body: Value = serde_json::from_slice(&body).unwrap();
                    let expected = if !linked {
                        json!({"status":"not_linked"})
                    } else {
                        match answer {
                            0 => json!({"status":"ready", "data":payload}),
                            1..=3 => json!({"status":"access_required"}),
                            _ => json!({"status":"unavailable"}),
                        }
                    };
                    prop_assert_eq!(body, expected);
                    if linked {
                        prop_assert_eq!(
                            requests,
                            vec![(
                                "GET".into(),
                                path.into(),
                                format!("Bearer {}", tokens.token()),
                                false
                            )]
                        );
                        return Ok(());
                    }
                }
                prop_assert!(requests.is_empty());
                Ok(())
            },
        )
        .unwrap();
    handle.abort();
}
