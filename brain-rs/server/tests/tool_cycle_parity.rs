//! The tool cycle on a Nous's own clock, replayed against the Python Brain's recording
//! (`brain/parity/fixtures/ticks_tools.json`, `brain/scripts/parity_tool_cycle.py`): ticks 1–560, the
//! cycle starting once curiosity reaches 0.6; at the recorded ticks, the requests the model was sent,
//! `/local/state`, the four state hashes and the memory rows; at the end, what the PostToolUse hook
//! wrote.

mod stub;

use std::sync::{Arc, Mutex};

use axum::body::Body;
use axum::extract::{Request, State};
use axum::response::Response;
use http_body_util::BodyExt;
use noesis_brain::json::{dumps_python, Value};
use noesis_brain_server::brain::{Brain, LlmSettings, Provider, Settings};
use noesis_brain_server::llm::ToolSpec;
use noesis_brain_server::tool_loop::{FixedTools, ToolSet};
use rusqlite::types::ValueRef;
use rusqlite::Connection;
use serde_json::{json, Value as J};
use stub::{from_json, mask_now};

fn fixture(name: &str) -> J {
    let path = format!("{}/../../brain/parity/fixtures/{name}.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{path}: {e}"))).unwrap()
}

struct Script {
    provider: String,
    replies: Vec<String>,
    used: usize,
    sent: Vec<J>,
}

/// The recorder's `ToolStub`: tool-loop turns from their list (the last repeats), any other request a
/// plain answer.
async fn serve(State(s): State<Arc<Mutex<Script>>>, request: Request) -> Response {
    let (parts, body) = request.into_parts();
    let body = String::from_utf8(body.collect().await.unwrap().to_bytes().to_vec()).unwrap();
    let mut s = s.lock().unwrap();
    s.sent.push(json!({"method": parts.method.as_str(), "path": parts.uri.path(), "body": body}));
    let text = if parts.uri.path() == "/api/tags" {
        r#"{"models": [{"name": "qwen3:4b"}]}"#.to_string()
    } else if body.contains("\"tools\":") {
        let r = s.replies[s.used.min(s.replies.len() - 1)].clone();
        s.used += 1;
        r
    } else if s.provider == "claude" {
        json!({"id": "m", "type": "message", "role": "assistant", "model": "claude-sonnet-4-6",
               "content": [{"type": "text", "text": "ok"}], "stop_reason": "end_turn", "stop_sequence": null,
               "usage": {"input_tokens": 1, "output_tokens": 1}}).to_string()
    } else {
        json!({"message": {"role": "assistant", "content": "A thought."}, "done": true}).to_string()
    };
    let mut r = Response::new(Body::from(text));
    r.headers_mut().insert("content-type", "application/json".parse().unwrap());
    r
}

fn memories(path: &std::path::Path) -> J {
    let conn = Connection::open(path).unwrap();
    let mut stmt = conn.prepare("SELECT * FROM memories ORDER BY rowid").unwrap();
    let n = stmt.column_count();
    J::Array(
        stmt.query_map([], |r| {
            Ok(J::Array(
                (0..n)
                    .map(|i| match r.get_ref(i).unwrap() {
                        ValueRef::Null => J::Null,
                        ValueRef::Integer(v) => json!(v),
                        ValueRef::Real(v) => json!(v),
                        ValueRef::Text(t) => {
                            let t = String::from_utf8(t.to_vec()).unwrap();
                            J::String(if i == n - 1 && mask_now(&t) == "<now>" { "<now>".into() } else { t })
                        }
                        ValueRef::Blob(_) => panic!("a blob"),
                    })
                    .collect(),
            ))
        })
        .unwrap()
        .map(Result::unwrap)
        .collect(),
    )
}

fn kind(r: &J) -> &'static str {
    let body = r["body"].as_str().unwrap();
    if body.contains("\"tools\":") {
        "tools"
    } else if r["path"] == "/api/tags" || body.contains("\"max_tokens\":1,") {
        "probe"
    } else {
        "other"
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn the_tool_cycle_runs_as_pythons_does() {
    let doc = fixture("ticks_tools");
    let mut checked = 0;
    for scenario in doc["scenarios"].as_array().unwrap() {
        let name = scenario["name"].as_str().unwrap();
        let provider = scenario["provider"].as_str().unwrap().to_string();
        let replies: Vec<String> = scenario["tools_replies"].as_array().unwrap().iter().map(|r| r.as_str().unwrap().to_string()).collect();
        let script = Arc::new(Mutex::new(Script { provider: provider.clone(), replies, used: 0, sent: Vec::new() }));
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let app = axum::Router::new().fallback(serve).with_state(script.clone());
        let server = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        let tmp = tempfile::tempdir().unwrap();
        let (dir, home) = (tmp.path().join("brain-data"), tmp.path().join("home"));
        let llm = if provider == "claude" {
            LlmSettings { provider: Provider::Claude { key: scenario["claude_key"].as_str().unwrap().into(), base_url: Some(url.clone()) },
                          model: "qwen3:4b".into() }
        } else {
            LlmSettings { provider: Provider::Ollama { host: url.clone() }, model: "qwen3:4b".into() }
        };
        let brain = Arc::new(
            Brain::open(&Settings {
                yaml: scenario["yaml"].as_str().unwrap().into(),
                did: scenario["did"].as_str().unwrap().into(),
                grid_name: "genesis".into(),
                location: "Agora Central".into(),
                data_dir: Some(dir.clone()),
                llm,
            })
            .unwrap(),
        );
        let specs: Vec<ToolSpec> = scenario["tools"]
            .as_array()
            .unwrap()
            .iter()
            .map(|t| ToolSpec { name: t["name"].as_str().unwrap().into(), description: t["description"].as_str().unwrap().into(),
                                input_schema: from_json(&t["input_schema"]) })
            .collect();
        let Value::Object(answers) = from_json(&scenario["answers"]) else { panic!("answers") };
        let tools: Arc<dyn ToolSet> = Arc::new(FixedTools { specs, answers });
        assert!(brain.tools.set(tools).is_ok());
        if !scenario["hooks"].is_null() {
            std::fs::create_dir_all(&home).unwrap();
            std::fs::write(home.join("hooks.json"), scenario["hooks"].to_string()).unwrap();
            assert!(brain.start_hooks(&home));
        }
        brain.drain_hooks().await;
        let steps = scenario["steps"].as_array().unwrap();
        let mut seen = 0;
        let mut k = 0;
        let (first, last) = (scenario["run"][0].as_i64().unwrap(), scenario["run"][1].as_i64().unwrap());
        for tick in first..=last {
            assert!(brain.tick(tick).await, "{name} tick {tick}: skipped");
            brain.settle().await;
            brain.drain_hooks().await;
            if k >= steps.len() || steps[k]["tick"].as_i64().unwrap() != tick {
                continue;
            }
            let step = &steps[k];
            k += 1;
            let what = format!("{name} tick {tick}");
            let all = script.lock().unwrap().sent.clone();
            let sent: Vec<J> = all[seen..].iter().map(|r| {
                json!({"method": r["method"], "path": r["path"], "body": r["body"].as_str().unwrap().replace(&url, "{stub}")})
            }).collect();
            seen = all.len();
            let want = step["sent"].as_array().unwrap();
            // a tool cycle and a decision may run side by side: each kind in order, and all of them
            for kd in ["tools", "probe", "other"] {
                let a: Vec<&J> = sent.iter().filter(|r| kind(r) == kd).collect();
                let b: Vec<&J> = want.iter().filter(|r| kind(r) == kd).collect();
                assert_eq!(a, b, "{what}: {kd} requests");
            }
            assert_eq!(sent.len(), want.len(), "{what}: requests");
            let state = mask_now(&dumps_python(&brain.state().unwrap()).replace(&url, "{stub}"));
            assert_eq!(state, step["state"].as_str().unwrap(), "{what}: /local/state");
            let h = brain.state_hashes();
            assert_eq!(J::Array(h.iter().map(|x| J::String(x.clone())).collect()), step["hashes"], "{what}: hashes");
            assert_eq!(memories(&dir.join("nous.db")), step["memories"], "{what}: memories");
            checked += 1;
        }
        brain.close_hooks().await;
        let posted = std::fs::read_to_string(home.join("posted.jsonl")).ok();
        assert_eq!(posted.map(J::String).unwrap_or(J::Null), scenario["posted"], "{name}: PostToolUse");
        server.abort();
    }
    assert_eq!(checked, 55, "steps checked");
}
