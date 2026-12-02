//! The Brain's HTTP surface for the Mac app, answering as the Python Brain's aiohttp
//! server does: same routes, same status codes, same bodies.
//!
//! Served so far: `GET /local/state`, `GET /local/memory/recent`, `GET /local/wiki/pages`.
//! The Python Brain's other routes answer 501 until their piece of the port lands.

use std::sync::Arc;

use axum::body::Body;
use axum::extract::{Request, State};
use axum::http::{header, HeaderValue, Method, StatusCode};
use axum::response::Response;
use axum::Router;
use noesis_brain::json::{dumps_python, Value};
use noesis_brain::pyint::parse_int;

use crate::brain::Brain;
use crate::store::{self, Fault, WIKI_CATEGORIES};

/// One page of memories at most; the inspector pages, it never dumps.
pub const MEMORY_LIMIT_MAX: i64 = 200;
pub const MEMORY_LIMIT_DEFAULT: i64 = 50;

/// The routes this Brain serves (GET and HEAD).
pub const READ_ROUTES: [&str; 3] = ["/local/state", "/local/memory/recent", "/local/wiki/pages"];

/// The Python Brain's other routes, not in the Rust Brain yet: (path, or prefix of a path
/// with one more segment; whether it is exact; the method aiohttp registered).
const LATER_ROUTES: [(&str, bool, &str); 5] = [
    ("/local/chat", true, "POST"),
    ("/local-ai/models", true, "GET"),
    ("/local-ai/status", true, "GET"),
    ("/cognitive-snapshot/", false, "GET"),
    ("/skills/", false, "GET"),
];

pub struct App {
    pub brain: Brain,
    pub secret: String,
}

pub fn router(app: Arc<App>) -> Router {
    Router::new().fallback(handle).with_state(app)
}

fn text(status: StatusCode, body: String) -> Response {
    let mut response = Response::new(Body::from(body));
    *response.status_mut() = status;
    response.headers_mut().insert(header::CONTENT_TYPE, HeaderValue::from_static("text/plain; charset=utf-8"));
    response
}

fn json(value: &Value) -> Response {
    let mut response = Response::new(Body::from(dumps_python(value)));
    response.headers_mut().insert(header::CONTENT_TYPE, HeaderValue::from_static("application/json; charset=utf-8"));
    response
}

/// aiohttp's answer when a handler raises.
fn internal_error() -> Response {
    text(StatusCode::INTERNAL_SERVER_ERROR, "500 Internal Server Error\n\nServer got itself in trouble".to_string())
}

fn not_found() -> Response {
    text(StatusCode::NOT_FOUND, "404: Not Found".to_string())
}

fn method_not_allowed(allow: &'static str) -> Response {
    let mut response = text(StatusCode::METHOD_NOT_ALLOWED, "405: Method Not Allowed".to_string());
    response.headers_mut().insert(header::ALLOW, HeaderValue::from_static(allow));
    response
}

/// `%XX` escapes decoded the way yarl decodes them: a run of escapes is read as UTF-8,
/// and any byte that is not part of a valid character is kept as `%XX` (upper case).
/// In a query, `+` is a space. In a path, `%2F` stays as it is.
pub fn unquote(raw: &str, query: bool) -> String {
    let bytes = raw.as_bytes();
    let mut out = String::new();
    let mut run: Vec<u8> = Vec::new();
    let mut i = 0;
    let hex = |b: u8| (b as char).to_digit(16).map(|d| d as u8);
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let (Some(hi), Some(lo)) = (hex(bytes[i + 1]), hex(bytes[i + 2])) {
                let byte = hi * 16 + lo;
                if !query && byte == b'/' {
                    flush(&mut run, &mut out);
                    out.push_str(&raw[i..i + 3]);
                } else {
                    run.push(byte);
                }
                i += 3;
                continue;
            }
        }
        flush(&mut run, &mut out);
        let ch = raw[i..].chars().next().expect("i is on a character boundary");
        out.push(if query && ch == '+' { ' ' } else { ch });
        i += ch.len_utf8();
    }
    flush(&mut run, &mut out);
    out
}

fn flush(run: &mut Vec<u8>, out: &mut String) {
    let mut rest = &run[..];
    while !rest.is_empty() {
        match std::str::from_utf8(rest) {
            Ok(valid) => {
                out.push_str(valid);
                break;
            }
            Err(e) => {
                let (good, bad) = rest.split_at(e.valid_up_to());
                out.push_str(std::str::from_utf8(good).expect("checked"));
                let n = e.error_len().unwrap_or(bad.len());
                for b in &bad[..n] {
                    out.push_str(&format!("%{b:02X}"));
                }
                rest = &bad[n..];
            }
        }
    }
    run.clear();
}

/// `request.query.get(name)`: the first parameter with that name, decoded.
pub fn query_get(raw_query: Option<&str>, name: &str) -> Option<String> {
    raw_query?.split('&').find_map(|part| {
        let (k, v) = part.split_once('=').unwrap_or((part, ""));
        (unquote(k, true) == name).then(|| unquote(v, true))
    })
}

/// The page size: Python's `int()` of the parameter, 50 when absent or unreadable,
/// then held to 1…200.
pub fn memory_limit(raw: Option<&str>) -> i64 {
    let limit = raw.map_or(Some(MEMORY_LIMIT_DEFAULT), parse_int).unwrap_or(MEMORY_LIMIT_DEFAULT);
    limit.clamp(1, MEMORY_LIMIT_MAX)
}

/// The secret, compared in time that does not depend on where the first difference is.
///
/// Spaces and tabs around the header value are not part of it (RFC 9110 §5.5), and hyper
/// drops them before the Brain sees the request; they are dropped here too so the answer
/// does not depend on the transport. The Python Brain (aiohttp) keeps trailing ones and
/// refuses `secret␠` — a known difference, `brain/parity/README.md`.
fn secret_matches(given: Option<&HeaderValue>, secret: &str) -> bool {
    let given = given.map_or(&b""[..], HeaderValue::as_bytes);
    let ows = |b: &u8| *b == b' ' || *b == b'\t';
    let start = given.iter().position(|b| !ows(b)).unwrap_or(given.len());
    let end = given.iter().rposition(|b| !ows(b)).map_or(start, |i| i + 1);
    let given = &given[start..end];
    let expected = secret.as_bytes();
    let mut diff = given.len() ^ expected.len();
    for (i, b) in expected.iter().enumerate() {
        diff |= usize::from(given.get(i).copied().unwrap_or(0) ^ b);
    }
    diff == 0
}

async fn handle(State(app): State<Arc<App>>, request: Request) -> Response {
    let path = unquote(request.uri().path(), false);
    let method = request.method().clone();
    if READ_ROUTES.contains(&path.as_str()) {
        if method != Method::GET && method != Method::HEAD {
            return method_not_allowed("GET,HEAD");
        }
    } else {
        for (prefix, exact, allowed) in LATER_ROUTES {
            let matches = if exact { path == prefix } else { path.len() > prefix.len() && path.starts_with(prefix) && !path[prefix.len()..].contains('/') };
            if !matches {
                continue;
            }
            let allowed_here = method.as_str() == allowed || (allowed == "GET" && method == Method::HEAD);
            if !allowed_here {
                return method_not_allowed(if allowed == "GET" { "GET,HEAD" } else { "POST" });
            }
            // The secret first, as on every Python route; then say what is missing.
            if !secret_matches(request.headers().get("X-Brain-Secret"), &app.secret) {
                return text(StatusCode::UNAUTHORIZED, "401: Unauthorized".to_string());
            }
            return text(StatusCode::NOT_IMPLEMENTED, format!("501: {path} is not in the Rust Brain yet"));
        }
        return not_found();
    }

    if !secret_matches(request.headers().get("X-Brain-Secret"), &app.secret) {
        return text(StatusCode::UNAUTHORIZED, "401: Unauthorized".to_string());
    }
    let query = request.uri().query();
    let answer = match path.as_str() {
        "/local/state" => app.brain.state(),
        "/local/memory/recent" => memory_recent(&app.brain, memory_limit(query_get(query, "limit").as_deref())),
        _ => {
            let category = query_get(query, "category").unwrap_or_default();
            if !category.is_empty() && !WIKI_CATEGORIES.contains(&category.as_str()) {
                return text(StatusCode::BAD_REQUEST, format!("unknown category: {category}"));
            }
            wiki_pages(&app.brain, &category)
        }
    };
    match answer {
        Ok(value) => json(&value),
        Err(_) => internal_error(),
    }
}

fn obj(entries: Vec<(&str, Value)>) -> Value {
    Value::Object(entries.into_iter().map(|(k, v)| (k.to_string(), v)).collect())
}

fn memory_recent(brain: &Brain, limit: i64) -> Result<Value, Fault> {
    let memories = match &brain.db {
        None => Vec::new(),
        Some(db) => store::recent_memories(&db.lock().unwrap_or_else(|p| p.into_inner()).nous, limit)?,
    };
    let out: Vec<Value> = memories
        .into_iter()
        .map(|m| {
            obj(vec![
                ("memory_type", Value::Str(m.memory_type)),
                ("content", m.content),
                ("importance", m.importance),
                ("source_did", m.source_did),
                ("location", m.location),
                ("tick", m.tick),
                ("created_at", Value::Str(m.created_at)),
            ])
        })
        .collect();
    Ok(obj(vec![("count", Value::Int(out.len() as i64)), ("memories", Value::List(out))]))
}

fn wiki_pages(brain: &Brain, category: &str) -> Result<Value, Fault> {
    let pages = match &brain.db {
        None => Vec::new(),
        Some(db) => {
            let db = db.lock().unwrap_or_else(|p| p.into_inner());
            if category.is_empty() {
                store::all_wiki_pages(&db.nous)?
            } else {
                store::wiki_pages_by_category(&db.nous, category)?
            }
        }
    };
    let out: Vec<Value> = pages
        .into_iter()
        .map(|p| {
            obj(vec![
                ("title", p.title),
                ("category", Value::Str(p.category)),
                ("content", p.content),
                ("confidence", p.confidence),
                ("source", p.source),
                ("version", p.version),
                ("updated_at", Value::Str(p.updated_at)),
            ])
        })
        .collect();
    Ok(obj(vec![("count", Value::Int(out.len() as i64)), ("pages", Value::List(out))]))
}
