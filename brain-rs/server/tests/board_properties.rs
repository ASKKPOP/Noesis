//! The team on disk (P-BOARD-01, P-BOARD-04, P-AGENTS-01): helpers read from `agents/*.md`, the board kept in
//! `board.jsonl` through the board tools, reloaded exactly, and a broken file set aside.
//!
//! Seed: `PBT_SEED` repeats a run (it is printed either way). Cases: `PBT_CASES` (default 1000; 1/10 here, each
//! case writes files).

use std::path::Path;

use noesis_brain::board::{Kind, Member};
use noesis_brain::json::Value;
use noesis_brain_server::board::{load_agents, Team};
use proptest::prelude::*;
use proptest::test_runner::{Config, RngAlgorithm, TestRng, TestRunner};

fn runner(name: &str) -> TestRunner {
    let seed: u64 = std::env::var("PBT_SEED").ok().and_then(|s| s.parse().ok()).unwrap_or_else(rand_seed);
    let cases: u32 = std::env::var("PBT_CASES").ok().and_then(|s| s.parse().ok()).unwrap_or(1000) / 10;
    eprintln!("[{name}] PBT_SEED={seed} PBT_CASES={}", cases.max(20));
    let mut bytes = [0u8; 32];
    bytes[..8].copy_from_slice(&seed.to_le_bytes());
    let config = Config { cases: cases.max(20), failure_persistence: None, max_shrink_iters: 200, ..Config::default() };
    TestRunner::new_with_rng(config, TestRng::from_seed(RngAlgorithm::ChaCha, &bytes))
}

fn rand_seed() -> u64 {
    use std::hash::{BuildHasher, Hasher};
    let mut h = std::collections::hash_map::RandomState::new().build_hasher();
    h.write_u64(std::process::id() as u64);
    h.finish()
}

fn sophia() -> std::path::PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../../brain/data/nous/sophia")
}

fn obj(pairs: &[(&str, Value)]) -> Value {
    Value::Object(pairs.iter().map(|(k, v)| (k.to_string(), v.clone())).collect())
}

#[test]
fn sophias_helpers_load() {
    let names: Vec<String> = load_agents(&sophia()).into_iter().map(|a| a.name).collect();
    assert_eq!(names, vec!["checker", "planner", "researcher", "writer"]);
    let team = Team::open(Some(&sophia()), None);
    let lead = team.tools_for(&Member::Lead);
    assert!(lead.contains(&"assign"));
    for h in ["checker", "planner", "researcher", "writer"] {
        let tools = team.tools_for(&Member::Helper(h.into()));
        assert!(!tools.contains(&"assign"), "{h} never assigns");
        assert!(tools.contains(&"subtask_take") && tools.contains(&"land"), "{h}");
    }
}

#[test]
fn p_board_04_saved_and_reloaded_exactly() {
    let step = (0usize..6, 0usize..7, 1i64..10, any::<bool>(), "[a-z ]{0,12}");
    runner("p_board_store").run(&prop::collection::vec(step, 1..40), |steps| {
        let data = tempfile::tempdir().unwrap();
        let members = [Member::Lead, Member::Helper("researcher".into()), Member::Helper("writer".into()),
                       Member::Helper("checker".into()), Member::Helper("planner".into()), Member::Helper("x".into())];
        let tools = ["team_board_post", "subtask_add", "subtask_take", "subtask_finish", "land", "assign", "team_board_read"];
        let mut team = Team::open(Some(&sophia()), Some(data.path()));
        let mut accepted = 0;
        for (m, t, id, passed, text) in &steps {
            let input = obj(&[
                ("area", Value::Str(if *passed { "notes" } else { "announce" }.into())),
                ("text", Value::Str(text.clone())), ("result", Value::Str(text.clone())), ("checks", Value::Str(text.clone())),
                ("what", Value::Str(text.clone())), ("helper", Value::Str("writer".into())),
                ("id", Value::Int(*id)), ("passed", Value::Bool(*passed)),
            ]);
            let before = team.board().entries().len();
            let r = team.call(&members[*m], tools[*t], &input);
            let after = team.board().entries().len();
            // a refused call writes nothing; an accepted write adds exactly one entry
            prop_assert_eq!(after - before, usize::from(r.is_ok() && tools[*t] != "team_board_read"));
            if r.is_ok() && tools[*t] != "team_board_read" {
                accepted += 1;
            }
        }
        let reopened = Team::open(Some(&sophia()), Some(data.path()));
        prop_assert_eq!(reopened.board(), team.board());
        let lines = std::fs::read_to_string(data.path().join("board.jsonl")).unwrap_or_default().lines().count();
        prop_assert_eq!(lines, accepted);
        Ok(())
    }).unwrap();
}

#[test]
fn a_broken_board_is_set_aside() {
    let data = tempfile::tempdir().unwrap();
    // a "take" by a helper of a subtask that does not exist: the rules would never have written it
    std::fs::write(data.path().join("board.jsonl"), "{\"seq\":1,\"by\":\"helper:writer\",\"text\":\"\",\"subtask\":9,\"kind\":\"take\"}\n").unwrap();
    let team = Team::open(Some(&sophia()), Some(data.path()));
    assert!(team.board().entries().is_empty());
    assert!(data.path().join("board.jsonl.bad").exists());
    assert!(!data.path().join("board.jsonl").exists());
}

#[test]
fn a_whole_round_through_the_tools() {
    let data = tempfile::tempdir().unwrap();
    let mut team = Team::open(Some(&sophia()), Some(data.path()));
    let lead = Member::Lead;
    let r = Member::Helper("researcher".into());
    let c = Member::Helper("checker".into());
    let s = |t: &str| Value::Str(t.into());
    team.call(&lead, "team_board_post", &obj(&[("area", s("announce")), ("text", s("Learn how tides work"))])).unwrap();
    team.call(&lead, "subtask_add", &obj(&[("text", s("find two sources on tides"))])).unwrap();
    team.call(&lead, "assign", &obj(&[("helper", s("researcher")), ("what", s("subtask #2"))])).unwrap();
    team.call(&r, "subtask_take", &obj(&[("id", Value::Int(2))])).unwrap();
    assert!(team.call(&c, "subtask_take", &obj(&[("id", Value::Int(2))])).unwrap_err().contains("already took"));
    team.call(&r, "subtask_finish", &obj(&[("id", Value::Int(2)), ("result", s("NOAA and a textbook"))])).unwrap();
    team.call(&r, "land", &obj(&[("id", Value::Int(2)), ("passed", Value::Bool(true)), ("checks", s("both sources open"))])).unwrap();
    assert!(team.call(&r, "land", &obj(&[("id", Value::Int(2)), ("passed", Value::Bool(true)), ("checks", s("again"))])).unwrap_err().contains("already landed"));
    assert!(team.call(&r, "assign", &obj(&[("helper", s("writer")), ("what", s("x"))])).unwrap_err().contains("not one of your tools"));
    let view = team.view();
    assert!(view.contains("lead announce: Learn how tides work") && view.contains("landed #2 (passed)"));
    assert_eq!(team.board().entries().iter().filter(|e| matches!(e.kind, Kind::Land { .. })).count(), 1);
}
