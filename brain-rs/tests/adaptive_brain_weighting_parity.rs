//! Cross-runtime conformance for P-BRAINWEIGHT-01..04.
use noesis_brain::activity_weighting::{support, MethodHistory, Receipt, Signal, Unit};
use proptest::prelude::*;
use proptest::strategy::ValueTree;
use proptest::test_runner::{Config, RngAlgorithm, TestRng, TestRunner};
use serde_json::{json, Value};
use std::{
    collections::BTreeMap,
    io::Write,
    path::Path,
    process::{Command, Stdio},
};

#[test]
#[ignore = "requires Python 3; runs in the paired activity-weighting CI job"]
fn both_runtimes_replay_identical_observations() {
    let seed = std::env::var("PBT_SEED")
        .ok()
        .and_then(|v| v.parse::<u64>().ok())
        .unwrap_or(1729);
    let cases = std::env::var("PBT_CASES")
        .ok()
        .and_then(|v| v.parse::<usize>().ok())
        .unwrap_or(1000);
    eprintln!("adaptive weighting Rust/Python parity: seed={seed} cases={cases}");
    let mut seed_bytes = [0; 32];
    seed_bytes[..8].copy_from_slice(&seed.to_le_bytes());
    let mut rng = TestRunner::new_with_rng(
        Config::default(),
        TestRng::from_seed(RngAlgorithm::ChaCha, &seed_bytes),
    );
    let events = prop::collection::vec((0u8..20, 0usize..3, 0usize..6, 0usize..3), 0..50);
    let observations = prop::collection::vec((0usize..4, 0u16..=10000, any::<u32>()), 0..8);
    let methods = [
        "act_move",
        "parcel_join",
        "parcel_leave",
        "review_plan",
        "physics_check",
        "local_note_save",
    ];
    let goals = ["g-a", "g-β", "g-서울"];
    let sources = ["grid", "ledger", "history-prior:reserved", ""];
    let outcomes = ["pending", "verified_success", "verified_failure"];
    let receipts = [
        Receipt::Pending,
        Receipt::VerifiedSuccess,
        Receipt::VerifiedFailure,
    ];
    let snapshot = |history: &MethodHistory, goal: &str, method: &str, raw: &[Signal]| {
        let signals = history.calibrated_signals(goal, method, raw);
        json!({
            "signals": signals.iter().map(|s|json!([s.source,s.value.units(),s.precision])).collect::<Vec<_>>(),
            "support": support(&signals).map(Unit::units),
            "score": history.strategy_score(goal, method, &signals).units(),
            "strategies": history.strategies().into_iter().map(|(name, value)|(name,value.units())).collect::<BTreeMap<_,_>>(),
            "associations": history.associations().map(|(goal_id,method,weight)|json!({"goal_id":goal_id,"method":method,"weight":weight.units()})).collect::<Vec<_>>(),
            "network": history.network().into_iter().map(|edge|json!({"from":edge.from,"to":edge.to,"count":edge.count,"weight":edge.weight.units()})).collect::<Vec<_>>()
        })
    };
    let mut input = Vec::new();
    let mut expected = Vec::new();
    for _ in 0..cases {
        let mut history = MethodHistory::default();
        let mut log = Vec::new();
        for (id, goal, method, outcome) in events.new_tree(&mut rng).unwrap().current() {
            let id = id.to_string();
            history.observe_for_goal(&id, goals[goal], methods[method], receipts[outcome]);
            log.push(json!([id, goals[goal], methods[method], outcomes[outcome]]));
        }
        let raw: Vec<_> = observations
            .new_tree(&mut rng)
            .unwrap()
            .current()
            .into_iter()
            .map(|(source, value, precision)| Signal {
                source: sources[source].into(),
                value: Unit::new(value).unwrap(),
                precision,
            })
            .collect();
        let goal = goals[(0usize..3).new_tree(&mut rng).unwrap().current()];
        let method = methods[(0usize..6).new_tree(&mut rng).unwrap().current()];
        input.push(json!({"events":log,"goal":goal,"method":method,"raw":raw.iter().map(|s|json!([s.source,s.value.units(),s.precision])).collect::<Vec<_>>() }));
        expected.push(snapshot(&history, goal, method, &raw));
    }
    let script = r#"
import json, sys
from noesis_brain.activity_weighting import MethodHistory, Receipt, Signal, support
results = []
for row in json.load(sys.stdin):
    history = MethodHistory()
    for identity, goal, method, receipt in row['events']:
        history.observe_for_goal(identity, goal, method, Receipt(receipt))
    goal, method = row['goal'], row['method']
    signals = history.calibrated_signals(goal, method, tuple(Signal(*s) for s in row['raw']))
    results.append(dict(signals=[[s.source,s.value,s.precision] for s in signals], support=support(signals),
        score=history.strategy_score(goal,method,signals), strategies=history.strategies(),
        associations=history.associations(), network=history.network()))
json.dump(results,sys.stdout)
"#;
    let module_path = Path::new(env!("CARGO_MANIFEST_DIR")).join("../brain/src");
    let python = std::env::var("NOESIS_PARITY_PYTHON").unwrap_or_else(|_| "python3".into());
    let mut child = Command::new(python)
        .args(["-B", "-c", script])
        .env("PYTHONPATH", module_path)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .expect("Python 3 is required for paired parity");
    child
        .stdin
        .take()
        .unwrap()
        .write_all(&serde_json::to_vec(&input).unwrap())
        .unwrap();
    let output = child.wait_with_output().unwrap();
    assert!(output.status.success());
    let actual: Vec<Value> = serde_json::from_slice(&output.stdout).unwrap();
    assert_eq!(actual.len(), expected.len());
    for (i, (actual, expected)) in actual.iter().zip(expected.iter()).enumerate() {
        assert_eq!(
            actual, expected,
            "seed={seed}, case={i}, input={}",
            input[i]
        );
    }
}
