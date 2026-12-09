//! P-CHATPLAN-01/02 on the Rust Brain's real `chat_turn_with`, tool loop and `plan_set`, over
//! generated turns: on /local/chat or the stream, each round any mix of plan_set (valid, almost valid
//! and junk inputs), another own tool and ask_owner.
//!
//! - 01: plan_set takes exactly 1-10 steps, each a non-blank text of at most 80 characters and a state
//!   todo/doing/done; what it takes becomes one `plan` event with those steps in order (text stripped,
//!   text and state only); what it refuses shows nothing.
//! - 02: plan_set is offered only on a stream; a `plan` event stands only between that call's
//!   tool_start and tool_end; the system prompt names plan_set only then.
//!
//! Same rules as verification/tla/ChatStream.tla, verification/lean/Verification/ChatPlan.lean and
//! brain/test/test_chat_plan_properties.py. Seed `PBT_SEED` (printed), cases `PBT_CASES` (1000).

mod stub;

use std::sync::{Arc, Mutex};

use noesis_brain::json::{dumps_python, Value};
use noesis_brain_server::brain::{Brain, LlmSettings, Provider, Settings};
use noesis_brain_server::chat::ChatRequest;
use proptest::prelude::*;
use proptest::test_runner::{Config, RngAlgorithm, TestRng, TestRunner};
use serde_json::{json, Value as J};
use stub::Stub;

fn runner(name: &str) -> TestRunner {
    let seed: u64 = std::env::var("PBT_SEED").ok().and_then(|s| s.parse().ok()).unwrap_or(20261205);
    let cases: u32 = std::env::var("PBT_CASES").ok().and_then(|s| s.parse().ok()).unwrap_or(1000);
    eprintln!("[{name}] PBT_SEED={seed} PBT_CASES={cases}");
    let mut bytes = [0u8; 32];
    bytes[..8].copy_from_slice(&seed.to_le_bytes());
    TestRunner::new_with_rng(Config { cases, failure_persistence: None, ..Config::default() }, TestRng::from_seed(RngAlgorithm::ChaCha, &bytes))
}

fn text() -> impl Strategy<Value = J> {
    prop_oneof![
        3 => "\\PC{0,12}".prop_map(J::from),
        1 => prop::sample::select(vec!["".to_string(), " ".into(), "  Look  ".into(), "x".repeat(80), "x".repeat(81), format!(" {}", "x".repeat(79)), "\u{2603}".repeat(80), "\u{1f600}".repeat(81)]).prop_map(J::from),
        1 => prop_oneof![any::<i32>().prop_map(J::from), Just(J::Null)],
    ]
}

fn state() -> impl Strategy<Value = J> {
    prop_oneof![
        3 => prop::sample::select(vec!["todo", "doing", "done"]).prop_map(J::from),
        1 => prop::sample::select(vec![json!(""), json!("Done"), json!("waiting"), J::Null, json!(1)]),
    ]
}

fn step() -> impl Strategy<Value = J> {
    prop_oneof![
        6 => (text(), state(), any::<bool>()).prop_map(|(t, s, extra)| if extra { json!({"text": t, "state": s, "extra": 1}) } else { json!({"text": t, "state": s}) }),
        1 => prop::sample::select(vec![json!({"text": "a"}), json!("a"), J::Null]),
    ]
}

fn good() -> impl Strategy<Value = J> {
    ("[a-zA-Z\u{e9}][a-zA-Z \u{2603}]{0,19}", prop::sample::select(vec!["todo", "doing", "done"])).prop_map(|(t, s)| json!({"text": t, "state": s}))
}

// one step at an edge among good ones, so a loosened limit has nothing else to be refused for
fn near() -> impl Strategy<Value = J> {
    let edge = prop::sample::select(vec![
        json!({"text": "x".repeat(80), "state": "todo"}),
        json!({"text": "x".repeat(81), "state": "todo"}),
        json!({"text": format!(" {}", "x".repeat(79)), "state": "done"}),
        json!({"text": "\u{1f600}".repeat(80), "state": "doing"}),
        json!({"text": " ", "state": "done"}),
        json!({"text": "a", "state": "Done"}),
    ]);
    (prop::collection::vec(good(), 0..11), edge, 0usize..11).prop_map(|(mut s, e, at)| {
        s.insert(at.min(s.len()), e);
        json!({"steps": s})
    })
}

fn plan_input() -> impl Strategy<Value = J> {
    prop_oneof![
        3 => near(),
        3 => prop::collection::vec(good(), 1..11).prop_map(|s| json!({"steps": s})),
        3 => prop::collection::vec(step(), 0..13).prop_map(|s| json!({"steps": s})),
        1 => prop::sample::select(vec![json!({}), json!({"steps": "a"}), json!({"steps": vec![json!({"text": "a", "state": "done"}); 11]})]),
    ]
}

fn call() -> impl Strategy<Value = (String, J)> {
    prop_oneof![
        4 => plan_input().prop_map(|i| ("plan_set".to_string(), i)),
        1 => Just(("goals_list".to_string(), json!({}))),
        1 => Just(("ask_owner".to_string(), json!({"question": "Which?", "choices": ["a", "b"]}))),
    ]
}

/// The property, said on its own: what a taken list shows, or None for a refusal.
fn expected(input: &J) -> Option<J> {
    let steps = input.get("steps")?.as_array()?;
    if !(1..=10).contains(&steps.len()) {
        return None;
    }
    steps
        .iter()
        .map(|s| {
            let (text, state) = (s.as_object()?.get("text")?.as_str()?, s.get("state")?.as_str()?);
            let stripped = noesis_brain::pytext::strip(text);
            (!stripped.is_empty() && text.chars().count() <= 80 && ["todo", "doing", "done"].contains(&state)).then(|| json!({"text": stripped, "state": state}))
        })
        .collect::<Option<Vec<J>>>()
        .map(J::Array)
}

fn script(rounds: &[Vec<(String, J)>]) -> J {
    let mut replies: Vec<J> = rounds
        .iter()
        .map(|r| {
            let calls: Vec<J> = r.iter().map(|(n, a)| json!({"function": {"name": n, "arguments": a}})).collect();
            json!({"status": 200, "body": json!({"model": "qwen3:4b", "message": {"role": "assistant", "content": "", "tool_calls": calls}, "done": true}).to_string()})
        })
        .collect();
    replies.push(json!({"status": 200, "body": json!({"model": "qwen3:4b", "message": {"role": "assistant", "content": "ok"}, "done": true}).to_string()}));
    json!({"GET /api/tags": [{"status": 200, "body": "{\"models\": [{\"name\": \"qwen3:4b\"}]}"}], "POST /api/chat": replies})
}

#[test]
fn p_chatplan_01_02_the_step_list() {
    let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
    let (taken, refused) = (Mutex::new(0usize), Mutex::new(0usize));
    let cases = (prop::collection::vec(prop::collection::vec(call(), 1..4), 1..5), any::<bool>(), prop::option::of(0usize..9));
    runner("P-CHATPLAN rust")
        .run(&cases, |(rounds, streamed, stop_after)| {
            rt.block_on(async {
                let stub = Stub::start(&script(&rounds)).await;
                let brain = Arc::new(
                    Brain::open(&Settings {
                        yaml: "identity: {name: June}\n".into(),
                        did: "did:noesis:nous:june".into(),
                        grid_name: "genesis".into(),
                        location: "Agora Central".into(),
                        data_dir: None,
                        llm: LlmSettings { provider: Provider::Ollama { host: stub.url.clone() }, model: "qwen3:4b".into() },
                    })
                    .unwrap(),
                );
                let events: Arc<Mutex<Vec<J>>> = Arc::default();
                let sink: Option<Arc<dyn Fn(Value) + Send + Sync>> = streamed.then(|| {
                    let (events, brain) = (events.clone(), brain.clone());
                    Arc::new(move |e: Value| {
                        let mut seen = events.lock().unwrap();
                        seen.push(serde_json::from_str(&dumps_python(&e)).unwrap());
                        if stop_after == Some(seen.len()) {
                            brain.chat_stop.store(true, std::sync::atomic::Ordering::SeqCst);
                        }
                    }) as Arc<dyn Fn(Value) + Send + Sync>
                });
                let (_answer, actions) = brain.chat_turn_with(&ChatRequest { text: "hi".into(), history: vec![], images: vec![] }, sink).await;
                let events = events.lock().unwrap().clone();

                // 02: offered only on a stream, every round; the prompt speaks of it only then
                for r in stub.sent().iter().filter(|r| r["path"] == "/api/chat") {
                    let body: J = serde_json::from_str(r["body"].as_str().unwrap()).unwrap();
                    prop_assert_eq!(body["tools"].as_array().unwrap().iter().any(|t| t["function"]["name"] == "plan_set"), streamed);
                    let system = body["messages"][0]["content"].as_str().unwrap();
                    prop_assert_eq!(system.contains("plan_set"), streamed);
                    prop_assert!(system.contains("short recap"));
                }
                if !streamed {
                    prop_assert!(events.is_empty());
                    return Ok(());
                }
                // 01 and 02: walk the stream beside the calls the model made, in order
                let calls: Vec<&(String, J)> = rounds.iter().flatten().collect();
                let (mut k, mut i) = (0, 0);
                while i < events.len() {
                    prop_assert!(events[i]["type"] != "plan", "a plan outside a call");
                    if events[i]["type"] != "tool_start" {
                        i += 1;
                        continue;
                    }
                    let (name, input) = calls[k];
                    prop_assert_eq!(&events[i]["tool"], &json!(name));
                    let mut inside = Vec::new();
                    i += 1;
                    while events[i]["type"] != "tool_end" {
                        inside.push(events[i].clone());
                        i += 1;
                    }
                    if name == "plan_set" {
                        let want = expected(input);
                        *(if want.is_some() { &taken } else { &refused }).lock().unwrap() += 1;
                        prop_assert_eq!(&events[i]["error"], &json!(want.is_none()));
                        let want: Vec<J> = want.into_iter().map(|s| json!({"type": "plan", "steps": s})).collect();
                        prop_assert_eq!(inside, want, "{}", input);
                    } else {
                        prop_assert!(inside.iter().all(|x| x["type"] != "plan"));
                    }
                    k += 1;
                    i += 1;
                }
                prop_assert_eq!(k, actions.len());
                Ok(())
            })
        })
        .unwrap();
    let (taken, refused) = (taken.into_inner().unwrap(), refused.into_inner().unwrap());
    eprintln!("[P-CHATPLAN rust] lists taken {taken}, refused {refused}");
    assert!(taken > 0 && refused > 0);
}
