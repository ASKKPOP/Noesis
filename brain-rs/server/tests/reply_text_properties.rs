//! P-CHATCTL-05 on the Rust Claude client: whatever thinking blocks a model sends before its
//! answer, reading the reply gives the answer's text (or "" when it sent only thinking), never a
//! crash. Before 2026-12-03 a thinking block first failed every chat with 500.
//!
//! Seed: `PBT_SEED` repeats a run (it is printed either way). Cases: `PBT_CASES` (default 1000).

use noesis_brain::json::Value;
use noesis_brain_server::llm::read_claude_message;
use proptest::prelude::*;
use proptest::test_runner::{Config, RngAlgorithm, TestRng, TestRunner};
use serde_json::json;

fn runner(name: &str) -> TestRunner {
    let seed: u64 = std::env::var("PBT_SEED").ok().and_then(|s| s.parse().ok()).unwrap_or_else(|| {
        std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(1, |d| d.as_nanos() as u64)
    });
    let cases: u32 = std::env::var("PBT_CASES").ok().and_then(|s| s.parse().ok()).unwrap_or(1000);
    eprintln!("[{name}] PBT_SEED={seed} PBT_CASES={cases}");
    let mut bytes = [0u8; 32];
    bytes[..8].copy_from_slice(&seed.to_le_bytes());
    let config = Config { cases, failure_persistence: None, max_shrink_iters: 2000, ..Config::default() };
    TestRunner::new_with_rng(config, TestRng::from_seed(RngAlgorithm::ChaCha, &bytes))
}

/// A block a thinking model sends before its answer.
fn thinking() -> impl Strategy<Value = serde_json::Value> {
    prop_oneof![
        ".{0,40}".prop_map(|t| json!({"type": "thinking", "thinking": t, "signature": "s"})),
        ".{0,40}".prop_map(|d| json!({"type": "redacted_thinking", "data": d})),
        // A thinking block that also carries a `text` field: still thinking, still skipped.
        ".{0,40}".prop_map(|t| json!({"type": "thinking", "text": t})),
    ]
}

#[test]
fn p_chatctl_05_thinking_never_breaks_the_reply() {
    let strategy = (prop::collection::vec(thinking(), 0..6), prop::option::of(".{0,80}"));
    runner("P-CHATCTL-05").run(&strategy, |(leading, answer)| {
        let mut content = leading.clone();
        if let Some(text) = &answer {
            content.push(json!({"type": "text", "text": text}));
        }
        let body = json!({"content": content, "usage": {"input_tokens": 1, "output_tokens": 1}}).to_string();
        let reply = read_claude_message(body.as_bytes(), &Value::Str("m".into()));
        let expected = Value::Str(answer.clone().unwrap_or_default());
        prop_assert!(reply.is_ok(), "crashed on {body}");
        prop_assert_eq!(reply.unwrap().text, expected);
        Ok(())
    })
    .unwrap();
}

/// Regression for the chat 500 seen in the Nous app on 2026-12-03.
#[test]
fn a_thinking_model_reply_is_read() {
    let body = br#"{"content":[{"type":"thinking","thinking":"hm","signature":"s"},{"type":"text","text":"Hello."}],"usage":{"input_tokens":1,"output_tokens":1}}"#;
    let reply = read_claude_message(body, &Value::Str("m".into())).expect("no crash");
    assert_eq!(reply.text, Value::Str("Hello.".into()));
}
