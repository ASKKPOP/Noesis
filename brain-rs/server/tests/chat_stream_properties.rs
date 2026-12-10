//! P-CHATCTL-04 on the Rust Brain's chat on a Grid (port piece P3b part 2): the real `chat_turn_with`
//! and tool loop, a scripted model and Grid, over generated turns — each round a final text or 1-3
//! tool calls (any of them a question to the owner, valid or not; a Grid read; an own tool) — with
//! Stop pressed after any number of events, or never. Checked on the events: every tool that starts
//! ends, one at a time; no tool starts after Stop or after a question; one question at most, and the
//! model is not asked again after it; the reply is the question when one was asked. The turn runs on a
//! Grid or off it (owner 2026-12-04: off a Grid chat has the own tools); the rules are the same. Same
//! rules as the TLA+ model verification/tla/ChatStream.tla and the Python test.
//!
//! Seed: `PBT_SEED` (printed). Cases: `PBT_CASES` (default 1000).

mod stub;

use std::sync::{Arc, Mutex};

use noesis_brain::enroll;
use noesis_brain::json::Value;
use noesis_brain_server::brain::{Brain, ChatAnswer, LlmSettings, Provider, Settings};
use noesis_brain_server::chat::ChatRequest;
use noesis_brain_server::grid::{GridLink, TokenManager};
use proptest::prelude::*;
use proptest::test_runner::{Config, RngAlgorithm, TestRng, TestRunner};
use serde_json::json;
use stub::Stub;

fn runner(name: &str) -> TestRunner {
    let seed: u64 = std::env::var("PBT_SEED").ok().and_then(|s| s.parse().ok()).unwrap_or(20261204);
    let cases: u32 = std::env::var("PBT_CASES").ok().and_then(|s| s.parse().ok()).unwrap_or(1000);
    eprintln!("[{name}] PBT_SEED={seed} PBT_CASES={cases}");
    let mut bytes = [0u8; 32];
    bytes[..8].copy_from_slice(&seed.to_le_bytes());
    TestRunner::new_with_rng(Config { cases, failure_persistence: None, ..Config::default() }, TestRng::from_seed(RngAlgorithm::ChaCha, &bytes))
}

const CATALOG: &str = r#"{"version": 1, "tools": [{"name": "civic_account", "description": "Balance.", "input_schema": {"type": "object", "properties": {}}, "method": "GET", "path": "/api/v1/civic/account", "kind": "read"}], "refusals": {}}"#;

fn call() -> impl Strategy<Value = serde_json::Value> {
    prop::sample::select(vec![
        json!({"function": {"name": "civic_account", "arguments": {}}}),
        json!({"function": {"name": "goals_list", "arguments": {}}}),
        json!({"function": {"name": "ask_owner", "arguments": {"question": "Which?", "choices": ["a", "b"]}}}),
        json!({"function": {"name": "ask_owner", "arguments": {"question": "", "choices": ["a"]}}}),
    ])
}

fn round() -> impl Strategy<Value = serde_json::Value> {
    prop_oneof![
        1 => Just(json!({"model": "qwen3:4b", "message": {"role": "assistant", "content": "ok"}, "done": true})),
        3 => (prop::collection::vec(call(), 1..4), any::<bool>()).prop_map(|(calls, say)| json!({"model": "qwen3:4b", "message": {"role": "assistant", "content": if say { "working" } else { "" }, "tool_calls": calls}, "done": true})),
    ]
}

#[test]
fn p_chatctl_04_the_stream_keeps_its_rules() {
    let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
    runner("P-CHATCTL-04 rust").run(&(prop::collection::vec(round(), 1..6), prop::option::of(1usize..12), any::<bool>()), |(rounds, stop_after, on_grid)| {
        let (events, answer, model_calls, asked_at) = rt.block_on(async {
            let replies: Vec<serde_json::Value> = rounds.iter().map(|r| json!({"status": 200, "body": r.to_string()})).collect();
            let stub = Stub::start(&json!({
                "GET /api/tags": [{"status": 200, "body": "{\"models\": [{\"name\": \"qwen3:4b\"}]}"}],
                "GET /api/v1/brain/catalog": [{"status": 200, "body": CATALOG}],
                "GET /api/v1/civic/account": [{"status": 200, "body": "{\"balance_wei\": \"1\"}"}],
                "POST /api/chat": replies,
            }))
            .await;
            let brain = Arc::new(Brain::open(&Settings {
                yaml: "identity: {name: June}\ntelos:\n  short_term: [\"learn\"]\n".into(),
                did: "did:noesis:nous:june".into(),
                grid_name: "genesis".into(),
                location: "Agora Central".into(),
                data_dir: None,
                llm: LlmSettings { provider: Provider::Ollama { host: stub.url.clone() }, model: "qwen3:4b".into() },
            }).unwrap());
            if on_grid {
                let link = Arc::new(GridLink::new(&stub.url, Arc::new(TokenManager::new("did:noesis:nous:june", "did:civic:x", enroll::key_from_seed(&[1; 32])))));
                let _ = brain.grid.set(link);
            }
            let events: Arc<Mutex<Vec<Value>>> = Arc::new(Mutex::new(Vec::new()));
            let asked_at: Arc<Mutex<Option<usize>>> = Arc::new(Mutex::new(None));
            let (ev, b2, aa, st) = (events.clone(), brain.clone(), asked_at.clone(), stub.sent_handle());
            let sink: Arc<dyn Fn(Value) + Send + Sync> = Arc::new(move |e: Value| {
                let mut v = ev.lock().unwrap();
                if let Value::Object(o) = &e {
                    if noesis_brain::json::get(o, "type") == Some(&Value::Str("ask".into())) {
                        *aa.lock().unwrap() = Some(st().iter().filter(|r| r["path"] == "/api/chat").count());
                    }
                }
                v.push(e);
                if stop_after == Some(v.len()) {
                    b2.chat_stop.store(true, std::sync::atomic::Ordering::SeqCst);
                }
            });
            let request = ChatRequest { text: "hi".into(), history: vec![], images: vec![] };
            let (answer, _actions) = brain.chat_turn_with(&request, Some(sink)).await;
            let calls = stub.sent().iter().filter(|r| r["path"] == "/api/chat").count();
            let got = events.lock().unwrap().clone();
            let at = *asked_at.lock().unwrap();
            (got, answer, calls, at)
        });
        let kind = |e: &Value| match e {
            Value::Object(o) => match noesis_brain::json::get(o, "type") { Some(Value::Str(t)) => t.clone(), _ => String::new() },
            _ => String::new(),
        };
        let types: Vec<String> = events.iter().map(kind).collect();
        let starts: Vec<usize> = types.iter().enumerate().filter(|(_, t)| *t == "tool_start").map(|(i, _)| i + 1).collect();
        let ends: Vec<usize> = types.iter().enumerate().filter(|(_, t)| *t == "tool_end").map(|(i, _)| i + 1).collect();
        let asks: Vec<usize> = types.iter().enumerate().filter(|(_, t)| *t == "ask").map(|(i, _)| i + 1).collect();
        prop_assert_eq!(starts.len(), ends.len(), "every tool that starts ends: {:?}", types);
        for (s, e) in starts.iter().zip(&ends) {
            prop_assert!(s < e);
        }
        for (e, s2) in ends.iter().zip(starts.iter().skip(1)) {
            prop_assert!(e < s2, "one tool at a time");
        }
        if let Some(k) = stop_after {
            prop_assert!(starts.iter().all(|s| *s <= k), "no tool starts after Stop: {:?} stop at {}", types, k);
        }
        prop_assert!(asks.len() <= 1);
        if let Some(a) = asks.first() {
            prop_assert!(starts.iter().all(|s| s < a), "no tool starts after the question: {:?}", types);
            prop_assert_eq!(Some(model_calls), asked_at, "the model was not asked again after the question");
            prop_assert_eq!(answer, ChatAnswer::Reply("Which?".into()));
        }
        Ok(())
    })
    .unwrap();
}
