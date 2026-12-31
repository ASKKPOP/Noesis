//! The Grid's tools inside the mind's cycles of a Brain on a Grid (port piece P4 PR 3b), on the real
//! code (`Brain::decide`, `Brain::tool_cycle`) against a scripted Grid and a scripted model
//! (`verification/PROPERTIES.md`; parity with Python is `grid_tools_parity.rs`). Python twin:
//! brain/test/test_cycle_grid_properties.py. Generated Grids (a catalog of generated tools, a
//! catalog that offers nothing, one that cannot be read or is not JSON), models that choose any
//! action, and any tool-loop script, including a model that fails.
//!
//! - P-CYCLEGRID-03 a cycle is offered the Grid exactly when its tools are usable (a catalog that
//!   offers some); otherwise the decision prompt, and the research prompt and tool list, are what
//!   they were. The research list is the built-in tools in their order, then the Grid's whose name no
//!   built-in has.
//! - P-CYCLEGRID-04 `use_grid` runs a loop only when it was offered: the Grid's tools alone, at most
//!   six model turns; what ran is mirrored to the Grid as digests only, also when the model then
//!   fails; a memory of using the Grid is written only when a call ran.
//!
//! Same rules as verification/tla/CycleGrid.tla and verification/lean/Verification/CycleGrid.lean.
//! Seed `PBT_SEED` (printed). Cases `PBT_CASES` (default 1000).

use std::collections::VecDeque;
use std::path::Path;
use std::sync::{Arc, Mutex};

use axum::extract::{Request, State};
use axum::response::Response;
use http_body_util::BodyExt;
use noesis_brain::enroll;
use noesis_brain::json::{Object, Value};
use noesis_brain::prompts::build_decision_prompt;
use noesis_brain_server::brain::{Brain, LlmSettings, Provider, Settings};
use noesis_brain_server::grid::{GridLink, TokenManager};
use noesis_brain_server::llm::ToolSpec;
use noesis_brain_server::tool_loop::{cycle_grid_note, FixedTools, ToolSet, TOOL_SYSTEM, TOOL_TURNS};
use proptest::prelude::*;
use proptest::test_runner::{Config, RngAlgorithm, TestRng, TestRunner};
use rusqlite::Connection;
use serde_json::{json, Value as J};
use sha2::{Digest, Sha256};

const DID: &str = "did:noesis:nous:kai";
const CIVIC: &str = "did:civic:genesis:0001";
const GOAL: &str = "learn the names of the stars";
const ANSWER: &str = "SECRET-ANSWER-OF-THE-GRID";
const NAMES: [&str; 4] = ["civic_account", "dues_pay", "cafe_x", "calc"];
const ASKS: [&str; 5] = ["civic_account", "dues_pay", "cafe_x", "calc", "goal_add"];

fn runner(name: &str) -> TestRunner {
    let seed: u64 = std::env::var("PBT_SEED").ok().and_then(|s| s.parse().ok()).unwrap_or_else(|| {
        std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(1, |d| d.as_nanos() as u64)
    });
    let cases: u32 = std::env::var("PBT_CASES").ok().and_then(|s| s.parse().ok()).unwrap_or(1000);
    eprintln!("[{name}] PBT_SEED={seed} PBT_CASES={cases}");
    let mut bytes = [0u8; 32];
    bytes[..8].copy_from_slice(&seed.to_le_bytes());
    let config = Config { cases, failure_persistence: None, max_shrink_iters: std::env::var("PBT_SHRINK").ok().and_then(|s| s.parse().ok()).unwrap_or(300), ..Config::default() };
    TestRunner::new_with_rng(config, TestRng::from_seed(RngAlgorithm::ChaCha, &bytes))
}

#[derive(Default)]
struct World {
    /// `catalog`, `empty`, `404` or `garbage`.
    place: &'static str,
    catalog: Vec<&'static str>,
    action: &'static str,
    rounds: VecDeque<Vec<&'static str>>,
    /// The model's last word; `None`: it fails once the rounds are used.
    last: Option<String>,
    /// Failed answers so far (the router asks a second model once: that is the same turn).
    failed: usize,
    /// (system, user, the tools offered) of each tool-loop turn.
    turns: Vec<(String, String, Vec<String>)>,
    /// (system, user) of the decision question.
    decisions: Vec<(String, String)>,
    grid_calls: Vec<String>,
    posts: Vec<J>,
}

async fn serve(State(world): State<Arc<Mutex<World>>>, request: Request) -> Response {
    let (parts, body) = request.into_parts();
    let body = body.collect().await.unwrap().to_bytes();
    let path = parts.uri.path().to_string();
    let mut w = world.lock().unwrap();
    let mut status = 200;
    let text = match (parts.method.as_str(), path.as_str()) {
        ("GET", "/api/tags") => json!({"models": [{"name": "qwen3:4b"}]}).to_string(),
        ("GET", "/api/v1/brain/catalog") => match w.place {
            "catalog" | "empty" => {
                let tools: Vec<J> = w
                    .catalog
                    .iter()
                    .map(|n| {
                        json!({"name": n, "kind": "act", "description": n, "input_schema": {"type": "object", "properties": {}},
                               "method": "GET", "path": format!("/api/v1/x/{n}")})
                    })
                    .collect();
                json!({"version": 1, "refusals": {}, "tools": tools}).to_string()
            }
            "garbage" => "<html>".to_string(),
            _ => {
                status = 404;
                "{}".into()
            }
        },
        ("GET", p) if p.starts_with("/api/v1/x/") => {
            w.grid_calls.push(p.to_string());
            ANSWER.to_string()
        }
        ("POST", "/api/v1/brain/actions") => {
            let sent: J = serde_json::from_slice(&body).unwrap();
            w.posts.extend(sent["actions"].as_array().cloned().unwrap_or_default());
            r#"{"accepted": 1}"#.to_string()
        }
        ("POST", "/api/chat") => {
            let sent: J = serde_json::from_slice(&body).unwrap();
            let messages = sent["messages"].as_array().unwrap();
            let of = |role: &str| messages.iter().find(|m| m["role"] == role).map(|m| m["content"].as_str().unwrap_or("").to_string()).unwrap_or_default();
            let reply = |m: J| json!({"model": "qwen3:4b", "message": m, "done": true}).to_string();
            if let Some(tools) = sent.get("tools") {
                let names: Vec<String> = tools.as_array().unwrap().iter().map(|t| t["function"]["name"].as_str().unwrap().to_string()).collect();
                if let Some(round) = w.rounds.pop_front() {
                    w.turns.push((of("system"), of("user"), names));
                    let calls: Vec<J> = round.iter().map(|n| json!({"function": {"name": n, "arguments": {}}})).collect();
                    reply(json!({"role": "assistant", "content": "", "tool_calls": calls}))
                } else if let Some(last) = w.last.clone() {
                    w.turns.push((of("system"), of("user"), names));
                    reply(json!({"role": "assistant", "content": last}))
                } else {
                    if w.failed == 0 {
                        w.turns.push((of("system"), of("user"), names));
                    }
                    w.failed += 1;
                    status = 500;
                    "{}".into()
                }
            } else if of("user").contains("Decide what to do right now") {
                let (system, user) = (of("system"), of("user"));
                w.decisions.push((system, user));
                reply(json!({"role": "assistant", "content": json!({"action": w.action, "note": "look", "text": "hi"}).to_string()}))
            } else {
                reply(json!({"role": "assistant", "content": "{}"}))
            }
        }
        _ => {
            status = 404;
            "{}".into()
        }
    };
    let mut response = Response::new(axum::body::Body::from(text));
    *response.status_mut() = axum::http::StatusCode::from_u16(status).unwrap();
    response
}

fn builtin() -> Arc<dyn ToolSet> {
    let spec = ToolSpec { name: "calc".into(), description: "calc".into(), input_schema: Value::Object(Object::new()) };
    let answers: Object = vec![("calc".to_string(), Value::Str("4".into()))];
    Arc::new(FixedTools { specs: vec![spec], answers })
}

fn open(dir: &Path, url: &str, on_grid: bool) -> Arc<Brain> {
    let brain = Brain::open(&Settings {
        yaml: format!("identity: {{name: Kai}}\ntelos:\n  short_term: [\"{GOAL}\"]\n  earn_money: false\n"),
        did: DID.into(),
        grid_name: "genesis".into(),
        location: "Agora Central".into(),
        data_dir: Some(dir.to_path_buf()),
        llm: LlmSettings { provider: Provider::Ollama { host: url.into() }, model: "qwen3:4b".into() },
    })
    .unwrap();
    if on_grid {
        let tokens = Arc::new(TokenManager::new(DID, CIVIC, enroll::key_from_seed(&[7; 32])));
        assert!(brain.grid.set(Arc::new(GridLink::new(url, tokens))).is_ok());
    }
    assert!(brain.tools.set(builtin()).is_ok());
    Arc::new(brain)
}

fn memories(dir: &Path, prefix: &str) -> Vec<String> {
    let conn = Connection::open(dir.join("nous.db")).unwrap();
    let mut stmt = conn.prepare("SELECT content FROM memories WHERE content LIKE ?1 ORDER BY rowid").unwrap();
    stmt.query_map([format!("{prefix}%")], |r| r.get::<_, String>(0)).unwrap().map(Result::unwrap).collect()
}

fn digest(text: &str) -> String {
    Sha256::digest(text.as_bytes()).iter().map(|b| format!("{b:02x}")).collect()
}

fn place() -> impl Strategy<Value = &'static str> {
    prop::sample::select(vec!["off", "catalog", "catalog", "catalog", "empty", "404", "garbage"])
}

fn catalog() -> impl Strategy<Value = Vec<&'static str>> {
    prop::sample::subsequence(NAMES.to_vec(), 0..=4)
}

fn rounds() -> impl Strategy<Value = Vec<Vec<&'static str>>> {
    prop::collection::vec(prop::collection::vec(prop::sample::select(ASKS.to_vec()), 1..=2), 0..=8)
}

fn last() -> impl Strategy<Value = Option<String>> {
    prop_oneof![1 => Just(None), 3 => prop::sample::select(vec!["", "I paid.", "Nothing to do."]).prop_map(|s| Some(s.to_string())), 1 => "[a-z ]{1,30}".prop_map(Some)]
}

fn action() -> impl Strategy<Value = &'static str> {
    prop::sample::select(vec!["use_grid", "use_grid", "use_grid", "rest", "work_task", "speak", "move", "fly"])
}

/// A Grid whose catalog the Brain reads and which offers some tool.
fn usable(place: &str, catalog: &[&str]) -> bool {
    place == "catalog" && !catalog.is_empty()
}

#[derive(Default, Debug)]
struct Seen {
    offered_use: u64,
    unoffered_use: u64,
    ran_calls: u64,
    no_calls: u64,
    failed_after_calls: u64,
    six_turns: u64,
    remembered: u64,
    shadowed: u64,
    research_usable: u64,
    research_off: u64,
}

fn start(place: &'static str, catalog: &[&'static str], action: &'static str, rounds: &[Vec<&'static str>], last: &Option<String>, world: &Arc<Mutex<World>>) {
    let mut w = world.lock().unwrap();
    *w = World {
        place,
        catalog: catalog.to_vec(),
        action,
        rounds: rounds.iter().cloned().collect(),
        last: last.clone(),
        ..World::default()
    };
}

#[test]
fn p_cyclegrid_03_04_the_decision_step() {
    noesis_brain_server::stage0_policy::hold_open_for_tests();
    let rt = tokio::runtime::Builder::new_multi_thread().worker_threads(2).enable_all().build().unwrap();
    let world = Arc::new(Mutex::new(World::default()));
    let url = rt.block_on(async {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let app = axum::Router::new().fallback(serve).with_state(world.clone());
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        url
    });
    let seen = Mutex::new(Seen::default());
    runner("P-CYCLEGRID-03/04 decision")
        .run(&(place(), catalog(), action(), rounds(), last()), |(place, catalog, action, rounds, last)| {
            let catalog = if place == "empty" { Vec::new() } else { catalog }; // it offers nothing
            start(place, &catalog, action, &rounds, &last, &world);
            let tmp = tempfile::tempdir().unwrap();
            let dir = tmp.path().join("brain-data");
            let brain = open(&dir, &url, place != "off");
            let is_usable = usable(place, &catalog);
            rt.block_on(brain.decide(100));
            rt.block_on(brain.settle());
            let w = world.lock().unwrap();
            let mut n = seen.lock().unwrap();

            // P-CYCLEGRID-03: the option is there exactly when usable; else the prompt is the old one
            let (system, prompt) = w.decisions.first().cloned().ok_or_else(|| TestCaseError::fail("the model was not asked"))?;
            prop_assert_eq!(prompt.contains("\"action\": \"use_grid\""), is_usable);
            if !is_usable {
                prop_assert_eq!(&prompt, &build_decision_prompt(GOAL, None, &[], None, false, true));
            }
            // P-CYCLEGRID-04
            let used = memories(&dir, "Used my Grid");
            let mirrored: Vec<&J> = w.posts.iter().filter(|a| a["action_type"] == "tool_used").collect();
            if !(is_usable && action == "use_grid") {
                n.unoffered_use += u64::from(action == "use_grid");
                prop_assert!(w.turns.is_empty() && used.is_empty() && w.grid_calls.is_empty() && mirrored.is_empty());
                return Ok(());
            }
            n.offered_use += 1;
            prop_assert!((1..=TOOL_TURNS).contains(&w.turns.len()), "{} turns", w.turns.len());
            for (sys, user, names) in &w.turns {
                prop_assert_eq!(sys, &format!("{system}{}", cycle_grid_note("genesis")));
                prop_assert_eq!(names, &catalog.iter().map(|s| s.to_string()).collect::<Vec<_>>()); // the Grid's tools alone
                prop_assert!(user.contains(GOAL));
            }
            let asked: Vec<&str> = rounds.iter().take(TOOL_TURNS).flatten().copied().collect();
            let want: Vec<String> = asked.iter().filter(|n| catalog.contains(n)).map(|n| format!("/api/v1/x/{n}")).collect();
            prop_assert_eq!(&w.grid_calls, &want);
            let names: Vec<&str> = mirrored.iter().map(|a| a["metadata"]["tool_name"].as_str().unwrap()).collect();
            prop_assert_eq!(names, asked.clone());
            for (a, name) in mirrored.iter().zip(&asked) {
                let keys: std::collections::BTreeSet<&str> = a["metadata"].as_object().unwrap().keys().map(String::as_str).collect();
                prop_assert_eq!(keys, ["is_error", "output_sha256", "tool_name"].into_iter().collect());
                prop_assert_eq!(a["metadata"]["is_error"].as_bool().unwrap(), !catalog.contains(name));
                if catalog.contains(name) {
                    prop_assert_eq!(a["metadata"]["output_sha256"].as_str().unwrap(), digest(ANSWER));
                }
            }
            prop_assert!(!serde_json::to_string(&w.posts).unwrap().contains(ANSWER));
            let finished = rounds.len() < TOOL_TURNS;
            n.ran_calls += u64::from(!asked.is_empty());
            n.no_calls += u64::from(asked.is_empty());
            n.six_turns += u64::from(!finished);
            n.failed_after_calls += u64::from(!asked.is_empty() && finished && last.is_none());
            let kept = !asked.is_empty() && finished && last.as_deref().is_some_and(|t| !t.is_empty());
            n.remembered += u64::from(kept);
            prop_assert_eq!(used.len(), usize::from(kept));
            Ok(())
        })
        .unwrap();
    let n = seen.lock().unwrap();
    eprintln!("{n:?}");
    assert!(n.offered_use > 0 && n.unoffered_use > 0 && n.ran_calls > 0 && n.no_calls > 0 && n.failed_after_calls > 0 && n.six_turns > 0 && n.remembered > 0, "{n:?}");
}

#[test]
fn p_cyclegrid_03_the_research_cycle() {
    noesis_brain_server::stage0_policy::hold_open_for_tests();
    let rt = tokio::runtime::Builder::new_multi_thread().worker_threads(2).enable_all().build().unwrap();
    let world = Arc::new(Mutex::new(World::default()));
    let url = rt.block_on(async {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let app = axum::Router::new().fallback(serve).with_state(world.clone());
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        url
    });
    let seen = Mutex::new(Seen::default());
    runner("P-CYCLEGRID-03 research")
        .run(&(place(), catalog(), rounds(), last()), |(place, catalog, rounds, last)| {
            let catalog = if place == "empty" { Vec::new() } else { catalog }; // it offers nothing
            start(place, &catalog, "rest", &rounds, &last, &world);
            let tmp = tempfile::tempdir().unwrap();
            let dir = tmp.path().join("brain-data");
            let brain = open(&dir, &url, place != "off");
            let is_usable = usable(place, &catalog);
            rt.block_on(Brain::tool_cycle(&brain, 100, GOAL.to_string()));
            let w = world.lock().unwrap();
            let mut n = seen.lock().unwrap();

            // the built-in tools first, then the Grid's whose name no built-in has
            let names: Vec<String> = if is_usable {
                std::iter::once("calc".to_string()).chain(catalog.iter().filter(|c| **c != "calc").map(|c| c.to_string())).collect()
            } else {
                vec!["calc".to_string()]
            };
            n.research_usable += u64::from(is_usable);
            n.research_off += u64::from(place == "off");
            n.shadowed += u64::from(is_usable && catalog.contains(&"calc"));
            prop_assert!((1..=TOOL_TURNS).contains(&w.turns.len()), "{} turns", w.turns.len());
            for (system, user, offered) in &w.turns {
                prop_assert_eq!(offered, &names);
                prop_assert_eq!(system, &format!("{TOOL_SYSTEM}{}", if is_usable { cycle_grid_note("genesis") } else { String::new() }));
                prop_assert!(user.contains(GOAL));
            }
            // every call that ran is mirrored (a Grid only has them), digests only
            let asked: Vec<&str> = rounds.iter().take(TOOL_TURNS).flatten().copied().collect();
            let mirrored: Vec<&str> =
                w.posts.iter().filter(|a| a["action_type"] == "tool_used").map(|a| a["metadata"]["tool_name"].as_str().unwrap()).collect();
            prop_assert_eq!(mirrored, if place == "off" { Vec::new() } else { asked.clone() });
            // a built-in tool of the same name is the one that runs
            let want: Vec<String> = asked.iter().filter(|n| is_usable && **n != "calc" && catalog.contains(n)).map(|n| format!("/api/v1/x/{n}")).collect();
            prop_assert_eq!(&w.grid_calls, &want);
            prop_assert!(!serde_json::to_string(&w.posts).unwrap().contains(ANSWER));
            Ok(())
        })
        .unwrap();
    let n = seen.lock().unwrap();
    eprintln!("{n:?}");
    assert!(n.research_usable > 0 && n.research_off > 0 && n.shadowed > 0, "{n:?}");
}
