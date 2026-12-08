//! The pure rules of helpers at work (D-MIND-14 wired): what a helper may be given (P-HELPERS-01) and the board
//! under a changed team and a long board (P-HELPERS-07), on the real `agents::helper_may`, `Board::reload` and
//! `Board::render`, against models written out here. The same IDs mark verification/lean/Verification/Helpers.lean.
//!
//! Seed `PBT_SEED` (printed), cases `PBT_CASES` (default 1000).

use noesis_brain::agents::{helper_may, Agent, ToolClass, OWN_READS, RUN_TOOL};
use noesis_brain::board::{Board, Entry, Kind, Member, VIEW_MAX};
use proptest::prelude::*;
use proptest::test_runner::{Config, RngAlgorithm, TestRng, TestRunner};

fn runner(name: &str) -> TestRunner {
    let seed: u64 = std::env::var("PBT_SEED").ok().and_then(|s| s.parse().ok()).unwrap_or_else(rand_seed);
    let cases: u32 = std::env::var("PBT_CASES").ok().and_then(|s| s.parse().ok()).unwrap_or(1000);
    eprintln!("[{name}] PBT_SEED={seed} PBT_CASES={cases}");
    let mut bytes = [0u8; 32];
    bytes[..8].copy_from_slice(&seed.to_le_bytes());
    let config = Config { cases, failure_persistence: None, max_shrink_iters: 500, ..Config::default() };
    TestRunner::new_with_rng(config, TestRng::from_seed(RngAlgorithm::ChaCha, &bytes))
}

fn rand_seed() -> u64 {
    use std::hash::{BuildHasher, Hasher};
    let mut h = std::collections::hash_map::RandomState::new().build_hasher();
    h.write_u64(std::process::id() as u64);
    h.finish()
}

// ── P-HELPERS-01 ────────────────────────────────────────────────────────────────

const NAMES: [&str; 22] = [
    "team_board_read", "team_board_post", "subtask_add", "subtask_take", "subtask_finish", "land", "assign", "helper_run",
    "Skill", "my_state", "goals_list", "goal_add", "goal_drop", "reminder_set", "my_skill_learn", "ask_owner", "plan_set",
    "my_settings_set", "web_search", "civic_account", "dues_pay", "mcp__slack__send",
];
const PATTERNS: [&str; 14] = ["*", "board_*", "board_post", "team_board_*", "subtask_*", "land", "Skill", "my_*", "goal*", "web_*", "civic_*", "dues_pay", "mcp__*", "helper_run"];
const CLASSES: [ToolClass; 10] = [
    ToolClass::Board, ToolClass::BoardLead, ToolClass::RunHelper, ToolClass::Skill, ToolClass::Own, ToolClass::Research,
    ToolClass::GridRead, ToolClass::GridAct, ToolClass::Connector, ToolClass::Unknown,
];

/// `*` any run, `?` one character, whole name: written out independently of `mcp::glob`.
fn matches(p: &[char], s: &[char]) -> bool {
    match (p.first(), s.first()) {
        (None, None) => true,
        (Some('*'), _) => matches(&p[1..], s) || (!s.is_empty() && matches(p, &s[1..])),
        (Some('?'), Some(_)) => matches(&p[1..], &s[1..]),
        (Some(a), Some(b)) if a == b => matches(&p[1..], &s[1..]),
        _ => false,
    }
}

fn listed(tools: &Option<Vec<String>>, name: &str) -> bool {
    let s: Vec<char> = name.chars().collect();
    // a team board tool is also listed under its old name (`board_read` / `board_post`)
    let old: Option<Vec<char>> = name.strip_prefix("team_").filter(|o| o.starts_with("board_")).map(|o| o.chars().collect());
    tools.as_ref().is_none_or(|l| {
        l.iter().map(|p| p.chars().collect::<Vec<_>>()).any(|p| matches(&p, &s) || old.as_ref().is_some_and(|o| matches(&p, o)))
    })
}

/// Regression: helper files written before the board tools were renamed keep reading and posting on the board.
#[test]
fn p_helpers_01_old_board_names_still_grant_the_board() {
    let listing = |l: &[&str]| Agent { name: "h".into(), description: "d".into(), tools: Some(l.iter().map(|s| s.to_string()).collect()), prompt: "p".into() };
    let old = listing(&["web_fetch", "board_*", "subtask_*", "land"]);
    for name in ["team_board_read", "team_board_post"] {
        assert!(helper_may(&old, ToolClass::Board, name), "{name}");
    }
    assert!(helper_may(&listing(&["board_read"]), ToolClass::Board, "team_board_read"));
    assert!(!helper_may(&listing(&["board_read"]), ToolClass::Board, "team_board_post"));
    assert!(!helper_may(&old, ToolClass::GridAct, "board_post"), "the Grid's board_post stays refused");
}

/// The rule, written out: classes that change nothing outside the board; own tools that read; never the lead's.
fn model(tools: &Option<Vec<String>>, class: ToolClass, name: &str) -> bool {
    let class_ok = match class {
        ToolClass::Board | ToolClass::Skill | ToolClass::Research | ToolClass::GridRead => true,
        ToolClass::Own => ["my_state", "memory_recent", "goals_list", "reminders_list", "memory_search", "my_skills", "my_connectors"].contains(&name),
        _ => false,
    };
    class_ok && name != "assign" && name != "helper_run" && listed(tools, name)
}

/// P-HELPERS-01: `helper_may` is the rule for any file, class and name; never a Grid act, a connector, an owner
/// change, `assign` or `helper_run`; only what the file lists.
#[test]
fn p_helpers_01_helper_may() {
    let tools = prop::option::of(prop::collection::vec(prop::sample::select(PATTERNS.to_vec()).prop_map(String::from), 1..4));
    let name = prop_oneof![3 => prop::sample::select(NAMES.to_vec()).prop_map(String::from), 1 => "[a-z_*]{1,12}"];
    let seen = std::cell::Cell::new([0usize; 2]);
    runner("P-HELPERS-01 helper_may")
        .run(&(tools, 0..CLASSES.len(), name), |(tools, c, name)| {
            let agent = Agent { name: "h".into(), description: "d".into(), tools: tools.clone(), prompt: "p".into() };
            let class = CLASSES[c];
            let got = helper_may(&agent, class, &name);
            prop_assert_eq!(got, model(&tools, class, &name));
            if got {
                prop_assert!(!matches!(class, ToolClass::GridAct | ToolClass::Connector | ToolClass::BoardLead | ToolClass::RunHelper | ToolClass::Unknown));
                prop_assert!(name != RUN_TOOL && name != "assign");
                prop_assert!(class != ToolClass::Own || OWN_READS.contains(&name.as_str()));
            }
            let mut s = seen.get();
            s[usize::from(got)] += 1;
            seen.set(s);
            Ok(())
        })
        .unwrap();
    let s = seen.get();
    eprintln!("[P-HELPERS-01 helper_may] given {}, refused {}", s[1], s[0]);
    assert!(s[0] > 50 && s[1] > 50, "both answers must be reached: {s:?}");
}

// ── P-HELPERS-07 ────────────────────────────────────────────────────────────────

const POOL: [&str; 6] = ["researcher", "writer", "checker", "planner", "scout", "editor"];

#[derive(Debug, Clone)]
enum Op {
    Announce(usize),
    Assign(usize),
    Note(usize),
    Add(usize),
    Take(usize, u64),
    Finish(usize, u64),
    Land(usize, u64, bool),
}

/// Who: 0 the lead, 1.. a helper of the pool.
fn member(i: usize) -> Member {
    if i == 0 { Member::Lead } else { Member::Helper(POOL[(i - 1) % POOL.len()].into()) }
}

fn ops() -> impl Strategy<Value = Vec<Op>> {
    let who = 0usize..=POOL.len();
    let id = 1u64..25;
    let op = prop_oneof![
        who.clone().prop_map(Op::Announce),
        (0..POOL.len()).prop_map(Op::Assign),
        who.clone().prop_map(Op::Note),
        who.clone().prop_map(Op::Add),
        (who.clone(), id.clone()).prop_map(|(w, i)| Op::Take(w, i)),
        (who.clone(), id.clone()).prop_map(|(w, i)| Op::Finish(w, i)),
        (who, id, any::<bool>()).prop_map(|(w, i, p)| Op::Land(w, i, p)),
    ];
    prop::collection::vec(op, 1..40)
}

fn apply(board: &mut Board, op: &Op, text: &str) {
    let (by, kind) = match op {
        Op::Announce(w) => (member(*w), Kind::Announce),
        Op::Assign(h) => (Member::Lead, Kind::Assign { helper: POOL[*h].into() }),
        Op::Note(w) => (member(*w), Kind::Note),
        Op::Add(w) => (member(*w), Kind::Subtask),
        Op::Take(w, i) => (member(*w), Kind::Take { subtask: *i }),
        Op::Finish(w, i) => (member(*w), Kind::Finish { subtask: *i }),
        Op::Land(w, i, p) => (member(*w), Kind::Land { subtask: *i, passed: *p }),
    };
    let text = if matches!(kind, Kind::Take { .. }) { "" } else { text };
    let _ = board.write(by, kind, text);
}

fn team(mask: u8) -> Vec<String> {
    POOL.iter().enumerate().filter(|(i, _)| mask & (1 << i) != 0).map(|(_, n)| n.to_string()).collect()
}

/// P-HELPERS-07: a board written by one team reloads whole under any later team (helpers removed, renamed,
/// added): the same entries, the new team as its helpers, nothing new from a helper no longer on it, and P-BOARD-04
/// unchanged (under the same team it is the board saved). The old reload (`replay` against the new team) set such a
/// board aside.
#[test]
fn p_helpers_07_reload_under_a_changed_team() {
    let seen = std::cell::Cell::new([0usize; 2]);
    runner("P-HELPERS-07 reload")
        .run(&(any::<u8>(), any::<u8>(), ops()), |(before, after, ops)| {
            let (before, after) = (team(before), team(after));
            let mut board = Board::new(before.clone());
            for op in &ops {
                apply(&mut board, op, "x");
            }
            let entries: Vec<Entry> = board.entries().to_vec();
            prop_assert_eq!(Board::reload(before.clone(), &entries), Ok(board.clone()), "same team: the board saved");
            let reloaded = Board::reload(after.clone(), &entries);
            prop_assert!(reloaded.is_ok(), "{:?}", reloaded.err());
            let mut reloaded = reloaded.unwrap();
            prop_assert_eq!(reloaded.entries(), &entries[..]);
            prop_assert_eq!(reloaded.helpers(), &after[..]);
            let old_way = Board::replay(after.clone(), &entries).is_ok();
            let mut s = seen.get();
            s[usize::from(old_way)] += 1;
            seen.set(s);
            for gone in POOL.iter().filter(|n| !after.contains(&n.to_string())) {
                let len = reloaded.entries().len();
                let note = reloaded.write(Member::Helper(gone.to_string()), Kind::Note, "late").is_err();
                prop_assert!(note, "a removed helper wrote");
                let assign = Kind::Assign { helper: gone.to_string() };
                let assigned = reloaded.write(Member::Lead, assign, "late").is_err();
                prop_assert!(assigned, "work was assigned to a removed helper");
                prop_assert_eq!(reloaded.entries().len(), len);
            }
            Ok(())
        })
        .unwrap();
    let s = seen.get();
    eprintln!("[P-HELPERS-07 reload] boards the old reload would have set aside: {}, kept either way: {}", s[0], s[1]);
    assert!(s[0] > 50, "the generator must reach boards the old reload refused: {s:?}");
}

/// P-HELPERS-07: a history naming a helper that is not a valid helper name is refused whole (it was not written by
/// the rules).
#[test]
fn p_helpers_07_bad_names_refused() {
    runner("P-HELPERS-07 bad names")
        .run(&"[A-Z ./][a-zA-Z ./]{0,8}", |bad| {
            let entries = vec![Entry { seq: 1, by: Member::Helper(bad.clone()), kind: Kind::Note, text: "x".into() }];
            prop_assert!(Board::reload(vec![], &entries).is_err());
            let entries = vec![Entry { seq: 1, by: Member::Lead, kind: Kind::Assign { helper: bad }, text: "x".into() }];
            prop_assert!(Board::reload(vec![], &entries).is_err());
            Ok(())
        })
        .unwrap();
}

/// `render` as it was before (dropping the oldest line, one at a time, while the rest is over the cap): the loop
/// copied from the code this change replaced.
fn render_before(board: &Board) -> String {
    let mut lines: Vec<String> = board.entries().iter().map(line).collect();
    let mut dropped = 0;
    // the old loop summed every line's length again on each pass; the lengths are counted once here (same result)
    let mut sizes: Vec<usize> = lines.iter().map(|l| l.chars().count() + 1).collect();
    while !lines.is_empty() && sizes.iter().sum::<usize>() > VIEW_MAX {
        lines.remove(0);
        sizes.remove(0);
        dropped += 1;
    }
    let mut out = String::from("## Team board\n");
    if dropped > 0 {
        out += &format!("[… {dropped} older entries not shown]\n");
    }
    out += &lines.join("\n");
    out
}

fn line(e: &Entry) -> String {
    let what = match &e.kind {
        Kind::Announce => "announce".to_string(),
        Kind::Assign { helper } => format!("assign → {helper}"),
        Kind::Note => "note".into(),
        Kind::Subtask => format!("subtask #{}", e.seq),
        Kind::Take { subtask } => format!("took #{subtask}"),
        Kind::Finish { subtask } => format!("finished #{subtask}"),
        Kind::Land { subtask, passed } => format!("landed #{subtask} ({})", if *passed { "passed" } else { "failed" }),
    };
    format!("[{}] {} {}: {}", e.seq, e.by.label(), what, e.text)
}

/// P-HELPERS-07: the one-pass view is the view as it was: the newest lines within 6,000 characters, the rest
/// counted, on boards from one entry to 120 with texts up to 2,000 characters.
#[test]
fn p_helpers_07_render_unchanged() {
    let texts = prop::collection::vec(prop_oneof![6 => "[a-z ]{1,40}", 1 => "[a-z가-힣 ]{300,2000}"], 1..120);
    let seen = std::cell::Cell::new([0usize; 2]);
    runner("P-HELPERS-07 render")
        .run(&(texts, any::<u8>()), |(texts, mask)| {
            let mut board = Board::new(team(mask | 1));
            for (i, t) in texts.iter().enumerate() {
                let by = if i % 3 == 0 { Member::Lead } else { Member::Helper("researcher".into()) };
                let _ = board.write(by, Kind::Note, t);
            }
            let now = board.render();
            prop_assert_eq!(&now, &render_before(&board));
            let mut s = seen.get();
            s[usize::from(now.contains("older entries not shown"))] += 1;
            seen.set(s);
            Ok(())
        })
        .unwrap();
    let s = seen.get();
    eprintln!("[P-HELPERS-07 render] whole {}, cut {}", s[0], s[1]);
    assert!(s[0] > 50 && s[1] > 50, "{s:?}");
}

/// P-HELPERS-07: a long board renders in linear time (measured; the old loop summed every line again for each one
/// it dropped).
#[test]
fn p_helpers_07_long_board_renders_fast() {
    let mut board = Board::new(vec!["researcher".into()]);
    for i in 0..20_000 {
        let _ = board.write(Member::Lead, Kind::Note, &format!("note {i} {}", "x".repeat(100)));
    }
    let start = std::time::Instant::now();
    let view = board.render();
    let took = start.elapsed();
    eprintln!("[P-HELPERS-07 long board] 20,000 entries rendered in {took:?}");
    assert!(view.chars().count() <= VIEW_MAX + 60);
    assert!(view.contains("[20000] lead note: note 19999"));
    assert!(took < std::time::Duration::from_secs(2), "{took:?}");
}
