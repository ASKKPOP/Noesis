use super::*;
use crate::grid_tools::{GoalGridTools, PlannerGrant, relay_request};
use crate::hooks::BoxFuture;
use crate::tool_loop::ToolSet;
use noesis_brain::json::{self, Object, Value as BrainValue};
use proptest::prelude::*;
use proptest::test_runner::{Config, RngAlgorithm, TestRng, TestRunner};
use serde_json::Value;
use std::sync::{Arc, Mutex};

#[derive(Default)]
struct Transport(Mutex<Vec<Request>>);

impl GridCaller for Transport {
    fn call(&self, request: Request) -> BoxFuture<Result<(i64, String), String>> {
        self.0.lock().unwrap().push(request);
        Box::pin(async { Ok((200, "{}".into())) })
    }
}

fn brain(value: &Value) -> BrainValue {
    json::parse(&value.to_string()).unwrap()
}

fn fields(value: &Value) -> Object {
    let BrainValue::Object(fields) = brain(value) else { panic!("expected object") };
    fields
}

fn runtime() -> tokio::runtime::Runtime {
    tokio::runtime::Builder::new_current_thread().build().unwrap()
}

fn planner(transport: Arc<Transport>, grants: Vec<PlannerGrant>, current: bool) -> GoalGridTools {
    GoalGridTools::new(transport, grants, Arc::new(move || current), Arc::new(|| 12))
}

fn fixture() -> Value {
    serde_json::from_str(include_str!("../stage0_privacy.generated.json")).unwrap()
}

fn outside() -> Vec<Value> {
    serde_json::from_str::<Vec<Value>>(include_str!("../stage0_policy.generated.json")).unwrap()
        .into_iter().filter(|row| row["classification"] == "outside").collect()
}

#[test]
fn all_catalog_targets_exercise_real_relay_and_projection_guard() {
    let runtime = runtime();
    let fixture = fixture();
    let tools = fixture["tools"].as_array().unwrap();
    let cases = fixture["cases"].as_array().unwrap();
    let targets = cases.len();
    assert!(!tools.is_empty() && !cases.is_empty());
    let dynamic_targets = cases.iter().filter(|case| case["kind"] == "dynamic").count();
    let distinct: std::collections::HashSet<_> = cases.iter().map(|case| case["path"].as_str().unwrap()).collect();
    assert_eq!(distinct.len(), targets);
    let mut mutations = 0;
    let mut allowed = 0;
    let mut outside_fields = 0;
    let mut blocked = 0;
    for case in cases {
        let name = case["name"].as_str().unwrap();
        let tool = tools.iter().find(|tool| tool["name"] == name).unwrap();
        let definition = fields(tool);
        let target = tool["path"].as_str().unwrap().split('/').find_map(|part| part.strip_prefix(':'))
            .map(|key| case["safe"][key].as_str().expect("path projection must contain its identifier"));
        let safe = brain(&case["safe"]);
        let approved = relay_request(&definition, &safe, 12).unwrap();
        let transport = Arc::new(Transport::default());
        // Same bytes from an unapproved source never acquire a planner grant.
        let unapproved = planner(transport.clone(), vec![], true);
        assert!(runtime.block_on(unapproved.execute(name.into(), safe.clone())).is_err());
        let grant = PlannerGrant::from_approved(definition.clone(), approved.clone());
        let candidate = planner(transport.clone(), grant.into_iter().collect(), true);
        for injection in case["injected"].as_array().unwrap() {
            let input = brain(injection);
            let changed = relay_request(&definition, &input, 12).unwrap();
            assert!(!same_projection(&approved, &changed), "{}", case["path"]);
            assert!(runtime.block_on(candidate.execute(name.into(), input)).is_err());
            if let Some(workflow) = owner(name) {
                let permit = IndependentPermit::issue(workflow, name, target, approved.clone()).unwrap();
                assert!(runtime.block_on(permit.send(transport.as_ref(), changed, || true)).is_err());
            }
            mutations += 1;
        }
        assert!(transport.0.lock().unwrap().is_empty());
        if let Some(workflow) = owner(name) {
            outside_fields += 1;
            assert!(runtime.block_on(candidate.execute(name.into(), safe.clone())).is_err());
            let permit = IndependentPermit::issue(workflow, name, target, approved.clone()).unwrap();
            assert!(runtime.block_on(permit.send(transport.as_ref(), approved.clone(), || false)).is_err());
            let permit = IndependentPermit::issue(workflow, name, target, approved.clone()).unwrap();
            assert!(runtime.block_on(permit.send(transport.as_ref(), approved.clone(), || true)).is_ok());
            assert_eq!(&*transport.0.lock().unwrap(), &[approved]);
        } else if candidate.specs().is_empty() {
            blocked += 1;
            assert!(runtime.block_on(candidate.execute(name.into(), safe)).is_err());
            assert!(transport.0.lock().unwrap().is_empty());
        } else {
            allowed += 1;
            assert!(runtime.block_on(candidate.execute(name.into(), safe.clone())).is_ok());
            assert!(runtime.block_on(candidate.execute(name.into(), safe)).is_err());
            assert_eq!(&*transport.0.lock().unwrap(), &[approved]);
        }
    }
    assert_eq!(allowed + outside_fields + blocked, targets);
    assert_eq!(mutations, targets + dynamic_targets);
    println!("P-GOALBOUND-02: {targets} targets, {mutations} substitutions, planner {allowed}, independent {outside_fields}, blocked {blocked}");
}

const WORKFLOWS: [Workflow; 10] = [
    Workflow::Obligations, Workflow::Police, Workflow::Court, Workflow::Polis,
    Workflow::Procurement, Workflow::Work, Workflow::Library, Workflow::Market,
    Workflow::Registry, Workflow::Governance,
];

fn approved(row: &Value, target: &str, text: &str) -> (Option<String>, Request) {
    let (method, template) = row["route"].as_str().unwrap().split_once(' ').unwrap();
    let id = template.split('/').any(|segment| segment.starts_with(':')).then(|| target.to_owned());
    let path = template.split('/').map(|segment| if segment.starts_with(':') { target } else { segment })
        .collect::<Vec<_>>().join("/");
    (id, Request {
        method: method.into(), path, query: vec![],
        body: Some(BrainValue::Object(vec![("payload".into(), BrainValue::List(vec![
            BrainValue::Object(vec![("trusted".into(), BrainValue::Str(text.into()))]),
        ]))])),
    })
}

#[test]
fn every_independent_operation_has_exact_owner_and_route() {
    let rows = outside();
    assert_eq!(rows.len(), 34);
    let runtime = runtime();
    for row in &rows {
        let operation = row["name"].as_str().unwrap();
        let want = owner(operation).unwrap();
        let (id, request) = approved(row, "card-1", "public");
        for workflow in WORKFLOWS {
            assert_eq!(IndependentPermit::issue(workflow, operation, id.as_deref(), request.clone()).is_some(), workflow == want);
        }
        let mut changed = request.clone();
        changed.path.push_str("/extra");
        assert!(IndependentPermit::issue(want, operation, id.as_deref(), changed).is_none());
        assert!(IndependentPermit::issue(want, "unknown", id.as_deref(), request.clone()).is_none());
        // Minimized seed 173 regression: an approved request changed to GET
        // must not leave the independent sender, even with current authority.
        let permit = IndependentPermit::issue(want, operation, id.as_deref(), request.clone()).unwrap();
        let mut wrong_method = request;
        wrong_method.method = "GET".into();
        let transport = Transport::default();
        assert!(runtime.block_on(permit.send(&transport, wrong_method, || true)).is_err());
        assert!(transport.0.lock().unwrap().is_empty());
    }
}

#[test]
fn permuted_workflows_and_substituted_projections_do_not_reach_transport() {
    let rows = outside();
    let seed = std::env::var("PBT_SEED").ok().and_then(|s| s.parse::<u64>().ok()).unwrap_or(1729);
    let cases = std::env::var("PBT_RUNS").ok().and_then(|s| s.parse::<u32>().ok()).unwrap_or(1000);
    println!("P-GOALBOUND-01/02 seed={seed} cases={cases}");
    let mut seed_bytes = [0_u8; 32];
    seed_bytes[..8].copy_from_slice(&seed.to_le_bytes());
    let mut runner = TestRunner::new_with_rng(
        Config { cases, failure_persistence: None, ..Config::default() },
        TestRng::from_seed(RngAlgorithm::ChaCha, &seed_bytes),
    );
    let runtime = runtime();
    runner.run(&(0..rows.len(), 0..WORKFLOWS.len(), "[a-zA-Z0-9]{1,20}", ".{0,30}", 0..9_u8, any::<bool>()),
        |(row, workflow, target, text, mutation, current)| {
            let row = &rows[row];
            let operation = row["name"].as_str().unwrap();
            let workflow = WORKFLOWS[workflow];
            let right_owner = owner(operation) == Some(workflow);
            let (target, original) = approved(row, &target, &text);
            let permit = IndependentPermit::issue(workflow, operation, target.as_deref(), original.clone());
            prop_assert_eq!(permit.is_some(), right_owner);
            let mut candidate = original.clone();
            match mutation {
                0 => {}
                1 => candidate.method = "GET".into(),
                2 => candidate.path.push_str("/other"),
                3 => candidate.query.push(("origin".into(), text.clone())),
                4 => candidate.body = Some(BrainValue::Str(text.clone())),
                5 => candidate.body = Some(BrainValue::Object(vec![("private-key".into(), BrainValue::Str(text.clone()))])),
                6 => candidate.body = Some(BrainValue::Object(vec![("payload".into(), BrainValue::List(vec![
                    BrainValue::Object(vec![("trusted".into(), BrainValue::Str(format!("{text}-injected")))]),
                ]))])),
                7 => candidate.body = None,
                8 => candidate.body = Some(BrainValue::Object(vec![("payload".into(), BrainValue::List(vec![
                    BrainValue::Object(vec![("private-key".into(), BrainValue::Str(text.clone()))]),
                ]))])),
                _ => unreachable!(),
            }
            let caller = Transport::default();
            let authorized = right_owner && current && mutation == 0;
            if let Some(permit) = permit {
                prop_assert_eq!(runtime.block_on(permit.send(&caller, candidate, || current)).is_ok(), authorized);
            }
            prop_assert_eq!(caller.0.lock().unwrap().len(), usize::from(authorized));
            Ok(())
        }).unwrap();
}

#[test]
fn forged_read_and_outside_tool_identifiers_never_become_planner_grants() {
    let fixture = fixture();
    for tool in fixture["tools"].as_array().unwrap() {
        let name = tool["name"].as_str().unwrap();
        if owner(name).is_none() { continue; }
        let mut forged = tool.clone();
        forged["kind"] = Value::String("read".into());
        forged["method"] = Value::String("GET".into());
        let approved = Request { method: "GET".into(), path: "/api/v1/example".into(), query: vec![], body: None };
        assert!(PlannerGrant::from_approved(fields(&forged), approved).is_none());
    }
}

#[tokio::test]
async fn approved_request_cannot_follow_a_redirect_to_another_destination() {
    use axum::{Router, routing::post, response::Redirect};
    use std::sync::atomic::{AtomicUsize, Ordering};
    use crate::grid::{GridLink, TokenManager};
    use noesis_brain::enroll::key_from_seed;

    let hits = Arc::new(AtomicUsize::new(0));
    let spy = hits.clone();
    let app = Router::new()
        .route("/api/v1/works/card-1/build", post(|| async {
            Redirect::temporary("/unapproved")
        }))
        .route("/unapproved", post(move || async move {
            spy.fetch_add(1, Ordering::SeqCst);
            "{}"
        }));
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap();
    let server = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    let tokens = Arc::new(TokenManager::new("did:noesis:nous:builder", "did:civic:noesis:builder", key_from_seed(&[7;32])));
    let link = GridLink::new(&format!("http://{address}"), tokens);
    let caller = link.restricted_caller().unwrap();
    let request = Request {
        method: "POST".into(), path: "/api/v1/works/card-1/build".into(), query: vec![],
        body: Some(BrainValue::Object(vec![("note".into(), BrainValue::Str("public".into()))])),
    };
    let permit = IndependentPermit::issue(Workflow::Work, "work_build", Some("card-1"), request.clone()).unwrap();
    assert_eq!(permit.send(&caller, request, || true).await.unwrap().0, 307);
    assert_eq!(hits.load(Ordering::SeqCst), 0);
    server.abort();
}

#[test]
fn approved_projections_cannot_normalize_to_another_route_or_ambiguous_body() {
    let fixture = fixture();
    let tool = fixture["tools"].as_array().unwrap().iter()
        .find(|tool| tool["name"] == "grid_region").unwrap();
    for segment in [".", "..", "%2e%2e", "%2Fother", "%5Cother", "%252e", "%00", "%FF", "%+1"] {
        let request = Request {
            method: "GET".into(), path: format!("/api/v1/grid/regions/{segment}"),
            query: vec![], body: None,
        };
        assert!(!valid_projection(&request), "{segment}");
        assert!(PlannerGrant::from_approved(fields(tool), request).is_none());
    }
    let seed = std::env::var("PBT_SEED").ok().and_then(|s| s.parse::<u64>().ok()).unwrap_or(173);
    let cases = std::env::var("PBT_RUNS").ok().and_then(|s| s.parse::<u32>().ok()).unwrap_or(1000);
    println!("P-GOALBOUND-03 seed={seed} cases={cases}");
    let mut seed_bytes = [0_u8; 32];
    seed_bytes[..8].copy_from_slice(&seed.to_le_bytes());
    let mut runner = TestRunner::new_with_rng(Config { cases, failure_persistence: None, ..Config::default() },
        TestRng::from_seed(RngAlgorithm::ChaCha, &seed_bytes));
    runner.run(&("[a-zA-Z0-9]{1,20}", ".{0,40}", 0..3_u8),
        |(field, text, mutation)| {
            let mut request = Request {
                method: "POST".into(), path: "/api/v1/works/card-1/build".into(), query: vec![],
                body: Some(BrainValue::Object(vec![("payload".into(), BrainValue::Object(vec![
                    (field.clone(), BrainValue::Str(text.clone())),
                ]))])),
            };
            match mutation {
                0 => {}
                1 => request.body = Some(BrainValue::Object(vec![("payload".into(),
                    BrainValue::Object(vec![(field.clone(), BrainValue::Str(text.clone())),
                        (field, BrainValue::Str("different".into()))]))])),
                2 => request.query = vec![("key".into(), text), ("key".into(), "different".into())],
                _ => unreachable!(),
            }
            prop_assert_eq!(valid_projection(&request), mutation == 0);
            prop_assert_eq!(same_projection(&request, &request), mutation == 0);
            Ok(())
        }).unwrap();
}

// P-GOALBOUND-02: a model cannot insert any trusted protocol field in its ordinary relay input.
proptest! {
    #[test]
    fn generated_model_relay_rejects_trusted_protocol_fields(index in 0usize..17,value in any::<u64>()) {
        let names=["comparison_cas","comparison_cas_version","movement_cas","movement_cas_version","market_cas","market_cas_version","finalization_cas","finalization_cas_version","civic_cas","civic_cas_version","preview_selection","expected_environment_sha256","expected_spec_sha256","expected_projection_sha256","expected_sale_sha256","expected_approval_sha256","operation_key"];
        let fixture=fixture();
        let tool=fields(fixture["tools"].as_array().unwrap().iter().find(|t|t["name"]=="physics_check").unwrap());
        let mut input=serde_json::json!({"env":"Moon","spec":{}});
        prop_assert!(relay_request(&tool,&brain(&input),12).is_ok());
        input[names[index]]=value.into();
        prop_assert!(relay_request(&tool,&brain(&input),12).is_err());
    }
}
