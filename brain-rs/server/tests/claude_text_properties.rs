//! P-CLAUDETEXT-01: the text of a Claude reply is every text block's text, joined in order; a
//! thinking, tool or unknown block adds nothing and never makes the read fail. Runs the real
//! `read_claude_message` on generated 2xx bodies. The same ID marks the Python property test
//! (brain/test/test_claude_text_properties.py) and verification/lean/Verification/ClaudeText.lean.
//! PBT_SEED repeats a run (printed either way); PBT_CASES sets the cases (default 1000).

use noesis_brain::json::Value;
use noesis_brain_server::llm::read_claude_message;
use proptest::prelude::*;
use proptest::test_runner::{Config, RngAlgorithm, TestRng, TestRunner};
use serde_json::{json, Value as J};

fn runner(name: &str) -> TestRunner {
    let seed: u64 = std::env::var("PBT_SEED").ok().and_then(|s| s.parse().ok()).unwrap_or_else(|| {
        std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(7, |d| d.as_nanos() as u64)
    });
    let cases: u32 = std::env::var("PBT_CASES").ok().and_then(|s| s.parse().ok()).unwrap_or(1000);
    eprintln!("[{name}] PBT_SEED={seed} PBT_CASES={cases}");
    let mut bytes = [0u8; 32];
    bytes[..8].copy_from_slice(&seed.to_le_bytes());
    let config = Config { cases, failure_persistence: None, max_shrink_iters: 2000, ..Config::default() };
    TestRunner::new_with_rng(config, TestRng::from_seed(RngAlgorithm::ChaCha, &bytes))
}

#[derive(Clone, Debug)]
enum Block {
    Text(String),
    Other(J),
}

fn word() -> impl Strategy<Value = String> {
    proptest::string::string_regex("[a-z 한🙂\"\\\\]{0,10}").unwrap()
}

fn other() -> impl Strategy<Value = J> {
    prop_oneof![
        word().prop_map(|t| json!({"type": "thinking", "thinking": t, "signature": "s"})),
        Just(json!({"type": "redacted_thinking", "data": "d"})),
        word().prop_map(|n| json!({"type": "tool_use", "id": "toolu_1", "name": n, "input": {}})),
        Just(json!({"type": "server_tool_use", "id": "srvtoolu_1", "name": "web_search", "input": {}})),
        word().prop_map(|t| json!({"type": "weird", "text": t})),
        Just(J::Null),
        word().prop_map(J::String),
    ]
}

fn block() -> impl Strategy<Value = Block> {
    prop_oneof![word().prop_map(Block::Text), other().prop_map(Block::Other)]
}

fn read(blocks: &[Block]) -> String {
    let content: Vec<J> = blocks
        .iter()
        .map(|b| match b {
            Block::Text(t) => json!({"type": "text", "text": t}),
            Block::Other(o) => o.clone(),
        })
        .collect();
    let body = json!({"content": content, "usage": {"input_tokens": 1, "output_tokens": 1}}).to_string();
    match read_claude_message(body.as_bytes(), &Value::Str("claude-sonnet-5-5".into())) {
        Ok(reply) => match reply.text {
            Value::Str(t) => t,
            other => panic!("text is not a string: {other:?}"),
        },
        Err(_) => panic!("the read failed for {body}"),
    }
}

fn texts(blocks: &[Block]) -> String {
    blocks.iter().filter_map(|b| if let Block::Text(t) = b { Some(t.as_str()) } else { None }).collect()
}

#[test]
fn p_claudetext_01_every_text_block_in_order_nothing_else() {
    runner("p_claudetext_01_every_text_block_in_order_nothing_else")
        .run(&proptest::collection::vec(block(), 0..9), |blocks| {
            prop_assert_eq!(read(&blocks), texts(&blocks));
            Ok(())
        })
        .unwrap();
}

#[test]
fn p_claudetext_01_thinking_first_changes_nothing() {
    runner("p_claudetext_01_thinking_first_changes_nothing")
        .run(&(proptest::collection::vec(word(), 0..5), proptest::collection::vec(other(), 1..5)), |(ts, others)| {
            let plain: Vec<Block> = ts.into_iter().map(Block::Text).collect();
            let mut mixed: Vec<Block> = others.into_iter().map(Block::Other).collect();
            mixed.extend(plain.iter().cloned());
            prop_assert_eq!(read(&mixed), read(&plain));
            prop_assert_eq!(read(&plain), texts(&plain));
            Ok(())
        })
        .unwrap();
}
