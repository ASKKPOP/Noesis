//! P-CHATLIB-01..03 on the Rust Brain's real `OwnTools` over a real `Brain`:
//!
//! - 01: memory_search returns only memories that hold a word of the query (ignoring case, the word's end
//!   punctuation cut), most words first and newer first among equals, at most `limit`.
//! - 02: the skill library changes only by an accepted my_skill_learn: exactly a valid, new name while
//!   there are fewer than 100 skills; a refusal changes nothing; nothing is replaced or removed; what is
//!   read back is what was learned.
//! - 03: my_connectors names exactly the servers of NOUS_HOME/mcp.json that have a valid name and a
//!   command, sorted, each not running, and nothing else of the file.
//!
//! Same rules as verification/tla/ChatLibrary.tla, verification/lean/Verification/ChatLibrary.lean and
//! brain/test/test_chat_library_properties.py. Seed `PBT_SEED` (printed), cases `PBT_CASES` (1000).

use std::collections::BTreeMap;
use std::sync::Arc;

use noesis_brain::json::{self, Value};
use noesis_brain_server::brain::{Brain, LlmSettings, Provider, Settings};
use noesis_brain_server::own_tools::OwnTools;
use noesis_brain_server::tool_loop::ToolSet;
use proptest::prelude::*;
use proptest::test_runner::{Config, RngAlgorithm, TestRng, TestRunner};
use serde_json::{json, Value as J};

fn runner(name: &str) -> TestRunner {
    let seed: u64 = std::env::var("PBT_SEED").ok().and_then(|s| s.parse().ok()).unwrap_or(20261205);
    let cases: u32 = std::env::var("PBT_CASES").ok().and_then(|s| s.parse().ok()).unwrap_or(1000);
    eprintln!("[{name}] PBT_SEED={seed} PBT_CASES={cases}");
    let mut bytes = [0u8; 32];
    bytes[..8].copy_from_slice(&seed.to_le_bytes());
    TestRunner::new_with_rng(Config { cases, failure_persistence: None, ..Config::default() }, TestRng::from_seed(RngAlgorithm::ChaCha, &bytes))
}

fn brain() -> Arc<Brain> {
    Arc::new(
        Brain::open(&Settings {
            yaml: "identity: {name: June}\n".into(),
            did: "did:noesis:nous:june".into(),
            grid_name: "genesis".into(),
            location: "Agora Central".into(),
            data_dir: None,
            llm: LlmSettings { provider: Provider::Ollama { host: "http://127.0.0.1:9".into() }, model: "qwen3:4b".into() },
        })
        .unwrap(),
    )
}

fn run(rt: &tokio::runtime::Runtime, brain: &Arc<Brain>, name: &str, input: &J) -> Result<J, String> {
    let tools = OwnTools { brain: brain.clone(), tick: Arc::new(|| 3), ask: None, plan: None, propose: None };
    let input: Value = json::parse(&input.to_string()).unwrap();
    rt.block_on(tools.execute(name.into(), input)).map(|out| serde_json::from_str(&out).unwrap())
}

fn rt() -> tokio::runtime::Runtime {
    tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap()
}

fn token() -> impl Strategy<Value = String> {
    (
        prop::sample::select(vec!["", "\"", "("]),
        prop::sample::select(vec!["blue", "Blue", "garden", "star", "stars", "été", "ÉTÉ", "r-07", "a"]),
        prop::sample::select(vec!["", ".", "?", "\"", ")", "s"]),
    )
        .prop_map(|(a, b, c)| format!("{a}{b}{c}"))
}

fn words(range: std::ops::Range<usize>) -> impl Strategy<Value = String> {
    prop::collection::vec(token(), range).prop_map(|t| t.join(" "))
}

#[test]
fn p_chatlib_01_search() {
    let rt = rt();
    let cases = (prop::collection::vec(words(1..6), 0..12), words(1..5), prop::option::of(-3i64..30));
    runner("P-CHATLIB-01 rust")
        .run(&cases, |(contents, query, limit)| {
            let brain = brain();
            for (i, c) in contents.iter().enumerate() {
                // one second apart, so "newer" is by time and not by luck
                let at = format!("2026-12-04T00:00:{i:02}+00:00");
                brain.with_memory(|conn| noesis_brain_server::store::record_event(conn, c, "did:noesis:nous:june", i as i64, &at)).unwrap();
            }
            let mut input = json!({"query": query});
            if let Some(l) = limit {
                input["limit"] = json!(l);
            }
            let found = run(&rt, &brain, "memory_search", &input).unwrap();
            let lower = query.to_lowercase();
            let wanted: std::collections::BTreeSet<&str> = lower
                .split_whitespace()
                .map(|w| w.trim_matches(|c| ".,;:!?\"'()[]".contains(c)))
                .filter(|w| !w.is_empty())
                .collect();
            let score: Vec<usize> = contents.iter().map(|c| wanted.iter().filter(|w| c.to_lowercase().contains(**w)).count()).collect();
            let mut want: Vec<usize> = (0..contents.len()).filter(|i| score[*i] > 0).collect();
            want.sort_by_key(|i| (std::cmp::Reverse(score[*i]), std::cmp::Reverse(*i)));
            want.truncate(limit.map_or(10, |l| l.clamp(1, 20)) as usize);
            let want: Vec<J> = want.into_iter().map(|i| json!({"content": contents[i], "tick": i})).collect();
            prop_assert_eq!(found, J::Array(want));
            Ok(())
        })
        .unwrap();
}

fn name() -> impl Strategy<Value = J> {
    prop_oneof![
        prop::sample::select(vec!["a", "b", "A", "water_garden", "x-1", "___", "-", "", "café", "a b", "a\n"]).prop_map(J::from),
        prop::sample::select(vec!["b".repeat(64), "b".repeat(65)]).prop_map(J::from),
        prop::sample::select(vec![json!(3), J::Null]),
    ]
}

fn text() -> impl Strategy<Value = J> {
    prop_oneof![
        prop::sample::select(vec!["do it".to_string(), "  pad  ".into(), "".into(), " ".into(), "d".repeat(200), "d".repeat(201), "i".repeat(1000), "i".repeat(1001), "é".repeat(200)]).prop_map(J::from),
        prop::sample::select(vec![json!(3), J::Null]),
    ]
}

fn step() -> impl Strategy<Value = (&'static str, J)> {
    prop_oneof![
        (prop::sample::select(vec!["a", "b", "c", "d", "e"]), prop::sample::select(vec!["one", "two"])).prop_map(|(n, i)| ("my_skill_learn", json!({"name": n, "description": "d", "instructions": i}))),
        (name(), text(), text()).prop_map(|(n, d, i)| ("my_skill_learn", json!({"name": n, "description": d, "instructions": i}))),
        Just(("my_skills", json!({}))),
        name().prop_map(|n| ("my_skills", json!({"name": n}))),
    ]
}

fn field(v: &J, max: usize) -> bool {
    v.as_str().is_some_and(|s| !s.trim().is_empty() && s.chars().count() <= max)
}

fn valid(input: &J) -> bool {
    input["name"].as_str().is_some_and(|n| {
        (1..=64).contains(&n.len()) && n.chars().all(|c| c.is_ascii_alphanumeric() || "_-".contains(c)) && n.chars().any(|c| c.is_ascii_alphanumeric())
    }) && field(&input["description"], 200) && field(&input["instructions"], 1000)
}

type Kept = BTreeMap<String, (String, String)>;

fn rows(brain: &Brain) -> Kept {
    brain.with_memory(|conn| {
        let mut stmt = conn.prepare("SELECT name, description, instructions FROM skills").unwrap();
        stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, (r.get::<_, String>(1)?, r.get::<_, String>(2)?)))).unwrap().map(Result::unwrap).collect()
    })
}

#[test]
fn p_chatlib_02_skill_library() {
    let rt = rt();
    // the library at its cap: 100 skills already there, or none
    let cases = (prop::collection::vec(step(), 1..12), prop::sample::select(vec![0usize, 98, 100]));
    runner("P-CHATLIB-02 rust")
        .run(&cases, |(steps, already)| {
            let brain = brain();
            let mut kept = Kept::new();
            for i in 0..already {
                let n = format!("z{i:03}");
                brain.with_memory(|conn| noesis_brain_server::store::skill_add(conn, &n, "old", "old", "2026-12-04T00:00:00+00:00")).unwrap();
                kept.insert(n, ("old".into(), "old".into()));
            }
            for (tool, input) in steps {
                let out = run(&rt, &brain, tool, &input);
                if tool == "my_skill_learn" {
                    let want = valid(&input) && !kept.contains_key(input["name"].as_str().unwrap()) && kept.len() < 100;
                    prop_assert_eq!(out.is_ok(), want, "{} {:?}", input, out);
                    if want {
                        let n = input["name"].as_str().unwrap().to_string();
                        prop_assert_eq!(out.unwrap(), json!({"learned": n}));
                        kept.insert(n, (input["description"].as_str().unwrap().trim().into(), input["instructions"].as_str().unwrap().trim().into()));
                    }
                } else if input.get("name").is_some_and(|n| !n.is_null()) {
                    let held = input["name"].as_str().and_then(|n| kept.get(n));
                    prop_assert_eq!(out.is_ok(), held.is_some());
                    if let Some((d, i)) = held {
                        let out = out.unwrap();
                        prop_assert_eq!((out["description"].as_str().unwrap(), out["instructions"].as_str().unwrap()), (d.as_str(), i.as_str()));
                    }
                } else {
                    let want: Vec<J> = kept.iter().take(20).map(|(n, (d, _))| json!({"description": d, "name": n, "uses": 0})).collect();
                    prop_assert_eq!(out.unwrap(), J::Array(want));
                }
                prop_assert_eq!(&rows(&brain), &kept);
            }
            Ok(())
        })
        .unwrap();
}

fn server() -> impl Strategy<Value = J> {
    prop_oneof![
        prop::sample::select(vec![json!("uvx"), json!(" "), json!(""), json!(3), J::Null]).prop_map(|c| json!({"command": c, "env": {"TOKEN": "s3cret"}})),
        prop::sample::select(vec![json!({"url": "s3cret"}), json!([]), json!("uvx")]),
    ]
}

fn mcp_file() -> impl Strategy<Value = Option<String>> {
    let name = prop::sample::select(vec!["web-search".to_string(), "google".into(), "a".into(), "0".into(), "-a".into(), "Bad".into(), "a_b".into(), "x".repeat(32), "x".repeat(33), "".into()]);
    prop_oneof![
        4 => prop::collection::btree_map(name, server(), 0..6).prop_map(|s| Some(json!({"mcpServers": s}).to_string())),
        1 => prop::sample::select(vec![Some(""), Some("{"), Some("[]"), Some("{}"), Some("{\"mcpServers\": []}"), Some("\"mcpServers\""), None]).prop_map(|t| t.map(String::from)),
    ]
}

#[test]
fn p_chatlib_03_connectors() {
    let rt = rt();
    runner("P-CHATLIB-03 rust")
        .run(&mcp_file(), |text| {
            let home = tempfile::tempdir().unwrap();
            if let Some(t) = &text {
                std::fs::write(home.path().join("mcp.json"), t).unwrap();
            }
            let brain = brain();
            brain.nous_home.set(home.path().to_path_buf()).unwrap();
            let out = run(&rt, &brain, "my_connectors", &json!({})).unwrap();
            let parsed: J = text.as_deref().and_then(|t| serde_json::from_str(t).ok()).unwrap_or(J::Null);
            let want: Vec<J> = parsed["mcpServers"]
                .as_object()
                .into_iter()
                .flatten()
                .filter(|(n, s)| {
                    let b = n.as_bytes();
                    (1..=32).contains(&b.len())
                        && b[0] != b'-'
                        && b.iter().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || *c == b'-')
                        && s["command"].as_str().is_some_and(|c| !c.trim().is_empty())
                })
                .map(|(n, _)| json!({"name": n, "running": false}))
                .collect();
            prop_assert_eq!(out, J::Array(want));
            Ok(())
        })
        .unwrap();
}
