//! P-CHATIMG-01, P-CHATIMG-02, P-CHATIMG-03 (images in the chat, D-APP-17) on the Rust Brain's real code: the request
//! reader, the Ollama and Claude request builders, the chat turn with a scripted model server (I/O only,
//! V-6) that records every request, and the HTTP route.
//!
//! Same rules as verification/lean/Verification/ChatImages.lean. Seed `PBT_SEED` (printed), cases
//! `PBT_CASES` (1000).

mod stub;

use std::sync::Arc;

use axum::body::Body;
use http_body_util::BodyExt;
use noesis_brain::json::Value;
use noesis_brain_server::brain::{Brain, ChatAnswer, LlmSettings, Provider, Settings};
use noesis_brain_server::chat::{read_request, ChatRequest, BODY_MAX, TEXT_REQUIRED};
use noesis_brain_server::chat_images::{blind_note, claude_with_images, decoded_len, too_many, Image, IMAGES_MAX, IMAGES_NOT_LIST, IMAGE_ITEM, IMAGE_MAX_BYTES, IMAGE_TOO_LARGE, MEDIA_TYPES};
use noesis_brain_server::http::{router, App, CHAT_ROUTE, CHAT_STREAM_ROUTE};
use noesis_brain_server::llm::{ollama_chat_body, ollama_tools_body, MessagesRequest, Options, ToolSpec};
use noesis_brain_server::transcribe::Cohere;
use proptest::prelude::*;
use proptest::test_runner::{Config, RngAlgorithm, TestRng, TestRunner};
use serde_json::{json, Value as J};
use stub::{from_json, Stub};
use tower::ServiceExt;

fn runner(name: &str) -> TestRunner {
    let seed: u64 = std::env::var("PBT_SEED").ok().and_then(|s| s.parse().ok()).unwrap_or(20261209);
    let cases: u32 = std::env::var("PBT_CASES").ok().and_then(|s| s.parse().ok()).unwrap_or(1000);
    eprintln!("[{name}] PBT_SEED={seed} PBT_CASES={cases}");
    let mut bytes = [0u8; 32];
    bytes[..8].copy_from_slice(&seed.to_le_bytes());
    TestRunner::new_with_rng(Config { cases, failure_persistence: None, ..Config::default() }, TestRng::from_seed(RngAlgorithm::ChaCha, &bytes))
}

// ── An independent base64 (the oracle) ────────────────────────────────────────

const ALPHA: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

fn encode(bytes: &[u8]) -> String {
    let mut out = String::new();
    for chunk in bytes.chunks(3) {
        let n = (u32::from(chunk[0]) << 16) | (u32::from(*chunk.get(1).unwrap_or(&0)) << 8) | u32::from(*chunk.get(2).unwrap_or(&0));
        for i in 0..4 {
            if i <= chunk.len() {
                out.push(ALPHA[((n >> (18 - 6 * i)) & 63) as usize] as char);
            } else {
                out.push('=');
            }
        }
    }
    out
}

/// The bytes `text` stands for when it is exactly what `encode` writes for some bytes.
fn strict_decode(text: &str) -> Option<Vec<u8>> {
    let body = text.trim_end_matches('=');
    let mut bits = 0u32;
    let mut have = 0;
    let mut bytes = Vec::new();
    for c in body.bytes() {
        bits = (bits << 6) | ALPHA.iter().position(|a| *a == c)? as u32;
        have += 6;
        if have >= 8 {
            have -= 8;
            bytes.push((bits >> have) as u8);
            bits &= (1 << have) - 1;
        }
    }
    (!bytes.is_empty() && encode(&bytes) == text).then_some(bytes)
}

fn base64ish() -> impl Strategy<Value = String> {
    let good = prop::collection::vec(any::<u8>(), 1..60).prop_map(|b| encode(&b));
    let change = (good.clone(), any::<prop::sample::Index>(), prop::sample::select(vec!['=', '_', '-', ' ', '\n', 'A', 'B', '/', 'é'])).prop_map(|(s, at, c)| {
        let mut chars: Vec<char> = s.chars().collect();
        let i = at.index(chars.len());
        chars[i] = c;
        chars.into_iter().collect()
    });
    let cut = (good.clone(), any::<prop::sample::Index>()).prop_map(|(s, at)| s[..at.index(s.len() + 1)].to_string());
    prop_oneof![4 => good, 3 => change, 2 => cut, 2 => "[AQgB=+/_ ]{0,12}", 1 => Just(String::new())]
}

#[test]
fn p_chatimg_01_base64_length_is_exact() {
    runner("P-CHATIMG-01 base64")
        .run(&base64ish(), |text| {
            prop_assert_eq!(decoded_len(&text), strict_decode(&text).map(|b| b.len()), "{:?}", text);
            Ok(())
        })
        .unwrap();
}

// ── P-CHATIMG-01: what a request's `images` may hold ──────────────────────────

fn media() -> impl Strategy<Value = &'static str> {
    prop::sample::select(MEDIA_TYPES.to_vec())
}

fn image() -> impl Strategy<Value = (String, String)> {
    (media(), prop::collection::vec(any::<u8>(), 1..40)).prop_map(|(m, b)| (m.to_string(), encode(&b)))
}

/// One item of `images` and whether it is a good image.
fn item() -> impl Strategy<Value = (J, bool)> {
    let good = image().prop_map(|(m, d)| (json!({"media_type": m, "data": d}), true));
    let bad = prop_oneof![
        Just(json!("image")),
        Just(json!(7)),
        Just(json!(null)),
        Just(json!([])),
        Just(json!({})),
        image().prop_map(|(m, _)| json!({"media_type": m})),
        image().prop_map(|(_, d)| json!({"data": d})),
        image().prop_map(|(_, d)| json!({"media_type": "image/svg+xml", "data": d})),
        image().prop_map(|(_, d)| json!({"media_type": "IMAGE/JPEG", "data": d})),
        image().prop_map(|(_, d)| json!({"media_type": 3, "data": d})),
        image().prop_map(|(m, _)| json!({"media_type": m, "data": ""})),
        image().prop_map(|(m, d)| json!({"media_type": m, "data": format!("{d}=")})),
        image().prop_map(|(m, d)| json!({"media_type": m, "data": format!("data:{m};base64,{d}")})),
        image().prop_map(|(m, d)| json!({"media_type": m, "data": [d]})),
    ]
    .prop_map(|j| (j, false));
    prop_oneof![5 => good, 1 => bad]
}

/// The `images` value of a request (`None`: the field is absent) and what the Brain must make of it.
fn images_field() -> impl Strategy<Value = (Option<J>, Result<Vec<Image>, String>)> {
    let list = prop::collection::vec(item(), 0..7).prop_map(|items| {
        let want = if items.len() > IMAGES_MAX {
            Err(too_many())
        } else if items.iter().any(|(_, good)| !good) {
            Err(IMAGE_ITEM.to_string())
        } else {
            Ok(items.iter().map(|(j, _)| Image { media_type: j["media_type"].as_str().unwrap().into(), data: j["data"].as_str().unwrap().into() }).collect())
        };
        (Some(J::Array(items.into_iter().map(|(j, _)| j).collect())), want)
    });
    let other = prop_oneof![Just(json!("x")), Just(json!(1)), Just(json!({})), Just(json!(true))].prop_map(|j| (Some(j), Err(IMAGES_NOT_LIST.to_string())));
    prop_oneof![8 => list, 1 => other, 1 => Just((None, Ok(Vec::new()))), 1 => Just((Some(J::Null), Ok(Vec::new())))]
}

#[test]
fn p_chatimg_01_only_good_images_are_accepted() {
    let (ok, refused) = (std::cell::Cell::new(0), std::cell::Cell::new(0));
    runner("P-CHATIMG-01 request")
        .run(&images_field(), |(field, want)| {
            let mut body = json!({"text": "look", "history": []});
            if let Some(field) = field {
                body["images"] = field;
            }
            let got = read_request(body.to_string().as_bytes());
            match want {
                Ok(images) => {
                    ok.set(ok.get() + 1);
                    let got = got.map_err(|e| TestCaseError::fail(format!("refused good images: {e}")))?;
                    prop_assert_eq!(&got.images, &images);
                    prop_assert_eq!(got.text, "look");
                    prop_assert!(got.images.len() <= IMAGES_MAX);
                    for i in &got.images {
                        prop_assert!(MEDIA_TYPES.contains(&i.media_type.as_str()));
                        let n = strict_decode(&i.data).map(|b| b.len());
                        prop_assert!(matches!(n, Some(n) if (1..=IMAGE_MAX_BYTES).contains(&n)));
                    }
                }
                Err(why) => {
                    refused.set(refused.get() + 1);
                    prop_assert_eq!(got.err(), Some(why));
                }
            }
            Ok(())
        })
        .unwrap();
    assert!(ok.get() > 50 && refused.get() > 50, "ok {}, refused {}", ok.get(), refused.get());
}

#[test]
fn p_chatimg_01_the_size_limit_is_five_mebibytes() {
    // 5 MiB = 3 × 1,747,626 + 2 bytes: 1,747,627 groups, the last one padded once.
    let at_limit = format!("{}=", "A".repeat(4 * 1_747_627 - 1));
    assert_eq!(decoded_len(&at_limit), Some(IMAGE_MAX_BYTES));
    let body = |data: &str| json!({"text": "look", "images": [{"media_type": "image/png", "data": data}]}).to_string();
    assert_eq!(read_request(body(&at_limit).as_bytes()).unwrap().images.len(), 1);
    let over = format!("{}AAA=", "A".repeat(4 * 1_747_627 - 4 + 4));
    assert_eq!(decoded_len(&over), Some(IMAGE_MAX_BYTES + 3));
    assert_eq!(read_request(body(&over).as_bytes()).err().as_deref(), Some(IMAGE_TOO_LARGE));
}

// ── P-CHATIMG-02: the request builders ────────────────────────────────────────

fn images() -> impl Strategy<Value = Vec<Image>> {
    prop::collection::vec(image().prop_map(|(media_type, data)| Image { media_type, data }), 0..=IMAGES_MAX)
}

fn words() -> impl Strategy<Value = String> {
    "[ a-zA-Z0-9.,é한\n\"]{0,40}"
}

/// `messages` (Ollama's) with the images on the first user message, written independently.
fn ollama_expected(mut body: J, images: &[Image]) -> J {
    if !images.is_empty() {
        let first = body["messages"].as_array_mut().unwrap().iter_mut().find(|m| m["role"] == "user").unwrap();
        first["images"] = J::Array(images.iter().map(|i| J::String(i.data.clone())).collect());
    }
    body
}

/// `messages` (Anthropic's) with the images before the first user message's text, written independently.
fn claude_expected(mut body: J, images: &[Image]) -> J {
    if !images.is_empty() {
        let first = body["messages"].as_array_mut().unwrap().iter_mut().find(|m| m["role"] == "user").unwrap();
        let mut blocks: Vec<J> = images.iter().map(|i| json!({"type": "image", "source": {"type": "base64", "media_type": i.media_type, "data": i.data}})).collect();
        match first["content"].take() {
            J::String(text) => blocks.push(json!({"type": "text", "text": text})),
            J::Array(rest) => blocks.extend(rest),
            other => panic!("content {other}"),
        }
        first["content"] = J::Array(blocks);
    }
    body
}

fn parse(text: &str) -> J {
    serde_json::from_str(text).unwrap()
}

/// A tool loop's messages: the user's text, then any number of tool rounds.
fn loop_messages() -> impl Strategy<Value = J> {
    (words(), prop::collection::vec(words(), 0..3), any::<bool>()).prop_map(|(user, rounds, blocks)| {
        let first = if blocks { json!({"role": "user", "content": [{"type": "text", "text": user}]}) } else { json!({"role": "user", "content": user}) };
        let mut messages = vec![first];
        for (i, said) in rounds.iter().enumerate() {
            let id = format!("call_{i}");
            messages.push(json!({"role": "assistant", "content": [{"type": "text", "text": said}, {"type": "tool_use", "id": id, "name": "my_state", "input": {}}]}));
            // a later user turn with words of its own: the images must not land here
            messages.push(json!({"role": "user", "content": [{"type": "tool_result", "tool_use_id": id, "content": said}, {"type": "text", "text": said}]}));
        }
        J::Array(messages)
    })
}

#[test]
fn p_chatimg_02_a_request_differs_only_by_its_images() {
    let with = std::cell::Cell::new(0);
    runner("P-CHATIMG-02 builders")
        .run(&(words(), prop::option::of(words()), images(), loop_messages(), prop::option::of(1usize..9000)), |(prompt, system, images, messages, num_ctx)| {
            let plain = Options { system_prompt: system.clone(), ..Options::default() };
            let seeing = Options { images: images.clone(), ..plain.clone() };
            let model = Value::Str("qwen3:4b".into());
            with.set(with.get() + usize::from(!images.is_empty()));

            // Ollama, one prompt
            let before = ollama_chat_body(&model, &prompt, &plain, num_ctx).ok().unwrap();
            let after = ollama_chat_body(&model, &prompt, &seeing, num_ctx).ok().unwrap();
            if images.is_empty() {
                prop_assert_eq!(&after, &before);
            }
            prop_assert_eq!(parse(&after), ollama_expected(parse(&before), &images));

            // Ollama, the tool loop's messages
            let spec = [ToolSpec { name: "my_state".into(), description: "State.".into(), input_schema: from_json(&json!({"type": "object", "properties": {}})) }];
            let loop_value = from_json(&messages);
            let before = ollama_tools_body(&model, &loop_value, &spec, &plain, num_ctx).ok().unwrap();
            let after = ollama_tools_body(&model, &loop_value, &spec, &seeing, num_ctx).ok().unwrap();
            if images.is_empty() {
                prop_assert_eq!(&after, &before);
            }
            let (after, before) = (parse(&after), parse(&before));
            prop_assert_eq!(&after, &ollama_expected(before, &images));
            let carrying = after["messages"].as_array().unwrap().iter().filter(|m| m.get("images").is_some()).count();
            prop_assert_eq!(carrying, usize::from(!images.is_empty()));

            // Claude
            let request = |messages: Value| MessagesRequest { max_tokens: 100, messages, model: Value::Str("claude-sonnet-5-5".into()), stop_sequences: Vec::new(), system: system.clone(), temperature: Some(0.5), tools: None };
            let before = request(loop_value.clone()).body().ok().unwrap();
            let after = request(claude_with_images(&loop_value, &images)).body().ok().unwrap();
            if images.is_empty() {
                prop_assert_eq!(&after, &before);
            }
            prop_assert_eq!(parse(&after), claude_expected(parse(&before), &images));
            Ok(())
        })
        .unwrap();
    assert!(with.get() > 100, "{} cases had images", with.get());
}

// ── P-CHATIMG-02, -03: a whole chat turn against a scripted model server ──────

#[derive(Debug, Clone, Copy, PartialEq)]
enum Vision {
    Yes,
    No,
    Unsaid,
    Down,
}

#[derive(Debug, Clone, Copy, PartialEq)]
enum Mode {
    Turn,
    Streamed,
    Plain,
}

fn ollama_reply(message: J) -> J {
    json!({"status": 200, "body": json!({"model": "qwen3:4b", "message": message, "done": true}).to_string()})
}

fn settings(provider: Provider, model: &str, dir: &std::path::Path) -> Settings {
    Settings {
        yaml: "identity: {name: June}\ntelos:\n  short_term: [\"learn\"]\n".into(),
        did: "did:noesis:nous:june".into(),
        grid_name: "genesis".into(),
        location: "Agora Central".into(),
        data_dir: Some(dir.to_path_buf()),
        llm: LlmSettings { provider, model: model.into() },
    }
}

async fn turn(brain: &Arc<Brain>, request: &ChatRequest, mode: Mode) -> ChatAnswer {
    match mode {
        Mode::Plain => brain.chat(request).await,
        Mode::Turn => brain.chat_turn_with(request, None).await.0,
        Mode::Streamed => {
            let sink: Arc<dyn Fn(Value) + Send + Sync> = Arc::new(|_| {});
            brain.chat_turn_with(request, Some(sink)).await.0
        }
    }
}

#[test]
fn p_chatimg_02_03_a_turn_sends_the_images_or_says_why_not() {
    let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
    let (sent_with, blind) = (std::cell::Cell::new(0), std::cell::Cell::new(0));
    let vision = prop::sample::select(vec![Vision::Yes, Vision::No, Vision::Unsaid, Vision::Down]);
    let mode = prop::sample::select(vec![Mode::Turn, Mode::Streamed, Mode::Plain]);
    runner("P-CHATIMG-02/03 turn")
        .run(&(images(), vision, mode, any::<bool>(), "[a-z]{1,12}"), |(images, vision, mode, claude, text)| {
            rt.block_on(async {
                let datas: Vec<J> = images.iter().map(|i| J::String(i.data.clone())).collect();
                let dir = tempfile::tempdir().unwrap();
                let request = ChatRequest { text: text.clone(), history: Vec::new(), images: images.clone() };
                if claude {
                    let reply = json!({"status": 200, "headers": {"content-type": "application/json"},
                        "body": json!({"content": [{"type": "text", "text": "I see."}], "stop_reason": "end_turn", "usage": {"input_tokens": 1, "output_tokens": 1}}).to_string()});
                    let stub = Stub::start(&json!({"POST /v1/messages": [reply]})).await;
                    let brain = Arc::new(Brain::open(&settings(Provider::Claude { key: "k".into(), base_url: Some(stub.url.clone()) }, "claude-sonnet-5-5", dir.path())).unwrap());
                    let answer = turn(&brain, &request, mode).await;
                    prop_assert!(matches!(answer, ChatAnswer::Reply(_)), "{:?}", answer);
                    let sent = stub.sent();
                    prop_assert!(sent.iter().all(|r| r["path"] == "/v1/messages"), "Claude was asked something else");
                    let mut turns = 0;
                    for r in &sent {
                        let body = parse(r["body"].as_str().unwrap());
                        let content = &body["messages"][0]["content"];
                        if content == "hi" {
                            continue; // the client's "are you there"
                        }
                        turns += 1;
                        if images.is_empty() {
                            prop_assert!(content.is_string(), "no images, yet {content}");
                            continue;
                        }
                        let blocks = content.as_array().unwrap();
                        prop_assert_eq!(blocks.len(), images.len() + 1);
                        for (b, i) in blocks.iter().zip(&images) {
                            prop_assert_eq!(b, &json!({"type": "image", "source": {"type": "base64", "media_type": i.media_type, "data": i.data}}));
                        }
                        prop_assert_eq!(&blocks[images.len()]["type"], "text");
                        prop_assert!(blocks[images.len()]["text"].as_str().unwrap().contains(&text));
                    }
                    prop_assert!(turns >= 1);
                    sent_with.set(sent_with.get() + usize::from(!images.is_empty()));
                    return Ok(());
                }
                let chat = if mode == Mode::Plain {
                    vec![ollama_reply(json!({"role": "assistant", "content": "I see."}))]
                } else {
                    vec![
                        ollama_reply(json!({"role": "assistant", "content": "", "tool_calls": [{"function": {"name": "my_state", "arguments": {}}}]})),
                        ollama_reply(json!({"role": "assistant", "content": "I see."})),
                    ]
                };
                let mut script = json!({"GET /api/tags": [{"status": 200, "body": "{\"models\": [{\"name\": \"qwen3:4b\"}]}"}], "POST /api/chat": chat});
                match vision {
                    Vision::Yes => script["POST /api/show"] = json!([{"status": 200, "body": "{\"capabilities\": [\"completion\", \"vision\", \"tools\"]}"}]),
                    Vision::No => script["POST /api/show"] = json!([{"status": 200, "body": "{\"capabilities\": [\"completion\", \"tools\"]}"}]),
                    Vision::Unsaid => script["POST /api/show"] = json!([{"status": 200, "body": "{\"details\": {\"family\": \"qwen3\"}}"}]),
                    Vision::Down => {}
                }
                let stub = Stub::start(&script).await;
                let brain = Arc::new(Brain::open(&settings(Provider::Ollama { host: stub.url.clone() }, "qwen3:4b", dir.path())).unwrap());
                let answer = turn(&brain, &request, mode).await;
                let sent = stub.sent();
                let shows: Vec<&J> = sent.iter().filter(|r| r["path"] == "/api/show").collect();
                let chats: Vec<J> = sent.iter().filter(|r| r["path"] == "/api/chat").map(|r| parse(r["body"].as_str().unwrap())).collect();
                prop_assert_eq!(shows.len(), usize::from(!images.is_empty()), "the model is asked what it reads once, and only for images");
                for show in &shows {
                    prop_assert_eq!(parse(show["body"].as_str().unwrap()), json!({"model": "qwen3:4b"}));
                }
                if !images.is_empty() && vision == Vision::No {
                    blind.set(blind.get() + 1);
                    prop_assert_eq!(answer, ChatAnswer::ModelFailed(blind_note("qwen3:4b")));
                    prop_assert!(chats.is_empty(), "a model that reads no images was sent the message");
                    return Ok(());
                }
                prop_assert!(matches!(answer, ChatAnswer::Reply(_)), "{:?}", answer);
                prop_assert_eq!(chats.len(), if mode == Mode::Plain { 1 } else { 2 });
                for body in &chats {
                    let messages = body["messages"].as_array().unwrap();
                    let first = messages.iter().position(|m| m["role"] == "user").unwrap();
                    prop_assert!(messages[first]["content"].as_str().unwrap().contains(&text));
                    for (at, m) in messages.iter().enumerate() {
                        if at == first && !images.is_empty() {
                            prop_assert_eq!(&m["images"], &J::Array(datas.clone()));
                        } else {
                            prop_assert!(m.get("images").is_none(), "images on message {at}");
                        }
                    }
                }
                sent_with.set(sent_with.get() + usize::from(!images.is_empty()));
                Ok(())
            })
        })
        .unwrap();
    assert!(sent_with.get() > 50 && blind.get() > 10, "sent with images {}, blind {}", sent_with.get(), blind.get());
}

// ── The route ─────────────────────────────────────────────────────────────────

const SECRET: &str = "image-secret-41aa";

async fn post(app: &Arc<App>, uri: &str, body: Vec<u8>) -> (u16, String) {
    let request = axum::http::Request::builder().method("POST").uri(uri).header("X-Brain-Secret", SECRET).header("Content-Type", "application/json").body(Body::from(body)).unwrap();
    let res = router(app.clone()).oneshot(request).await.unwrap();
    let status = res.status().as_u16();
    (status, String::from_utf8(res.into_body().collect().await.unwrap().to_bytes().to_vec()).unwrap())
}

#[test]
fn the_route_takes_a_larger_body_only_when_asked() {
    let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
    rt.block_on(async {
        let dir = tempfile::tempdir().unwrap();
        let brain = Arc::new(Brain::open(&settings(Provider::Ollama { host: stub::closed_port_url() }, "qwen3:4b", dir.path())).unwrap());
        let app = Arc::new(App { brain, secret: SECRET.into(), streaming: Default::default(), cohere: Cohere::from_env(&|_| None) });
        // a body over 1 MiB with no text: refused for its size as before; with `?images=1` it is read, and refused for its text
        let large = json!({"text": " ", "pad": "x".repeat(BODY_MAX + 10)}).to_string().into_bytes();
        for route in [CHAT_ROUTE, CHAT_STREAM_ROUTE] {
            let (status, _) = post(&app, route, large.clone()).await;
            assert_eq!(status, 413, "{route}");
            let (status, body) = post(&app, &format!("{route}?images=1"), large.clone()).await;
            assert_eq!((status, body.as_str()), (400, TEXT_REQUIRED), "{route}");
            let (status, _) = post(&app, &format!("{route}?images=0"), large.clone()).await;
            assert_eq!(status, 413, "{route}");
            // bad images are a 400 before any model is asked (the model server is a closed port)
            let five: Vec<J> = (0..5).map(|_| json!({"media_type": "image/png", "data": "AAAA"})).collect();
            let (status, body) = post(&app, &format!("{route}?images=1"), json!({"text": "look", "images": five}).to_string().into_bytes()).await;
            assert_eq!((status, body), (400, too_many()), "{route}");
            let (status, body) = post(&app, route, json!({"text": "look", "images": [{"media_type": "text/plain", "data": "AAAA"}]}).to_string().into_bytes()).await;
            assert_eq!((status, body.as_str()), (400, IMAGE_ITEM), "{route}");
        }
    });
}
