//! Tool use on the wire (port piece P4L step 5a), replayed against the Python Brain's recording
//! (`brain/parity/fixtures/llm_tools.json`, `brain/scripts/parity_tools.py`): what
//! `generate_with_tools` of the Ollama and Claude clients and of the router sends, byte for byte, and
//! how each reply or failure reads.

mod stub;

use noesis_brain_server::llm::{Adapter, Claude, Failure, Ollama, Options, Outcome, Router, ToolReply, ToolSpec};
use serde_json::{json, Value as J};
use stub::{closed_port_url, from_json, to_json, Stub};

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
    o
}

fn tools(raw: &J) -> Vec<ToolSpec> {
    raw.as_array()
        .unwrap()
        .iter()
        .map(|t| ToolSpec {
            name: t["name"].as_str().unwrap().into(),
            description: t["description"].as_str().unwrap().into(),
            input_schema: from_json(&t["input_schema"]),
        })
        .collect()
}

fn outcome(result: &Outcome<ToolReply>, url: &str) -> J {
    match result {
        Ok(r) => json!({"ok": {
            "text": to_json(&r.text), "model": to_json(&r.model), "provider": r.provider,
            "usage": J::Object(r.usage.iter().map(|(k, v)| (k.clone(), to_json(v))).collect()),
            "tool_calls": r.tool_calls.iter().map(|c| json!({"id": to_json(&c.id), "name": to_json(&c.name), "input": to_json(&c.input)})).collect::<Vec<_>>(),
            "stop_reason": to_json(&r.stop_reason),
        }}),
        Err(Failure::Llm(e)) => json!({"llm_error": e.replace(url, "{stub}")}),
        Err(Failure::Crash(name)) => json!({"crash": name}),
    }
}

#[tokio::test]
async fn tool_use_is_sent_and_read_as_python_does() {
    let doc = fixture("llm_tools");
    let key = doc["claude_key"].as_str().unwrap();
    let mut checked = 0;
    for case in doc["ollama"].as_array().unwrap() {
        let name = case["name"].as_str().unwrap();
        let stub = if case["down"].as_bool().unwrap() { None } else { Some(Stub::start(&json!({"POST /api/chat": case["replies"]})).await) };
        let url = stub.as_ref().map_or_else(closed_port_url, |s| s.url.clone());
        let client = Ollama::new(noesis_brain::json::Value::Str("qwen3:4b".into()), &url).unwrap();
        let got = client.generate_with_tools(&from_json(&case["messages"]), &tools(&case["tools"]), &options(&case["options"])).await;
        assert_eq!(outcome(&got, &url), case["result"], "ollama {name}");
        assert_eq!(J::Array(stub.as_ref().map_or_else(Vec::new, Stub::sent)), case["sent"], "ollama {name}: sent");
        checked += 1;
    }
    for case in doc["claude"].as_array().unwrap() {
        let name = case["name"].as_str().unwrap();
        let stub = Stub::start(&json!({"POST /v1/messages": case["replies"]})).await;
        let client = Claude::new(noesis_brain::json::Value::Str("claude-sonnet-4-6".into()), key, Some(&stub.url)).unwrap();
        let got = client.generate_with_tools(&from_json(&case["messages"]), &tools(&case["tools"]), &options(&case["options"])).await;
        assert_eq!(outcome(&got, &stub.url), case["result"], "claude {name}");
        assert_eq!(J::Array(stub.sent()), case["sent"], "claude {name}: sent");
        checked += 1;
    }
    let first = from_json(&doc["ollama"][0]["messages"]);
    let search = tools(&json!([doc["ollama"][1]["tools"][0]]));
    let opts = options(&doc["ollama"][0]["options"]);
    for case in doc["router"].as_array().unwrap() {
        let name = case["name"].as_str().unwrap();
        let stub = Stub::start(&case["script"]).await;
        let tier = || Adapter::Ollama(Ollama::new(noesis_brain::json::Value::Str("qwen3:4b".into()), &stub.url).unwrap());
        let router = Router { usage: Default::default(), small: tier(), primary: tier(), large: tier() };
        let got = router.generate_with_tools(&first, &search, &opts).await;
        assert_eq!(outcome(&got, &stub.url), case["result"], "router {name}");
        assert_eq!(J::Array(stub.sent()), case["sent"], "router {name}: sent");
        checked += 1;
    }
    assert_eq!(checked, 25, "cases checked");
}
