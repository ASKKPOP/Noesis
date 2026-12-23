use noesis_brain::activity_weighting::*;
use proptest::prelude::*;
use proptest::test_runner::{Config, RngAlgorithm, TestRng, TestRunner};
use std::collections::{BTreeMap, BTreeSet};

fn runner(label: &str) -> TestRunner {
    let seed: u64 = std::env::var("PBT_SEED")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(1729);
    let cases = std::env::var("PBT_CASES")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(1000);
    eprintln!("{label}: seed={seed} cases={cases}");
    let mut bytes = [0; 32];
    bytes[..8].copy_from_slice(&seed.to_le_bytes());
    TestRunner::new_with_rng(
        Config {
            cases,
            failure_persistence: None,
            ..Config::default()
        },
        TestRng::from_seed(RngAlgorithm::ChaCha, &bytes),
    )
}
fn signal(source: &str, value: u16, precision: u32) -> Signal {
    Signal {
        source: source.into(),
        value: Unit::new(value).unwrap(),
        precision,
    }
}
fn target(success: bool) -> Receipt {
    if success {
        Receipt::VerifiedSuccess
    } else {
        Receipt::VerifiedFailure
    }
}

#[test]
fn p_brainweight_01_precision() {
    runner("P-BRAINWEIGHT-01")
        .run(
            &(
                0u16..=10000,
                1u32..=u32::MAX,
                prop::collection::vec(any::<bool>(), 0..16),
            ),
            |(value, precision, outcomes)| {
                let mut history = MethodHistory::default();
                for (i, outcome) in outcomes.iter().enumerate() {
                    history.observe_for_goal(&i.to_string(), "g", "act_move", target(*outcome));
                }
                let raw = vec![signal("sensor", value, precision)];
                let calibrated = history.calibrated_signals("g", "act_move", &raw);
                let estimate = history.estimate("act_move").units();
                let weight = precision.saturating_mul(1 + u32::from(estimate) / 2500);
                let prior_weight = 1 + outcomes.len().min(4) as u32;
                let prior = history.association("g", "act_move").units();
                let expected = (u128::from(value) * u128::from(weight)
                    + u128::from(prior) * u128::from(prior_weight))
                    / (u128::from(weight) + u128::from(prior_weight));
                prop_assert_eq!(support(&calibrated).unwrap().units(), expected as u16);
                let repeated = vec![raw[0].clone(), raw[0].clone()];
                prop_assert_eq!(
                    support(&history.calibrated_signals("g", "act_move", &repeated)),
                    support(&calibrated)
                );
                for invalid in [
                    vec![],
                    vec![signal("", value, precision)],
                    vec![signal("sensor", value, 0)],
                    vec![
                        signal("sensor", value, precision),
                        signal("sensor", value, 0),
                    ],
                    vec![signal("history-prior:g:act_move", value, precision)],
                ] {
                    prop_assert_eq!(
                        support(&history.calibrated_signals("g", "act_move", &invalid)),
                        None
                    );
                }
                Ok(())
            },
        )
        .unwrap();
}

#[test]
fn p_brainweight_02_uncertainty() {
    runner("P-BRAINWEIGHT-02")
        .run(
            &(
                0u16..=10000,
                0u16..=10000,
                prop::collection::vec(any::<bool>(), 0..24),
            ),
            |(a, b, outcomes)| {
                let mut history = MethodHistory::default();
                for (i, outcome) in outcomes.iter().enumerate() {
                    history.observe_for_goal(
                        &i.to_string(),
                        "g",
                        if i % 2 == 0 {
                            "act_move"
                        } else {
                            "review_plan"
                        },
                        target(*outcome),
                    );
                }
                let low = vec![signal("sensor", a.min(b), 1)];
                let high = vec![signal("sensor", a.max(b), 1)];
                let habitual_low = history.strategy_score("g", "act_move", &low);
                let habitual_high = history.strategy_score("g", "act_move", &high);
                let deliberate_low = history.strategy_score("g", "review_plan", &low);
                let deliberate_high = history.strategy_score("g", "review_plan", &high);
                prop_assert!(habitual_low <= habitual_high);
                prop_assert!(deliberate_low >= deliberate_high);
                prop_assert_eq!(history.strategy_score("g", "act_move", &[]), Unit::ZERO);
                prop_assert!(habitual_high <= Unit::ONE && deliberate_low <= Unit::ONE);
                for (method, scored) in [
                    ("act_move", habitual_high),
                    ("review_plan", deliberate_high),
                ] {
                    let candidate = Candidate {
                        id: method.into(),
                        goal_id: "g".into(),
                        priority: Unit::ONE,
                        relevance: Unit::ONE,
                        signals: high.clone(),
                        method_success: scored,
                        strategy_input: None,
                        eligible_wait: 0,
                        deadline_tick: None,
                        resources: Vec::new(),
                        eligibility: Eligibility {
                            authorized: false,
                            dependencies_ready: true,
                            cooldown_ready: true,
                            commitments_clear: true,
                            safe_information: true,
                        },
                    };
                    let result = compare(Turn::default(), &[candidate]);
                    prop_assert_eq!(result.assessments[0].result, Err(BlockReason::Unauthorized));
                    prop_assert!(result.chosen.is_none());
                }
                Ok(())
            },
        )
        .unwrap();
}

#[test]
fn p_brainweight_03_and_04_unique_learning_and_graph() {
    fn expected_step(old: u16, target: u16) -> u16 {
        let distance = old.abs_diff(target);
        if old < target {
            old + distance.div_ceil(10)
        } else {
            old - distance.div_ceil(10)
        }
    }
    runner("P-BRAINWEIGHT-03 P-BRAINWEIGHT-04")
        .run(
            &prop::collection::vec(
                (0u8..14, any::<bool>(), any::<bool>(), 0u8..3, 0u8..3),
                1..64,
            ),
            |events| {
                let mut history = MethodHistory::default();
                let mut seen = BTreeSet::new();
                let mut expected_associations = BTreeMap::<(String, &str), u16>::new();
                let mut expected_methods = BTreeMap::<&str, u16>::new();
                let mut expected_strategies = BTreeMap::<&str, u16>::new();
                let mut expected_edges = BTreeMap::<(String, String), u64>::new();
                for (id, pending, success, goal, method) in events {
                    let goal = format!("g{goal}");
                    let method = ["act_move", "review_plan", "physics_check"][usize::from(method)];
                    let before = history.clone();
                    let receipt = if pending {
                        Receipt::Pending
                    } else {
                        target(success)
                    };
                    let update = history.observe_for_goal(&id.to_string(), &goal, method, receipt);
                    if pending || !seen.insert(id) {
                        prop_assert_eq!(history.clone(), before);
                        prop_assert_ne!(update, Update::Applied);
                    } else {
                        prop_assert_eq!(update, Update::Applied);
                        let style = if method == "act_move" {
                            "habitual"
                        } else {
                            "deliberate"
                        };
                        let outcome = if success { 10000 } else { 0 };
                        for ((other_goal, other_method), weight) in &mut expected_associations {
                            if *other_goal == goal && *other_method != method {
                                *weight = expected_step(*weight, 5000);
                            }
                        }
                        let association = expected_associations
                            .entry((goal.clone(), method))
                            .or_insert(5000);
                        *association = expected_step(*association, outcome);
                        let method_weight = expected_methods.entry(method).or_insert(5000);
                        *method_weight = expected_step(*method_weight, outcome);
                        let strategy_weight = expected_strategies.entry(style).or_insert(5000);
                        *strategy_weight = expected_step(*strategy_weight, outcome);
                        let nodes = [
                            format!("goal:{goal}"),
                            format!("strategy:{style}"),
                            format!("method:{method}"),
                            format!("outcome:{}", if success { "success" } else { "failure" }),
                        ];
                        for pair in nodes.windows(2) {
                            *expected_edges
                                .entry((pair[0].clone(), pair[1].clone()))
                                .or_default() += 1;
                        }
                    }
                    for ((goal, method), weight) in &expected_associations {
                        prop_assert_eq!(history.association(goal, method).units(), *weight);
                    }
                    for (method, weight) in &expected_methods {
                        prop_assert_eq!(history.estimate(method).units(), *weight);
                    }
                    for (style, weight) in &expected_strategies {
                        prop_assert_eq!(history.strategy_estimate(style).units(), *weight);
                    }
                    let network = history.network();
                    prop_assert_eq!(network.len(), expected_edges.len());
                    prop_assert_eq!(
                        network.iter().map(|e| e.count).sum::<u64>(),
                        3 * seen.len() as u64
                    );
                    for edge in &network {
                        prop_assert_eq!(
                            expected_edges.get(&(edge.from.clone(), edge.to.clone())),
                            Some(&edge.count)
                        );
                        let total: u64 = network
                            .iter()
                            .filter(|e| e.from == edge.from)
                            .map(|e| e.count)
                            .sum();
                        prop_assert_eq!(u64::from(edge.weight.units()), 10000 * edge.count / total);
                    }
                }
                Ok(())
            },
        )
        .unwrap();
}

// Seed 1729 minimized counterexample after intentionally applying association
// decay to the selected method rather than alternatives.
#[test]
fn successive_verified_failures_do_not_decay_active_association() {
    let mut history = MethodHistory::default();
    for id in ["0", "1"] {
        assert_eq!(
            history.observe_for_goal(id, "g1", "act_move", Receipt::VerifiedFailure),
            Update::Applied
        );
    }
    assert_eq!(history.association("g1", "act_move").units(), 4050);
}
