//! P-CHATSET-01 on the Rust Brain's real `chat_turn_with` and `my_settings_set`, over generated
//! conversations: a `setting` event is shown only on a stream turn whose message is exactly
//! "Yes, change it" and whose previous chat turn asked about that very setting and value; it carries
//! them unchanged; one question gives at most one event; the turn that applies calls no model.
//! `my_settings_set` takes only provider ollama/claude, join_grid on/off or a model name, is offered
//! only on a stream, and shows the question.
//!
//! Same rules as verification/tla/ChatSetting.tla, verification/lean/Verification/ChatSetting.lean and
//! brain/test/test_chat_setting_properties.py. Seed `PBT_SEED` (printed), cases `PBT_CASES` (1000).

mod stub;

use std::sync::{Arc, Mutex};

use noesis_brain::json::{dumps_python, Value};
use noesis_brain_server::brain::{Brain, ChatAnswer, LlmSettings, Provider, Settings};
use noesis_brain_server::chat::ChatRequest;
use proptest::prelude::*;
use proptest::test_runner::{Config, RngAlgorithm, TestRng, TestRunner};
use serde_json::{json, Value as J};
use stub::Stub;

const YES: &str = "Yes, change it";

fn runner(name: &str) -> TestRunner {
    let seed: u64 = std::env::var("PBT_SEED").ok().and_then(|s| s.parse().ok()).unwrap_or(20261205);
    let cases: u32 = std::env::var("PBT_CASES").ok().and_then(|s| s.parse().ok()).unwrap_or(1000);
    eprintln!("[{name}] PBT_SEED={seed} PBT_CASES={cases}");
    let mut bytes = [0u8; 32];
    bytes[..8].copy_from_slice(&seed.to_le_bytes());
    TestRunner::new_with_rng(Config { cases, failure_persistence: None, ..Config::default() }, TestRng::from_seed(RngAlgorithm::ChaCha, &bytes))
}

fn call() -> impl Strategy<Value = (String, J)> {
    let good = prop::sample::select(vec![("provider", "claude"), ("provider", "ollama"), ("join_grid", "on"), ("join_grid", "off"), ("model", "qwen3:8b"), ("model", "m2")]);
    let setting = prop::sample::select(vec![json!("provider"), json!("model"), json!("join_grid"), json!("colour"), json!(""), J::Null]);
    let value = prop::sample::select(vec![
        json!("ollama"), json!("claude"), json!("on"), json!("off"), json!("qwen3:8b"), json!("a/b-c_d.e"), json!("-x"), json!(""), json!("a b"), json!("a\n"), json!("é"),
        json!("a".repeat(100)), json!("a".repeat(101)), json!(true), J::Null,
    ]);
    prop_oneof![
        3 => good.prop_map(|(s, v)| ("my_settings_set".to_string(), json!({"setting": s, "value": v}))),
        3 => (setting, value).prop_map(|(s, v)| ("my_settings_set".to_string(), json!({"setting": s, "value": v}))),
        // a real setting with another setting's value, often: the near misses
        3 => (prop::sample::select(vec!["provider", "join_grid", "model"]), prop::sample::select(vec!["ollama", "claude", "on", "off", "-x"]))
            .prop_map(|(s, v)| ("my_settings_set".to_string(), json!({"setting": s, "value": v}))),
        1 => Just(("ask_owner".to_string(), json!({"question": "Which?", "choices": [YES, "b"]}))),
        1 => Just(("goals_list".to_string(), json!({}))),
    ]
}

type Turn = (String, bool, Vec<(String, J)>);
type Change = Option<(String, String)>;
type Sink = Arc<dyn Fn(Value) + Send + Sync>;

/// One chat turn: the message, streamed or not, and the tool calls the model then makes.
fn turn() -> impl Strategy<Value = Turn> {
    let message = prop::sample::select(vec![YES, YES, YES, "yes, change it", " Yes, change it", "No", "hello"]).prop_map(String::from);
    (message, any::<bool>(), prop::collection::vec(call(), 0..4))
}

fn takes(input: &J) -> bool {
    let v = input["value"].as_str();
    match input["setting"].as_str() {
        Some("provider") => matches!(v, Some("ollama" | "claude")),
        Some("join_grid") => matches!(v, Some("on" | "off")),
        Some("model") => v.is_some_and(|v| {
            (1..=100).contains(&v.len()) && v.starts_with(|c: char| c.is_ascii_alphanumeric()) && v.chars().all(|c| c.is_ascii_alphanumeric() || "._:/-".contains(c))
        }),
        _ => false,
    }
}

fn reply(content: &str, calls: &[(String, J)]) -> J {
    let calls: Vec<J> = calls.iter().map(|(n, a)| json!({"function": {"name": n, "arguments": a}})).collect();
    let mut message = json!({"role": "assistant", "content": content});
    if !calls.is_empty() {
        message["tool_calls"] = J::Array(calls);
    }
    json!({"status": 200, "body": json!({"model": "qwen3:4b", "message": message, "done": true}).to_string()})
}

/// What the property expects of the turns: for each, the setting it applies, or what it leaves asked.
fn expected(turns: &[Turn]) -> Vec<(Change, Change)> {
    let mut pending: Change = None;
    turns
        .iter()
        .map(|(message, streamed, calls)| {
            let before = pending.take();
            if *streamed && message == YES && before.is_some() {
                return (before, None);
            }
            if *streamed {
                // the turn stops at the first question, its own or ask_owner's
                for (name, input) in calls {
                    if name == "ask_owner" {
                        break;
                    }
                    if name == "my_settings_set" && takes(input) {
                        pending = Some((input["setting"].as_str().unwrap().into(), input["value"].as_str().unwrap().into()));
                        break;
                    }
                }
            }
            (None, pending.clone())
        })
        .collect()
}

#[test]
fn p_chatset_01_only_the_owners_yes_changes_a_setting() {
    let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
    let applied = Mutex::new(0usize);
    runner("P-CHATSET-01 rust")
        .run(&prop::collection::vec(turn(), 1..9), |turns| {
            rt.block_on(async {
                let want = expected(&turns);
                // the model's replies, for the turns that reach it: its tools, then a final text
                let mut script = Vec::new();
                for ((_, streamed, calls), (applies, _)) in turns.iter().zip(&want) {
                    if applies.is_some() {
                        continue;
                    }
                    if !calls.is_empty() {
                        script.push(reply("", calls));
                    }
                    // a streamed turn stops at a question; otherwise the model is asked once more
                    let stops = *streamed && calls.iter().any(|(n, i)| n == "ask_owner" || (n == "my_settings_set" && takes(i)));
                    if !stops {
                        script.push(reply("ok", &[]));
                    }
                }
                script.push(reply("spare", &[]));
                let stub = Stub::start(&json!({"GET /api/tags": [{"status": 200, "body": "{\"models\": [{\"name\": \"qwen3:4b\"}]}"}], "POST /api/chat": script})).await;
                let brain = Arc::new(
                    Brain::open(&Settings {
                        yaml: "identity: {name: June}\n".into(),
                        did: "did:noesis:nous:june".into(),
                        grid_name: "genesis".into(),
                        location: "Agora Central".into(),
                        data_dir: None,
                        llm: LlmSettings { provider: Provider::Ollama { host: stub.url.clone() }, model: "qwen3:4b".into() },
                    })
                    .unwrap(),
                );
                let chats = || stub.sent().iter().filter(|r| r["path"] == "/api/chat").count();
                for ((message, streamed, _), (applies, _)) in turns.iter().zip(&want) {
                    let events: Arc<Mutex<Vec<J>>> = Arc::default();
                    let sink: Option<Sink> = streamed.then(|| {
                        let events = events.clone();
                        Arc::new(move |e: Value| events.lock().unwrap().push(serde_json::from_str(&dumps_python(&e)).unwrap())) as Sink
                    });
                    let before = chats();
                    let (answer, actions) = brain.chat_turn_with(&ChatRequest { text: message.clone(), history: vec![], images: vec![] }, sink).await;
                    let events = events.lock().unwrap().clone();
                    let shown: Vec<&J> = events.iter().filter(|e| e["type"] == "setting").collect();
                    let ChatAnswer::Reply(text) = answer else { return Err(TestCaseError::fail("no reply")) };
                    match applies {
                        Some((s, v)) => {
                            *applied.lock().unwrap() += 1;
                            prop_assert_eq!(&events, &vec![json!({"type": "setting", "setting": s, "value": v})]);
                            prop_assert_eq!(chats(), before, "no model call");
                            prop_assert!(actions.is_empty());
                            prop_assert!(text.starts_with("I asked the app to change ") && text.ends_with(&format!(" to {v}.")), "{}", text);
                        }
                        None => {
                            prop_assert!(shown.is_empty());
                            prop_assert!(chats() > before);
                            let last = stub.sent().into_iter().rfind(|r| r["path"] == "/api/chat").unwrap();
                            let body: J = serde_json::from_str(last["body"].as_str().unwrap()).unwrap();
                            prop_assert_eq!(body["tools"].as_array().unwrap().iter().any(|t| t["function"]["name"] == "my_settings_set"), *streamed);
                        }
                    }
                }
                // what was left asked is what the property says
                prop_assert_eq!(brain.pending_setting.lock().unwrap().clone(), want.last().unwrap().1.clone());
                Ok(())
            })
        })
        .unwrap();
    assert!(applied.into_inner().unwrap() > 0);
}
