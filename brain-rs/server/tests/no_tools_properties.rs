//! P-CHATNOTOOL-01 on the Rust Brain's real `chat_turn_with`, tool loop and Ollama client, over
//! generated chats: any run of own-tool calls ended by a text, Ollama's "does not support tools" or
//! another failure; on a Grid or off it; streamed or not; any plain answer.
//!
//! A model refused tools before any tool ran gets one plain call and its answer with the note
//! (the note alone when it says nothing). The note precedes a reply with a terminal visual block. A refusal after a tool ran, or any other
//! failure, is a failed turn: no plain call, no memory of an exchange. A model that uses tools never
//! gets the note.
//!
//! Same rules as verification/tla/ChatNoTools.tla, verification/lean/Verification/ChatNoTools.lean and
//! brain/test/test_no_tools_properties.py. Seed `PBT_SEED` (printed), cases `PBT_CASES` (1000).

mod stub;

use std::cell::Cell;
use std::sync::{Arc, Mutex};

use noesis_brain::enroll;
use noesis_brain::json::Value;
use noesis_brain_server::brain::{Brain, ChatAnswer, LlmSettings, Provider, Settings};
use noesis_brain_server::chat::{ChatRequest, NO_TOOLS_NOTE};
use noesis_brain_server::grid::{GridLink, TokenManager};
use proptest::prelude::*;
use proptest::test_runner::{Config, RngAlgorithm, TestRng, TestRunner};
use serde_json::{json, Value as J};
use stub::Stub;

fn runner(name: &str) -> TestRunner {
    let seed: u64 = std::env::var("PBT_SEED").ok().and_then(|s| s.parse().ok()).unwrap_or(20261206);
    let cases: u32 = std::env::var("PBT_CASES").ok().and_then(|s| s.parse().ok()).unwrap_or(1000);
    eprintln!("[{name}] PBT_SEED={seed} PBT_CASES={cases}");
    let mut bytes = [0u8; 32];
    bytes[..8].copy_from_slice(&seed.to_le_bytes());
    TestRunner::new_with_rng(Config { cases, failure_persistence: None, ..Config::default() }, TestRng::from_seed(RngAlgorithm::ChaCha, &bytes))
}

const CATALOG: &str = r#"{"version": 1, "tools": [
 {"name": "civic_account", "description": "Balance.", "input_schema": {"type": "object", "properties": {}}, "method": "GET", "path": "/api/v1/civic/account", "kind": "read"}],
 "refusals": {}}"#;

#[derive(Debug, Clone)]
enum End {
    Text(String),
    Refuse,
    Fail,
}

fn end() -> impl Strategy<Value = End> {
    prop_oneof![
        "[ a-zA-Z.é]{0,30}".prop_map(End::Text),
        Just(End::Refuse),
        Just(End::Fail),
    ]
}

fn said() -> impl Strategy<Value = (String, bool)> {
    prop_oneof![
        Just((String::new(), false)),
        Just(("   ".to_string(), false)),
        Just((" hello ".to_string(), false)),
        "[ a-zA-Z\n.é]{0,40}".prop_map(|text| (text, false)),
        (
            "[a-zA-Zé가-힣]{1,20}",
            "[a-zA-Zé가-힣]{1,20}",
            prop::sample::select(vec!["\n", "\r\n", "\r", "\u{2028}", "\u{2029}"]),
            any::<bool>(),
        )
            .prop_map(|(first, second, newline, terminal)| {
                let data = json!({"kind": "flow", "title": "Review", "steps": [first, second]});
                let tail = if terminal { "  \t\n" } else { "\nText after the block." };
                (format!("Here is the process.{newline}{newline}```nous-visual{newline}{data}{newline}```{tail}"), terminal)
            }),
    ]
}

fn rounds() -> impl Strategy<Value = Vec<Vec<&'static str>>> {
    prop::collection::vec(prop::collection::vec(prop::sample::select(vec!["goals_list", "my_state", "memory_recent", "reminders_list", "no_such_tool"]), 1..4), 0..3)
}

fn reply(content: &str) -> J {
    json!({"status": 200, "body": json!({"model": "qwen3:4b", "message": {"role": "assistant", "content": content}, "done": true}).to_string()})
}

/// What Ollama answers, request by request. The router tries two clients, so a failure is met twice.
fn script(rounds: &[Vec<&str>], end: &End, said: &str) -> J {
    let mut chat: Vec<J> = rounds
        .iter()
        .map(|names| {
            let calls: Vec<J> = names.iter().map(|n| json!({"function": {"name": n, "arguments": {}}})).collect();
            json!({"status": 200, "body": json!({"model": "qwen3:4b", "message": {"role": "assistant", "content": "", "tool_calls": calls}, "done": true}).to_string()})
        })
        .collect();
    let failure = |text: &str| json!({"status": 400, "body": json!({"error": text}).to_string()});
    match end {
        End::Text(t) => {
            chat.push(reply(t));
            if rounds.is_empty() && t.trim().is_empty() {
                chat.push(reply(t));
            }
        }
        End::Refuse => {
            let f = failure("registry.ollama.ai/library/qwen3:4b does not support tools");
            chat.extend([f.clone(), f]);
        }
        End::Fail => {
            let f = failure("does not support images");
            chat.extend([f.clone(), f]);
        }
    }
    chat.push(reply(said));
    json!({
        "GET /api/tags": [{"status": 200, "body": "{\"models\": [{\"name\": \"qwen3:4b\"}]}"}],
        "GET /api/v1/brain/catalog": [{"status": 200, "body": CATALOG}],
        "POST /api/chat": chat,
    })
}

fn kind(e: &Value) -> String {
    match e {
        Value::Object(o) => match noesis_brain::json::get(o, "type") {
            Some(Value::Str(s)) => s.clone(),
            _ => String::new(),
        },
        _ => String::new(),
    }
}

#[test]
fn p_chatnotool_01_a_model_without_tools_says_so() {
    let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
    let seen: [Cell<usize>; 5] = Default::default(); // noted, tools, failed, refused after a tool, visual fallback
    runner("P-CHATNOTOOL rust")
        .run(&(rounds(), end(), said(), any::<bool>(), any::<bool>()), |(rounds, end, (said, terminal_visual), on_grid, streamed)| {
            rt.block_on(async {
                let stub = Stub::start(&script(&rounds, &end, &said)).await;
                let dir = tempfile::tempdir().unwrap();
                let brain = Arc::new(
                    Brain::open(&Settings {
                        yaml: "identity: {name: June}\ntelos:\n  short_term: [\"learn\"]\n".into(),
                        did: "did:noesis:nous:june".into(),
                        grid_name: "genesis".into(),
                        location: "Agora Central".into(),
                        data_dir: Some(dir.path().to_path_buf()),
                        llm: LlmSettings { provider: Provider::Ollama { host: stub.url.clone() }, model: "qwen3:4b".into() },
                    })
                    .unwrap(),
                );
                if on_grid {
                    let tokens = TokenManager::new("did:noesis:nous:june", "did:civic:x", enroll::key_from_seed(&[1; 32]));
                    let _ = brain.grid.set(Arc::new(GridLink::new(&stub.url, Arc::new(tokens))));
                }
                let events: Arc<Mutex<Vec<String>>> = Arc::default();
                let sink: Option<Arc<dyn Fn(Value) + Send + Sync>> = streamed.then(|| {
                    let events = events.clone();
                    Arc::new(move |e: Value| events.lock().unwrap().push(kind(&e))) as Arc<dyn Fn(Value) + Send + Sync>
                });
                let (answer, actions) = brain.chat_turn_with(&ChatRequest { text: "hi".into(), history: vec![], images: vec![] }, sink).await;

                let sent = stub.sent();
                let plain = sent
                    .iter()
                    .filter(|r| r["path"] == "/api/chat")
                    .filter(|r| serde_json::from_str::<J>(r["body"].as_str().unwrap()).unwrap().get("tools").is_none())
                    .count();
                for r in sent.iter().filter(|r| r["path"].as_str().unwrap().starts_with("/api/v1/")) {
                    prop_assert_eq!(r["path"].as_str(), Some("/api/v1/brain/catalog"));
                }
                let exchanges = brain
                    .with_memory(|conn| {
                        conn.query_row("SELECT COUNT(*) FROM memories WHERE content LIKE 'My human told me%'", [], |row| row.get::<_, i64>(0))
                    })
                    .unwrap();

                let ran: usize = rounds.iter().map(Vec::len).sum();
                let events = events.lock().unwrap().clone();
                match (&end, ran) {
                    (End::Refuse, 0) => {
                        seen[0].set(seen[0].get() + 1);
                        let want = match said.trim() {
                            "" => NO_TOOLS_NOTE.to_string(),
                            t if terminal_visual => {
                                seen[4].set(seen[4].get() + 1);
                                format!("{NO_TOOLS_NOTE}\n\n{t}")
                            }
                            t => format!("{t}\n\n{NO_TOOLS_NOTE}"),
                        };
                        prop_assert!(matches!(&answer, ChatAnswer::Reply(t) if *t == want), "{:?}", want);
                        prop_assert_eq!(plain, 1);
                        prop_assert!(actions.is_empty());
                        prop_assert!(!events.iter().any(|e| e.starts_with("tool_")));
                        prop_assert_eq!(exchanges, 1);
                    }
                    (End::Text(t), _) => {
                        seen[1].set(seen[1].get() + 1);
                        // P-CHATREL-01 regression. An exhausted blank is distinct from
                        // a provider refusing tools, and cannot restart a completed call.
                        let expected = match (t.trim(), ran) {
                            ("", 0) => "The local model returned no answer. No tool ran.",
                            ("", _) => "The local model returned no final answer. Check the tool results before retrying.",
                            (text, _) => text,
                        };
                        prop_assert!(matches!(&answer, ChatAnswer::Reply(r) if r == expected));
                        let requests = sent.iter().filter(|r| r["path"] == "/api/chat").count();
                        prop_assert_eq!(requests, rounds.len() + 1 + usize::from(t.trim().is_empty() && ran == 0));
                        prop_assert_eq!(plain, 0);
                        prop_assert_eq!(actions.len(), ran);
                    }
                    _ => {
                        seen[2].set(seen[2].get() + 1);
                        if matches!(end, End::Refuse) {
                            seen[3].set(seen[3].get() + 1);
                        }
                        prop_assert!(matches!(&answer, ChatAnswer::ModelFailed(_)));
                        prop_assert_eq!(plain, 0);
                        prop_assert_eq!(exchanges, 0);
                    }
                }
                Ok(())
            })
        })
        .unwrap();
    assert!(seen.iter().all(|c| c.get() > 0), "{:?}", seen.iter().map(Cell::get).collect::<Vec<_>>());
}
