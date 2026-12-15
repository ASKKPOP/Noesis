//! Property tests for tool use on the wire (P-TOOLWIRE-01 … 03): generated replies, loop messages and
//! router outcomes, on the real client code. Seed `PBT_SEED` (printed), cases `PBT_CASES` (default 1000).

mod stub;

use noesis_brain::json::{Object, Value};
use noesis_brain_server::llm::{read_ollama_tools, to_ollama_messages, Adapter, Answer, Failure, Ollama, Options, Router, ToolSpec};
use proptest::prelude::*;
use proptest::test_runner::{Config, RngAlgorithm, TestRng, TestRunner};
use serde_json::json;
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

fn st(t: &str) -> Value {
    Value::Str(t.into())
}

fn ob(entries: Vec<(&str, Value)>) -> Value {
    Value::Object(entries.into_iter().map(|(k, v)| (k.to_string(), v)).collect())
}

#[derive(Debug, Clone)]
enum Args {
    Missing,
    Object(String),
    JsonText(String),
    Garbage(String),
    Empty,
}

fn answer(body: String) -> Answer {
    Answer { status: 200, reason: "OK".into(), headers: Default::default(), body: body.into_bytes() }
}

/// P-TOOLWIRE-01: whatever tool calls Ollama returns, the calls keep their order and get the ids
/// `call_1 … call_n`; an object input is kept, a JSON text is read, any other text or none is `{}`;
/// a missing name is ""; the stop reason is `tool_use` exactly when there are calls.
#[test]
fn p_toolwire_01_ollama_calls_are_read_in_order() {
    let args = prop_oneof![
        Just(Args::Missing), Just(Args::Empty),
        "[a-z]{0,6}".prop_map(Args::Object),
        "[a-z]{1,6}".prop_map(Args::JsonText),
        "[a-z ]{1,8}".prop_map(Args::Garbage),
    ];
    let call = (prop::option::of("[a-z_]{1,10}"), args);
    runner("P-TOOLWIRE-01")
        .run(&(prop::collection::vec(call, 0..6), "[a-z ]{0,12}"), |(calls, content)| {
            let raw: Vec<serde_json::Value> = calls
                .iter()
                .map(|(name, a)| {
                    let mut f = serde_json::Map::new();
                    if let Some(n) = name {
                        f.insert("name".into(), json!(n));
                    }
                    match a {
                        Args::Missing => {}
                        Args::Empty => { f.insert("arguments".into(), json!("")); }
                        Args::Object(v) => { f.insert("arguments".into(), json!({"q": v})); }
                        Args::JsonText(v) => { f.insert("arguments".into(), json!(json!({"q": v}).to_string())); }
                        Args::Garbage(v) => { f.insert("arguments".into(), json!(format!("{{{v}"))); }
                    }
                    json!({"function": f})
                })
                .collect();
            let body = json!({"message": {"content": content, "tool_calls": raw}}).to_string();
            let model = st("qwen3:4b");
            let r = read_ollama_tools(&answer(body), "http://x/api/chat", &model).unwrap();
            prop_assert_eq!(r.tool_calls.len(), calls.len());
            for (i, (c, (name, a))) in r.tool_calls.iter().zip(&calls).enumerate() {
                prop_assert_eq!(&c.id, &st(&format!("call_{}", i + 1)));
                prop_assert_eq!(&c.name, &st(name.as_deref().unwrap_or("")));
                let want = match a {
                    Args::Object(v) | Args::JsonText(v) => ob(vec![("q", st(v))]),
                    _ => Value::Object(Object::new()),
                };
                prop_assert_eq!(&c.input, &want);
            }
            prop_assert_eq!(r.stop_reason, st(if calls.is_empty() { "end_turn" } else { "tool_use" }));
            prop_assert_eq!(r.text, st(&content));
            Ok(())
        })
        .unwrap();
}

#[derive(Debug, Clone)]
enum B {
    Text(String),
    ToolUse(String),
    ToolResult(String),
    ToolResultList,
    Other,
}

fn block(b: &B) -> Value {
    match b {
        B::Text(t) => ob(vec![("type", st("text")), ("text", st(t))]),
        B::ToolUse(n) => ob(vec![("type", st("tool_use")), ("id", st("x")), ("name", st(n)), ("input", ob(vec![]))]),
        B::ToolResult(t) => ob(vec![("type", st("tool_result")), ("content", st(t))]),
        B::ToolResultList => ob(vec![("type", st("tool_result")), ("content", Value::List(vec![st("a"), Value::Int(1)]))]),
        B::Other => ob(vec![("type", st("image"))]),
    }
}

/// P-TOOLWIRE-02: the loop's messages in Ollama's shape: a non-empty system prompt first, once; a text
/// message stays one message; an assistant's blocks become one message with its text joined and its
/// tool uses as calls; a user's blocks become one message per text or tool result (a tool result's
/// content as Python's `str()`), and nothing for any other block.
#[test]
fn p_toolwire_02_messages_in_ollamas_shape() {
    let b = prop_oneof![
        "[a-z]{0,5}".prop_map(B::Text), "[a-z]{1,5}".prop_map(B::ToolUse), "[a-z]{0,5}".prop_map(B::ToolResult),
        Just(B::ToolResultList), Just(B::Other),
    ];
    let msg = prop_oneof![
        "[a-z]{0,5}".prop_map(|t| (0u8, vec![B::Text(t)])),
        prop::collection::vec(b.clone(), 0..4).prop_map(|bs| (1u8, bs)),
        prop::collection::vec(b, 0..4).prop_map(|bs| (2u8, bs)),
    ];
    runner("P-TOOLWIRE-02")
        .run(&(prop::option::of("[a-z ]{0,6}"), prop::collection::vec(msg, 0..6)), |(system, msgs)| {
            let loop_msgs: Vec<Value> = msgs
                .iter()
                .map(|(kind, bs)| match (kind, &bs[..]) {
                    (0, [B::Text(t)]) => ob(vec![("role", st("user")), ("content", st(t))]),
                    (1, _) => ob(vec![("role", st("assistant")), ("content", Value::List(bs.iter().map(block).collect()))]),
                    _ => ob(vec![("role", st("user")), ("content", Value::List(bs.iter().map(block).collect()))]),
                })
                .collect();
            let out = to_ollama_messages(&Value::List(loop_msgs), system.as_deref()).unwrap();
            let mut want: Vec<Value> = Vec::new();
            if let Some(sys) = system.as_deref().filter(|s| !s.is_empty()) {
                want.push(ob(vec![("role", st("system")), ("content", st(sys))]));
            }
            for (kind, bs) in &msgs {
                match kind {
                    0 => if let [B::Text(t)] = &bs[..] { want.push(ob(vec![("role", st("user")), ("content", st(t))])) },
                    1 => {
                        let text: String = bs.iter().filter_map(|b| if let B::Text(t) = b { Some(t.as_str()) } else { None }).collect();
                        let calls = bs.iter().filter_map(|b| if let B::ToolUse(n) = b {
                            Some(ob(vec![("function", ob(vec![("name", st(n)), ("arguments", ob(vec![]))]))]))
                        } else { None }).collect();
                        want.push(ob(vec![("role", st("assistant")), ("content", st(&text)), ("tool_calls", Value::List(calls))]));
                    }
                    _ => for b in bs {
                        match b {
                            B::Text(t) => want.push(ob(vec![("role", st("user")), ("content", st(t))])),
                            B::ToolResult(t) => want.push(ob(vec![("role", st("tool")), ("content", st(t))])),
                            B::ToolResultList => want.push(ob(vec![("role", st("tool")), ("content", st("['a', 1]"))])),
                            _ => {}
                        }
                    },
                }
            }
            prop_assert_eq!(out, want);
            Ok(())
        })
        .unwrap();
}

#[derive(Debug, Clone, Copy, PartialEq)]
enum Outcome3 {
    Down,
    Answer,
    Error,
    Crash,
}

/// P-TOOLWIRE-03: the router tries the primary model, then the large one: one that is not up is passed
/// over, an error is passed over, the first answer is returned, a crash ends the call and is not
/// retried; with no answer it names the last error.
#[test]
fn p_toolwire_03_the_router_order() {
    let rt = tokio::runtime::Builder::new_multi_thread().worker_threads(2).enable_all().build().unwrap();
    let o = prop_oneof![Just(Outcome3::Down), Just(Outcome3::Answer), Just(Outcome3::Error), Just(Outcome3::Crash)];
    runner("P-TOOLWIRE-03")
        .run(&(o.clone(), o), |(primary, large)| {
            rt.block_on(async {
                let tags_ok = json!({"status": 200, "body": "{\"models\": []}"});
                let tags: Vec<_> = [primary, large].iter().map(|x| if *x == Outcome3::Down { json!({"status": 500, "body": ""}) } else { tags_ok.clone() }).collect();
                let reply = |x: Outcome3, i: usize| match x {
                    Outcome3::Answer => json!({"status": 200, "body": json!({"message": {"content": format!("answer {i}")}}).to_string()}),
                    Outcome3::Error => json!({"status": 500, "body": "boom"}),
                    _ => json!({"status": 200, "body": "not json"}),
                };
                let mut chats = Vec::new();
                for (i, x) in [primary, large].into_iter().enumerate() {
                    if x != Outcome3::Down {
                        chats.push(reply(x, i));
                    }
                }
                chats.push(json!({"status": 404, "body": "unused"}));
                let stub = Stub::start(&json!({"GET /api/tags": tags, "POST /api/chat": chats})).await;
                let tier = || Adapter::Ollama(Ollama::new(st("qwen3:4b"), &stub.url).unwrap());
                let router = Router { usage: Default::default(), small: tier(), primary: tier(), large: tier() };
                let first = Value::List(vec![ob(vec![("role", st("user")), ("content", st("hi"))])]);
                let spec = ToolSpec { name: "t".into(), description: "d".into(), input_schema: ob(vec![]) };
                let got = router.generate_with_tools(&first, &[spec], &Options::default()).await;
                // the reference: the first that is up and does not fail with an error decides
                let mut want: Result<String, &str> = Err("none");
                for (i, x) in [primary, large].into_iter().enumerate() {
                    match x {
                        Outcome3::Down => {}
                        Outcome3::Error => want = Err("error"),
                        Outcome3::Answer => { want = Ok(format!("answer {i}")); break }
                        Outcome3::Crash => { want = Err("crash"); break }
                    }
                }
                match (&got, want) {
                    (Ok(r), Ok(text)) => prop_assert_eq!(&r.text, &st(&text)),
                    (Err(Failure::Crash(_)), Err("crash")) => {}
                    (Err(Failure::Llm(e)), Err(kind)) => {
                        prop_assert!(e.starts_with("[router] no tool-capable provider available. Last error: "));
                        prop_assert_eq!(e.ends_with("None"), kind == "none", "{}", e);
                    }
                    (got, want) => prop_assert!(false, "{:?} vs {:?}", got, want),
                }
                Ok(())
            })
        })
        .unwrap();
}
