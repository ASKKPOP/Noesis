//! The model clients and the chat against what the Python Brain recorded
//! (`brain/parity/fixtures/llm_wire.json`, `local_chat.json`): the same requests sent to the
//! model server, byte for byte apart from the desktop chat guidance, and every reply or
//! failure read the same way.

mod stub;

use std::sync::Arc;

use axum::body::Body;
use axum::http::Request;
use http_body_util::BodyExt;
use noesis_brain::identity::nous_did;
use noesis_brain_server::brain::{Brain, Settings};
use noesis_brain_server::chat::{RECAP_NOTE, REPLY_STYLE, VISUAL_REPLY_NOTE};
use noesis_brain_server::env::llm_settings;
use noesis_brain_server::http::{router, App};
use noesis_brain_server::transcribe::Cohere;
use noesis_brain_server::llm::{Adapter, Claude, Failure, Ollama, Options, Outcome, Reply, Router};
use rusqlite::Connection;
use serde_json::{json, Value as J};
use stub::{closed_port_url, from_json, mask_now, to_json, Stub};
use tower::ServiceExt;

fn fixture(name: &str) -> J {
    let path = format!("{}/../../brain/parity/fixtures/{name}.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{path}: {e}"))).unwrap()
}

fn options(raw: &J) -> Options {
    let mut o = Options::default();
    if raw.is_null() {
        return o;
    }
    if let Some(t) = raw.get("temperature") {
        o.temperature = t.as_f64().unwrap();
    }
    if let Some(n) = raw.get("max_tokens") {
        o.max_tokens = n.as_i64().unwrap();
    }
    if let Some(p) = raw.get("system_prompt") {
        o.system_prompt = p.as_str().map(str::to_string);
    }
    if let Some(s) = raw.get("stop_sequences") {
        o.stop_sequences = s.as_array().unwrap().iter().map(|x| x.as_str().unwrap().to_string()).collect();
    }
    if let Some(j) = raw.get("json_mode") {
        o.json_mode = j.as_bool().unwrap();
    }
    if let Some(t) = raw.get("think") {
        o.think = t.as_bool();
    }
    o
}

/// An outcome as the fixture writes it.
fn outcome<T>(result: &Outcome<T>, url: &str, ok: impl Fn(&T) -> J) -> J {
    match result {
        Ok(v) => json!({"ok": ok(v)}),
        Err(Failure::Llm(e)) => json!({"llm_error": e.replace(url, "{stub}")}),
        Err(Failure::Crash(name)) => json!({"crash": name}),
    }
}

fn reply(r: &Reply) -> J {
    json!({"text": to_json(&r.text), "model": to_json(&r.model), "provider": r.provider,
           "usage": J::Object(r.usage.iter().map(|(k, v)| (k.clone(), to_json(v))).collect())})
}

#[tokio::test]
async fn the_ollama_client_sends_and_reads_as_python_does() {
    let doc = fixture("llm_wire");
    let mut checked = 0;
    for case in doc["ollama"]["generate"].as_array().unwrap() {
        let name = case["name"].as_str().unwrap();
        let down = case["down"].as_bool().unwrap();
        let base_path = case["base_url"].as_str().unwrap().strip_prefix("{stub}").unwrap_or("");
        let route = format!("POST {}/api/chat", base_path.trim_end_matches('/'));
        let stub = if down { None } else { Some(Stub::start(&json!({route: case["replies"]})).await) };
        let url = stub.as_ref().map_or_else(closed_port_url, |s| s.url.clone());
        let client = Ollama::new(from_json(&case["model"]), &format!("{url}{base_path}")).unwrap();
        let got = client.generate(case["prompt"].as_str().unwrap(), &options(&case["options"])).await;
        assert_eq!(outcome(&got, &url, reply), case["result"], "ollama generate {name}");
        assert_eq!(J::Array(stub.as_ref().map_or_else(Vec::new, Stub::sent)), case["sent"], "ollama generate {name}: sent");
        checked += 1;
    }
    for kind in ["list_models", "is_available"] {
        for case in doc["ollama"][kind].as_array().unwrap() {
            let name = case["name"].as_str().unwrap();
            let stub = if case["down"].as_bool().unwrap() { None } else { Some(Stub::start(&json!({"GET /api/tags": case["replies"]})).await) };
            let url = stub.as_ref().map_or_else(closed_port_url, |s| s.url.clone());
            let client = Ollama::new(json!("qwen3:4b").as_str().map(|m| noesis_brain::json::Value::Str(m.into())).unwrap(), &url).unwrap();
            let got = if kind == "list_models" {
                outcome(&client.list_models().await, &url, |models| J::Array(models.iter().map(to_json).collect()))
            } else {
                json!({"ok": client.is_available().await})
            };
            assert_eq!(got, case["result"], "ollama {kind} {name}");
            assert_eq!(J::Array(stub.as_ref().map_or_else(Vec::new, Stub::sent)), case["sent"], "ollama {kind} {name}: sent");
            checked += 1;
        }
    }
    assert!(checked >= 45, "only {checked} cases");
}

#[tokio::test]
async fn the_claude_client_sends_and_reads_as_the_sdk_does() {
    let doc = fixture("llm_wire");
    let key = doc["claude_key"].as_str().unwrap();
    let mut checked = 0;
    for case in doc["claude"]["generate"].as_array().unwrap() {
        let name = case["name"].as_str().unwrap();
        let stub = if case["down"].as_bool().unwrap() { None } else { Some(Stub::start(&json!({"POST /v1/messages": case["replies"]})).await) };
        let url = stub.as_ref().map_or_else(closed_port_url, |s| s.url.clone());
        let client = Claude::new(from_json(&case["model"]), key, Some(&url)).unwrap();
        let mut results = Vec::new();
        for _ in 0..case["results"].as_array().unwrap().len() {
            let got = client.generate(case["prompt"].as_str().unwrap(), &options(&case["options"])).await;
            results.push(outcome(&got, &url, reply));
        }
        assert_eq!(J::Array(results), case["results"], "claude generate {name}");
        assert_eq!(J::Array(stub.as_ref().map_or_else(Vec::new, Stub::sent)), case["sent"], "claude generate {name}: sent");
        checked += 1;
    }
    for case in doc["claude"]["is_available"].as_array().unwrap() {
        let name = case["name"].as_str().unwrap();
        let stub = Stub::start(&json!({"POST /v1/messages": case["replies"]})).await;
        let client = Claude::new(from_json(&case["model"]), key, Some(&stub.url)).unwrap();
        assert_eq!(json!({"ok": client.is_available().await}), case["result"], "claude is_available {name}");
        assert_eq!(J::Array(stub.sent()), case["sent"], "claude is_available {name}: sent");
        checked += 1;
    }
    assert!(checked >= 60, "only {checked} cases");
}

#[tokio::test]
async fn the_router_tries_the_models_in_pythons_order() {
    let doc = fixture("llm_wire");
    let chat_options = Options {
        system_prompt: Some("You are Kai.".into()),
        temperature: 0.7,
        max_tokens: 1024,
        think: Some(true),
        ..Options::default()
    };
    for case in doc["router"].as_array().unwrap() {
        let name = case["name"].as_str().unwrap();
        let stub = Stub::start(&case["script"]).await;
        let tier = || Adapter::Ollama(Ollama::new(noesis_brain::json::Value::Str("qwen3:4b".into()), &stub.url).unwrap());
        let router = Router { small: tier(), primary: tier(), large: tier() };
        let got = router.generate("Say hello.", &chat_options).await;
        let mut expected = case["result"].clone();
        if let Some(ok) = expected.get_mut("ok") {
            assert_eq!(ok["tier"], "primary", "{name}");
            ok.as_object_mut().unwrap().remove("tier"); // the chat always asks on the primary tier
        }
        assert_eq!(outcome(&got, &stub.url, reply), expected, "router {name}");
        assert_eq!(J::Array(stub.sent()), case["sent"], "router {name}: sent");
    }
}

/// What a fixture request sends.
fn request(req: &J) -> Request<Body> {
    let query = req["query"].as_str().filter(|q| !q.is_empty()).map(|q| format!("?{q}")).unwrap_or_default();
    let mut builder = Request::builder().method(req["method"].as_str().unwrap()).uri(format!("{}{query}", req["path"].as_str().unwrap()));
    if let Some(secret) = req["secret"].as_str() {
        builder = builder.header("X-Brain-Secret", secret);
    }
    if let Some(ct) = req["content_type"].as_str() {
        builder = builder.header("Content-Type", ct);
    }
    let body: Vec<u8> = if let Some(hex) = req["body_hex"].as_str() {
        (0..hex.len()).step_by(2).map(|i| u8::from_str_radix(&hex[i..i + 2], 16).unwrap()).collect()
    } else if let Some(rep) = req["body_repeat"].as_array() {
        rep[0].as_str().unwrap().repeat(rep[1].as_u64().unwrap() as usize).into_bytes()
    } else {
        req["body"].as_str().unwrap_or("").as_bytes().to_vec()
    };
    if req.get("body").is_some() || req.get("body_hex").is_some() || req.get("body_repeat").is_some() {
        builder = builder.header("Content-Length", body.len());
    }
    builder.body(Body::from(body)).unwrap()
}

/// The desktop chat guidance is Rust-specific. Compare the rest of the wire exchange to Python.
fn desktop_chat_requests(recorded: &J) -> J {
    let escape = |text: &str| {
        let encoded = serde_json::to_string(text).unwrap();
        encoded[1..encoded.len() - 1].to_string()
    };
    let reply_style = escape(&format!("{REPLY_STYLE}\n\n{VISUAL_REPLY_NOTE}"));
    let recap = escape(RECAP_NOTE);
    let mut expected = recorded.clone();
    for request in expected.as_array_mut().unwrap() {
        if request["method"] != "POST" {
            continue;
        }
        let body = request["body"].as_str().unwrap();
        request["body"] = J::String(body
            .replace("Plain prose, 1-4 sentences. Give only your reply.", &reply_style)
            .replace(" When you finish a job you did with tools, end with a short recap: what is now true and what is not done.", &recap));
    }
    expected
}

#[tokio::test]
async fn every_chat_and_local_ai_request_is_answered_as_python_answered_it() {
    let doc = fixture("local_chat");
    let secret = doc["secret"].as_str().unwrap();
    let mut checked = 0;
    for scenario in doc["scenarios"].as_array().unwrap() {
        let name = scenario["name"].as_str().unwrap();
        let stub = Stub::start(&scenario["script"]).await;
        let env = &scenario["env"];
        let get = |k: &str| env[k].as_str().map(|v| v.replace("{stub}", &stub.url));
        let tmp = tempfile::tempdir().unwrap();
        let nous_name = scenario["nous_name"].as_str().unwrap();
        let settings = Settings {
            yaml: scenario["yaml"].as_str().unwrap().to_string(),
            did: nous_did(nous_name, None).unwrap(),
            grid_name: "genesis".into(),
            location: "Agora Central".into(),
            data_dir: scenario["data_dir"].as_bool().unwrap().then(|| tmp.path().join("brain-data")),
            llm: llm_settings(&get).unwrap(),
        };
        assert_eq!(settings.did, scenario["did"].as_str().unwrap(), "{name}: the Nous ID");
        let brain = Brain::open(&settings).unwrap_or_else(|e| panic!("{name}: {e}"));
        let app = router(Arc::new(App { brain: Arc::new(brain), secret: secret.to_string(), streaming: Default::default(), cohere: Cohere::from_env(&|_| None) }));
        for req in scenario["requests"].as_array().unwrap() {
            let what = format!("{name}: {} {} {}", req["method"], req["path"], req["body"].as_str().map_or("", |b| &b[..b.len().min(60)]));
            let response = app.clone().oneshot(request(req)).await.unwrap();
            assert_eq!(response.status().as_u16(), req["status"].as_u64().unwrap() as u16, "{what}");
            let header = |h: &str| response.headers().get(h).map(|v| v.to_str().unwrap().to_string());
            assert_eq!(header("content-type").unwrap_or_default(), req["response_content_type"].as_str().unwrap(), "{what}");
            assert_eq!(header("allow"), req["allow"].as_str().map(str::to_string), "{what}");
            let body = String::from_utf8(response.into_body().collect().await.unwrap().to_bytes().to_vec()).unwrap();
            assert_eq!(mask_now(&body).replace(&stub.url, "{stub}"), req["response"].as_str().unwrap(), "{what}");
            checked += 1;
        }
        assert_eq!(J::Array(stub.sent()), desktop_chat_requests(&scenario["sent"]), "{name}: what the model server was sent");
        if let Some(dir) = &settings.data_dir {
            let expected = &scenario["data"]["nous.db"]["memories"];
            let conn = Connection::open(dir.join("nous.db")).unwrap();
            let mut stmt = conn.prepare("SELECT * FROM memories ORDER BY rowid").unwrap();
            let columns: Vec<String> = stmt.column_names().into_iter().map(str::to_string).collect();
            assert_eq!(json!(columns), expected["columns"], "{name}");
            let rows: Vec<J> = stmt
                .query_map([], |r| {
                    Ok(J::Array(vec![
                        json!(r.get::<_, i64>(0)?),
                        json!(r.get::<_, String>(1)?),
                        json!(r.get::<_, String>(2)?),
                        json!(r.get::<_, f64>(3)?),
                        json!(r.get::<_, String>(4)?),
                        json!(r.get::<_, String>(5)?),
                        json!(r.get::<_, i64>(6)?),
                        json!(mask_now(&r.get::<_, String>(7)?)),
                    ]))
                })
                .unwrap()
                .map(Result::unwrap)
                .collect();
            assert_eq!(J::Array(rows), expected["rows"], "{name}: the memories kept");
        }
    }
    assert!(checked >= 69, "only {checked} requests replayed");
}
