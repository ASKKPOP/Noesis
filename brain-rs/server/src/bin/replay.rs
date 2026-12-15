//! `noesis-brain-replay`: a development tool for the live Python-vs-Rust tick test
//! (`brain/test/test_quiet_tick_properties.py`). Not part of Nous.app.
//!
//! Reads one JSON request from the file named on the command line:
//! `{"yaml": …, "did": …, "data_dir": "…" or null, "ticks": [1, 2, …]}`, with optionally
//! `"nous_home": "…"` (its hooks.json starts the Nous's hooks; each tick waits for them),
//! `"tool_specs"` and `"tool_answers"` (stand-in tools for the tool cycle), `"tools_command"` (the
//! built-in tools' connector, `[program, args…]`),
//! `"env": {"LLM_PROVIDER": …, "OLLAMA_HOST": …, …}` (the model to ask; without it the model is
//! unreachable) and `"memories": [[type, content, importance, source_did, location, tick,
//! created_at], …]` (written into the data folder before the first tick). Opens a Brain, runs the
//! ticks (each one's background steps finished before the next), and prints one JSON array: for
//! each tick, `{"tick", "state" (the /local/state body), "hashes" [4]}`. Used by
//! `brain/test/test_quiet_tick_properties.py` and `test_local_mind_properties.py`.
//!
//! With `"mode": "tools"` it makes one `generate_with_tools` call instead (`"provider"`: `ollama`,
//! `claude` or `router`; `"url"`, `"key"`, `"messages"`, `"tools"`, `"options"`) and prints its
//! outcome as `brain/parity/fixtures/llm_tools.json` writes it (`test_llm_tools_properties.py`).

use noesis_brain::json::{dumps_python, Value};
use noesis_brain_server::brain::{Brain, LlmSettings, Provider, Settings};
use noesis_brain_server::env::llm_settings;

#[tokio::main(flavor = "current_thread")]
async fn main() {
    let path = std::env::args().nth(1).expect("usage: noesis-brain-replay <request.json>");
    let text = std::fs::read_to_string(&path).expect("read the request");
    let Some(Value::Object(req)) = noesis_brain::json::parse(&text) else { panic!("the request is not a JSON object") };
    let get = |k: &str| noesis_brain::json::get(&req, k).cloned().unwrap_or(Value::Null);
    if get("mode") == Value::Str("tools".into()) {
        println!("{}", dumps_python(&tools_call(&req).await));
        return;
    }
    let Value::Str(yaml) = get("yaml") else { panic!("yaml") };
    let Value::Str(did) = get("did") else { panic!("did") };
    let data_dir = match get("data_dir") {
        Value::Str(d) => Some(std::path::PathBuf::from(d)),
        _ => None,
    };
    let Value::List(ticks) = get("ticks") else { panic!("ticks") };
    let llm = match get("env") {
        Value::Object(env) => {
            let read = |k: &str| match noesis_brain::json::get(&env, k) {
                Some(Value::Str(v)) => Some(v.clone()),
                _ => None,
            };
            llm_settings(&read).expect("the model settings")
        }
        // the model is unreachable (nothing listens here): the mind rests, the body goes on
        _ => LlmSettings { provider: Provider::Ollama { host: "http://127.0.0.1:9".into() }, model: "qwen3:4b".into() },
    };
    let brain = Brain::open(&Settings {
        yaml,
        did,
        grid_name: "genesis".into(),
        location: "Agora Central".into(),
        data_dir: data_dir.clone(),
        llm,
    })
    .expect("open the Brain");
    if let (Value::List(memories), Some(dir)) = (get("memories"), &data_dir) {
        let nous = rusqlite::Connection::open(dir.join("nous.db")).expect("nous.db");
        for m in memories {
            let Value::List(m) = m else { panic!("a memory is not a list") };
            let cell = |v: &Value| -> rusqlite::types::Value {
                match v {
                    Value::Null => rusqlite::types::Value::Null,
                    Value::Int(n) => rusqlite::types::Value::Integer(*n),
                    Value::Float(x) => rusqlite::types::Value::Real(*x),
                    Value::Str(s) => rusqlite::types::Value::Text(s.clone()),
                    other => panic!("not a cell: {other:?}"),
                }
            };
            nous.execute(
                "INSERT INTO memories (memory_type, content, importance, source_did, location, tick, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
                rusqlite::params_from_iter(m.iter().map(cell)),
            )
            .expect("write a memory");
        }
    }
    let brain = std::sync::Arc::new(brain);
    // `"tool_specs"` + `"tool_answers"`: stand-in tools with fixed answers (`FixedTools`; a `!` answer fails).
    if let (Value::List(specs), Value::Object(answers)) = (get("tool_specs"), get("tool_answers")) {
        use noesis_brain_server::llm::ToolSpec;
        let specs = specs
            .iter()
            .map(|t| {
                let Value::Object(t) = t else { panic!("a tool spec is not an object") };
                let text = |k: &str| match noesis_brain::json::get(t, k) {
                    Some(Value::Str(v)) => v.clone(),
                    _ => panic!("tool {k}"),
                };
                ToolSpec { name: text("name"), description: text("description"), input_schema: noesis_brain::json::get(t, "input_schema").cloned().unwrap_or(Value::Null) }
            })
            .collect();
        let tools: std::sync::Arc<dyn noesis_brain_server::tool_loop::ToolSet> =
            std::sync::Arc::new(noesis_brain_server::tool_loop::FixedTools { specs, answers });
        let _ = brain.tools.set(tools);
    }
    // `"tools_command"`: [program, args…] of the built-in tools' connector (`builtin_tools.rs`).
    let mut builtin = None;
    if let Value::List(argv) = get("tools_command") {
        let argv: Vec<String> = argv.iter().map(|v| if let Value::Str(s) = v { s.clone() } else { panic!("tools_command") }).collect();
        let server = noesis_brain::mcp::Server {
            name: noesis_brain_server::builtin_tools::SERVER.into(),
            command: argv[0].clone(),
            args: argv[1..].to_vec(),
            env: Vec::new(),
            allow: Vec::new(),
            instructions: false,
        };
        let home = data_dir.clone().unwrap_or_else(std::env::temp_dir);
        let tools = std::sync::Arc::new(
            noesis_brain_server::builtin_tools::BuiltinTools::start(server, &home, data_dir.as_deref(), None).await.expect("the tools connector"),
        );
        let set: std::sync::Arc<dyn noesis_brain_server::tool_loop::ToolSet> = tools.clone();
        let _ = brain.tools.set(set);
        builtin = Some(tools);
    }
    // `"nous_home"`: the Nous's home folder, whose hooks.json starts the hooks (D-MIND-11).
    if let Value::Str(home) = get("nous_home") {
        brain.start_hooks(std::path::Path::new(&home));
        brain.drain_hooks().await;
    }
    let mut out = Vec::new();
    for t in ticks {
        let Value::Int(tick) = t else { panic!("a tick is not an integer") };
        brain.tick(tick).await;
        brain.settle().await;
        brain.drain_hooks().await;
        let state = brain.state().map_or_else(|_| "500".to_string(), |v| dumps_python(&v));
        let hashes = brain.state_hashes().into_iter().map(Value::Str).collect();
        out.push(Value::Object(vec![
            ("tick".into(), Value::Int(tick)),
            ("state".into(), Value::Str(state)),
            ("hashes".into(), Value::List(hashes)),
        ]));
    }
    if let Some(tools) = builtin {
        tools.close().await;
    }
    println!("{}", dumps_python(&Value::List(out)));
}


async fn tools_call(req: &noesis_brain::json::Object) -> Value {
    use noesis_brain::json::get as field;
    use noesis_brain_server::llm::{Adapter, Claude, Failure, Ollama, Options, Router, ToolSpec};
    let text = |k: &str| match field(req, k) {
        Some(Value::Str(v)) => v.clone(),
        _ => String::new(),
    };
    let url = text("url");
    let mut options = Options::default();
    if let Some(Value::Object(o)) = field(req, "options") {
        if let Some(Value::Float(t)) = field(o, "temperature") {
            options.temperature = *t;
        }
        if let Some(Value::Int(t)) = field(o, "temperature") {
            options.temperature = *t as f64;
        }
        if let Some(Value::Int(n)) = field(o, "max_tokens") {
            options.max_tokens = *n;
        }
        if let Some(Value::Str(p)) = field(o, "system_prompt") {
            options.system_prompt = Some(p.clone());
        }
    }
    let tools: Vec<ToolSpec> = match field(req, "tools") {
        Some(Value::List(ts)) => ts
            .iter()
            .map(|t| {
                let Value::Object(t) = t else { panic!("a tool is not an object") };
                let s = |k: &str| match field(t, k) {
                    Some(Value::Str(v)) => v.clone(),
                    _ => panic!("tool {k}"),
                };
                ToolSpec { name: s("name"), description: s("description"), input_schema: field(t, "input_schema").cloned().unwrap_or(Value::Null) }
            })
            .collect(),
        _ => Vec::new(),
    };
    let messages = field(req, "messages").cloned().unwrap_or(Value::List(vec![]));
    let model = |m: &str| Value::Str(m.into());
    let got = match text("provider").as_str() {
        "ollama" => Ollama::new(model("qwen3:4b"), &url).unwrap().generate_with_tools(&messages, &tools, &options).await,
        "claude" => Claude::new(model("claude-sonnet-4-6"), &text("key"), Some(&url)).unwrap().generate_with_tools(&messages, &tools, &options).await,
        _ => {
            let tier = || Adapter::Ollama(Ollama::new(model("qwen3:4b"), &url).unwrap());
            Router { usage: Default::default(), small: tier(), primary: tier(), large: tier() }.generate_with_tools(&messages, &tools, &options).await
        }
    };
    let o = |entries: Vec<(&str, Value)>| Value::Object(entries.into_iter().map(|(k, v)| (k.to_string(), v)).collect());
    match got {
        Ok(r) => o(vec![("ok", o(vec![
            ("text", r.text), ("model", r.model), ("provider", Value::Str(r.provider.into())), ("usage", Value::Object(r.usage)),
            ("tool_calls", Value::List(r.tool_calls.into_iter().map(|c| o(vec![("id", c.id), ("name", c.name), ("input", c.input)])).collect())),
            ("stop_reason", r.stop_reason),
        ]))]),
        Err(Failure::Llm(e)) => o(vec![("llm_error", Value::Str(e.replace(&url, "{stub}")))]),
        Err(Failure::Crash(name)) => o(vec![("crash", Value::Str(name.into()))]),
    }
}
