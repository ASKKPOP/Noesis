//! Property tests for a local Nous's mind on its own clock (P-LOCALMIND-01 … 04, 06, 07), on the real
//! Brain with a scripted model server. Generated inputs; seed `PBT_SEED` (printed), cases
//! `PBT_CASES` (default 1000).

mod stub;

use std::collections::BTreeSet;
use std::path::Path;
use std::sync::Arc;

use noesis_brain_server::brain::{Brain, LlmSettings, Provider, Settings};
use noesis_brain_server::{mind, store};
use proptest::prelude::*;
use proptest::test_runner::{Config, RngAlgorithm, TestRng, TestRunner};
use rusqlite::Connection;
use serde_json::{json, Value as J};
use stub::Stub;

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

const KAI: &str = "identity: {name: Kai}\ntelos:\n  short_term: [\"learn the names of the stars\"]\n  long_term: [\"understand the night sky\"]\n";
const NO_GOALS: &str = "identity: {name: Mo}\ntelos:\n  earn_money: false\n";
const TASKS: &str = r#"{"tasks": ["find Vega", "find Deneb", "draw the triangle"]}"#;

fn ok(body: String) -> J {
    json!({"status": 200, "headers": {"Content-Type": "application/json"}, "body": body})
}

fn chat_reply(content: &str) -> J {
    ok(json!({"message": {"role": "assistant", "content": content}, "done": true}).to_string())
}

fn script(up: bool, content: &str) -> J {
    let tags = if up { ok(r#"{"models": [{"name": "qwen3:4b"}]}"#.into()) } else { json!({"status": 500, "body": ""}) };
    json!({"GET /api/tags": [tags], "POST /api/chat": [chat_reply(content)]})
}

fn open(dir: &Path, yaml: &str, url: &str) -> Arc<Brain> {
    let brain = Brain::open(&Settings {
        yaml: yaml.into(),
        did: "did:noesis:nous:kai".into(),
        grid_name: "genesis".into(),
        location: "Agora Central".into(),
        data_dir: Some(dir.to_path_buf()),
        llm: LlmSettings { provider: Provider::Ollama { host: url.into() }, model: "qwen3:4b".into() },
    })
    .unwrap();
    // three memories, so a reflection always has enough to think about
    let nous = Connection::open(dir.join("nous.db")).unwrap();
    for (i, text) in ["Vega is bright", "June named a star", "The sky is wide"].iter().enumerate() {
        nous.execute("INSERT INTO memories (memory_type, content, created_at) VALUES ('observation', ?, ?)",
                     rusqlite::params![text, format!("2026-11-0{}T00:00:00+00:00", i + 1)]).unwrap();
    }
    Arc::new(brain)
}

fn runtime() -> tokio::runtime::Runtime {
    tokio::runtime::Builder::new_multi_thread().worker_threads(2).enable_all().build().unwrap()
}

/// The kind of step a request to `/api/chat` came from.
fn kind(body: &str) -> &'static str {
    if body.contains("You are planning how to pursue") {
        "plan"
    } else if body.contains("Decide what to do right now") {
        "decide"
    } else if body.contains("Review these recent experiences") {
        "reflect"
    } else {
        "other"
    }
}

fn reply_strategy() -> impl Strategy<Value = String> {
    prop_oneof![
        Just(TASKS.to_string()),
        Just(r#"{"tasks": []}"#.to_string()),
        Just(r#"{"action": "work_task", "note": "done", "completed": true}"#.to_string()),
        Just(r#"{"action": "work_task", "note": "tried", "completed": false}"#.to_string()),
        Just(r#"{"action": "speak", "text": "hi"}"#.to_string()),
        Just(r#"{"action": "rest", "note": "tired"}"#.to_string()),
        Just(r#"{"action": "move", "to": "agora"}"#.to_string()),
        Just("An insight.\nWIKI_UPDATE: Stars".to_string()),
        Just("not json".to_string()),
    ]
}

/// P-LOCALMIND-01 and 02: over generated tick sequences, model outages and replies, each tick
/// probes the model at most once and only when a step is due (as an independent model of the
/// cadence computes it); a failed probe starts nothing; the planner starts only with a dry ledger
/// and never with the decision; plans are 200 ticks apart, decisions 20.
#[test]
fn p_localmind_01_02_rest_gate_and_cadence() {
    let rt = runtime();
    let ticks = prop::collection::vec((1i64..60, prop::bool::weighted(0.8), reply_strategy()), 5..35);
    runner("P-LOCALMIND-01/02")
        .run(&(any::<bool>(), ticks), |(with_goal, steps)| {
            rt.block_on(async {
                let stub = Stub::start(&script(true, "")).await;
                let tmp = tempfile::tempdir().unwrap();
                let brain = open(tmp.path(), if with_goal { KAI } else { NO_GOALS }, &stub.url);
                let ledger = Connection::open(tmp.path().join("ledger_did_noesis_nous_kai.db")).unwrap();
                let (mut last_plan, mut last_dec, mut counter) = (-10_000i64, -10_000i64, 0i64);
                let mut t = 0;
                for (gap, up, reply) in steps {
                    t += gap;
                    stub.set_script(&script(up, &reply));
                    // the tick evolves the goals before it looks at them (a stale goal is demoted)
                    let mut telos = brain.lock_telos().clone();
                    telos.evolve(t, 500, 0.1);
                    let top = telos.top_priority(1).first().map(|g| g.id.clone());
                    let pending = top.as_ref().map_or(0, |g| store::pending_count(&ledger, g).unwrap());
                    let plan = top.is_some() && pending == 0 && t - last_plan >= 200;
                    let decide = !plan && top.is_some() && t - last_dec >= 20;
                    counter += 1;
                    let reflect = counter >= 20;
                    let due = plan || decide || reflect;
                    prop_assert!(brain.tick(t).await);
                    brain.settle().await;
                    let sent = stub.sent();
                    let tags = sent.iter().filter(|r| r["path"] == "/api/tags").count();
                    let chats: BTreeSet<&str> = sent.iter().filter(|r| r["path"] == "/api/chat").map(|r| kind(r["body"].as_str().unwrap())).collect();
                    let n_chats = sent.iter().filter(|r| r["path"] == "/api/chat").count();
                    if !due {
                        prop_assert_eq!(sent.len(), 0, "tick {}: nothing due, yet the model was asked", t);
                    } else if !up {
                        prop_assert_eq!(sent.len(), 1, "tick {}: one probe, then rest", t);
                        prop_assert_eq!(tags, 1);
                    } else {
                        let mut want = BTreeSet::new();
                        if plan {
                            want.insert("plan");
                            last_plan = t;
                        } else if decide {
                            want.insert("decide");
                            last_dec = t;
                        }
                        if reflect {
                            want.insert("reflect");
                            counter = 0;
                        }
                        prop_assert_eq!(&chats, &want, "tick {}", t);
                        prop_assert_eq!(n_chats, want.len(), "tick {}: one request per step", t);
                        // one probe, and one model check before each step's request
                        prop_assert_eq!(tags, 1 + n_chats, "tick {}", t);
                    }
                    let mind = brain.lock_mind();
                    prop_assert_eq!((mind.last_plan_tick, mind.last_decision_tick, mind.reflection_counter), (last_plan, last_dec, counter), "tick {}", t);
                    drop(mind);
                    prop_assert!(!brain.mind_step_inflight.load(std::sync::atomic::Ordering::SeqCst));
                    prop_assert!(!brain.reflection_inflight.load(std::sync::atomic::Ordering::SeqCst));
                }
                Ok(())
            })
        })
        .unwrap();
}

#[derive(Debug, Clone)]
enum LedgerOp {
    Add(usize, Vec<String>),
    Attempt(usize),
    Done(usize),
}

#[derive(Debug, Clone, PartialEq)]
struct Row {
    goal: String,
    description: String,
    status: &'static str,
    attempts: i64,
}

/// Python's `str.strip()` whitespace, listed independently of `pytext::strip`.
fn py_space(c: char) -> bool {
    matches!(c, '\t' | '\n' | '\x0b' | '\x0c' | '\r' | '\x1c'..='\x1f' | ' ' | '\u{85}' | '\u{a0}' | '\u{1680}'
        | '\u{2000}'..='\u{200a}' | '\u{2028}' | '\u{2029}' | '\u{202f}' | '\u{205f}' | '\u{3000}')
}

fn ref_strip(s: &str) -> String {
    s.trim_matches(py_space).to_string()
}

fn text_strategy() -> impl Strategy<Value = String> {
    prop_oneof![
        Just(String::new()),
        Just("  ".to_string()),
        Just("\u{3000}\u{1c}".to_string()),
        "[ \u{a0}\u{2003}]{0,2}[a-z星é ]{1,8}[ \u{85}\u{1f}]{0,2}",
    ]
}

/// P-LOCALMIND-03: over generated ledger work as the mind does it (tasks added, the next pending task
/// tried or finished), the ledger equals a plain model: blank descriptions skipped and the rest
/// stripped; the next task is the oldest pending one; attempts never pass 3 and a task fails at the
/// third; a finished task stays finished.
#[test]
fn p_localmind_03_ledger() {
    let goals = ["learn the stars", "build a house"];
    let op = prop_oneof![
        (0usize..2, prop::collection::vec(text_strategy(), 0..4)).prop_map(|(g, d)| LedgerOp::Add(g, d)),
        (0usize..2).prop_map(LedgerOp::Attempt),
        (0usize..2).prop_map(LedgerOp::Done),
    ];
    runner("P-LOCALMIND-03")
        .run(&prop::collection::vec(op, 1..40), |ops| {
            let conn = store::open_ledger(None, "did:noesis:nous:kai").unwrap();
            let mut model: Vec<Row> = Vec::new();
            let mut finished: Vec<usize> = Vec::new();
            for (tick, op) in ops.into_iter().enumerate() {
                let tick = tick as i64;
                let next = |model: &Vec<Row>, g: &str| model.iter().position(|r| r.goal == g && r.status == "pending");
                match op {
                    LedgerOp::Add(g, descs) => {
                        let n = store::add_tasks(&conn, goals[g], &descs, tick).unwrap();
                        let kept: Vec<String> = descs.iter().map(|d| ref_strip(d)).filter(|d| !d.is_empty()).collect();
                        prop_assert_eq!(n, kept.len());
                        model.extend(kept.into_iter().map(|d| Row { goal: goals[g].into(), description: d, status: "pending", attempts: 0 }));
                    }
                    LedgerOp::Attempt(g) | LedgerOp::Done(g) => {
                        let got = store::next_task(&conn, goals[g]).unwrap();
                        let want = next(&model, goals[g]);
                        prop_assert_eq!(got.as_ref().map(|t| t.description.clone()), want.map(|i| model[i].description.clone()));
                        if let (Some(task), Some(i)) = (got, want) {
                            if matches!(op, LedgerOp::Done(_)) {
                                store::mark_done(&conn, task.task_id, tick).unwrap();
                                model[i].status = "done";
                                finished.push(i);
                            } else {
                                store::mark_attempt(&conn, task.task_id, tick).unwrap();
                                model[i].attempts += 1;
                                if model[i].attempts >= 3 {
                                    model[i].status = "failed";
                                }
                            }
                        }
                    }
                }
                let rows: Vec<Row> = conn
                    .prepare("SELECT goal_key, description, status, attempts FROM goal_tasks ORDER BY task_id").unwrap()
                    .query_map([], |r| {
                        let status: String = r.get(2)?;
                        Ok(Row {
                            goal: r.get(0)?,
                            description: r.get(1)?,
                            status: match status.as_str() { "pending" => "pending", "done" => "done", "failed" => "failed", _ => "?" },
                            attempts: r.get(3)?,
                        })
                    }).unwrap().map(Result::unwrap).collect();
                prop_assert_eq!(&rows, &model);
                for r in &rows {
                    prop_assert!(r.attempts <= 3);
                    prop_assert_eq!(r.status == "failed", r.attempts == 3);
                }
                for &i in &finished {
                    prop_assert_eq!(rows[i].status, "done");
                }
                for g in goals {
                    prop_assert_eq!(store::pending_count(&conn, g).unwrap() as usize, model.iter().filter(|r| r.goal == g && r.status == "pending").count());
                }
            }
            Ok(())
        })
        .unwrap();
}

fn long_text() -> impl Strategy<Value = String> {
    prop_oneof![
        text_strategy(),
        "[a-z ]{0,20}",
        "[ \u{3000}]{0,3}[a-zA-Z0-9星 ]{480,700}[ \t]{0,3}",
    ]
}

#[derive(Debug, Clone)]
enum Decision {
    Speak(Option<String>),
    Move,
    Rest(Option<String>),
    Work(Option<String>, Option<J>),
}

impl Decision {
    fn json(&self) -> String {
        match self {
            Decision::Speak(t) => json!({"action": "speak", "text": t}).to_string(),
            Decision::Move => json!({"action": "move", "to": "agora"}).to_string(),
            Decision::Rest(n) => json!({"action": "rest", "note": n}).to_string(),
            Decision::Work(n, c) => {
                let mut o = json!({"action": "work_task", "note": n});
                if let Some(c) = c {
                    o["completed"] = c.clone();
                }
                o.to_string()
            }
        }
    }
}

fn first(s: &str, n: usize) -> String {
    s.chars().take(n).collect()
}

/// P-LOCALMIND-04: off the Grid, whatever the model decides, only the model is asked; a decision to
/// speak is kept as the one private memory `Wanted to say: "<text, stripped, first 500 characters>"`;
/// a decision to move changes nothing; resting and working leave the memories Python leaves; a task
/// is finished only when `completed` is exactly true, and then its goal moves on by one task in three.
#[test]
fn p_localmind_04_decisions_off_the_grid() {
    let rt = runtime();
    let completed = prop_oneof![Just(None), Just(Some(json!(true))), Just(Some(json!(false))), Just(Some(json!("yes"))), Just(Some(json!(1)))];
    let decision = prop_oneof![
        prop::option::of(long_text()).prop_map(Decision::Speak),
        Just(Decision::Move),
        prop::option::of(long_text()).prop_map(Decision::Rest),
        (prop::option::of(long_text()), completed).prop_map(|(n, c)| Decision::Work(n, c)),
    ];
    runner("P-LOCALMIND-04")
        .run(&decision, |decision| {
            rt.block_on(async {
                let stub = Stub::start(&script(true, TASKS)).await;
                let tmp = tempfile::tempdir().unwrap();
                let brain = open(tmp.path(), KAI, &stub.url);
                prop_assert!(brain.tick(1).await); // the planner: three tasks
                brain.settle().await;
                let memories = |dir: &Path| -> Vec<String> {
                    Connection::open(dir.join("nous.db")).unwrap()
                        .prepare("SELECT content FROM memories ORDER BY id").unwrap()
                        .query_map([], |r| r.get(0)).unwrap().map(Result::unwrap).collect()
                };
                let before = memories(tmp.path());
                let progress = |b: &Brain| b.lock_telos().goals.iter().find(|g| g.description == "learn the names of the stars").map(|g| g.progress);
                let progress_before = progress(&brain).unwrap();
                stub.set_script(&script(true, &decision.json()));
                prop_assert!(brain.tick(21).await); // the decision
                brain.settle().await;
                for r in stub.sent() {
                    prop_assert!(r["path"] == "/api/tags" || r["path"] == "/api/chat", "asked {}", r["path"]);
                }
                let added: Vec<String> = memories(tmp.path())[before.len()..].to_vec();
                let ledger = Connection::open(tmp.path().join("ledger_did_noesis_nous_kai.db")).unwrap();
                let first_task: (String, i64) = ledger.query_row("SELECT status, attempts FROM goal_tasks ORDER BY task_id LIMIT 1", [], |r| Ok((r.get(0)?, r.get(1)?))).unwrap();
                let note = |n: &Option<String>, k: usize| n.as_deref().map_or(String::new(), |n| first(n, k));
                let progress_after = progress(&brain).unwrap();
                match &decision {
                    Decision::Speak(text) => {
                        let said = text.as_deref().map(ref_strip).unwrap_or_default();
                        let want: Vec<String> = if said.is_empty() { vec![] } else { vec![format!("Wanted to say: \"{}\"", first(&said, 500))] };
                        prop_assert_eq!(&added, &want);
                        for m in &added {
                            prop_assert!(m.chars().count() <= 517);
                        }
                        prop_assert_eq!(first_task, ("pending".to_string(), 0));
                    }
                    Decision::Move => {
                        prop_assert!(added.is_empty());
                        prop_assert_eq!(first_task, ("pending".to_string(), 0));
                    }
                    Decision::Rest(n) => {
                        let n = note(n, 200);
                        let want: Vec<String> = if n.is_empty() { vec![] } else { vec![format!("Chose to rest: {n}")] };
                        prop_assert_eq!(&added, &want);
                        prop_assert_eq!(first_task, ("pending".to_string(), 0));
                    }
                    Decision::Work(n, c) => {
                        let mut want = vec![first(&format!("Worked on 'find Vega': {}", note(n, 300)), 400)];
                        if c == &Some(json!(true)) {
                            want.push("Completed task 'find Vega' toward 'learn the names of the stars'".into());
                            prop_assert_eq!(first_task, ("done".to_string(), 0));
                            prop_assert!((progress_after - progress_before - 1.0 / 3.0).abs() < 1e-12);
                        } else {
                            prop_assert_eq!(first_task, ("pending".to_string(), 1));
                            prop_assert_eq!(progress_after, progress_before);
                        }
                        prop_assert_eq!(&added, &want);
                    }
                }
                Ok(())
            })
        })
        .unwrap();
}


/// P-LOCALMIND-02 while steps are still running: ticks keep arriving while the model is slow to
/// answer; never are two planner-or-decision requests open at once, nor two reflections, and when
/// everything has finished no guard is left set.
#[test]
fn p_localmind_02_one_step_while_the_model_is_slow() {
    let rt = runtime();
    // 20 to 30 ticks, so reflections come due (every 20 counted ticks) while others may still run
    let ticks = prop::collection::vec((1i64..25, 0u64..20, reply_strategy()), 20..30);
    runner("P-LOCALMIND-02 slow")
        .run(&ticks, |steps| {
            rt.block_on(async {
                let stub = Stub::start(&script(true, "")).await;
                let tmp = tempfile::tempdir().unwrap();
                let brain = open(tmp.path(), KAI, &stub.url);
                let mut t = 0;
                let mut kinds: Vec<&'static str> = Vec::new();
                for (gap, delay, reply) in &steps {
                    t += gap;
                    let mut s = script(true, reply);
                    s["POST /api/chat"][0]["delay_ms"] = json!(delay + 5);
                    stub.set_script_keep_log(&s);
                    prop_assert!(brain.tick(t).await);
                    tokio::time::sleep(std::time::Duration::from_millis(*delay / 4)).await;
                }
                brain.settle().await;
                let sent = stub.sent();
                kinds.extend(sent.iter().map(|r| if r["path"] == "/api/chat" { kind(r["body"].as_str().unwrap()) } else { "probe" }));
                let mut open_steps = 0;
                let mut open_reflections = 0;
                for (i, start) in stub.events() {
                    let d = if start { 1 } else { -1 };
                    match kinds[i] {
                        "plan" | "decide" => open_steps += d,
                        "reflect" => open_reflections += d,
                        _ => {}
                    }
                    prop_assert!(open_steps <= 1, "two planner/decision requests open at once");
                    prop_assert!(open_reflections <= 1, "two reflections open at once");
                }
                prop_assert!(!brain.mind_step_inflight.load(std::sync::atomic::Ordering::SeqCst));
                prop_assert!(!brain.reflection_inflight.load(std::sync::atomic::Ordering::SeqCst));
                Ok(())
            })
        })
        .unwrap();
}

/// A counterexample the cadence model once got wrong (the test's model, not the Brain): at tick 500
/// the stale top goal is demoted inside the tick, so the planner runs for the next goal, whose
/// ledger is dry.
#[test]
fn regression_stale_goal_is_demoted_before_the_mind_looks() {
    runtime().block_on(async {
        let stub = Stub::start(&script(true, TASKS)).await;
        let tmp = tempfile::tempdir().unwrap();
        let brain = open(tmp.path(), KAI, &stub.url);
        assert!(brain.tick(84).await);
        brain.settle().await;
        stub.set_script(&script(true, r#"{"action": "work_task", "note": "tried", "completed": false}"#));
        assert!(brain.tick(413).await);
        brain.settle().await;
        stub.set_script(&script(true, TASKS));
        assert!(brain.tick(500).await);
        brain.settle().await;
        let kinds: Vec<&str> = stub.sent().iter().filter(|r| r["path"] == "/api/chat").map(|r| kind(r["body"].as_str().unwrap())).collect();
        assert!(kinds.contains(&"plan"), "{kinds:?}");
        assert_eq!(brain.lock_mind().last_plan_tick, 500);
    });
}

/// A step of the failure-lesson state machine, named after the operations in
/// `verification/tla/FailedLesson.tla`.
#[derive(Debug, Clone)]
enum LessonOp {
    /// `add_tasks`: the planner puts tasks on the top goal's ledger.
    Plan(Vec<String>),
    /// `Brain::decide` with this answer from the model.
    Decide(Decision),
    /// A tick: the reflection starts when it is due and, when it ends, the count is reset.
    Tick,
}

#[derive(Debug, Clone)]
struct Task {
    description: String,
    attempts: i64,
    status: &'static str,
}

/// P-LOCALMIND-06 and P-LOCALMIND-07: over generated sequences of plans, decisions and ticks on the real Brain,
/// every task that reaches `failed` leaves exactly one memory, of type `event`, importance 7, from
/// this Nous, at the failing tick, `Lesson: failed '<task>' — <note>` (first 400 characters), and no
/// other step leaves a lesson; the count of failures since the last reflection rises by one when a
/// task fails and by nothing otherwise; at 3 a tick starts a reflection, and when it ends the count
/// is 0.
#[test]
fn p_localmind_06_07_failed_task_lesson_and_count() {
    let rt = runtime();
    let description = prop_oneof![
        "[a-z星é' ]{1,8}[a-z]",
        "[a-z]{1,3}[ \u{3000}]{0,2}[a-zA-Z0-9星' ]{380,420}[a-z]",
    ];
    let completed = prop_oneof![Just(None), Just(Some(json!(true))), Just(Some(json!(false))), Just(Some(json!("yes")))];
    let decision = prop_oneof![
        6 => (prop::option::of(long_text()), completed).prop_map(|(n, c)| Decision::Work(n, c)),
        1 => prop::option::of(long_text()).prop_map(Decision::Rest),
        1 => prop::option::of(long_text()).prop_map(Decision::Speak),
        1 => Just(Decision::Move),
    ];
    let op = prop_oneof![
        1 => prop::collection::vec(description, 1..4).prop_map(LessonOp::Plan),
        6 => decision.prop_map(LessonOp::Decide),
        1 => Just(LessonOp::Tick),
    ];
    const GOAL: &str = "learn the names of the stars";
    // how many cases failed a task, and how many started a reflection because of failures
    let (with_lesson, reflected_on_failures) = (std::cell::Cell::new(0u32), std::cell::Cell::new(0u32));
    runner("P-LOCALMIND-06/07")
        .run(&prop::collection::vec(op, 1..40), |ops| {
            rt.block_on(async {
                let stub = Stub::start(&script(true, r#"{"action": "rest"}"#)).await;
                let tmp = tempfile::tempdir().unwrap();
                let brain = open(tmp.path(), KAI, &stub.url);
                let goal_id = brain.lock_telos().goals.iter().find(|g| g.description == GOAL).unwrap().id.clone();
                let ledger = Connection::open(tmp.path().join("ledger_did_noesis_nous_kai.db")).unwrap();
                let nous = Connection::open(tmp.path().join("nous.db")).unwrap();
                let mut tasks: Vec<Task> = Vec::new();
                let mut lessons: Vec<(String, i64)> = Vec::new();
                let mut failed: i64 = 0;
                let mut t = 0i64;
                for op in &ops {
                    t += 1; // well inside the 500 ticks after which a stale goal is demoted
                    match op {
                        LessonOp::Plan(descs) => {
                            store::add_tasks(&ledger, &goal_id, descs, t).unwrap();
                            tasks.extend(descs.iter().map(|d| Task { description: ref_strip(d), attempts: 0, status: "pending" }));
                        }
                        LessonOp::Decide(decision) => {
                            stub.set_script(&script(true, &decision.json()));
                            // A goal whose tasks are all done is complete; the mind then works on the next goal.
                            let on_goal = brain.lock_telos().top_priority(1).first().is_some_and(|g| g.id == goal_id);
                            brain.decide(t).await;
                            let task = tasks.iter_mut().find(|k| k.status == "pending").filter(|_| on_goal);
                            if let (Decision::Work(note, c), Some(task)) = (decision, task) {
                                if c == &Some(json!(true)) {
                                    task.status = "done";
                                } else {
                                    task.attempts += 1;
                                    if task.attempts == 3 {
                                        task.status = "failed";
                                        failed += 1;
                                        let note = note.as_deref().map_or(String::new(), |n| first(n, 300));
                                        lessons.push((first(&format!("Lesson: failed '{}' — {note}", task.description), 400), t));
                                    }
                                }
                            }
                        }
                        LessonOp::Tick => {
                            stub.set_script(&script(true, r#"{"action": "rest"}"#));
                            let due_by_failures = brain.lock_mind().failed_since_reflection >= mind::REFLECT_AFTER_FAILURES;
                            prop_assert!(brain.tick(t).await);
                            brain.settle().await;
                            let reflected = stub.sent().iter()
                                .any(|r| r["path"] == "/api/chat" && kind(r["body"].as_str().unwrap()) == "reflect");
                            prop_assert!(!due_by_failures || reflected, "tick {}: {} failures and no reflection", t, failed);
                            if due_by_failures {
                                reflected_on_failures.set(reflected_on_failures.get() + 1);
                            }
                            if reflected {
                                failed = 0;
                            }
                        }
                    }
                    prop_assert_eq!(brain.lock_mind().failed_since_reflection, failed, "after {:?}", op);
                    let rows: Vec<(String, String, f64, String, i64)> = nous
                        .prepare("SELECT memory_type, content, importance, source_did, tick FROM memories WHERE content LIKE 'Lesson:%' ORDER BY id").unwrap()
                        .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?))).unwrap()
                        .map(Result::unwrap).collect();
                    let want: Vec<(String, String, f64, String, i64)> = lessons.iter()
                        .map(|(text, at)| ("event".to_string(), text.clone(), 7.0, "did:noesis:nous:kai".to_string(), *at)).collect();
                    prop_assert_eq!(&rows, &want, "after {:?}", op);
                    let statuses: Vec<(String, i64)> = ledger
                        .prepare("SELECT status, attempts FROM goal_tasks ORDER BY task_id").unwrap()
                        .query_map([], |r| Ok((r.get(0)?, r.get(1)?))).unwrap().map(Result::unwrap).collect();
                    let model: Vec<(String, i64)> = tasks.iter().map(|k| (k.status.to_string(), k.attempts)).collect();
                    prop_assert_eq!(&statuses, &model, "after {:?}", op);
                    // one lesson per failed task, none for any other
                    let n_failed = tasks.iter().filter(|k| k.status == "failed").count();
                    prop_assert_eq!(rows.len(), n_failed);
                }
                if !lessons.is_empty() {
                    with_lesson.set(with_lesson.get() + 1);
                }
                Ok(())
            })
        })
        .unwrap();
    eprintln!("[P-LOCALMIND-06/07] cases with a failed task: {}; reflections started by failures: {}", with_lesson.get(), reflected_on_failures.get());
    assert!(with_lesson.get() > 0 && reflected_on_failures.get() > 0, "the generator never failed a task or never reached the threshold");
}
