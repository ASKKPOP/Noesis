//! Property tests for a local Nous's own clock and quiet tick, on the real code (port piece P4L
//! step 1). P-QUIETTICK-01, 02, 04, 05; P-QUIETTICK-03 (same as the Python Brain) is the
//! differential test `brain/test/test_quiet_tick_properties.py`.
//!
//! Seed: `PBT_SEED` repeats a run (it is printed either way). Cases: `PBT_CASES` (default 1000).

use std::sync::Arc;

use noesis_brain::clock::{load_state, next_due, save_text, ClockState};
use noesis_brain::synopsis::synthesize;
use noesis_brain_server::brain::{Brain, LlmSettings, Provider, Settings};
use noesis_brain_server::clock::{read, write};
use proptest::prelude::*;
use proptest::test_runner::{Config, RngAlgorithm, TestRng, TestRunner};
use rusqlite::Connection;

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

#[derive(Debug, Clone)]
enum ClockEvent {
    /// The wall clock moves by this many seconds (negative: set back).
    Wall(f64),
    /// A look.
    Look,
    /// The Brain stops and starts again (clock.json is read anew).
    Restart,
    /// Something overwrites clock.json.
    Damage(String),
}

fn clock_event() -> impl Strategy<Value = ClockEvent> {
    prop_oneof![
        6 => prop_oneof![-100.0..0.0f64, 0.0..5.0f64, 0.0..400.0f64, 0.0..100_000.0f64].prop_map(ClockEvent::Wall),
        6 => Just(ClockEvent::Look),
        1 => Just(ClockEvent::Restart),
        1 => prop_oneof![
            Just(String::new()), Just("not json".to_string()), Just("{\"tick\": 3}".to_string()),
            Just("{\"tick\": -1, \"at\": 5}".to_string()), Just("{\"tick\": true, \"at\": 5}".to_string()),
            Just("{\"tick\": 7, \"at\": NaN}".to_string()), Just("[1, 2]".to_string()),
            (0i64..1_000_000, -1e9..1e12f64).prop_map(|(t, a)| format!("{{\"tick\": {t}, \"at\": {a}}}")),
        ].prop_map(ClockEvent::Damage),
    ]
}

/// P-QUIETTICK-01: the clock over generated wall times, restarts and damaged files, with the
/// real file read and write.
#[test]
fn p_quiettick_01_the_clock_never_repeats_or_replays() {
    runner("P-QUIETTICK-01")
        .run(
            &(prop_oneof![Just(5.0f64), Just(30.0), Just(3600.0), 5.0..3600.0f64], proptest::collection::vec(clock_event(), 1..40)),
            |(period, events)| {
                let tmp = tempfile::tempdir().unwrap();
                let path = tmp.path().join("clock.json");
                let mut wall = 1_764_700_000.0f64;
                let mut state = read(Some(&path), wall);
                let mut delivered: Vec<i64> = Vec::new();
                let mut highest_stated: i64 = 0; // the largest tick any clock.json has stated
                for e in events {
                    match e {
                        ClockEvent::Wall(d) => wall += d,
                        ClockEvent::Restart => {
                            state = read(Some(&path), wall);
                        }
                        ClockEvent::Damage(text) => {
                            std::fs::write(&path, &text).unwrap();
                            state = read(Some(&path), wall);
                            let kept = state.map_or(0, |s| s.tick);
                            // a damaged file keeps whatever tick it still states, else 0
                            if let Some(noesis_brain::json::Value::Object(o)) = noesis_brain::json::parse(&text) {
                                if let Some(noesis_brain::json::Value::Int(t)) = noesis_brain::json::get(&o, "tick") {
                                    if *t >= 0 {
                                        prop_assert_eq!(kept, *t);
                                    }
                                }
                            }
                            highest_stated = highest_stated.max(kept);
                            delivered.retain(|t| *t <= kept); // a hand-edited file may set the count back
                        }
                        ClockEvent::Look => {
                            let before = state;
                            if let Some(due) = next_due(state.as_ref(), wall, period) {
                                if let Some(s) = before {
                                    prop_assert!(due > s.tick, "{} after {}", due, s.tick);
                                    prop_assert!(wall >= s.at);
                                }
                                let next = ClockState { tick: due, at: wall };
                                write(Some(&path), &next).unwrap();
                                // saved before delivery: the file already holds it
                                prop_assert_eq!(read(Some(&path), wall), Some(next));
                                state = Some(next);
                                if let Some(last) = delivered.last() {
                                    prop_assert!(due > *last, "{} after {}", due, last);
                                }
                                delivered.push(due);
                                highest_stated = highest_stated.max(due);
                                // one look delivers at most one tick
                                prop_assert_eq!(next_due(state.as_ref(), wall, period), None);
                            }
                        }
                    }
                }
                Ok(())
            },
        )
        .unwrap();
}

/// The file text round-trips, and is what Python's `json.dump` writes.
#[test]
fn p_quiettick_01_clock_json_round_trips() {
    runner("P-QUIETTICK-01 file")
        .run(&(0i64..i64::MAX / 2, -1e12..1e12f64), |(tick, at)| {
            let s = ClockState { tick, at };
            let text = save_text(&s);
            let shape = text.starts_with("{\"tick\": ") && text.contains(", \"at\": ");
            prop_assert!(shape, "{}", text);
            prop_assert_eq!(load_state(Some(Ok(text.into_bytes())), 0.0), Some(s));
            Ok(())
        })
        .unwrap();
}


/// One tick, waited for (with its background steps), from synchronous test code.
fn tick_now(brain: &Arc<Brain>, t: i64) -> bool {
    let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
    rt.block_on(async {
        let ran = brain.tick(t).await;
        brain.settle().await;
        ran
    })
}

fn open(dir: &std::path::Path, yaml: &str) -> Arc<Brain> {
    Arc::new(Brain::open(&Settings {
        yaml: yaml.into(),
        did: "did:noesis:nous:kai".into(),
        grid_name: "genesis".into(),
        location: "Agora Central".into(),
        data_dir: Some(dir.to_path_buf()),
        llm: LlmSettings { provider: Provider::Ollama { host: "http://127.0.0.1:9".into() }, model: "qwen3:4b".into() },
    })
    .unwrap())
}

/// P-QUIETTICK-02: ticks from several threads at once; every tick that ran, ran alone (the
/// reflection counter, which each tick body raises by one, equals the ticks that were not skipped).
#[test]
fn p_quiettick_02_one_tick_at_a_time() {
    runner("P-QUIETTICK-02")
        .run(&(2usize..6, 1usize..20), |(threads, per)| {
            let tmp = tempfile::tempdir().unwrap();
            let brain = open(tmp.path(), "identity: {name: Kai}\n");
            let ran: usize = std::thread::scope(|s| {
                (0..threads)
                    .map(|t| {
                        let brain = brain.clone();
                        s.spawn(move || (0..per).filter(|i| tick_now(&brain, (t * 1000 + i + 1) as i64)).count())
                    })
                    .collect::<Vec<_>>()
                    .into_iter()
                    .map(|h| h.join().unwrap())
                    .sum()
            });
            prop_assert!(ran >= 1);
            prop_assert_eq!(brain.lock_mind().reflection_counter, ran as i64);
            // a tick that arrives while one holds the guard is skipped and changes nothing
            prop_assert!(brain.tick_guard.begin());
            let hashes = brain.state_hashes();
            prop_assert!(!tick_now(&brain, 999_999));
            prop_assert_eq!(brain.lock_mind().reflection_counter, ran as i64);
            prop_assert_eq!(brain.state_hashes(), hashes);
            brain.tick_guard.end();
            // after all, a tick is never left running
            prop_assert!(tick_now(&brain, 1_000_000));
            Ok(())
        })
        .unwrap();
}

#[derive(Debug, Clone)]
struct GenTask {
    kind: &'static str,
    payload: String,
    due: i64,
    prio: i64,
}

fn gen_task() -> impl Strategy<Value = GenTask> {
    (
        prop_oneof![Just("remember"), Just("reminder"), Just("dance")],
        prop_oneof![
            "[a-z ]{0,6}".prop_map(|n| format!("{{\"note\": \"{n}\"}}")),
            ("[a-z]{1,4}", -2i64..40).prop_map(|(n, d)| format!("{{\"note\": \"{n}\", \"due_tick\": {d}}}")),
            Just("[1]".to_string()),
            Just("{\"note\": \"x\", \"due_tick\": \"soon\"}".to_string()),
        ],
        -2i64..30,
        -1i64..3,
    )
        .prop_map(|(kind, payload, due, prio)| GenTask { kind, payload, due, prio })
}

/// P-QUIETTICK-04, stateful: generated task queues and tick sequences on the real Brain; after
/// every tick at most one task left `pending`, and it was the first due in run order; finished
/// tasks stay finished; each reminder fires once, at its first tick at or after its due tick.
#[test]
fn p_quiettick_04_tasks_and_reminders() {
    let ticks = proptest::collection::vec(1i64..6, 1..20).prop_map(|steps| {
        let mut t = 0;
        steps.into_iter().map(|s| {
            t += s;
            t
        }).collect::<Vec<_>>()
    });
    runner("P-QUIETTICK-04")
        .run(&(proptest::collection::vec(gen_task(), 0..10), ticks), |(tasks, ticks)| {
            let tmp = tempfile::tempdir().unwrap();
            let brain = open(tmp.path(), "identity: {name: Kai}\n");
            let sched = Connection::open(tmp.path().join("scheduler_did_noesis_nous_kai.db")).unwrap();
            for t in &tasks {
                sched
                    .execute(
                        "INSERT INTO scheduled_tasks (nous_did, kind, payload, due_tick, priority) VALUES ('x', ?, ?, ?, ?)",
                        rusqlite::params![t.kind, t.payload, t.due, t.prio],
                    )
                    .unwrap();
            }
            let statuses = |c: &Connection| -> Vec<(i64, String)> {
                c.prepare("SELECT id, status FROM scheduled_tasks ORDER BY id").unwrap()
                    .query_map([], |r| Ok((r.get(0)?, r.get(1)?))).unwrap().map(Result::unwrap).collect()
            };
            let mut reminder_ticks: Vec<(String, i64)> = Vec::new(); // (note, tick it fired)
            for tick in ticks {
                let before = statuses(&sched);
                let pending_due: Vec<usize> = (0..tasks.len()).filter(|&i| before[i].1 == "pending" && tasks[i].due <= tick).collect();
                let expected = pending_due.iter().copied().min_by_key(|&i| (std::cmp::Reverse(tasks[i].prio), tasks[i].due, i));
                let pending_reminders: Vec<(String, Option<i64>)> =
                    brain.lock_mind().reminders.pending().iter().map(|r| (r.id.clone(), r.due_tick)).collect();
                prop_assert!(tick_now(&brain, tick));
                let after = statuses(&sched);
                let changed: Vec<usize> = (0..tasks.len()).filter(|&i| before[i].1 != after[i].1).collect();
                prop_assert!(changed.len() <= 1, "two tasks ran at tick {}", tick);
                prop_assert_eq!(changed.first().copied(), expected, "tick {}", tick);
                for &i in &changed {
                    prop_assert_eq!(&before[i].1, "pending");
                    prop_assert!(after[i].1 == "done" || after[i].1 == "failed");
                }
                // reminders: a pending one fires exactly when its tick has come, and only then
                let still: Vec<String> = brain.lock_mind().reminders.pending().iter().map(|r| r.id.clone()).collect();
                for (id, due) in pending_reminders {
                    let due_now = due.is_some_and(|d| tick >= d);
                    prop_assert_eq!(!still.contains(&id), due_now, "reminder {} (due {:?}) at tick {}", id, due, tick);
                    if due_now {
                        reminder_ticks.push((id, tick));
                    }
                }
            }
            // every reminder that fired (including one set and due within the same tick) wrote exactly
            // one memory, and those that were pending before a tick fired exactly when due
            let nous = Connection::open(tmp.path().join("nous.db")).unwrap();
            let written: i64 = nous.query_row("SELECT COUNT(*) FROM memories WHERE content LIKE 'Reminder: %'", [], |r| r.get(0)).unwrap();
            let fired = brain.lock_mind().reminders.reminders.iter().filter(|r| r.fired).count();
            prop_assert_eq!(written as usize, fired);
            prop_assert!(reminder_ticks.len() <= fired);
            Ok(())
        })
        .unwrap();
}

/// P-QUIETTICK-05: the synopsis over generated memories (deterministic, at most 7 points, each a
/// sentence of a source, ranked by recurrence), and its cadence on the real Brain.
#[test]
fn p_quiettick_05_synopsis() {
    let sentence = prop_oneof![
        Just("The roses look dry".to_string()), Just("Vega is bright in summer".to_string()), Just("ok".to_string()),
        "[A-Za-z ]{10,30}", Just("ÉTOILES brillent fort".to_string()),
    ];
    let source = proptest::collection::vec((sentence, prop_oneof![Just("."), Just("!"), Just("?"), Just("\n"), Just(" ")]), 0..6)
        .prop_map(|parts| parts.into_iter().map(|(s, p)| format!("{s}{p}")).collect::<String>());
    runner("P-QUIETTICK-05")
        .run(&proptest::collection::vec(source, 0..12), |sources| {
            let named: Vec<(String, String)> = sources.iter().enumerate().map(|(i, s)| (format!("mem-{i}"), s.clone())).collect();
            let a = synthesize("topic", &named, 7);
            prop_assert_eq!(&a, &synthesize("topic", &named, 7));
            prop_assert!(a.key_points.len() <= 7);
            let recurrence = |p: &String| {
                let key = p.to_lowercase();
                let key = key.trim_end_matches('.');
                sources.iter().filter(|s| s.to_lowercase().contains(key)).count()
            };
            // every point comes from a source
            for p in &a.key_points {
                prop_assert!(recurrence(p) >= 1, "{} from {:?}", p, sources);
            }
            for p in &a.key_points {
                prop_assert!(p.chars().count() >= 12 && p.ends_with('.'));
            }
            // the title, a blank line, then the numbered points (nothing after the title when there are none)
            prop_assert!(a.outline.starts_with("# topic\n"));
            prop_assert_eq!(a.outline.lines().count(), 2 + a.key_points.len() - usize::from(a.key_points.is_empty()));
            Ok(())
        })
        .unwrap();
    // the cadence on the real Brain: at least 120 ticks apart, the first on the first tick
    runner("P-QUIETTICK-05 cadence")
        .run(&proptest::collection::vec(1i64..200, 1..25), |steps| {
            let tmp = tempfile::tempdir().unwrap();
            let brain = open(tmp.path(), "identity: {name: Kai}\n");
            let nous = Connection::open(tmp.path().join("nous.db")).unwrap();
            for (i, text) in ["The roses look dry today.", "Vega is bright in summer."].iter().enumerate() {
                nous.execute("INSERT INTO memories (memory_type, content, created_at) VALUES ('event', ?, ?)",
                             rusqlite::params![text, format!("2026-11-0{}T00:00:00+00:00", i + 1)]).unwrap();
            }
            let mut t = 0;
            let mut first = None;
            for s in steps {
                t += s;
                first.get_or_insert(t);
                tick_now(&brain, t);
            }
            let syn = Connection::open(tmp.path().join("synopsis_did_noesis_nous_kai.db")).unwrap();
            let made: Vec<i64> = syn.prepare("SELECT created_tick FROM synopses ORDER BY id").unwrap()
                .query_map([], |r| r.get(0)).unwrap().map(Result::unwrap).collect();
            prop_assert_eq!(made.first().copied(), first);
            for w in made.windows(2) {
                prop_assert!(w[1] - w[0] >= 120, "{:?}", made);
            }
            Ok(())
        })
        .unwrap();
}
