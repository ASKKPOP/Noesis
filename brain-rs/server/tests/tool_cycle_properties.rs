//! Property tests for the tool loop and the tool cycle (P-TOOLLOOP-01 … 04), on the real Brain with a
//! scripted model server and recording stand-in tools. Seed `PBT_SEED` (printed), cases `PBT_CASES`
//! (default 1000).

mod stub;

use std::path::Path;
use std::sync::{Arc, Mutex};

use noesis_brain::hooks::load;
use noesis_brain::json::Value;
use noesis_brain_server::brain::{Brain, LlmSettings, Provider, Settings};
use noesis_brain_server::hooks::{BoxFuture, CommandResult, HookEngine, Remember, Runner};
use noesis_brain_server::llm::ToolSpec;
use noesis_brain_server::tool_loop::{run_tools, ToolSet, TOOL_SYSTEM, TOOL_TURNS};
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
    let config = Config { cases, failure_persistence: None, max_shrink_iters: 300, ..Config::default() };
    TestRunner::new_with_rng(config, TestRng::from_seed(RngAlgorithm::ChaCha, &bytes))
}

fn rand_seed() -> u64 {
    use std::hash::{BuildHasher, Hasher};
    let mut h = std::collections::hash_map::RandomState::new().build_hasher();
    h.write_u64(std::process::id() as u64);
    h.finish()
}

const DID: &str = "did:noesis:nous:kai";

/// Stand-in tools that record what ran.
struct Recorder {
    ran: Arc<Mutex<Vec<String>>>,
}

impl ToolSet for Recorder {
    fn specs(&self) -> Vec<ToolSpec> {
        ["web_search", "web_fetch"]
            .iter()
            .map(|n| ToolSpec { name: (*n).into(), description: "d".into(), input_schema: Value::Object(vec![]) })
            .collect()
    }

    fn execute(&self, name: String, _input: Value) -> BoxFuture<Result<String, String>> {
        self.ran.lock().unwrap().push(name.clone());
        Box::pin(async move { if name == "web_fetch" { Err("timed out".into()) } else { Ok(format!("ran {name}")) } })
    }
}

fn open(dir: &Path, yaml: &str, url: &str) -> Arc<Brain> {
    Arc::new(
        Brain::open(&Settings {
            yaml: yaml.into(),
            did: DID.into(),
            grid_name: "genesis".into(),
            location: "Agora Central".into(),
            data_dir: Some(dir.to_path_buf()),
            llm: LlmSettings { provider: Provider::Ollama { host: url.into() }, model: "qwen3:4b".into() },
        })
        .unwrap(),
    )
}

/// PreToolUse hooks that block every call to `blocked` (a stand-in command that exits 2).
fn block(brain: &Arc<Brain>, dir: &Path, blocked: &str) {
    let doc = json!({"hooks": {"PreToolUse": [{"matcher": format!("^{blocked}$"), "hooks": [{"type": "command", "command": "x"}]}]}});
    let run: Runner = Arc::new(|_c: String, _d, _s: String, _t| {
        Box::pin(async { CommandResult { code: Some(2), stdout: String::new(), stderr: "not now".into(), timed_out: false } })
            as BoxFuture<CommandResult>
    });
    let remember: Remember = Arc::new(|_t, _k| {});
    let engine = HookEngine::new(load(&doc.to_string()), dir.to_path_buf(), DID.into(), None, remember, Some(run));
    assert!(brain.hooks.set(engine).is_ok());
}

fn rt() -> tokio::runtime::Runtime {
    tokio::runtime::Builder::new_multi_thread().worker_threads(2).enable_all().build().unwrap()
}

#[derive(Debug, Clone)]
enum Turn {
    Text(String),
    Calls(Vec<&'static str>),
}

fn reply(t: &Turn) -> J {
    let message = match t {
        Turn::Text(text) => json!({"role": "assistant", "content": text}),
        Turn::Calls(names) => json!({"role": "assistant", "content": "", "tool_calls":
            names.iter().map(|n| json!({"function": {"name": n, "arguments": {"q": "x"}}})).collect::<Vec<_>>()}),
    };
    json!({"status": 200, "body": json!({"message": message, "done": true}).to_string()})
}

/// P-TOOLLOOP-01: at most six model turns; the loop ends with the first text reply, or after six turns
/// with nothing; every call gets one result, in order, with its id; a blocked call never runs and its
/// result says so; an unknown tool's result is Python's error text; a failing tool's is `tool error: …`.
#[test]
fn p_toolloop_01_the_loop() {
    let rt = rt();
    let names = prop::sample::select(vec!["web_search", "web_fetch", "dance"]);
    let turn = prop_oneof![
        "[a-z ]{0,8}".prop_map(Turn::Text),
        prop::collection::vec(names, 1..4).prop_map(Turn::Calls),
    ];
    let strategy = (prop::collection::vec(turn, 1..9), prop::option::of(prop::sample::select(vec!["web_search", "web_fetch"])));
    runner("P-TOOLLOOP-01")
        .run(&strategy, |(turns, blocked)| {
            rt.block_on(async {
                let replies: Vec<J> = turns.iter().map(reply).collect();
                let stub = Stub::start(&json!({"GET /api/tags": [{"status": 200, "body": "{\"models\": []}"}], "POST /api/chat": replies})).await;
                let tmp = tempfile::tempdir().unwrap();
                let brain = open(tmp.path(), "identity: {name: Kai}\n", &stub.url);
                if let Some(b) = blocked {
                    block(&brain, tmp.path(), b);
                }
                let ran = Arc::new(Mutex::new(Vec::new()));
                let tools = Recorder { ran: ran.clone() };
                let result = run_tools(&brain, &brain.llm, &tools, TOOL_SYSTEM, "go", TOOL_TURNS, 7).await.unwrap();
                let chats: Vec<J> = stub.sent().into_iter().filter(|r| r["path"] == "/api/chat").collect();
                // the reference
                let mut want_turns = 0;
                let mut want_text = String::new();
                let mut want_ran = Vec::new();
                let mut truncated = true;
                for t in turns.iter().take(TOOL_TURNS) {
                    want_turns += 1;
                    match t {
                        Turn::Text(text) => {
                            want_text = text.clone();
                            truncated = false;
                            break;
                        }
                        Turn::Calls(names) => {
                            for n in names {
                                if Some(*n) != blocked && *n != "dance" {
                                    want_ran.push(n.to_string());
                                }
                            }
                        }
                    }
                }
                let want_turns = if turns.len() < TOOL_TURNS && truncated {
                    turns.len().max(want_turns) + (TOOL_TURNS - turns.len()) // the last reply repeats
                } else {
                    want_turns
                };
                if turns.len() < TOOL_TURNS && truncated {
                    // the stub repeats its last reply (calls), so the loop runs all six turns
                    let Turn::Calls(last) = turns.last().unwrap() else { unreachable!() };
                    for _ in turns.len()..TOOL_TURNS {
                        for n in last {
                            if Some(*n) != blocked && *n != "dance" {
                                want_ran.push(n.to_string());
                            }
                        }
                    }
                }
                prop_assert!(chats.len() <= TOOL_TURNS);
                prop_assert_eq!(chats.len(), want_turns);
                prop_assert_eq!(result.truncated, truncated);
                prop_assert_eq!(&result.final_text, &Value::Str(want_text));
                prop_assert_eq!(&*ran.lock().unwrap(), &want_ran);
                // each later request carries one result per call of the turn before, in order
                for i in 1..chats.len() {
                    let body: J = serde_json::from_str(chats[i]["body"].as_str().unwrap()).unwrap();
                    let msgs = body["messages"].as_array().unwrap();
                    let Turn::Calls(names) = &turns[(i - 1).min(turns.len() - 1)] else { unreachable!() };
                    let tail: Vec<&J> = msgs.iter().rev().take(names.len()).collect::<Vec<_>>().into_iter().rev().collect();
                    for (m, n) in tail.iter().zip(names) {
                        prop_assert_eq!(&m["role"], "tool");
                        let content = m["content"].as_str().unwrap();
                        let want = if Some(*n) == blocked {
                            "blocked: not now".to_string()
                        } else if *n == "dance" {
                            "tool error: \"unknown tool: 'dance'\"".to_string()
                        } else if *n == "web_fetch" {
                            "tool error: timed out".to_string()
                        } else {
                            "ran web_search".to_string()
                        };
                        prop_assert_eq!(content, want.as_str());
                    }
                }
                Ok(())
            })
        })
        .unwrap();
}

/// P-TOOLLOOP-02: a tick starts the cycle exactly when the Nous has tools, its curiosity (before the
/// tick moves it) is 0.6 or more, 50 ticks have passed since the last cycle, and the model answers the
/// probe; it is the cycle's only start that tick, and the last-cycle tick moves only then.
#[test]
fn p_toolloop_02_when_a_cycle_starts() {
    let rt = rt();
    let strategy = (any::<bool>(), 0.55f64..0.65, 0i64..120, any::<bool>());
    runner("P-TOOLLOOP-02")
        .run(&strategy, |(with_tools, curiosity, since, up)| {
            rt.block_on(async {
                let tags = if up { json!({"status": 200, "body": "{\"models\": []}"}) } else { json!({"status": 500, "body": ""}) };
                let stub = Stub::start(&json!({"GET /api/tags": [tags], "POST /api/chat": [reply(&Turn::Text("done".into()))]})).await;
                let tmp = tempfile::tempdir().unwrap();
                let brain = open(tmp.path(), "identity: {name: Mo}\ntelos:\n  earn_money: false\n", &stub.url);
                if with_tools {
                    let tools: Arc<dyn ToolSet> = Arc::new(Recorder { ran: Arc::default() });
                    assert!(brain.tools.set(tools).is_ok());
                }
                let tick = 1000;
                {
                    let mut mind = brain.lock_mind();
                    mind.body.drives.values[noesis_brain::ananke::Drive::Curiosity as usize] = curiosity;
                    mind.last_tool_tick = tick - since;
                }
                prop_assert!(brain.tick(tick).await);
                brain.settle().await;
                let tool_requests = stub.sent().iter().filter(|r| r["body"].as_str().unwrap().contains("\"tools\":")).count();
                let due = with_tools && curiosity >= 0.6 && since >= 50;
                prop_assert_eq!(tool_requests, usize::from(due && up));
                prop_assert_eq!(brain.lock_mind().last_tool_tick, if due && up { tick } else { tick - since });
                Ok(())
            })
        })
        .unwrap();
}

/// P-TOOLLOOP-03: what a cycle keeps: `Researched (<topic>): <answer>` cut to 1,000 characters, the
/// topic the top goal (or "something useful to your goals"); nothing for an empty answer.
#[test]
fn p_toolloop_03_what_a_cycle_keeps() {
    let rt = rt();
    let answer = prop_oneof!["[a-z ]{0,10}", "[a-z星]{900,1300}", Just(String::new())];
    runner("P-TOOLLOOP-03")
        .run(&(answer, any::<bool>()), |(text, goal)| {
            rt.block_on(async {
                let stub = Stub::start(&json!({"GET /api/tags": [{"status": 200, "body": "{\"models\": []}"}],
                                              "POST /api/chat": [reply(&Turn::Text(text.clone()))]})).await;
                let tmp = tempfile::tempdir().unwrap();
                let yaml = if goal { "identity: {name: Kai}\ntelos:\n  short_term: [\"the stars\"]\n  earn_money: false\n" }
                           else { "identity: {name: Mo}\ntelos:\n  earn_money: false\n" };
                let brain = open(tmp.path(), yaml, &stub.url);
                let tools: Arc<dyn ToolSet> = Arc::new(Recorder { ran: Arc::default() });
                assert!(brain.tools.set(tools).is_ok());
                let topic = brain.tool_topic();
                prop_assert_eq!(&topic, if goal { "the stars" } else { "something useful to your goals" });
                brain.tool_cycle(1, topic.clone()).await;
                let kept: Vec<String> = Connection::open(tmp.path().join("nous.db")).unwrap()
                    .prepare("SELECT content FROM memories").unwrap()
                    .query_map([], |r| r.get(0)).unwrap().map(Result::unwrap).collect();
                let want: Vec<String> = if text.is_empty() { vec![] }
                    else { vec![format!("Researched ({topic}): {text}").chars().take(1000).collect()] };
                prop_assert_eq!(kept, want);
                Ok(())
            })
        })
        .unwrap();
}
