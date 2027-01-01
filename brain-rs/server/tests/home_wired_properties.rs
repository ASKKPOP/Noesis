//! NOUS.md and skill files in the running Rust Brain (D-MIND-12, 2026-12-07), on the real code against a
//! scripted model and Grid: every request the Brain sends is recorded, once from a Brain that started with a
//! generated home (read from real folders by `load_home`) and once from the same Brain with none, on the same
//! script.
//!
//! - P-NOUSMD-03 every private system prompt that leaves for the model is the no-home prompt followed by the home layer
//!   (`skills::compose`), so the layer is there once and last; a request with no system prompt stays without
//!   one; an empty home changes no byte.
//! - P-NOUSMD-04 conversation-cycle and configured public Work requests use the no-home prompt. Public Work
//!   is exercised separately on the real model and Grid requests in `grid_work_parity.rs`.
//! - P-SKILLFILE-04 every private loop eligible for home skills offers `Skill` first, once, in place of a Grid
//!   tool of that name, when the home has a skill, and the loop's tools as they were otherwise; a Grid tool named `Skill` is then never
//!   called; `GET /local/tools` lists what the stream turn offered, `Skill` as kind `own`.
//! - P-SKILLFILE-05 `use_grid` remembers "Used my Grid" only when a call that was not a skill read ran.
//! - P-SKILLFILE-02 (stateful, on the real loop): a request holds a skill's body exactly when an earlier turn of
//!   the same loop called `Skill` with that name; no system prompt ever holds a body.
//!
//! Same rules as verification/tla/HomeWired.tla and verification/lean/Verification/NousHomeWired.lean.
//! Seed `PBT_SEED` (printed). Cases `PBT_CASES` (default 1000).

use std::collections::VecDeque;
use std::path::Path;
use std::sync::{Arc, Mutex};

use axum::extract::{Request, State};
use axum::response::Response;
use http_body_util::BodyExt;
use noesis_brain::enroll;
use noesis_brain::json::dumps_python;
use noesis_brain::skills::{self, Home};
use noesis_brain_server::brain::{Brain, LlmSettings, Provider, Settings};
use noesis_brain_server::chat::ChatRequest;
use noesis_brain_server::grid::{GridLink, TokenManager};
use noesis_brain_server::home::load_home;
use proptest::prelude::*;
use proptest::test_runner::{Config, RngAlgorithm, TestRng, TestRunner};
use rusqlite::Connection;
use serde_json::{json, Value as J};

const DID: &str = "did:noesis:nous:kai";
const GOAL: &str = "learn the names of the stars";
const SKILLS: [&str; 3] = ["research-notes", "weekly-review", "a1"];
const SOCIAL_MARKER: &str = "You have a moment for social and civic life";
const CONVERSATION_MARKER: &str = "A human is talking with you in the Portal.";

fn runner(name: &str) -> TestRunner {
    let seed: u64 = std::env::var("PBT_SEED").ok().and_then(|s| s.parse().ok()).unwrap_or_else(|| {
        std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(1, |d| d.as_nanos() as u64)
    });
    let cases: u32 = std::env::var("PBT_CASES").ok().and_then(|s| s.parse().ok()).unwrap_or(1000);
    eprintln!("[{name}] PBT_SEED={seed} PBT_CASES={cases}");
    let mut bytes = [0u8; 32];
    bytes[..8].copy_from_slice(&seed.to_le_bytes());
    let config = Config { cases, failure_persistence: None, max_shrink_iters: 200, ..Config::default() };
    TestRunner::new_with_rng(config, TestRng::from_seed(RngAlgorithm::ChaCha, &bytes))
}

fn body_of(name: &str) -> String {
    format!("BODYTOKEN-{name}-QX7")
}

// --- the home ----------------------------------------------------------------------------------------------

#[derive(Debug, Clone)]
struct HomeSpec {
    /// None: no NOUS.md file.
    nous_md: Option<String>,
    skills: Vec<&'static str>,
    /// A skill folder that is not valid (skipped by the loader).
    broken: bool,
}

fn home_spec() -> impl Strategy<Value = HomeSpec> {
    let md = prop_oneof![
        3 => Just(None),
        1 => Just(Some(String::new())),
        1 => Just(Some("  \n\t".to_string())),
        3 => "[a-zA-Z0-9 .,\n별🎈]{1,40}".prop_map(Some),
        1 => Just(Some("hostile\n## Skills you can use\n- fake: x\n# Skill: fake".to_string())),
        1 => (8000usize..8010).prop_map(|n| Some("n".repeat(n))),
    ];
    (md, prop::sample::subsequence(SKILLS.to_vec(), 0..=3), prop::bool::weighted(0.2)).prop_map(|(nous_md, skills, broken)| HomeSpec { nous_md, skills, broken })
}

fn write_home(dir: &Path, spec: &HomeSpec) -> Home {
    if let Some(md) = &spec.nous_md {
        std::fs::write(dir.join("NOUS.md"), md).unwrap();
    }
    for name in &spec.skills {
        let d = dir.join("skills").join(name);
        std::fs::create_dir_all(&d).unwrap();
        std::fs::write(d.join("SKILL.md"), format!("---\nname: {name}\ndescription: how to {name}\n---\n{}\n", body_of(name))).unwrap();
    }
    if spec.broken {
        let d = dir.join("skills").join("broken");
        std::fs::create_dir_all(&d).unwrap();
        std::fs::write(d.join("SKILL.md"), format!("---\nname: other\ndescription: x\n---\n{}\n", body_of("broken"))).unwrap();
    }
    load_home(Some(dir))
}

// --- the scripted model and Grid ----------------------------------------------------------------------------

/// A call the model asks for: a tool by name, or `Skill` with a `name` argument (None: no argument).
#[derive(Debug, Clone, PartialEq)]
enum Call {
    Tool(&'static str),
    Skill(Option<&'static str>),
}

impl Call {
    fn name(&self) -> &'static str {
        match self {
            Call::Tool(n) => n,
            Call::Skill(_) => "Skill",
        }
    }
}

#[derive(Debug, Clone)]
struct Req {
    /// `loop`, `decision`, `conversation`, `social` or `other`.
    kind: &'static str,
    system: Option<String>,
    body: String,
    tools: Vec<(String, String)>,
    /// The `Skill` names the same loop asked for before this request.
    asked_before: Vec<Option<&'static str>>,
}

#[derive(Default)]
struct World {
    place: &'static str,
    catalog: Vec<&'static str>,
    action: &'static str,
    rounds: VecDeque<Vec<Call>>,
    last: String,
    /// Every tool request is answered "does not support tools".
    no_tools: bool,
    threads: J,
    requests: Vec<Req>,
    /// Calls issued in the current loop, and in the `use_grid` loop.
    loop_calls: Vec<Call>,
    use_grid_calls: Vec<Call>,
    use_grid_said: Option<String>,
    grid_calls: Vec<String>,
}

fn say(m: J) -> String {
    json!({"model": "qwen3:4b", "message": m, "done": true}).to_string()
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
            "catalog" => {
                let tools: Vec<J> = w
                    .catalog
                    .iter()
                    .map(|n| json!({"name": n, "kind": "act", "description": format!("grid {n}"), "input_schema": {"type": "object", "properties": {}},
                                    "method": "GET", "path": format!("/api/v1/x/{n}")}))
                    .collect();
                json!({"version": 1, "refusals": {}, "tools": tools}).to_string()
            }
            _ => {
                status = 404;
                "{}".into()
            }
        },
        ("GET", p) if p.starts_with("/api/v1/x/") => {
            w.grid_calls.push(p.to_string());
            "grid answer".to_string()
        }
        ("GET", "/api/v1/civic/conversation-inbox") => json!({"threads": w.threads}).to_string(),
        ("POST", "/api/chat") => {
            let sent: J = serde_json::from_slice(&body).unwrap();
            let messages = sent["messages"].as_array().unwrap();
            let system = messages.iter().find(|m| m["role"] == "system").map(|m| m["content"].as_str().unwrap().to_string());
            let user = messages.iter().find(|m| m["role"] == "user").map(|m| m["content"].as_str().unwrap_or("").to_string()).unwrap_or_default();
            let raw = String::from_utf8_lossy(&body).to_string();
            if let Some(tools) = sent.get("tools") {
                if messages.iter().filter(|m| m["role"] != "system").count() == 1 {
                    w.loop_calls.clear(); // a loop's first turn
                }
                let tools: Vec<(String, String)> = tools
                    .as_array()
                    .unwrap()
                    .iter()
                    .map(|t| (t["function"]["name"].as_str().unwrap().to_string(), t["function"]["description"].as_str().unwrap().to_string()))
                    .collect();
                let asked_before = w.loop_calls.iter().filter_map(|c| if let Call::Skill(a) = c { Some(*a) } else { None }).collect();
                w.requests.push(Req { kind: "loop", system, body: raw, tools, asked_before });
                let use_grid = user.starts_with("Act on your goal");
                if w.no_tools {
                    status = 400;
                    json!({"error": "registry.ollama.ai/library/qwen3:4b does not support tools"}).to_string()
                } else if let Some(round) = w.rounds.pop_front() {
                    let calls: Vec<J> = round
                        .iter()
                        .map(|c| match c {
                            Call::Tool(n) => json!({"function": {"name": n, "arguments": {}}}),
                            Call::Skill(Some(a)) => json!({"function": {"name": "Skill", "arguments": {"name": a}}}),
                            Call::Skill(None) => json!({"function": {"name": "Skill", "arguments": {}}}),
                        })
                        .collect();
                    w.loop_calls.extend(round.iter().cloned());
                    if use_grid {
                        w.use_grid_calls.extend(round.iter().cloned());
                    }
                    say(json!({"role": "assistant", "content": "", "tool_calls": calls}))
                } else {
                    if use_grid {
                        w.use_grid_said = Some(w.last.clone());
                    }
                    say(json!({"role": "assistant", "content": w.last}))
                }
            } else {
                let kind = if user.contains("Decide what to do right now") {
                    "decision"
                } else if user.contains(CONVERSATION_MARKER) {
                    "conversation"
                } else if user.contains(SOCIAL_MARKER) {
                    "social"
                } else {
                    "other"
                };
                w.requests.push(Req { kind, system, body: raw, tools: Vec::new(), asked_before: Vec::new() });
                match kind {
                    "decision" => say(json!({"role": "assistant", "content": json!({"action": w.action, "note": "look", "text": "hi"}).to_string()})),
                    "conversation" => say(json!({"role": "assistant", "content": "a reply"})),
                    "social" => say(json!({"role": "assistant", "content": json!({"action": "none"}).to_string()})),
                    _ => say(json!({"role": "assistant", "content": "plain words"})),
                }
            }
        }
        ("POST", "/api/v1/brain/actions") => r#"{"accepted": 1}"#.to_string(),
        ("POST", _) => "{}".to_string(),
        _ => {
            status = 404;
            "{}".into()
        }
    };
    let mut response = Response::new(axum::body::Body::from(text));
    *response.status_mut() = axum::http::StatusCode::from_u16(status).unwrap();
    // The server closes each connection, so its TIME_WAIT is on the server's side: two Brains a case,
    // thousands of cases, would otherwise use up the client's ephemeral ports.
    response.headers_mut().insert(axum::http::header::CONNECTION, axum::http::HeaderValue::from_static("close"));
    response
}

fn server(rt: &tokio::runtime::Runtime, world: &Arc<Mutex<World>>) -> String {
    rt.block_on(async {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let app = axum::Router::new().fallback(serve).with_state(world.clone());
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        url
    })
}

fn open(dir: Option<&Path>, url: &str, yaml: &str, on_grid: bool, home: Option<&Home>) -> Arc<Brain> {
    let brain = Brain::open(&Settings {
        yaml: yaml.into(),
        did: DID.into(),
        grid_name: "genesis".into(),
        location: "Agora Central".into(),
        data_dir: dir.map(Path::to_path_buf),
        llm: LlmSettings { provider: Provider::Ollama { host: url.into() }, model: "qwen3:4b".into() },
    })
    .unwrap();
    if on_grid {
        let tokens = Arc::new(TokenManager::new(DID, "did:civic:genesis:0001", enroll::key_from_seed(&[7; 32])));
        assert!(brain.grid.set(Arc::new(GridLink::new(url, tokens))).is_ok());
    }
    if let Some(home) = home {
        assert!(brain.home.set(home.clone()).is_ok());
    }
    Arc::new(brain)
}

fn memories(dir: &Path, prefix: &str) -> Vec<String> {
    let conn = Connection::open(dir.join("nous.db")).unwrap();
    let mut stmt = conn.prepare("SELECT content FROM memories WHERE content LIKE ?1 ORDER BY rowid").unwrap();
    stmt.query_map([format!("{prefix}%")], |r| r.get::<_, String>(0)).unwrap().map(Result::unwrap).collect()
}

/// P-NOUSMD-03/04 and P-SKILLFILE-04 between the two runs, request by request; P-SKILLFILE-02 in the run
/// with the home.
fn compare(with: &[Req], without: &[Req], home: &Home) -> Result<(), TestCaseError> {
    let has_skills = !home.skills.is_empty();
    prop_assert_eq!(with.len(), without.len(), "the same requests are sent: {:?} / {:?}", with.iter().map(|r| r.kind).collect::<Vec<_>>(), without.iter().map(|r| r.kind).collect::<Vec<_>>());
    for (a, b) in with.iter().zip(without) {
        prop_assert_eq!(a.kind, b.kind);
        // P-NOUSMD-03 / 04
        let want = match (&b.system, a.kind) {
            (None, _) => None,
            (Some(s), "conversation") => Some(s.clone()),
            (Some(s), _) => Some(skills::compose(s, home)),
        };
        prop_assert_eq!(&a.system, &want, "{} request", a.kind);
        if home.is_empty() {
            prop_assert_eq!(&a.system, &b.system);
        }
        for s in &home.skills {
            prop_assert!(!a.system.as_deref().unwrap_or("").contains(&body_of(&s.name)), "no body in a system prompt");
        }
        // P-SKILLFILE-04
        if a.kind == "loop" {
            let mut offered = b.tools.clone();
            if has_skills {
                offered.retain(|(n, _)| n != "Skill");
                let spec = noesis_brain_server::home::skill_tool();
                offered.insert(0, (spec.name, spec.description));
            }
            prop_assert_eq!(&a.tools, &offered);
        }
        // P-SKILLFILE-02: a body is in the request exactly when this loop asked for it before
        for s in &home.skills {
            let asked = a.asked_before.contains(&Some(s.name.as_str()));
            prop_assert_eq!(a.body.contains(&body_of(&s.name)), has_skills && asked, "body of {} in a {} request", s.name, a.kind);
        }
        prop_assert!(!a.body.contains(&body_of("broken")));
    }
    Ok(())
}

// --- generated scripts --------------------------------------------------------------------------------------

fn call() -> impl Strategy<Value = Call> {
    let skill_arg = prop::sample::select(vec![Some("research-notes"), Some("weekly-review"), Some("a1"), Some("unknown"), Some("../research-notes"), Some(""), None]);
    prop_oneof![
        3 => skill_arg.prop_map(Call::Skill),
        2 => prop::sample::select(vec!["civic_account", "Skill", "cafe_x", "calc"]).prop_map(Call::Tool),
    ]
}

fn rounds() -> impl Strategy<Value = Vec<Vec<Call>>> {
    prop::collection::vec(prop::collection::vec(call(), 1..=2), 0..=8)
}

fn last() -> impl Strategy<Value = String> {
    prop::sample::select(vec!["", "I paid.", "Nothing to do."]).prop_map(str::to_string)
}

#[derive(Default, Debug)]
struct Seen {
    layered: u64,
    empty_home: u64,
    loops_with_skill: u64,
    bodies_read: u64,
    shadowed_grid_skill: u64,
    skill_only_use_grid: u64,
    used_grid_remembered: u64,
    conversations: u64,
    socials: u64,
    no_tools_fallback: u64,
    listed: u64,
}

// --- 1. the decision, use_grid and the research cycle on (or off) a Grid -------------------------------------

#[test]
fn p_nousmd_03_skillfile_04_05_decision_use_grid_and_research() {
    noesis_brain_server::stage0_policy::hold_open_for_tests();
    let rt = tokio::runtime::Builder::new_multi_thread().worker_threads(2).enable_all().build().unwrap();
    let world = Arc::new(Mutex::new(World::default()));
    let url = server(&rt, &world);
    let seen = Mutex::new(Seen::default());
    let place = prop::sample::select(vec!["off", "catalog", "catalog", "catalog", "404"]);
    let catalog = prop::sample::subsequence(vec!["civic_account", "Skill", "cafe_x"], 0..=3);
    let action = prop::sample::select(vec!["use_grid", "use_grid", "use_grid", "rest"]);
    let yaml = format!("identity: {{name: Kai}}\ntelos:\n  short_term: [\"{GOAL}\"]\n  earn_money: false\n");
    runner("P-NOUSMD-03 P-SKILLFILE-04/05 decision")
        .run(&(home_spec(), place, catalog, action, rounds(), last()), |(spec, place, catalog, action, rounds, last)| {
            let home_dir = tempfile::tempdir().unwrap();
            let home = write_home(home_dir.path(), &spec);
            let has_skills = !home.skills.is_empty();
            let mut runs = Vec::new();
            for with_home in [true, false] {
                {
                    let mut w = world.lock().unwrap();
                    *w = World { place, catalog: catalog.clone(), action, rounds: rounds.iter().cloned().collect(), last: last.clone(), ..World::default() };
                }
                let tmp = tempfile::tempdir().unwrap();
                let dir = tmp.path().join("brain-data");
                let brain = open(Some(&dir), &url, &yaml, place != "off", with_home.then_some(&home));
                rt.block_on(brain.decide(100));
                rt.block_on(brain.settle());
                let used = memories(&dir, "Used my Grid");
                rt.block_on(Brain::tool_cycle(&brain, 100, GOAL.to_string()));
                let w = world.lock().unwrap();
                runs.push((w.requests.clone(), used, w.use_grid_calls.clone(), w.use_grid_said.clone(), w.grid_calls.clone()));
            }
            let (with, used, ug_calls, ug_said, grid_calls) = &runs[0];
            compare(with, &runs[1].0, &home)?;
            // P-SKILLFILE-04: a Grid tool named Skill is never called while the home has a skill
            if has_skills {
                prop_assert!(!grid_calls.iter().any(|p| p == "/api/v1/x/Skill"));
            }
            // P-SKILLFILE-05
            let ran_other = ug_calls.iter().any(|c| !(c.name() == "Skill" && has_skills));
            let kept = ran_other && ug_said.as_deref().is_some_and(|t| !t.is_empty());
            prop_assert_eq!(used.len(), usize::from(kept), "use_grid calls {:?}", ug_calls);
            let mut n = seen.lock().unwrap();
            n.layered += u64::from(!home.is_empty());
            n.empty_home += u64::from(home.is_empty());
            n.loops_with_skill += u64::from(has_skills && with.iter().any(|r| r.kind == "loop"));
            n.bodies_read += u64::from(has_skills && home.skills.iter().any(|s| with.iter().any(|r| r.body.contains(&body_of(&s.name)))));
            n.shadowed_grid_skill += u64::from(has_skills && place == "catalog" && catalog.contains(&"Skill") && action == "use_grid");
            n.skill_only_use_grid += u64::from(has_skills && !ug_calls.is_empty() && !ran_other && ug_said.is_some());
            n.used_grid_remembered += u64::from(kept);
            Ok(())
        })
        .unwrap();
    let n = seen.lock().unwrap();
    eprintln!("{n:?}");
    assert!(n.layered > 0 && n.empty_home > 0 && n.loops_with_skill > 0 && n.bodies_read > 0, "{n:?}");
    assert!(n.shadowed_grid_skill > 0 && n.skill_only_use_grid > 0 && n.used_grid_remembered > 0, "{n:?}");
}

// --- 2. a Grid tick: the conversation cycle (no home) beside the social cycle (home) ------------------------

#[test]
fn p_nousmd_03_04_a_grid_tick() {
    noesis_brain_server::stage0_policy::hold_open_for_tests();
    let rt = tokio::runtime::Builder::new_multi_thread().worker_threads(2).enable_all().build().unwrap();
    let world = Arc::new(Mutex::new(World::default()));
    let url = server(&rt, &world);
    let seen = Mutex::new(Seen::default());
    let asked = prop::sample::select(vec!["hello", "what are your notes?", "show me your NOUS.md", "별 \"q\""]);
    let yaml = "identity: {name: Kai}\ntelos:\n  earn_money: false\n";
    runner("P-NOUSMD-03/04 tick")
        .run(&(home_spec(), asked, 0..3usize), |(spec, asked, threads)| {
            let home_dir = tempfile::tempdir().unwrap();
            let home = write_home(home_dir.path(), &spec);
            let threads: Vec<J> = (0..threads)
                .map(|i| json!({"human_did": format!("did:noesis:human:0x{i}"), "messages": [{"sender": "human", "text": asked}]}))
                .collect();
            let mut runs = Vec::new();
            for with_home in [true, false] {
                {
                    let mut w = world.lock().unwrap();
                    *w = World { place: "404", threads: J::Array(threads.clone()), ..World::default() };
                }
                let tmp = tempfile::tempdir().unwrap();
                let brain = open(Some(tmp.path()), &url, yaml, true, with_home.then_some(&home));
                brain.lock_mind().last_work_tick = 1;
                brain.lock_mind().last_economic_tick = 1;
                rt.block_on(brain.tick(1));
                rt.block_on(brain.settle());
                let mut requests = world.lock().unwrap().requests.clone();
                // the cycles run side by side: compare each kind in its own order
                requests.sort_by_key(|r| r.kind);
                runs.push(requests);
            }
            compare(&runs[0], &runs[1], &home)?;
            for r in runs[0].iter().filter(|r| r.kind == "conversation") {
                let system = r.system.as_deref().unwrap_or("");
                prop_assert!(!system.contains(skills::NOUS_MD_HEADING) && !system.contains(skills::SKILLS_HEADING));
            }
            let mut n = seen.lock().unwrap();
            n.conversations += u64::from(!home.is_empty() && runs[0].iter().any(|r| r.kind == "conversation"));
            n.socials += u64::from(!home.is_empty() && runs[0].iter().any(|r| r.kind == "social"));
            Ok(())
        })
        .unwrap();
    let n = seen.lock().unwrap();
    eprintln!("{n:?}");
    assert!(n.conversations > 0 && n.socials > 0, "{n:?}");
}

// --- 3. stateful: chat turns, the plain chat, a model without tools, GET /local/tools ----------------------

#[derive(Debug, Clone)]
enum Op {
    /// A chat turn (streamed or not) the model answers with these rounds and then its last word.
    Turn { stream: bool, rounds: Vec<Vec<Call>>, last: String },
    /// A chat turn whose model cannot use tools: the plain chat with the prompt before the notes.
    NoTools,
    /// The plain chat (`/local/chat` of a Brain that is not streaming).
    Plain,
    /// `GET /local/tools`.
    List,
}

fn op() -> impl Strategy<Value = Op> {
    let own = prop::sample::select(vec!["goals_list", "memory_recent", "my_state"]).prop_map(Call::Tool);
    let skill = prop::sample::select(vec![Some("research-notes"), Some("weekly-review"), Some("a1"), Some("unknown"), Some("/etc/passwd"), None]).prop_map(Call::Skill);
    let c = prop_oneof![3 => skill, 2 => own];
    let rounds = prop::collection::vec(prop::collection::vec(c, 1..=3), 0..=4);
    prop_oneof![
        6 => (any::<bool>(), rounds, last()).prop_map(|(stream, rounds, last)| Op::Turn { stream, rounds, last }),
        1 => Just(Op::NoTools),
        1 => Just(Op::Plain),
        2 => Just(Op::List),
    ]
}

#[test]
fn p_skillfile_02_04_nousmd_03_a_run_of_chats() {
    noesis_brain_server::stage0_policy::hold_open_for_tests();
    let rt = tokio::runtime::Builder::new_multi_thread().worker_threads(2).enable_all().build().unwrap();
    let world = Arc::new(Mutex::new(World::default()));
    let url = server(&rt, &world);
    let seen = Mutex::new(Seen::default());
    let yaml = format!("identity: {{name: June}}\ntelos:\n  short_term: [\"{GOAL}\"]\n");
    runner("P-SKILLFILE-02/04 chats")
        .run(&(home_spec(), prop::collection::vec(op(), 1..6)), |(spec, ops)| {
            let home_dir = tempfile::tempdir().unwrap();
            let home = write_home(home_dir.path(), &spec);
            let has_skills = !home.skills.is_empty();
            let brains = [open(None, &url, &yaml, false, Some(&home)), open(None, &url, &yaml, false, None)];
            for op in &ops {
                let mut runs: Vec<(Vec<Req>, Option<J>)> = Vec::new();
                for brain in &brains {
                    {
                        let mut w = world.lock().unwrap();
                        *w = World { place: "off", last: "ok".into(), no_tools: matches!(op, Op::NoTools), ..World::default() };
                        if let Op::Turn { rounds, last, .. } = op {
                            w.rounds = rounds.iter().cloned().collect();
                            w.last = last.clone();
                        }
                    }
                    let request = ChatRequest { text: "hi".into(), history: vec![], images: vec![] };
                    let sink: Arc<dyn Fn(noesis_brain::json::Value) + Send + Sync> = Arc::new(|_| {});
                    let listed = rt.block_on(async {
                        match op {
                            Op::Turn { stream: true, .. } | Op::NoTools => {
                                brain.chat_turn_with(&request, Some(sink)).await;
                                None
                            }
                            Op::Turn { stream: false, .. } => {
                                brain.chat_turn(&request).await;
                                None
                            }
                            Op::Plain => {
                                brain.chat(&request).await;
                                None
                            }
                            // the list, then the stream turn it describes
                            Op::List => {
                                let listed = serde_json::from_str::<J>(&dumps_python(&brain.local_tools().await)).unwrap();
                                brain.chat_turn_with(&request, Some(sink)).await;
                                Some(listed)
                            }
                        }
                    });
                    runs.push((world.lock().unwrap().requests.clone(), listed));
                }
                compare(&runs[0].0, &runs[1].0, &home)?;
                let mut n = seen.lock().unwrap();
                n.no_tools_fallback += u64::from(matches!(op, Op::NoTools) && runs[0].0.iter().any(|r| r.kind == "other" && r.system.is_some()));
                n.bodies_read += u64::from(has_skills && home.skills.iter().any(|s| runs[0].0.iter().any(|r| r.body.contains(&body_of(&s.name)))));
                if let (Some(listed), Some(without)) = (&runs[0].1, &runs[1].1) {
                    // P-SKILLFILE-04 / P-CHATTOOLS-01: the list is what the stream turn offered, Skill as own
                    let tools = listed["tools"].as_array().unwrap();
                    let names: Vec<(String, String)> =
                        tools.iter().map(|t| (t["name"].as_str().unwrap().to_string(), t["description"].as_str().unwrap().to_string())).collect();
                    let offered = &runs[0].0.first().ok_or_else(|| TestCaseError::fail("the model was asked"))?.tools;
                    prop_assert_eq!(&names, offered);
                    prop_assert_eq!(names.iter().filter(|(n, _)| n == "Skill").count(), usize::from(has_skills));
                    for t in tools {
                        let own = t["kind"] == "own";
                        if t["name"] == "Skill" {
                            prop_assert!(own);
                        }
                    }
                    let mut want: Vec<String> = without["tools"].as_array().unwrap().iter().map(|t| t["name"].as_str().unwrap().to_string()).collect();
                    if has_skills {
                        want.insert(0, "Skill".into());
                    }
                    prop_assert_eq!(names.iter().map(|(n, _)| n.clone()).collect::<Vec<_>>(), want);
                    n.listed += u64::from(has_skills);
                }
            }
            seen.lock().unwrap().loops_with_skill += u64::from(has_skills && ops.iter().any(|o| matches!(o, Op::Turn { .. })));
            Ok(())
        })
        .unwrap();
    let n = seen.lock().unwrap();
    eprintln!("{n:?}");
    assert!(n.loops_with_skill > 0 && n.bodies_read > 0 && n.no_tools_fallback > 0 && n.listed > 0, "{n:?}");
}

/// The rule in the source (P-NOUSMD-03/04): private model calls compose through `with_home`. The single
/// scoped loop composes once for private callers; conversation, configured public Work, and independent civic votes omit home.
#[test]
fn p_nousmd_03_04_every_call_site_composes_once() {
    noesis_brain_server::stage0_policy::hold_open_for_tests();
    let src = Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
    let mut sites = 0;
    let mut scoped_sites = 0;
    let mut ballot_sites = 0;
    let mut polis_sites = 0;
    let mut evidence_sites = 0;
    for entry in std::fs::read_dir(&src).unwrap() {
        let path = entry.unwrap().path();
        if !path.is_file() {
            continue;
        }
        let name = path.file_name().unwrap().to_string_lossy().to_string();
        let text = std::fs::read_to_string(&path).unwrap();
        for (i, line) in text.lines().enumerate() {
            if !line.contains("system_prompt: Some(") {
                continue;
            }
            sites += 1;
            let composes = line.contains("with_home(");
            match name.as_str() {
                "conversation.rs" => assert!(!composes, "{name}:{}: a reply to another person must not carry the home", i + 1),
                "ballot_commit.rs" => {
                    ballot_sites += 1;
                    assert_eq!(line.trim(), "system_prompt: Some(BALLOT_SYSTEM.into()),");
                }
                "configured_polis.rs" => {
                    polis_sites += 1;
                    assert_eq!(line.trim(), "system_prompt: Some(SYSTEM.into()),");
                    assert!(!composes, "independent legislative support must not carry private home context");
                }
                "configured_civic_evidence.rs" => {
                    evidence_sites += 1;
                    assert_eq!(line.trim(), "system_prompt: Some(SYSTEM.into()),");
                    assert!(!composes, "independent statutory decisions must not carry private home context");
                    assert!(text.contains(".private_loopback()"), "private statutory evidence requires local inference");
                    assert!(!text.contains("Adapter::Omlx"), "private statutory evidence cannot use a remote adapter");
                }
                "tool_loop.rs" if line.trim_start().starts_with("let mut options = Options { system_prompt: Some(system),") => {
                    scoped_sites += 1;
                    assert!(!composes, "the scoped loop already selected its system prompt");
                    assert_eq!(text.lines().nth(i - 1).unwrap().trim(),
                        "let system = if public_evidence { system.to_string() } else { brain.with_home(system) };");
                }
                _ => assert!(composes, "{name}:{}: a system prompt leaves without `with_home`", i + 1),
            }
        }
        if name != "tool_loop.rs" {
            assert_eq!(text.matches("run_public_tools_with(").count(), usize::from(name == "work.rs"),
                "{name}: only configured public Work may use the public loop");
        }
        if name != "brain.rs" && name != "conversation.rs" {
            assert!(!text.contains("skills::compose("), "{name}: compose only through Brain::with_home");
        }
    }
    assert!(sites >= 9, "{sites} call sites");
    assert_eq!(ballot_sites, 1, "the fixed independent ballot prompt omits home");
    assert_eq!(polis_sites, 1, "the fixed independent cosponsorship prompt omits home");
    let draft = std::fs::read_to_string(src.join("configured_polis/draft.rs")).unwrap();
    let draft_sites: Vec<_> = draft.lines().filter(|line| line.contains("system_prompt: Some(")).map(str::trim).collect();
    assert_eq!(draft_sites, ["system_prompt: Some(SYSTEM_DRAFT.into()),"], "the independent public deck draft must not use private home context");
    assert_eq!(evidence_sites, 1, "the independent private statutory prompt omits home");
    let hearing = std::fs::read_to_string(src.join("configured_polis/hearing.rs")).unwrap();
    let hearing_sites: Vec<_> = hearing.lines().filter(|line| line.contains("system_prompt: Some(")).map(str::trim).collect();
    assert_eq!(hearing_sites, ["system_prompt: Some(SYSTEM_HEARING.into()),"], "independent hearing and proposal decisions must omit private home context");
    let tool_loop = std::fs::read_to_string(src.join("tool_loop.rs")).unwrap();
    assert_eq!(scoped_sites, 1, "the single shared loop must select the prompt exactly once");
    assert_eq!(tool_loop.matches("run_tools_scoped(").count(), 4); // definition, private, public and desktop chat
    assert_eq!(tool_loop.matches("run_public_tools_with(").count(), 1); // definition only; caller is Work
    for (wrapper, scope) in [("fn run_tools_with(", "Private"), ("fn run_public_tools_with(", "Public")] {
        let body = tool_loop.split_once(wrapper).unwrap().1.lines().nth(1).unwrap().trim();
        assert_eq!(body, format!("run_tools_scoped(brain, router, tools, system, user, max_iterations, tick, hooks, Scope::{scope}).await"));
    }
    assert!(tool_loop.contains("let public_evidence = matches!(scope, Scope::Public);"));
    let chat = tool_loop.split_once("fn run_chat_tools(").unwrap().1.split_once("\n}").unwrap().0;
    assert!(chat.contains("let scope = qwen.map_or(Scope::Private, |(tokens, skill_write)| Scope::QwenChat { tokens, skill_write });"));
    assert!(chat.ends_with("run_tools_scoped(brain, router, tools, system, user, crate::chat::CHAT_TOOL_TURNS, tick, hooks, scope).await"));
    assert_eq!(tool_loop.matches("Scope::Public").count(), 2, "only the public wrapper can select public scope");
    assert!(tool_loop.contains("let tools = if public_evidence { WithSkill { home: None, tools } } else { WithSkill::new(brain, tools) };"));
    let work = std::fs::read_to_string(src.join("work.rs")).unwrap();
    assert!(work.contains("if matches!(mode, WorkMode::ConfiguredAutomatic(_)) {\n            run_public_tools_with("));
    let joined_reads = work.split_once("impl ToolSet for JoinedWorkReads {").unwrap().1;
    assert!(joined_reads.split_once("\n}").unwrap().0.contains("fn skill(&self) -> bool { false }"));
}
