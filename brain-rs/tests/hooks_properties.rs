//! Property tests for `noesis_brain::hooks` (P-HOOKS-01, -02, -03, -04, -05, -06), generated inputs only.
//! The same IDs mark verification/tla/HookSchedule.tla and verification/lean/Verification/Hooks.lean; the
//! Python half is brain/test/test_hooks_properties.py, and hooks_parity.rs pins Rust to Python.
//!
//! Seed: `PBT_SEED` repeats a run (it is printed either way). Cases: `PBT_CASES` (default 1000).

use noesis_brain::hooks::{self, Schedule};
use noesis_brain::json::{self, Value};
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

fn hook_value() -> impl Strategy<Value = String> {
    (
        prop::sample::select(vec!["\"command\"", "\"prompt\"", "\"shell\"", "3", "null"]),
        prop::sample::select(vec!["\"echo hi\"", "\"\"", "\"  \"", "5", "null"]),
        prop::option::of(prop::sample::select(vec!["1", "30", "0", "-1", "300", "300.5", "true", "\"30\"", "1e40", "NaN"])),
    )
        .prop_map(|(t, text, timeout)| {
            let mut s = format!("{{\"type\": {t}, \"command\": {text}, \"prompt\": {text}");
            if let Some(to) = timeout {
                s += &format!(", \"timeout\": {to}");
            }
            s + "}"
        })
}

fn doc() -> impl Strategy<Value = String> {
    let group = (
        prop::collection::vec(hook_value(), 0..3),
        prop::option::of(prop::sample::select(vec!["\"*\"", "\"\"", "\"web_.*\"", "\"(\"", "7", "null"])),
        prop::option::of(prop::sample::select(vec!["1", "20", "0", "-3", "true", "\"5\"", "100000000000000000000000"])),
    )
        .prop_map(|(hs, m, e)| {
            let mut s = format!("{{\"hooks\": [{}]", hs.join(", "));
            if let Some(m) = m {
                s += &format!(", \"matcher\": {m}");
            }
            if let Some(e) = e {
                s += &format!(", \"every\": {e}");
            }
            s + "}"
        });
    let event = prop::sample::select(vec!["BrainStart", "Tick", "ChatReceived", "PreToolUse", "PostToolUse",
                                          "ReminderFired", "TaskCompleted", "Nope"]);
    (prop::collection::vec((event, prop::collection::vec(group, 0..3)), 0..4), any::<u8>()).prop_map(|(events, cut)| {
        let body = events.iter().map(|(e, gs)| format!("\"{e}\": [{}]", gs.join(", "))).collect::<Vec<_>>().join(", ");
        let text = format!("{{\"hooks\": {{{body}}}}}");
        if cut < 10 { text[..text.len() / 2].to_string() } else { text }
    })
}

#[test]
fn p_hooks_01_valid_whole_or_nothing() {
    runner("p_hooks_01").run(&doc(), |text| {
        let cfg = hooks::load(&text);
        match json::parse(&text).map(|d| hooks::parse(&d)) {
            Some(Ok(parsed)) => prop_assert_eq!(&cfg, &parsed),
            _ => prop_assert!(cfg.is_empty()),
        }
        for (event, groups) in &cfg.groups {
            prop_assert!(hooks::EVENTS.contains(&event.as_str()));
            for g in groups {
                prop_assert!(g.every >= 1 && !g.hooks.is_empty());
                prop_assert!(event == "Tick" || g.every == 1);
                for h in &g.hooks {
                    prop_assert!(h.timeout > 0.0 && h.timeout <= hooks::MAX_TIMEOUT);
                    prop_assert!(!noesis_brain::pytext::strip(&h.text).is_empty());
                }
            }
        }
        Ok(())
    }).unwrap();
}

#[test]
fn p_hooks_02_03_schedule() {
    let steps = prop::collection::vec((1i64..9, prop::collection::vec(any::<bool>(), 3)), 1..40);
    runner("p_hooks_02_03").run(&(prop::collection::vec(1i64..15, 1..4), steps), |(everies, steps)| {
        let text = format!("{{\"hooks\": {{\"Tick\": [{}]}}}}", everies.iter().enumerate()
            .map(|(i, e)| format!("{{\"every\": {e}, \"hooks\": [{{\"type\": \"command\", \"command\": \"h{i}\"}}]}}"))
            .collect::<Vec<_>>().join(", "));
        let cfg = hooks::load(&text);
        let mut sched = Schedule::default();
        let mut runs: Vec<Vec<i64>> = vec![vec![]; everies.len()];
        let mut tick = 0;
        for (gap, busy) in steps {
            tick += gap;
            let before: Vec<Option<i64>> = (0..everies.len()).map(|g| sched.last((g, 0))).collect();
            let starts = sched.on_tick(&cfg, tick, |(g, _)| busy[g]);
            for g in 0..everies.len() {
                let due = before[g].map_or(true, |l| tick - l >= everies[g]);
                let started = starts.contains(&(g, 0));
                // P-HOOKS-02: runs exactly when due and free; P-HOOKS-03: never while busy
                prop_assert_eq!(started, due && !busy[g]);
                if started {
                    runs[g].push(tick);
                } else {
                    prop_assert_eq!(sched.last((g, 0)), before[g]);
                }
            }
        }
        for (g, r) in runs.iter().enumerate() {
            for w in r.windows(2) {
                prop_assert!(w[1] - w[0] >= everies[g]);
            }
        }
        Ok(())
    }).unwrap();
}

#[test]
fn p_hooks_04_decisions() {
    runner("p_hooks_04_command").run(&(prop::option::of(-300i32..300), "[ a-z\u{3000}]{0,8}"), |(code, err)| {
        let got = hooks::decide_command(code, &err);
        prop_assert_eq!(got.is_some(), code == Some(2));
        if let Some(r) = got {
            let s = noesis_brain::pytext::strip(&err);
            prop_assert_eq!(r, if s.is_empty() { hooks::BLOCKED.to_string() } else { s.to_string() });
        }
        Ok(())
    }).unwrap();
    let ok = prop::sample::select(vec!["false", "true", "0", "null", "\"false\"", "[]"]);
    let reason = prop::option::of(prop::sample::select(vec!["\"x\"", "\"\"", "5", "null", "[\"a\"]"]));
    runner("p_hooks_04_prompt").run(&(ok, reason, "[a-z {}]{0,6}", "[a-z {}]{0,6}"), |(ok, reason, pre, post)| {
        let body = match reason { Some(r) => format!("{{\"ok\": {ok}, \"reason\": {r}}}"), None => format!("{{\"ok\": {ok}}}") };
        let reply = format!("{pre}{body}{post}");
        let got = hooks::decide_prompt(&reply);
        // whatever the surrounding text does to the slice, a block needs a parsed object with ok == false
        if got.is_some() {
            let (s, e) = (reply.find('{').unwrap(), reply.rfind('}').unwrap());
            let Some(Value::Object(o)) = json::parse(&reply[s..=e]) else { return Err(TestCaseError::fail("no object")) };
            prop_assert_eq!(json::get(&o, "ok"), Some(&Value::Bool(false)));
        }
        if pre.chars().all(|c| c != '{' && c != '}') && post.chars().all(|c| c != '{' && c != '}') {
            prop_assert_eq!(got.is_some(), ok == "false");
        }
        Ok(())
    }).unwrap();
}

#[test]
fn p_hooks_05_kept() {
    runner("p_hooks_05").run(&(prop::option::of(-3i32..4), ".{0,4100}", "[A-Za-z]{1,12}"), |(code, out, event)| {
        let got = hooks::command_text(code, &out);
        if code != Some(0) {
            prop_assert!(got.is_none());
        }
        if let Some(t) = &got {
            prop_assert!(t.chars().count() <= hooks::OUTPUT_MAX);
            prop_assert!(hooks::memory(&event, t).chars().count() <= hooks::OUTPUT_MAX + 64);
        }
        Ok(())
    }).unwrap();
}

#[test]
fn p_hooks_06_matching() {
    runner("p_hooks_06").run(&(prop::option::of("[a-c_.*]{0,4}"), "[abc_]{0,8}"), |(m, subject)| {
        let mut group = String::from("{\"hooks\": [{\"type\": \"command\", \"command\": \"x\"}]");
        if let Some(m) = &m {
            group += &format!(", \"matcher\": \"{m}\"");
        }
        let text = format!("{{\"hooks\": {{\"ChatReceived\": [{group}}}]}}}}");
        let cfg = hooks::load(&text);
        let Some(g) = cfg.for_event("ChatReceived").first() else {
            prop_assert!(regex::Regex::new(m.as_deref().unwrap_or("")).is_err());
            return Ok(());
        };
        let all = matches!(m.as_deref(), None | Some("") | Some("*"));
        let want = all || regex::Regex::new(m.as_deref().unwrap()).unwrap().is_match(&subject);
        prop_assert_eq!(g.matches(&subject), want);
        Ok(())
    }).unwrap();
}
