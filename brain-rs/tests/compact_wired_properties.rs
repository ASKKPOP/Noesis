//! Property tests for the pure parts of compaction as the running Brain uses it (P-COMPACT-05, P-COMPACT-07,
//! P-COMPACT-10), generated inputs only. The same IDs mark verification/lean/Verification/CompactWired.lean; the
//! wired loop and chat are brain-rs/server/tests/compact_wired_properties.rs.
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

/// What `NOUS_CONTEXT_TOKENS` may hold: unset, blank, numbers around every boundary (with spaces and signs), huge
/// numbers, text, unicode digits.
fn raw_setting() -> impl Strategy<Value = Option<String>> {
    let number = prop_oneof![
        Just(0u128),
        Just(1),
        Just(1023),
        Just(1024),
        Just(1025),
        Just(16384),
        Just(1_048_575),
        Just(1_048_576),
        Just(1_048_577),
        Just(u64::MAX as u128),
        Just(u64::MAX as u128 + 1),
        0u128..2_000_000,
    ];
    let numeric = (number, "[ \t]{0,2}", "[ \t]{0,2}", prop::sample::select(vec!["", "+", "-", "0"]))
        .prop_map(|(n, before, after, sign)| format!("{before}{sign}{n}{after}"));
    prop_oneof![
        Just(None),
        "[ \t]{0,3}".prop_map(Some),
        numeric.prop_map(Some),
        "[a-z0-9._ -]{1,12}".prop_map(Some),
        "[١٢٣٤٥]{1,5}".prop_map(Some), // digits Rust does not read as a number
        Just(Some("16k".into())),
        Just(Some("1e4".into())),
        Just(Some("NaN".into())),
        Just(Some("0".into())),
        Just(Some(" 00\t".into())),
    ]
}

/// P-COMPACT-05: unset or blank → 32,768; `0` → off; 1,024 … 1,048,576 → that; anything else → 32,768, said.
#[test]
fn p_compact_05_context_setting() {
    let seen = std::cell::RefCell::new([0usize; 4]); // default, off, taken, bad
    runner("P-COMPACT-05")
        .run(&raw_setting(), |raw| {
            let (window, bad) = compact::context_tokens(raw.as_deref());
            // the reference, written apart from the code
            let text = raw.as_deref().map(str::trim).unwrap_or("");
            let want: (Option<usize>, bool) = if text.is_empty() {
                (Some(32768), false)
            } else {
                let digits = text.strip_prefix('+').unwrap_or(text);
                match (digits.chars().all(|c| c.is_ascii_digit()) && !digits.is_empty()).then(|| digits.parse::<u128>().ok()).flatten() {
                    Some(0) => (None, false),
                    Some(n) if (1024..=1_048_576).contains(&n) => (Some(n as usize), false),
                    _ => (Some(32768), true),
                }
            };
            prop_assert_eq!((window, bad), want, "for {:?}", raw);
            if let Some(w) = window {
                prop_assert!((1024..=1_048_576).contains(&w));
            }
            seen.borrow_mut()[match (window, bad) {
                (_, true) => 3,
                (None, _) => 1,
                (Some(32768), false) if text.is_empty() => 0,
                _ => 2,
            }] += 1;
            Ok(())
        })
        .unwrap();
    let seen = seen.into_inner();
    eprintln!("[P-COMPACT-05] default {}, off {}, taken {}, bad {}", seen[0], seen[1], seen[2], seen[3]);
    assert!(seen.iter().all(|n| *n >= 10), "every outcome must be generated: {seen:?}");
}

/// P-COMPACT-07: the budget is the window less the system prompt, the specs, the task (characters ÷ 4, rounded up)
/// and the reply, never below 0; and compaction against it is due exactly when the conversation is over 80 % of it.
#[test]
fn p_compact_07_budget() {
    let text = prop_oneof!["[a-z ]{0,300}", "[가-힣 ]{0,120}", "[\u{1F600}-\u{1F64F}]{0,40}"];
    let strategy = (
        prop::sample::select(vec![0usize, 1, 100, 1024, 4096, 16384, 200_000, 1_048_576]),
        prop::collection::vec(text, 0..5),
        prop::sample::select(vec![0usize, 1, 512, 1024, 2048, 3072, 200_000]),
        prop::collection::vec(("[a-z]{0,200}", any::<bool>()), 0..8),
    );
    runner("P-COMPACT-07")
        .run(&strategy, |(window, fixed, max_tokens, convo)| {
            let fixed: Vec<&str> = fixed.iter().map(String::as_str).collect();
            let got = compact::budget(window, &fixed, max_tokens);
            let reserved: usize = fixed.iter().map(|t| t.chars().count().div_ceil(4)).sum::<usize>() + max_tokens;
            prop_assert!(got <= window);
            if reserved <= window {
                prop_assert_eq!(got + reserved, window);
            } else {
                prop_assert_eq!(got, 0);
            }
            let turns: Vec<Turn> = convo.iter().map(|(t, u)| Turn::text(if *u { "user" } else { "assistant" }, t)).collect();
            let estimate: usize = turns.iter().map(|t| t.text.chars().count().div_ceil(4) + 4).sum();
            prop_assert_eq!(compact::due(&turns, got), estimate * 100 > got * 80);
            Ok(())
        })
        .unwrap();
}

/// P-COMPACT-10: the summary request fits its room whenever the room holds the instruction; it then keeps the
/// instruction and the newest text of the older turns; a request that fits is the whole one.
#[test]
fn p_compact_10_summary_request_fits() {
    let turn = ("[a-z가-힣 .\n]{0,400}", any::<bool>()).prop_map(|(t, u)| Turn::text(if u { "user" } else { "assistant" }, &t));
    let strategy = (prop::collection::vec(turn, 1..20), prop_oneof![0usize..120, 120usize..4000, Just(usize::MAX)]);
    let trimmed = std::cell::Cell::new(0);
    runner("P-COMPACT-10")
        .run(&strategy, |(older, limit)| {
            let full = compact::summary_request(&older);
            let got = compact::summary_request_within(&older, limit);
            let est = |s: &str| s.chars().count().div_ceil(4);
            if est(&full) <= limit {
                prop_assert_eq!(&got, &full);
                return Ok(());
            }
            trimmed.set(trimmed.get() + 1);
            let head = format!("{}\n\nThe conversation so far:\n\n[…]", compact::SUMMARY_PROMPT);
            prop_assert!(got.starts_with(&head), "the instruction is kept");
            if head.chars().count() <= limit.saturating_mul(4) {
                prop_assert!(est(&got) <= limit, "{} > {}", est(&got), limit);
            }
            // what is kept of the older turns is their newest text
            let body: String = full.chars().skip(format!("{}\n\nThe conversation so far:\n\n", compact::SUMMARY_PROMPT).chars().count()).collect();
            let kept: String = got.chars().skip(head.chars().count()).collect();
            prop_assert!(body.ends_with(&kept));
            Ok(())
        })
        .unwrap();
    let trimmed = trimmed.get();
    eprintln!("[P-COMPACT-10] trimmed {trimmed}");
    assert!(trimmed >= 50, "requests over their room must be generated");
    const { assert!(compact::SUMMARY_MAX_TOKENS > 2000, "room for the 2,000 tokens the prompt asks for") };
}

/// P-COMPACT-10: the summary's reply takes 3,072 tokens, or half a smaller window; the request has the rest.
#[test]
fn p_compact_10_reply_and_room() {
    let window = prop_oneof![0usize..10_000, Just(1024), Just(6143), Just(6144), Just(6145), Just(16384), Just(usize::MAX)];
    runner("P-COMPACT-10 reply").run(&window, |w| {
        let reply = compact::summary_reply_tokens(w);
        prop_assert!(reply <= w / 2);
        prop_assert_eq!(reply + compact::summary_room(w), w);
        prop_assert_eq!(reply == 3072, w >= 6144);
        Ok(())
    }).unwrap();
}
