//! Property tests for a Nous's hooks wired into the Rust Brain (P-HOOKWIRE-01 … 04): generated hook
//! configurations, reminders and tick runs on the real Brain, with a stand-in command runner that
//! records every launch (the event JSON it was given, and what the Brain held at that moment).
//! Seed `PBT_SEED` (printed), cases `PBT_CASES` (default 1000).

use std::path::Path;
use std::sync::{Arc, Mutex, Weak};

use noesis_brain::hooks::load;
use noesis_brain_server::brain::{Brain, LlmSettings, Provider, Settings};
use noesis_brain_server::hooks::{BoxFuture, CommandResult, HookEngine, Remember, Runner};
use noesis_brain_server::store;
use proptest::prelude::*;
use proptest::test_runner::{Config, RngAlgorithm, TestRng, TestRunner};
use rusqlite::Connection;
use serde_json::{json, Value as J};

fn runner(name: &str) -> TestRunner {
    let seed: u64 = std::env::var("PBT_SEED").ok().and_then(|s| s.parse().ok()).unwrap_or_else(rand_seed);
    let cases: u32 = std::env::var("PBT_CASES").ok().and_then(|s| s.parse().ok()).unwrap_or(1000);
    eprintln!("[{name}] PBT_SEED={seed} PBT_CASES={cases}");
    let mut bytes = [0u8; 32];
    bytes[..8].copy_from_slice(&seed.to_le_bytes());
    let config = Config { cases, failure_persistence: None, max_shrink_iters: 500, ..Config::default() };
    TestRunner::new_with_rng(config, TestRng::from_seed(RngAlgorithm::ChaCha, &bytes))
}

fn rand_seed() -> u64 {
    use std::hash::{BuildHasher, Hasher};
    let mut h = std::collections::hash_map::RandomState::new().build_hasher();
    h.write_u64(std::process::id() as u64);
    h.finish()
}

const NOUS: &str = "identity: {name: Kai}\ntelos:\n  earn_money: false\n";
const DID: &str = "did:noesis:nous:kai";

fn open(dir: &Path) -> Arc<Brain> {
    let brain = Brain::open(&Settings {
        yaml: NOUS.into(),
        did: DID.into(),
        grid_name: "genesis".into(),
        location: "Agora Central".into(),
        data_dir: Some(dir.to_path_buf()),
        llm: LlmSettings { provider: Provider::Ollama { host: "http://127.0.0.1:9".into() }, model: "qwen3:4b".into() },
    })
    .unwrap();
    let nous = Connection::open(dir.join("nous.db")).unwrap();
    for (i, text) in ["The roses look dry.", "Vega is bright."].iter().enumerate() {
        nous.execute("INSERT INTO memories (memory_type, content, created_at) VALUES ('event', ?, ?)",
                     rusqlite::params![text, format!("2026-11-0{}T00:00:00+00:00", i + 1)]).unwrap();
    }
    Arc::new(brain)
}

/// One launch of a command hook, as the stand-in runner saw it.
#[derive(Debug, Clone)]
struct Launch {
    payload: J,
    /// The memories' contents when the hook ran.
    memories: Vec<String>,
    /// The ticks a synopsis was written at, when the hook ran.
    synopses: Vec<i64>,
}

fn memories(dir: &Path) -> Vec<String> {
    Connection::open(dir.join("nous.db")).unwrap()
        .prepare("SELECT content FROM memories ORDER BY id").unwrap()
        .query_map([], |r| r.get(0)).unwrap().map(Result::unwrap).collect()
}

fn synopses(dir: &Path) -> Vec<i64> {
    let path = dir.join("synopsis_did_noesis_nous_kai.db");
    let conn = Connection::open(path).unwrap();
    conn.prepare("SELECT created_tick FROM synopses ORDER BY id")
        .and_then(|mut s| s.query_map([], |r| r.get(0)).map(|rows| rows.map(Result::unwrap).collect()))
        .unwrap_or_default()
}

/// Give `brain` the hooks in `doc`, run by a stand-in that records each launch and answers at once
/// with the event JSON (so a hook's memory is `Hook <event>: <json>`).
fn install(brain: &Arc<Brain>, dir: &Path, doc: &J) -> Arc<Mutex<Vec<Launch>>> {
    let launches: Arc<Mutex<Vec<Launch>>> = Arc::default();
    let (seen, d) = (launches.clone(), dir.to_path_buf());
    let run: Runner = Arc::new(move |_cmd: String, _cwd, stdin: String, _t| {
        let (seen, d) = (seen.clone(), d.clone());
        Box::pin(async move {
            seen.lock().unwrap().push(Launch {
                payload: serde_json::from_str(&stdin).unwrap(),
                memories: memories(&d),
                synopses: synopses(&d),
            });
            CommandResult { code: Some(0), stdout: stdin, stderr: String::new(), timed_out: false }
        }) as BoxFuture<CommandResult>
    });
    let weak: Weak<Brain> = Arc::downgrade(brain);
    let remember: Remember = Arc::new(move |text: String, tick: i64| {
        if let Some(b) = weak.upgrade() {
            let _ = b.with_memory(|c| store::record_event(c, &text, DID, tick, "2026-12-02T00:00:00+00:00"));
        }
    });
    let config = load(&doc.to_string());
    assert!(!config.is_empty(), "{doc}");
    let engine = HookEngine::new(config, dir.to_path_buf(), DID.into(), None, remember, Some(run));
    assert!(brain.hooks.set(engine).is_ok());
    launches
}

fn rt() -> tokio::runtime::Runtime {
    tokio::runtime::Builder::new_multi_thread().worker_threads(2).enable_all().build().unwrap()
}

fn matches(matcher: &str, subject: &str) -> bool {
    match matcher {
        "" => true,
        "water" => subject.contains("water"),
        "^look" => subject.starts_with("look"),
        other => panic!("no reference for {other}"),
    }
}

/// P-HOOKWIRE-01, P-HOOKWIRE-02 and P-HOOKWIRE-03 on generated hooks, reminders and tick runs: every Tick hook starts on its
/// first tick and then once `every` ticks have passed, never twice in a tick; a ReminderFired hook
/// starts for the first reminder of a tick that its matcher takes (one run at a time), after that reminder's memory; and
/// every hook a tick fires starts after the tick body, its synopsis
/// included, is done.
#[test]
fn p_hookwire_01_03_where_and_when_hooks_fire() {
    let rt = rt();
    let notes = ["water the roses", "look at the sky", "call June"];
    let reminder = (0usize..3, 1i64..30);
    let strategy = (
        prop::collection::vec(1i64..7, 1..3),                 // Tick groups' `every`
        prop::sample::select(vec!["", "water", "^look"]),      // the ReminderFired matcher
        prop::collection::vec(reminder, 0..5),                // (note, due tick)
        prop::collection::vec(1i64..4, 3..25),                // tick gaps
    );
    runner("P-HOOKWIRE-01..03")
        .run(&strategy, |(everies, matcher, reminders, gaps)| {
            rt.block_on(async {
                let tmp = tempfile::tempdir().unwrap();
                let dir = tmp.path().to_path_buf();
                let brain = open(&dir);
                let ticks_groups: Vec<J> = everies.iter().map(|e| json!({"every": e, "hooks": [{"type": "command", "command": "x"}]})).collect();
                let mut events = json!({"Tick": ticks_groups});
                events["ReminderFired"] = json!([{"matcher": matcher, "hooks": [{"type": "command", "command": "x"}]}]);
                let launches = install(&brain, &dir, &json!({"hooks": events}));
                for (i, due) in &reminders {
                    brain.lock_mind().reminders.schedule(notes[*i], Some(*due));
                }
                let mut last: Vec<Option<i64>> = vec![None; everies.len()];
                let mut t = 0;
                for gap in gaps {
                    t += gap;
                    let before = memories(&dir).len();
                    prop_assert!(brain.tick(t).await);
                    brain.settle().await;
                    brain.drain_hooks().await;
                    let all = std::mem::take(&mut *launches.lock().unwrap());
                    // what the tick body wrote, from the memories, not from the hook code
                    let after = memories(&dir);
                    let fired: Vec<&str> = after[before..].iter().filter_map(|m| m.strip_prefix("Reminder: ")).collect();
                    let synopsis_now = synopses(&dir).contains(&t);
                    // Tick: the groups that are due, in order
                    let tick_launches: Vec<&Launch> = all.iter().filter(|l| l.payload["event"] == "Tick").collect();
                    let mut want_tick = 0;
                    for (g, every) in everies.iter().enumerate() {
                        if last[g].is_none_or(|l| t - l >= *every) {
                            last[g] = Some(t);
                            want_tick += 1;
                        }
                    }
                    prop_assert_eq!(tick_launches.len(), want_tick, "tick {}", t);
                    // ReminderFired: one per fired reminder the matcher takes, in order, after its memory
                    let rem: Vec<&Launch> = all.iter().filter(|l| l.payload["event"] == "ReminderFired").collect();
                    // a hook runs once at a time (P-HOOKS-03): when several reminders fire in one tick,
                    // the first one the matcher takes starts it and the rest find it running
                    let want: Vec<&str> = fired.iter().copied().filter(|n| matches(matcher, n)).take(1).collect();
                    let got: Vec<&str> = rem.iter().map(|l| l.payload["note"].as_str().unwrap()).collect();
                    prop_assert_eq!(got, want, "tick {}", t);
                    for l in &rem {
                        let note = l.payload["note"].as_str().unwrap();
                        prop_assert!(l.memories.iter().any(|m| m == &format!("Reminder: {note}")), "hook before its memory");
                    }
                    // every launch: the payload names this Nous and this tick, and the body was done
                    for l in &all {
                        prop_assert_eq!(&l.payload["nous"], DID);
                        prop_assert_eq!(&l.payload["tick"], &json!(t));
                        prop_assert!(!synopsis_now || l.synopses.contains(&t), "a hook ran before tick {}'s synopsis", t);
                        prop_assert!(l.memories.len() >= after.len() - all.len(), "a hook ran before the body's memories");
                    }
                    prop_assert!(brain.lock_mind().hook_calls.is_empty());
                }
                Ok(())
            })
        })
        .unwrap();
}

/// P-HOOKWIRE-04: without a valid hooks.json (no home, no file, an invalid file) nothing fires and
/// the Brain leaves exactly what a Brain with no hooks leaves.
#[test]
fn p_hookwire_04_no_valid_file_no_hooks() {
    let rt = rt();
    let files = prop::sample::select(vec![
        None,
        Some("not json"),
        Some(r#"{"hooks": {"Tick": [{"every": 0, "hooks": [{"type": "command", "command": "x"}]}]}}"#),
        Some(r#"{"hooks": {"Nope": []}}"#),
        Some(r#"{"hooks": {}}"#),
    ]);
    runner("P-HOOKWIRE-04")
        .run(&(files, prop::collection::vec(1i64..4, 1..12)), |(file, gaps)| {
            rt.block_on(async {
                let (a, b) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
                let home = a.path().join("home");
                std::fs::create_dir_all(&home).unwrap();
                if let Some(text) = file {
                    std::fs::write(home.join("hooks.json"), text).unwrap();
                }
                let (with, without) = (open(&a.path().join("d")), open(&b.path().join("d")));
                prop_assert!(!with.start_hooks(&home));
                prop_assert!(with.hooks.get().is_none());
                let mut t = 0;
                for gap in gaps {
                    t += gap;
                    with.tick(t).await;
                    without.tick(t).await;
                    with.settle().await;
                    without.settle().await;
                    prop_assert_eq!(with.state_hashes(), without.state_hashes());
                    prop_assert!(with.lock_mind().hook_calls.is_empty());
                }
                Ok(())
            })
        })
        .unwrap();
}
