//! P-LIVESTATE-02 (owner 2026-12-04, "no Grid life shown"): the acts `GET /local/grid` shows are the
//! Python Brain's `(log + new)[-20:]` after every chat turn — the last 20 at most, newest last, none
//! lost while there is room, none made up — over generated sequences of turns.
//!
//! Seed: `PBT_SEED` (printed). Cases: `PBT_CASES` (default 1000).

use noesis_brain_server::chat::{keep_last, CHAT_ACTION_LOG};
use proptest::prelude::*;
use proptest::test_runner::{Config, RngAlgorithm, TestRng, TestRunner};

fn runner(name: &str) -> TestRunner {
    let seed: u64 = std::env::var("PBT_SEED").ok().and_then(|s| s.parse().ok()).unwrap_or_else(|| {
        std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(1, |d| d.as_nanos() as u64)
    });
    let cases: u32 = std::env::var("PBT_CASES").ok().and_then(|s| s.parse().ok()).unwrap_or(1000);
    eprintln!("[{name}] PBT_SEED={seed} PBT_CASES={cases}");
    let mut bytes = [0u8; 32];
    bytes[..8].copy_from_slice(&seed.to_le_bytes());
    TestRunner::new_with_rng(Config { cases, failure_persistence: None, ..Config::default() }, TestRng::from_seed(RngAlgorithm::ChaCha, &bytes))
}

#[test]
fn p_livestate_02_the_last_acts_are_python_s() {
    runner("P-LIVESTATE-02").run(&(prop::collection::vec(prop::collection::vec(any::<u16>(), 0..30), 0..12), 0usize..25), |(turns, n)| {
        let n = if n == 0 { CHAT_ACTION_LOG } else { n };
        let mut log: Vec<u16> = Vec::new();
        let mut all: Vec<u16> = Vec::new();
        for turn in &turns {
            keep_last(&mut log, turn, n);
            all.extend(turn);
            // Python: self._chat_action_log = (self._chat_action_log + actions)[-n:]
            let want = &all[all.len().saturating_sub(n)..];
            prop_assert_eq!(&log[..], want);
            prop_assert!(log.len() <= n);
        }
        Ok(())
    })
    .unwrap();
}
