//! Property tests for the team board and helpers (P-BOARD-01, P-BOARD-02, P-BOARD-03, P-BOARD-04, P-BOARD-05, P-AGENTS-01), generated inputs only.
//! The same IDs mark verification/tla/Board.tla and verification/lean/Verification/Board.lean; the store on disk
//! is server/tests/board_properties.rs.
//!
//! Seed: `PBT_SEED` repeats a run (it is printed either way). Cases: `PBT_CASES` (default 1000).

use noesis_brain::agents;
use noesis_brain::board::{Board, Kind, Member};
use proptest::prelude::*;
use proptest::test_runner::{Config, RngAlgorithm, TestRng, TestRunner};

fn runner(name: &str) -> TestRunner {
    let seed: u64 = std::env::var("PBT_SEED").ok().and_then(|s| s.parse().ok()).unwrap_or_else(rand_seed);
    let cases: u32 = std::env::var("PBT_CASES").ok().and_then(|s| s.parse().ok()).unwrap_or(1000);
    eprintln!("[{name}] PBT_SEED={seed} PBT_CASES={cases}");
    let mut bytes = [0u8; 32];
    bytes[..8].copy_from_slice(&seed.to_le_bytes());
    let config = Config { cases, failure_persistence: None, max_shrink_iters: 2000, ..Config::default() };
    TestRunner::new_with_rng(config, TestRng::from_seed(RngAlgorithm::ChaCha, &bytes))
}

fn rand_seed() -> u64 {
    use std::hash::{BuildHasher, Hasher};
    let mut h = std::collections::hash_map::RandomState::new().build_hasher();
    h.write_u64(std::process::id() as u64);
    h.finish()
}

const HELPERS: [&str; 4] = ["researcher", "writer", "checker", "planner"];

fn member() -> impl Strategy<Value = Member> {
    prop_oneof![
        1 => Just(Member::Lead),
        4 => prop::sample::select(HELPERS.to_vec()).prop_map(|h| Member::Helper(h.into())),
        1 => Just(Member::Helper("stranger".into())),
    ]
}

fn kind() -> impl Strategy<Value = Kind> {
    let id = 1u64..12;
    prop_oneof![
        1 => Just(Kind::Announce),
        1 => prop::sample::select(vec!["researcher", "writer", "nobody"]).prop_map(|h| Kind::Assign { helper: h.into() }),
        1 => Just(Kind::Note),
        3 => Just(Kind::Subtask),
        3 => id.clone().prop_map(|subtask| Kind::Take { subtask }),
        2 => id.clone().prop_map(|subtask| Kind::Finish { subtask }),
        2 => (id, any::<bool>()).prop_map(|(subtask, passed)| Kind::Land { subtask, passed }),
    ]
}

fn text() -> impl Strategy<Value = String> {
    prop_oneof![8 => "[a-z ]{1,20}", 1 => Just(String::new()), 1 => Just("x".repeat(2001))]
}

/// An independent statement of the rules, written from the spec's table, to compare with the board.
#[derive(Default)]
struct Model {
    seq: u64,
    subtasks: Vec<u64>,
    owner: std::collections::HashMap<u64, String>,
    finished: Vec<u64>,
    landed: Vec<u64>,
    announced: Vec<String>,
}

impl Model {
    fn allows(&self, by: &Member, kind: &Kind, text: &str) -> bool {
        let helper = match by { Member::Helper(h) if HELPERS.contains(&h.as_str()) => Some(h.as_str()), Member::Helper(_) => return false, Member::Lead => None };
        let n = text.chars().count();
        if !matches!(kind, Kind::Take { .. }) && (n == 0 || n > 2000) {
            return false;
        }
        match kind {
            Kind::Announce => helper.map_or(true, |h| !self.announced.iter().any(|a| a == h)),
            Kind::Assign { helper: to } => helper.is_none() && HELPERS.contains(&to.as_str()),
            Kind::Note | Kind::Subtask => true,
            Kind::Take { subtask } => helper.is_some() && self.subtasks.contains(subtask) && !self.owner.contains_key(subtask),
            Kind::Finish { subtask } => helper.is_some_and(|h| self.owner.get(subtask).map(|s| s.as_str()) == Some(h)) && !self.finished.contains(subtask),
            Kind::Land { subtask, .. } => helper.is_some_and(|h| self.owner.get(subtask).map(|s| s.as_str()) == Some(h))
                && self.finished.contains(subtask) && !self.landed.contains(subtask),
        }
    }

    fn apply(&mut self, by: &Member, kind: &Kind) {
        self.seq += 1;
        let h = match by { Member::Helper(h) => Some(h.clone()), Member::Lead => None };
        match kind {
            Kind::Subtask => self.subtasks.push(self.seq),
            Kind::Take { subtask } => { self.owner.insert(*subtask, h.unwrap()); }
            Kind::Finish { subtask } => self.finished.push(*subtask),
            Kind::Land { subtask, .. } => self.landed.push(*subtask),
            Kind::Announce => if let Some(h) = h { self.announced.push(h) },
            _ => {}
        }
    }
}

static REACHED: [std::sync::atomic::AtomicUsize; 3] =
    [std::sync::atomic::AtomicUsize::new(0), std::sync::atomic::AtomicUsize::new(0), std::sync::atomic::AtomicUsize::new(0)];

#[test]
fn p_board_01_to_05_against_the_rules() {
    // Each step names a member (or "the owner of the target subtask"), an action and a target subtask by
    // index into the subtasks written so far, so runs reach takes, finishes and landings, not just refusals.
    let who = prop_oneof![1 => Just(None), 5 => member().prop_map(Some)];
    let ops = prop::collection::vec((who, kind(), any::<u8>(), text()), 1..60);
    runner("p_board").run(&ops, |ops| {
        let mut b = Board::new(HELPERS.iter().map(|h| h.to_string()).collect());
        let mut m = Model::default();
        for (who, kind, idx, text) in &ops {
            let target = if m.subtasks.is_empty() { 1 } else { m.subtasks[*idx as usize % m.subtasks.len()] };
            let kind = match kind {
                Kind::Take { .. } => Kind::Take { subtask: target },
                Kind::Finish { .. } => Kind::Finish { subtask: target },
                Kind::Land { passed, .. } => Kind::Land { subtask: target, passed: *passed },
                k => k.clone(),
            };
            let by = match who {
                Some(m) => m.clone(),
                None => m.owner.get(&target).map(|h| Member::Helper(h.clone())).unwrap_or(Member::Lead),
            };
            let (by, kind) = (&by, &kind);
            let before: Vec<_> = b.entries().to_vec();
            let allowed = m.allows(by, kind, text);
            let got = b.write(by.clone(), kind.clone(), text).map(|e| e.seq);
            // P-BOARD-01/02/03/05: accepted exactly when the rules allow it
            prop_assert_eq!(got.is_ok(), allowed, "{:?} {:?} {:?}", by, kind, text.len());
            // P-BOARD-04: nothing earlier changes; seq goes up by one
            prop_assert_eq!(&b.entries()[..before.len()], &before[..]);
            if allowed {
                let slot = match kind { Kind::Take { .. } => Some(0), Kind::Finish { .. } => Some(1), Kind::Land { .. } => Some(2), _ => None };
                if let Some(i) = slot { REACHED[i].fetch_add(1, std::sync::atomic::Ordering::Relaxed); }
                m.apply(by, kind);
                prop_assert_eq!(got.unwrap(), m.seq);
            }
        }
        // P-BOARD-02: one owner per subtask, never changed
        for (id, who) in &m.owner {
            prop_assert_eq!(b.owner(*id), Some(who.as_str()));
            prop_assert_eq!(b.entries().iter().filter(|e| e.kind == Kind::Take { subtask: *id }).count(), 1);
        }
        // P-BOARD-03: nothing lands twice
        for id in 1..12u64 {
            let lands = b.entries().iter().filter(|e| matches!(e.kind, Kind::Land { subtask, .. } if subtask == id)).count();
            prop_assert!(lands <= 1, "subtask lands at most once");
        }
        // P-BOARD-04: replaying what was written gives the same board
        prop_assert_eq!(Board::replay(b.helpers().to_vec(), b.entries()).unwrap(), b.clone());
        prop_assert!(b.render().chars().count() <= noesis_brain::board::VIEW_MAX + 60);
        Ok(())
    }).unwrap();
    let r: Vec<usize> = REACHED.iter().map(|a| a.load(std::sync::atomic::Ordering::Relaxed)).collect();
    eprintln!("[p_board] accepted takes {}, finishes {}, landings {}", r[0], r[1], r[2]);
    let cases: usize = std::env::var("PBT_CASES").ok().and_then(|s| s.parse().ok()).unwrap_or(1000);
    let need = (cases / 50).max(3);
    assert!(r.iter().all(|n| *n >= need), "the generated runs must reach takes, finishes and landings (≥ {need} each)");
}

#[test]
fn p_agents_01_valid_whole_or_skipped() {
    let field = prop::option::of("[a-z ,*_-]{0,20}");
    runner("p_agents").run(&("[a-z][a-z0-9-]{0,8}|Bad|x y", "[a-z][a-z0-9-]{0,8}", field.clone(), field, "[a-z \n]{0,20}"),
        |(stem, name, desc, tools, body)| {
        let mut text = format!("---\nname: {name}\n");
        if let Some(d) = &desc { text += &format!("description: {d}\n"); }
        if let Some(t) = &tools { text += &format!("tools: {t}\n"); }
        text += &format!("---\n{body}");
        let got = agents::parse_agent(&text, &stem);
        let d = desc.as_deref().map(|d| noesis_brain::pytext::strip(d)).unwrap_or("");
        let tools_ok = tools.as_deref().map_or(true, |t| t.split(',').any(|x| !noesis_brain::pytext::strip(x).is_empty()));
        let want = name == stem && agents::valid_name(&name) && !d.is_empty() && tools_ok && !noesis_brain::pytext::strip(&body).is_empty();
        prop_assert_eq!(got.is_some(), want);
        Ok(())
    }).unwrap();
    // at most four, unique, sorted
    let mk = |n: &str| agents::Agent { name: n.into(), description: "d".into(), tools: None, prompt: "p".into() };
    let chosen = agents::choose(vec![mk("e"), mk("a"), mk("c"), mk("a"), mk("b"), mk("d")]);
    assert_eq!(chosen.iter().map(|a| a.name.as_str()).collect::<Vec<_>>(), vec!["a", "b", "c", "d"]);
    // assign is never a helper's tool
    assert!(!agents::may_use(&mk("a"), "assign"));
}
