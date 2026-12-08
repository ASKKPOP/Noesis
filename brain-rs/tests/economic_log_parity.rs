//! P-ECON-07: the log line for a model reply the economic cycle could not read is the Python
//! Brain's, byte for byte (`brain/parity/fixtures/economic_log.json`), and, on generated replies,
//! one line holding at most 300 characters of the reply with its spacing collapsed.
//! Seed: `PBT_SEED` repeats a run (printed either way). Cases: `PBT_CASES` (default 1000).

use noesis_brain::economic_logic::dropped_reply_line;
use noesis_brain::pytext::is_space;
use proptest::prelude::*;
use proptest::test_runner::{Config, RngAlgorithm, TestRng, TestRunner};
use serde_json::Value as J;

const PREFIX: &str = "[Brain] economic reply not understood, nothing sent: ";

#[test]
fn p_econ_07_the_line_is_pythons() {
    let path = format!("{}/../brain/parity/fixtures/economic_log.json", env!("CARGO_MANIFEST_DIR"));
    let fixture: J = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
    let cases = fixture["cases"].as_array().unwrap();
    assert!(cases.len() >= 300);
    for case in cases {
        let reply = case["reply"].as_str().unwrap();
        assert_eq!(dropped_reply_line(reply), case["line"].as_str().unwrap(), "reply {reply:?}");
    }
}

#[test]
fn p_econ_07_one_line_with_the_reply() {
    let seed: u64 = std::env::var("PBT_SEED").ok().and_then(|s| s.parse().ok()).unwrap_or_else(|| {
        std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(1, |d| d.as_nanos() as u64)
    });
    let cases: u32 = std::env::var("PBT_CASES").ok().and_then(|s| s.parse().ok()).unwrap_or(1000);
    eprintln!("[P-ECON-07 log line] PBT_SEED={seed} PBT_CASES={cases}");
    let mut bytes = [0u8; 32];
    bytes[..8].copy_from_slice(&seed.to_le_bytes());
    let config = Config { cases, failure_persistence: None, ..Config::default() };
    let reply = prop_oneof![any::<String>(), "[ \\t\\n\\r\u{1c}\u{85}\u{3000}a-z{}\"\\\\]{0,600}"];
    TestRunner::new_with_rng(config, TestRng::from_seed(RngAlgorithm::ChaCha, &bytes))
        .run(&reply, |reply| {
            let line = dropped_reply_line(&reply);
            prop_assert!(!line.contains('\n') && !line.contains('\r'), "one line");
            let quoted = line.strip_prefix(PREFIX).expect("the prefix");
            let shown: String = serde_json::from_str(quoted).expect("the reply, JSON-quoted");
            let flat = reply.split(is_space).filter(|w| !w.is_empty()).collect::<Vec<_>>().join(" ");
            prop_assert_eq!(&shown, &flat.chars().take(300).collect::<String>());
            prop_assert!(shown.chars().count() <= 300);
            Ok(())
        })
        .unwrap();
}
