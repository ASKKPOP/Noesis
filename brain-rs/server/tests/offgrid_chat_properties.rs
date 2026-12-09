//! P-CHATCTL-08 (owner 2026-12-04) on the Rust Brain's real `chat_turn_with` and tool loop, over
//! generated cases: the Nous is off a Grid, or on a Grid whose catalog cannot be read (404, 500, not
//! JSON) or offers nothing, or on a Grid with a catalog; it is chatted with several times there, on
//! /local/chat or the stream, and each round the model calls any mix of own tools, the catalog's tools,
//! names nobody offers and ask_owner. Checked after every turn:
//!
//! - the tools offered are exactly the own tools (plus ask_owner, plan_set, my_settings_set, my_connector_add and my_connector_remove on a stream) without a usable catalog,
//!   and the own tools then the catalog's unshadowed tools with one, every round;
//! - without a usable catalog nothing reaches a Grid but the catalog read (nothing at all off a Grid);
//!   with one, the Grid is asked once for each Grid tool that ran unrefused, then sent their digests in
//!   one post (P-CHATMIRROR-01), and asked for nothing else;
//! - a name nobody offered is refused, labelled "", and runs nothing;
//! - the Live State's list of acts in the Grid grows only on a turn with Grid tools, by that turn's acts.
//!
//! Same rules as verification/tla/ChatStream.tla, verification/lean/Verification/NousApi.lean and the
//! Python test brain/test/test_offgrid_chat_properties.py. Seed: `PBT_SEED` (printed). Cases: `PBT_CASES`
//! (default 1000).

mod stub;

use std::sync::Arc;

use noesis_brain::enroll;
use noesis_brain::json::{self, Value};
use noesis_brain_server::brain::{Brain, LlmSettings, Provider, Settings};
use noesis_brain_server::chat::{self, ChatRequest};
use noesis_brain_server::grid::{GridLink, TokenManager};
use proptest::prelude::*;
use proptest::test_runner::{Config, RngAlgorithm, TestRng, TestRunner};
use serde_json::{json, Value as J};
use stub::Stub;

fn runner(name: &str) -> TestRunner {
    let seed: u64 = std::env::var("PBT_SEED").ok().and_then(|s| s.parse().ok()).unwrap_or(20261205);
    let cases: u32 = std::env::var("PBT_CASES").ok().and_then(|s| s.parse().ok()).unwrap_or(1000);
    eprintln!("[{name}] PBT_SEED={seed} PBT_CASES={cases}");
    let mut bytes = [0u8; 32];
    bytes[..8].copy_from_slice(&seed.to_le_bytes());
    TestRunner::new_with_rng(Config { cases, failure_persistence: None, ..Config::default() }, TestRng::from_seed(RngAlgorithm::ChaCha, &bytes))
}

const OWN: [&str; 11] = ["my_state", "memory_recent", "goals_list", "goal_add", "goal_drop", "reminder_set", "reminders_list",
    "memory_search", "my_skills", "my_skill_learn", "my_connectors"];
const GRID: [&str; 3] = ["civic_account", "dues_pay", "goals_list"];
const CATALOG: &str = r#"{"version": 1, "tools": [
 {"name": "civic_account", "description": "Balance.", "input_schema": {"type": "object", "properties": {}}, "method": "GET", "path": "/api/v1/civic/account", "kind": "read"},
 {"name": "dues_pay", "description": "Pay.", "input_schema": {"type": "object", "properties": {"dueId": {"type": "string"}}, "required": ["dueId"]}, "method": "POST", "path": "/api/v1/civic/dues/:dueId/pay", "kind": "act"},
 {"name": "goals_list", "description": "Shadowed.", "input_schema": {"type": "object", "properties": {}}, "method": "GET", "path": "/api/v1/shadowed", "kind": "read"}],
 "refusals": {}}"#;
const CATALOG_PATH: &str = "/api/v1/brain/catalog";
const ACTIONS_PATH: &str = "/api/v1/brain/actions";

#[derive(Debug, Clone, Copy, PartialEq)]
enum Place {
    Off,
    Catalog,
    Empty,
    NotFound,
    Fails,
    Garbage,
}

fn place() -> impl Strategy<Value = Place> {
    prop::sample::select(vec![Place::Off, Place::Catalog, Place::Empty, Place::NotFound, Place::Fails, Place::Garbage])
}

fn name() -> impl Strategy<Value = String> {
    let mut names: Vec<String> = OWN.iter().chain(GRID.iter()).map(|s| s.to_string()).collect();
    names.extend(["civic_dues", "rm_rf", ""].iter().map(|s| s.to_string()));
    prop::sample::select(names)
}

fn call() -> impl Strategy<Value = J> {
    prop_oneof![
        5 => name().prop_map(|n| json!({"function": {"name": n, "arguments": {}}})),
        1 => Just(json!({"function": {"name": "ask_owner", "arguments": {"question": "Which?", "choices": ["a", "b"]}}})),
    ]
}

fn round() -> impl Strategy<Value = J> {
    prop_oneof![
        1 => Just(json!({"model": "qwen3:4b", "message": {"role": "assistant", "content": "ok"}, "done": true})),
        3 => prop::collection::vec(call(), 1..4).prop_map(|calls| json!({"model": "qwen3:4b", "message": {"role": "assistant", "content": "", "tool_calls": calls}, "done": true})),
    ]
}

fn turn() -> impl Strategy<Value = (Vec<J>, bool)> {
    (prop::collection::vec(round(), 1..5), any::<bool>())
}

fn script(place: Place, rounds: &[J]) -> J {
    let catalog = match place {
        Place::Catalog => json!([{"status": 200, "body": CATALOG}]),
        Place::Empty => json!([{"status": 200, "body": "{\"version\": 1, \"tools\": [], \"refusals\": {}}"}]),
        Place::NotFound => json!([{"status": 404, "body": "{}"}]),
        Place::Fails => json!([{"status": 500, "body": "{}"}]),
        Place::Garbage => json!([{"status": 200, "body": "<html>"}]),
        Place::Off => json!([]),
    };
    let replies: Vec<J> = rounds.iter().map(|r| json!({"status": 200, "body": r.to_string()})).collect();
    json!({
        "GET /api/tags": [{"status": 200, "body": "{\"models\": [{\"name\": \"qwen3:4b\"}]}"}],
        "GET /api/v1/brain/catalog": catalog,
        "GET /api/v1/civic/account": [{"status": 200, "body": "{\"balance_wei\": \"1\"}"}],
        "POST /api/chat": replies,
    })
}

fn offered_names(body: &str) -> Vec<String> {
    let v: J = serde_json::from_str(body).unwrap();
    v["tools"].as_array().map(|ts| ts.iter().map(|t| t["function"]["name"].as_str().unwrap().to_string()).collect()).unwrap_or_default()
}

fn field<'a>(v: &'a Value, k: &str) -> Option<&'a Value> {
    match v {
        Value::Object(o) => json::get(o, k),
        _ => None,
    }
}

#[test]
fn p_chatctl_08_where_the_turn_runs() {
    let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
    runner("P-CHATCTL-08 rust").run(&(place(), prop::collection::vec(turn(), 1..4)), |(place, turns)| {
        rt.block_on(async {
            let stub = Stub::start(&script(place, &[])).await;
            let brain = Arc::new(
                Brain::open(&Settings {
                    yaml: "identity: {name: June}\ntelos:\n  short_term: [\"learn\"]\n".into(),
                    did: "did:noesis:nous:june".into(),
                    grid_name: "genesis".into(),
                    location: "Agora Central".into(),
                    data_dir: None,
                    llm: LlmSettings { provider: Provider::Ollama { host: stub.url.clone() }, model: "qwen3:4b".into() },
                })
                .unwrap(),
            );
            if place != Place::Off {
                let tokens = TokenManager::new("did:noesis:nous:june", "did:civic:x", enroll::key_from_seed(&[1; 32]));
                let _ = brain.grid.set(Arc::new(GridLink::new(&stub.url, Arc::new(tokens))));
            }
            let usable = place == Place::Catalog;
            for (rounds, streamed) in &turns {
                stub.set_script(&script(place, rounds));
                let log_before = brain.chat_action_log.lock().unwrap().clone();
                let sink: Option<Arc<dyn Fn(Value) + Send + Sync>> = if *streamed { Some(Arc::new(|_e: Value| {})) } else { None };
                let request = ChatRequest { text: "hi".into(), history: vec![], images: vec![] };
                let (_answer, actions) = brain.chat_turn_with(&request, sink).await;
                let sent = stub.sent();
                let mut own: Vec<String> = OWN.iter().map(|s| s.to_string()).collect();
                if *streamed {
                    own.push("ask_owner".into());
                    own.push("plan_set".into());
                    own.push("my_settings_set".into());
                    own.push("my_connector_add".into());
                    own.push("my_connector_remove".into());
                }
                let mut want = own.clone();
                if usable {
                    want.extend(GRID.iter().map(|s| s.to_string()).filter(|n| !own.contains(n)));
                }
                // what was offered, every round
                let offered: Vec<Vec<String>> = sent.iter().filter(|r| r["path"] == "/api/chat").map(|r| offered_names(r["body"].as_str().unwrap())).collect();
                prop_assert!(!offered.is_empty());
                for o in &offered {
                    prop_assert_eq!(o, &want, "{:?}", place);
                }
                // what reached a Grid
                let grid_paths: Vec<String> = sent.iter().map(|r| r["path"].as_str().unwrap().to_string()).filter(|p| p != "/api/chat" && p != "/api/tags").collect();
                if place == Place::Off {
                    prop_assert!(grid_paths.is_empty(), "off a Grid nothing reaches a Grid: {:?}", grid_paths);
                } else if !usable {
                    prop_assert!(grid_paths.iter().all(|p| p == CATALOG_PATH), "{:?}", grid_paths);
                } else {
                    let ran: Vec<&Value> = actions
                        .iter()
                        .filter(|a| !matches!(field(a, "kind"), Some(Value::Str(k)) if k == "own" || k.is_empty()))
                        .filter(|a| field(a, "refused") == Some(&Value::Bool(false)))
                        .collect();
                    // the tool calls, apart from the one audit post that follows them (P-CHATMIRROR-01)
                    let posts = grid_paths.iter().filter(|p| *p == ACTIONS_PATH).count();
                    prop_assert_eq!(posts, usize::from(!ran.is_empty()), "{:?} {:?}", grid_paths, actions);
                    let calls: Vec<&String> = grid_paths.iter().filter(|p| *p != CATALOG_PATH && *p != ACTIONS_PATH).collect();
                    prop_assert_eq!(calls.len(), ran.len(), "{:?} {:?}", grid_paths, actions);
                    prop_assert!(calls.iter().all(|p| *p == "/api/v1/civic/account"), "{:?}", calls);
                }
                // labels: a name nobody offered is refused and labelled ""
                for a in &actions {
                    let tool = match field(a, "tool") { Some(Value::Str(t)) => t.clone(), _ => String::new() };
                    if !want.contains(&tool) {
                        prop_assert_eq!(field(a, "refused"), Some(&Value::Bool(true)));
                        prop_assert_eq!(field(a, "kind"), Some(&Value::Str(String::new())));
                    }
                    if field(a, "kind") == Some(&Value::Str("own".into())) {
                        prop_assert!(own.contains(&tool));
                    }
                }
                // the Live State's Grid list
                let log_after = brain.chat_action_log.lock().unwrap().clone();
                if usable {
                    let mut expected = log_before.clone();
                    chat::keep_last(&mut expected, &actions, chat::CHAT_ACTION_LOG);
                    prop_assert_eq!(log_after, expected);
                } else {
                    prop_assert_eq!(log_after, log_before);
                }
            }
            Ok(())
        })
    })
    .unwrap();
}
