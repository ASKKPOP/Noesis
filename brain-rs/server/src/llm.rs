//! The model clients, as the Python Brain's `llm/` package calls them: the Ollama client
//! (`OllamaAdapter`, over httpx), the Claude client (`ClaudeAdapter`, over the Anthropic SDK)
//! and the router that tries one model after another (`ModelRouter`).
//!
//! What a model server is sent, and how each reply or failure is read, is fixed by
//! `brain/parity/fixtures/llm_wire.json`. The error texts are Python's: httpx's status
//! messages and the SDK's `Error code: N - {repr of the body}`, because the chat route hands
//! them to the app.
//!
//! Each client is split into pure parts (the body it writes, how it reads a reply) and the
//! I/O around them, so the parts can be checked without a server.

use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use noesis_brain::json::{self, dumps_compact, Object, Value};
use noesis_brain::pytext::{py_repr, strip, truthy};
use reqwest::header::{HeaderMap, ACCEPT, CONTENT_TYPE, LOCATION};

mod cloud;
pub mod usage;
pub use cloud::{OpenAi, OPENAI_MODEL, OPENAI_MODELS};

const REASONING_TAGS: [&str; 4] = ["think", "thinking", "reasoning", "analysis"];

/// Some local models include reasoning in content instead of their separate channel.
pub(crate) fn has_reasoning_marker(text: &str) -> bool {
    text.split('<').skip(1).any(|tag| {
        let tag = tag.trim_start();
        let tag = tag.strip_prefix('/').unwrap_or(tag).trim_start();
        let name = tag.split(|c: char| !c.is_alphanumeric() && c != '_').next().unwrap_or_default();
        REASONING_TAGS.iter().any(|t| name.eq_ignore_ascii_case(t))
    })
}

/// Keep only the answer after the last closing marker. An unfinished span has no safe answer.
pub(crate) fn visible_answer(text: &str) -> &str {
    let answer = text.rmatch_indices("</").find_map(|(i, _)| {
        let (name, rest) = text[i + 2..].split_once('>')?;
        REASONING_TAGS.iter().any(|t| name.trim().eq_ignore_ascii_case(t)).then_some(rest)
    }).unwrap_or(text);
    if has_reasoning_marker(answer) { "" } else { strip(answer) }
}

/// `GenerateOptions`. `purpose` only names the call in Python's logs, so it is not kept.
#[derive(Debug, Clone, PartialEq)]
pub struct Options {
    pub temperature: f64,
    pub max_tokens: i64,
    pub system_prompt: Option<String>,
    pub stop_sequences: Vec<String>,
    pub json_mode: bool,
    pub ollama_schema: Option<Value>,
    pub think: Option<bool>,
    pub deep_reasoning: bool,
    /// Images for the first user message (chat, D-APP-17); none sends the request as before.
    pub images: Vec<crate::chat_images::Image>,
}

impl Default for Options {
    fn default() -> Self {
        Options { temperature: 0.7, max_tokens: 2048, system_prompt: None, stop_sequences: Vec::new(), json_mode: false, ollama_schema: None, think: None, deep_reasoning: false, images: Vec::new() }
    }
}

/// `LLMResponse`, less the timing. `text` is whatever the reply held there: Python does not
/// check that it is a string, and the chat route fails (500) when it is not.
#[derive(Debug, Clone, PartialEq)]
pub struct Reply {
    pub text: Value,
    pub model: Value,
    pub provider: &'static str,
    pub usage: Object,
}

/// How a call fails.
#[derive(Debug, Clone, PartialEq)]
pub enum Failure {
    /// An `LLMError`, as `str(error)`: `[ollama] HTTP error: …`.
    Llm(String),
    /// Any other exception: it escapes the route and the server answers 500.
    Crash(&'static str),
}

pub type Outcome<T> = Result<T, Failure>;

/// `str(httpx.URL(base).join(path))` for the clients' fixed paths: the base keeps its own
/// path, and the client's path is added after it.
pub fn join_url(base: &url::Url, path: &str) -> url::Url {
    let mut url = base.clone();
    let mut joined = base.path().trim_end_matches('/').to_string();
    joined.push('/');
    joined.push_str(path.trim_start_matches('/'));
    url.set_path(&joined);
    url
}

/// `response.raise_for_status()`'s message for a status outside 2xx.
pub fn httpx_status_message(status: u16, reason: &str, url: &str, location: Option<&str>) -> String {
    let kind = match status / 100 {
        1 => "Informational response",
        3 => "Redirect response",
        4 => "Client error",
        5 => "Server error",
        _ => "Invalid status code",
    };
    let redirect = match location {
        Some(location) if matches!(status, 301 | 302 | 303 | 307 | 308) => format!("\nRedirect location: '{location}'"),
        _ => String::new(),
    };
    format!(
        "{kind} '{status} {reason}' for url '{url}'{redirect}\nFor more information check: https://developer.mozilla.org/en-US/docs/Web/HTTP/Status/{status}"
    )
}

/// `json.loads(response.content)`: the bytes are read as UTF-8 (a leading byte-order mark is
/// dropped, as Python's encoding detection does). `None` where Python raises.
pub fn loads_bytes(body: &[u8]) -> Option<Value> {
    let body = body.strip_prefix(b"\xef\xbb\xbf").unwrap_or(body);
    json::parse(std::str::from_utf8(body).ok()?)
}

fn obj(entries: Vec<(&str, Value)>) -> Value {
    Value::Object(entries.into_iter().map(|(k, v)| (k.to_string(), v)).collect())
}

fn s(text: &str) -> Value {
    Value::Str(text.to_string())
}

/// What a transport-level failure reads as in Python, without a status line.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Transport {
    /// Nothing answered at the address (httpx: `All connection attempts failed`).
    Refused,
    /// The server did not answer in time (httpx: an empty message).
    Timeout,
    /// Anything else (a name that does not resolve, a dropped connection).
    Other,
}

fn transport(e: &reqwest::Error) -> Transport {
    if e.is_timeout() {
        Transport::Timeout
    } else if e.is_connect() {
        Transport::Refused
    } else {
        Transport::Other
    }
}

/// httpx's text for a transport failure. Only a refused connection is recorded in the
/// fixtures; the other two are best effort (`brain/parity/README.md`).
fn httpx_transport_message(t: Transport, e: &str) -> String {
    match t {
        Transport::Refused => "All connection attempts failed".to_string(),
        Transport::Timeout => String::new(),
        Transport::Other => e.to_string(),
    }
}

/// What came back over HTTP: status, the reason phrase the server sent, headers, body.
#[derive(Debug, Clone)]
pub struct Answer {
    pub status: u16,
    pub reason: String,
    pub headers: HeaderMap,
    pub body: Vec<u8>,
}

async fn receive(response: reqwest::Response) -> Result<Answer, reqwest::Error> {
    let status = response.status();
    // httpx repeats the server's own reason phrase; hyper keeps it when it is not the usual one.
    let reason = response
        .extensions()
        .get::<hyper::ext::ReasonPhrase>()
        .map(|r| String::from_utf8_lossy(r.as_bytes()).into_owned())
        .unwrap_or_else(|| status.canonical_reason().unwrap_or("").to_string());
    let headers = response.headers().clone();
    let body = response.bytes().await?.to_vec();
    Ok(Answer { status: status.as_u16(), reason, headers, body })
}

fn client(timeout: Duration, connect: Duration) -> reqwest::Client {
    crate::tls::client_builder()
        .redirect(reqwest::redirect::Policy::none()) // neither httpx nor the SDK follows redirects
        .connect_timeout(connect)
        .read_timeout(timeout)
        .build()
        .expect("a client with only timeouts and a TLS config always builds")
}

// ── Ollama ────────────────────────────────────────────────────────────────────

/// `OllamaAdapter`.
pub struct Ollama {
    pub model: Value,
    pub base: url::Url,
    http: reqwest::Client,
    pub(crate) report_missing_model: bool,
    /// D-MIND-15: the context window sent as `options.num_ctx` on every chat request; none (off) sends nothing.
    pub num_ctx: Option<usize>,
}

pub const OLLAMA_DEFAULT_HOST: &str = "http://localhost:11434";

impl Ollama {
    /// `OllamaAdapter(model, base_url)`: the base loses trailing slashes, as Python strips them.
    pub fn new(model: Value, base_url: &str) -> Result<Ollama, String> {
        let base = url::Url::parse(base_url.trim_end_matches('/')).map_err(|e| format!("OLLAMA_HOST {base_url:?}: {e}"))?;
        Ok(Ollama { model, base, http: client(Duration::from_secs(120), Duration::from_secs(120)), num_ctx: None, report_missing_model: false })
    }

    /// Restricted civic proposal text may only reach the selected local model.
    /// Pin the usual loopback name and disable ambient HTTP proxy/redirects.
    pub(crate) async fn private_loopback(&self) -> Option<Self> {
        if !local_schema_supported(&self.base, &self.model) { return None; }
        let Value::Str(name) = &self.model else { return None; };
        let lower = name.to_ascii_lowercase();
        let tag = lower.strip_suffix(":latest").unwrap_or(&lower);
        if tag.ends_with("-cloud") || tag.ends_with(":cloud") { return None; }
        let mut base = self.base.clone();
        if base.host_str().is_some_and(|host| host.eq_ignore_ascii_case("localhost")) {
            base.set_host(Some("127.0.0.1")).ok()?;
        }
        let http = crate::tls::client_builder().no_proxy().redirect(reqwest::redirect::Policy::none())
            .connect_timeout(Duration::from_secs(5)).read_timeout(Duration::from_secs(120)).build().ok()?;
        // Loopback alone is insufficient: Ollama can proxy an upstream model by alias.
        // Send only the model name to the metadata API before any proposal text.
        let response = http.post(join_url(&base, "api/show"))
            .header("content-type", "application/json").body(serde_json::json!({"model": name}).to_string())
            .send().await.ok()?;
        if response.status() != reqwest::StatusCode::OK { return None; }
        let metadata: serde_json::Value = serde_json::from_slice(&response.bytes().await.ok()?).ok()?;
        if !metadata.as_object().is_some_and(|row| {
            ["remote_model", "remote_host"].iter().all(|key| row.get(*key).is_none_or(|v| v.as_str() == Some("")))
                && row.get("model_info").and_then(|v| v.as_object()).is_some_and(|info| !info.is_empty())
        }) { return None; }
        Some(Self { model: self.model.clone(), base, http, num_ctx: self.num_ctx, report_missing_model: self.report_missing_model })
    }

    pub fn url(&self, path: &str) -> url::Url {
        join_url(&self.base, path)
    }

    pub async fn generate(&self, prompt: &str, options: &Options) -> Outcome<Reply> {
        let answer = self.chat_answer(prompt, options).await?;
        if let Some(error) = self.missing_model(&answer) {
            return Err(error);
        }
        read_ollama_chat(&answer, self.url("api/chat").as_str(), &self.model)
    }

    pub(crate) async fn chat_answer(&self, prompt: &str, options: &Options) -> Outcome<Answer> {
        let schema = local_schema_supported(&self.base, &self.model);
        let body = ollama_chat_body_with_schema(&self.model, prompt, options, self.num_ctx, schema)?;
        let url = self.url("api/chat");
        let sent = self.http.post(url.clone()).header(CONTENT_TYPE, "application/json").header(ACCEPT, "*/*").body(body).send().await;
        let answer = match sent {
            Ok(response) => receive(response).await,
            Err(e) => Err(e),
        };
        match answer {
            Ok(answer) => Ok(answer),
            Err(e) => Err(Failure::Llm(format!("[ollama] HTTP error: {}", httpx_transport_message(transport(&e), &e.to_string())))),
        }
    }

    /// Whether this model reads images, as the server's `/api/show` says (P-CHATIMG-03); `None` when the
    /// server does not answer or does not say.
    pub async fn sees_images(&self) -> Option<bool> {
        let body = dumps_compact(&obj(vec![("model", self.model.clone())]))?;
        let response = self.http.post(self.url("api/show")).header(CONTENT_TYPE, "application/json").header(ACCEPT, "*/*").body(body).send().await.ok()?;
        let answer = receive(response).await.ok()?;
        if !(200..300).contains(&answer.status) {
            return None;
        }
        crate::chat_images::sees_images(loads_bytes(&answer.body).as_ref())
    }

    async fn tags(&self) -> Result<Answer, reqwest::Error> {
        let response = self.http.get(self.url("api/tags")).header(ACCEPT, "*/*").send().await?;
        receive(response).await
    }

    pub async fn list_models(&self) -> Outcome<Vec<Value>> {
        match self.tags().await {
            Ok(answer) => read_ollama_tags(&answer, self.url("api/tags").as_str()),
            Err(e) => Err(Failure::Llm(format!(
                "[ollama] Cannot list models: {}",
                httpx_transport_message(transport(&e), &e.to_string())
            ))),
        }
    }

    pub async fn is_available(&self) -> bool {
        matches!(self.tags().await, Ok(answer) if answer.status == 200)
    }
}

pub(crate) fn local_schema_supported(base: &url::Url, model: &Value) -> bool {
    if !matches!(model, Value::Str(name) if !name.ends_with("-cloud") && !name.ends_with(":cloud")) {
        return false;
    }
    match base.host() {
        Some(url::Host::Domain(host)) => host.eq_ignore_ascii_case("localhost"),
        Some(url::Host::Ipv4(ip)) => ip.is_loopback(),
        Some(url::Host::Ipv6(ip)) => ip.is_loopback(),
        None => false,
    }
}

fn ollama_format(options: &Options, schema_supported: bool) -> Option<Value> {
    options.json_mode.then(|| {
        options.ollama_schema.as_ref().filter(|_| schema_supported).cloned().unwrap_or_else(|| s("json"))
    })
}

/// The `/api/chat` request body `OllamaAdapter.generate` sends; with `num_ctx` (D-MIND-15, P-COMPACT-06) the
/// options end with it, otherwise the body is Python's.
pub fn ollama_chat_body(model: &Value, prompt: &str, options: &Options, num_ctx: Option<usize>) -> Outcome<String> {
    ollama_chat_body_with_schema(model, prompt, options, num_ctx, false)
}

fn ollama_chat_body_with_schema(
    model: &Value, prompt: &str, options: &Options, num_ctx: Option<usize>, schema_supported: bool,
) -> Outcome<String> {
    let mut messages = Vec::new();
    if let Some(system) = options.system_prompt.as_deref().filter(|p| !p.is_empty()) {
        messages.push(obj(vec![("role", s("system")), ("content", s(system))]));
    }
    messages.push(obj(vec![("role", s("user")), ("content", s(prompt))]));
    let messages = crate::chat_images::ollama_with_images(messages, &options.images);
    let mut model_options = vec![("temperature", Value::Float(options.temperature)), ("num_predict", Value::Int(options.max_tokens))];
    if !options.stop_sequences.is_empty() {
        model_options.push(("stop", Value::List(options.stop_sequences.iter().map(|x| s(x)).collect())));
    }
    if let Some(n) = num_ctx {
        model_options.push(("num_ctx", Value::Int(n as i64)));
    }
    let think = ollama_chat_thinking(model, options, schema_supported)?;
    let mut payload = vec![
        ("model", model.clone()),
        ("messages", Value::List(messages)),
        ("stream", Value::Bool(false)),
        ("options", obj(model_options)),
        ("think", think),
    ];
    if let Some(format) = ollama_format(options, schema_supported) {
        payload.push(("format", format));
    }
    dumps_compact(&obj(payload)).ok_or(Failure::Crash("ValueError"))
}

fn ollama_chat_thinking(model: &Value, options: &Options, local: bool) -> Outcome<Value> {
    if options.think == Some(true) {
        return Ok(Value::Bool(true));
    }
    let Value::Str(name) = model else {
        return Err(Failure::Crash("AttributeError"));
    };
    let family = name.split(':').next().unwrap_or(name);
    if local && options.deep_reasoning && options.json_mode && options.think.is_none() {
        match family {
            "qwen3" => return Ok(Value::Bool(true)),
            "gpt-oss" => return Ok(s("high")),
            _ => {}
        }
    }
    // gpt-oss cannot switch reasoning off; "low" is its floor.
    Ok(if name.starts_with("gpt-oss") { s("low") } else { Value::Bool(false) })
}

fn ollama_status_error(answer: &Answer, url: &str) -> Option<String> {
    if (200..300).contains(&answer.status) {
        return None;
    }
    let location = answer.headers.get(LOCATION).map(|v| String::from_utf8_lossy(v.as_bytes()).into_owned());
    Some(httpx_status_message(answer.status, &answer.reason, url, location.as_deref()))
}

impl Ollama {
    fn missing_model(&self, answer: &Answer) -> Option<Failure> {
        let Value::Str(name) = &self.model else { return None };
        if !self.report_missing_model || answer.status != 404 { return None; }
        let body: serde_json::Value = serde_json::from_slice(&answer.body).ok()?;
        let error = body["error"].as_str()?;
        (error.starts_with("model ") && error.contains("not found"))
            .then(|| Failure::Llm(format!("Ollama model {name} is not installed. Choose an installed model in Nous Settings.")))
    }
}

/// How `OllamaAdapter.generate` reads what `/api/chat` answered.
pub fn read_ollama_chat(answer: &Answer, url: &str, model: &Value) -> Outcome<Reply> {
    if let Some(message) = ollama_status_error(answer, url) {
        return Err(Failure::Llm(format!("[ollama] HTTP error: {message}")));
    }
    let Some(data) = loads_bytes(&answer.body) else { return Err(Failure::Crash("JSONDecodeError")) };
    let Value::Object(data) = data else { return Err(Failure::Crash("AttributeError")) };
    let text = match json::get(&data, "message") {
        None => s(""),
        Some(Value::Object(message)) => json::get(message, "content").cloned().unwrap_or_else(|| s("")),
        Some(_) => return Err(Failure::Crash("AttributeError")),
    };
    let mut usage = Object::new();
    for (from, to) in [("prompt_eval_count", "prompt_tokens"), ("eval_count", "completion_tokens")] {
        if let Some(v) = json::get(&data, from) {
            usage.push((to.to_string(), v.clone()));
        }
    }
    Ok(Reply { text, model: model.clone(), provider: "ollama", usage })
}

/// How `OllamaAdapter.list_models` reads what `/api/tags` answered:
/// `[m["name"] for m in data.get("models", [])]`.
pub fn read_ollama_tags(answer: &Answer, url: &str) -> Outcome<Vec<Value>> {
    if let Some(message) = ollama_status_error(answer, url) {
        return Err(Failure::Llm(format!("[ollama] Cannot list models: {message}")));
    }
    let Some(data) = loads_bytes(&answer.body) else { return Err(Failure::Crash("JSONDecodeError")) };
    let Value::Object(data) = data else { return Err(Failure::Crash("AttributeError")) };
    match json::get(&data, "models") {
        None => Ok(Vec::new()),
        Some(Value::List(models)) => models
            .iter()
            .map(|m| match m {
                Value::Object(m) => json::get(m, "name").cloned().ok_or(Failure::Crash("KeyError")),
                _ => Err(Failure::Crash("TypeError")),
            })
            .collect(),
        // Iterating an empty dict or string gives nothing; anything else cannot be indexed by "name".
        Some(Value::Object(o)) if o.is_empty() => Ok(Vec::new()),
        Some(Value::Str(t)) if t.is_empty() => Ok(Vec::new()),
        Some(_) => Err(Failure::Crash("TypeError")),
    }
}

// ── Claude ────────────────────────────────────────────────────────────────────

pub const ANTHROPIC_DEFAULT_BASE: &str = "https://api.anthropic.com";
pub const ANTHROPIC_VERSION: &str = "2023-06-01";
/// The SDK's `DEFAULT_MAX_RETRIES`.
pub const CLAUDE_MAX_RETRIES: u32 = 2;
/// What `ClaudeAdapter.list_models` returns: a fixed list.
pub const CLAUDE_MODELS: [&str; 3] = ["claude-opus-4-6", "claude-sonnet-4-6", "claude-haiku-4-5-20251001"];

/// P-OMLX-01: only a literal loopback HTTP origin, with localhost pinned to IPv4.
pub fn omlx_origin(raw: &str) -> Result<url::Url, String> {
    let invalid = || "[omlx] The server must be an HTTP loopback origin (127.0.0.1, localhost or [::1]).".to_string();
    let authority = raw.strip_prefix("http://").ok_or_else(invalid)?;
    let authority = authority.strip_suffix('/').unwrap_or(authority);
    for (host, pinned) in [("127.0.0.1", "127.0.0.1"), ("localhost", "127.0.0.1"), ("[::1]", "[::1]")] {
        if let Some(suffix) = authority.strip_prefix(host) {
            let port = if suffix.is_empty() {
                80
            } else {
                let text = suffix.strip_prefix(':').ok_or_else(invalid)?;
                if !text.bytes().all(|b| b.is_ascii_digit()) {
                    return Err(invalid());
                }
                text.parse::<u16>().ok().filter(|&port| port != 0).ok_or_else(invalid)?
            };
            return url::Url::parse(&format!("http://{pinned}:{port}")).map_err(|_| invalid());
        }
    }
    Err(invalid())
}

/// `ClaudeAdapter`.
pub struct Claude {
    pub model: Value,
    provider: &'static str,
    key: String,
    pub base: url::Url,
    http: reqwest::Client,
    /// Set once the model has refused `temperature`; from then on it is not sent (P-CLAUDETEMP-01).
    omit_temperature: AtomicBool,
    /// D-MIND-15: the window compaction works to (200,000) when the setting is on; nothing is sent for it.
    pub window: Option<usize>,
}

/// A failed call to the Messages API, as the SDK raises it.
#[derive(Debug, Clone, PartialEq)]
pub struct ApiError {
    pub status: Option<u16>,
    pub message: String,
}

/// The fields of a Messages API request, in the order the SDK writes them.
#[derive(Debug, Clone, PartialEq)]
pub struct MessagesRequest {
    pub max_tokens: i64,
    pub messages: Value,
    pub model: Value,
    pub stop_sequences: Vec<String>,
    pub system: Option<String>,
    pub temperature: Option<f64>,
    /// The tools offered (`generate_with_tools`), written last.
    pub tools: Option<Value>,
}

impl MessagesRequest {
    pub fn body(&self) -> Outcome<String> {
        let mut fields = vec![("max_tokens", Value::Int(self.max_tokens)), ("messages", self.messages.clone()), ("model", self.model.clone())];
        if !self.stop_sequences.is_empty() {
            fields.push(("stop_sequences", Value::List(self.stop_sequences.iter().map(|x| s(x)).collect())));
        }
        if let Some(system) = &self.system {
            fields.push(("system", s(system)));
        }
        if let Some(t) = self.temperature {
            fields.push(("temperature", Value::Float(t)));
        }
        if let Some(tools) = &self.tools {
            fields.push(("tools", tools.clone()));
        }
        // Python's SDK refuses NaN here too, inside `messages.create`, so it becomes an API error.
        dumps_compact(&obj(fields)).ok_or_else(|| Failure::Llm("[claude] API error: Out of range float values are not JSON compliant".into()))
    }
}

/// The SDK's `_make_status_error_from_response` message.
pub fn sdk_status_message(status: u16, body: &[u8]) -> String {
    let text = String::from_utf8_lossy(body);
    let text = strip(&text);
    match json::parse(text) {
        Some(value) => format!("Error code: {status} - {}", py_repr(&value)),
        None if !text.is_empty() => text.to_string(),
        None => format!("Error code: {status}"),
    }
}

/// The SDK's `_should_retry` for a status outside 2xx.
pub fn sdk_should_retry(status: u16, headers: &HeaderMap) -> bool {
    match headers.get("x-should-retry").map(|v| v.as_bytes()) {
        Some(b"true") => return true,
        Some(b"false") => return false,
        _ => {}
    }
    matches!(status, 408 | 409 | 429) || status >= 500
}

/// `float(text)` for a header value: surrounding whitespace allowed, as Python allows it.
fn py_float(text: &str) -> Option<f64> {
    let t = strip(text);
    if t.is_empty() || t.contains("__") || t.starts_with('_') || t.ends_with('_') {
        return None;
    }
    t.replace('_', "").parse().ok()
}

/// The SDK's `_calculate_retry_timeout`: what the server asks for when it is 0–60 s, else
/// 0.5 s doubling per retry (at most 8 s), less up to a quarter.
pub fn sdk_retry_delay(retries_taken: u32, headers: Option<&HeaderMap>, jitter: f64) -> Duration {
    let asked = headers.and_then(|h| {
        let get = |name: &str| h.get(name).and_then(|v| v.to_str().ok()).and_then(py_float);
        get("retry-after-ms").map(|ms| ms / 1000.0).or_else(|| get("retry-after"))
    });
    if let Some(secs) = asked.filter(|s| *s > 0.0 && *s <= 60.0) {
        return Duration::from_secs_f64(secs);
    }
    let backoff = (0.5 * 2f64.powi(retries_taken.min(1000) as i32)).min(8.0);
    Duration::from_secs_f64((backoff * (1.0 - 0.25 * jitter)).max(0.0))
}

/// A number in [0, 1) from the clock, for the retry jitter (no random source is needed here).
fn jitter() -> f64 {
    let nanos = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.subsec_nanos());
    f64::from(nanos % 1_000_000) / 1_000_000.0
}

/// How the SDK reads a 2xx body and `ClaudeAdapter.generate` takes its text (P-CLAUDETEXT-01):
/// `"".join(b.text for b in response.content or [] if getattr(b, "type", None) == "text")` — every
/// text block in order; thinking, tool and other blocks are skipped. The SDK builds the message
/// without validating it, so only what is touched decides the outcome.
pub fn read_claude_message(body: &[u8], model: &Value) -> Outcome<Reply> {
    let Some(Value::Object(message)) = loads_bytes(body) else { return Err(Failure::Crash("AttributeError")) };
    let text = s(&claude_text(json::get(&message, "content"))?);
    let usage = match json::get(&message, "usage") {
        Some(Value::Object(u)) => vec![
            ("prompt_tokens".to_string(), json::get(u, "input_tokens").cloned().unwrap_or(Value::Null)),
            ("completion_tokens".to_string(), json::get(u, "output_tokens").cloned().unwrap_or(Value::Null)),
        ],
        u if !truthy(u) => Object::new(),
        _ => return Err(Failure::Crash("AttributeError")),
    };
    Ok(Reply { text, model: model.clone(), provider: "claude", usage })
}

/// The text blocks of a reply's `content`, joined in order. Iterating a string or an object (its
/// characters, its keys) finds no blocks; a number or `true` cannot be iterated (TypeError); a
/// `text` block whose `text` is not a string fails the join (TypeError).
pub fn claude_text(content: Option<&Value>) -> Outcome<String> {
    let blocks = match content {
        c if !truthy(c) => return Ok(String::new()),
        Some(Value::List(l)) => l,
        Some(Value::Str(_) | Value::Object(_)) => return Ok(String::new()),
        _ => return Err(Failure::Crash("TypeError")),
    };
    let mut text = String::new();
    for b in blocks {
        let Value::Object(b) = b else { continue }; // getattr(block, "type", None) on a non-block is None
        if json::get(b, "type") == Some(&s("text")) {
            match json::get(b, "text") {
                Some(Value::Str(part)) => text.push_str(part),
                _ => return Err(Failure::Crash("TypeError")),
            }
        }
    }
    Ok(text)
}

/// `rejects_temperature`: a 400 whose message names `temperature`.
pub fn rejects_temperature(error: &ApiError) -> bool {
    error.status == Some(400) && error.message.to_lowercase().contains("temperature")
}

impl Claude {
    /// `ClaudeAdapter(model, api_key)`. `base_url` is `ANTHROPIC_BASE_URL`, read by the SDK.
    pub fn new(model: Value, key: &str, base_url: Option<&str>) -> Result<Claude, String> {
        if key.is_empty() {
            return Err("[claude] No API key: set ANTHROPIC_API_KEY or pass api_key".into());
        }
        let base_url = base_url.unwrap_or(ANTHROPIC_DEFAULT_BASE);
        let base = url::Url::parse(base_url).map_err(|e| format!("ANTHROPIC_BASE_URL {base_url:?}: {e}"))?;
        Ok(Claude {
            model,
            provider: "claude",
            key: key.to_string(),
            base,
            http: client(Duration::from_secs(600), Duration::from_secs(5)),
            omit_temperature: AtomicBool::new(false),
            window: None,
        })
    }

    pub fn new_omlx(model: Value, key: &str, origin: &str) -> Result<Self, String> {
        if !matches!(&model, Value::Str(name) if !name.trim().is_empty()) {
            return Err("[omlx] Choose an installed oMLX model.".into());
        }
        let base = omlx_origin(origin)?;
        let http = crate::tls::client_builder()
            .no_proxy()
            .redirect(reqwest::redirect::Policy::none())
            .connect_timeout(Duration::from_secs(5))
            .read_timeout(Duration::from_secs(600))
            .build()
            .map_err(|_| "[omlx] Could not start the local API client.")?;
        Ok(Self {
            model,
            provider: "omlx",
            key: key.to_string(),
            base,
            http,
            omit_temperature: AtomicBool::new(false),
            window: None,
        })
    }

    async fn local_models(&self) -> Outcome<Vec<Value>> {
        let request = self.http.get(join_url(&self.base, "v1/models"));
        let request = if self.key.is_empty() { request } else { request.bearer_auth(&self.key) };
        let response = request.send().await
            .map_err(|_| Failure::Llm("[omlx] Could not reach the local model server.".into()))?;
        if !response.status().is_success() {
            return Err(Failure::Llm(format!("[omlx] Model list returned HTTP {}.", response.status().as_u16())));
        }
        let body = response.bytes().await.map_err(|_| Failure::Llm("[omlx] Could not read the model list.".into()))?;
        let models: serde_json::Value = serde_json::from_slice(&body)
            .map_err(|_| Failure::Llm("[omlx] The model list is not valid JSON.".into()))?;
        let data = models.get("data").and_then(|v| v.as_array())
            .ok_or_else(|| Failure::Llm("[omlx] The model list is missing data.".into()))?;
        let mut seen = std::collections::HashSet::new();
        Ok(data.iter()
            .filter(|entry| matches!(entry.get("model_type"), None | Some(serde_json::Value::Null))
                || matches!(entry.get("model_type").and_then(|kind| kind.as_str()), Some("llm" | "vlm")))
            .filter_map(|entry| entry.get("id").and_then(|id| id.as_str()))
            .filter(|id| !id.trim().is_empty() && seen.insert(*id))
            .map(s).collect())
    }

    /// `client.messages.create(...)`: the SDK's request with its retries.
    pub async fn create(&self, request: &MessagesRequest) -> Outcome<Result<Vec<u8>, ApiError>> {
        let body = request.body()?;
        let url = join_url(&self.base, "v1/messages");
        let mut retries_taken = 0;
        loop {
            let remaining = CLAUDE_MAX_RETRIES - retries_taken;
            let request = self.http.post(url.clone())
                .header(CONTENT_TYPE, "application/json")
                .header(ACCEPT, "application/json")
                .header("anthropic-version", ANTHROPIC_VERSION);
            let request = if self.key.is_empty() { request } else { request.header("x-api-key", &self.key) };
            let sent = request.body(body.clone()).send().await;
            let answer = match sent {
                Ok(response) => receive(response).await,
                Err(e) => Err(e),
            };
            match answer {
                Err(e) => {
                    if remaining > 0 {
                        tokio::time::sleep(sdk_retry_delay(retries_taken, None, jitter())).await;
                        retries_taken += 1;
                        continue;
                    }
                    let message = if e.is_timeout() { "Request timed out." } else { "Connection error." };
                    return Ok(Err(ApiError { status: None, message: message.into() }));
                }
                Ok(answer) if (200..300).contains(&answer.status) => return Ok(Ok(answer.body)),
                Ok(answer) => {
                    if remaining > 0 && sdk_should_retry(answer.status, &answer.headers) {
                        tokio::time::sleep(sdk_retry_delay(retries_taken, Some(&answer.headers), jitter())).await;
                        retries_taken += 1;
                        continue;
                    }
                    return Ok(Err(ApiError { status: Some(answer.status), message: sdk_status_message(answer.status, &answer.body) }));
                }
            }
        }
    }

    /// `ClaudeAdapter._create`: without `temperature` for a model that refuses it — the first
    /// refusal is retried once without it and remembered.
    async fn create_once_more_without_temperature(&self, mut request: MessagesRequest) -> Outcome<Vec<u8>> {
        if self.omit_temperature.load(Ordering::SeqCst) {
            request.temperature = None;
        }
        match self.create(&request).await? {
            Ok(body) => return Ok(body),
            Err(e) if request.temperature.is_none() || !rejects_temperature(&e) => {
                return Err(Failure::Llm(format!("[{}] API error: {}", self.provider, e.message)))
            }
            Err(_) => {}
        }
        self.omit_temperature.store(true, Ordering::SeqCst);
        request.temperature = None;
        self.create(&request).await?.map_err(|e| Failure::Llm(format!("[{}] API error: {}", self.provider, e.message)))
    }

    pub async fn generate(&self, prompt: &str, options: &Options) -> Outcome<Reply> {
        let request = MessagesRequest {
            max_tokens: options.max_tokens,
            messages: crate::chat_images::claude_with_images(&Value::List(vec![obj(vec![("role", s("user")), ("content", s(prompt))])]), &options.images),
            model: self.model.clone(),
            stop_sequences: options.stop_sequences.clone(),
            system: options.system_prompt.clone().filter(|p| !p.is_empty()),
            temperature: Some(options.temperature),
            tools: None,
        };
        let body = self.create_once_more_without_temperature(request).await?;
        let mut reply = read_claude_message(&body, &self.model)?;
        reply.provider = self.provider;
        Ok(reply)
    }

    /// A one-token call; any failure means "not available".
    pub async fn is_available(&self) -> bool {
        let request = MessagesRequest {
            max_tokens: 1,
            messages: Value::List(vec![obj(vec![("role", s("user")), ("content", s("hi"))])]),
            model: self.model.clone(),
            stop_sequences: Vec::new(),
            system: None,
            temperature: None,
            tools: None,
        };
        matches!(self.create(&request).await, Ok(Ok(_)))
    }
}

// ── The router ────────────────────────────────────────────────────────────────

/// One model and its inference adapter.
pub enum Adapter {
    Ollama(Ollama),
    Claude(Claude),
    Omlx(Claude),
    OpenAi(OpenAi),
}

impl Adapter {
    pub async fn generate(&self, prompt: &str, options: &Options) -> Outcome<Reply> {
        match self {
            Adapter::Ollama(a) => a.generate(prompt, options).await,
            Adapter::Claude(a) | Adapter::Omlx(a) => a.generate(prompt, options).await,
            Adapter::OpenAi(a) => a.generate(prompt, options).await,
        }
    }

    pub async fn is_available(&self) -> bool {
        match self {
            Adapter::Ollama(a) => a.is_available().await,
            Adapter::Claude(a) => a.is_available().await,
            Adapter::Omlx(a) => a.local_models().await.is_ok_and(|models| models.contains(&a.model)),
            Adapter::OpenAi(a) => a.is_available().await,
        }
    }

    pub async fn list_models(&self) -> Outcome<Vec<Value>> {
        match self {
            Adapter::Ollama(a) => a.list_models().await,
            Adapter::Claude(_) => Ok(CLAUDE_MODELS.iter().map(|m| s(m)).collect()),
            Adapter::Omlx(a) => a.local_models().await,
            Adapter::OpenAi(adapter) => Ok(vec![s(adapter.model())]),
        }
    }
}

/// `ModelRouter` with its three tiers and no cloud fallback, as a Nous off the Grid has it.
pub struct Router {
    pub usage: usage::Usage,
    pub small: Adapter,
    pub primary: Adapter,
    pub large: Adapter,
}

impl Router {
    /// Whether the model that answers a chat reads images: Claude and OpenAI do; a local model
    /// follows what its server says (`None`: it does not say). Asked of the primary model.
    pub async fn sees_images(&self) -> Option<bool> {
        match &self.primary {
            Adapter::Claude(_) | Adapter::OpenAi(_) => Some(true),
            Adapter::Omlx(_) => None,
            Adapter::Ollama(a) => a.sees_images().await,
        }
    }

    /// Why a message with images cannot be answered, when the primary model is a local one that says it
    /// reads no images (P-CHATIMG-03); `None` when it can be sent.
    pub async fn blind_to(&self, images: &[crate::chat_images::Image]) -> Option<String> {
        if images.is_empty() {
            return None;
        }
        let Adapter::Ollama(a) = &self.primary else { return None };
        if a.sees_images().await != Some(false) {
            return None;
        }
        let model = match &a.model {
            Value::Str(m) => m.clone(),
            _ => "in use".to_string(),
        };
        Some(crate::chat_images::blind_note(&model))
    }

    /// `generate(prompt, options)` on the PRIMARY tier: the primary model, then the large
    /// one. A model that is not up is passed over; one that fails with an `LLMError` is
    /// passed over and remembered; any other failure ends the call.
    pub async fn generate(&self, prompt: &str, options: &Options) -> Outcome<Reply> {
        let span = self.usage.activity.begin(crate::activity::Kind::Inference);
        let reply = self.generate_unmetered(prompt, options).await?;
        span.reply(&reply.usage);
        self.usage.record(&reply.usage);
        Ok(reply)
    }

    async fn generate_unmetered(&self, prompt: &str, options: &Options) -> Outcome<Reply> {
        // OpenAI requests carry conversation data and can bill. Use only the configured
        // adapter for this turn and surface its failure directly.
        match &self.primary {
            Adapter::OpenAi(cloud) => return cloud.generate(prompt, options).await,
            Adapter::Omlx(local) => return local.generate(prompt, options).await,
            _ => {}
        }
        let mut last_error: Option<String> = None;
        for adapter in [&self.primary, &self.large] {
            if matches!(adapter, Adapter::OpenAi(_) | Adapter::Omlx(_)) {
                continue;
            }
            if !adapter.is_available().await {
                continue;
            }
            match adapter.generate(prompt, options).await {
                Ok(reply) => return Ok(reply),
                Err(Failure::Llm(e)) => last_error = Some(e),
                Err(crash) => return Err(crash),
            }
        }
        Err(Failure::Llm(format!(
            "[router] All providers exhausted for tier=primary. Last error: {}",
            last_error.as_deref().unwrap_or("None")
        )))
    }

    pub async fn list_models(&self) -> Outcome<Vec<Value>> {
        self.primary.list_models().await
    }

    /// D-MIND-15: the context window `NOUS_CONTEXT_TOKENS` set, on every tier: Ollama is sent it as `num_ctx`; a
    /// Claude model is sent nothing new and is compacted to its 200,000. None (off): nothing is sent or compacted.
    pub fn set_context(&mut self, tokens: Option<usize>) {
        for adapter in [&mut self.small, &mut self.primary, &mut self.large] {
            match adapter {
                Adapter::Ollama(a) => a.num_ctx = tokens,
                Adapter::Claude(a) => a.window = tokens.map(|_| noesis_brain::compact::CLAUDE_WINDOW),
                Adapter::Omlx(a) => a.window = tokens,
                Adapter::OpenAi(a) => a.window = tokens,
            }
        }
    }

    /// The window compaction works to (P-COMPACT-07): the primary model's, as every tier is on one server.
    pub fn window(&self) -> Option<usize> {
        match &self.primary {
            Adapter::Ollama(a) => a.num_ctx,
            Adapter::Claude(a) | Adapter::Omlx(a) => a.window,
            Adapter::OpenAi(a) => a.window,
        }
    }

    pub async fn is_available(&self) -> bool {
        self.primary.is_available().await
    }
}


// ── Tool use (`generate_with_tools`, port piece P4L step 5a) ───────────────────
//
// Fixed by `brain/parity/fixtures/llm_tools.json`. The loop's messages are Anthropic-style: text,
// `tool_use` and `tool_result` blocks; the Ollama client turns them into its own shape.

/// `NO_TOOLS`: the error of a model that cannot use tools (Ollama says "… does not support tools").
pub const NO_TOOLS: &str = "model does not support tools";

/// `ToolSpec`: a tool the model may call.
#[derive(Debug, Clone, PartialEq)]
pub struct ToolSpec {
    pub name: String,
    pub description: String,
    pub input_schema: Value,
}

/// `ToolCall`: a call the model asked for.
#[derive(Debug, Clone, PartialEq)]
pub struct ToolCall {
    pub id: Value,
    pub name: Value,
    pub input: Value,
}

/// `LLMResponse` of a tool-use call, less the timing.
#[derive(Debug, Clone, PartialEq)]
pub struct ToolReply {
    pub text: Value,
    pub model: Value,
    pub provider: &'static str,
    pub usage: Object,
    pub tool_calls: Vec<ToolCall>,
    pub stop_reason: Value,
}

/// `str(value)` of a JSON value.
fn py_text_of(v: &Value) -> String {
    match v {
        Value::Str(t) => t.clone(),
        other => py_repr(other),
    }
}

/// `OllamaAdapter._to_ollama_messages`.
pub fn to_ollama_messages(messages: &Value, system_prompt: Option<&str>) -> Outcome<Vec<Value>> {
    let mut out = Vec::new();
    if let Some(system) = system_prompt.filter(|p| !p.is_empty()) {
        out.push(obj(vec![("role", s("system")), ("content", s(system))]));
    }
    let Value::List(messages) = messages else { return Err(Failure::Crash("TypeError")) };
    for m in messages {
        let Value::Object(m) = m else { return Err(Failure::Crash("AttributeError")) };
        let role = json::get(m, "role").cloned().unwrap_or_else(|| s("user"));
        let content = json::get(m, "content").cloned().unwrap_or_else(|| s(""));
        let blocks = match content {
            Value::Str(_) => {
                out.push(obj(vec![("role", role), ("content", content)]));
                continue;
            }
            Value::List(blocks) => blocks,
            Value::Object(o) => o.into_iter().map(|(k, _)| Value::Str(k)).collect(), // iterating a dict gives its keys
            _ => return Err(Failure::Crash("TypeError")),
        };
        let block = |b: &Value| -> Outcome<Object> {
            match b {
                Value::Object(b) => Ok(b.clone()),
                _ => Err(Failure::Crash("AttributeError")),
            }
        };
        if role == s("assistant") {
            let mut calls = Vec::new();
            let mut text = String::new();
            for b in &blocks {
                let b = block(b)?;
                if json::get(&b, "type") == Some(&s("tool_use")) {
                    let name = json::get(&b, "name").cloned().ok_or(Failure::Crash("KeyError"))?;
                    let arguments = json::get(&b, "input").cloned().unwrap_or_else(|| Value::Object(Object::new()));
                    calls.push(obj(vec![("function", obj(vec![("name", name), ("arguments", arguments)]))]));
                }
            }
            for b in &blocks {
                let b = block(b)?;
                if json::get(&b, "type") == Some(&s("text")) {
                    match json::get(&b, "text") {
                        None => {}
                        Some(Value::Str(t)) => text.push_str(t),
                        Some(_) => return Err(Failure::Crash("TypeError")), // "".join of a non-string
                    }
                }
            }
            out.push(obj(vec![("role", s("assistant")), ("content", s(&text)), ("tool_calls", Value::List(calls))]));
        } else {
            for b in &blocks {
                let b = block(b)?;
                match json::get(&b, "type") {
                    Some(Value::Str(t)) if t == "tool_result" => {
                        let content = json::get(&b, "content").map_or_else(String::new, py_text_of);
                        out.push(obj(vec![("role", s("tool")), ("content", s(&content))]));
                    }
                    Some(Value::Str(t)) if t == "text" => {
                        let text = json::get(&b, "text").cloned().unwrap_or_else(|| s(""));
                        out.push(obj(vec![("role", s("user")), ("content", text)]));
                    }
                    _ => {}
                }
            }
        }
    }
    Ok(out)
}

/// The `/api/chat` body `OllamaAdapter.generate_with_tools` sends; `num_ctx` as in [`ollama_chat_body`].
pub fn ollama_tools_body(model: &Value, messages: &Value, tools: &[ToolSpec], options: &Options, num_ctx: Option<usize>) -> Outcome<String> {
    let tools = tools
        .iter()
        .map(|t| {
            obj(vec![
                ("type", s("function")),
                ("function", obj(vec![("name", s(&t.name)), ("description", s(&t.description)), ("parameters", t.input_schema.clone())])),
            ])
        })
        .collect();
    let mut model_options = vec![("temperature", Value::Float(options.temperature)), ("num_predict", Value::Int(options.max_tokens))];
    if let Some(n) = num_ctx {
        model_options.push(("num_ctx", Value::Int(n as i64)));
    }
    let payload = obj(vec![
        ("model", model.clone()),
        ("messages", Value::List(crate::chat_images::ollama_with_images(to_ollama_messages(messages, options.system_prompt.as_deref())?, &options.images))),
        ("tools", Value::List(tools)),
        ("stream", Value::Bool(false)),
        ("options", obj(model_options)),
    ]);
    dumps_compact(&payload).ok_or(Failure::Crash("ValueError"))
}

/// How `OllamaAdapter.generate_with_tools` reads what `/api/chat` answered.
pub fn read_ollama_tools(answer: &Answer, url: &str, model: &Value) -> Outcome<ToolReply> {
    if answer.status == 400 && String::from_utf8_lossy(&answer.body).contains("does not support tools") {
        return Err(Failure::Llm(format!("[ollama] {NO_TOOLS}")));
    }
    if let Some(message) = ollama_status_error(answer, url) {
        return Err(Failure::Llm(format!("[ollama] HTTP error: {message}")));
    }
    let Some(data) = loads_bytes(&answer.body) else { return Err(Failure::Crash("JSONDecodeError")) };
    let Value::Object(data) = data else { return Err(Failure::Crash("AttributeError")) };
    let message = match json::get(&data, "message") {
        None => Object::new(),
        Some(Value::Object(m)) => m.clone(),
        Some(_) => return Err(Failure::Crash("AttributeError")),
    };
    let mut tool_calls = Vec::new();
    let raw = json::get(&message, "tool_calls");
    let calls: Vec<Value> = if !truthy(raw) {
        Vec::new()
    } else {
        match raw {
            Some(Value::List(l)) => l.clone(),
            Some(Value::Object(o)) => o.iter().map(|(k, _)| Value::Str(k.clone())).collect(),
            Some(Value::Str(t)) => t.chars().map(|c| Value::Str(c.to_string())).collect(),
            _ => return Err(Failure::Crash("TypeError")),
        }
    };
    for (i, c) in calls.iter().enumerate() {
        let Value::Object(c) = c else { return Err(Failure::Crash("AttributeError")) };
        let function = match json::get(c, "function") {
            None => Object::new(),
            Some(Value::Object(f)) => f.clone(),
            Some(_) => return Err(Failure::Crash("AttributeError")),
        };
        let mut input = json::get(&function, "arguments").cloned().unwrap_or_else(|| Value::Object(Object::new()));
        if let Value::Str(text) = &input {
            input = json::parse(if text.is_empty() { "{}" } else { text }).unwrap_or_else(|| Value::Object(Object::new()));
        }
        let name = json::get(&function, "name").cloned().unwrap_or_else(|| s(""));
        tool_calls.push(ToolCall { id: s(&format!("call_{}", i + 1)), name, input });
    }
    let mut usage = Object::new();
    for (from, to) in [("prompt_eval_count", "prompt_tokens"), ("eval_count", "completion_tokens")] {
        if let Some(v) = json::get(&data, from) {
            usage.push((to.to_string(), v.clone()));
        }
    }
    let stop_reason = s(if tool_calls.is_empty() { "end_turn" } else { "tool_use" });
    let text = json::get(&message, "content").cloned().unwrap_or_else(|| s(""));
    Ok(ToolReply { text, model: model.clone(), provider: "ollama", usage, tool_calls, stop_reason })
}

/// How `ClaudeAdapter.generate_with_tools` reads a 2xx body: text blocks joined, `tool_use` blocks
/// as calls, the stop reason as given.
pub fn read_claude_tools(body: &[u8], model: &Value) -> Outcome<ToolReply> {
    let Some(Value::Object(message)) = loads_bytes(body) else { return Err(Failure::Crash("AttributeError")) };
    let content = json::get(&message, "content");
    let blocks: Vec<Value> = match content {
        c if !truthy(c) => Vec::new(),
        Some(Value::List(l)) => l.clone(),
        _ => return Err(Failure::Crash("TypeError")),
    };
    let mut text = String::new();
    let mut tool_calls = Vec::new();
    for b in &blocks {
        let Value::Object(b) = b else { continue }; // getattr(block, "type", None) on a non-block is None
        match json::get(b, "type") {
            Some(Value::Str(t)) if t == "tool_use" => tool_calls.push(ToolCall {
                id: json::get(b, "id").cloned().ok_or(Failure::Crash("AttributeError"))?,
                name: json::get(b, "name").cloned().ok_or(Failure::Crash("AttributeError"))?,
                input: json::get(b, "input").cloned().ok_or(Failure::Crash("AttributeError"))?,
            }),
            Some(Value::Str(t)) if t == "text" => match json::get(b, "text") {
                Some(Value::Str(part)) => text.push_str(part),
                _ => return Err(Failure::Crash("TypeError")),
            },
            _ => {}
        }
    }
    let usage = match json::get(&message, "usage") {
        Some(Value::Object(u)) => vec![
            ("prompt_tokens".to_string(), json::get(u, "input_tokens").cloned().unwrap_or(Value::Null)),
            ("completion_tokens".to_string(), json::get(u, "output_tokens").cloned().unwrap_or(Value::Null)),
        ],
        u if !truthy(u) => Object::new(),
        _ => return Err(Failure::Crash("AttributeError")),
    };
    let stop_reason = json::get(&message, "stop_reason").cloned().unwrap_or(Value::Null);
    Ok(ToolReply { text: s(&text), model: model.clone(), provider: "claude", usage, tool_calls, stop_reason })
}

fn anthropic_tools(tools: &[ToolSpec]) -> Value {
    Value::List(
        tools
            .iter()
            .map(|t| obj(vec![("name", s(&t.name)), ("description", s(&t.description)), ("input_schema", t.input_schema.clone())]))
            .collect(),
    )
}

impl Ollama {
    pub async fn generate_with_tools(&self, messages: &Value, tools: &[ToolSpec], options: &Options) -> Outcome<ToolReply> {
        let body = ollama_tools_body(&self.model, messages, tools, options, self.num_ctx)?;
        let url = self.url("api/chat");
        let sent = self.http.post(url.clone()).header(CONTENT_TYPE, "application/json").header(ACCEPT, "*/*").body(body).send().await;
        let answer = match sent {
            Ok(response) => receive(response).await,
            Err(e) => Err(e),
        };
        match answer {
            Ok(answer) => match self.missing_model(&answer) {
                Some(error) => Err(error),
                None => read_ollama_tools(&answer, url.as_str(), &self.model),
            },
            Err(e) => Err(Failure::Llm(format!("[ollama] HTTP error: {}", httpx_transport_message(transport(&e), &e.to_string())))),
        }
    }
}

impl Claude {
    pub async fn generate_with_tools(&self, messages: &Value, tools: &[ToolSpec], options: &Options) -> Outcome<ToolReply> {
        let request = MessagesRequest {
            max_tokens: options.max_tokens,
            messages: crate::chat_images::claude_with_images(messages, &options.images),
            model: self.model.clone(),
            stop_sequences: Vec::new(),
            system: options.system_prompt.clone().filter(|p| !p.is_empty()),
            temperature: Some(options.temperature),
            tools: Some(anthropic_tools(tools)),
        };
        let body = self.create_once_more_without_temperature(request).await?;
        let mut reply = read_claude_tools(&body, &self.model)?;
        reply.provider = self.provider;
        Ok(reply)
    }
}

impl Adapter {
    pub async fn generate_with_tools(&self, messages: &Value, tools: &[ToolSpec], options: &Options) -> Outcome<ToolReply> {
        match self {
            Adapter::Ollama(a) => a.generate_with_tools(messages, tools, options).await,
            Adapter::Claude(a) | Adapter::Omlx(a) => a.generate_with_tools(messages, tools, options).await,
            Adapter::OpenAi(a) => a.generate_with_tools(messages, tools, options).await,
        }
    }
}

impl Router {
    /// Run tool chat on the PRIMARY chain. OpenAI is called once. The existing Ollama and Claude
    /// chain skips unavailable adapters and model errors; a crash ends it.
    pub async fn generate_with_tools(&self, messages: &Value, tools: &[ToolSpec], options: &Options) -> Outcome<ToolReply> {
        let span = self.usage.activity.begin(crate::activity::Kind::Inference);
        let reply = self.generate_with_tools_unmetered(messages, tools, options).await?;
        span.reply(&reply.usage);
        self.usage.record(&reply.usage);
        Ok(reply)
    }

    async fn generate_with_tools_unmetered(&self, messages: &Value, tools: &[ToolSpec], options: &Options) -> Outcome<ToolReply> {
        // OpenAI requests carry conversation data and can bill. Use only the configured
        // adapter for this turn and surface its failure directly.
        match &self.primary {
            Adapter::OpenAi(cloud) => return cloud.generate_with_tools(messages, tools, options).await,
            Adapter::Omlx(local) => return local.generate_with_tools(messages, tools, options).await,
            _ => {}
        }
        let mut last_error: Option<String> = None;
        for adapter in [&self.primary, &self.large] {
            if matches!(adapter, Adapter::OpenAi(_) | Adapter::Omlx(_)) {
                continue;
            }
            if !adapter.is_available().await {
                continue;
            }
            match adapter.generate_with_tools(messages, tools, options).await {
                Ok(reply) => return Ok(reply),
                Err(Failure::Llm(e)) => last_error = Some(e),
                Err(crash) => return Err(crash),
            }
        }
        Err(Failure::Llm(format!(
            "[router] no tool-capable provider available. Last error: {}",
            last_error.as_deref().unwrap_or("None")
        )))
    }
}

#[cfg(test)]
mod structured_output_tests {
    use super::*;
    use proptest::prelude::*;

    #[test]
    fn selected_missing_model_reports_the_desktop_name() {
        let answer = Answer {
            status: 404,
            reason: "Not Found".into(),
            headers: HeaderMap::new(),
            body: br#"{"error":"model 'unknown' not found"}"#.to_vec(),
        };
        let mut adapter = Ollama::new(s("gpt-oss:120b"), "http://localhost:11434").unwrap();
        assert!(adapter.missing_model(&answer).is_none());
        adapter.report_missing_model = true;
        let error = "Ollama model gpt-oss:120b is not installed. Choose an installed model in Nous Settings.";
        assert!(matches!(adapter.missing_model(&answer), Some(Failure::Llm(text)) if text == error));
        let unrelated = Answer { body: br#"{"error":"route not found"}"#.to_vec(), ..answer };
        assert!(adapter.missing_model(&unrelated).is_none());
    }

    proptest! {
        #![proptest_config(ProptestConfig::with_cases(1000))]
        // P-NAUTO-10: a deliberate structured turn uses thinking only on known local families.
        #[test]
        fn deep_thinking_preserves_the_ollama_format(
            local in any::<bool>(),
            deep in any::<bool>(),
            json_mode in any::<bool>(),
            explicit in prop::option::of(any::<bool>()),
            model_index in 0..4usize,
        ) {
            let models = ["qwen3:4b", "gpt-oss:20b", "llama3.2", "qwen3:cloud"];
            let model = s(models[model_index]);
            let host = url::Url::parse(if local { "http://localhost:11434" } else { "https://example.test" }).unwrap();
            let schema = obj(vec![("type", s("object"))]);
            let options = Options { json_mode, ollama_schema: Some(schema.clone()), deep_reasoning: deep, think: explicit, ..Options::default() };
            let body = ollama_chat_body_with_schema(&model, "Evaluate evidence", &options, None, local_schema_supported(&host, &model)).unwrap();
            let Some(Value::Object(body)) = noesis_brain::json::parse(&body) else { panic!("invalid request JSON"); };
            let expected = if explicit == Some(true) || (explicit.is_none() && local && deep && json_mode && model_index == 0) {
                Value::Bool(true)
            } else if model_index == 1 {
                s(if explicit.is_none() && local && deep && json_mode { "high" } else { "low" })
            } else {
                Value::Bool(false)
            };
            let format = json_mode.then(|| if local && model_index != 3 { schema } else { s("json") });
            prop_assert_eq!(noesis_brain::json::get(&body, "think"), Some(&expected));
            prop_assert_eq!(noesis_brain::json::get(&body, "format").cloned(), format);
        }

        // P-NAUTO-08: a local schema augments only a JSON turn that supports it.
        #[test]
        fn schema_is_local_and_opt_in(
            json_mode in any::<bool>(),
            cloud in any::<bool>(),
            host_case in 0..4usize,
            required in "[a-z]{1,12}",
        ) {
            let hosts = ["http://localhost:11434", "http://127.0.0.1:11434", "http://[::1]:11434", "https://ollama.example"];
            let host = url::Url::parse(hosts[host_case]).unwrap();
            let model = s(if cloud { "example:4b-cloud" } else { "example:4b" });
            let schema = obj(vec![("required", Value::List(vec![s(&required)]))]);
            let options = Options { json_mode, ollama_schema: Some(schema.clone()), ..Options::default() };
            let supported = local_schema_supported(&host, &model);
            let body = ollama_chat_body_with_schema(&model, "plan", &options, None, supported).unwrap();
            let Some(Value::Object(body)) = noesis_brain::json::parse(&body) else {
                panic!("invalid request JSON");
            };
            let expected = json_mode.then(|| if host_case < 3 && !cloud { schema } else { s("json") });
            prop_assert_eq!(noesis_brain::json::get(&body, "format").cloned(), expected);
        }
    }
}
