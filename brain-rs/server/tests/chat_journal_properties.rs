//! P-CHATJRNL-01..03 on the Rust Brain's real `chat_turn_with`, tool loop and journal, over generated
//! sequences of chat turns sharing one data folder: on /local/chat or the stream, off a Grid or on one
//! with a catalog, any mix of own tools, catalog tools, unknown names and ask_owner with generated
//! inputs, the model failing after tools ran, and on a stream any line's write failing (a folder
//! stands where the file belongs while that line is written).
//!
//! - 01: each call that ran adds exactly one line, in order, with its tick, name, input, the SHA-256 of
//!   its output and whether it failed; every earlier line is on disk when the next tool starts.
//! - 02: a turn that ran no tool writes nothing; a line holds seven keys and no output.
//! - 03: a failed write changes nothing else: the same answer, actions and events as a twin Nous whose
//!   journal works, and the later lines are written.
//!
//! Same rules as verification/tla/ChatJournal.tla, verification/lean/Verification/ChatJournal.lean and
//! brain/test/test_chat_journal_properties.py. Seed `PBT_SEED` (printed), cases `PBT_CASES` (1000).

mod stub;

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use noesis_brain::enroll;
use noesis_brain::json::Value;
use noesis_brain_server::brain::{Brain, ChatAnswer, LlmSettings, Provider, Settings};
use noesis_brain_server::chat::ChatRequest;
use noesis_brain_server::grid::{GridLink, TokenManager};
use noesis_brain_server::journal::JOURNAL_FILE;
use proptest::prelude::*;
use proptest::test_runner::{Config, RngAlgorithm, TestRng, TestRunner};
use serde_json::{json, Value as J};
use sha2::{Digest, Sha256};
use stub::Stub;

fn runner(name: &str) -> TestRunner {
    let seed: u64 = std::env::var("PBT_SEED").ok().and_then(|s| s.parse().ok()).unwrap_or(20261205);
    let cases: u32 = std::env::var("PBT_CASES").ok().and_then(|s| s.parse().ok()).unwrap_or(1000);
    eprintln!("[{name}] PBT_SEED={seed} PBT_CASES={cases}");
    let mut bytes = [0u8; 32];
    bytes[..8].copy_from_slice(&seed.to_le_bytes());
    TestRunner::new_with_rng(Config { cases, failure_persistence: None, ..Config::default() }, TestRng::from_seed(RngAlgorithm::ChaCha, &bytes))
}

const NAMES: [&str; 10] = ["my_state", "memory_recent", "goals_list", "goal_add", "goal_drop", "reminder_set", "reminders_list", "civic_account", "rm_rf", ""];
const CATALOG: &str = r#"{"version": 1, "tools": [
 {"name": "civic_account", "description": "Balance.", "input_schema": {"type": "object", "properties": {}}, "method": "GET", "path": "/api/v1/civic/account", "kind": "read"}],
 "refusals": {}}"#;

fn leaf() -> impl Strategy<Value = J> {
    prop_oneof![
        Just(J::Null),
        any::<bool>().prop_map(J::from),
        (-1_000_000i64..1_000_000).prop_map(J::from),
        prop::num::f64::NORMAL.prop_map(J::from),
        "\\PC{0,12}".prop_map(J::from),
    ]
}

fn input() -> impl Strategy<Value = J> {
    let value = prop_oneof![4 => leaf(), 1 => prop::collection::vec(leaf(), 0..3).prop_map(J::from)];
    prop::collection::vec((prop::sample::select(vec!["limit", "description", "index", "note", "due_tick", "text", "x\u{2603}"]), value), 0..3)
        .prop_map(|kv| J::Object(kv.into_iter().map(|(k, v)| (k.to_string(), v)).collect()))
}

fn call() -> impl Strategy<Value = J> {
    prop_oneof![
        5 => (prop::sample::select(NAMES.to_vec()), input()).prop_map(|(n, a)| json!({"function": {"name": n, "arguments": a}})),
        1 => Just(json!({"function": {"name": "ask_owner", "arguments": {"question": "Which?", "choices": ["a", "b"]}}})),
    ]
}

/// One model reply: a text, a failure (None), or tool calls.
fn round() -> impl Strategy<Value = Option<Vec<J>>> {
    prop_oneof![1 => Just(Some(vec![])), 1 => Just(None), 4 => prop::collection::vec(call(), 1..4).prop_map(Some)]
}

#[derive(Debug, Clone)]
struct Turn {
    rounds: Vec<Option<Vec<J>>>,
    streamed: bool,
    grid: bool,
    tick: i64,
    fail: Vec<bool>,
}

fn turn() -> impl Strategy<Value = Turn> {
    (prop::collection::vec(round(), 1..5), any::<bool>(), any::<bool>(), 0i64..1_000_000, prop::collection::vec(prop::bool::weighted(0.3), 12))
        .prop_map(|(rounds, streamed, grid, tick, fail)| Turn { rounds, streamed, grid, tick, fail })
}

fn script(rounds: &[Option<Vec<J>>]) -> J {
    let replies: Vec<J> = rounds
        .iter()
        .map(|r| match r {
            None => json!({"status": 400, "body": "{\"error\": \"down\"}"}),
            Some(calls) if calls.is_empty() => json!({"status": 200, "body": json!({"model": "qwen3:4b", "message": {"role": "assistant", "content": "ok"}, "done": true}).to_string()}),
            Some(calls) => json!({"status": 200, "body": json!({"model": "qwen3:4b", "message": {"role": "assistant", "content": "", "tool_calls": calls}, "done": true}).to_string()}),
        })
        .collect();
    json!({
        "GET /api/tags": [{"status": 200, "body": "{\"models\": [{\"name\": \"qwen3:4b\"}]}"}],
        "GET /api/v1/brain/catalog": [{"status": 200, "body": CATALOG}],
        "GET /api/v1/civic/account": [{"status": 200, "body": "{\"balance_wei\": \"1\"}"}],
        "POST /api/chat": replies,
    })
}

fn lines(path: &Path) -> Vec<String> {
    std::fs::read_to_string(path).map(|t| t.lines().map(str::to_string).collect()).unwrap_or_default()
}

/// A line without its time, as JSON.
fn timeless(line: &str) -> J {
    let mut v: J = serde_json::from_str(line).unwrap();
    v.as_object_mut().unwrap().shift_remove("time");
    v
}

struct Nous {
    stub: Stub,
    brain: Arc<Brain>,
    path: PathBuf,
    _dir: tempfile::TempDir,
}

async fn nous() -> Nous {
    let stub = Stub::start(&script(&[Some(vec![])])).await;
    let dir = tempfile::tempdir().unwrap();
    let brain = Arc::new(
        Brain::open(&Settings {
            yaml: "identity: {name: June}\ntelos:\n  short_term: [\"learn\"]\n".into(),
            did: "did:noesis:nous:june".into(),
            grid_name: "genesis".into(),
            location: "Agora Central".into(),
            data_dir: Some(dir.path().to_path_buf()),
            llm: LlmSettings { provider: Provider::Ollama { host: stub.url.clone() }, model: "qwen3:4b".into() },
        })
        .unwrap(),
    );
    Nous { stub, brain, path: dir.path().join(JOURNAL_FILE), _dir: dir }
}

struct Ran {
    answer: String,
    actions: Vec<Value>,
    events: Vec<String>,
    /// at each tool start: (lines this turn has on disk, calls ended whose write could succeed)
    at_start: Vec<(usize, usize)>,
    new: Vec<String>,
    sent: Vec<J>,
}

fn restore(path: &Path) {
    if path.is_dir() {
        std::fs::remove_dir(path).unwrap();
        let aside = path.with_extension("aside");
        if aside.exists() {
            std::fs::rename(aside, path).unwrap();
        }
    }
}

fn text(v: &Value, key: &str) -> String {
    match v {
        Value::Object(o) => match noesis_brain::json::get(o, key) {
            Some(Value::Str(s)) => s.clone(),
            _ => String::new(),
        },
        _ => String::new(),
    }
}

async fn run(n: &Nous, turn: &Turn, inject: bool) -> Ran {
    n.stub.set_script(&script(&turn.rounds));
    // `set_script` keeps the record of earlier requests; only this turn's are read.
    let sent_before = n.stub.sent().len();
    if let Some(link) = n.brain.grid.get() {
        link.tick.store(turn.tick, std::sync::atomic::Ordering::SeqCst);
    }
    n.brain.lock_mind().last_tick_seen = Some(turn.tick);
    let before = lines(&n.path).len();
    let events: Arc<Mutex<Vec<String>>> = Arc::default();
    let at_start: Arc<Mutex<Vec<(usize, usize)>>> = Arc::default();
    let sink: Option<Arc<dyn Fn(Value) + Send + Sync>> = turn.streamed.then(|| {
        let (events, at_start, path, fail) = (events.clone(), at_start.clone(), n.path.clone(), turn.fail.clone());
        let counts = Mutex::new((0usize, 0usize)); // calls ended, calls ended whose write could succeed
        Arc::new(move |e: Value| {
            let kind = text(&e, "type");
            let mut c = counts.lock().unwrap();
            if kind == "tool_start" {
                restore(&path);
                at_start.lock().unwrap().push((lines(&path).len() - before, c.1));
            } else if kind == "tool_end" {
                restore(&path);
                if inject && fail.get(c.0).copied().unwrap_or(false) {
                    if path.exists() {
                        std::fs::rename(&path, path.with_extension("aside")).unwrap();
                    }
                    std::fs::create_dir(&path).unwrap();
                } else {
                    c.1 += 1;
                }
                c.0 += 1;
            }
            events.lock().unwrap().push(kind);
        }) as Arc<dyn Fn(Value) + Send + Sync>
    });
    let (answer, actions) = n.brain.chat_turn_with(&ChatRequest { text: "hi".into(), history: vec![], images: vec![] }, sink).await;
    restore(&n.path);
    let answer = match answer {
        ChatAnswer::Reply(t) => format!("reply {t}"),
        ChatAnswer::ModelFailed(_) => "model failed".into(),
        ChatAnswer::Crash => "crash".into(),
    };
    let events = events.lock().unwrap().clone();
    let at_start = at_start.lock().unwrap().clone();
    Ran { answer, actions, events, at_start, new: lines(&n.path).split_off(before), sent: n.stub.sent().split_off(sent_before) }
}

/// (SHA-256, is_error is not on the Ollama wire) of every tool answer the model was given back, in order.
fn digests(sent: &[J]) -> Vec<String> {
    let Some(last) = sent.iter().rfind(|r| r["path"] == "/api/chat") else { return vec![] };
    let body: J = serde_json::from_str(last["body"].as_str().unwrap()).unwrap();
    body["messages"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|m| m["role"] == "tool")
        .map(|m| Sha256::digest(m["content"].as_str().unwrap().as_bytes()).iter().map(|b| format!("{b:02x}")).collect())
        .collect()
}

#[test]
fn p_chatjrnl_the_journal() {
    let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
    let (written, dropped) = (Mutex::new(0usize), Mutex::new(0usize));
    runner("P-CHATJRNL rust").run(&prop::collection::vec(turn(), 1..4), |turns| {
        rt.block_on(async {
            let (mine, twin) = (nous().await, nous().await);
            let on_grid = turns[0].grid;
            if on_grid {
                for n in [&mine, &twin] {
                    let tokens = TokenManager::new("did:noesis:nous:june", "did:civic:x", enroll::key_from_seed(&[1; 32]));
                    let _ = n.brain.grid.set(Arc::new(GridLink::new(&n.stub.url, Arc::new(tokens))));
                }
            }
            for turn in &turns {
                let had_file = mine.path.exists();
                let got = run(&mine, turn, turn.streamed).await;
                let want = run(&twin, turn, false).await;
                // 03: failing writes change nothing else
                prop_assert_eq!(&got.answer, &want.answer);
                prop_assert_eq!(&got.actions, &want.actions);
                prop_assert_eq!(&got.events, &want.events);

                // 01: one line per call that ran, in order: the model's calls up to where the turn ended
                let offered: Vec<&J> = turn.rounds.iter().map_while(|r| r.as_ref().filter(|c| !c.is_empty())).flatten().collect();
                let entries: Vec<J> = want.new.iter().map(|l| serde_json::from_str(l).unwrap()).collect();
                if want.answer.starts_with("reply") {
                    prop_assert_eq!(entries.len(), want.actions.len());
                    for (e, a) in entries.iter().zip(&want.actions) {
                        prop_assert_eq!(e["tool"].as_str().unwrap(), text(a, "tool"));
                    }
                }
                if turn.streamed {
                    prop_assert_eq!(entries.len(), want.events.iter().filter(|e| *e == "tool_end").count());
                }
                for (i, e) in entries.iter().enumerate() {
                    // past the scripted rounds the model repeats its last reply
                    if let Some(call) = offered.get(i) {
                        prop_assert_eq!(&e["tool"], &call["function"]["name"]);
                        prop_assert_eq!(&e["input"], &call["function"]["arguments"]);
                    }
                    let keys: Vec<&str> = e.as_object().unwrap().keys().map(String::as_str).collect();
                    // 02: these keys and no others — nothing holds the output
                    prop_assert_eq!(keys, vec!["time", "tick", "who", "tool", "input", "output_sha256", "is_error"]);
                    prop_assert_eq!(&e["who"], &json!("chat"));
                    prop_assert_eq!(&e["tick"], &json!(turn.tick));
                    prop_assert!(e["time"].as_str().unwrap().ends_with("+00:00"));
                }
                let digests = digests(&want.sent);
                for (e, d) in entries.iter().zip(&digests) {
                    prop_assert_eq!(e["output_sha256"].as_str().unwrap(), d);
                }
                // 03: exactly the lines whose write failed are missing
                let kept: Vec<J> = want.new.iter().enumerate().filter(|(i, _)| !(turn.streamed && turn.fail.get(*i).copied().unwrap_or(false))).map(|(_, l)| timeless(l)).collect();
                *written.lock().unwrap() += kept.len();
                *dropped.lock().unwrap() += want.new.len() - kept.len();
                prop_assert_eq!(got.new.iter().map(|l| timeless(l)).collect::<Vec<_>>(), kept);
                // 01: every earlier line was on disk when the next tool started
                for (on_disk, could) in &got.at_start {
                    prop_assert_eq!(on_disk, could, "{:?}", got.at_start);
                }
                // 02: no tool, no line, no file
                if want.new.is_empty() {
                    prop_assert!(got.new.is_empty() && mine.path.exists() == had_file);
                }
            }
            Ok(())
        })
    })
    .unwrap();
    let (written, dropped) = (written.into_inner().unwrap(), dropped.into_inner().unwrap());
    eprintln!("[P-CHATJRNL rust] lines written {written}, writes failed {dropped}");
    assert!(written > dropped && dropped > 0);
}
