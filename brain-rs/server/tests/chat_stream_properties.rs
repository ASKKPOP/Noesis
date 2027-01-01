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

/// P-CHATREL-01. A blank can cost one extra inference, never a replay of a tool.
/// Exercise the real chat loop, including the budget sent over the Ollama wire.
#[test]
fn p_chatrel_01() {
    let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
    let strategy = (prop::option::of(4096usize..65537), any::<bool>(), any::<bool>(), any::<bool>(), any::<bool>(), any::<bool>(), any::<bool>(), "[a-z]{1,14}");
    runner("P-CHATREL-01").run(&strategy, |(window, initial_blank, call, complete, stop, tainted, explicit, visible)| {
        rt.block_on(async {
            let mut replies = Vec::new();
            let mut push = |message| replies.push(json!({"status":200, "body":json!({"message":message,"done":true}).to_string()}));
            if initial_blank {
                push(json!({"content":"  ", "thinking":"private"}));
            }
            if call {
                let instructions = if tainted { "private</think> count" } else { "count" };
                let args = json!({"name":"roof_count","description":"Roof","instructions":instructions});
                push(json!({"content":"<think>private</think>", "tool_calls":[{"function":{"name":"my_skill_learn","arguments":args}}]}));
            }
            let text = if complete { format!("private</think>  {visible}") } else { "<think>private".into() };
            if explicit && !initial_blank && !call {
                push(json!({"content":"The trial has been recorded."}));
            }
            push(json!({"content":text}));
            let stub = Stub::start(&json!({
                "GET /api/tags":[{"body":"{\"models\":[{\"name\":\"qwen3:4b\"}]}"}],
                "POST /api/chat":replies,
            })).await;
            let mut brain = Brain::open_automatic(&Settings {
                yaml: "identity: {name: June}\n".into(),
                did: "did:noesis:nous:june".into(),
                grid_name: "genesis".into(),
                location: "Agora Central".into(),
                data_dir: None,
                llm: LlmSettings { provider: Provider::Ollama { host: stub.url.clone() }, model: "qwen3:4b".into() },
            }).unwrap();
            brain.llm.set_context(window);
            let brain = Arc::new(brain);
            let events = Arc::new(Mutex::new(Vec::new()));
            let log = events.clone();
            let observer = brain.clone();
            let sink = Arc::new(move |event| {
                log.lock().unwrap().push(event);
                if stop {
                    observer.chat_stop.store(true, std::sync::atomic::Ordering::SeqCst);
                }
            });
            let message = if explicit { "Use my_skill_learn once with these exact arguments." } else { "hi" };
            let request = ChatRequest { text:message.into(), history:vec![], images:vec![] };
            let (answer, actions) = brain.chat_turn_with(&request, Some(sink)).await;
            let sent = stub.sent();
            let turns: Vec<_> = sent.iter().filter(|r| r["path"] == "/api/chat").collect();
            let stopped = call && stop;
            let retry = initial_blank || (!call && (!complete || explicit));
            prop_assert_eq!(turns.len(), 1 + usize::from(retry) + usize::from(call && !stopped));
            prop_assert_eq!(actions.len(), usize::from(call));
            if let Some(Value::Object(action)) = actions.first() {
                prop_assert_eq!(noesis_brain::json::get(action, "refused"), Some(&Value::Bool(tainted)));
            }
            prop_assert!(!format!("{:?}", events.lock().unwrap()).contains("private"), "stream exposed reasoning");
            if !stopped {
                let ChatAnswer::Reply(text) = answer else { return Err(TestCaseError::fail("missing reply")); };
                prop_assert!(!text.trim().is_empty() && !text.contains("private"));
                if explicit && (!call || tainted) {
                    prop_assert!(text.contains("No skill change was confirmed"));
                } else if complete {
                    prop_assert_eq!(text, visible);
                }
            }
            for turn in turns {
                let body: serde_json::Value = serde_json::from_str(turn["body"].as_str().unwrap()).unwrap();
                prop_assert!(!body.to_string().contains("private</think> count"));
                prop_assert_eq!(&body["options"]["num_predict"], &json!(window.map_or(2048, |w| (w / 2).min(8192))));
            }
            Ok(())
        })
    }).unwrap();
}
