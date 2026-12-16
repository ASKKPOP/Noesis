//! The fixed OpenAI Chat Completions endpoint used by the Mac Brain.

use std::collections::HashSet;

use noesis_brain::json::{self, dumps_compact, Object, Value};
use reqwest::header::{HeaderValue, AUTHORIZATION, CONTENT_TYPE};
use reqwest::{Client, Request, StatusCode};

use super::{
    loads_bytes, obj, s, Duration, Failure, Options, Outcome, Reply, ToolCall, ToolReply, ToolSpec,
};

pub const OPENAI_MODEL: &str = "gpt-5.4-mini";
pub const OPENAI_MODELS: [&str; 3] = [OPENAI_MODEL, "gpt-5.4", "gpt-5.5"];

const OPENAI_API: &str = "https://api.openai.com/v1";

fn failed(message: &str) -> Failure {
    Failure::Llm(format!("[openai] {message}"))
}

fn check_status(status: StatusCode) -> Outcome<()> {
    if status.is_success() {
        return Ok(());
    }
    let message = match status.as_u16() {
        401 => "OpenAI rejected the authentication. Check the API key in Settings → Brain, then restart the Brain.",
        403 | 404 => "Check whether your OpenAI project has access to this model.",
        400 => "OpenAI rejected the request for this model.",
        429 => "The API rate limit or quota was reached.",
        _ => "The API did not complete the request.",
    };
    // The response body can echo the credential, user prompt or a tool result.
    Err(failed(&format!("{message} (HTTP {})", status.as_u16())))
}

pub struct OpenAi {
    model: String,
    authorization: HeaderValue,
    http: Client,
    pub(super) window: Option<usize>,
}

impl OpenAi {
    pub(crate) const TOOL_LIMIT: usize = 128;

    pub fn new(model: &str, key: &str) -> Result<Self, String> {
        if !OPENAI_MODELS.contains(&model) {
            return Err("[openai] Choose a supported OpenAI model.".into());
        }
        let key = key.trim();
        if key.is_empty() || !key.bytes().all(|byte| byte.is_ascii_graphic()) {
            return Err("[openai] A valid API key is required.".into());
        }
        let mut authorization = HeaderValue::from_str(&format!("Bearer {key}"))
            .map_err(|_| "[openai] A valid API key is required.".to_owned())?;
        authorization.set_sensitive(true);
        let http = crate::tls::client_builder()
            .https_only(true)
            .no_proxy()
            .redirect(reqwest::redirect::Policy::none())
            .retry(reqwest::retry::never())
            .connect_timeout(Duration::from_secs(10))
            .timeout(Duration::from_secs(120))
            .build()
            .map_err(|_| "[openai] Could not start the API client.".to_owned())?;
        Ok(Self {
            model: model.into(),
            authorization,
            http,
            window: None,
        })
    }

    pub(crate) fn model(&self) -> &str {
        &self.model
    }

    /// Model access probe. Generation checks its own status, without making this extra request.
    pub(super) async fn is_available(&self) -> bool {
        let model = format!("{OPENAI_API}/models/{}", self.model);
        self.http
            .get(model)
            .header(AUTHORIZATION, self.authorization.clone())
            .send()
            .await
            .is_ok_and(|response| response.status().is_success())
    }

    fn request<'a>(
        &self,
        messages: &Value,
        tools: &'a [ToolSpec],
        options: &Options,
    ) -> Outcome<(Request, &'a [ToolSpec])> {
        let offered = &tools[..tools.len().min(Self::TOOL_LIMIT)];
        let deep_reasoning = options.deep_reasoning && options.json_mode && offered.is_empty()
            && options.stop_sequences.is_empty() && options.images.is_empty();
        let mut body = vec![
            ("model", s(self.model())),
            ("messages", Value::List(messages_for(messages, options)?)),
            ("stream", Value::Bool(false)),
            ("store", Value::Bool(false)),
            ("reasoning_effort", s(if deep_reasoning { "high" } else { "none" })),
            (
                "max_completion_tokens",
                Value::Int(options.max_tokens.clamp(1, 65_536)),
            ),
        ];
        if options.json_mode && offered.is_empty() {
            body.push(("response_format", obj(vec![("type", s("json_object"))])));
        }
        if !options.stop_sequences.is_empty() {
            body.push((
                "stop",
                Value::List(options.stop_sequences.iter().map(|stop| s(stop)).collect()),
            ));
        }
        if !offered.is_empty() {
            body.push((
                "tools",
                Value::List(offered.iter().map(function_spec).collect()),
            ));
        }
        let body =
            dumps_compact(&obj(body)).ok_or_else(|| failed("The request could not be encoded."))?;
        let request = self.http
            .post(format!("{OPENAI_API}/chat/completions"))
            .header(AUTHORIZATION, self.authorization.clone())
            .header(CONTENT_TYPE, "application/json")
            .body(body)
            .build()
            .map_err(|_| failed("The request could not be prepared."))?;
        Ok((request, offered))
    }

    pub(super) async fn generate(&self, prompt: &str, options: &Options) -> Outcome<Reply> {
        let messages = Value::List(vec![message("user", s(prompt))]);
        let reply = self.generate_with_tools(&messages, &[], options).await?;
        Ok(Reply {
            text: reply.text,
            model: reply.model,
            provider: reply.provider,
            usage: reply.usage,
        })
    }

    pub(super) async fn generate_with_tools(
        &self,
        messages: &Value,
        tools: &[ToolSpec],
        options: &Options,
    ) -> Outcome<ToolReply> {
        let (request, offered) = self.request(messages, tools, options)?;
        let response = self
            .http
            .execute(request)
            .await
            .map_err(|_| failed("Could not reach the API."))?;
        check_status(response.status())?;
        let body = response
            .bytes()
            .await
            .map_err(|_| failed("Could not read the API response."))?;
        read_reply(&body, offered, self.model())
    }
}

fn fields(value: &Value) -> Option<&Object> {
    match value {
        Value::Object(fields) => Some(fields),
        _ => None,
    }
}

fn list(value: &Value) -> Option<&[Value]> {
    match value {
        Value::List(items) => Some(items),
        _ => None,
    }
}

fn string(value: &Value) -> Option<&str> {
    match value {
        Value::Str(value) => Some(value),
        _ => None,
    }
}

fn string_field<'a>(fields: &'a Object, key: &str) -> Option<&'a str> {
    json::get(fields, key).and_then(string)
}

fn message(role: &str, content: Value) -> Value {
    obj(vec![("role", s(role)), ("content", content)])
}

fn function_spec(tool: &ToolSpec) -> Value {
    obj(vec![
        ("type", s("function")),
        (
            "function",
            obj(vec![
                ("name", s(&tool.name)),
                ("description", s(&tool.description)),
                ("parameters", tool.input_schema.clone()),
            ]),
        ),
    ])
}

fn messages_for(messages: &Value, options: &Options) -> Outcome<Vec<Value>> {
    let invalid = || failed("The conversation could not be sent.");
    let mut out = Vec::new();
    let mut system = options.system_prompt.clone().unwrap_or_default();
    if options.json_mode {
        system.push_str("\nReturn only a JSON object.");
    }
    if !system.is_empty() {
        out.push(message("system", s(&system)));
    }
    let mut images = options.images.as_slice();
    for entry in list(messages).ok_or_else(invalid)? {
        let entry = fields(entry).ok_or_else(invalid)?;
        let role = string_field(entry, "role").ok_or_else(invalid)?;
        let content = json::get(entry, "content").ok_or_else(invalid)?;
        match (role, content) {
            ("user", Value::Str(text)) => {
                out.push(message("user", text_with_images(text, images)));
                images = &[];
            }
            ("assistant", Value::Str(_)) => out.push(message(role, content.clone())),
            ("assistant", Value::List(blocks)) => out.push(assistant_message(blocks)?),
            ("user", Value::List(blocks)) => {
                for block in blocks {
                    let block = fields(block).ok_or_else(invalid)?;
                    match string_field(block, "type") {
                        Some("tool_result") => {
                            let content = string_field(block, "content").ok_or_else(invalid)?;
                            out.push(obj(vec![
                                ("role", s("tool")),
                                ("content", s(content)),
                                (
                                    "tool_call_id",
                                    s(string_field(block, "tool_use_id").ok_or_else(invalid)?),
                                ),
                            ]));
                        }
                        Some("text") => {
                            let text = string_field(block, "text").ok_or_else(invalid)?;
                            out.push(message("user", text_with_images(text, images)));
                            images = &[];
                        }
                        _ => return Err(invalid()),
                    }
                }
            }
            _ => return Err(invalid()),
        }
    }
    Ok(out)
}

fn text_with_images(text: &str, images: &[crate::chat_images::Image]) -> Value {
    if images.is_empty() {
        return s(text);
    }
    let mut parts = vec![obj(vec![("type", s("text")), ("text", s(text))])];
    parts.extend(images.iter().map(|image| {
        let data = format!("data:{};base64,{}", image.media_type, image.data);
        obj(vec![
            ("type", s("image_url")),
            ("image_url", obj(vec![("url", s(&data))])),
        ])
    }));
    Value::List(parts)
}

fn assistant_message(blocks: &[Value]) -> Outcome<Value> {
    let invalid = || failed("The conversation could not be sent.");
    let mut text = String::new();
    let mut calls = Vec::new();
    for block in blocks {
        let block = fields(block).ok_or_else(invalid)?;
        match string_field(block, "type") {
            Some("text") => text.push_str(string_field(block, "text").ok_or_else(invalid)?),
            Some("tool_use") => {
                let input = json::get(block, "input")
                    .and_then(dumps_compact)
                    .ok_or_else(invalid)?;
                calls.push(obj(vec![
                    ("type", s("function")),
                    ("id", s(string_field(block, "id").ok_or_else(invalid)?)),
                    (
                        "function",
                        obj(vec![
                            ("name", s(string_field(block, "name").ok_or_else(invalid)?)),
                            ("arguments", s(&input)),
                        ]),
                    ),
                ]));
            }
            _ => return Err(invalid()),
        }
    }
    if calls.is_empty() {
        Ok(message("assistant", s(&text)))
    } else {
        let content = if text.is_empty() {
            Value::Null
        } else {
            s(&text)
        };
        Ok(obj(vec![
            ("role", s("assistant")),
            ("content", content),
            ("tool_calls", Value::List(calls)),
        ]))
    }
}

fn read_reply(bytes: &[u8], offered: &[ToolSpec], model: &str) -> Outcome<ToolReply> {
    let invalid = || failed("The API returned an invalid reply.");
    let root = loads_bytes(bytes).ok_or_else(invalid)?;
    let response = fields(&root).ok_or_else(invalid)?;
    let choice = json::get(response, "choices")
        .and_then(list)
        .and_then(|choices| choices.first())
        .and_then(fields)
        .ok_or_else(invalid)?;
    let message = json::get(choice, "message")
        .and_then(fields)
        .ok_or_else(invalid)?;
    let reason = string_field(choice, "finish_reason").ok_or_else(invalid)?;
    if reason == "content_filter"
        || string_field(message, "refusal").is_some_and(|text| !text.is_empty())
    {
        return Err(failed("The provider declined to answer this request."));
    }
    let mut ids = HashSet::new();
    let mut tool_calls = Vec::new();
    if let Some(raw) = json::get(message, "tool_calls").filter(|raw| **raw != Value::Null) {
        for call in list(raw).ok_or_else(invalid)? {
            let call = fields(call).ok_or_else(invalid)?;
            let id = string_field(call, "id")
                .filter(|id| !id.is_empty())
                .ok_or_else(invalid)?;
            if reason != "tool_calls"
                || string_field(call, "type") != Some("function")
                || !ids.insert(id)
            {
                return Err(invalid());
            }
            let function = json::get(call, "function")
                .and_then(fields)
                .ok_or_else(invalid)?;
            let name = string_field(function, "name")
                .filter(|name| offered.iter().any(|tool| &tool.name == name))
                .ok_or_else(invalid)?;
            let input = string_field(function, "arguments")
                .and_then(json::parse)
                .filter(|input| matches!(input, Value::Object(_)))
                .ok_or_else(invalid)?;
            tool_calls.push(ToolCall {
                id: s(id),
                name: s(name),
                input,
            });
        }
    }
    let text = string_field(message, "content").unwrap_or_default();
    if tool_calls.is_empty() && (text.is_empty() || !matches!(reason, "stop" | "length")) {
        return Err(invalid());
    }
    let usage = json::get(response, "usage")
        .and_then(fields)
        .map_or_else(Object::new, |usage| {
            ["prompt_tokens", "completion_tokens"]
                .into_iter()
                .filter_map(|key| match json::get(usage, key) {
                    Some(Value::Int(count)) if *count >= 0 => {
                        Some((key.to_owned(), Value::Int(*count)))
                    }
                    _ => None,
                })
                .collect()
        });
    let stop_reason = if tool_calls.is_empty() {
        "end_turn"
    } else {
        "tool_use"
    };
    Ok(ToolReply {
        text: s(text),
        model: s(model),
        provider: "openai",
        usage,
        tool_calls,
        stop_reason: s(stop_reason),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use proptest::prelude::*;
    use proptest::test_runner::{Config, RngAlgorithm, TestRng, TestRunner};
    use serde_json::json;

    fn runner(label: &str) -> TestRunner {
        let seed = std::env::var("PBT_SEED")
            .ok()
            .and_then(|s| s.parse::<u64>().ok())
            .unwrap_or(525_433);
        let cases = std::env::var("PBT_CASES")
            .ok()
            .and_then(|s| s.parse::<u32>().ok())
            .unwrap_or(1000);
        eprintln!("[{label}] PBT_SEED={seed} PBT_CASES={cases}");
        let mut bytes = [0u8; 32];
        bytes[..8].copy_from_slice(&seed.to_le_bytes());
        TestRunner::new_with_rng(
            Config {
                cases,
                failure_persistence: None,
                ..Config::default()
            },
            TestRng::from_seed(RngAlgorithm::ChaCha, &bytes),
        )
    }

    fn tool() -> ToolSpec {
        ToolSpec {
            name: "look_grid".into(),
            description: "Inspect a location in the simulated Grid.".into(),
            input_schema: obj(vec![("type", s("object"))]),
        }
    }

    // P-NAUTO-10: deep effort is reserved for structured, text-only requests without tools.
    #[test]
    fn deep_effort_respects_the_request_contract() {
        let dimensions = (
            prop::sample::select(OPENAI_MODELS.to_vec()),
            any::<bool>(), any::<bool>(), any::<bool>(), any::<bool>(), any::<bool>(),
        );
        runner("P-NAUTO-10 OpenAI effort")
            .run(&dimensions, |(model, deep, json_mode, with_tools, with_stop, with_images)| {
                let client = OpenAi::new(model, "unit-test-key").unwrap();
                let messages = Value::List(vec![message("user", s("Evaluate evidence"))]);
                let tools = if with_tools { vec![tool()] } else { Vec::new() };
                let options = Options {
                    max_tokens: 4_096,
                    json_mode,
                    deep_reasoning: deep,
                    stop_sequences: if with_stop { vec!["stop".into()] } else { Vec::new() },
                    images: if with_images { vec![crate::chat_images::Image {
                        media_type: "image/png".into(), data: "dGVzdA==".into(),
                    }] } else { Vec::new() },
                    ..Options::default()
                };
                let (request, _) = client.request(&messages, &tools, &options).unwrap();
                let body: serde_json::Value = serde_json::from_slice(request.body().unwrap().as_bytes().unwrap()).unwrap();
                let eligible = json_mode && !with_tools && !with_stop && !with_images;
                prop_assert_eq!(&body["reasoning_effort"], if deep && eligible { "high" } else { "none" });
                prop_assert_eq!(body["response_format"].is_object(), json_mode && !with_tools);
                prop_assert_eq!(body["max_completion_tokens"].as_i64(), Some(4_096));
                prop_assert_eq!(&body["store"], false);
                Ok(())
            }).unwrap();
    }

    // P-NOUSCLOUD-01 / P-NOUSCLOUD-05: provider, transport, credential and model remain bound together.
    #[test]
    fn request_uses_only_its_provider() {
        let input = (
            "[a-zA-Z0-9_-]{1,48}",
            ".{1,40}",
            any::<i32>(),
            any::<bool>(),
            prop::sample::select(vec!["gpt-5.4-mini", "gpt-5.4", "gpt-5.5"]),
        );
        runner("P-NOUSCLOUD-01 request")
            .run(&input, |(random_key, prompt, tokens, json_mode, model)| {
                let key = format!("unit-test-key-{random_key}");
                let cloud = OpenAi::new(model, &key).unwrap();
                let image = crate::chat_images::Image {
                    media_type: "image/png".into(),
                    data: "dGVzdA==".into(),
                };
                let options = Options {
                    max_tokens: i64::from(tokens),
                    json_mode,
                    images: vec![image],
                    ..Options::default()
                };
                let messages = Value::List(vec![message("user", s(&prompt))]);
                let (request, _) = cloud.request(&messages, &[], &options).unwrap();
                prop_assert_eq!(
                    request.url().as_str(),
                    "https://api.openai.com/v1/chat/completions"
                );
                let auth = &request.headers()[AUTHORIZATION];
                prop_assert_eq!(auth.to_str().unwrap(), format!("Bearer {key}"));
                prop_assert!(auth.is_sensitive());
                let body = request.body().unwrap().as_bytes().unwrap();
                prop_assert!(!String::from_utf8_lossy(body).contains(&key));
                let body: serde_json::Value = serde_json::from_slice(body).unwrap();
                prop_assert_eq!(&body["model"], model);
                prop_assert_eq!(&body["stream"], false);
                prop_assert_eq!(
                    &body["messages"][if json_mode { 1 } else { 0 }]["content"][0]["text"],
                    prompt.as_str()
                );
                prop_assert_eq!(
                    &body["messages"][if json_mode { 1 } else { 0 }]["content"][1]["image_url"]
                        ["url"],
                    "data:image/png;base64,dGVzdA=="
                );
                prop_assert_eq!(body["response_format"].is_object(), json_mode);
                if json_mode {
                    prop_assert!(body["messages"][0]["content"]
                        .as_str()
                        .unwrap()
                        .contains("Return only a JSON object."));
                }
                let max_tokens = i64::from(tokens).clamp(1, 65_536);
                prop_assert_eq!(&body["store"], false);
                prop_assert_eq!(&body["reasoning_effort"], "none");
                prop_assert_eq!(body["max_completion_tokens"].as_i64(), Some(max_tokens));
                prop_assert!(OpenAi::new("other-model", &key).is_err());
                let padded_key = format!("{key}\r\n");
                prop_assert!(OpenAi::new(OPENAI_MODEL, &padded_key).is_ok());
                let malformed_key = format!("{key}\r\nInjected: header");
                let key_error = OpenAi::new(OPENAI_MODEL, &malformed_key).err().unwrap();
                prop_assert!(!key_error.contains(&key));
                for status in [
                    StatusCode::TEMPORARY_REDIRECT,
                    StatusCode::UNAUTHORIZED,
                    StatusCode::TOO_MANY_REQUESTS,
                ] {
                    let detail = format!("{:?}", check_status(status).unwrap_err());
                    prop_assert!(!detail.contains(&key));
                }
                Ok(())
            })
            .unwrap();
    }

    // P-NOUSCLOUD-01: a reply can execute only well-formed, uniquely identified calls to
    // a tool actually offered on that turn. Results retain the API's original call ID.
    #[test]
    fn tool_cycle_round_trips_only_valid_calls() {
        let input = ("[A-Za-z0-9_-]{1,50}", ".{1,40}", 0u8..6);
        runner("P-NOUSCLOUD-01 tool cycle").run(&input, |(id, place, defect)| {
            let cloud = OpenAi::new(OPENAI_MODEL, "fixture-key").unwrap();
            let tools = [tool()];
            let call = json!({
                "id": if defect == 4 { "" } else { &id },
                "type": "function",
                "function": {
                    "name": if defect == 1 { "other_tool" } else { "look_grid" },
                    "arguments": if defect == 2 { "false".to_owned() } else { json!({"place": &place}).to_string() }
                },
            });
            let calls = if defect == 5 { vec![call.clone(), call] } else { vec![call] };
            let bytes = serde_json::to_vec(&json!({"choices": [{
                "finish_reason": if defect == 3 { "length" } else { "tool_calls" },
                "message": {"role": "assistant", "content": null, "tool_calls": calls}
            }]})).unwrap();
            let decoded = read_reply(&bytes, &tools, OPENAI_MODEL);
            if defect != 0 {
                prop_assert!(decoded.is_err());
                return Ok(());
            }
            let reply = decoded.unwrap();
            let call = &reply.tool_calls[0];
            prop_assert_eq!(&reply.stop_reason, &s("tool_use"));
            prop_assert_eq!(&call.id, &s(&id));
            let loop_history = Value::List(vec![
                message("user", s("Inspect a location")),
                message("assistant", Value::List(vec![obj(vec![
                    ("type", s("tool_use")), ("id", call.id.clone()), ("name", call.name.clone()), ("input", call.input.clone()),
                ])])),
                message("user", Value::List(vec![obj(vec![
                    ("type", s("tool_result")), ("tool_use_id", s(&id)), ("content", s("seen")),
                ])])),
            ]);
            let (request, _) = cloud.request(&loop_history, &tools, &Options::default()).unwrap();
            let body: serde_json::Value = serde_json::from_slice(request.body().unwrap().as_bytes().unwrap()).unwrap();
            let wrapped = &body["messages"][1]["tool_calls"][0];
            prop_assert_eq!(&wrapped["id"], &id);
            let args: serde_json::Value = serde_json::from_str(wrapped["function"]["arguments"].as_str().unwrap()).unwrap();
            prop_assert_eq!(&args["place"], &place);
            prop_assert_eq!(&body["messages"][2]["tool_call_id"], &id);
            prop_assert_eq!(&body["messages"][2]["content"], "seen");
            Ok(())
        }).unwrap();
    }

    // P-NOUSCLOUD-06: the HTTP body and reply validator share the provider-sized prefix.
    #[test]
    fn grid_catalog_stays_within_openai_tool_limit() {
        let sizes = prop_oneof![Just(0usize), Just(127), Just(128), Just(129), Just(168), 0..255usize];
        runner("P-NOUSCLOUD-06").run(&(sizes, any::<u16>()), |(size, offset)| {
            let tools: Vec<_> = (0..size).map(|index| ToolSpec {
                name: format!("grid_{offset}_{index}"),
                ..tool()
            }).collect();
            let cloud = OpenAi::new(OPENAI_MODEL, "fixture-key").unwrap();
            let messages = Value::List(vec![message("user", s("hi"))]);
            let (request, offered) = cloud.request(&messages, &tools, &Options::default()).unwrap();
            let body: serde_json::Value = serde_json::from_slice(request.body().unwrap().as_bytes().unwrap()).unwrap();
            let encoded: Vec<_> = body["tools"].as_array().into_iter().flatten()
                .map(|entry| entry["function"]["name"].as_str().unwrap()).collect();
            prop_assert_eq!(encoded.len(), size.min(128));
            prop_assert!(encoded.iter().copied().eq(tools.iter().take(128).map(|tool| tool.name.as_str())));
            prop_assert!(encoded.iter().copied().eq(offered.iter().map(|tool| tool.name.as_str())));
            let candidate = if size == 0 { 0 } else { usize::from(offset) % (size + 1) };
            let boundary = size.min(128);
            for index in [candidate, boundary.saturating_sub(1), boundary] {
                let bytes = serde_json::to_vec(&json!({"choices": [{
                    "finish_reason": "tool_calls",
                    "message": {"tool_calls": [{"id": "call_test", "type": "function", "function": {
                        "name": format!("grid_{offset}_{index}"), "arguments": "{}"
                    }}]}
                }]})).unwrap();
                prop_assert_eq!(read_reply(&bytes, offered, OPENAI_MODEL).is_ok(), index < boundary);
            }
            Ok(())
        }).unwrap();
    }

    #[tokio::test]
    async fn failed_cloud_turn_does_not_try_the_alternate_model() {
        use crate::llm::{Adapter, Ollama, Router};
        use axum::routing::get;
        use std::sync::{
            atomic::{AtomicUsize, Ordering},
            Arc,
        };

        let fallback = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let fallback_url = format!("http://{}", fallback.local_addr().unwrap());
        let contacted = Arc::new(AtomicUsize::new(0));
        let tag_handler = {
            let contacted = contacted.clone();
            move || {
                contacted.fetch_add(1, Ordering::Relaxed);
                async { r#"{"models":[]}"# }
            }
        };
        let fallback_server = tokio::spawn(async move {
            axum::serve(
                fallback,
                axum::Router::new().route("/api/tags", get(tag_handler)),
            )
            .await
            .unwrap();
        });

        // Refuse HTTPS CONNECT locally. The production client disables proxies; this replacement
        // confines the test transport to loopback while exercising Router and the real request.
        let proxy = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = proxy.local_addr().unwrap();
        let refused = tokio::spawn(async move {
            axum::serve(
                proxy,
                axum::Router::new().fallback(|| async { StatusCode::BAD_GATEWAY }),
            )
            .await
            .unwrap();
        });
        let mut primary = OpenAi::new(OPENAI_MODEL, "fixture-key").unwrap();
        primary.http = Client::builder()
            .proxy(reqwest::Proxy::all(format!("http://{address}")).unwrap())
            .timeout(Duration::from_secs(3))
            .build()
            .unwrap();
        let ollama = || Adapter::Ollama(Ollama::new(s("fixture-model"), &fallback_url).unwrap());
        let router = Router {
            usage: Default::default(),
            small: ollama(),
            primary: Adapter::OpenAi(primary),
            large: ollama(),
        };
        let expected = failed("Could not reach the API.");
        assert_eq!(
            router
                .generate("inspect", &Options::default())
                .await
                .unwrap_err(),
            expected
        );
        let input = Value::List(vec![message("user", s("inspect"))]);
        assert_eq!(
            router
                .generate_with_tools(&input, &[tool()], &Options::default())
                .await
                .unwrap_err(),
            expected
        );
        assert_eq!(contacted.load(Ordering::Relaxed), 0);
        // P-DOING-01/02. Both failed entry points close their span without inventing speed.
        let snapshot = dumps_compact(&router.usage.snapshot()).unwrap();
        let usage: serde_json::Value = serde_json::from_str(&snapshot).unwrap();
        let model = &usage["activity"]["inference"];
        assert_eq!(model["active"], 0);
        assert_eq!(model["finished"], 2);
        assert!(model["tokens_per_second"].is_null());
        refused.abort();
        fallback_server.abort();
    }

    #[test]
    fn reads_text_and_errors_without_provider_payloads_in_diagnostics() {
        let reply = read_reply(br#"{"choices":[{"finish_reason":"stop","message":{"content":"hello"}}],"usage":{"completion_tokens":8,"unsafe":"record"}} "#, &[], OPENAI_MODEL).unwrap();
        assert_eq!(reply.text, s("hello"));
        assert_eq!(
            reply.usage,
            vec![("completion_tokens".into(), Value::Int(8))]
        );
        let rejected = read_reply(
            br#"{"choices":[{"finish_reason":"stop","message":{"refusal":"private text"}}]}"#,
            &[],
            OPENAI_MODEL,
        )
        .unwrap_err();
        assert!(!format!("{rejected:?}").contains("private text"));
    }
}
