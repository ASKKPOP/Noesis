//! Property tests for compaction (P-COMPACT-01, P-COMPACT-02, P-COMPACT-03, P-COMPACT-04), generated inputs only.
//! The same IDs mark verification/tla/Compact.tla and verification/lean/Verification/Compact.lean; asking a model
//! is server/tests/compact_properties.rs.
//!
//! Seed: `PBT_SEED` repeats a run (it is printed either way). Cases: `PBT_CASES` (default 1000).

use noesis_brain::compact::{self, Turn};
use proptest::prelude::*;
use proptest::test_runner::{Config, RngAlgorithm, TestRng, TestRunner};

fn runner(name: &str) -> TestRunner {
    let seed: u64 = std::env::var("PBT_SEED").ok().and_then(|s| s.parse().ok()).unwrap_or_else(rand_seed);
    let cases: u32 = std::env::var("PBT_CASES").ok().and_then(|s| s.parse().ok()).unwrap_or(1000);
    eprintln!("[{name}] PBT_SEED={seed} PBT_CASES={cases}");
    let mut bytes = [0u8; 32];
    bytes[..8].copy_from_slice(&seed.to_le_bytes());
    let config = Config { cases, failure_persistence: None, max_shrink_iters: 2000, ..Config::default() };
    TestRunner::new_with_rng(config, TestRng::from_seed(RngAlgorithm::ChaCha, &bytes))
}

fn rand_seed() -> u64 {
    use std::hash::{BuildHasher, Hasher};
    let mut h = std::collections::hash_map::RandomState::new().build_hasher();
    h.write_u64(std::process::id() as u64);
    h.finish()
}

/// A conversation: plain turns and tool calls (an assistant turn opening calls, answered later by a user turn).
fn conversation() -> impl Strategy<Value = Vec<Turn>> {
    prop::collection::vec((0u8..4, 1usize..400, 1usize..4), 1..40).prop_map(|steps| {
        let mut turns = Vec::new();
        let mut open: Vec<String> = Vec::new();
        let mut n = 0;
        for (kind, len, delay) in steps {
            let text = "x".repeat(len);
            match kind {
                0 => {
                    n += 1;
                    let id = format!("call{n}");
                    open.push(id.clone());
                    turns.push(Turn { role: "assistant".into(), text, tool_uses: vec![id], tool_results: vec![] });
                }
                1 if open.len() >= delay.min(open.len()) && !open.is_empty() => {
                    let id = open.remove(0);
                    turns.push(Turn { role: "user".into(), text, tool_uses: vec![], tool_results: vec![id] });
                }
                _ => turns.push(Turn::text(if kind == 2 { "user" } else { "assistant" }, &text)),
            }
        }
        turns
    })
}

static SEEN: [std::sync::atomic::AtomicUsize; 3] =
    [std::sync::atomic::AtomicUsize::new(0), std::sync::atomic::AtomicUsize::new(0), std::sync::atomic::AtomicUsize::new(0)];

#[test]
fn p_compact_01_to_04() {
    let window = prop::sample::select(vec![200usize, 500, 1000, 4000]);
    runner("p_compact").run(&(conversation(), window, prop::option::of("[a-z ]{0,30}")), |(turns, window, summary)| {
        // P-COMPACT-01, stated independently: characters ÷ 4 (rounded up) + 4 per turn, over 80 % of the window
        let estimate: usize = turns.iter().map(|t| t.text.chars().count().div_ceil(4) + 4).sum();
        prop_assert_eq!(compact::due(&turns, window), estimate * 100 > window * 80);
        if !compact::due(&turns, window) {
            return Ok(());
        }
        let Some(start) = compact::cut(&turns, window) else {
            prop_assert!(turns.len() <= compact::KEEP_MIN
                || (1..=turns.len() - compact::KEEP_MIN).all(|i| !compact::safe_cut(&turns, i)));
            return Ok(());
        };
        let out = compact::apply(&turns, start, summary.as_deref());
        SEEN[0].fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        if turns.iter().any(|t| !t.tool_uses.is_empty()) && !compact::safe_cut(&turns, turns.len() - compact::KEEP_MIN) {
            SEEN[1].fetch_add(1, std::sync::atomic::Ordering::Relaxed); // the cut had to move off a split pair
        }
        if summary.is_none() {
            SEEN[2].fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        }
        // P-COMPACT-02: newest turns kept whole, in order, at least 2
        prop_assert!(turns.len() - start >= compact::KEEP_MIN);
        prop_assert_eq!(&out[1..], &turns[start..]);
        prop_assert!(start > 0);
        // the kept part fits 40 % unless the last 2 or a tool pair force more: then no later safe cut exists
        let kept = compact::tokens(&turns[start..]);
        if kept > window * compact::KEEP_PERCENT / 100 {
            let last = turns.len() - compact::KEEP_MIN;
            prop_assert!((start + 1..=last).all(|i| !compact::safe_cut(&turns, i)));
        }
        prop_assert!(compact::safe_cut(&turns, start));
        // P-COMPACT-03: every result kept answers a call that is kept too
        for (i, t) in turns[start..].iter().enumerate() {
            for r in &t.tool_results {
                let opened_before_cut = turns[..start].iter().any(|u| u.tool_uses.contains(r));
                prop_assert!(!opened_before_cut, "a tool result kept without its call (turn {})", start + i);
            }
        }
        // … and no answer still to come: every call opened before the cut was answered before it
        let answered: Vec<&String> = turns[..start].iter().flat_map(|t| t.tool_results.iter()).collect();
        for u in turns[..start].iter().flat_map(|t| t.tool_uses.iter()) {
            prop_assert!(answered.contains(&u), "call {} would be summarised away before its answer", u);
        }
        // P-COMPACT-04: no summary → the drop marker; a summary → the heading, capped
        let first = &out[0].text;
        match summary.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            None => prop_assert_eq!(first, &format!("[Earlier conversation dropped: {start} turns]")),
            Some(s) => {
                prop_assert!(first.starts_with(compact::SUMMARY_HEADING));
                prop_assert!(first.contains(s));
            }
        }
        Ok(())
    }).unwrap();
    let seen: Vec<usize> = SEEN.iter().map(|a| a.load(std::sync::atomic::Ordering::Relaxed)).collect();
    eprintln!("[p_compact] compacted {}, cut moved off a tool pair {}, summary failed {}", seen[0], seen[1], seen[2]);
    let cases: usize = std::env::var("PBT_CASES").ok().and_then(|s| s.parse().ok()).unwrap_or(1000);
    assert!(seen.iter().all(|n| *n >= (cases / 50).max(3)), "the generated runs must compact, move cuts and fail summaries");
}

#[test]
fn summary_is_capped() {
    let turns: Vec<Turn> = (0..10).map(|i| Turn::text(if i % 2 == 0 { "user" } else { "assistant" }, &"y".repeat(400))).collect();
    let start = compact::cut(&turns, 1000).unwrap();
    let out = compact::apply(&turns, start, Some(&"s".repeat(20000)));
    assert_eq!(out[0].text.chars().count(), compact::SUMMARY_HEADING.chars().count() + 1 + compact::SUMMARY_MAX);
}
