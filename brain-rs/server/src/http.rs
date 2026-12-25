//! The Brain's HTTP surface for the Mac app, answering as the Python Brain's aiohttp
//! server does: same routes, same status codes, same bodies.
//!
//! Served: the read routes (`GET /local/state`, `/local/memory/recent`, `/local/wiki/pages`),
//! wiki creation (`POST /local/wiki/create`), the chat (`POST /local/chat`) and the local-AI routes (`GET /local-ai/models`,
//! `/local-ai/status`). The Python Brain's Grid-facing routes answer 501 until their piece of
//! the port lands. Rust only: `POST /local/transcribe` turns the owner's spoken chat message into
//! text with Cohere Transcribe 2.0 (D-APP-14, `transcribe.rs`).

use std::sync::Arc;

use axum::body::{Body, HttpBody};
use axum::extract::{Request, State};
use axum::http::{header, HeaderValue, Method, StatusCode};
use axum::response::Response;
use axum::Router;
use noesis_brain::json::{dumps_python, Value};
use noesis_brain::pyint::parse_int;

use crate::brain::{Brain, ChatAnswer};
use crate::chat::{read_request, BODY_MAX};
use crate::llm::{Adapter, Failure};
use crate::store::{self, Fault, WIKI_CATEGORIES};
use crate::transcribe::{check_wav, pick_language, Cohere, Outcome, TRANSCRIBE_MAX};

/// One page of memories at most; the inspector pages, it never dumps.
pub const MEMORY_LIMIT_MAX: i64 = 200;
pub const MEMORY_LIMIT_DEFAULT: i64 = 50;

/// The routes this Brain serves (GET and HEAD).
pub const READ_ROUTES: [&str; 3] = ["/local/state", "/local/memory/recent", "/local/wiki/pages"];

/// The local-AI routes (GET and HEAD).
pub const LOCAL_AI_ROUTES: [&str; 2] = ["/local-ai/models", "/local-ai/status"];

pub const CHAT_ROUTE: &str = "/local/chat";
/// Advice in the desktop app, isolated from chat actions and memory.
pub const DISCUSS_ROUTE: &str = "/local/discuss";
/// D-MIND-16 working messages: the chat turn as one JSON event per line, and Stop.
pub const CHAT_STREAM_ROUTE: &str = "/local/chat/stream";
pub const CHAT_STOP_ROUTE: &str = "/local/chat/stop";
/// The Grid this Nous lives in, for the Live State screen (owner 2026-12-04).
pub const GRID_ROUTE: &str = "/local/grid";
const GRID_EXPLORER_PREFIX: &str = "/local/grid-explorer/";
/// The tools a streamed chat turn would offer right now.
pub const TOOLS_ROUTE: &str = "/local/tools";
/// The owner's spoken chat message as text (D-APP-14).
pub const TRANSCRIBE_ROUTE: &str = "/local/transcribe";

/// The Python Brain's other routes, not in the Rust Brain yet: (prefix of a path with one
/// more segment, the method aiohttp registered). Both serve a Nous on a Grid.
const LATER_ROUTES: [(&str, &str); 2] = [("/cognitive-snapshot/", "GET"), ("/skills/", "GET")];

pub struct App {
    pub brain: Arc<Brain>,
    pub secret: String,
    /// Chat streams running now (`/local/chat/stop` says whether one is).
    pub streaming: std::sync::atomic::AtomicUsize,
    /// Cohere's transcription API, for `/local/transcribe`.
    pub cohere: Cohere,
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

fn unauthorized() -> Response {
    text(StatusCode::UNAUTHORIZED, "401: Unauthorized".to_string())
}

/// A chat request's body: [`BODY_MAX`] bytes at most, as before; a request sent to `…?images=1`
/// (D-APP-17) may be as large as four images need.
async fn read_chat_body(request: Request) -> Result<Vec<u8>, Response> {
    let max = if query_get(request.uri().query(), "images").as_deref() == Some("1") { crate::chat_images::BODY_MAX_WITH_IMAGES } else { BODY_MAX };
    read_body_up_to(request, max).await
}

/// The body, read the way aiohttp reads it: at most `max` bytes. `Err` is the 413 answer. aiohttp reports
/// how much it had read when it stopped; that figure depends on how the body arrived, so the declared
/// length (or what was read) is reported here.
async fn read_body_up_to(request: Request, max: usize) -> Result<Vec<u8>, Response> {
    let declared = request.headers().get(header::CONTENT_LENGTH).and_then(|v| v.to_str().ok()?.parse::<usize>().ok());
    let too_large = |size: usize| {
        text(StatusCode::PAYLOAD_TOO_LARGE, format!("Maximum request body size {max} exceeded, actual body size {size}"))
    };
    if let Some(size) = declared.filter(|n| *n > max) {
        return Err(too_large(size));
    }
    let mut body = request.into_body();
    let mut out = Vec::new();
    while let Some(frame) = std::future::poll_fn(|cx| std::pin::Pin::new(&mut body).poll_frame(cx)).await {
        let Ok(frame) = frame else { return Err(internal_error()) };
        if let Ok(data) = frame.into_data() {
            out.extend_from_slice(&data);
            if out.len() > max {
                return Err(too_large(out.len()));
            }
        }
    }
    Ok(out)
}

async fn chat(app: &App, request: Request, discuss: bool) -> Response {
    let body = if discuss { read_body_up_to(request, BODY_MAX).await } else { read_chat_body(request).await };
    let body = match body {
        Ok(body) => body,
        Err(answer) => return answer,
    };
    let chat = match read_request(&body) {
        Ok(chat) => chat,
        Err(why) => return text(StatusCode::BAD_REQUEST, why),
    };
    let (answer, actions) = if discuss {
        if !chat.images.is_empty() {
            return text(StatusCode::BAD_REQUEST, "Discussion accepts text only".into());
        }
        (app.brain.discuss(&chat.text, &chat.history).await, Vec::new())
    } else {
        app.brain.chat_turn(&chat).await
    };
    match answer {
        ChatAnswer::Reply(reply) if !actions.is_empty() => json(&obj(vec![("reply", Value::Str(reply)), ("actions", Value::List(actions))])),
        ChatAnswer::Reply(reply) => json(&obj(vec![("reply", Value::Str(reply))])),
        ChatAnswer::ModelFailed(why) => {
            let mut answer = json(&obj(vec![("error", Value::Str(format!("The model could not answer: {why}")))]));
            *answer.status_mut() = StatusCode::SERVICE_UNAVAILABLE;
            answer
        }
        ChatAnswer::Crash => internal_error(),
    }
}

/// `POST /local/chat/stream`: the same checks as `/local/chat`; then the turn's events, one JSON
/// object per line as the Python Brain writes them (`json.dumps`), each sent as it happens, ending
/// with `done`. On a Grid they include the working messages (D-MIND-16).
async fn chat_stream(app: &Arc<App>, request: Request) -> Response {
    let body = match read_chat_body(request).await {
        Ok(body) => body,
        Err(answer) => return answer,
    };
    let chat = match read_request(&body) {
        Ok(chat) => chat,
        Err(why) => return text(StatusCode::BAD_REQUEST, why),
    };
    let (tx, rx) = tokio::sync::mpsc::unbounded_channel::<Result<String, std::convert::Infallible>>();
    let app = app.clone();
    tokio::spawn(async move {
        app.streaming.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
        let line = |v: &Value| format!("{}\n", dumps_python(v));
        let events_tx = tx.clone();
        let events: Arc<dyn Fn(Value) + Send + Sync> = Arc::new(move |e: Value| {
            let _ = events_tx.send(Ok(format!("{}\n", dumps_python(&e))));
        });
        let (answer, actions) = app.brain.chat_turn_with(&chat, Some(events)).await;
        app.streaming.fetch_sub(1, std::sync::atomic::Ordering::SeqCst);
        let event = match answer {
            ChatAnswer::Reply(reply) if !actions.is_empty() => obj(vec![("type", Value::Str("reply".into())), ("text", Value::Str(reply)), ("actions", Value::List(actions))]),
            ChatAnswer::Reply(reply) => obj(vec![("type", Value::Str("reply".into())), ("text", Value::Str(reply))]),
            ChatAnswer::ModelFailed(why) => obj(vec![("type", Value::Str("error".into())), ("text", Value::Str(format!("The model could not answer: {why}")))]),
            ChatAnswer::Crash => obj(vec![("type", Value::Str("error".into())), ("text", Value::Str("The Brain could not finish.".into()))]),
        };
        let _ = tx.send(Ok(line(&event)));
        let _ = tx.send(Ok(line(&obj(vec![("type", Value::Str("done".into()))]))));
    });
    let mut response = Response::new(Body::from_stream(Lines(rx)));
    response.headers_mut().insert(header::CONTENT_TYPE, HeaderValue::from_static("application/x-ndjson; charset=utf-8"));
    response
}

/// The stream's lines, as body chunks, as they are sent.
struct Lines(tokio::sync::mpsc::UnboundedReceiver<Result<String, std::convert::Infallible>>);

impl futures_core::Stream for Lines {
    type Item = Result<String, std::convert::Infallible>;
    fn poll_next(mut self: std::pin::Pin<&mut Self>, cx: &mut std::task::Context<'_>) -> std::task::Poll<Option<Self::Item>> {
        self.0.poll_recv(cx)
    }
}

/// `POST /local/transcribe?language=<xx>` after the method and the secret: the body (25 MiB at most),
/// the `X-Cohere-Key`, the language and the WAV are checked in that order, then Cohere is asked.
async fn transcribe(app: &App, request: Request) -> Response {
    let key = request.headers().get("X-Cohere-Key").map(|v| String::from_utf8_lossy(v.as_bytes()).trim().to_string()).unwrap_or_default();
    let language = query_get(request.uri().query(), "language");
    let body = match read_body_up_to(request, TRANSCRIBE_MAX).await {
        Ok(body) => body,
        Err(answer) => return answer,
    };
    if key.is_empty() {
        return text(StatusCode::BAD_REQUEST, "cohere key is required".into());
    }
    let language = match pick_language(language.as_deref()) {
        Ok(language) => language,
        Err(why) => return text(StatusCode::BAD_REQUEST, why),
    };
    if let Err(why) = check_wav(&body) {
        return text(StatusCode::BAD_REQUEST, why.into());
    }
    let error = match app.cohere.transcribe(&key, language, &body).await {
        Outcome::Text(said) => return json(&obj(vec![("text", Value::Str(said))])),
        Outcome::Failed(why) => format!("Cohere could not transcribe: {why}"),
        Outcome::Unreachable(why) => format!("Cohere could not be reached: {why}"),
    };
    let mut answer = json(&obj(vec![("error", Value::Str(error))]));
    *answer.status_mut() = StatusCode::SERVICE_UNAVAILABLE;
    answer
}

/// `GET /local-ai/models` and `GET /local-ai/status`.
async fn local_ai(app: &App, path: &str) -> Response {
    let llm = app.brain.router();
    let openai = app.brain.uses_openai();
    let omlx = matches!(&llm.primary, Adapter::Omlx(_));
    if path == "/local-ai/models" {
        return match llm.list_models().await {
            Ok(models) => json(&obj(vec![("models", Value::List(models)), ("ollama_available", Value::Bool(!openai && !omlx))])),
            Err(Failure::Llm(_)) => json(&obj(vec![("models", Value::List(Vec::new())), ("ollama_available", Value::Bool(false))])),
            Err(Failure::Crash(_)) => internal_error(),
        };
    }
    let available = llm.is_available().await;
    let mut fields = vec![
        ("status", Value::Str(if available { "ok" } else { "degraded" }.into())),
        ("provider", Value::Str(if omlx { "omlx" } else if openai { "openai" } else { "ollama" }.into())),
        ("fallback_provider", Value::Null),
    ];
    if let Adapter::OpenAi(adapter) = &llm.primary {
        fields.push(("model", Value::Str(adapter.model().into())));
    } else if let Adapter::Omlx(adapter) = &llm.primary {
        fields.push(("model", adapter.model.clone()));
    }
    json(&obj(fields))
}

async fn handle(State(app): State<Arc<App>>, request: Request) -> Response {
    let path = unquote(request.uri().path(), false);
    let method = request.method().clone();
    let secret_ok = secret_matches(request.headers().get("X-Brain-Secret"), &app.secret);
    if path == "/local/activity-comparison/workshop" {
        if !secret_ok { return unauthorized(); }
        if !matches!(method, Method::GET | Method::POST | Method::DELETE) {
            return method_not_allowed("GET,POST,DELETE");
        }
        let body = match read_body_up_to(request, 4096).await {
            Ok(bytes) => bytes,
            Err(response) => return response,
        };
        return match crate::workshop_policy::configure(&app.brain, method.as_str(), &body)
            .and_then(|v| noesis_brain::json::parse(&v.to_string()))
        {
            Some(v) => json(&v),
            None => text(StatusCode::CONFLICT, "Workshop consent unavailable".into()),
        };
    }
    if path=="/local/activity-comparison/movement" {
        if !secret_ok{return unauthorized();}
        if query_get(request.uri().query(),"did").is_some_and(|did|did!=app.brain.did){return text(StatusCode::FORBIDDEN,"Forbidden".into());}
        let value=if method==Method::GET{let Some(a)=query_get(request.uri().query(),"action")else{return text(StatusCode::BAD_REQUEST,"Missing action".into())};let Some(t)=query_get(request.uri().query(),"target")else{return text(StatusCode::BAD_REQUEST,"Missing target".into())};app.brain.movement_review(&a,&t).await}else if method==Method::POST{let bytes=match read_body_up_to(request,BODY_MAX).await{Ok(v)=>v,Err(response)=>return response};let Some(g)=crate::activity_movement_candidates::parse_grant(&bytes)else{return text(StatusCode::BAD_REQUEST,"Invalid movement approval".into());};app.brain.approve_movement(g).await}else{return method_not_allowed("GET,POST");};
        return match value.and_then(|v|noesis_brain::json::parse(&v.to_string())){Some(v)=>json(&v),None=>text(StatusCode::CONFLICT,"Movement review unavailable".into())};
    }
    if path=="/local/activity-comparison/physics" {
        if !secret_ok{return unauthorized();}
        if query_get(request.uri().query(),"did").is_some_and(|did|did!=app.brain.did){return text(StatusCode::FORBIDDEN,"Forbidden".into());}
        let v=if method==Method::GET{app.brain.physics_review().await}else if method==Method::POST{let bytes=match read_body_up_to(request,BODY_MAX).await{Ok(v)=>v,Err(response)=>return response};let Some(g)=crate::activity_grid_candidates::parse_grant(&bytes)else{return text(StatusCode::BAD_REQUEST,"Invalid physics approval".into());};app.brain.approve_physics(g).await}else{return method_not_allowed("GET,POST");};
        return match v.and_then(|v|noesis_brain::json::parse(&v.to_string())){Some(v)=>json(&v),None=>text(StatusCode::CONFLICT,"Physics review unavailable".into())};
    }
    if path == "/local/activity-comparison" {
        if !secret_ok {return unauthorized();}
        if method != Method::GET {return method_not_allowed("GET");}
        if query_get(request.uri().query(),"did").is_some_and(|did|did!=app.brain.did){return text(StatusCode::FORBIDDEN,"Forbidden".into());}
        let active=app.brain.stage0_verified();
        return match crate::activity_comparison::snapshot(&app.brain.lock_ledger(),&app.brain.did) {
            Ok(mut value)=>{
                let last=app.brain.weighted_active_tick.load(std::sync::atomic::Ordering::SeqCst);
                value["last_ranked_tick"]=if last>=0{serde_json::json!(last)}else{serde_json::Value::Null};
                value["ranking_active"]=serde_json::json!(active);
                value["comparison_only"]=serde_json::json!(!active);
                match noesis_brain::json::parse(&value.to_string()){Some(value)=>json(&value),None=>internal_error()}
            },
            Err(_)=>internal_error(),
        };
    }
    if path == "/local/goal-sharing" {
        if !secret_ok {return unauthorized();}
        let body=if method==Method::GET {None} else if method==Method::POST {
            match read_body_up_to(request,BODY_MAX).await {Ok(bytes)=>Some(bytes),Err(response)=>return response}
        } else {return method_not_allowed("GET, POST");};
        let scope=app.brain.grid.get().map(|link|(app.brain.grid_name.as_str(),link.base_url.as_str(),link.tokens.civic_did()));
        if let Some(scope)=scope {
            if let Some(query)=body.as_deref().and_then(|raw|crate::goal_sharing_consent::inspect_command(raw,&app.brain.did,scope)){
                let Some(link)=app.brain.grid.get() else{return internal_error();};
                let Some(projected)=crate::goal_sharing_consent::inspect_connected(link,scope,query).await else{return text(StatusCode::CONFLICT,"Goal sharing inspection unavailable".into());};
                return match noesis_brain::json::parse(&serde_json::json!({"did":app.brain.did,"projection":projected}).to_string()){Some(value)=>json(&value),None=>internal_error()};
            }
        }
        let active=app.brain.stage0_verified();
        let mut telos=app.brain.lock_telos();let mut ledger=app.brain.lock_ledger();
        let result=crate::goal_sharing_consent::Journal::new(&mut ledger,&app.brain.did,&mut telos,scope).command(body.as_deref());
        return match result{Ok(mut value)=>{value["sharing_active"]=serde_json::json!(active);match noesis_brain::json::parse(&value.to_string()){Some(value)=>json(&value),None=>internal_error()}},Err(_)=>text(StatusCode::CONFLICT,"Goal sharing consent unavailable or stale".into())};
    }
    if path == "/local/community-participation" {
        if !secret_ok { return unauthorized(); }
        let body=if method==Method::GET {None} else if method==Method::POST {
            match read_body_up_to(request,BODY_MAX).await {Ok(bytes)=>Some(bytes),Err(response)=>return response}
        } else {return method_not_allowed("GET, POST");};
        let scope=app.brain.grid.get().map(|link|(app.brain.grid_name.as_str(),link.base_url.as_str(),link.tokens.civic_did()));
        if let Some(id)=body.as_deref().and_then(|raw|crate::community_participation::review_id(raw,&app.brain.did)) {
            let Some(link)=app.brain.grid.get() else{return text(StatusCode::CONFLICT,"Community review unavailable".into());};
            let Some(caller)=link.restricted_caller() else{return internal_error();};
            let Some(value)=crate::community_participation::review(&caller,scope.unwrap(),&id).await else{return text(StatusCode::CONFLICT,"Community review unavailable".into());};
            return match noesis_brain::json::parse(&serde_json::json!({"did":app.brain.did,"review":value}).to_string()){Some(value)=>json(&value),None=>internal_error()};
        }
        let active=app.brain.stage0_verified();
        let mut telos=app.brain.lock_telos();let mut ledger=app.brain.lock_ledger();
        let result=crate::community_participation::Journal::new(&mut ledger,&app.brain.did,&mut telos,scope).command(body.as_deref());
        return match result {
            Ok(mut value)=>{value["active"]=serde_json::json!(active);match noesis_brain::json::parse(&value.to_string()){Some(value)=>json(&value),None=>internal_error()}},
            Err(_)=>text(StatusCode::CONFLICT,"Community setting unavailable or stale".into()),
        };
    }
    if path == "/local/publication-drafts" {
        if !secret_ok { return unauthorized(); }
        let body = if method == Method::GET { None } else if method == Method::POST {
            match read_body_up_to(request, BODY_MAX).await { Ok(bytes)=>Some(bytes), Err(response)=>return response }
        } else {return method_not_allowed("GET, POST");};
        let scope=app.brain.grid.get().map(|link| (app.brain.grid_name.as_str(),link.base_url.as_str(),link.tokens.civic_did()));
        let active=app.brain.stage0_verified();
        let mut telos=app.brain.lock_telos();
        let mut ledger=app.brain.lock_ledger();
        return match crate::publication_drafts::drafts(&mut ledger,&app.brain.did,&mut telos,scope,body.as_deref()) {
            Ok(mut value)=>{value["publication_active"]=serde_json::json!(active);match noesis_brain::json::parse(&value.to_string()){Some(value)=>json(&value),None=>internal_error()}},
            Err(_)=>text(StatusCode::CONFLICT,"Publication draft unavailable or stale".into()),
        };
    }
    if path == "/local/telos" {
        if !secret_ok { return unauthorized(); }
        if query_get(request.uri().query(), "did").is_some_and(|did| did != app.brain.did) {
            return text(StatusCode::FORBIDDEN, "Forbidden".into());
        }
        let outcome = if method == Method::GET {
            let mut telos = app.brain.lock_telos();
            crate::durable_telos::snapshot(&app.brain.lock_ledger(), &app.brain.did, &mut telos)
        } else if method == Method::POST {
            let bytes = match read_body_up_to(request, BODY_MAX).await {Ok(bytes)=>bytes,Err(response)=>return response};
            let command = match crate::durable_telos::local_command(&bytes) {Ok(command)=>command,Err(_)=>return text(StatusCode::BAD_REQUEST,"Invalid command".into())};
            if command["action"].as_str() == Some("replace") {return text(StatusCode::FORBIDDEN,"H4 operator replacement is a separate audited workflow".into());}
            let mut telos = app.brain.lock_telos();
            crate::durable_telos::request(&app.brain.lock_ledger(),&app.brain.did,&mut telos,&command)
        } else {return method_not_allowed("GET, POST");};
        return match outcome {
            Ok(value) => match noesis_brain::json::parse(&value.to_string()) { Some(value)=>json(&value),None=>internal_error() },
            Err(_) => text(StatusCode::CONFLICT,"Telos change unavailable or stale".into()),
        };
    }
    if path == "/local/autonomy/work" {
        if !secret_ok { return unauthorized(); }
        return work_autonomy(&app.brain,method,request).await;
    }
    if matches!(path.as_str(), "/local/autonomy" | "/local/autonomy/order" | "/local/autonomy/research" | "/local/autonomy/research-topic" | "/local/autonomy/procurement" | "/local/autonomy/curation" | "/local/autonomy/deck-draft" | "/local/autonomy/hearing" | "/local/autonomy/appeal" | "/local/autonomy/market" | "/local/autonomy/complaint") {
        if !secret_ok {
            return unauthorized();
        }
        return autonomy(&app.brain, &path, method, request).await;
    }
    if path == CHAT_ROUTE || path == DISCUSS_ROUTE || path == "/local/wiki/create" {
        if method != Method::POST {
            return method_not_allowed("POST");
        }
        if !secret_ok {
            return unauthorized();
        }
        if path == "/local/wiki/create" {
            return create_wiki_pages(&app.brain, request).await;
        }
        return chat(&app, request, path == DISCUSS_ROUTE).await;
    }
    if path == CHAT_STREAM_ROUTE || path == CHAT_STOP_ROUTE {
        if method != Method::POST {
            return method_not_allowed("POST");
        }
        if !secret_ok {
            return unauthorized();
        }
        if path == CHAT_STOP_ROUTE {
            // Stop the running turn before its next tool (`request_chat_stop`); say whether one runs.
            let running = app.streaming.load(std::sync::atomic::Ordering::SeqCst) > 0;
            if running {
                app.brain.chat_stop.store(true, std::sync::atomic::Ordering::SeqCst);
            }
            return json(&obj(vec![("stopping", Value::Bool(running))]));
        }
        return chat_stream(&app, request).await;
    }
    if path == TRANSCRIBE_ROUTE {
        if method != Method::POST {
            return method_not_allowed("POST");
        }
        if !secret_ok {
            return unauthorized();
        }
        return transcribe(&app, request).await;
    }
    if LOCAL_AI_ROUTES.contains(&path.as_str()) {
        if method != Method::GET && method != Method::HEAD {
            return method_not_allowed("GET,HEAD");
        }
        if !secret_ok {
            return unauthorized();
        }
        return local_ai(&app, &path).await;
    }
    if path == TOOLS_ROUTE {
        if method != Method::GET && method != Method::HEAD {
            return method_not_allowed("GET,HEAD");
        }
        if !secret_ok {
            return unauthorized();
        }
        return json(&app.brain.local_tools().await);
    }
    if path == "/local/room-pilot" || path == "/local/ip-rights" {
        if method != Method::GET && method != Method::POST {
            return method_not_allowed("GET,POST");
        }
        if !secret_ok || app.secret.is_empty() {
            return unauthorized();
        }
        let body = if method == Method::POST {
            match read_body_up_to(request, 4096).await {
                Ok(body) => Some(body),
                Err(response) => return response,
            }
        } else {
            None
        };
        let (code, value) = if path == "/local/ip-rights" {
            match app.brain.local_ip_rights(body.as_deref()).await {
                Ok(value) => (StatusCode::OK, value),
                Err(code) => (code, serde_json::json!({"error": "ip_rights_failed"})),
            }
        } else {
            (StatusCode::OK, app.brain.local_room_pilot(body.as_deref()).await)
        };
        let mut response = Response::new(Body::from(value.to_string()));
        *response.status_mut() = code;
        response.headers_mut().insert(header::CONTENT_TYPE, HeaderValue::from_static("application/json; charset=utf-8"));
        response.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
        return response;
    }
    if path == "/local/community/join" || path == "/local/room-avatars" {
        if method != Method::POST {
            return method_not_allowed("POST");
        }
        if !secret_ok || app.secret.is_empty() {
            return unauthorized();
        }
        let body = match read_body_up_to(request, 4096).await {
            Ok(body) => body,
            Err(response) => return response,
        };
        if path == "/local/room-avatars" {
            return json(&app.brain.room_avatars(&body).await);
        }
        return json(&app.brain.join_open_community(&body).await);
    }
    if matches!(path.as_str(), "/local/usage" | "/local/assets" | "/local/relationships") {
        if method != Method::GET {
            return method_not_allowed("GET");
        }
        if !secret_ok || app.secret.is_empty() {
            return unauthorized();
        }
        let snapshot = match path.as_str() {
            "/local/assets" => app.brain.local_assets().await,
            "/local/relationships" => app.brain.local_relationships().await,
            _ => return json(&app.brain.llm.usage.snapshot()),
        };
        let mut response = Response::new(Body::from(snapshot.to_string()));
        response.headers_mut().insert(header::CONTENT_TYPE, HeaderValue::from_static("application/json; charset=utf-8"));
        response.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
        return response;
    }
    if path == GRID_ROUTE {
        if method != Method::GET && method != Method::HEAD {
            return method_not_allowed("GET,HEAD");
        }
        if !secret_ok {
            return unauthorized();
        }
        return json(&app.brain.local_grid().await);
    }
    if let Some(section) = path.strip_prefix(GRID_EXPLORER_PREFIX) {
        let Some(service_path) = crate::grid_explorer::service_path(section) else {
            return not_found();
        };
        if method != Method::GET {
            return method_not_allowed("GET");
        }
        if !secret_ok {
            return unauthorized();
        }
        return json(&app.brain.local_grid_explorer(service_path).await);
    }
    if READ_ROUTES.contains(&path.as_str()) {
        if method != Method::GET && method != Method::HEAD {
            return method_not_allowed("GET,HEAD");
        }
    } else {
        for (prefix, allowed) in LATER_ROUTES {
            if !(path.len() > prefix.len() && path.starts_with(prefix) && !path[prefix.len()..].contains('/')) {
                continue;
            }
            if method.as_str() != allowed && method != Method::HEAD {
                return method_not_allowed("GET,HEAD");
            }
            // The secret first, as on every Python route; then say what is missing.
            if !secret_ok {
                return unauthorized();
            }
            return text(StatusCode::NOT_IMPLEMENTED, format!("501: {path} is not in the Rust Brain yet"));
        }
        return not_found();
    }

    if !secret_ok {
        return unauthorized();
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

async fn work_autonomy(brain:&Brain,method:Method,request:Request)->Response {
    let value=if method==Method::GET {
        let query:Vec<(String,String)>=url::form_urlencoded::parse(request.uri().query().unwrap_or("").as_bytes()).into_owned().collect();
        if query.is_empty(){brain.work_autonomy()}else{let Some(v)=brain.work_projection(&query).await else{return text(StatusCode::SERVICE_UNAVAILABLE,"Work review unavailable".into());};v}
    } else if method==Method::POST {
        let body=match read_body_up_to(request,64*1024).await{Ok(b)=>b,Err(r)=>return r};
        let Ok(grant)=serde_json::from_slice::<crate::configured_work::Grant>(&body)else{return text(StatusCode::BAD_REQUEST,"Invalid Work authorization".into());};
        if !brain.authorize_work(grant){return text(StatusCode::CONFLICT,"Work authorization unavailable".into());}
        brain.work_autonomy()
    }else{return method_not_allowed("GET,POST");};
    let mut response=Response::new(Body::from(value.to_string()));
    response.headers_mut().insert(header::CONTENT_TYPE,HeaderValue::from_static("application/json; charset=utf-8"));
    response.headers_mut().insert(header::CACHE_CONTROL,HeaderValue::from_static("no-store"));response
}

async fn autonomy(brain: &Brain, path: &str, method: Method, request: Request) -> Response {
    if path.ends_with("/hearing") {
        if method == Method::POST {
            let body=match read_body_up_to(request,4096).await {Ok(body)=>body,Err(response)=>return response};
            let Ok(approval)=serde_json::from_slice::<crate::configured_polis::hearing::Disclosure>(&body)else{return text(StatusCode::BAD_REQUEST,"Invalid hearing disclosure".into())};
            if !brain.approve_hearing(approval){return text(StatusCode::CONFLICT,"Hearing disclosure unavailable".into())}
        } else if method != Method::GET {return method_not_allowed("GET,POST")}
        let Some(snapshot)=brain.hearing_review()else{return text(StatusCode::CONFLICT,"Hearing review unavailable".into())};
        let mut response=Response::new(Body::from(snapshot.to_string()));
        response.headers_mut().insert(header::CONTENT_TYPE,HeaderValue::from_static("application/json; charset=utf-8"));
        response.headers_mut().insert(header::CACHE_CONTROL,HeaderValue::from_static("no-store"));
        return response
    }
    if path.ends_with("/deck-draft") {
        if method == Method::POST {
            let body=match read_body_up_to(request,4096).await {Ok(body)=>body,Err(response)=>return response};
            let Ok(approval)=serde_json::from_slice::<crate::configured_polis::draft::Disclosure>(&body)else{return text(StatusCode::BAD_REQUEST,"Invalid disclosure approval".into())};
            if !brain.approve_deck_draft(approval){return text(StatusCode::CONFLICT,"Disclosure approval unavailable".into())}
        } else if method != Method::GET {return method_not_allowed("GET,POST")}
        let Some(snapshot)=brain.deck_draft_review()else{return text(StatusCode::CONFLICT,"Disclosure review unavailable".into())};
        let mut response=Response::new(Body::from(snapshot.to_string()));
        response.headers_mut().insert(header::CONTENT_TYPE,HeaderValue::from_static("application/json; charset=utf-8"));
        response.headers_mut().insert(header::CACHE_CONTROL,HeaderValue::from_static("no-store"));
        return response
    }
    let order = path.ends_with("/order");
    let research = path.ends_with("/research");
    let topic = path.ends_with("/research-topic");
    let procurement = path.ends_with("/procurement");
    if path.ends_with("/complaint") {
        let value=if method==Method::GET{
            let query:Vec<(String,String)>=url::form_urlencoded::parse(request.uri().query().unwrap_or("").as_bytes()).into_owned().collect();
            brain.complaint_review(&query).await
        }else if method==Method::POST{
            let body=match read_body_up_to(request,24000).await{Ok(body)=>body,Err(response)=>return response};
            if let Ok(value)=serde_json::from_slice::<serde_json::Value>(&body){
                if value.get("preview_selection").is_some(){brain.complaint_private_review(&value).await}else{
                    let Ok(grant)=serde_json::from_value::<crate::configured_civic_evidence::Approval>(value)else{return text(StatusCode::BAD_REQUEST,"Invalid complaint approval".into())};
                    brain.approve_complaint(grant).await
                }
            }else{return text(StatusCode::BAD_REQUEST,"Invalid complaint approval".into())}
        }else{return method_not_allowed("GET,POST")};
        let Some(value)=value else{return text(StatusCode::CONFLICT,"Complaint review or approval unavailable".into())};
        let mut response=Response::new(Body::from(value.to_string()));
        response.headers_mut().insert(header::CONTENT_TYPE,HeaderValue::from_static("application/json; charset=utf-8"));
        response.headers_mut().insert(header::CACHE_CONTROL,HeaderValue::from_static("no-store"));return response;
    }
    if path.ends_with("/appeal") {
        let value = if method == Method::GET {
            let query:Vec<(String,String)>=url::form_urlencoded::parse(request.uri().query().unwrap_or("").as_bytes()).into_owned().collect();
            brain.appeal_review(&query).await
        } else if method == Method::POST {
            let body=match read_body_up_to(request,24000).await{Ok(body)=>body,Err(response)=>return response};
            let Ok(grant)=serde_json::from_slice::<crate::configured_appeal::Approval>(&body)else{return text(StatusCode::BAD_REQUEST,"Invalid appeal approval".into())};
            brain.approve_appeal(grant).await
        } else {return method_not_allowed("GET,POST");};
        let Some(value)=value else{return text(StatusCode::CONFLICT,"Appeal review or approval unavailable".into());};
        let mut response=Response::new(Body::from(value.to_string()));
        response.headers_mut().insert(header::CONTENT_TYPE,HeaderValue::from_static("application/json; charset=utf-8"));
        response.headers_mut().insert(header::CACHE_CONTROL,HeaderValue::from_static("no-store"));return response;
    }
    if path.ends_with("/market") {
        let value = if method == Method::GET {
            let query:Vec<(String,String)>=url::form_urlencoded::parse(request.uri().query().unwrap_or("").as_bytes()).into_owned().collect();
            brain.market_review(&query).await
        } else if method == Method::POST {
            let body=match read_body_up_to(request,24000).await{Ok(body)=>body,Err(response)=>return response};
            let Ok(grant)=serde_json::from_slice::<crate::configured_market::Approval>(&body)else{return text(StatusCode::BAD_REQUEST,"Invalid market approval".into())};
            brain.approve_market(grant).await
        } else {return method_not_allowed("GET,POST");};
        let Some(value)=value else{return text(StatusCode::CONFLICT,"Market review or approval unavailable".into());};
        let mut response=Response::new(Body::from(value.to_string()));
        response.headers_mut().insert(header::CONTENT_TYPE,HeaderValue::from_static("application/json; charset=utf-8"));
        response.headers_mut().insert(header::CACHE_CONTROL,HeaderValue::from_static("no-store"));return response;
    }
    let curation = path.ends_with("/curation");
    if (procurement || curation) && method == Method::GET {
        let query: Vec<(String,String)> = url::form_urlencoded::parse(request.uri().query().unwrap_or("").as_bytes()).into_owned().collect();
        let result = if curation {brain.curation_review(&query).await} else {brain.procurement_review(&query).await};
        let Some(snapshot) = result else {
            return text(StatusCode::CONFLICT,"Procurement review unavailable".into());
        };
        let mut response = Response::new(Body::from(snapshot.to_string()));
        response.headers_mut().insert(header::CONTENT_TYPE, HeaderValue::from_static("application/json; charset=utf-8"));
        response.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
        return response;
    }
    if method == Method::POST {
        let body = match read_body_up_to(request, if procurement { 210 * 1024 } else { 4096 }).await {
            Ok(body) => body,
            Err(response) => return response,
        };
        let applied = if order {
            return text(StatusCode::GONE, "Order-only mode has been retired".into());
        } else if curation {
            match serde_json::from_slice::<crate::configured_curation::Grant>(&body) {
                Ok(cmd)=>brain.approve_curation(cmd),
                _=>return text(StatusCode::BAD_REQUEST,"Invalid curation approval".into()),
            }
        } else if procurement {
            match serde_json::from_slice::<crate::configured_procurement::Approval>(&body) {
                Ok(cmd) => brain.approve_procurement(cmd),
                _ => return text(StatusCode::BAD_REQUEST, "Invalid procurement approval".into()),
            }
        } else if topic {
            match serde_json::from_slice::<crate::autonomy::ResearchTopic>(&body) {
                Ok(cmd) if cmd.did == brain.did => brain.autonomy.submit_research_topic(cmd),
                _ => return text(StatusCode::BAD_REQUEST, "Invalid public topic or Nous identity".into()),
            }
        } else if research {
            match serde_json::from_slice::<crate::autonomy::ResearchAccess>(&body) {
                Ok(cmd) if cmd.did == brain.did => brain.autonomy.change_research_access(cmd),
                _ => return text(StatusCode::BAD_REQUEST, "Invalid research setting or Nous identity".into()),
            }
        } else {
            match serde_json::from_slice::<crate::autonomy::Change>(&body) {
                Ok(cmd) if cmd.did == brain.did => {
                    if cmd.mode.is_some_and(|mode| mode != crate::autonomy::Mode::Automatic)
                        || cmd.approve.is_some() || cmd.decline.is_some()
                    {
                        return text(StatusCode::CONFLICT, "100% Automatic is the only automation mode".into());
                    }
                    brain.autonomy.change(cmd, brain.seen_tick())
                }
                _ => return text(StatusCode::BAD_REQUEST, "Invalid change or Nous identity".into()),
            }
        };
        if !applied {
            return text(StatusCode::CONFLICT, "The autonomy state changed or does not permit that command".into());
        }
    } else if order || research || topic || procurement || curation || (method != Method::GET && method != Method::HEAD) {
        return method_not_allowed(if procurement || curation { "GET,POST" } else if order || research || topic { "POST" } else { "GET,HEAD,POST" });
    }

    let (goal, task) = brain.autonomy_goal_task();
    let Some(mut snapshot) = brain.autonomy.snapshot(&brain.did, brain.seen_tick(), goal, task) else {
        return internal_error();
    };
    snapshot["outcome"] = serde_json::json!(brain.autonomy_outcome().or_else(|| brain.autonomy_research_outcome()));
    snapshot["public_research_activity"] = serde_json::json!(brain.public_research_activity());
    snapshot["peer_activity"] = serde_json::json!(brain.peer_autonomy_activity());
    snapshot["plan_progress"] = snapshot["goal"].as_str()
        .and_then(|goal| brain.autonomy_plan_progress(goal))
        .map(|(completed, total)| serde_json::json!({ "completed": completed, "total": total }))
        .unwrap_or(serde_json::Value::Null);
    let Ok(history) = brain.autonomy_history() else { return internal_error() };
    snapshot["history"] = serde_json::Value::Array(history);
    let Ok(duty_alerts) = brain.duty_alerts() else { return internal_error() };
    snapshot["duty_alerts"] = serde_json::json!(duty_alerts);
    snapshot["tick"] = serde_json::json!(brain.seen_tick());
    let mut response = Response::new(Body::from(snapshot.to_string()));
    response.headers_mut().insert(header::CONTENT_TYPE, HeaderValue::from_static("application/json; charset=utf-8"));
    response.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    response
}

fn obj(entries: Vec<(&str, Value)>) -> Value {
    Value::Object(entries.into_iter().map(|(k, v)| (k.to_string(), v)).collect())
}

fn memory_recent(brain: &Brain, limit: i64) -> Result<Value, Fault> {
    let memories = brain.with_memory(|conn| store::recent_memories(conn, limit))?;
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

async fn create_wiki_pages(brain: &Brain, request: Request) -> Response {
    #[derive(serde::Deserialize)]
    #[serde(deny_unknown_fields)]
    struct Batch {
        pages: Vec<store::NewWikiPage>,
    }

    let body = match read_body_up_to(request, BODY_MAX).await {
        Ok(bytes) => bytes,
        Err(response) => return response,
    };
    let Ok(Batch { mut pages }) = serde_json::from_slice(&body) else {
        return text(StatusCode::BAD_REQUEST, "Invalid wiki request".into());
    };
    if !(1..=10).contains(&pages.len()) {
        return text(StatusCode::BAD_REQUEST, "Provide 1 to 10 pages".into());
    }
    for page in &mut pages {
        page.title = page.title.trim().to_owned();
        if page.title.is_empty() || page.title.chars().count() > 100 || page.title.chars().any(char::is_control)
            || page.content.trim().is_empty() || page.content.chars().count() > 4000 || page.content.contains('\0')
        {
            return text(StatusCode::BAD_REQUEST, "Invalid wiki title or content".into());
        }
    }
    let Some(db) = &brain.db else {
        return text(StatusCode::SERVICE_UNAVAILABLE, "No wiki storage available".into());
    };
    let mut db = db.lock().unwrap_or_else(|p| p.into_inner());
    match store::create_wiki_pages(&mut db.nous, &pages, &crate::brain::now_isoformat()) {
        Ok(true) => json(&obj(vec![("created", Value::Int(pages.len() as i64))])),
        Ok(false) => text(StatusCode::CONFLICT, "Duplicate wiki title. No pages created.".into()),
        Err(_) => internal_error(),
    }
}
