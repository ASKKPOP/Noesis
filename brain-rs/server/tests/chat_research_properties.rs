//! P-CHATRESEARCH-01 on the Rust Brain's real `local_tools` and `chat_turn_with` (owner 2026-12-06: the
//! built-in research tools in chat), over generated research sets and Grids: no research tools or a
//! generated set (some sharing a name with an own or a Grid tool), off a Grid or with a generated
//! catalog, and a model that calls one generated name.
//!
//! 01: chat offers the own tools, then each research tool no own tool names, then each Grid tool no own
//! or research tool names, each name once; `/local/tools` is exactly that list with `kind` own, research
//! or the catalog's; a call runs on the set its name belongs to (own before research before Grid) and is
//! labelled with that kind; the system prompt carries `RESEARCH_NOTE` exactly when the Brain has
//! research tools.
//!
//! Same rules as verification/lean/Verification/ChatResearch.lean and
//! brain/test/test_chat_research_properties.py. Seed `PBT_SEED` (printed), cases `PBT_CASES` (1000).

mod stub;

use std::cell::Cell;
use std::sync::Arc;

use noesis_brain::enroll;
use noesis_brain::json::{dumps_python, Object, Value};
use noesis_brain_server::brain::{Brain, LlmSettings, Provider, Settings};
use noesis_brain_server::chat::{ChatRequest, RESEARCH_NOTE};
use noesis_brain_server::grid::{GridLink, TokenManager};
use noesis_brain_server::llm::ToolSpec;
use noesis_brain_server::tool_loop::{FixedTools, ToolSet};
use proptest::prelude::*;
use proptest::test_runner::{Config, RngAlgorithm, TestRng, TestRunner};
use serde_json::{json, Value as J};
use stub::{from_json, Stub};

fn runner(name: &str) -> TestRunner {
    let seed: u64 = std::env::var("PBT_SEED").ok().and_then(|s| s.parse().ok()).unwrap_or(20261206);
    let cases: u32 = std::env::var("PBT_CASES").ok().and_then(|s| s.parse().ok()).unwrap_or(1000);
    eprintln!("[{name}] PBT_SEED={seed} PBT_CASES={cases}");
    let mut bytes = [0u8; 32];
    bytes[..8].copy_from_slice(&seed.to_le_bytes());
    TestRunner::new_with_rng(Config { cases, failure_persistence: None, ..Config::default() }, TestRng::from_seed(RngAlgorithm::ChaCha, &bytes))
}

const OWN: [&str; 16] = ["my_state", "memory_recent", "goals_list", "goal_add", "goal_drop", "reminder_set", "reminders_list",
    "memory_search", "my_skills", "my_skill_learn", "my_connectors", "ask_owner", "plan_set", "my_settings_set", "my_connector_add",
    "my_connector_remove"];
/// Tools that need input or end the turn: not routing cases.
const NOT_PICKED: [&str; 8] =
    ["ask_owner", "plan_set", "my_settings_set", "my_connector_add", "my_connector_remove", "goal_drop", "goal_add", "reminder_set"];
const RESEARCH_NAMES: [&str; 6] = ["web_search", "web_fetch", "run_code", "goals_list", "dues_pay", "cafe_x"];
const GRID_NAMES: [&str; 5] = ["civic_account", "dues_pay", "cafe_x", "web_search", "goals_list"];

fn unique(names: Vec<&'static str>) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for n in names {
        if !out.iter().any(|o| o == n) {
            out.push(n.into());
        }
    }
    out
}

/// The rule, written out: own, research not named by own, Grid not named by either.
fn expected(research: &Option<Vec<String>>, grid: &[String]) -> Vec<String> {
    let r: Vec<String> = research.clone().unwrap_or_default().into_iter().filter(|n| !OWN.contains(&n.as_str())).collect();
    let mut out: Vec<String> = OWN.iter().map(|s| s.to_string()).collect();
    out.extend(r.iter().cloned());
    out.extend(grid.iter().filter(|n| !OWN.contains(&n.as_str()) && !r.contains(n)).cloned());
    out
}

fn say(text: &str) -> J {
    json!({"model": "qwen3:4b", "message": {"role": "assistant", "content": text}, "done": true})
}

fn call(name: &str) -> J {
    json!({"model": "qwen3:4b", "done": true, "message": {"role": "assistant", "content": "", "tool_calls": [{"function": {"name": name, "arguments": {}}}]}})
}

#[test]
fn p_chatresearch_01_offered_routed_labelled() {
    let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
    let seen = [Cell::new(0), Cell::new(0), Cell::new(0)];
    let research = prop::option::of(prop::collection::vec(prop::sample::select(RESEARCH_NAMES.to_vec()), 0..5).prop_map(unique));
    let catalog = prop::collection::vec((prop::sample::select(GRID_NAMES.to_vec()), prop::sample::select(vec!["read", "act"])), 0..5)
        .prop_map(|v| {
            let mut out: Vec<(String, String)> = Vec::new();
            for (n, k) in v {
                if !out.iter().any(|o| o.0 == n) {
                    out.push((n.into(), k.into()));
                }
            }
            out
        });
    runner("P-CHATRESEARCH-01 rust")
        .run(&(any::<bool>(), catalog, research, 0..40usize), |(on_grid, catalog, research, pick_at)| {
            rt.block_on(async {
                let usable = on_grid && !catalog.is_empty();
                let grid_names: Vec<String> = if usable { catalog.iter().map(|c| c.0.clone()).collect() } else { vec![] };
                let want = expected(&research, &grid_names);
                let pick = if pick_at < 30 { Some(want[pick_at % want.len()].clone()).filter(|p| !NOT_PICKED.contains(&p.as_str())) } else { None };
                let body = json!({"version": 1, "refusals": {}, "tools": catalog.iter().map(|(n, k)| json!({"name": n, "kind": k, "description": format!("grid {n}"),
                    "input_schema": {"type": "object", "properties": {}}, "method": "GET", "path": "/api/v1/x"})).collect::<Vec<_>>()});
                let rounds: Vec<J> = match &pick { Some(p) => vec![call(p), say("done")], None => vec![say("done")] };
                let stub = Stub::start(&json!({
                    "GET /api/tags": [{"status": 200, "body": "{\"models\": [{\"name\": \"qwen3:4b\"}]}"}],
                    "GET /api/v1/brain/catalog": [{"status": 200, "body": body.to_string()}],
                    "GET /api/v1/x": [{"status": 200, "body": "{\"grid\": true}"}],
                    "POST /api/chat": rounds.iter().map(|r| json!({"status": 200, "body": r.to_string()})).collect::<Vec<_>>(),
                }))
                .await;
                let brain = Arc::new(
                    Brain::open(&Settings {
                        yaml: "identity: {name: June}\ntelos:\n  short_term: [\"learn\"]\n".into(),
                        did: "did:noesis:nous:june".into(),
                        grid_name: "genesis".into(),
                        location: "Agora Central".into(),
                        data_dir: None,
                        llm: LlmSettings { provider: Provider::Ollama { host: stub.url.clone() }, model: "qwen3:4b".into() },
                    })
                    .unwrap(),
                );
                if on_grid {
                    let tokens = TokenManager::new("did:noesis:nous:june", "did:civic:x", enroll::key_from_seed(&[1; 32]));
                    let _ = brain.grid.set(Arc::new(GridLink::new(&stub.url, Arc::new(tokens))));
                }
                if let Some(names) = &research {
                    let specs: Vec<ToolSpec> = names
                        .iter()
                        .map(|n| ToolSpec { name: n.clone(), description: format!("research {n}"), input_schema: from_json(&json!({"type": "object", "properties": {}})) })
                        .collect();
                    let mut answers = Object::new();
                    for n in names {
                        answers.push((n.clone(), Value::Str(format!("research:{n}"))));
                    }
                    let tools: Arc<dyn ToolSet> = Arc::new(FixedTools { specs, answers });
                    let _ = brain.tools.set(tools);
                }

                let listed: J = serde_json::from_str(&dumps_python(&brain.local_tools().await)).unwrap();
                let sink: Arc<dyn Fn(Value) + Send + Sync> = Arc::new(|_| {});
                let (_, actions) = brain.chat_turn_with(&ChatRequest { text: "hi".into(), history: vec![], images: vec![] }, Some(sink)).await;
                let chats: Vec<J> = stub.sent().into_iter().filter(|r| r["path"] == "/api/chat").map(|r| serde_json::from_str(r["body"].as_str().unwrap()).unwrap()).collect();

                // offered: the rule, each name once, and /local/tools is the same list
                let offered: Vec<String> = chats[0]["tools"].as_array().unwrap().iter().map(|t| t["function"]["name"].as_str().unwrap().to_string()).collect();
                prop_assert_eq!(&offered, &want);
                let mut names = want.clone();
                names.sort();
                names.dedup();
                prop_assert_eq!(names.len(), want.len());
                let list = listed["tools"].as_array().unwrap();
                prop_assert_eq!(list.iter().map(|t| t["name"].as_str().unwrap().to_string()).collect::<Vec<_>>(), want.clone());
                let in_research = |n: &str| research.as_ref().is_some_and(|r| r.iter().any(|x| x == n));
                let grid_kind = |n: &str| catalog.iter().find(|c| c.0 == n).map(|c| c.1.clone()).unwrap_or_default();
                for t in list {
                    let n = t["name"].as_str().unwrap();
                    let k = if OWN.contains(&n) { "own".to_string() } else if in_research(n) { "research".to_string() } else { grid_kind(n) };
                    prop_assert_eq!(t["kind"].as_str().unwrap(), k.as_str());
                }
                // the note, exactly with research tools
                let system = chats[0]["messages"][0]["content"].as_str().unwrap();
                prop_assert_eq!(system.contains(RESEARCH_NOTE), research.is_some());
                let Some(pick) = pick else { return Ok(()) };
                // routed: own before research before Grid, and labelled so
                let grid_calls = stub.sent().iter().filter(|r| r["path"] == "/api/v1/x").count();
                let result = chats[1]["messages"].to_string();
                let ran_research = result.contains(&format!("research:{pick}"));
                let kind = match &actions[0] {
                    Value::Object(o) => match noesis_brain::json::get(o, "kind") { Some(Value::Str(k)) => k.clone(), _ => String::new() },
                    _ => String::new(),
                };
                if OWN.contains(&pick.as_str()) {
                    prop_assert!(!ran_research && grid_calls == 0 && kind == "own");
                    seen[0].set(seen[0].get() + 1);
                } else if in_research(&pick) {
                    prop_assert!(ran_research && grid_calls == 0 && kind == "research");
                    seen[1].set(seen[1].get() + 1);
                } else {
                    prop_assert!(!ran_research && grid_calls == 1 && kind == grid_kind(&pick));
                    seen[2].set(seen[2].get() + 1);
                }
                Ok(())
            })
        })
        .unwrap();
    assert!(seen.iter().all(|c| c.get() > 0), "own, research and Grid calls were all generated");
}
