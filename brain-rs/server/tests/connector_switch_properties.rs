//! P-CONNSET-01 and -02 on the real Rust Brain (`chat_turn_with`, `my_settings_set`, `my_connectors`)
//! and the real `mcp.json` parser, over generated files: connector_on / connector_off asks only for a
//! connector the owner set up that is in the other state; the owner's "Yes, change it" shows that change
//! once; the Brain never writes mcp.json; a switched-off entry never becomes a server.
//!
//! Same rules as verification/tla/ConnectorSwitch.tla, verification/lean/Verification/ConnectorSwitch.lean
//! and brain/test/test_connector_switch_properties.py. Seed `PBT_SEED` (printed), cases `PBT_CASES` (1000).

mod stub;

use std::sync::{Arc, Mutex};

use noesis_brain::json::{dumps_python, Value};
use noesis_brain_server::brain::{Brain, ChatAnswer, LlmSettings, Provider, Settings};
use noesis_brain_server::chat::ChatRequest;
use proptest::prelude::*;
use proptest::test_runner::{Config, RngAlgorithm, TestRng, TestRunner};
use serde_json::{json, Value as J};
use stub::Stub;

const YES: &str = "Yes, change it";
const NAMES: [&str; 3] = ["github", "slack", "g-2"];

fn runner(name: &str) -> TestRunner {
    let seed: u64 = std::env::var("PBT_SEED").ok().and_then(|s| s.parse().ok()).unwrap_or(20261207);
    let cases: u32 = std::env::var("PBT_CASES").ok().and_then(|s| s.parse().ok()).unwrap_or(1000);
    eprintln!("[{name}] PBT_SEED={seed} PBT_CASES={cases}");
    let mut bytes = [0u8; 32];
    bytes[..8].copy_from_slice(&seed.to_le_bytes());
    TestRunner::new_with_rng(Config { cases, failure_persistence: None, ..Config::default() }, TestRng::from_seed(RngAlgorithm::ChaCha, &bytes))
}

/// A connector of the file: its command and its `disabled` key, if any.
type Entry = Option<(&'static str, Option<J>)>;

fn entry() -> impl Strategy<Value = Entry> {
    let disabled = prop::sample::select(vec![None, None, Some(json!(true)), Some(json!(true)), Some(json!(false)), Some(json!("no")), Some(json!(0)), Some(J::Null)]);
    prop_oneof![1 => Just(None), 4 => (prop::sample::select(vec!["uvx", "uvx", " "]), disabled).prop_map(Some)]
}

fn document(entries: &[Entry]) -> String {
    let mut servers = serde_json::Map::new();
    for (name, e) in NAMES.iter().zip(entries) {
        if let Some((command, disabled)) = e {
            let mut s = json!({"command": command});
            if let Some(d) = disabled {
                s["disabled"] = d.clone();
            }
            servers.insert((*name).into(), s);
        }
    }
    json!({"mcpServers": servers}).to_string()
}

/// name -> switched off, for the connectors that count.
fn states(entries: &[Entry]) -> std::collections::BTreeMap<&'static str, bool> {
    NAMES
        .iter()
        .zip(entries)
        .filter_map(|(n, e)| e.as_ref().filter(|(c, _)| !c.trim().is_empty()).map(|(_, d)| (*n, !matches!(d, None | Some(J::Bool(false))))))
        .collect()
}

fn reply(calls: &[(&str, J)]) -> J {
    let calls: Vec<J> = calls.iter().map(|(n, a)| json!({"function": {"name": n, "arguments": a}})).collect();
    let mut message = json!({"role": "assistant", "content": if calls.is_empty() { "ok" } else { "" }});
    if !calls.is_empty() {
        message["tool_calls"] = J::Array(calls);
    }
    json!({"status": 200, "body": json!({"model": "qwen3:4b", "message": message, "done": true}).to_string()})
}

#[test]
fn p_connset_02_a_switched_off_entry_is_never_a_server() {
    runner("P-CONNSET-02 rust")
        .run(&prop::collection::vec(entry(), 3), |entries| {
            let parsed: Vec<String> = noesis_brain::mcp::parse(&document(&entries), &|_| None).into_iter().map(|s| s.name).collect();
            let want: Vec<String> = states(&entries).into_iter().filter(|(_, off)| !off).map(|(n, _)| n.to_string()).collect();
            prop_assert_eq!(parsed, want);
            Ok(())
        })
        .unwrap();
}

#[test]
fn p_connset_01_only_a_set_up_connector_to_its_other_state() {
    let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
    let applied = Mutex::new(0usize);
    let value = prop::sample::select(vec![json!("github"), json!("slack"), json!("g-2"), json!("github"), json!("slack"), json!("other"), json!(""), J::Null, json!(1)]);
    let call = (prop::sample::select(vec!["connector_on", "connector_off"]), value);
    runner("P-CONNSET-01 rust")
        .run(&(prop::collection::vec(entry(), 3), prop::collection::vec(call, 1..4)), |(entries, calls)| {
            rt.block_on(async {
                let states = states(&entries);
                let allowed = |setting: &str, v: &J| v.as_str().and_then(|v| states.get(v)).is_some_and(|off| *off == (setting == "connector_on"));
                let mut script = Vec::new();
                for (setting, v) in &calls {
                    script.push(reply(&[("my_settings_set", json!({"setting": setting, "value": v}))]));
                    // an asking turn stops there; a refused one asks the model again
                    if !allowed(setting, v) {
                        script.push(reply(&[]));
                    }
                }
                script.push(reply(&[("my_connectors", json!({}))]));
                script.push(reply(&[]));
                let stub = Stub::start(&json!({"GET /api/tags": [{"status": 200, "body": "{\"models\": [{\"name\": \"qwen3:4b\"}]}"}], "POST /api/chat": script})).await;
                let brain = Arc::new(
                    Brain::open(&Settings {
                        yaml: "identity: {name: June}\n".into(),
                        did: "did:noesis:nous:june".into(),
                        grid_name: "genesis".into(),
                        location: "Agora Central".into(),
                        data_dir: None,
                        llm: LlmSettings { provider: Provider::Ollama { host: stub.url.clone() }, model: "qwen3:4b".into() },
                    })
                    .unwrap(),
                );
                let home = tempfile::tempdir().unwrap();
                let file = home.path().join("mcp.json");
                std::fs::write(&file, document(&entries)).unwrap();
                brain.nous_home.set(home.path().to_path_buf()).unwrap();
                let turn = |text: String| {
                    let brain = brain.clone();
                    async move {
                        let events: Arc<Mutex<Vec<J>>> = Arc::default();
                        let sink = events.clone();
                        let sink: Arc<dyn Fn(Value) + Send + Sync> = Arc::new(move |e: Value| sink.lock().unwrap().push(serde_json::from_str(&dumps_python(&e)).unwrap()));
                        let (answer, _) = brain.chat_turn_with(&ChatRequest { text, history: vec![], images: vec![] }, Some(sink)).await;
                        let events = events.lock().unwrap().clone();
                        (answer, events)
                    }
                };
                for (setting, v) in &calls {
                    let (answer, events) = turn("change it".into()).await;
                    let ChatAnswer::Reply(text) = answer else { return Err(TestCaseError::fail("no reply")) };
                    let way = if *setting == "connector_on" { "on" } else { "off" };
                    let ok = allowed(setting, v);
                    let want = ok.then(|| (setting.to_string(), v.as_str().unwrap().to_string()));
                    prop_assert_eq!(brain.pending_setting.lock().unwrap().clone(), want);
                    prop_assert_eq!(events.iter().filter(|e| e["type"] == "ask").count(), usize::from(ok));
                    if ok {
                        let name = v.as_str().unwrap();
                        prop_assert_eq!(text, format!("Turn {way} the connector {name}? Your Brain restarts to apply it."));
                        let (answer, events) = turn(YES.into()).await;
                        let ChatAnswer::Reply(text) = answer else { return Err(TestCaseError::fail("no reply")) };
                        prop_assert_eq!(events, vec![json!({"type": "setting", "setting": setting, "value": name})]);
                        prop_assert_eq!(text, format!("I asked the app to turn {way} the connector {name}."));
                        *applied.lock().unwrap() += 1;
                    }
                }
                let (_, events) = turn("which connectors?".into()).await;
                let end = events.iter().find(|e| e["type"] == "tool_end").expect("my_connectors ran");
                let listed: J = serde_json::from_str(end["output"].as_str().unwrap()).unwrap();
                let want: Vec<J> = states.iter().map(|(n, off)| {
                    let mut row = json!({"name": n, "running": false});
                    if *off {
                        row["off"] = json!(true);
                    }
                    row
                }).collect();
                prop_assert_eq!(listed, J::Array(want));
                prop_assert_eq!(std::fs::read_to_string(&file).unwrap(), document(&entries));
                Ok(())
            })
        })
        .unwrap();
    assert!(applied.into_inner().unwrap() > 0);
}
