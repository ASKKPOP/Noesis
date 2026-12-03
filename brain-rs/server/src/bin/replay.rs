//! `noesis-brain-replay`: a development tool for the live Python-vs-Rust tick test
//! (`brain/test/test_quiet_tick_properties.py`). Not part of Nous.app.
//!
//! Reads one JSON request from the file named on the command line:
//! `{"yaml": …, "did": …, "data_dir": "…" or null, "ticks": [1, 2, …]}`, opens a Brain on that
//! data folder with the model unreachable, runs the ticks, and prints one JSON array: for each
//! tick, `{"tick", "state" (the /local/state body), "hashes" [4]}`.

use noesis_brain::json::{dumps_python, Value};
use noesis_brain_server::brain::{Brain, LlmSettings, Provider, Settings};

fn main() {
    let path = std::env::args().nth(1).expect("usage: noesis-brain-replay <request.json>");
    let text = std::fs::read_to_string(&path).expect("read the request");
    let Some(Value::Object(req)) = noesis_brain::json::parse(&text) else { panic!("the request is not a JSON object") };
    let get = |k: &str| noesis_brain::json::get(&req, k).cloned().unwrap_or(Value::Null);
    let Value::Str(yaml) = get("yaml") else { panic!("yaml") };
    let Value::Str(did) = get("did") else { panic!("did") };
    let data_dir = match get("data_dir") {
        Value::Str(d) => Some(std::path::PathBuf::from(d)),
        _ => None,
    };
    let Value::List(ticks) = get("ticks") else { panic!("ticks") };
    let brain = Brain::open(&Settings {
        yaml,
        did,
        grid_name: "genesis".into(),
        location: "Agora Central".into(),
        data_dir,
        // nothing a quiet tick does asks the model; an address nothing listens on proves it
        llm: LlmSettings { provider: Provider::Ollama { host: "http://127.0.0.1:9".into() }, model: "qwen3:4b".into() },
    })
    .expect("open the Brain");
    let mut out = Vec::new();
    for t in ticks {
        let Value::Int(tick) = t else { panic!("a tick is not an integer") };
        brain.tick(tick);
        let state = brain.state().map_or_else(|_| "500".to_string(), |v| dumps_python(&v));
        let hashes = brain.state_hashes().into_iter().map(Value::Str).collect();
        out.push(Value::Object(vec![
            ("tick".into(), Value::Int(tick)),
            ("state".into(), Value::Str(state)),
            ("hashes".into(), Value::List(hashes)),
        ]));
    }
    println!("{}", dumps_python(&Value::List(out)));
}
