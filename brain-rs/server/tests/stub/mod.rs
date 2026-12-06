//! A scripted model server for the tests, standing in for Ollama or the Anthropic API exactly
//! as `brain/scripts/parity_chat.py`'s `Stub` does: a script maps `"METHOD /path"` to replies
//! used in order (the last one repeats); every request is recorded.

#![allow(dead_code)]

pub mod data;

use std::collections::HashMap;
use std::sync::{Arc, Mutex};

use axum::body::Body;
use axum::extract::{Request, State};
use axum::http::{HeaderName, HeaderValue, StatusCode};
use axum::response::Response;
use http_body_util::BodyExt;
use serde_json::{json, Value as J};

/// Headers a model server reads (the fixture records only these).
pub const RECORDED_HEADERS: [&str; 4] = ["content-type", "accept", "x-api-key", "anthropic-version"];

struct Script {
    replies: HashMap<String, Vec<J>>,
    used: HashMap<String, usize>,
    sent: Vec<J>,
    /// `(request number, true)` when a request arrives, `(request number, false)` when it is answered.
    events: Vec<(usize, bool)>,
}

pub struct Stub {
    pub url: String,
    script: Arc<Mutex<Script>>,
    task: tokio::task::JoinHandle<()>,
}

/// aiohttp's reason phrases, where they are not hyper's (`http.HTTPStatus(code).phrase`).
fn python_reason(status: u16) -> Option<&'static str> {
    match status {
        418 => Some("I'm a Teapot"),
        _ => None,
    }
}

async fn serve(State(script): State<Arc<Mutex<Script>>>, request: Request) -> Response {
    let (parts, body) = request.into_parts();
    let body = body.collect().await.unwrap().to_bytes();
    let headers: serde_json::Map<String, J> = RECORDED_HEADERS
        .iter()
        .filter_map(|h| parts.headers.get(*h).map(|v| (h.to_string(), J::String(v.to_str().unwrap().to_string()))))
        .collect();
    let key = format!("{} {}", parts.method, parts.uri.path());
    let (reply, index) = {
        let mut s = script.lock().unwrap();
        let index = s.sent.len();
        s.events.push((index, true));
        s.sent.push(json!({
            "method": parts.method.as_str(),
            "path": parts.uri.path_and_query().map_or("/", |p| p.as_str()),
            "headers": headers,
            "body": String::from_utf8(body.to_vec()).unwrap(),
        }));
        let n = *s.used.get(&key).unwrap_or(&0);
        let reply = s.replies.get(&key).filter(|r| !r.is_empty()).map(|r| r[n.min(r.len() - 1)].clone());
        s.used.insert(key.clone(), n + 1);
        (reply, index)
    };
    // A reply may wait before it is sent (`"delay_ms"`), to keep a request open.
    if let Some(ms) = reply.as_ref().and_then(|r| r["delay_ms"].as_u64()) {
        tokio::time::sleep(std::time::Duration::from_millis(ms)).await;
    }
    script.lock().unwrap().events.push((index, false));
    let Some(reply) = reply else {
        let mut r = Response::new(Body::from(format!("no script for {key}")));
        *r.status_mut() = StatusCode::NOT_FOUND;
        return r;
    };
    let status = reply["status"].as_u64().unwrap_or(200) as u16;
    let mut response = Response::new(Body::from(reply["body"].as_str().unwrap_or("").to_string()));
    *response.status_mut() = StatusCode::from_u16(status).unwrap();
    if let Some(headers) = reply["headers"].as_object() {
        for (k, v) in headers {
            response.headers_mut().insert(HeaderName::from_bytes(k.as_bytes()).unwrap(), HeaderValue::from_str(v.as_str().unwrap()).unwrap());
        }
    }
    if let Some(reason) = python_reason(status) {
        response.extensions_mut().insert(hyper::ext::ReasonPhrase::from_static(reason.as_bytes()));
    }
    response
}

impl Stub {
    pub async fn start(script: &J) -> Stub {
        let replies: HashMap<String, Vec<J>> =
            script.as_object().unwrap().iter().map(|(k, v)| (k.clone(), v.as_array().unwrap().clone())).collect();
        let state = Arc::new(Mutex::new(Script { replies, used: HashMap::new(), sent: Vec::new(), events: Vec::new() }));
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let app = axum::Router::new().fallback(serve).with_state(state.clone());
        let task = tokio::spawn(async move {
            axum::serve(listener, app).await.unwrap();
        });
        Stub { url, script: state, task }
    }

    /// Answer from a new script from now on, forgetting what was sent.
    pub fn set_script(&self, script: &J) {
        let mut s = self.script.lock().unwrap();
        s.replies = script.as_object().unwrap().iter().map(|(k, v)| (k.clone(), v.as_array().unwrap().clone())).collect();
        s.used.clear();
        s.sent.clear();
        s.events.clear();
    }

    /// Answer from a new script from now on, keeping the log of what was sent.
    pub fn set_script_keep_log(&self, script: &J) {
        let mut s = self.script.lock().unwrap();
        s.replies = script.as_object().unwrap().iter().map(|(k, v)| (k.clone(), v.as_array().unwrap().clone())).collect();
        s.used.clear();
    }

    /// When each request arrived and was answered, in order.
    pub fn events(&self) -> Vec<(usize, bool)> {
        self.script.lock().unwrap().events.clone()
    }

    /// The requests received so far, with this server's address written `{stub}`.
    /// A handle that reads what was sent so far, raw (for a callback that runs during a request).
    pub fn sent_handle(&self) -> impl Fn() -> Vec<J> + Send + Sync + 'static {
        let script = self.script.clone();
        move || script.lock().unwrap().sent.clone()
    }

    pub fn sent(&self) -> Vec<J> {
        let sent = self.script.lock().unwrap().sent.clone();
        sent.into_iter()
            .map(|mut r| {
                let body = r["body"].as_str().unwrap().replace(&self.url, "{stub}");
                r["body"] = J::String(body);
                r
            })
            .collect()
    }
}

impl Drop for Stub {
    fn drop(&mut self) {
        self.task.abort();
    }
}

/// An address nothing listens on: a port bound and released.
pub fn closed_port_url() -> String {
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    format!("http://{}", listener.local_addr().unwrap())
}

/// A `noesis_brain` JSON value as `serde_json` (for comparing with a fixture).
pub fn to_json(value: &noesis_brain::json::Value) -> J {
    use noesis_brain::json::Value as V;
    match value {
        V::Null => J::Null,
        V::Bool(b) => J::Bool(*b),
        V::Int(n) => json!(n),
        V::BigInt(text) => serde_json::from_str(text).unwrap(),
        V::Float(x) => json!(x),
        V::Str(s) => J::String(s.clone()),
        V::List(items) => J::Array(items.iter().map(to_json).collect()),
        V::Object(object) => J::Object(object.iter().map(|(k, v)| (k.clone(), to_json(v))).collect()),
    }
}

/// `serde_json` as a `noesis_brain` value.
pub fn from_json(value: &J) -> noesis_brain::json::Value {
    use noesis_brain::json::Value as V;
    match value {
        J::Null => V::Null,
        J::Bool(b) => V::Bool(*b),
        J::Number(n) => n.as_i64().map_or_else(|| V::Float(n.as_f64().unwrap()), V::Int),
        J::String(s) => V::Str(s.clone()),
        J::Array(items) => V::List(items.iter().map(from_json).collect()),
        J::Object(object) => V::Object(object.iter().map(|(k, v)| (k.clone(), from_json(v))).collect()),
    }
}

/// Every wall-clock timestamp (`2026-12-02T10:00:00.123456+00:00`) written `<now>`.
pub fn mask_now(text: &str) -> String {
    let b = text.as_bytes();
    let digit = |i: usize| b.get(i).is_some_and(u8::is_ascii_digit);
    let at = |i: usize, c: u8| b.get(i) == Some(&c);
    let mut out = String::with_capacity(text.len());
    let mut i = 0;
    while i < b.len() {
        let head = (0..4).all(|k| digit(i + k))
            && at(i + 4, b'-') && digit(i + 5) && digit(i + 6) && at(i + 7, b'-') && digit(i + 8) && digit(i + 9)
            && at(i + 10, b'T') && digit(i + 11) && digit(i + 12) && at(i + 13, b':') && digit(i + 14) && digit(i + 15)
            && at(i + 16, b':') && digit(i + 17) && digit(i + 18);
        if head {
            let mut j = i + 19;
            if at(j, b'.') && (1..=6).all(|k| digit(j + k)) {
                j += 7;
            }
            if b.get(j..j + 6) == Some(b"+00:00") {
                out.push_str("<now>");
                i = j + 6;
                continue;
            }
        }
        let c = text[i..].chars().next().unwrap();
        out.push(c);
        i += c.len_utf8();
    }
    out
}

/// The social cycle runs beside the ticks of the older Grid fixtures; unscripted there, its model
/// does nothing (`brain/scripts/parity_grid_mind.py` `SOCIAL_IDLE`).
pub const SOCIAL_MARKER: &str = "You have a moment for social and civic life";

pub fn social_idle() -> (String, Vec<J>) {
    let said = r#"{"message": {"role": "assistant", "content": "{\"action\": \"none\"}"}, "done": true}"#;
    ("social".to_string(), vec![json!({"status": 200, "body": said})])
}
