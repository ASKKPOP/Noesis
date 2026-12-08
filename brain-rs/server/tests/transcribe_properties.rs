//! P-VOICE-02 and P-VOICE-03 (chat voice input, D-APP-14) on the Rust Brain's real code: the WAV
//! reader, the Cohere client and the `/local/transcribe` route. Cohere is a scripted stand-in
//! (I/O only, V-6) that records every request. Contract:
//! docs/superpowers/specs/2026-12-07-chat-voice-design.md.
//!
//! Seed: `PBT_SEED` repeats a run (it is printed either way). Cases: `PBT_CASES` (default 1000).

use std::sync::{Arc, Mutex};

use axum::body::Body;
use axum::extract::{Request, State};
use axum::http::StatusCode;
use axum::response::Response;
use http_body_util::BodyExt;
use noesis_brain_server::brain::{Brain, Settings};
use noesis_brain_server::http::{router, App, TRANSCRIBE_ROUTE};
use noesis_brain_server::transcribe::{check_wav, pick_language, Cohere, Outcome, LANGUAGES, MODEL, TRANSCRIBE_MAX};
use proptest::prelude::*;
use proptest::sample::Index;
use proptest::test_runner::{Config, RngAlgorithm, TestRng, TestRunner};
use serde_json::{json, Value as J};
use tower::ServiceExt;

const SECRET: &str = "voice-secret-7c1e";
const WAV_TEXT: &str = "body must be a 16 kHz mono 16-bit PCM WAV";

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

// ── WAV files ─────────────────────────────────────────────────────────────────

/// One change to the app's WAV, or none.
#[derive(Debug, Clone)]
enum Mutation {
    None,
    Channels2,
    Rate(u32),
    Bits(u16),
    FormatTag3,
    Rifx,
    Avi,
    FmtSize15,
    Truncate(Index),
    DropData,
    DataZero,
}

fn mutation() -> impl Strategy<Value = Mutation> {
    prop_oneof![
        Just(Mutation::Channels2),
        prop::sample::select(vec![44_100u32, 8_000]).prop_map(Mutation::Rate),
        prop::sample::select(vec![8u16, 24, 32]).prop_map(Mutation::Bits),
        Just(Mutation::FormatTag3),
        Just(Mutation::Rifx),
        Just(Mutation::Avi),
        Just(Mutation::FmtSize15),
        any::<Index>().prop_map(Mutation::Truncate),
        Just(Mutation::DropData),
        Just(Mutation::DataZero),
    ]
}

/// What the reader must say of a WAV built with this mutation.
fn verdict(data: &[u8], m: &Mutation) -> Result<usize, &'static str> {
    match m {
        Mutation::None => Ok(data.len()),
        Mutation::DataZero => Err("no audio"),
        _ => Err(WAV_TEXT),
    }
}

fn chunk(out: &mut Vec<u8>, id: &[u8; 4], bytes: &[u8]) {
    out.extend_from_slice(id);
    out.extend_from_slice(&(bytes.len() as u32).to_le_bytes());
    out.extend_from_slice(bytes);
    if bytes.len() % 2 == 1 {
        out.push(0);
    }
}

/// The layout the Mac app writes (`WAV.encode`): `RIFF`, `WAVE`, a 16-byte `fmt `, then `data`;
/// optionally a `LIST` chunk (odd sizes get their pad byte) before `data`.
fn wav(data: &[u8], extra: Option<&[u8]>, m: &Mutation) -> Vec<u8> {
    let (mut tag, mut channels, mut rate, mut bits, mut fmt_size) = (1u16, 1u16, 16_000u32, 16u16, 16usize);
    match m {
        Mutation::Channels2 => channels = 2,
        Mutation::Rate(r) => rate = *r,
        Mutation::Bits(b) => bits = *b,
        Mutation::FormatTag3 => tag = 3,
        Mutation::FmtSize15 => fmt_size = 15,
        _ => {}
    }
    let block = channels * bits / 8;
    let mut fmt = Vec::new();
    fmt.extend_from_slice(&tag.to_le_bytes());
    fmt.extend_from_slice(&channels.to_le_bytes());
    fmt.extend_from_slice(&rate.to_le_bytes());
    fmt.extend_from_slice(&(rate * u32::from(block)).to_le_bytes());
    fmt.extend_from_slice(&block.to_le_bytes());
    fmt.extend_from_slice(&bits.to_le_bytes());
    fmt.truncate(fmt_size);
    let mut chunks = Vec::new();
    chunk(&mut chunks, b"fmt ", &fmt);
    if let Some(extra) = extra {
        chunk(&mut chunks, b"LIST", extra);
    }
    match m {
        Mutation::DropData => {}
        Mutation::DataZero => chunk(&mut chunks, b"data", &[]),
        _ => chunk(&mut chunks, b"data", data),
    }
    let mut out = b"RIFF".to_vec();
    out.extend_from_slice(&(4 + chunks.len() as u32).to_le_bytes());
    out.extend_from_slice(b"WAVE");
    out.extend_from_slice(&chunks);
    match m {
        Mutation::Rifx => out[0..4].copy_from_slice(b"RIFX"),
        Mutation::Avi => out[8..12].copy_from_slice(b"AVI "),
        Mutation::Truncate(at) => out.truncate(at.index(out.len())),
        _ => {}
    }
    out
}

/// Audio: 1…5000 samples of 16 bits, random bytes.
fn audio() -> impl Strategy<Value = Vec<u8>> {
    (1usize..=5000).prop_flat_map(|n| prop::collection::vec(any::<u8>(), 2 * n))
}

fn extra() -> impl Strategy<Value = Option<Vec<u8>>> {
    prop::option::of(prop::collection::vec(any::<u8>(), 0..64))
}

/// P-VOICE-02: the app's WAV (with or without a skipped `LIST` chunk) is taken, with its audio's
/// length; one change from the generated list is refused with the exact text.
#[test]
fn p_voice_02_reader_takes_the_app_wav_and_refuses_each_change() {
    runner("P-VOICE-02 accept/refuse")
        .run(&(audio(), extra(), prop_oneof![1 => Just(Mutation::None), 3 => mutation()]), |(data, extra, m)| {
            let file = wav(&data, extra.as_deref(), &m);
            if extra.is_none() && matches!(m, Mutation::None) {
                prop_assert_eq!(file.len(), 44 + data.len());
                prop_assert_eq!(u32::from_le_bytes(file[4..8].try_into().unwrap()) as usize, 36 + data.len());
            }
            prop_assert_eq!(check_wav(&file), verdict(&data, &m), "{:?} extra {:?}", m, extra.as_ref().map(Vec::len));
            Ok(())
        })
        .unwrap();
}

/// P-VOICE-02: any bytes, plain or shaped like RIFF chunks, never panic, and the answer is the audio
/// length (inside the body) or one of the two refusals.
#[test]
fn p_voice_02_reader_never_reads_past_the_body() {
    let id = prop::sample::select(vec![*b"fmt ", *b"data", *b"LIST", *b"junk"]);
    let soup_chunk = (id, any::<u32>(), prop::collection::vec(any::<u8>(), 0..40), any::<bool>()).prop_map(|(id, size, bytes, honest)| {
        let mut out = id.to_vec();
        let size = if honest { bytes.len() as u32 } else { size % 64 };
        out.extend_from_slice(&size.to_le_bytes());
        out.extend_from_slice(&bytes);
        out
    });
    let soup = prop::collection::vec(soup_chunk, 0..6).prop_map(|chunks| {
        let mut out = b"RIFF\0\0\0\0WAVE".to_vec();
        chunks.iter().for_each(|c| out.extend_from_slice(c));
        out
    });
    let bytes = prop_oneof![prop::collection::vec(any::<u8>(), 0..300), soup];
    runner("P-VOICE-02 any bytes")
        .run(&bytes, |bytes| {
            match check_wav(&bytes) {
                Ok(n) => prop_assert!(n > 0 && n <= bytes.len()),
                Err(why) => prop_assert!(why == WAV_TEXT || why == "no audio", "{why}"),
            }
            Ok(())
        })
        .unwrap();
}

#[test]
fn p_voice_02_languages() {
    runner("P-VOICE-02 language")
        .run(&prop_oneof![prop::sample::select(LANGUAGES.to_vec()).prop_map(String::from), "[ -~]{0,6}"], |raw| {
            let expected = if raw.trim().is_empty() {
                Err("language is required".to_string())
            } else if LANGUAGES.contains(&raw.as_str()) {
                Ok(raw.clone())
            } else {
                Err(format!("unsupported language: {raw}"))
            };
            prop_assert_eq!(pick_language(Some(&raw)).map(String::from), expected);
            Ok(())
        })
        .unwrap();
    assert_eq!(pick_language(None), Err("language is required".to_string()));
}

// ── The scripted Cohere ───────────────────────────────────────────────────────

#[derive(Debug, Clone)]
struct Seen {
    method: String,
    path: String,
    headers: Vec<(String, String)>,
    body: Vec<u8>,
}

impl Seen {
    fn header(&self, name: &str) -> Option<&str> {
        self.headers.iter().find(|(n, _)| n == name).map(|(_, v)| v.as_str())
    }
}

struct Script {
    reply: (u16, Vec<u8>),
    seen: Vec<Seen>,
}

async fn serve(State(script): State<Arc<Mutex<Script>>>, request: Request) -> Response {
    let (parts, body) = request.into_parts();
    let body = body.collect().await.unwrap().to_bytes().to_vec();
    let headers = parts.headers.iter().map(|(n, v)| (n.as_str().to_string(), String::from_utf8_lossy(v.as_bytes()).into_owned())).collect();
    let mut script = script.lock().unwrap();
    script.seen.push(Seen { method: parts.method.to_string(), path: parts.uri.path().to_string(), headers, body });
    let (status, body) = script.reply.clone();
    let mut response = Response::new(Body::from(body));
    *response.status_mut() = StatusCode::from_u16(status).unwrap();
    response
}

struct Stub {
    url: String,
    script: Arc<Mutex<Script>>,
}

impl Stub {
    async fn start() -> Stub {
        let script = Arc::new(Mutex::new(Script { reply: (200, b"{}".to_vec()), seen: Vec::new() }));
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let app = axum::Router::new().fallback(serve).with_state(script.clone());
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        Stub { url, script }
    }

    /// Answer the next requests with this, and forget what was seen.
    fn script(&self, reply: &Reply) {
        let mut s = self.script.lock().unwrap();
        s.reply = reply.answer();
        s.seen.clear();
    }

    fn seen(&self) -> Vec<Seen> {
        self.script.lock().unwrap().seen.clone()
    }
}

/// A port nothing listens on.
fn closed_url() -> String {
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    format!("http://{}", listener.local_addr().unwrap())
}

/// What Cohere does with the request.
#[derive(Debug, Clone)]
enum Reply {
    Text(String),
    EmptyObject,
    List,
    TextNotString,
    NotJson(String),
    BadKey,
    RateLimited,
    ServerError(String),
    Closed,
}

impl Reply {
    fn answer(&self) -> (u16, Vec<u8>) {
        match self {
            Reply::Text(t) => (200, json!({ "text": t }).to_string().into_bytes()),
            Reply::EmptyObject => (200, b"{}".to_vec()),
            Reply::List => (200, b"[1]".to_vec()),
            Reply::TextNotString => (200, br#"{"text": 5}"#.to_vec()),
            Reply::NotJson(body) => (200, body.clone().into_bytes()),
            Reply::BadKey => (401, br#"{"message": "invalid api token"}"#.to_vec()),
            Reply::RateLimited => (429, br#"{"message": "rate limited"}"#.to_vec()),
            Reply::ServerError(body) => (500, body.clone().into_bytes()),
            Reply::Closed => (200, Vec::new()),
        }
    }

    /// The outcome the contract asks for; `None` for an unreachable Cohere (its text is the transport's).
    fn outcome(&self) -> Option<Outcome> {
        let first_200 = |s: &str| s.chars().take(200).collect::<String>();
        Some(match self {
            Reply::Text(t) => Outcome::Text(t.clone()),
            Reply::EmptyObject => Outcome::Failed("200 {}".into()),
            Reply::List => Outcome::Failed("200 [1]".into()),
            Reply::TextNotString => Outcome::Failed(r#"200 {"text": 5}"#.into()),
            Reply::NotJson(body) => Outcome::Failed(format!("200 {}", first_200(body))),
            Reply::BadKey => Outcome::Failed("401 invalid api token".into()),
            Reply::RateLimited => Outcome::Failed("429 rate limited".into()),
            Reply::ServerError(body) => Outcome::Failed(format!("500 {}", first_200(body))),
            Reply::Closed => return None,
        })
    }
}

fn reply() -> impl Strategy<Value = Reply> {
    prop_oneof![
        4 => prop_oneof![Just(String::new()), "\\PC{0,40}", any::<String>(), "[a-z ]{300,3000}"].prop_map(Reply::Text),
        1 => Just(Reply::EmptyObject),
        1 => Just(Reply::List),
        1 => Just(Reply::TextNotString),
        1 => "[a-z<>! ]{0,300}".prop_map(Reply::NotJson),
        1 => Just(Reply::BadKey),
        1 => Just(Reply::RateLimited),
        1 => "\\PC{0,400}".prop_map(Reply::ServerError),
        1 => Just(Reply::Closed),
    ]
}

/// A key: printable ASCII without a space or a colon.
fn key() -> impl Strategy<Value = String> {
    "[!-9;-~]{8,64}"
}

/// (headers, content) of each part of a form, in order.
type Form = Vec<(String, Vec<u8>)>;

/// The multipart form, read back, with its boundary.
fn parts(content_type: &str, body: &[u8]) -> Result<(String, Form), String> {
    let boundary = content_type.strip_prefix("multipart/form-data; boundary=").ok_or("not multipart")?.to_string();
    let open = format!("--{boundary}\r\n");
    let close = format!("\r\n--{boundary}--\r\n");
    let mut rest = body.strip_prefix(open.as_bytes()).ok_or("no opening boundary")?;
    rest = rest.strip_suffix(close.as_bytes()).ok_or("no closing boundary")?;
    let between = format!("\r\n--{boundary}\r\n");
    let mut out = Vec::new();
    loop {
        let (part, next) = match rest.windows(between.len()).position(|w| w == between.as_bytes()) {
            Some(at) => (&rest[..at], Some(&rest[at + between.len()..])),
            None => (rest, None),
        };
        let split = part.windows(4).position(|w| w == b"\r\n\r\n").ok_or("a part without headers")?;
        let headers = String::from_utf8(part[..split].to_vec()).map_err(|_| "headers not UTF-8")?;
        let content = part[split + 4..].to_vec();
        if content.windows(boundary.len()).any(|w| w == boundary.as_bytes()) {
            return Err("the boundary is inside a part".into());
        }
        out.push((headers, content));
        match next {
            Some(next) => rest = next,
            None => break,
        }
    }
    Ok((boundary, out))
}

/// The one request to Cohere, as the contract writes it.
fn check_request(seen: &[Seen], key: &str, language: &str, wav: &[u8]) -> Result<(), TestCaseError> {
    prop_assert_eq!(seen.len(), 1, "exactly one request");
    let r = &seen[0];
    prop_assert_eq!(r.method.as_str(), "POST");
    prop_assert_eq!(r.path.as_str(), "/v2/audio/transcriptions");
    let bearer = format!("Bearer {key}");
    prop_assert_eq!(r.header("authorization"), Some(bearer.as_str()));
    prop_assert_eq!(r.header("accept"), Some("application/json"));
    let (_, form) = parts(r.header("content-type").unwrap_or(""), &r.body).map_err(TestCaseError::fail)?;
    prop_assert_eq!(form.len(), 3);
    prop_assert_eq!(form[0].0.as_str(), "Content-Disposition: form-data; name=\"model\"");
    prop_assert_eq!(form[0].1.as_slice(), MODEL.as_bytes());
    prop_assert_eq!(form[1].0.as_str(), "Content-Disposition: form-data; name=\"language\"");
    prop_assert_eq!(form[1].1.as_slice(), language.as_bytes());
    prop_assert_eq!(form[2].0.as_str(), "Content-Disposition: form-data; name=\"file\"; filename=\"audio.wav\"\r\nContent-Type: audio/wav");
    prop_assert!(form[2].1 == wav, "the file part is not the WAV byte for byte");
    Ok(())
}

/// P-VOICE-03: the client's one request carries the key, model, language and WAV as the contract
/// says; its outcome follows Cohere's answer; the key is in no failure text.
#[test]
fn p_voice_03_cohere_client() {
    let rt = rt();
    let stub = rt.block_on(Stub::start());
    // COHERE_BASE_URL is stripped of spaces and trailing slashes.
    let messy = format!("  {}/ \n", stub.url);
    let cohere = Cohere::from_env(&move |n| (n == "COHERE_BASE_URL").then(|| messy.clone()));
    let closed = closed_url();
    let unreachable = Cohere::from_env(&move |n| (n == "COHERE_BASE_URL").then(|| closed.clone()));
    let language = prop::sample::select(LANGUAGES.to_vec());
    runner("P-VOICE-03 client")
        .run(&(key(), language, audio(), extra(), reply()), |(key, language, data, extra, reply)| {
            let file = wav(&data, extra.as_deref(), &Mutation::None);
            stub.script(&reply);
            let client = if matches!(reply, Reply::Closed) { &unreachable } else { &cohere };
            let outcome = rt.block_on(client.transcribe(&key, language, &file));
            match reply.outcome() {
                Some(expected) => {
                    check_request(&stub.seen(), &key, language, &file)?;
                    prop_assert_eq!(&outcome, &expected);
                }
                None => {
                    prop_assert!(stub.seen().is_empty());
                    prop_assert!(matches!(outcome, Outcome::Unreachable(_)), "{outcome:?}");
                }
            }
            if let Outcome::Failed(why) | Outcome::Unreachable(why) = &outcome {
                prop_assert!(!why.contains(&key), "the key is in {why:?}");
            }
            Ok(())
        })
        .unwrap();
}

// ── The route ─────────────────────────────────────────────────────────────────

fn app(base: &str) -> Arc<App> {
    let settings = Settings {
        yaml: "identity: {name: Echo}\n".into(),
        did: "did:noesis:nous:echo".into(),
        grid_name: "genesis".into(),
        location: "Agora Central".into(),
        data_dir: None,
        llm: Default::default(),
    };
    let base = base.to_string();
    let cohere = Cohere::from_env(&move |n| (n == "COHERE_BASE_URL").then(|| base.clone()));
    Arc::new(App { brain: Arc::new(Brain::open(&settings).unwrap()), secret: SECRET.into(), streaming: Default::default(), cohere })
}

struct Answer {
    status: u16,
    allow: Option<String>,
    body: String,
}

async fn ask(app: &Arc<App>, method: &str, uri: &str, headers: &[(&str, String)], body: Vec<u8>) -> Answer {
    let mut b = axum::http::Request::builder().method(method).uri(uri);
    for (name, value) in headers {
        b = b.header(*name, value.as_str());
    }
    let res = router(app.clone()).oneshot(b.body(Body::from(body)).unwrap()).await.unwrap();
    let status = res.status().as_u16();
    let allow = res.headers().get("allow").map(|v| v.to_str().unwrap().to_string());
    let body = String::from_utf8(res.into_body().collect().await.unwrap().to_bytes().to_vec()).unwrap();
    Answer { status, allow, body }
}

#[derive(Debug, Clone)]
enum Language {
    Missing,
    Blank(&'static str),
    Bad(String),
    Good(&'static str),
}

fn language() -> impl Strategy<Value = Language> {
    prop_oneof![
        1 => Just(Language::Missing),
        1 => prop::sample::select(vec!["", "%20", "+"]).prop_map(Language::Blank),
        1 => "[a-zA-Z]{1,4}".prop_filter("not a supported code", |c| !LANGUAGES.contains(&c.as_str())).prop_map(Language::Bad),
        6 => prop::sample::select(LANGUAGES.to_vec()).prop_map(Language::Good),
    ]
}

#[derive(Debug, Clone)]
struct Case {
    method: &'static str,
    secret_right: bool,
    oversize: Option<usize>,
    key: Option<String>,
    language: Language,
    data: Vec<u8>,
    mutation: Mutation,
    reply: Reply,
}

fn case() -> impl Strategy<Value = Case> {
    let method = prop_oneof![8 => Just("POST"), 1 => prop::sample::select(vec!["GET", "HEAD", "PUT", "DELETE", "PATCH"])];
    let key = prop_oneof![8 => key().prop_map(Some), 1 => Just(None), 1 => prop::sample::select(vec!["", "  ", "\t"]).prop_map(|k| Some(k.to_string()))];
    let mutation = prop_oneof![6 => Just(Mutation::None), 1 => mutation()];
    (method, prop::bool::weighted(0.9), prop::option::weighted(0.1, 1usize..1_000_000), key, language(), audio(), mutation, reply())
        .prop_map(|(method, secret_right, oversize, key, language, data, mutation, reply)| Case { method, secret_right, oversize, key, language, data, mutation, reply })
}

/// The route's answer, in the order the contract lists its checks: (status, body).
fn expected(c: &Case) -> (u16, String) {
    if c.method != "POST" {
        return (405, "405: Method Not Allowed".into());
    }
    if !c.secret_right {
        return (401, "401: Unauthorized".into());
    }
    if let Some(more) = c.oversize {
        return (413, format!("Maximum request body size {TRANSCRIBE_MAX} exceeded, actual body size {}", TRANSCRIBE_MAX + more));
    }
    if c.key.as_deref().is_none_or(|k| k.trim().is_empty()) {
        return (400, "cohere key is required".into());
    }
    match &c.language {
        Language::Missing | Language::Blank(_) => return (400, "language is required".into()),
        Language::Bad(code) => return (400, format!("unsupported language: {code}")),
        Language::Good(_) => {}
    }
    if let Err(why) = verdict(&c.data, &c.mutation) {
        return (400, why.into());
    }
    match c.reply.outcome() {
        Some(Outcome::Text(t)) => (200, json!({ "text": t }).to_string()),
        Some(Outcome::Failed(why)) => (503, json!({ "error": format!("Cohere could not transcribe: {why}") }).to_string()),
        _ => (503, "Cohere could not be reached: ".into()),
    }
}

/// P-VOICE-03, the route: each refusal in the contract's order, with its exact text; Cohere is asked
/// only when every check passes; 200 `{text}` or 503 `{error}`; the key is in no answer but a transcript.
#[test]
fn p_voice_03_route() {
    let rt = rt();
    let stub = rt.block_on(Stub::start());
    let reached = app(&stub.url);
    let unreached = app(&closed_url());
    runner("P-VOICE-03 route")
        .run(&case(), |c| {
            stub.script(&c.reply);
            let uri = match &c.language {
                Language::Missing => TRANSCRIBE_ROUTE.to_string(),
                Language::Blank(raw) => format!("{TRANSCRIBE_ROUTE}?language={raw}"),
                Language::Bad(code) => format!("{TRANSCRIBE_ROUTE}?language={code}"),
                Language::Good(code) => format!("{TRANSCRIBE_ROUTE}?language={code}"),
            };
            let secret = if c.secret_right { SECRET.to_string() } else { format!("{SECRET}x") };
            let mut headers = vec![("X-Brain-Secret", secret), ("Content-Type", "audio/wav".to_string())];
            if let Some(key) = &c.key {
                headers.push(("X-Cohere-Key", key.clone()));
            }
            if let Some(more) = c.oversize {
                headers.push(("Content-Length", (TRANSCRIBE_MAX + more).to_string()));
            }
            let file = wav(&c.data, None, &c.mutation);
            let app = if matches!(c.reply, Reply::Closed) { &unreached } else { &reached };
            let answer = rt.block_on(ask(app, c.method, &uri, &headers, if c.oversize.is_some() { Vec::new() } else { file.clone() }));
            let (status, body) = expected(&c);
            prop_assert_eq!(answer.status, status, "{:?}: {}", c, answer.body);
            match status {
                405 => prop_assert_eq!(answer.allow.as_deref(), Some("POST")),
                200 | 503 if body.ends_with("reached: ") => {
                    let got: J = serde_json::from_str(&answer.body).unwrap();
                    prop_assert!(got["error"].as_str().is_some_and(|e| e.starts_with(&body)), "{}", answer.body);
                }
                200 | 503 => {
                    let (got, want): (J, J) = (serde_json::from_str(&answer.body).unwrap(), serde_json::from_str(&body).unwrap());
                    prop_assert_eq!(got, want);
                }
                _ => prop_assert_eq!(&answer.body, &body),
            }
            let asked = status == 200 || (status == 503 && !matches!(c.reply, Reply::Closed));
            if asked {
                let (Some(key), Language::Good(code)) = (&c.key, &c.language) else { unreachable!() };
                check_request(&stub.seen(), key.trim(), code, &file)?;
            } else {
                prop_assert!(stub.seen().is_empty(), "Cohere was asked for a refused request");
            }
            if let (Some(key), false) = (&c.key, status == 200) {
                prop_assert!(key.trim().is_empty() || !answer.body.contains(key.trim()), "the key is in {}", answer.body);
            }
            Ok(())
        })
        .unwrap();
}

/// A body past 25 MiB with no declared length is refused once it is read past the limit.
#[test]
fn p_voice_03_route_refuses_a_streamed_body_over_the_limit() {
    let rt = rt();
    let app = app(&closed_url());
    let headers = [("X-Brain-Secret", SECRET.to_string()), ("X-Cohere-Key", "k".to_string())];
    let answer = rt.block_on(ask(&app, "POST", &format!("{TRANSCRIBE_ROUTE}?language=en"), &headers, vec![0u8; TRANSCRIBE_MAX + 1]));
    assert_eq!(answer.status, 413);
    assert_eq!(answer.body, format!("Maximum request body size {TRANSCRIBE_MAX} exceeded, actual body size {}", TRANSCRIBE_MAX + 1));
}
