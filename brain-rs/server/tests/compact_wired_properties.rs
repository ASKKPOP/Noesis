//! Property tests for compaction wired into the running Brain (P-COMPACT-05, P-COMPACT-06, P-COMPACT-08,
//! P-COMPACT-09, P-COMPACT-10): the context window setting, `num_ctx` on the wire, the tool loop compacting its
//! messages, a chat compacting its history, and the summary call. The same IDs mark
//! verification/tla/CompactLoop.tla and verification/lean/Verification/CompactWired.lean.
//!
//! The model is a fake Ollama (below) that answers a loop turn, a summary request and a plain chat apart; it
//! stands in for I/O only. Seed `PBT_SEED` (printed), cases `PBT_CASES` (default 1000, the end-to-end runs through
//! the real Brain included).

use std::collections::VecDeque;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use axum::body::Body;
use axum::extract::{Request, State};
use axum::http::StatusCode;
use axum::response::Response;
use http_body_util::BodyExt;
use noesis_brain::compact::{self as rules, SUMMARY_HEADING, SUMMARY_PROMPT};
use noesis_brain::json::{self, dumps_compact, Object, Value};
use noesis_brain_server::brain::{Brain, ChatAnswer, LlmSettings, Provider, Settings};
use noesis_brain_server::chat::{self, ChatRequest, Role};
use noesis_brain_server::compact::{compact_history, compact_messages, turns_of};
use noesis_brain_server::llm::{ollama_chat_body, ollama_tools_body, Options, ToolSpec};
use noesis_brain_server::tool_loop::{run_tools_with, FixedTools, RunHooks, TOOL_SYSTEM, TOOL_TURNS};
use proptest::prelude::*;
use proptest::test_runner::{Config, RngAlgorithm, TestRng, TestRunner};
use serde_json::{json, Value as J};

fn cases() -> u32 {
    std::env::var("PBT_CASES").ok().and_then(|s| s.parse().ok()).unwrap_or(1000)
}

fn runner_with(name: &str, cases: u32) -> TestRunner {
    let seed: u64 = std::env::var("PBT_SEED").ok().and_then(|s| s.parse().ok()).unwrap_or_else(rand_seed);
    eprintln!("[{name}] PBT_SEED={seed} PBT_CASES={cases}");
    let mut bytes = [0u8; 32];
    bytes[..8].copy_from_slice(&seed.to_le_bytes());
    let config = Config { cases, failure_persistence: None, max_shrink_iters: 500, ..Config::default() };
    TestRunner::new_with_rng(config, TestRng::from_seed(RngAlgorithm::ChaCha, &bytes))
}

fn runner(name: &str) -> TestRunner {
    runner_with(name, cases())
}

fn rand_seed() -> u64 {
    use std::hash::{BuildHasher, Hasher};
    let mut h = std::collections::hash_map::RandomState::new().build_hasher();
    h.write_u64(std::process::id() as u64);
    h.finish()
}

fn st(t: &str) -> Value {
    Value::Str(t.to_string())
}

fn obj(entries: Vec<(&str, Value)>) -> Value {
    Value::Object(entries.into_iter().map(|(k, v)| (k.to_string(), v)).collect())
}

/// The summary's timeout in the step-by-step tests: short, so a slow summary costs little real time.
const QUICK: Duration = Duration::from_millis(5);

fn paused() -> tokio::runtime::Runtime {
    tokio::runtime::Builder::new_current_thread().enable_time().build().unwrap()
}

fn rt() -> tokio::runtime::Runtime {
    tokio::runtime::Builder::new_multi_thread().worker_threads(2).enable_all().build().unwrap()
}

// ── P-COMPACT-05: the setting, read by the launch ───────────────────────────────

/// P-COMPACT-05: whatever `NOUS_CONTEXT_TOKENS` holds, the Brain's settings read (never refused because of it); the
/// window is `context_tokens`' and a bad value is kept to be said.
#[test]
fn p_compact_05_launch_never_fails() {
    let dir = tempfile::tempdir().unwrap();
    let config = dir.path().join("nous.yaml");
    std::fs::write(&config, "identity: {name: June}\n").unwrap();
    let value = prop_oneof![
        Just(None),
        "[ 0-9]{0,9}".prop_map(Some),
        "[a-z+\\-.]{0,6}".prop_map(Some),
        prop::sample::select(vec!["0", "1023", "1024", "16384", "1048576", "1048577", "-1", "99999999999999999999999"]).prop_map(|s| Some(s.to_string())),
    ];
    runner("P-COMPACT-05 launch")
        .run(&value, |raw| {
            let config = config.to_str().unwrap().to_string();
            let get = |name: &str| match name {
                "BRAIN_HTTP_SECRET" => Some("s".to_string()),
                "NOUS_CONFIG" => Some(config.clone()),
                "NOUS_CONTEXT_TOKENS" => raw.clone(),
                _ => None,
            };
            let launch = noesis_brain_server::env::launch(get).expect("a context setting never stops the Brain");
            let (window, bad) = rules::context_tokens(raw.as_deref());
            prop_assert_eq!(launch.context_tokens, window);
            prop_assert_eq!(launch.context_bad.is_some(), bad);
            if bad {
                prop_assert_eq!(launch.context_bad.as_deref(), raw.as_deref());
            }
            Ok(())
        })
        .unwrap();
}

// ── P-COMPACT-06: `num_ctx` in the bodies ──────────────────────────────────────

fn without_num_ctx(body: &str) -> (String, Option<Value>) {
    let Some(Value::Object(mut top)) = json::parse(body) else { panic!("not an object: {body}") };
    let mut found = None;
    for (k, v) in top.iter_mut() {
        if k == "options" {
            if let Value::Object(options) = v {
                if options.last().is_some_and(|(k, _)| k == "num_ctx") {
                    found = options.pop().map(|(_, v)| v);
                }
                prop_assume_none(options);
            }
        }
    }
    (dumps_compact(&Value::Object(top)).unwrap(), found)
}

/// No second `num_ctx` hides earlier in the options.
fn prop_assume_none(options: &Object) {
    assert!(options.iter().all(|(k, _)| k != "num_ctx"), "num_ctx appears more than once");
}

/// P-COMPACT-06: with the window on, an Ollama body (plain and with tools) ends its options with `num_ctx` = the
/// window, and with it taken out it is the body sent when off — which has no `num_ctx`.
#[test]
fn p_compact_06_num_ctx_bodies() {
    let options = (
        prop::sample::select(vec![0.0f64, 0.3, 0.7, 1.0]),
        prop::sample::select(vec![1i64, 512, 1024, 2048, 3072]),
        prop::option::of("[a-zA-Z가-힣{}\" ]{0,40}"),
        prop::collection::vec("[a-z{}\\]]{1,6}", 0..3),
        any::<bool>(),
        prop::option::of(any::<bool>()),
    )
        .prop_map(|(temperature, max_tokens, system_prompt, stop_sequences, json_mode, think)| Options {
            temperature,
            max_tokens,
            system_prompt,
            stop_sequences,
            json_mode,
            ollama_schema: None,
            think,
            deep_reasoning: false,
            images: Vec::new(),
        });
    let model = prop::sample::select(vec!["qwen3:4b", "gpt-oss:20b", "llama3.2", ""]);
    let window = prop::sample::select(vec![1024usize, 4096, 16384, 1_048_576]);
    let strategy = (options, model, "[a-z가-힣\"{} \n]{0,80}", window, 0usize..3);
    runner("P-COMPACT-06")
        .run(&strategy, |(options, model, prompt, window, ntools)| {
            let model = st(model);
            let off = ollama_chat_body(&model, &prompt, &options, None).unwrap();
            let on = ollama_chat_body(&model, &prompt, &options, Some(window)).unwrap();
            prop_assert!(!off.contains("\"num_ctx\""));
            let (stripped, n) = without_num_ctx(&on);
            prop_assert_eq!(n, Some(Value::Int(window as i64)));
            prop_assert_eq!(stripped, off);
            let specs: Vec<ToolSpec> = (0..ntools).map(|i| ToolSpec { name: format!("t{i}"), description: prompt.clone(), input_schema: Value::Object(vec![]) }).collect();
            let messages = Value::List(vec![obj(vec![("role", st("user")), ("content", st(&prompt))])]);
            let off = ollama_tools_body(&model, &messages, &specs, &options, None).unwrap();
            let on = ollama_tools_body(&model, &messages, &specs, &options, Some(window)).unwrap();
            prop_assert!(!off.contains("\"num_ctx\""));
            let (stripped, n) = without_num_ctx(&on);
            prop_assert_eq!(n, Some(Value::Int(window as i64)));
            prop_assert_eq!(stripped, off);
            Ok(())
        })
        .unwrap();
}

// ── P-COMPACT-08: the loop's messages, step by step on the real code ───────────

#[derive(Debug, Clone)]
enum Summary {
    Ok(String),
    Fails,
    Blank,
    Slow,
}

fn summary() -> impl Strategy<Value = Summary> {
    prop_oneof![
        "[a-z ]{1,30}".prop_map(Summary::Ok),
        Just(Summary::Fails),
        Just(Summary::Blank),
        Just(Summary::Slow),
    ]
}

async fn answer(s: Summary) -> Result<String, String> {
    match s {
        Summary::Ok(t) => Ok(t),
        Summary::Fails => Err("model down".into()),
        Summary::Blank => Ok("  ".into()),
        Summary::Slow => {
            tokio::time::sleep(Duration::from_secs(1)).await;
            Ok("too late".into())
        }
    }
}

/// One model turn of the loop: the calls (each with the size of its result), the ids as Ollama gives them
/// (`call_1` … again every reply) or unique (Claude), the compaction before it.
#[derive(Debug, Clone)]
struct Step {
    calls: Vec<usize>,
    ollama_ids: bool,
    budget: usize,
    summary: Summary,
}

fn steps() -> impl Strategy<Value = Vec<Step>> {
    let step = (prop::collection::vec(1usize..1500, 1..4), prop::bool::weighted(0.8), prop::sample::select(vec![0usize, 50, 200, 400, 800, 1600, 100_000]), summary())
        .prop_map(|(calls, ollama_ids, budget, summary)| Step { calls, ollama_ids, budget, summary });
    prop::collection::vec(step, 1..12)
}

/// The assistant message with the turn's calls, and the user message with their results, as the loop writes them.
/// Each call's input and result carry `t<turn>c<k>`, the ground truth the code never reads.
fn turn_messages(turn: usize, step: &Step) -> (Value, Value) {
    let id = |k: usize| if step.ollama_ids { format!("call_{}", k + 1) } else { format!("toolu_{turn}_{k}") };
    let uses = step.calls.iter().enumerate().map(|(k, _)| {
        obj(vec![("type", st("tool_use")), ("id", st(&id(k))), ("name", st("web_fetch")), ("input", obj(vec![("q", st(&format!("t{turn}c{k}")))]))])
    });
    let results = step.calls.iter().enumerate().map(|(k, size)| {
        obj(vec![
            ("type", st("tool_result")),
            ("tool_use_id", st(&id(k))),
            ("content", st(&format!("t{turn}c{k}:{}", "x".repeat(*size)))),
            ("is_error", Value::Bool(false)),
        ])
    });
    (
        obj(vec![("role", st("assistant")), ("content", Value::List(uses.collect()))]),
        obj(vec![("role", st("user")), ("content", Value::List(results.collect()))]),
    )
}

/// The ground-truth turn of a call or result message, from its marker.
fn marker(m: &Value) -> Option<(String, String)> {
    let Value::Object(m) = m else { return None };
    let Some(Value::List(blocks)) = json::get(m, "content") else { return None };
    let role = match json::get(m, "role") {
        Some(Value::Str(r)) => r.clone(),
        _ => return None,
    };
    let first = blocks.first()?;
    let Value::Object(b) = first else { return None };
    let text = match (json::get(b, "input"), json::get(b, "content")) {
        (Some(Value::Object(i)), _) => match json::get(i, "q") {
            Some(Value::Str(q)) => q.clone(),
            _ => return None,
        },
        (_, Some(Value::Str(c))) => c.split(':').next().unwrap_or("").to_string(),
        _ => return None,
    };
    Some((role, text.split('c').next().unwrap_or("").to_string()))
}

fn is_summary(m: &Value) -> bool {
    matches!(m, Value::Object(o) if matches!(json::get(o, "content"), Some(Value::Str(t)) if t.starts_with(SUMMARY_HEADING) || t.starts_with("[Earlier conversation dropped:")))
}

/// P-COMPACT-08, stateful: a loop of generated turns, compacted before each model turn by the real
/// `compact_messages`; after every step the task is first, at most one summary (second), every result kept has its
/// own call kept before it, every call has its result when the model would be asked, and the kept messages are the
/// newest, the same values.
#[test]
fn p_compact_08_loop_sequence() {
    let rt = paused();
    let task = obj(vec![("role", st("user")), ("content", st("Briefly research something"))]);
    let seen = std::cell::RefCell::new([0usize; 3]); // compactions, with Ollama ids repeated, summaries that failed
    runner("P-COMPACT-08 loop")
        .run(&steps(), |steps| {
            let mut messages = vec![task.clone()];
            for (turn, step) in steps.iter().enumerate() {
                // before the model turn
                let before = messages.clone();
                let room = usize::MAX;
                let out = rt.block_on(compact_messages(messages, step.budget, room, QUICK, |_p| answer(step.summary.clone())));
                prop_assert_eq!(&out[0], &task, "the task stays first");
                let turns = turns_of(&before[1..]);
                if out != before {
                    seen.borrow_mut()[0] += 1;
                    if step.ollama_ids && turn >= 2 {
                        seen.borrow_mut()[1] += 1;
                    }
                    if !matches!(&step.summary, Summary::Ok(t) if !t.trim().is_empty()) {
                        seen.borrow_mut()[2] += 1;
                    }
                    prop_assert!(rules::due(&turns, step.budget), "compacted only when due");
                    prop_assert!(is_summary(&out[1]));
                    let kept = &out[2..];
                    prop_assert!(kept.len() >= 2);
                    prop_assert_eq!(kept, &before[before.len() - kept.len()..], "the newest messages, the same values");
                    match &step.summary {
                        Summary::Ok(t) if !t.trim().is_empty() => prop_assert_eq!(&out[1], &obj(vec![("role", st("user")), ("content", st(&format!("{SUMMARY_HEADING}\n{}", t.trim())))])),
                        _ => prop_assert!(is_summary(&out[1]) && !matches!(&out[1], Value::Object(o) if matches!(json::get(o, "content"), Some(Value::Str(t)) if t.starts_with(SUMMARY_HEADING)))),
                    }
                } else if rules::due(&turns, step.budget) {
                    prop_assert!(rules::cut(&turns, step.budget).is_none(), "due with a safe cut, but not compacted");
                }
                prop_assert!(out.iter().skip(2).all(|m| !is_summary(m)), "at most one summary, right after the task");
                // the model is asked now: every call has its result after it, every result its call before it
                let marks: Vec<Option<(String, String)>> = out.iter().map(marker).collect();
                for (j, m) in marks.iter().enumerate() {
                    if let Some((role, t)) = m {
                        if role == "user" {
                            prop_assert!(marks[..j].iter().any(|p| p.as_ref() == Some(&("assistant".to_string(), t.clone()))), "result {} kept without its call", t);
                        } else {
                            prop_assert!(marks[j + 1..].iter().any(|p| p.as_ref() == Some(&("user".to_string(), t.clone()))), "call {} without its result", t);
                        }
                    }
                }
                messages = out;
                let (calls, results) = turn_messages(turn, step);
                messages.push(calls);
                messages.push(results);
            }
            Ok(())
        })
        .unwrap();
    let seen = seen.into_inner();
    eprintln!("[P-COMPACT-08 loop] compactions {}, with Ollama ids repeated {}, summary failed {}", seen[0], seen[1], seen[2]);
    assert!(seen.iter().all(|n| *n >= 20), "the runs must compact, with repeated ids, and with failed summaries: {seen:?}");
}

// ── A fake Ollama: loop turns, summaries and plain chat answered apart ─────────

#[derive(Default)]
struct FakeState {
    /// Each tool request's answer: the calls' `q` values, or text when empty.
    turns: VecDeque<Vec<String>>,
    summary_fails: bool,
    no_tools: bool,
    sent: Vec<J>,
}

struct Fake {
    url: String,
    state: Arc<Mutex<FakeState>>,
}

async fn serve(State(state): State<Arc<Mutex<FakeState>>>, request: Request) -> Response {
    let path = request.uri().path().to_string();
    let body = request.into_body().collect().await.unwrap().to_bytes();
    let reply = |status: u16, body: J| {
        let mut r = Response::new(Body::from(body.to_string()));
        *r.status_mut() = StatusCode::from_u16(status).unwrap();
        r
    };
    if path == "/api/tags" {
        return reply(200, json!({"models": []}));
    }
    let request: J = serde_json::from_slice(&body).unwrap();
    let mut s = state.lock().unwrap();
    s.sent.push(request.clone());
    if path == "/v1/messages" {
        return reply(200, json!({"id": "m", "type": "message", "role": "assistant", "model": "claude-sonnet-4-6",
            "content": [{"type": "text", "text": "ok"}], "stop_reason": "end_turn", "usage": {"input_tokens": 1, "output_tokens": 1}}));
    }
    if request.get("tools").is_some() {
        if s.no_tools {
            return reply(400, json!({"error": "registry.ollama.ai/library/x does not support tools"}));
        }
        let calls = s.turns.pop_front().unwrap_or_default();
        let message = if calls.is_empty() {
            json!({"role": "assistant", "content": "all done"})
        } else {
            json!({"role": "assistant", "content": "", "tool_calls": calls.iter().map(|q| json!({"function": {"name": "web_fetch", "arguments": {"q": q}}})).collect::<Vec<_>>()})
        };
        return reply(200, json!({"message": message, "done": true}));
    }
    let content = request["messages"].as_array().unwrap().last().unwrap()["content"].as_str().unwrap().to_string();
    if content.starts_with(SUMMARY_PROMPT) {
        if s.summary_fails {
            return reply(500, json!({"error": "down"}));
        }
        return reply(200, json!({"message": {"content": "we fetched pages and found the answer"}, "done": true}));
    }
    reply(200, json!({"message": {"content": "a plain reply"}, "done": true}))
}

impl Fake {
    async fn start() -> Fake {
        let state = Arc::new(Mutex::new(FakeState::default()));
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let app = axum::Router::new().fallback(serve).with_state(state.clone());
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        Fake { url, state }
    }

    fn reset(&self, turns: Vec<Vec<String>>, summary_fails: bool, no_tools: bool) {
        let mut s = self.state.lock().unwrap();
        *s = FakeState { turns: turns.into(), summary_fails, no_tools, sent: Vec::new() };
    }

    fn sent(&self) -> Vec<J> {
        self.state.lock().unwrap().sent.clone()
    }
}

fn brain(dir: &std::path::Path, url: &str, window: Option<usize>) -> Arc<Brain> {
    let mut brain = Brain::open(&Settings {
        yaml: "identity: {name: Kai}\n".into(),
        did: "did:noesis:nous:kai".into(),
        grid_name: "genesis".into(),
        location: "Agora Central".into(),
        data_dir: Some(dir.to_path_buf()),
        llm: LlmSettings { provider: Provider::Ollama { host: url.into() }, model: "qwen3:4b".into() },
    })
    .unwrap();
    brain.llm.set_context(window);
    Arc::new(brain)
}

/// P-COMPACT-06: a Claude model is sent nothing new for the window: with it on, every request is byte for byte the
/// one sent with it off, and compaction works to 200,000.
#[test]
fn p_compact_06_claude_unchanged() {
    let rt = rt();
    let fake = rt.block_on(Fake::start());
    let dir = tempfile::tempdir().unwrap();
    let claude = |window: Option<usize>| {
        let mut brain = Brain::open(&Settings {
            yaml: "identity: {name: Kai}\n".into(),
            did: "did:noesis:nous:kai".into(),
            grid_name: "genesis".into(),
            location: "Agora Central".into(),
            data_dir: Some(dir.path().to_path_buf()),
            llm: LlmSettings { provider: Provider::Claude { key: "k".into(), base_url: Some(fake.url.clone()) }, model: "claude-sonnet-4-6".into() },
        })
        .unwrap();
        brain.llm.set_context(window);
        brain
    };
    let (on, off) = (claude(Some(16384)), claude(None));
    assert_eq!(on.llm.window(), Some(rules::CLAUDE_WINDOW));
    assert_eq!(off.llm.window(), None);
    let strategy = ("[a-z가-힣 \n]{0,200}", prop::option::of("[a-z ]{0,60}"), prop::sample::select(vec![1i64, 1024, 2048]));
    runner("P-COMPACT-06 claude")
        .run(&strategy, |(prompt, system, max_tokens)| {
            let options = Options { system_prompt: system, max_tokens, ..Options::default() };
            let specs = vec![ToolSpec { name: "web_fetch".into(), description: "d".into(), input_schema: Value::Object(vec![]) }];
            let messages = Value::List(vec![obj(vec![("role", st("user")), ("content", st(&prompt))])]);
            let mut sent = Vec::new();
            for brain in [&on, &off] {
                fake.reset(Vec::new(), false, false);
                rt.block_on(brain.llm.generate(&prompt, &options)).unwrap();
                rt.block_on(brain.llm.generate_with_tools(&messages, &specs, &options)).unwrap();
                sent.push(fake.sent());
            }
            prop_assert!(sent[0].len() >= 2);
            prop_assert_eq!(&sent[0], &sent[1]);
            Ok(())
        })
        .unwrap();
}

fn is_summary_request(r: &J) -> bool {
    r.get("tools").is_none() && r["messages"].as_array().unwrap().last().unwrap()["content"].as_str().unwrap().starts_with(SUMMARY_PROMPT)
}

const WINDOWS: [usize; 4] = [1024, 2048, 4096, 8192];

/// P-COMPACT-06/08/10, end to end: the real tool loop of a Brain whose window is on, against the fake Ollama, with
/// tool results of generated sizes. Every request carries `num_ctx` = the window; every tool request starts with the
/// task, has at most one summary (right after it), answers every call before the next turn and keeps each result
/// with its own call; a summary request asks for 3,072 tokens (half a smaller window) and fits the window less that. With the window off
/// (`NOUS_CONTEXT_TOKENS=0`) no request carries `num_ctx`, none asks for a summary, and the messages only grow.
#[test]
fn p_compact_08_tool_loop_end_to_end() {
    let rt = rt();
    let fake = rt.block_on(Fake::start());
    let dir = tempfile::tempdir().unwrap();
    let on: Vec<Arc<Brain>> = WINDOWS.iter().map(|w| rt.block_on(async { brain(dir.path(), &fake.url, Some(*w)) })).collect();
    let off = rt.block_on(async { brain(dir.path(), &fake.url, None) });
    let tools = FixedTools {
        specs: vec![ToolSpec { name: "web_fetch".into(), description: "fetch a page".into(), input_schema: Value::Object(vec![]) }],
        answers: vec![("web_fetch".into(), st("{input}"))],
    };
    let strategy = (prop::collection::vec(prop::collection::vec(1usize..2500, 1..3), 0..TOOL_TURNS + 1), 0..WINDOWS.len(), any::<bool>());
    let seen = std::cell::RefCell::new([0usize; 2]); // runs compacted, summaries that failed
    runner_with("P-COMPACT-08 end to end", cases())
        .run(&strategy, |(turns, w, summary_fails)| {
            let script: Vec<Vec<String>> = turns.iter().enumerate().map(|(t, calls)| calls.iter().enumerate().map(|(k, n)| format!("t{t}c{k}:{}", "x".repeat(*n))).collect()).collect();
            for (brain, window) in [(&on[w], Some(WINDOWS[w])), (&off, None)] {
                fake.reset(script.clone(), summary_fails, false);
                let result = rt.block_on(run_tools_with(brain, &brain.llm, &tools, TOOL_SYSTEM, "go and research", TOOL_TURNS, 1, &RunHooks::default()));
                prop_assert!(result.is_ok(), "compaction never fails the loop: {:?}", result.err());
                let sent = fake.sent();
                let (summaries, loops): (Vec<&J>, Vec<&J>) = sent.iter().partition(|r| is_summary_request(r));
                for r in &sent {
                    match window {
                        Some(w) => prop_assert_eq!(&r["options"]["num_ctx"], &json!(w)),
                        None => prop_assert!(r["options"].get("num_ctx").is_none()),
                    }
                }
                if window.is_none() {
                    prop_assert!(summaries.is_empty());
                    for pair in loops.windows(2) {
                        let (a, b) = (pair[0]["messages"].as_array().unwrap(), pair[1]["messages"].as_array().unwrap());
                        prop_assert!(b.len() > a.len() && &b[..a.len()] == a.as_slice(), "off, the messages only grow");
                    }
                    continue;
                }
                for r in &summaries {
                    prop_assert_eq!(&r["options"]["num_predict"], &json!(3072.min(WINDOWS[w] / 2)));
                    let prompt = r["messages"].as_array().unwrap().last().unwrap()["content"].as_str().unwrap();
                    prop_assert!(prompt.chars().count().div_ceil(4) <= WINDOWS[w] - 3072.min(WINDOWS[w] / 2), "the summary request fits");
                }
                if !summaries.is_empty() {
                    seen.borrow_mut()[0] += 1;
                    if summary_fails {
                        seen.borrow_mut()[1] += 1;
                    }
                }
                for r in &loops {
                    let messages = r["messages"].as_array().unwrap();
                    prop_assert_eq!(&messages[0]["role"], &json!("system"));
                    prop_assert_eq!(&messages[1], &json!({"role": "user", "content": "go and research"}), "the task first");
                    let mut pending: VecDeque<String> = VecDeque::new();
                    for (j, m) in messages.iter().enumerate().skip(2) {
                        let content = m["content"].as_str().unwrap_or("");
                        let summary = m["role"] == "user" && (content.starts_with(SUMMARY_HEADING) || content.starts_with("[Earlier conversation dropped:"));
                        prop_assert!(!summary || j == 2, "a summary only right after the task");
                        match m["role"].as_str().unwrap() {
                            "assistant" => {
                                prop_assert!(pending.is_empty(), "a turn with calls not yet answered");
                                pending = m["tool_calls"].as_array().unwrap().iter().map(|c| c["function"]["arguments"]["q"].as_str().unwrap().split(':').next().unwrap().to_string()).collect();
                            }
                            "tool" => {
                                let call = pending.pop_front();
                                prop_assert!(call.is_some(), "a result kept without its call");
                                prop_assert!(content.contains(&format!("'{}:", call.unwrap())), "a result kept with another call");
                            }
                            _ => prop_assert!(summary, "only the task and the summary are plain user messages"),
                        }
                    }
                    prop_assert!(pending.is_empty(), "every call answered before the model is asked");
                }
            }
            Ok(())
        })
        .unwrap();
    let seen = seen.into_inner();
    eprintln!("[P-COMPACT-08 end to end] runs compacted {}, with the summary failing {}", seen[0], seen[1]);
    assert!(seen.iter().all(|n| *n >= 5), "the runs must compact, with and without a summary: {seen:?}");
}

// ── P-COMPACT-09: chat history ─────────────────────────────────────────────────

fn history() -> impl Strategy<Value = Vec<(Role, String)>> {
    prop::collection::vec((any::<bool>(), "[a-z가-힣 ]{0,600}"), 0..21).prop_map(|items| {
        items.into_iter().map(|(h, t)| (if h { Role::Human } else { Role::Nous }, t)).collect()
    })
}

/// P-COMPACT-09: `compact_history` keeps the newest items unchanged and puts the older ones behind one line with no
/// speaker; a history that is not due is returned as it is.
#[test]
fn p_compact_09_history() {
    let rt = paused();
    let strategy = (history(), prop::sample::select(vec![0usize, 100, 400, 1000, 4000, 100_000]), summary());
    let compacted = std::cell::Cell::new(0);
    runner("P-COMPACT-09 history")
        .run(&strategy, |(history, budget, s)| {
            let out = rt.block_on(compact_history(&history, budget, usize::MAX, QUICK, |_p| answer(s.clone())));
            if out == history {
                return Ok(());
            }
            compacted.set(compacted.get() + 1);
            prop_assert_eq!(out[0].0, Role::Earlier);
            prop_assert!(out[0].1.starts_with(SUMMARY_HEADING) || out[0].1.starts_with("[Earlier conversation dropped:"));
            prop_assert!(out[1..].iter().all(|(r, _)| *r != Role::Earlier));
            prop_assert!(out.len() > 2, "at least the last 2 kept");
            prop_assert_eq!(&out[1..], &history[history.len() - (out.len() - 1)..]);
            // in the prompt the summary is its own line, with no speaker
            let prompt = chat::prompt("Kai", &out, "hello");
            let line = format!("\n\n{}\n", out[0].1.lines().next().unwrap());
            prop_assert!(prompt.contains(&line), "the summary line has no speaker");
            Ok(())
        })
        .unwrap();
    eprintln!("[P-COMPACT-09 history] compacted {}", compacted.get());
    assert!(compacted.get() >= 50);
}

/// P-COMPACT-09, end to end: a plain chat, a tool chat and a no-tools chat of a Brain whose window is on send a
/// prompt whose history is compacted (kept lines the newest, verbatim); off, the prompt is exactly the one built
/// from the history as sent.
#[test]
fn p_compact_09_chat_end_to_end() {
    let rt = rt();
    let fake = rt.block_on(Fake::start());
    let dir = tempfile::tempdir().unwrap();
    let on: Vec<Arc<Brain>> = WINDOWS.iter().map(|w| rt.block_on(async { brain(dir.path(), &fake.url, Some(*w)) })).collect();
    let off = rt.block_on(async { brain(dir.path(), &fake.url, None) });
    let strategy = (history(), "[a-z ]{1,40}", 0..WINDOWS.len(), 0u8..3, any::<bool>());
    let compacted = std::cell::Cell::new(0);
    runner_with("P-COMPACT-09 chat end to end", cases())
        .run(&strategy, |(history, text, w, kind, summary_fails)| {
            let request = ChatRequest { text: text.clone(), history: history.clone(), images: vec![] };
            for (brain, window) in [(&on[w], Some(WINDOWS[w])), (&off, None)] {
                fake.reset(Vec::new(), summary_fails, kind == 2);
                let answer = rt.block_on(async {
                    match kind {
                        0 => brain.chat(&request).await,
                        _ => brain.chat_turn(&request).await.0,
                    }
                });
                prop_assert!(matches!(answer, ChatAnswer::Reply(_)), "{:?}", answer);
                let sent = fake.sent();
                let asked: Vec<&J> = sent.iter().filter(|r| !is_summary_request(r)).collect();
                let summaries = sent.len() - asked.len();
                // the user message that carries the transcript: the plain prompt, or the tool loop's task
                let prompt_of = |r: &J| r["messages"].as_array().unwrap().iter().find(|m| m["role"] == "user").unwrap()["content"].as_str().unwrap().to_string();
                let build = |h: &[(Role, String)], tools: bool| if tools { chat::tool_prompt("Kai", h, &text, false) } else { chat::prompt("Kai", h, &text) };
                for r in &asked {
                    let tools = r.get("tools").is_some();
                    let got = prompt_of(r);
                    if window.is_none() || summaries == 0 {
                        prop_assert_eq!(&got, &build(&history, tools), "not compacted: the prompt as built from the history sent");
                        continue;
                    }
                    // compacted: one line with no speaker, then the newest items verbatim
                    let kept = (0..history.len()).rev().find(|&k| {
                        [format!("{SUMMARY_HEADING}\nwe fetched pages and found the answer"), format!("[Earlier conversation dropped: {k} turns]")]
                            .into_iter()
                            .any(|first| got == build(&std::iter::once((Role::Earlier, first)).chain(history[k..].iter().cloned()).collect::<Vec<_>>(), tools))
                    });
                    prop_assert!(kept.is_some(), "the prompt is a compacted history: {}", got);
                    prop_assert!(history.len() - kept.unwrap() >= 2);
                }
                if window.is_some() && summaries > 0 {
                    compacted.set(compacted.get() + 1);
                }
                if window.is_none() {
                    prop_assert_eq!(summaries, 0);
                }
            }
            Ok(())
        })
        .unwrap();
    eprintln!("[P-COMPACT-09 chat end to end] compacted {}", compacted.get());
    assert!(compacted.get() >= 10);
}

/// P-COMPACT-10: the real summary call (`summarise`) on the wire: `num_predict` 3,072 (half a smaller window),
/// `num_ctx` the window, the
/// instruction first; the model failing gives an error, never a panic.
#[test]
fn p_compact_10_summary_call() {
    let rt = rt();
    let fake = rt.block_on(Fake::start());
    let dir = tempfile::tempdir().unwrap();
    for window in WINDOWS {
        for fails in [false, true] {
            let brain = rt.block_on(async { brain(dir.path(), &fake.url, Some(window)) });
            fake.reset(Vec::new(), fails, false);
            let older = vec![rules::Turn::text("user", &"y".repeat(50_000))];
            let prompt = rules::summary_request_within(&older, rules::summary_room(window));
            let got = rt.block_on(noesis_brain_server::compact::summarise(&brain.llm, prompt));
            assert_eq!(got.is_err(), fails);
            let sent = fake.sent();
            let r = sent.iter().find(|r| is_summary_request(r)).unwrap();
            assert_eq!(r["options"]["num_predict"], json!(3072.min(window / 2)));
            assert_eq!(r["options"]["num_ctx"], json!(window));
            let content = r["messages"].as_array().unwrap().last().unwrap()["content"].as_str().unwrap();
            assert!(content.chars().count().div_ceil(4) <= window - 3072.min(window / 2));
        }
    }
}
