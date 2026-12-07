//! Property tests for the Rust hook engine with real processes (P-HOOKS-02, -03, -04, -05).
//! The pure rules are pinned to Python by brain-rs/tests/hooks_parity.rs; this runs the engine itself:
//! background runs, one run per hook, killing process groups on timeout and on close.
//!
//! Seed: `PBT_SEED` repeats a run (it is printed either way). Cases: `PBT_CASES` (default 1000; the
//! real-process properties use 1/50 of it).

use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use noesis_brain::hooks;
use noesis_brain::json::Value;
use noesis_brain_server::hooks::{BoxFuture, CommandResult, HookEngine, HookModel, Remember, Runner};
use proptest::prelude::*;
use proptest::test_runner::{Config, RngAlgorithm, TestRng, TestRunner};

fn runner(name: &str, divide: u32) -> TestRunner {
    let seed: u64 = std::env::var("PBT_SEED").ok().and_then(|s| s.parse().ok()).unwrap_or_else(rand_seed);
    let cases: u32 = std::env::var("PBT_CASES").ok().and_then(|s| s.parse().ok()).unwrap_or(1000);
    let cases = (cases / divide).max(10);
    eprintln!("[{name}] PBT_SEED={seed} PBT_CASES={cases}");
    let mut bytes = [0u8; 32];
    bytes[..8].copy_from_slice(&seed.to_le_bytes());
    let config = Config { cases, failure_persistence: None, max_shrink_iters: 200, ..Config::default() };
    TestRunner::new_with_rng(config, TestRng::from_seed(RngAlgorithm::ChaCha, &bytes))
}

fn rand_seed() -> u64 {
    use std::hash::{BuildHasher, Hasher};
    let mut h = std::collections::hash_map::RandomState::new().build_hasher();
    h.write_u64(std::process::id() as u64);
    h.finish()
}

fn rt() -> tokio::runtime::Runtime {
    tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap()
}

type Kept = Arc<Mutex<Vec<(String, i64)>>>;

fn kept() -> (Remember, Kept) {
    let store = Arc::new(Mutex::new(Vec::new()));
    let s = store.clone();
    (Arc::new(move |t: String, k: i64| s.lock().unwrap().push((t, k))), store)
}

type Open = Mutex<Vec<(String, Arc<tokio::sync::Notify>)>>;

/// A stand-in runner whose runs finish only when released; it records how many are open per command.
#[derive(Default)]
struct Gate {
    open: Open,
    started: Mutex<Vec<(String, i64)>>,
    max_open: Mutex<std::collections::HashMap<String, usize>>,
}

impl Gate {
    fn runner(self: &Arc<Self>) -> Runner {
        let gate = self.clone();
        Arc::new(move |cmd: String, _d: PathBuf, stdin: String, _t: Duration| {
            let gate = gate.clone();
            Box::pin(async move {
                let tick = stdin.split("\"tick\": ").nth(1).and_then(|r| r.split([',', '}']).next())
                    .and_then(|n| n.trim().parse().ok()).unwrap_or(-1);
                gate.started.lock().unwrap().push((cmd.clone(), tick));
                let n = Arc::new(tokio::sync::Notify::new());
                {
                    let mut open = gate.open.lock().unwrap();
                    open.push((cmd.clone(), n.clone()));
                    let count = open.iter().filter(|(c, _)| *c == cmd).count();
                    let mut m = gate.max_open.lock().unwrap();
                    let e = m.entry(cmd.clone()).or_default();
                    *e = (*e).max(count);
                }
                n.notified().await;
                gate.open.lock().unwrap().retain(|(_, x)| !Arc::ptr_eq(x, &n));
                CommandResult { code: Some(0), stdout: String::new(), stderr: String::new(), timed_out: false }
            }) as BoxFuture<CommandResult>
        })
    }

    fn release_all(&self) {
        for (_, n) in self.open.lock().unwrap().iter() {
            n.notify_one();
        }
    }

    fn busy(&self, cmd: &str) -> bool {
        self.open.lock().unwrap().iter().any(|(c, _)| c == cmd)
    }
}

async fn settle() {
    for _ in 0..20 {
        tokio::task::yield_now().await;
    }
}

#[test]
fn p_hooks_02_03_engine_schedule() {
    let steps = prop::collection::vec((1i64..9, any::<bool>()), 1..30);
    runner("engine_schedule", 1).run(&(prop::collection::vec(1i64..12, 1..4), steps), |(everies, steps)| {
        let text = format!("{{\"hooks\": {{\"Tick\": [{}]}}}}", everies.iter().enumerate()
            .map(|(i, e)| format!("{{\"every\": {e}, \"hooks\": [{{\"type\": \"command\", \"command\": \"h{i}\"}}]}}"))
            .collect::<Vec<_>>().join(", "));
        let gate = Arc::new(Gate::default());
        let (remember, _) = kept();
        let engine = HookEngine::new(hooks::load(&text), PathBuf::from("/"), "n".into(), None, remember, Some(gate.runner()));
        let result: Result<(), TestCaseError> = rt().block_on(async {
            let mut last: Vec<Option<i64>> = vec![None; everies.len()];
            let mut tick = 0;
            for (gap, release) in steps {
                tick += gap;
                let busy: Vec<bool> = (0..everies.len()).map(|i| gate.busy(&format!("h{i}"))).collect();
                let before = gate.started.lock().unwrap().len();
                engine.on_tick(tick);
                settle().await;
                let ran: Vec<String> = gate.started.lock().unwrap()[before..].iter().map(|(c, _)| c.clone()).collect();
                for (i, e) in everies.iter().enumerate() {
                    let due = last[i].is_none_or(|l| tick - l >= *e);
                    let started = ran.contains(&format!("h{i}"));
                    prop_assert_eq!(started, due && !busy[i], "h{} tick {}", i, tick);
                    if started {
                        last[i] = Some(tick);
                    }
                }
                if release {
                    gate.release_all();
                    settle().await;
                }
            }
            gate.release_all();
            settle().await;
            gate.release_all();
            engine.drain().await;
            Ok(())
        });
        result?;
        prop_assert!(gate.max_open.lock().unwrap().values().all(|v| *v <= 1));
        Ok(())
    }).unwrap();
}

#[test]
fn p_hooks_05_isolation_real_processes() {
    let cmds = prop::collection::vec(prop::sample::select(vec![
        "exit 1", "exit 2", "echo ok", "cat", "sleep 5", "yes | head -c 200000", "printf '\\377\\376'",
        "this-command-does-not-exist", "kill -9 $$",
    ]), 1..4);
    runner("isolation", 50).run(&cmds, |cmds| {
        let dir = tempfile::tempdir().unwrap();
        let hooks_json = format!("{{\"hooks\": {{\"ChatReceived\": [{{\"hooks\": [{}]}}]}}}}", cmds.iter()
            .map(|c| format!("{{\"type\": \"command\", \"command\": {:?}, \"timeout\": 0.5}}", c))
            .collect::<Vec<_>>().join(", "));
        let (remember, store) = kept();
        let engine = HookEngine::new(hooks::load(&hooks_json), dir.path().to_path_buf(), "n".into(), None, remember, None);
        rt().block_on(async {
            let t0 = Instant::now();
            engine.fire("ChatReceived", "hello", 3, vec![("message".into(), Value::Str("hello".into()))]);
            assert!(t0.elapsed() < Duration::from_millis(200), "firing must return at once");
            tokio::time::timeout(Duration::from_secs(10), engine.drain()).await.expect("hooks finish");
        });
        prop_assert_eq!(engine.running(), 0);
        for (text, tick) in store.lock().unwrap().iter() {
            prop_assert_eq!(*tick, 3);
            prop_assert!(text.starts_with("Hook ChatReceived: "));
            prop_assert!(text.chars().count() <= hooks::OUTPUT_MAX + 64);
            prop_assert!(!text.contains("sleep"));
        }
        Ok(())
    }).unwrap();
}

#[test]
fn p_hooks_05_timeout_kills_the_process_group() {
    let dir = tempfile::tempdir().unwrap();
    let marker = dir.path().join("alive");
    let r = rt().block_on(noesis_brain_server::hooks::run_command(
        &format!("(sleep 2; touch {}) & sleep 5", marker.display()), dir.path(), "{}", Duration::from_millis(300)));
    assert!(r.timed_out && r.code.is_none());
    std::thread::sleep(Duration::from_millis(2500));
    assert!(!marker.exists(), "the background child of a timed-out hook survived");
}

#[test]
fn p_hooks_05_close_kills_running_hooks() {
    let dir = tempfile::tempdir().unwrap();
    let marker = dir.path().join("survived");
    let text = format!("{{\"hooks\": {{\"BrainStart\": [{{\"hooks\": [{{\"type\": \"command\", \"command\": \"sleep 2; touch {}\", \"timeout\": 60}}]}}]}}}}",
                       marker.display());
    let (remember, _) = kept();
    let engine = HookEngine::new(hooks::load(&text), dir.path().to_path_buf(), "n".into(), None, remember, None);
    rt().block_on(async {
        engine.fire("BrainStart", "", 0, vec![]);
        tokio::time::sleep(Duration::from_millis(300)).await;
        assert_eq!(engine.running(), 1);
        let t0 = Instant::now();
        engine.close().await;
        assert!(t0.elapsed() < Duration::from_millis(1500));
        assert_eq!(engine.running(), 0);
    });
    std::thread::sleep(Duration::from_millis(2500));
    assert!(!marker.exists(), "a hook command outlived close()");
}

#[test]
fn p_hooks_04_pre_tool_real_command() {
    let dir = tempfile::tempdir().unwrap();
    let text = r#"{"hooks": {"PreToolUse": [{"matcher": "web_fetch", "hooks": [
        {"type": "command", "command": "grep -q private && { echo 'no private sites' >&2; exit 2; } || exit 0"}]}]}}"#;
    let (remember, _) = kept();
    let engine = HookEngine::new(hooks::load(text), dir.path().to_path_buf(), "n".into(), None, remember, None);
    rt().block_on(async {
        let url = |u: &str| Value::Object(vec![("url".into(), Value::Str(u.into()))]);
        assert_eq!(engine.pre_tool("web_fetch", url("https://private.example"), 1).await.as_deref(), Some("no private sites"));
        assert_eq!(engine.pre_tool("web_fetch", url("https://ok.example"), 1).await, None);
        assert_eq!(engine.pre_tool("web_search", url("https://private.example"), 1).await, None);
    });
}

struct Reply(String);

impl HookModel for Reply {
    fn ask(&self, _prompt: String) -> BoxFuture<Result<String, String>> {
        let r = self.0.clone();
        Box::pin(async move { Ok(r) })
    }
}

#[test]
fn prompt_hooks_are_remembered_and_can_block() {
    let (remember, store) = kept();
    let text = r#"{"hooks": {"Tick": [{"every": 5, "hooks": [{"type": "prompt", "prompt": "review"}]}],
                             "PreToolUse": [{"hooks": [{"type": "prompt", "prompt": "allowed?"}]}]}}"#;
    let engine = HookEngine::new(hooks::load(text), PathBuf::from("/"), "n".into(),
                                 Some(Arc::new(Reply(" {\"ok\": false, \"reason\": \"not now\"} ".into()))), remember, None);
    rt().block_on(async {
        engine.on_tick(7);
        engine.drain().await;
        assert_eq!(engine.pre_tool("web_fetch", Value::Null, 7).await.as_deref(), Some("not now"));
    });
    assert_eq!(*store.lock().unwrap(), vec![("Hook Tick: {\"ok\": false, \"reason\": \"not now\"}".to_string(), 7)]);
}

#[test]
fn p_hooks_01_no_file_no_engine() {
    let dir = tempfile::tempdir().unwrap();
    let (remember, _) = kept();
    assert!(HookEngine::from_home(dir.path(), "n".into(), None, remember.clone()).is_none());
    std::fs::write(dir.path().join("hooks.json"), "{not json").unwrap();
    assert!(HookEngine::from_home(dir.path(), "n".into(), None, remember.clone()).is_none());
    std::fs::write(dir.path().join("hooks.json"), r#"{"hooks": {"Tick": [{"hooks": [{"type": "prompt", "prompt": "x"}]}]}}"#).unwrap();
    assert!(HookEngine::from_home(dir.path(), "n".into(), None, remember).is_some());
}

#[test]
fn p_hooks_03_event_hook_never_runs_twice_at_once() {
    runner("event_once", 1).run(&prop::collection::vec(any::<bool>(), 1..20), |releases| {
        let gate = Arc::new(Gate::default());
        let (remember, _) = kept();
        let text = r#"{"hooks": {"ReminderFired": [{"hooks": [{"type": "command", "command": "r"}]}]}}"#;
        let engine = HookEngine::new(hooks::load(text), PathBuf::from("/"), "n".into(), None, remember, Some(gate.runner()));
        let r: Result<(), TestCaseError> = rt().block_on(async {
            for release in releases {
                let busy = gate.busy("r");
                let before = gate.started.lock().unwrap().len();
                engine.fire("ReminderFired", "water", 1, vec![]);
                settle().await;
                prop_assert_eq!(gate.started.lock().unwrap().len() - before, usize::from(!busy));
                if release {
                    gate.release_all();
                    settle().await;
                }
            }
            gate.release_all();
            settle().await;
            engine.drain().await;
            Ok(())
        });
        r?;
        prop_assert!(gate.max_open.lock().unwrap().values().all(|v| *v <= 1));
        Ok(())
    }).unwrap();
}
