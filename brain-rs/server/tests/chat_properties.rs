//! Property tests for the Rust Brain's chat, local-AI routes and model clients, on the real
//! code (port piece P1 step 2). P-LOCALCHAT-01 … P-LOCALCHAT-05 and P-CLAUDETEMP-01 for the
//! Rust client; P-LOCALCHAT-06 (same answers as the Python Brain) is the differential test
//! `brain/test/test_local_http_properties.py`.
//!
//! The model server is a scripted stand-in (I/O only, V-6); everything else is the real code.
//! Seed: `PBT_SEED` repeats a run (it is printed either way). Cases: `PBT_CASES` (default 1000).

mod stub;

use std::sync::Arc;

use axum::body::Body;
use axum::http::Request;
use http_body_util::BodyExt;
use noesis_brain::json::{dumps_python, Value};
use noesis_brain::pytext::strip;
use noesis_brain::thymos::ThymosTracker;
use noesis_brain_server::brain::{Brain, LlmSettings, Provider, Settings};
use noesis_brain_server::chat::{self, read_request, Role, CHAT_HISTORY_MAX, CHAT_TEXT_MAX, TRIGGER_INTENSITY};
use noesis_brain_server::http::{router, App};
use noesis_brain_server::transcribe::Cohere;
use noesis_brain_server::llm::{Adapter, Claude, Failure, Ollama, Options, Router};
use proptest::prelude::*;
use proptest::test_runner::{Config, RngAlgorithm, TestRng, TestRunner};
use rusqlite::Connection;
use serde_json::{json, Value as J};
use stub::Stub;
use tower::ServiceExt;

const SECRET: &str = "chat-secret-5d2b";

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

fn rt() -> tokio::runtime::Runtime {
    tokio::runtime::Builder::new_multi_thread().worker_threads(2).enable_all().build().unwrap()
}

const KAI: &str = "identity: {name: Kai, archetype: The Listener}\n\
thymos:\n  baseline_mood: calm\n  emotional_intensity: high\n  triggers:\n    joy: [garden, Sun]\n    fear: [storm]\n    anger: [unfair]\n";

fn tags_ok() -> J {
    json!({"status": 200, "headers": {"Content-Type": "application/json"}, "body": "{\"models\": [{\"name\": \"qwen3:4b\"}]}"})
}

fn reply(text: &str) -> J {
    json!({"status": 200, "headers": {"Content-Type": "application/json"},
           "body": serde_json::to_string(&json!({"message": {"role": "assistant", "content": text}})).unwrap()})
}

fn raw(status: u16, body: &str) -> J {
    json!({"status": status, "headers": {"Content-Type": "text/plain"}, "body": body})
}

/// One Brain over a fresh data folder, asking the stub.
fn brain(dir: &std::path::Path, stub: &Stub) -> Arc<App> {
    let brain = Brain::open(&Settings {
        yaml: KAI.into(),
        did: "did:noesis:nous:kai".into(),
        grid_name: "genesis".into(),
        location: "Agora Central".into(),
        data_dir: Some(dir.to_path_buf()),
        llm: LlmSettings { provider: Provider::Ollama { host: stub.url.clone() }, model: "qwen3:4b".into() },
    })
    .unwrap();
    Arc::new(App { brain: Arc::new(brain), secret: SECRET.into(), streaming: Default::default(), cohere: Cohere::from_env(&|_| None) })
}

async fn ask(app: &Arc<App>, method: &str, path: &str, secret: Option<&str>, body: Option<Vec<u8>>) -> (u16, Option<String>, String) {
    let mut b = Request::builder().method(method).uri(path);
    if let Some(s) = secret {
        b = b.header("X-Brain-Secret", s);
    }
    let body = match body {
        Some(bytes) => {
            b = b.header("Content-Type", "application/json").header("Content-Length", bytes.len());
            Body::from(bytes)
        }
        None => Body::empty(),
    };
    let res = router(app.clone()).oneshot(b.body(body).unwrap()).await.unwrap();
    let status = res.status().as_u16();
    let allow = res.headers().get("allow").map(|v| v.to_str().unwrap().to_string());
    let text = String::from_utf8(res.into_body().collect().await.unwrap().to_bytes().to_vec()).unwrap();
    (status, allow, text)
}

fn memories(dir: &std::path::Path) -> Vec<(String, String, f64, String, String, i64)> {
    let conn = Connection::open(dir.join("nous.db")).unwrap();
    let mut stmt = conn.prepare("SELECT memory_type, content, importance, source_did, location, tick FROM memories ORDER BY id").unwrap();
    stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?))).unwrap().map(Result::unwrap).collect()
}

fn mood(app: &App) -> Vec<f64> {
    app.brain.thymos.lock().unwrap().intensities.to_vec()
}

fn secrets() -> impl Strategy<Value = Option<String>> {
    prop_oneof![
        4 => Just(Some(SECRET.to_string())),
        1 => Just(None),
        1 => Just(Some(format!("{SECRET}x"))),
        1 => Just(Some(SECRET[1..].to_string())),
        1 => Just(Some(String::new())),
        1 => "[ -~]{0,20}".prop_map(Some),
    ]
}

/// P-LOCALCHAT-01: the method, then the secret, are checked before anything else; a refused
/// request never reaches the model server and changes neither mood nor memories.
#[test]
fn p_localchat_01_gate_before_the_model() {
    let rt = rt();
    let tmp = tempfile::tempdir().unwrap();
    let stub = rt.block_on(Stub::start(&json!({"GET /api/tags": [tags_ok()], "POST /api/chat": [reply("I hear you.")]})));
    let app = brain(tmp.path(), &stub);
    let routes = prop_oneof![Just("/local/chat"), Just("/local-ai/models"), Just("/local-ai/status")];
    let methods = prop_oneof![Just("GET"), Just("HEAD"), Just("POST"), Just("PUT"), Just("DELETE"), Just("PATCH")];
    // A text the checks accept (P-LOCALCHAT-03 covers the rest). Regression, PBT_SEED=20261202:
    // the old generator `[a-z ]{1,12}` gave " ", rightly refused with 400.
    let text = prop_oneof![Just("The storm in the garden".to_string()), Just("a ".to_string()), "[a-z][a-z ]{0,11}"];
    runner("P-LOCALCHAT-01")
        .run(&(routes, methods, secrets(), text), |(route, method, secret, text)| {
            stub.set_script(&json!({"GET /api/tags": [tags_ok()], "POST /api/chat": [reply("I hear you.")]}));
            let before = (mood(&app), memories(tmp.path()).len());
            let body = (route == "/local/chat").then(|| serde_json::to_vec(&json!({"text": text})).unwrap());
            let (status, allow, answer) = rt.block_on(ask(&app, method, route, secret.as_deref(), body));
            let right_secret = secret.as_deref().is_some_and(|s| s.trim_matches([' ', '\t']) == SECRET);
            let method_ok = if route == "/local/chat" { method == "POST" } else { method == "GET" || method == "HEAD" };
            if !method_ok {
                prop_assert_eq!(status, 405);
                prop_assert_eq!(allow.as_deref(), Some(if route == "/local/chat" { "POST" } else { "GET,HEAD" }));
            } else if !right_secret {
                prop_assert_eq!(status, 401);
                prop_assert_eq!(answer, if method == "HEAD" { "" } else { "401: Unauthorized" });
            } else {
                prop_assert_eq!(status, 200, "{} {}", method, route);
            }
            if status == 405 || status == 401 {
                prop_assert!(stub.sent().is_empty(), "the model server was asked: {:?}", stub.sent());
                prop_assert_eq!((mood(&app), memories(tmp.path()).len()), before);
            }
            Ok(())
        })
        .unwrap();
}

/// A text value for a chat message or a history turn.
fn message_text() -> impl Strategy<Value = String> {
    prop_oneof![
        6 => "[ a-zA-Z_\u{e9}\u{1F331}\u{3000}\t\n]{0,16}",
        1 => Just("__skill".to_string()),
        1 => Just("  __x  ".to_string()),
        1 => prop_oneof![Just(3999usize), Just(4000), Just(4001), Just(5000)].prop_map(|n| "x".repeat(n)),
        1 => Just(" \u{3000}\t".to_string()),
    ]
}

fn history_item() -> impl Strategy<Value = J> {
    prop_oneof![
        20 => (prop_oneof![Just("human"), Just("nous")], message_text()).prop_map(|(r, t)| json!({"role": r, "text": t})),
        1 => Just(json!({"role": "robot", "text": "x"})),
        1 => Just(json!({"role": "human"})),
        1 => Just(json!({"role": "nous", "text": 5})),
        1 => Just(json!(null)),
        1 => Just(json!("human")),
    ]
}

fn body_value() -> impl Strategy<Value = J> {
    let text = prop_oneof![8 => message_text().prop_map(J::String), 1 => Just(json!(5)), 1 => Just(json!(null)), 1 => Just(json!(["hi"]))];
    let history = prop_oneof![
        3 => Just(None),
        1 => Just(Some(json!(null))),
        8 => proptest::collection::vec(history_item(), 0..30).prop_map(|v| Some(J::Array(v))),
        1 => Just(Some(json!("nope"))),
        1 => Just(Some(json!({"role": "human"}))),
    ];
    (proptest::option::weighted(0.95, text), history).prop_map(|(text, history)| {
        let mut body = serde_json::Map::new();
        if let Some(t) = text {
            body.insert("text".into(), t);
        }
        if let Some(h) = history {
            body.insert("history".into(), h);
        }
        J::Object(body)
    })
}

/// P-LOCALCHAT-03: what `read_request` accepts, and the history the model is shown.
#[test]
fn p_localchat_03_request_checks_and_history() {
    runner("P-LOCALCHAT-03")
        .run(&body_value(), |body| {
            let bytes = serde_json::to_vec(&body).unwrap();
            let raw_text = body.get("text");
            let got = read_request(&bytes);
            let text_ok = matches!(raw_text, Some(J::String(t)) if {
                let s = strip(t);
                !s.is_empty() && s.chars().count() <= CHAT_TEXT_MAX && !s.starts_with("__")
            });
            match &got {
                Ok(req) => {
                    let J::String(t) = raw_text.unwrap() else { unreachable!() };
                    prop_assert!(text_ok);
                    prop_assert_eq!(&req.text, strip(t));
                    let n = req.text.chars().count();
                    prop_assert!((1..=CHAT_TEXT_MAX).contains(&n) && !req.text.starts_with("__"));
                    prop_assert!(req.history.len() <= CHAT_HISTORY_MAX);
                    let given: Vec<(Role, String)> = match body.get("history") {
                        Some(J::Array(items)) => items
                            .iter()
                            .map(|i| (if i["role"] == "human" { Role::Human } else { Role::Nous }, i["text"].as_str().unwrap().to_string()))
                            .collect(),
                        _ => Vec::new(),
                    };
                    // the last ones, in their order
                    prop_assert_eq!(&req.history[..], &given[given.len() - req.history.len()..]);
                    prop_assert_eq!(req.history.len(), given.len().min(CHAT_HISTORY_MAX));
                    let prompt = chat::prompt("Kai", &req.history, &req.text);
                    let tail = format!("\n\nReply to their last message in character as Kai. {}\n\n{}", chat::REPLY_STYLE, chat::VISUAL_REPLY_NOTE);
                    let head = "Your human is talking with you privately, on their own machine. The conversation so far:\n\n";
                    prop_assert!(prompt.starts_with(head) && prompt.ends_with(&tail));
                    let middle = format!("Your human: {}", req.text);
                    prop_assert!(prompt[..prompt.len() - tail.len()].ends_with(&middle));
                }
                Err(why) => {
                    let allowed = [
                        chat::TEXT_REQUIRED.to_string(),
                        chat::text_too_long(),
                        "text may not start with '__'".to_string(),
                        chat::HISTORY_NOT_LIST.to_string(),
                        chat::HISTORY_ITEM.to_string(),
                    ];
                    prop_assert!(allowed.contains(why), "{}", why);
                    if text_ok {
                        prop_assert!(why == chat::HISTORY_NOT_LIST || why == chat::HISTORY_ITEM, "{}", why);
                    }
                }
            }
            Ok(())
        })
        .unwrap();
}

/// How one tier's model behaves in a router case.
#[derive(Debug, Clone)]
enum Tier {
    Down,
    Reply(String),
    Status(u16),
    Garbage,
}

fn tier() -> impl Strategy<Value = Tier> {
    prop_oneof![
        Just(Tier::Down),
        "[a-z ]{0,8}".prop_map(Tier::Reply),
        prop_oneof![Just(400u16), Just(404), Just(500), Just(503)].prop_map(Tier::Status),
        Just(Tier::Garbage),
    ]
}

fn tier_script(t: &Tier) -> J {
    match t {
        Tier::Down => json!({"GET /api/tags": [raw(500, "")]}),
        Tier::Reply(text) => json!({"GET /api/tags": [tags_ok()], "POST /api/chat": [reply(text)]}),
        Tier::Status(s) => json!({"GET /api/tags": [tags_ok()], "POST /api/chat": [raw(*s, "no")]}),
        Tier::Garbage => json!({"GET /api/tags": [tags_ok()], "POST /api/chat": [raw(200, "<html>")]}),
    }
}

/// P-LOCALCHAT-04: the primary model, then the large one; the router's answer is the first
/// reply, a crash ends the call, and the error names the last `LLMError` (or `None`).
#[test]
fn p_localchat_04_router_order() {
    let rt = rt();
    let (primary, large) = rt.block_on(async { (Stub::start(&json!({})).await, Stub::start(&json!({})).await) });
    let model = || Value::Str("qwen3:4b".into());
    let router = Router {
        usage: Default::default(),
        small: Adapter::Ollama(Ollama::new(model(), &primary.url).unwrap()),
        primary: Adapter::Ollama(Ollama::new(model(), &primary.url).unwrap()),
        large: Adapter::Ollama(Ollama::new(model(), &large.url).unwrap()),
    };
    runner("P-LOCALCHAT-04 router")
        .run(&(tier(), tier()), |(p, l)| {
            primary.set_script(&tier_script(&p));
            large.set_script(&tier_script(&l));
            let got = rt.block_on(router.generate("hi", &Options::default()));
            let error = |s: u16, url: &str| {
                let class = if s >= 500 { "Server error" } else { "Client error" };
                let reason = axum::http::StatusCode::from_u16(s).unwrap().canonical_reason().unwrap();
                format!("[ollama] HTTP error: {class} '{s} {reason}' for url '{url}/api/chat'\nFor more information check: https://developer.mozilla.org/en-US/docs/Web/HTTP/Status/{s}")
            };
            // The reference: walk the tiers in order.
            let mut last: Option<String> = None;
            let mut expected = None;
            let mut large_asked = false;
            for (n, (t, url)) in [(&p, &primary.url), (&l, &large.url)].into_iter().enumerate() {
                large_asked |= n == 1;
                match t {
                    Tier::Down => continue,
                    Tier::Reply(text) => {
                        expected = Some(Ok(text.clone()));
                        break;
                    }
                    Tier::Status(s) => last = Some(error(*s, url)),
                    Tier::Garbage => {
                        expected = Some(Err(Failure::Crash("JSONDecodeError")));
                        break;
                    }
                }
            }
            let expected = expected.unwrap_or_else(|| {
                Err(Failure::Llm(format!(
                    "[router] All providers exhausted for tier=primary. Last error: {}",
                    last.as_deref().unwrap_or("None")
                )))
            });
            let got = got.map(|r| match r.text {
                Value::Str(t) => t,
                other => panic!("{other:?}"),
            });
            prop_assert_eq!(got, expected);
            prop_assert_eq!(!large.sent().is_empty(), large_asked, "large asked: {:?}", (&p, &l));
            prop_assert!(primary.sent().len() <= 2 && large.sent().len() <= 2);
            Ok(())
        })
        .unwrap();
}

/// One reply of the Messages API in a Claude case.
#[derive(Debug, Clone)]
enum Api {
    Ok,
    RefuseTemperature,
    Status(u16, Option<bool>),
}

fn api() -> impl Strategy<Value = Api> {
    prop_oneof![
        2 => Just(Api::Ok),
        2 => Just(Api::RefuseTemperature),
        3 => (prop_oneof![Just(400u16), Just(401), Just(408), Just(409), Just(429), Just(500), Just(529)],
              proptest::option::of(any::<bool>())).prop_map(|(s, r)| Api::Status(s, r)),
    ]
}

fn api_reply(a: &Api) -> J {
    let fast = json!({"Content-Type": "application/json", "retry-after-ms": "1"});
    match a {
        Api::Ok => json!({"status": 200, "headers": fast, "body": "{\"content\": [{\"type\": \"text\", \"text\": \"ok\"}]}"}),
        Api::RefuseTemperature => json!({"status": 400, "headers": fast,
            "body": "{\"type\": \"error\", \"error\": {\"message\": \"`temperature` is deprecated for this model.\"}}"}),
        Api::Status(s, retry) => {
            let mut h = fast.clone();
            if let Some(r) = retry {
                h["x-should-retry"] = json!(if *r { "true" } else { "false" });
            }
            json!({"status": s, "headers": h, "body": "{\"error\": \"x\"}"})
        }
    }
}

/// The SDK and `ClaudeAdapter` as a reference: how many sends a `generate` makes, and whether
/// it ends with a reply, over a fixed list of replies used in order (the last one repeats).
fn reference_generate(replies: &[Api], next: &mut usize, omit: &mut bool) -> (usize, bool) {
    let mut create = |with_temperature: bool| -> (usize, Result<(), bool>) {
        for attempt in 0..3 {
            let r = &replies[(*next).min(replies.len() - 1)];
            *next += 1;
            match r {
                Api::Ok => return (attempt + 1, Ok(())),
                Api::RefuseTemperature => return (attempt + 1, Err(with_temperature)),
                Api::Status(s, retry) => {
                    let again = retry.unwrap_or(matches!(s, 408 | 409 | 429) || *s >= 500);
                    if !again || attempt == 2 {
                        return (attempt + 1, Err(false));
                    }
                }
            }
        }
        unreachable!()
    };
    let with_temperature = !*omit;
    let (n1, first) = create(with_temperature);
    match first {
        Ok(()) => (n1, true),
        Err(true) => {
            *omit = true;
            let (n2, second) = create(false);
            (n1 + n2, second.is_ok())
        }
        Err(false) => (n1, false),
    }
}

/// P-LOCALCHAT-04 / P-CLAUDETEMP-01 for the Rust client: each call is sent as the SDK sends it
/// (at most three times, retried only when it should be); a model that takes `temperature`
/// always gets it; one that refuses it is asked once more without it and never sent it again.
#[test]
fn p_localchat_04_claude_retries_and_temperature() {
    let rt = rt();
    let stub = rt.block_on(Stub::start(&json!({})));
    runner("P-LOCALCHAT-04 claude")
        .run(&(proptest::collection::vec(api(), 1..10), 1usize..4), |(replies, calls)| {
            stub.set_script(&json!({"POST /v1/messages": replies.iter().map(api_reply).collect::<Vec<_>>()}));
            let client = Claude::new(Value::Str("claude-x".into()), "k", Some(&stub.url)).unwrap();
            let (mut next, mut omit) = (0, false);
            let mut seen = 0;
            for call in 0..calls {
                let omit_before = omit;
                let (sends, answered) = reference_generate(&replies, &mut next, &mut omit);
                let got = rt.block_on(client.generate("hi", &Options::default()));
                prop_assert_eq!(got.is_ok(), answered, "call {}: {:?}", call, got);
                let sent = stub.sent();
                prop_assert_eq!(sent.len() - seen, sends, "call {}: sends", call);
                for (i, req) in sent[seen..].iter().enumerate() {
                    let with_temperature = req["body"].as_str().unwrap().contains("\"temperature\"");
                    // before a refusal every send carries it; after one, none does
                    let refused_in_this_call = omit && !omit_before;
                    let expected = !omit_before && !(refused_in_this_call && i >= first_create_sends(&replies, seen));
                    prop_assert_eq!(with_temperature, expected, "call {} send {}", call, i);
                }
                seen = sent.len();
            }
            Ok(())
        })
        .unwrap();
}

/// How many sends the first create of a call made, starting at reply `start`.
fn first_create_sends(replies: &[Api], start: usize) -> usize {
    for attempt in 0..3 {
        match &replies[(start + attempt).min(replies.len() - 1)] {
            Api::Ok | Api::RefuseTemperature => return attempt + 1,
            Api::Status(s, retry) => {
                if !retry.unwrap_or(matches!(s, 408 | 409 | 429) || *s >= 500) || attempt == 2 {
                    return attempt + 1;
                }
            }
        }
    }
    unreachable!()
}

/// One step of a conversation.
#[derive(Debug, Clone)]
enum Step {
    Chat { body: J, secret_ok: bool, mode: Mode },
    State,
}

#[derive(Debug, Clone)]
enum Mode {
    Says(String),
    Fails,
    FailsThenSays(String),
    Down,
    Unreadable,
}

fn mode() -> impl Strategy<Value = Mode> {
    let said = prop_oneof![Just("  padded  ".to_string()), Just(" ".to_string()), Just(String::new()), "[a-zA-Z ]{1,10}"];
    prop_oneof![
        5 => said.clone().prop_map(Mode::Says),
        1 => Just(Mode::Fails),
        1 => said.prop_map(Mode::FailsThenSays),
        1 => Just(Mode::Down),
        1 => Just(Mode::Unreadable),
    ]
}

fn mode_script(m: &Mode) -> J {
    match m {
        Mode::Says(t) => json!({"GET /api/tags": [tags_ok()], "POST /api/chat": [reply(t)]}),
        Mode::Fails => json!({"GET /api/tags": [tags_ok()], "POST /api/chat": [raw(500, "boom")]}),
        Mode::FailsThenSays(t) => json!({"GET /api/tags": [tags_ok()], "POST /api/chat": [raw(500, "boom"), reply(t)]}),
        Mode::Down => json!({"GET /api/tags": [raw(500, "")]}),
        Mode::Unreadable => json!({"GET /api/tags": [tags_ok()], "POST /api/chat": [raw(200, "<html>")]}),
    }
}

fn chat_words() -> impl Strategy<Value = String> {
    proptest::collection::vec(
        prop_oneof![Just("garden"), Just("Sun"), Just("STORM"), Just("unfair"), Just("hello"), Just(" "), Just("__"), Just("é")],
        0..5,
    )
    .prop_map(|w| w.concat())
}

fn steps() -> impl Strategy<Value = Vec<Step>> {
    let body = prop_oneof![
        8 => (chat_words(), proptest::collection::vec(history_item(), 0..3))
            .prop_map(|(t, h)| json!({"text": t, "history": h})),
        1 => body_value(),
    ];
    let step = prop_oneof![
        8 => (body, proptest::bool::weighted(0.9), mode()).prop_map(|(body, secret_ok, mode)| Step::Chat { body, secret_ok, mode }),
        1 => Just(Step::State),
    ];
    proptest::collection::vec(step, 1..8)
}

/// P-LOCALCHAT-02 and -05, stateful: sequences of chat turns against the real Brain, every
/// invariant checked after every step. The reference mood is a separate tracker moved by the
/// rules in P-LOCALCHAT-05 (triggers once if accepted, settled once if the reply was read).
#[test]
fn p_localchat_02_05_stateful_turns() {
    let rt = rt();
    let stub = rt.block_on(Stub::start(&json!({})));
    runner("P-LOCALCHAT-02/05")
        .run(&steps(), |steps| {
            let tmp = tempfile::tempdir().unwrap();
            let app = brain(tmp.path(), &stub);
            let mut reference: ThymosTracker = app.brain.thymos.lock().unwrap().clone();
            let mut kept = Vec::new();
            for step in steps {
                match step {
                    Step::State => {
                        let (status, _, body) = rt.block_on(ask(&app, "GET", "/local/state", Some(SECRET), None));
                        prop_assert_eq!(status, 200);
                        let state: J = serde_json::from_str(&body).unwrap();
                        prop_assert_eq!(state["mood"].as_str().unwrap(), reference.current_mood());
                    }
                    Step::Chat { body, secret_ok, mode } => {
                        stub.set_script(&mode_script(&mode));
                        let bytes = serde_json::to_vec(&body).unwrap();
                        let accepted = read_request(&bytes).ok().filter(|_| secret_ok);
                        let secret = if secret_ok { SECRET } else { "nope" };
                        let (status, _, answer) = rt.block_on(ask(&app, "POST", "/local/chat", Some(secret), Some(bytes)));
                        match &accepted {
                            None => {
                                prop_assert!(status == 400 || status == 401, "{status} {answer}");
                                prop_assert!(stub.sent().is_empty(), "the model was asked for a refused request");
                            }
                            Some(req) => {
                                reference.apply_triggers(&req.text, TRIGGER_INTENSITY);
                                let said = match &mode {
                                    Mode::Says(t) | Mode::FailsThenSays(t) => Some(strip(t).to_string()),
                                    _ => None,
                                };
                                match (&mode, status) {
                                    (Mode::Says(_) | Mode::FailsThenSays(_), 200) => {
                                        // P-CHATREL-01: exhausted blanks return a visible notice.
                                        let said = said.unwrap();
                                        let expected_calls = 1 + usize::from(matches!(mode, Mode::FailsThenSays(_))) + usize::from(said.is_empty());
                                        prop_assert_eq!(stub.sent().iter().filter(|r| r["path"] == "/api/chat").count(), expected_calls);
                                        let said = if said.is_empty() { "The local model returned no answer. No tool ran.".to_owned() } else { said };
                                        prop_assert_eq!(answer, dumps_python(&Value::Object(vec![("reply".into(), Value::Str(said.clone()))])));
                                        reference.decay();
                                        kept.push(chat::memory_content(&req.text, &said));
                                    }
                                    (Mode::Fails | Mode::Down, 503) => {
                                        // Chat runs the tool loop, off a Grid too (owner 2026-12-04): the tool router's words.
                                        let failed = answer.starts_with("{\"error\": \"The model could not answer: [router] no tool-capable provider available");
                                        prop_assert!(failed, "{}", answer);
                                    }
                                    (Mode::Unreadable, 500) => {}
                                    (m, s) => prop_assert!(false, "{m:?} answered {s}: {answer}"),
                                }
                            }
                        }
                    }
                }
                // after every step: the memories are exactly the answered turns, once each
                let stored = memories(tmp.path());
                prop_assert_eq!(stored.len(), kept.len());
                for (row, content) in stored.iter().zip(&kept) {
                    prop_assert_eq!(row, &("event".to_string(), content.clone(), 7.0, "did:noesis:nous:kai".to_string(), String::new(), 0));
                }
                // the mood is the reference's, exactly, and in range
                let got = mood(&app);
                prop_assert_eq!(&got, &reference.intensities.to_vec());
                prop_assert!(got.iter().all(|v| (0.0..=1.0).contains(v)));
            }
            Ok(())
        })
        .unwrap();
}

#[test]
fn both_chat_prompts_offer_the_desktop_visual_formats() {
    let prompt_variants = [
        chat::prompt("Kai", &[], "Show me a diagram."),
        chat::tool_prompt("Kai", &[], "Show me a diagram.", true),
        chat::tool_prompt("Kai", &[], "Show me a diagram.", false),
    ];
    for prompt in prompt_variants {
        assert!(prompt.ends_with(chat::VISUAL_REPLY_NOTE));
        assert!(prompt.contains("Lead with the answer. Use one or two sentences per paragraph and put a blank line between paragraphs."));
        assert!(prompt.contains("Wrap exact identifiers, paths, and status codes in backticks."));
        assert!(prompt.contains("give enough detail to cover the reasoning, relevant evidence, and all requested parts."));
        assert!(!prompt.contains("1-4 sentences"));
        assert!(prompt.contains("explicitly asks for a visual"));
        assert!(prompt.contains("```nous-visual"));
        assert!(prompt.contains(r#"{"kind":"flow","title":"Review","steps":["Complaint","Review","Decision"]}"#));
        assert!(prompt.contains(r#"{"kind":"parcel","title":"B-01-d1","ring":2,"sector":0,"level":0,"details":["Genesis Business","Open venue"]}"#));
        assert!(prompt.contains("coordinates confirmed by the Grid"));
        assert!(prompt.contains(r#"{"kind":"discussion","title":"Workshop access","question":"How should access work?","choices":["Keep it open","Make it invite-only","Compare the tradeoffs"]}"#));
        assert!(prompt.contains("one decision at a time"));
        assert!(prompt.contains("chosen label as their next message"));
        assert!(prompt.contains("Keep using ask_owner for settings and other tool confirmations"));
        assert!(prompt.contains("Always use an interactive discussion card whenever you ask the human to choose between answers, options, topics, or next steps"));
        assert!(prompt.contains("For an ordinary reply without a choice or a requested visual, use prose only."));
        assert!(!prompt.contains("Use lists for options or steps"));
    }
}

/// P-DISCUSS-01: only authenticated text reaches the model. Advice never consumes
/// a pending confirmation, clears Stop, changes mood or creates a chat memory.
#[test]
fn p_discuss_01_advice_only() {
    use std::sync::atomic::Ordering;
    let rt = rt();
    let tmp = tempfile::tempdir().unwrap();
    let stub = rt.block_on(Stub::start(&json!({})));
    let mut app = brain(tmp.path(), &stub);
    Arc::get_mut(&mut Arc::get_mut(&mut app).unwrap().brain).unwrap().llm.set_context(Some(32768));
    assert!(app.brain.home.set(noesis_brain::skills::Home {
        nous_md: "private-home-note".into(), skills: vec![],
    }).is_ok());
    let before = mood(&app);
    let pending = Some(("model".to_string(), "private-model".to_string()));
    let steps = prop::collection::vec((0..11u8, "[a-z가-힣]{1,12}"), 1..5);
    runner("P-DISCUSS-01").run(&(steps, any::<bool>()), |(steps, continuation)| {
        *app.brain.pending_setting.lock().unwrap() = pending.clone();
        app.brain.chat_stop.store(true, Ordering::SeqCst);
        let mut history = Vec::new();
        if continuation {
            history.push(json!({"role":"human","text":"First question"}));
        }
        for (mode, word) in steps {
            let advice = if mode == 4 { String::new() } else { format!("Consider {word}") };
            stub.set_script(&json!({"GET /api/tags":[tags_ok()], "POST /api/chat":[reply(&advice)]}));
            let mut body = json!({"text":format!("storm {word}"), "history":history});
            let expected = match mode {
                0 => 405,
                1 => 401,
                2 => { body["text"] = json!("x".repeat(CHAT_TEXT_MAX + 1)); 400 }
                3 => { body["images"] = json!([{"media_type":"image/jpeg","data":"YQ=="}]); 400 }
                4 => 503,
                5 => { body["text"] = json!(" "); 400 }
                6 => { body["text"] = json!(format!("__{word}")); 400 }
                7 => { body["text"] = json!(format!("{}{word}", "가".repeat(CHAT_TEXT_MAX - word.chars().count()))); 200 }
                _ => 200,
            };
            let method = if mode == 0 { "GET" } else { "POST" };
            let secret = if mode == 1 { None } else { Some(SECRET) };
            let (status, _, answer) = rt.block_on(ask(&app, method, "/local/discuss", secret, Some(body.to_string().into_bytes())));
            prop_assert_eq!(status, expected);
            let sent = stub.sent();
            if status == 200 {
                prop_assert_eq!(serde_json::from_str::<J>(&answer).unwrap(), json!({"reply":advice}));
                let calls: Vec<_> = sent.iter().filter(|r| r["method"] == "POST").collect();
                prop_assert_eq!(calls.len(), 1);
                let input: J = serde_json::from_str(calls[0]["body"].as_str().unwrap()).unwrap();
                prop_assert!(input.get("tools").is_none());
                prop_assert!(input["messages"].as_array().unwrap().iter().all(|m| m["role"] == "user"));
                prop_assert!(!input.to_string().contains("private-home-note"));
                prop_assert_eq!(input["options"]["num_predict"].as_i64(), Some(8192));
                prop_assert_eq!(input["think"].as_bool(), Some(true));
                let prompt = input["messages"].to_string();
                prop_assert!(prompt.contains("Kai") && prompt.contains(&word) && !prompt.contains("private-model"));
                for turn in &history {
                    prop_assert!(prompt.contains(turn["text"].as_str().unwrap()));
                }
                history.push(json!({"role":"human","text":body["text"]}));
                history.push(json!({"role":"nous","text":advice}));
            } else if status == 503 {
                prop_assert!(sent.iter().any(|r| r["method"] == "POST"));
            } else {
                prop_assert!(sent.is_empty());
            }
            prop_assert_eq!(app.brain.pending_setting.lock().unwrap().clone(), pending.clone());
            prop_assert!(app.brain.chat_stop.load(Ordering::SeqCst));
            prop_assert_eq!(mood(&app), before.clone());
            prop_assert!(memories(tmp.path()).is_empty());
        }
        Ok(())
    }).unwrap();
}

#[test]
fn discussion_keeps_screen_and_draft_instructions_when_history_is_compacted() {
    let rt = rt();
    let tmp = tempfile::tempdir().unwrap();
    let stub = rt.block_on(Stub::start(&json!({
        "GET /api/tags":[tags_ok()], "POST /api/chat":[reply("A summary."), reply("A suggestion.")]
    })));
    let mut app = brain(tmp.path(), &stub);
    Arc::get_mut(&mut Arc::get_mut(&mut app).unwrap().brain).unwrap().llm.set_context(Some(2048));
    let body = json!({"text":"Next step?", "history":[
        {"role":"human","text":"Works screen"},
        {"role":"human","text":"Include the audience"},
        {"role":"human","text":"a".repeat(CHAT_TEXT_MAX)},
        {"role":"nous","text":"What audience?"},
        {"role":"human","text":"New residents"}
    ]});
    let (status, _, _) = rt.block_on(ask(&app, "POST", "/local/discuss", Some(SECRET), Some(body.to_string().into_bytes())));
    assert_eq!(status, 200);
    let sent = stub.sent();
    let prompt = sent.last().unwrap()["body"].as_str().unwrap();
    for expected in ["Works screen", "Include the audience", "A summary.", "New residents", "Next step?"] {
        assert!(prompt.contains(expected), "missing {expected}");
    }
}
