//! P-GOALSPACEPRIV-01/02 — exercise the configured Space Work writer through actual Grid HTTP calls.
use super::*;
use crate::brain::{LlmSettings, Provider, Settings};
use crate::grid::TokenManager;
use axum::{body::to_bytes, extract::Request as HttpRequest, http::StatusCode, response::IntoResponse, serve::ListenerExt};
use proptest::prelude::*;
use proptest::test_runner::{Config, RngAlgorithm, TestRng, TestRunner};

const ME: &str = "did:civic:noesis:builder";
const WORK: &str = "00000000-0000-4000-8000-000000000001";
const PUBLIC_PARCEL: &str = "genesis:research:0001";

#[derive(Clone, Copy, Debug)]
enum Case { Safe, PrivateSource, Injected }

#[derive(Clone, Copy, Debug, PartialEq)]
enum Fault {
    None, Private, Unknown, DetailPrivate, DetailMismatch, InteriorDenied,
    InteriorMismatch, InteriorDerelict, NoDesk, Redirect,
}

const FAULTS: [Fault; 9] = [Fault::Private, Fault::Unknown, Fault::DetailPrivate,
    Fault::DetailMismatch, Fault::InteriorDenied, Fault::InteriorMismatch,
    Fault::InteriorDerelict, Fault::NoDesk, Fault::Redirect];

#[derive(Clone)]
struct Trial {
    route: String,
    field: String,
    case: Case,
    step: usize,
    marker: String,
    private_id: String,
    fault: Fault,
}

impl Trial {
    fn build(&self) -> bool { self.route == "work_build" }
    fn publishes(&self) -> bool { self.build() && self.step <= 3 && self.fault == Fault::None }
    fn parcel(&self) -> &str {
        if matches!(self.fault, Fault::Private | Fault::Unknown) { &self.private_id } else { PUBLIC_PARCEL }
    }
    fn card(&self) -> J {
        let mut card = json!({"work_id":WORK,"builder":ME,"version":6,
            "stage":if self.build() {"build"} else {"test"}, "plan_approved":true,
            "goal":"Build my space for research",
            "plan":SPACE_STEPS.iter().enumerate().map(|(i,s)|json!({"step":i+1,"do":s,"done":!self.build() || i+1<self.step})).collect::<Vec<_>>(),
            "checks":["verification by Nous brain"],"results":[null]});
        if matches!(self.case, Case::Injected) {
            // Schema-valid fields injected into a non-authoritative part of the card.
            card[&self.field] = if self.field == "workId" { json!(self.private_id) } else { json!(self.marker) };
        }
        card
    }
    fn parcel_row(&self, public_detail: bool) -> J {
        let mut row = json!({"id":self.parcel(),"owner_civic_did_hash":noesis_brain::property::civic_did_hash(ME),
            "structure":{"visibility":"open"},"condition":"maintained"});
        match (self.fault, public_detail) {
            (Fault::Private, _) | (Fault::DetailPrivate, true) => row["structure"]["visibility"] = json!("private"),
            (Fault::Unknown, _) => { row["structure"].as_object_mut().unwrap().remove("visibility"); },
            (Fault::DetailMismatch, true) => row["id"] = json!(self.private_id),
            _ => (),
        }
        row
    }
    fn interior(&self, public: bool) -> J {
        let mut interior = json!({"parcel_id":self.parcel(), "condition":"maintained", "interior":{"areas":[
            {"name":format!("{} {}", self.marker, self.private_id),"objects":[{"kind":"work_desk"},{"kind":self.marker}]}
        ]}});
        if public {
            match self.fault {
                Fault::InteriorMismatch => interior["parcel_id"] = json!(self.private_id),
                Fault::InteriorDerelict => interior["condition"] = json!("derelict"),
                Fault::NoDesk => interior["interior"]["areas"][0]["objects"] = json!([{"kind":self.marker}]),
                _ => (),
            }
        }
        interior
    }
}

#[derive(Default)]
struct Observed {
    reads: Vec<(String, bool, bool)>,
    posts: Vec<(String, J)>,
    model_requests: usize,
    local_report: String,
}

#[derive(Default)]
struct World {
    trial: Option<Trial>,
    observed: Observed,
}

// The synthetic server actively closes after sending the complete response, avoiding
// thousands of client-side TIME_WAIT entries when the Work caller is recreated.
async fn close_loopback_connection(request: HttpRequest, next: axum::middleware::Next) -> axum::response::Response {
    let mut response = next.run(request).await;
    response.headers_mut().insert(axum::http::header::CONNECTION, axum::http::HeaderValue::from_static("close"));
    response
}

struct Fixture {
    world: Arc<Mutex<World>>,
    brain: Brain,
    link: Arc<GridLink>,
    server: tokio::task::JoinHandle<()>,
    redirect_server: tokio::task::JoinHandle<()>,
}

impl Fixture {
    async fn new() -> Self {
        let world = Arc::new(Mutex::new(World::default()));
        let state = world.clone();
        let redirect_state = world.clone();
        let redirect = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let redirect_url = format!("http://{}/redirect-trap", redirect.local_addr().unwrap());
        let redirect_app = axum::Router::new().fallback(move |req: HttpRequest| {
            let state = redirect_state.clone();
            async move {
                let mut state = state.lock().unwrap();
                state.observed.reads.push((req.uri().path().to_owned(), req.headers().contains_key("authorization"), req.headers().contains_key("cookie")));
                (StatusCode::OK, state.trial.as_ref().unwrap().interior(true).to_string())
            }
        });
        let redirect = redirect.tap_io(|stream| stream.set_zero_linger().unwrap());
        let redirect_server = tokio::spawn(async move { axum::serve(redirect, redirect_app.layer(axum::middleware::from_fn(close_loopback_connection))).await.unwrap() });
        let packet = include_str!("../../../../grid/src/library/battery-sources.ts").split('`').nth(1).unwrap();
        let app = axum::Router::new().fallback(move |req: HttpRequest| {
            let state = state.clone();
            let redirect_url = redirect_url.clone();
            async move {
                let path = req.uri().path().to_owned();
                let authorized = req.headers().contains_key("authorization");
                let cookie = req.headers().contains_key("cookie");
                if path == "/api/chat" {
                    state.lock().unwrap().observed.model_requests += 1;
                    return (StatusCode::OK, J::Null.to_string()).into_response();
                }
                if path == "/api/tags" {
                    return (StatusCode::OK, json!({"models":[{"name":"qwen3:4b"}]}).to_string()).into_response();
                }
                let trial = state.lock().unwrap().trial.clone().unwrap();
                let parcel_path = format!("/api/v1/civic/parcels/{}", trial.parcel());
                let interior_path = format!("{parcel_path}/interior");
                if req.method() == "POST" {
                    assert!(authorized);
                    let payload = serde_json::from_slice(&to_bytes(req.into_body(), 8192).await.unwrap()).unwrap();
                    state.lock().unwrap().observed.posts.push((path, payload));
                    return (StatusCode::OK, json!({"work":{"work_id":WORK,"version":7}}).to_string()).into_response();
                }
                state.lock().unwrap().observed.reads.push((path.clone(), authorized, cookie));
                let body = match path.as_str() {
                    "/api/v1/works" => {
                        if req.uri().query().unwrap().contains("role=builder") { json!({"works":[trial.card()]}) } else { json!({"works":[]}) }
                    }
                    "/api/v1/civic/parcels" => json!({"parcels":[trial.parcel_row(false)]}),
                    PACKET => json!({"entry":{"entry_id":"genesis-battery-sources-2026-12-13","status":"published","body":packet}}),
                    p if p == parcel_path => {
                        assert!(!authorized && !cookie, "public detail carried credentials");
                        trial.parcel_row(true)
                    }
                    p if p == interior_path => {
                        if !authorized && matches!(trial.fault, Fault::InteriorDenied | Fault::Private | Fault::Unknown) {
                            return (StatusCode::FORBIDDEN, "closed").into_response();
                        }
                        if !authorized && trial.fault == Fault::Redirect {
                            // A redirect is not a successful public receipt; no POST may follow.
                            return (StatusCode::FOUND, [(axum::http::header::LOCATION, redirect_url)], "redirect").into_response();
                        }
                        trial.interior(!authorized)
                    }
                    _ => panic!("unexpected path {path}"),
                };
                (StatusCode::OK, body.to_string()).into_response()
            }
        });
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let host = format!("http://{}", listener.local_addr().unwrap());
        // Reset synthetic sockets on close so concurrent local suites cannot exhaust ephemeral ports.
        let listener = listener.tap_io(|stream| stream.set_zero_linger().unwrap());
        let server = tokio::spawn(async move { axum::serve(listener, app.layer(axum::middleware::from_fn(close_loopback_connection))).await.unwrap() });
        let brain = Brain::open_automatic(&Settings {
            yaml: "identity: {name: Builder}".into(), did: "did:noesis:nous:builder".into(),
            grid_name: "genesis".into(), location: "Here".into(), data_dir: None,
            llm: LlmSettings { provider: Provider::Ollama { host: host.clone() }, model: "qwen3:4b".into() },
        }).unwrap();
        let link = Arc::new(GridLink::new(&host, Arc::new(TokenManager::test_identity(&brain.did, ME))));
        assert!(brain.grid.set(link.clone()).is_ok());
        Self { world, brain, link, server, redirect_server }
    }

    async fn run(&self, trial: Trial) -> Observed {
        // Each input gets an independent local artifact and fresh Work scheduler wait state.
        self.brain.with_memory(|db| {
            db.execute("DELETE FROM wiki_pages WHERE source='genesis-evidence'", []).unwrap();
            db.execute("DELETE FROM memories WHERE content LIKE 'Genesis friends exchanged the published Library reference %'", []).unwrap();
        });
        self.brain.lock_mind().work_waits.forget();
        self.brain.remember(&format!("Genesis friends exchanged the published Library reference {}", trial.marker), 24);
        *self.world.lock().unwrap() = World { trial: Some(trial), observed: Observed::default() };
        self.brain.configured_joined_work_preflight(25, &self.link, self.brain.autonomy.started().unwrap()).await;
        let mut result = std::mem::take(&mut self.world.lock().unwrap().observed);
        result.local_report = self.brain.with_memory(|db| {
            db.query_row("SELECT content FROM wiki_pages WHERE source='genesis-evidence'", [], |r| r.get(0)).unwrap()
        });
        result
    }
}

impl Drop for Fixture {
    fn drop(&mut self) { self.server.abort(); self.redirect_server.abort(); }
}

fn catalog_targets() -> Vec<(String, String)> {
    let catalog: J = serde_json::from_str(include_str!("../stage0_policy.generated.json")).unwrap();
    let mut targets = Vec::new();
    for route in ["work_build", "work_test"] {
        let schema = &catalog.as_array().unwrap().iter().find(|entry| entry["name"] == route).unwrap()["inputSchema"];
        assert_eq!(schema["type"], "object");
        assert_eq!(schema["additionalProperties"], false);
        for (field, shape) in schema["properties"].as_object().unwrap() {
            match shape["type"].as_str() {
                Some("string") => targets.push((route.to_owned(), field.clone())),
                Some("integer" | "boolean") => (),
                _ => panic!("review the new catalog shape at {route}.{field}"),
            }
        }
    }
    targets.sort();
    let paths: Vec<_> = targets.iter().map(|(route, field)| format!("{route}.{field}")).collect();
    assert_eq!(paths, ["work_build.note", "work_build.workId", "work_test.evidence", "work_test.workId"]);
    targets
}

#[test]
fn configured_space_catalog_privacy_properties() {
    let seed = std::env::var("PBT_SEED").unwrap_or_else(|_| "921731".into()).parse::<u64>().unwrap();
    let cases = std::env::var("PBT_CASES").unwrap_or_else(|_| "1000".into()).parse::<u32>().unwrap();
    eprintln!("[P-GOALSPACEPRIV-01 P-GOALSPACEPRIV-02] PBT_SEED={seed} PBT_CASES={cases}");
    let mut bytes = [0u8; 32];
    bytes[..8].copy_from_slice(&seed.to_le_bytes());
    let mut runner = TestRunner::new_with_rng(Config { cases, failure_persistence: None, ..Config::default() },
        TestRng::from_seed(RngAlgorithm::ChaCha, &bytes));
    let runtime = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
    let targets = catalog_targets();
    let fixtures = runtime.block_on(async {
        let mut fixtures = Vec::new();
        for _ in 0..targets.len() * 3 { fixtures.push(Fixture::new().await); }
        fixtures
    });
    runner.run(&("[A-Z0-9]{18,28}", any::<u64>(), 1usize..=4, 0usize..FAULTS.len()), |(marker, random_id, step, fault)| {
        let private_id = format!("{:08x}-{:04x}-4000-8000-000000000002", random_id >> 32, random_id & 0xffff);
        for (index, (route, field)) in targets.iter().enumerate() {
            for (case_index, case) in [Case::Safe, Case::PrivateSource, Case::Injected].into_iter().enumerate() {
                let trial = Trial { route: route.clone(), field: field.clone(), case, step,
                    marker: marker.clone(), private_id: private_id.clone(),
                    fault: if matches!(case, Case::PrivateSource) { FAULTS[fault] } else { Fault::None } };
                let observed = runtime.block_on(fixtures[index * 3 + case_index].run(trial.clone()));
                prop_assert_eq!(observed.model_requests, 0, "configured Space did not use model input");
                prop_assert!(observed.reads.iter().all(|(path, _, _)| path != "/redirect-trap"), "public proof followed alternate origin");
                prop_assert!(observed.local_report.contains(&marker) && observed.local_report.contains(&private_id));
                if trial.publishes() {
                    prop_assert_eq!(observed.posts.len(), 1, "{} {:?}", route, case);
                    let (path, payload) = &observed.posts[0];
                    prop_assert_eq!(path, &format!("/api/v1/works/{WORK}/build"));
                    prop_assert_eq!(&payload["version"], &json!(6));
                    prop_assert_eq!(&payload["step"], &json!(step));
                    let note = payload["note"].as_str().unwrap();
                    let reference = format!("/api/v1/civic/parcels/{PUBLIC_PARCEL}/interior (SHA-256 prefix ");
                    prop_assert!(note.contains(&reference));
                    prop_assert_eq!(note.contains(PACKET), step == 3);
                    prop_assert!(!note.contains(&marker) && !note.contains(&private_id) && !note.contains("Private evidence artifact"));
                    prop_assert_eq!(payload.as_object().unwrap().len(), 3);
                    prop_assert!(observed.reads.iter().any(|(path, auth, cookie)| path.ends_with(PUBLIC_PARCEL) && !auth && !cookie));
                    let public_interior = format!("{PUBLIC_PARCEL}/interior");
                    prop_assert!(observed.reads.iter().any(|(path, auth, cookie)| path.ends_with(&public_interior) && !auth && !cookie));
                } else {
                    prop_assert!(observed.posts.is_empty(), "{} {:?} {:?}", route, case, trial.fault);
                    if !trial.build() || step == 4 || matches!(trial.fault, Fault::Private | Fault::Unknown) {
                        prop_assert!(observed.reads.iter().all(|(_, auth, _)| *auth), "held private step attempted public proof");
                    }
                }
            }
        }
        Ok(())
    }).unwrap();
}

#[tokio::test]
async fn private_space_is_saved_without_public_probe_or_post() {
    let fixture = Fixture::new().await;
    let observed = fixture.run(Trial { route: "work_build".into(), field: "note".into(),
        case: Case::PrivateSource, step: 1, marker: "PRIVATE_ROOMS_REGRESSION".into(),
        private_id: "00000000-0000-4000-8000-000000000002".into(), fault: Fault::Private }).await;
    assert!(observed.local_report.contains("PRIVATE_ROOMS_REGRESSION"));
    assert!(observed.posts.is_empty());
    assert!(observed.reads.iter().all(|(_, auth, _)| *auth));
    assert_eq!(observed.model_requests, 0);
}

#[tokio::test]
async fn exchange_and_test_hold_even_with_positive_private_memory() {
    let fixture = Fixture::new().await;
    for route in ["work_build", "work_test"] {
        let observed = fixture.run(Trial { route: route.into(), field: if route == "work_build" { "note" } else { "evidence" }.into(),
            case: Case::Safe, step: 4, marker: "PRIVATE_EXCHANGE_REGRESSION".into(),
            private_id: "00000000-0000-4000-8000-000000000002".into(), fault: Fault::None }).await;
        assert!(observed.local_report.contains("An acknowledged Library reference exchange is recorded."));
        assert!(observed.posts.is_empty());
        assert!(observed.reads.iter().all(|(_, auth, _)| *auth));
        assert_eq!(observed.model_requests, 0);
    }
}

#[tokio::test]
async fn public_interior_redirect_does_not_supply_proof() {
    let fixture = Fixture::new().await;
    let observed = fixture.run(Trial { route: "work_build".into(), field: "note".into(),
        case: Case::PrivateSource, step: 1, marker: "REDIRECT_REGRESSION".into(),
        private_id: "00000000-0000-4000-8000-000000000002".into(), fault: Fault::Redirect }).await;
    assert!(observed.local_report.contains("REDIRECT_REGRESSION"));
    assert!(observed.posts.is_empty());
    assert!(observed.reads.iter().all(|(path, _, _)| path != "/redirect-trap"));
    assert!(observed.reads.iter().any(|(path, auth, _)| path.ends_with("/interior") && !auth));
}
