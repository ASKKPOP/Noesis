//! The mind and the tool cycle of a Brain on a Grid (port piece P4 PR 3), on the real code against a
//! scripted server that is both the Grid and the model (`verification/PROPERTIES.md`; parity with
//! Python is `grid_mind_parity.rs`).
//!
//! - P-GRIDMIND-01 a Nous walks only to a place this decision read as reachable.
//! - P-GRIDMIND-02 speech is posted on a Grid, only remembered off it.
//! - P-GRIDMIND-03 what a cycle ran is mirrored to the Grid once, also when the model then fails.
//! - P-GRIDMIND-04 a cycle on a Grid is offered the built-in tools alone.
//!
//! Same rules as verification/tla/GridMind.tla and verification/lean/Verification/GridMind.lean.
//! Seed `PBT_SEED` (printed). Cases `PBT_CASES` (default 1000).

mod stub;

use std::path::Path;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use noesis_brain::enroll;
use noesis_brain::json::Value;
use noesis_brain::prompts::places_from;
use noesis_brain_server::brain::{Brain, LlmSettings, Provider, Settings};
use noesis_brain_server::connectors::Connectors;
use noesis_brain_server::grid::{GridLink, TokenManager};
use noesis_brain_server::hooks::BoxFuture;
use noesis_brain_server::llm::ToolSpec;
use noesis_brain_server::mcp::Timeouts;
use noesis_brain_server::tool_loop::{ToolSet, TOOL_SYSTEM, TOOL_TURNS};
use proptest::prelude::*;
use proptest::test_runner::{Config, RngAlgorithm, TestRng, TestRunner};
use rusqlite::Connection;
use serde_json::{json, Value as J};
use sha2::{Digest, Sha256};
use stub::{from_json, Stub};

const DID: &str = "did:noesis:nous:kai";

fn runner(name: &str) -> TestRunner {
    let seed: u64 = std::env::var("PBT_SEED").ok().and_then(|s| s.parse().ok()).unwrap_or_else(|| {
        std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(1, |d| d.as_nanos() as u64)
    });
    let cases: u32 = std::env::var("PBT_CASES").ok().and_then(|s| s.parse().ok()).unwrap_or(1000);
    eprintln!("[{name}] PBT_SEED={seed} PBT_CASES={cases}");
    let mut bytes = [0u8; 32];
    bytes[..8].copy_from_slice(&seed.to_le_bytes());
    let config = Config { cases, failure_persistence: None, max_shrink_iters: 300, ..Config::default() };
    TestRunner::new_with_rng(config, TestRng::from_seed(RngAlgorithm::ChaCha, &bytes))
}

fn rt() -> tokio::runtime::Runtime {
    tokio::runtime::Builder::new_multi_thread().worker_threads(2).enable_all().build().unwrap()
}

fn open(dir: &Path, url: &str, on_grid: bool) -> Arc<Brain> {
    let brain = Brain::open(&Settings {
        yaml: "identity: {name: Kai}\ntelos:\n  short_term: [\"the stars\"]\n  earn_money: false\n".into(),
        did: DID.into(),
        grid_name: "genesis".into(),
        location: "Agora Central".into(),
        data_dir: Some(dir.to_path_buf()),
        llm: LlmSettings { provider: Provider::Ollama { host: url.into() }, model: "qwen3:4b".into() },
    })
    .unwrap();
    if on_grid {
        let tokens = Arc::new(TokenManager::new(DID, "did:civic:genesis:0001", enroll::key_from_seed(&[7; 32])));
        assert!(brain.grid.set(Arc::new(GridLink::new(url, tokens))).is_ok());
    }
    Arc::new(brain)
}

fn memories(dir: &Path) -> Vec<String> {
    Connection::open(dir.join("nous.db"))
        .unwrap()
        .prepare("SELECT content FROM memories ORDER BY rowid")
        .unwrap()
        .query_map([], |r| r.get(0))
        .unwrap()
        .map(Result::unwrap)
        .collect()
}

/// The requests sent to `path`, their bodies read.
fn bodies(stub: &Stub, path: &str) -> Vec<J> {
    stub.sent().iter().filter(|r| r["path"] == path).map(|r| serde_json::from_str(r["body"].as_str().unwrap_or("null")).unwrap_or(J::Null)).collect()
}

fn ok(body: &J) -> J {
    json!([{"status": 200, "body": body.to_string()}])
}

/// The model server's model list: the router asks for it before every request.
fn tags() -> J {
    ok(&json!({"models": [{"name": "qwen3:4b"}]}))
}

fn say(text: &str) -> J {
    json!({"status": 200, "body": json!({"model": "qwen3:4b", "message": {"role": "assistant", "content": text}, "done": true}).to_string()})
}

// --- the map --------------------------------------------------------------------------------

#[derive(Debug, Clone)]
struct Map {
    roster: Vec<J>,
    regions: Vec<J>,
    connections: Vec<J>,
}

fn id() -> impl Strategy<Value = &'static str> {
    prop::sample::select(vec!["a", "b", "c", "d", "a", "b", ""])
}

fn map() -> impl Strategy<Value = Map> {
    let someone = (prop::sample::select(vec![DID, DID, "did:noesis:nous:other"]), prop::option::weighted(0.85, id()))
        .prop_map(|(did, region)| match region {
            Some(r) => json!({"did": did, "region": r}),
            None => json!({"did": did}),
        });
    let region = (id(), prop::sample::select(vec!["Agora", "Forge", ""]), prop::sample::select(vec!["", "stalls", "a long hall"]))
        .prop_map(|(i, name, about)| json!({"id": i, "name": name, "description": about}));
    let link = (id(), id(), any::<bool>()).prop_map(|(f, t, both)| json!({"fromRegion": f, "toRegion": t, "bidirectional": both}));
    let junk = || prop::sample::select(vec![json!(null), json!(3), json!("a"), json!([])]);
    let with_junk = move |v: Vec<J>, j: Option<(J, prop::sample::Index)>| {
        let mut v = v;
        if let Some((j, at)) = j {
            let i = at.index(v.len() + 1);
            v.insert(i, j);
        }
        v
    };
    (
        prop::collection::vec(someone, 0..4),
        prop::collection::vec(region, 0..6),
        prop::collection::vec(link, 0..8),
        prop::option::weighted(0.2, (junk(), any::<prop::sample::Index>())),
        prop::bool::weighted(0.4),
    )
        .prop_map(move |(mut roster, mut regions, mut connections, j, joined)| {
            // often enough a Nous that does stand somewhere with a way out: a to b
            if joined {
                roster.insert(0, json!({"did": DID, "region": "a"}));
                regions.extend([json!({"id": "a", "name": "Agora"}), json!({"id": "b", "name": "Forge"})]);
                connections.push(json!({"fromRegion": "a", "toRegion": "b", "bidirectional": false}));
            }
            Map { roster: with_junk(roster, j.clone()), regions: with_junk(regions, j.clone()), connections: with_junk(connections, j) }
        })
}

/// Where the Nous is and what it may walk to, said a second way: (here's name, [(id, name)]).
fn expected_places(m: &Map) -> Option<(String, Vec<(String, String)>)> {
    let here = m.roster.iter().find(|n| n["did"] == DID)?["region"].as_str().filter(|r| !r.is_empty())?.to_string();
    let name = |id: &str| {
        let found = m.regions.iter().rfind(|r| r["id"] == id);
        found.and_then(|r| r["name"].as_str()).filter(|n| !n.is_empty()).unwrap_or(id).to_string()
    };
    let mut reachable: Vec<(String, String)> = Vec::new();
    for c in m.connections.iter().filter(|c| c.is_object()) {
        let (from, to) = (c["fromRegion"].as_str().unwrap(), c["toRegion"].as_str().unwrap());
        let other = if from == here {
            to
        } else if to == here && c["bidirectional"] == true {
            from
        } else {
            continue;
        };
        let listed = m.regions.iter().any(|r| r["id"] == other);
        if listed && other != here && reachable.iter().all(|(i, _)| i != other) {
            reachable.push((other.to_string(), name(other)));
        }
    }
    Some((name(&here), reachable))
}

/// P-GRIDMIND-01, the pure part: exactly the walkable, listed places, in the order connected.
#[test]
fn p_gridmind_01_places_are_the_walkable_ones() {
    noesis_brain_server::stage0_policy::hold_open_for_tests();
    let offered = Mutex::new((0u64, 0u64));
    runner("P-GRIDMIND-01 places_from")
        .run(&map(), |m| {
            let values = |v: &[J]| v.iter().map(from_json).collect::<Vec<Value>>();
            let got = places_from(DID, &values(&m.roster), &values(&m.regions), &values(&m.connections));
            let got = got.map(|p| (p.here_name, p.reachable.into_iter().map(|r| (r.id, r.name)).collect::<Vec<_>>()));
            let want = expected_places(&m);
            if let Some((_, r)) = &want {
                let mut n = offered.lock().unwrap();
                n.0 += 1;
                n.1 += u64::from(!r.is_empty());
            }
            prop_assert_eq!(got, want);
            Ok(())
        })
        .unwrap();
    let (placed, walkable) = *offered.lock().unwrap();
    eprintln!("placed={placed} with_somewhere_to_go={walkable}");
    assert!(walkable > 0);
}

// --- one decision ---------------------------------------------------------------------------

#[derive(Debug, Clone)]
enum Decision {
    Move(J),
    Speak(J),
    Garbage(&'static str),
}

fn decision() -> impl Strategy<Value = Decision> {
    let to = prop_oneof![6 => id().prop_map(|i| json!(i)), 3 => Just(json!("b")), 1 => Just(json!("zz")), 1 => Just(json!(1)), 1 => Just(json!(null)), 1 => Just(json!(["a"]))];
    let text = prop_oneof![
        4 => "[ \n]{0,2}[a-z é星]{0,20}[ \n]{0,2}".prop_map(|s| json!(s)),
        1 => "[a-z星]{495,520}".prop_map(|s| json!(s)),
        1 => Just(json!(7)),
        1 => Just(json!(null)),
    ];
    prop_oneof![
        5 => to.prop_map(Decision::Move),
        4 => text.prop_map(Decision::Speak),
        1 => prop::sample::select(vec!["", "ok", "{\"action\": \"fly\", \"to\": \"b\"}", "[1]"]).prop_map(Decision::Garbage),
    ]
}

impl Decision {
    fn reply(&self) -> String {
        match self {
            Decision::Move(to) => json!({"action": "move", "to": to}).to_string(),
            Decision::Speak(text) => json!({"action": "speak", "text": text}).to_string(),
            Decision::Garbage(g) => (*g).to_string(),
        }
    }
}

/// P-GRIDMIND-01 and -02 over generated maps and model replies, on a Grid and off it.
#[test]
fn p_gridmind_01_02_a_decision_walks_and_speaks_only_as_allowed() {
    noesis_brain_server::stage0_policy::hold_open_for_tests();
    let rt = rt();
    let (grid_dir, off_dir) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    let (stub, on, off) = rt.block_on(async {
        let stub = Stub::start(&json!({})).await;
        let on = open(grid_dir.path(), &stub.url, true);
        let off = open(off_dir.path(), &stub.url, false);
        (stub, on, off)
    });
    let seen = Mutex::new((0u64, 0u64, 0u64));
    let strategy = (map(), prop::sample::select(vec![200u16, 200, 200, 200, 500]), decision(), prop::bool::weighted(0.75), 0i64..1000);
    runner("P-GRIDMIND-01/02 decide")
        .run(&strategy, |(m, regions_status, decided, on_grid, tick)| {
            rt.block_on(async {
                let regions = json!({"regions": m.regions, "connections": m.connections}).to_string();
                stub.set_script(&json!({
                    "GET /api/v1/grid/nous": ok(&json!({"nous": m.roster})),
                    "GET /api/v1/grid/regions": [{"status": regions_status, "body": regions}],
                    "POST /api/v1/brain/actions": ok(&json!({})),
                    "GET /api/tags": tags(),
                    "POST /api/chat": [say(&decided.reply())],
                }));
                let (brain, dir) = if on_grid { (&on, grid_dir.path()) } else { (&off, off_dir.path()) };
                brain.lock_mind().place = None;
                let before = memories(dir).len();
                brain.decide(tick).await;
                let kept = memories(dir).split_off(before);
                // what this decision read: a feed that cannot be read counts as empty
                let read = Map { regions: if regions_status == 200 { m.regions.clone() } else { vec![] }, connections: if regions_status == 200 { m.connections.clone() } else { vec![] }, roster: m.roster.clone() };
                let places = if on_grid { expected_places(&read) } else { None };
                let prompt = bodies(&stub, "/api/chat")[0]["messages"].as_array().unwrap().last().unwrap()["content"].as_str().unwrap().to_string();
                let may_walk = places.as_ref().is_some_and(|p| !p.1.is_empty());
                prop_assert_eq!(prompt.contains("{\"action\": \"move\""), may_walk, "{}", prompt);
                prop_assert_eq!(brain.place(), places.as_ref().map_or_else(|| "Agora Central".to_string(), |p| p.0.clone()));

                let (mut posted, mut remembered) = (Vec::new(), Vec::new());
                match &decided {
                    Decision::Move(to) => {
                        let dest = places.as_ref().and_then(|p| p.1.iter().find(|(i, _)| to.as_str() == Some(i)));
                        if let Some((id, name)) = dest {
                            posted.push(json!({"tick": tick, "actions": [{"action_type": "move", "channel": "", "text": "", "metadata": {"region": id}}]}));
                            remembered.push(format!("Walked from {} to {name}", places.as_ref().unwrap().0));
                            seen.lock().unwrap().0 += 1;
                        }
                    }
                    Decision::Speak(text) => {
                        let said: String = text.as_str().map(|t| t.trim().chars().take(500).collect()).unwrap_or_default();
                        if !said.is_empty() && on_grid {
                            posted.push(json!({"tick": tick, "actions": [{"action_type": "speak", "channel": "agora", "text": said, "metadata": {}}]}));
                            seen.lock().unwrap().1 += 1;
                        } else if !said.is_empty() {
                            remembered.push(format!("Wanted to say: \"{said}\""));
                            seen.lock().unwrap().2 += 1;
                        }
                    }
                    Decision::Garbage(_) => {}
                }
                prop_assert_eq!(bodies(&stub, "/api/v1/brain/actions"), posted);
                prop_assert_eq!(kept, remembered);
                if !on_grid {
                    prop_assert!(stub.sent().iter().all(|r| !r["path"].as_str().unwrap().starts_with("/api/v1/")), "off a Grid nothing is asked of one");
                }
                Ok(())
            })
        })
        .unwrap();
    let (walked, said, wanted) = *seen.lock().unwrap();
    eprintln!("walked={walked} said={said} wanted={wanted}");
    assert!(walked > 0 && said > 0 && wanted > 0);
}

// --- the tool cycle -------------------------------------------------------------------------

/// Stand-in built-in tools: a search that answers, a fetch that fails.
struct Builtin;

impl ToolSet for Builtin {
    fn specs(&self) -> Vec<ToolSpec> {
        ["web_search", "web_fetch"].iter().map(|n| ToolSpec { name: (*n).into(), description: "d".into(), input_schema: Value::Object(vec![]) }).collect()
    }

    fn execute(&self, name: String, _input: Value) -> BoxFuture<Result<String, String>> {
        Box::pin(async move { if name == "web_fetch" { Err("timed out".into()) } else { Ok(format!("ran {name}")) } })
    }
}

/// An owner's connector that runs: the tests' echo server.
async fn with_connector(brain: &Arc<Brain>, home: &Path) -> Arc<Connectors> {
    let echo = format!("{}/tests/mcp/echo_server.py", env!("CARGO_MANIFEST_DIR"));
    std::fs::write(home.join("mcp.json"), json!({"mcpServers": {"c0": {"command": "python3", "args": [echo]}}}).to_string()).unwrap();
    brain.nous_home.set(home.to_path_buf()).unwrap();
    let fast = Timeouts { start: Duration::from_secs(5), call: Duration::from_secs(3) };
    let connectors = Connectors::start(home, Some(home), None, &|_| None, fast).unwrap();
    brain.connectors.set(connectors.clone()).ok().unwrap();
    let start = Instant::now();
    while !connectors.running("c0") {
        assert!(start.elapsed() < Duration::from_secs(20), "the connector never ran");
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    connectors
}

const NAMES: [&str; 6] = ["web_search", "web_fetch", "mcp__c0__echo", "ToolSearch", "grid_walk", "no_such_tool"];

/// What the model's turns ran: each turn's calls up to the loop's limit.
fn turns() -> impl Strategy<Value = (Vec<Vec<&'static str>>, bool)> {
    (prop::collection::vec(prop::collection::vec(prop::sample::select(NAMES.to_vec()), 1..3), 0..9), any::<bool>())
}

fn asks(names: &[&str]) -> J {
    let calls: Vec<J> = names.iter().map(|n| json!({"function": {"name": n, "arguments": {"text": "hi", "query": "echo"}}})).collect();
    json!({"status": 200, "body": json!({"model": "qwen3:4b", "done": true, "message": {"role": "assistant", "content": "", "tool_calls": calls}}).to_string()})
}

/// What a call gives on a Grid, said a second way: its output text and whether it failed.
fn outcome(name: &str) -> (String, bool) {
    match name {
        "web_search" => ("ran web_search".into(), false),
        "web_fetch" => ("tool error: timed out".into(), true),
        other => (format!("tool error: \"unknown tool: '{other}'\""), true),
    }
}

/// P-GRIDMIND-03 and -04: generated cycles, the model failing or not, a connector running.
#[test]
fn p_gridmind_03_04_a_cycle_on_a_grid_mirrors_what_ran_and_offers_built_ins_alone() {
    noesis_brain_server::stage0_policy::hold_open_for_tests();
    let rt = rt();
    let (data, home) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    let (stub, brain, connectors) = rt.block_on(async {
        let stub = Stub::start(&json!({})).await;
        let brain = open(data.path(), &stub.url, true);
        let connectors = with_connector(&brain, home.path()).await;
        assert!(brain.tools.set(Arc::new(Builtin)).is_ok());
        (stub, brain, connectors)
    });
    let seen = Mutex::new((0u64, 0u64, 0u64));
    runner("P-GRIDMIND-03/04")
        .run(&(turns(), 0i64..1000), |((rounds, fails), tick)| {
            rt.block_on(async {
                let mut replies: Vec<J> = rounds.iter().map(|r| asks(r)).collect();
                replies.push(if fails { json!({"status": 500, "body": "boom"}) } else { say("done") });
                stub.set_script(&json!({"GET /api/tags": tags(), "POST /api/chat": replies, "POST /api/v1/brain/actions": ok(&json!({}))}));
                brain.tool_cycle(tick, "the stars".into()).await;
                // the built-in tools alone, and no connector's words in the system prompt
                for request in bodies(&stub, "/api/chat") {
                    let offered: Vec<&str> = request["tools"].as_array().unwrap().iter().map(|t| t["function"]["name"].as_str().unwrap()).collect();
                    prop_assert_eq!(offered, vec!["web_search", "web_fetch"]);
                    prop_assert_eq!(request["messages"][0]["content"].as_str(), Some(TOOL_SYSTEM));
                }
                let ran: Vec<&str> = rounds.iter().take(TOOL_TURNS).flatten().copied().collect();
                let actions: Vec<J> = ran
                    .iter()
                    .map(|n| {
                        let (output, is_error) = outcome(n);
                        let digest: String = Sha256::digest(output.as_bytes()).iter().map(|b| format!("{b:02x}")).collect();
                        json!({"action_type": "tool_used", "channel": "", "text": "", "metadata": {"tool_name": n, "output_sha256": digest, "is_error": is_error}})
                    })
                    .collect();
                let want = if actions.is_empty() { vec![] } else { vec![json!({"tick": tick, "actions": actions})] };
                prop_assert_eq!(bodies(&stub, "/api/v1/brain/actions"), want);
                let mut n = seen.lock().unwrap();
                n.0 += u64::from(!ran.is_empty());
                n.1 += u64::from(!ran.is_empty() && fails && rounds.len() <= TOOL_TURNS);
                n.2 += u64::from(ran.contains(&"mcp__c0__echo"));
                Ok(())
            })
        })
        .unwrap();
    let (mirrored, after_failure, refused) = *seen.lock().unwrap();
    eprintln!("mirrored={mirrored} after_a_model_failure={after_failure} with_a_connector_call_refused={refused}");
    assert!(mirrored > 0 && after_failure > 0 && refused > 0);
    // no call reached the connector
    let journal = std::fs::read_to_string(home.path().join("mcp-journal.jsonl")).unwrap_or_default();
    assert!(!journal.contains("echo"), "{journal}");
    rt.block_on(connectors.close());
}

/// P-GRIDMIND-04: a running connector alone is no reason for a cycle on a Grid; off it, it is.
#[test]
fn p_gridmind_04_a_connector_alone_starts_no_cycle_on_a_grid() {
    noesis_brain_server::stage0_policy::hold_open_for_tests();
    let rt = rt();
    for on_grid in [true, false] {
        rt.block_on(async {
            let (data, home) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
            let stub = Stub::start(&json!({"GET /api/tags": tags(), "POST /api/chat": [say("done")]})).await;
            let brain = open(data.path(), &stub.url, on_grid);
            let connectors = with_connector(&brain, home.path()).await;
            brain.lock_mind().body.drives.values[noesis_brain::ananke::Drive::Curiosity as usize] = 0.9;
            assert_eq!(brain.tool_cycle_due(1000), !on_grid);
            brain.tool_cycle(1000, "the stars".into()).await;
            assert_eq!(bodies(&stub, "/api/chat").len(), usize::from(!on_grid));
            connectors.close().await;
        });
    }
}
