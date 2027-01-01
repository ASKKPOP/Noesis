//! P-CHATTOOLS-01..02 on the Rust Brain's real `local_tools` and `chat_turn_with`, over generated
//! Grids: off a Grid, a catalog that cannot be read or offers nothing, or a catalog of generated tools
//! (some sharing an own tool's name).
//!
//! 01: the list is exactly what a streamed chat turn then offers the model, in the same order with the
//! same descriptions; `kind` is `own` for an own tool, else the catalog's; `grid` says whether the
//! catalog's tools are in it.
//! 02: reading the list asks no model, changes nothing the Nous keeps, and sends a Grid nothing but
//! the catalog read.
//!
//! Same rules as verification/tla/LocalTools.tla, verification/lean/Verification/LocalTools.lean and
//! brain/test/test_local_tools_properties.py. Seed `PBT_SEED` (printed), cases `PBT_CASES` (1000).

mod stub;

use std::sync::Arc;

use noesis_brain::enroll;
use noesis_brain::json::{dumps_python, Value};
use noesis_brain_server::brain::{Brain, LlmSettings, Provider, Settings};
use noesis_brain_server::chat::ChatRequest;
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

const OWN: [&str; 16] = ["my_state", "memory_recent", "goals_list", "goal_add", "goal_drop", "reminder_set", "reminders_list",
    "memory_search", "my_skills", "my_skill_learn", "my_connectors", "ask_owner", "plan_set", "my_settings_set", "my_connector_add", "my_connector_remove"];

#[derive(Debug, Clone, Copy, PartialEq)]
enum Place {
    Off,
    Catalog,
    NotFound,
    Garbage,
}

/// `(name, kind, description)`, no name twice.
fn catalog() -> impl Strategy<Value = Vec<(String, String, String)>> {
    let mut names = vec!["civic_account", "dues_pay", "act_speak", "cafe_x"];
    names.extend(OWN);
    let tool = (prop::sample::select(names), prop::sample::select(vec!["read", "act", "money"]), ".{0,20}");
    prop::collection::vec(tool, 0..7).prop_map(|tools| {
        let mut out: Vec<(String, String, String)> = Vec::new();
        for (n, k, d) in tools {
            if !out.iter().any(|t| t.0 == n) {
                out.push((n.into(), k.into(), d));
            }
        }
        out
    })
}

#[test]
fn p_chattools_01_02_the_list_is_what_chat_offers() {
    noesis_brain_server::stage0_policy::hold_open_for_tests();
    let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
    let grid_seen = std::cell::Cell::new(0);
    let place = prop::sample::select(vec![Place::Off, Place::Catalog, Place::Catalog, Place::NotFound, Place::Garbage]);
    runner("P-CHATTOOLS-01 rust")
        .run(&(place, catalog(), 1..4usize), |(place, catalog, reads)| {
            rt.block_on(async {
                let body = json!({"version": 1, "refusals": {}, "tools": catalog.iter().map(|(n, k, d)| json!({"name": n, "kind": k, "description": d,
                    "input_schema": {"type": "object", "properties": {}}, "method": "GET", "path": "/api/v1/x"})).collect::<Vec<_>>()});
                let read = match place {
                    Place::Catalog => json!([{"status": 200, "body": body.to_string()}]),
                    Place::NotFound => json!([{"status": 404, "body": "{}"}]),
                    Place::Garbage => json!([{"status": 200, "body": "<html>"}]),
                    Place::Off => json!([]),
                };
                let stub = Stub::start(&json!({
                    "GET /api/tags": [{"status": 200, "body": "{\"models\": [{\"name\": \"qwen3:4b\"}]}"}],
                    "GET /api/v1/brain/catalog": read,
                    "POST /api/chat": [{"status": 200, "body": json!({"model": "qwen3:4b", "message": {"role": "assistant", "content": "ok"}, "done": true}).to_string()}],
                }))
                .await;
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
                *brain.pending_setting.lock().unwrap() = Some(("model".into(), "m2".into()));
                let kept = || {
                    let goals: Vec<String> = brain.lock_telos().goals.iter().map(|g| g.description.clone()).collect();
                    (goals, brain.lock_mind().reminders.pending().len(), brain.pending_setting.lock().unwrap().clone(), brain.chat_action_log.lock().unwrap().clone())
                };
                let before = kept();

                let mut listed: Vec<J> = Vec::new();
                for _ in 0..reads {
                    listed.push(serde_json::from_str(&dumps_python(&brain.local_tools().await)).unwrap());
                }

                // P-CHATTOOLS-02
                prop_assert!(kept() == before);
                for r in stub.sent() {
                    prop_assert_eq!(r["method"].as_str(), Some("GET"));
                    prop_assert_eq!(r["path"].as_str(), Some("/api/v1/brain/catalog"));
                }
                // P-CHATTOOLS-01
                prop_assert!(listed.iter().all(|x| *x == listed[0]));
                let got = &listed[0];
                let sink: Arc<dyn Fn(Value) + Send + Sync> = Arc::new(|_| {});
                brain.chat_turn_with(&ChatRequest { text: "hi".into(), history: vec![], images: vec![] }, Some(sink)).await;
                let chat = stub.sent().into_iter().find(|r| r["path"] == "/api/chat").expect("the model was asked");
                let chat: J = serde_json::from_str(chat["body"].as_str().unwrap()).unwrap();
                let offered: Vec<J> = chat["tools"].as_array().unwrap().iter().map(|t| json!([t["function"]["name"], t["function"]["description"]])).collect();
                let list = got["tools"].as_array().unwrap();
                prop_assert_eq!(list.iter().map(|t| json!([t["name"], t["description"]])).collect::<Vec<_>>(), offered);
                let usable = place == Place::Catalog && !catalog.is_empty();
                prop_assert_eq!(&got["model_tools"], &json!(true));
                prop_assert_eq!(&got["grid"], &json!(usable));
                for t in list {
                    let name = t["name"].as_str().unwrap();
                    let want = if OWN.contains(&name) { "own" } else { catalog.iter().find(|c| c.0 == name).expect("from the catalog").1.as_str() };
                    prop_assert_eq!(t["kind"].as_str().unwrap(), want);
                }
                if list.iter().any(|t| t["kind"] != "own") {
                    grid_seen.set(grid_seen.get() + 1);
                }
                Ok(())
            })
        })
        .unwrap();
    assert!(grid_seen.get() > 0);
}
