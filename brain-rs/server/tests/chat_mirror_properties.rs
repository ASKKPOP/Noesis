//! P-CHATMIRROR-01 on the Rust Brain's real `chat_turn_with`, relay and tool loop, over generated chat
//! turns mixing own tools, Grid tools (one lacking its path parameter, so nothing is sent), unknown
//! names and a model that may fail at the end; on a Grid or off it; the audit post may be refused.
//!
//! The calls that sent a request to the Grid's tools, and only those, are posted once after the turn
//! as `tool_used` actions in order, each a name, the SHA-256 of its output and whether it failed; also
//! when the model then fails; nothing is posted when none were sent; a refused post changes nothing.
//!
//! Same rules as verification/tla/ChatMirror.tla, verification/lean/Verification/ChatMirror.lean and
//! brain/test/test_chat_mirror_properties.py. Seed `PBT_SEED` (printed), cases `PBT_CASES` (1000).

mod stub;

use std::cell::Cell;
use std::sync::Arc;

use noesis_brain::enroll;
use noesis_brain_server::brain::{Brain, ChatAnswer, LlmSettings, Provider, Settings};
use noesis_brain_server::chat::ChatRequest;
use noesis_brain_server::grid::{GridLink, TokenManager};
use proptest::prelude::*;
use proptest::test_runner::{Config, RngAlgorithm, TestRng, TestRunner};
use serde_json::{json, Value as J};
use sha2::{Digest, Sha256};
use stub::Stub;

fn runner(name: &str) -> TestRunner {
    let seed: u64 = std::env::var("PBT_SEED").ok().and_then(|s| s.parse().ok()).unwrap_or(20261207);
    let cases: u32 = std::env::var("PBT_CASES").ok().and_then(|s| s.parse().ok()).unwrap_or(1000);
    eprintln!("[{name}] PBT_SEED={seed} PBT_CASES={cases}");
    let mut bytes = [0u8; 32];
    bytes[..8].copy_from_slice(&seed.to_le_bytes());
    TestRunner::new_with_rng(Config { cases, failure_persistence: None, ..Config::default() }, TestRng::from_seed(RngAlgorithm::ChaCha, &bytes))
}

const CATALOG: &str = r#"{"version": 1, "refusals": {}, "tools": [
 {"name": "civic_account", "description": "Balance.", "input_schema": {"type": "object", "properties": {}}, "method": "GET", "path": "/api/v1/civic/account", "kind": "read"},
 {"name": "dues_pay", "description": "Pay.", "input_schema": {"type": "object", "properties": {}}, "method": "POST", "path": "/api/v1/civic/dues/:dueId/pay", "kind": "act"}]}"#;

/// (name, arguments, sends a request on a Grid)
fn call() -> impl Strategy<Value = (&'static str, J, bool)> {
    prop::sample::select(vec![
        ("civic_account", json!({}), true),
        ("dues_pay", json!({"dueId": "d1"}), true),
        ("dues_pay", json!({}), false),
        ("goals_list", json!({}), false),
        ("my_state", json!({}), false),
        ("no_such_tool", json!({}), false),
    ])
}

#[test]
fn p_chatmirror_01_the_grid_gets_the_digests_of_what_it_was_sent() {
    let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
    let seen: [Cell<usize>; 4] = Default::default(); // mirrored, nothing, after a failure, post refused
    let case = (prop::collection::vec(prop::collection::vec(call(), 1..4), 0..3), any::<bool>(), any::<bool>(), any::<bool>(), prop::sample::select(vec![200u16, 403]));
    runner("P-CHATMIRROR rust")
        .run(&case, |(rounds, fails, on_grid, post_refused, status)| {
            rt.block_on(async {
                let mut chat: Vec<J> = rounds
                    .iter()
                    .map(|r| {
                        let calls: Vec<J> = r.iter().map(|(n, a, _)| json!({"function": {"name": n, "arguments": a}})).collect();
                        json!({"status": 200, "body": json!({"model": "qwen3:4b", "message": {"role": "assistant", "content": "", "tool_calls": calls}, "done": true}).to_string()})
                    })
                    .collect();
                chat.push(if fails {
                    json!({"status": 400, "body": "{\"error\": \"down\"}"})
                } else {
                    json!({"status": 200, "body": json!({"model": "qwen3:4b", "message": {"role": "assistant", "content": "ok"}, "done": true}).to_string()})
                });
                let answer = json!({"status": status, "body": "{\"balance_wei\": \"SECRET\"}"});
                let stub = Stub::start(&json!({
                    "GET /api/tags": [{"status": 200, "body": "{\"models\": [{\"name\": \"qwen3:4b\"}]}"}],
                    "GET /api/v1/brain/catalog": [{"status": 200, "body": CATALOG}],
                    "GET /api/v1/civic/account": [answer.clone()],
                    "POST /api/v1/civic/dues/d1/pay": [answer],
                    "POST /api/v1/brain/actions": [{"status": if post_refused { 404 } else { 200 }, "body": "{}"}],
                    "POST /api/chat": chat,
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
                if on_grid {
                    let tokens = TokenManager::new("did:noesis:nous:june", "did:civic:x", enroll::key_from_seed(&[1; 32]));
                    let _ = brain.grid.set(Arc::new(GridLink::new(&stub.url, Arc::new(tokens))));
                }
                let (reply, _) = brain.chat_turn_with(&ChatRequest { text: "hi".into(), history: vec![], images: vec![] }, None).await;
                if fails {
                    prop_assert!(matches!(&reply, ChatAnswer::ModelFailed(_)));
                } else {
                    prop_assert!(matches!(&reply, ChatAnswer::Reply(t) if t == "ok"), "{}", match &reply { ChatAnswer::Reply(t) => t.clone(), ChatAnswer::ModelFailed(w) => format!("model failed: {w}"), _ => "other".into() });
                }

                let sent = stub.sent();
                let posts: Vec<J> = sent
                    .iter()
                    .filter(|r| r["path"] == "/api/v1/brain/actions")
                    .map(|r| serde_json::from_str(r["body"].as_str().unwrap()).unwrap())
                    .collect();
                prop_assert!(sent.iter().any(|r| r["path"] == "/api/chat"), "no model call: {rounds:?} fails={fails} on_grid={on_grid} sent={sent:?}");
                // what the model was given back, per call, in order
                let results: Vec<String> = sent
                    .iter()
                    .rfind(|r| r["path"] == "/api/chat")
                    .map(|r| serde_json::from_str::<J>(r["body"].as_str().unwrap()).unwrap())
                    .unwrap()["messages"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .filter(|m| m["role"] == "tool")
                    .map(|m| m["content"].as_str().unwrap().to_string())
                    .collect();
                let asked: Vec<&(&str, J, bool)> = rounds.iter().flatten().collect();
                let want: Vec<usize> = (0..asked.len()).filter(|i| on_grid && asked[*i].2).collect();
                if want.is_empty() {
                    seen[1].set(seen[1].get() + 1);
                    prop_assert!(posts.is_empty());
                    return Ok(());
                }
                prop_assert_eq!(posts.len(), 1);
                let actions = posts[0]["actions"].as_array().unwrap();
                prop_assert_eq!(actions.len(), want.len());
                for (a, i) in actions.iter().zip(&want) {
                    let digest: String = Sha256::digest(results[*i].as_bytes()).iter().map(|b| format!("{b:02x}")).collect();
                    prop_assert_eq!(a, &json!({"action_type": "tool_used", "channel": "", "text": "", "metadata": {"tool_name": asked[*i].0, "output_sha256": digest, "is_error": status != 200}}));
                }
                prop_assert!(!posts[0].to_string().contains("SECRET"));
                seen[0].set(seen[0].get() + 1);
                if fails {
                    seen[2].set(seen[2].get() + 1);
                }
                if post_refused {
                    seen[3].set(seen[3].get() + 1);
                }
                Ok(())
            })
        })
        .unwrap();
    assert!(seen.iter().all(|c| c.get() > 0), "{:?}", seen.iter().map(Cell::get).collect::<Vec<_>>());
}
