use noesis_brain::activity_weighting::*;
use proptest::prelude::*;
use proptest::test_runner::{Config, RngAlgorithm, TestRng, TestRunner};
use std::collections::BTreeMap;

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

fn unit(value: u16) -> Unit {
    Unit::new(value).unwrap()
}
fn signal(source: &str, value: u16, precision: u32) -> Signal {
    Signal {
        source: source.into(),
        value: unit(value),
        precision,
    }
}
fn candidate(id: &str, priority: u16, wait: u64) -> Candidate {
    Candidate {
        id: id.into(),
        goal_id: format!("goal-{id}"),
        priority: unit(priority),
        relevance: Unit::ONE,
        signals: vec![signal("prior", 5000, 1)],
        method_success: Unit::NEUTRAL,
        eligible_wait: wait,
        deadline_tick: None,
        resources: vec![],
        eligibility: Eligibility {
            authorized: true,
            dependencies_ready: true,
            cooldown_ready: true,
            commitments_clear: true,
            safe_information: false,
        },
    }
}

#[test]
fn p_actweight_01_eligibility_precedes_score() {
    runner("P-ACTWEIGHT-01")
        .run(
            &(
                0u16..=10000,
                0u16..=10000,
                0u16..=10000,
                0u32..5,
                0u64..200,
                0u64..200,
                0u64..100,
                0u64..1000,
                0u16..512,
            ),
            |(priority, relevance, estimate, precision, required, remaining, wait, tick, flags)| {
                let mut plan = candidate("one", priority, wait);
                plan.relevance = unit(relevance);
                plan.method_success = unit(estimate);
                plan.signals = vec![signal("obs", 7000, precision)];
                plan.resources = vec![Resource {
                    required,
                    remaining,
                }];
                plan.deadline_tick = Some(if flags & 128 != 0 { tick } else { tick + 20 });
                plan.eligibility = Eligibility {
                    authorized: flags & 1 == 0,
                    dependencies_ready: flags & 2 == 0,
                    cooldown_ready: flags & 4 == 0,
                    commitments_clear: flags & 8 == 0,
                    safe_information: flags & 256 != 0,
                };
                let turn = Turn {
                    paused: flags & 16 != 0,
                    foreground_busy: flags & 32 != 0,
                    mandatory_busy: flags & 64 != 0,
                    tick,
                    completed_discretionary_slots: 0,
                };
                let result = compare(turn, &[plan]);
                let possible = flags & 255 == 0
                    && required <= remaining
                    && (precision > 0 || flags & 256 != 0);
                prop_assert_eq!(result.assessments[0].result.is_ok(), possible);
                if let Ok(c) = result.assessments[0].result {
                    prop_assert!((-100_000..=1_000_000).contains(&c.score()));
                    let cost = if required == 0 {
                        0
                    } else {
                        required * 10000 / remaining
                    };
                    let fit = u64::from(priority) * u64::from(relevance) / 10000;
                    let ev = if precision > 0 { 7000 } else { 0 };
                    let expected = 35 * fit as i32
                        + 25 * ev
                        + 20 * 8000
                        + 10 * i32::from(estimate)
                        + 10 * (wait.min(100) * 100) as i32
                        - 10 * cost as i32;
                    prop_assert_eq!(c.score(), expected);
                    prop_assert_eq!(result.chosen.is_some(), expected > 0);
                } else {
                    prop_assert!(result.chosen.is_none());
                }
                Ok(())
            },
        )
        .unwrap();
}

#[test]
fn p_actweight_02_fair_order_and_pure_preview() {
    runner("P-ACTWEIGHT-02")
        .run(
            &(
                prop::collection::vec((0u16..=10000, 0u64..500, any::<bool>()), 0..12),
                0u64..1000,
            ),
            |(rows, slots)| {
                let plans: Vec<_> = rows
                    .iter()
                    .enumerate()
                    .map(|(i, (priority, wait, allowed))| {
                        let mut p = candidate(&format!("p{i:02}"), *priority, *wait);
                        p.eligibility.authorized = *allowed;
                        p
                    })
                    .collect();
                let turn = Turn {
                    completed_discretionary_slots: slots,
                    ..Turn::default()
                };
                let result = compare(turn, &plans);
                let mut available: Vec<_> = rows
                    .iter()
                    .enumerate()
                    .filter(|(_, r)| r.2)
                    .map(|(i, (p, w, _))| {
                        (
                            format!("p{i:02}"),
                            35 * i32::from(*p) + 175000 + 1000 * (*w.min(&100)) as i32,
                            *w,
                        )
                    })
                    .collect();
                available.sort_by(|a, b| b.1.cmp(&a.1).then(b.2.cmp(&a.2)).then(a.0.cmp(&b.0)));
                let reserved = slots % 10 == 9 && !available.is_empty();
                let expected = if reserved {
                    available
                        .iter()
                        .min_by(|a, b| b.2.cmp(&a.2).then(a.0.cmp(&b.0)))
                } else {
                    available.first()
                };
                prop_assert_eq!(result.chosen.as_ref(), expected.map(|v| &v.0));
                prop_assert_eq!(result.reserved_turn, reserved);
                prop_assert_eq!(
                    result.strongest_alternative.as_ref(),
                    available
                        .iter()
                        .find(|v| expected.is_none_or(|e| e.0 != v.0))
                        .map(|v| &v.0)
                );
                let mut reversed = plans.clone();
                reversed.reverse();
                prop_assert_eq!(compare(turn, &reversed), result);
                if let Some(first) = plans.first() {
                    let duplicate = compare(turn, &[first.clone(), first.clone()]);
                    prop_assert!(duplicate.chosen.is_none());
                }
                Ok(())
            },
        )
        .unwrap();
}

#[test]
fn p_actweight_03_precision_deduplicates() {
    runner("P-ACTWEIGHT-03")
        .run(
            &(
                0u16..=10000,
                0u16..=10000,
                any::<u32>(),
                any::<u32>(),
                0usize..12,
            ),
            |(a, b, p, q, copies)| {
                let unique = vec![signal("a", a, p), signal("b", b, q)];
                let mut replay = unique.clone();
                replay.extend(std::iter::repeat_n(unique[0].clone(), copies));
                let den = u64::from(p) + u64::from(q);
                let expected = (u64::from(a) * u64::from(p) + u64::from(b) * u64::from(q))
                    .checked_div(den)
                    .map(|value| unit(value as u16));
                prop_assert_eq!(support(&replay), expected);
                replay.push(signal("a", if a == 10000 { 9999 } else { a + 1 }, p));
                prop_assert_eq!(support(&replay), None);
                prop_assert_eq!(support(&[signal("z", a, 0)]), None);
                Ok(())
            },
        )
        .unwrap();
}

#[test]
fn p_actweight_04_verified_receipts_and_decay() {
    runner("P-ACTWEIGHT-04")
        .run(
            &prop::collection::vec((0u8..8, 0u8..3, 0u8..4), 1..50),
            |ops| {
                let mut history = MethodHistory::default();
                let mut receipts = BTreeMap::new();
                let mut estimates = BTreeMap::new();
                for (id, method, kind) in ops {
                    let method = method.to_string();
                    let id = id.to_string();
                    let before = history.estimate(&method).units();
                    let old = *estimates.get(&method).unwrap_or(&5000u16);
                    prop_assert_eq!(before, old);
                    if kind == 3 {
                        let value = history.decay(&method).units();
                        prop_assert!(value.abs_diff(5000) <= old.abs_diff(5000));
                        estimates.insert(method.clone(), value);
                    } else {
                        let receipt = match kind {
                            0 => Receipt::Pending,
                            1 => Receipt::VerifiedSuccess,
                            _ => Receipt::VerifiedFailure,
                        };
                        let expected = if let Some(previous) = receipts.get(&id) {
                            if previous == &(method.clone(), receipt) {
                                Update::Duplicate
                            } else {
                                Update::Conflict
                            }
                        } else if receipt == Receipt::Pending {
                            Update::Pending
                        } else {
                            receipts.insert(id.clone(), (method.clone(), receipt));
                            Update::Applied
                        };
                        prop_assert_eq!(history.observe(&id, &method, receipt), expected);
                        let next = history.estimate(&method).units();
                        if expected != Update::Applied {
                            prop_assert_eq!(next, old);
                        } else {
                            let target: u16 = if receipt == Receipt::VerifiedSuccess {
                                10000
                            } else {
                                0
                            };
                            prop_assert!(
                                next.abs_diff(target) < old.abs_diff(target) || old == target
                            );
                            prop_assert_eq!(next.abs_diff(old), old.abs_diff(target).div_ceil(10));
                        }
                        estimates.insert(method.clone(), next);
                        prop_assert!(next <= 10000);
                    }
                }
                Ok(())
            },
        )
        .unwrap();
}

#[test]
fn report_replay_clear_noisy_pause_and_tenth_slot() {
    // Minimized unauthorized safe-probe mutation counterexample.
    let mut denied = candidate("denied", 0, 0);
    denied.relevance = Unit::ZERO;
    denied.method_success = Unit::ZERO;
    denied.signals.clear();
    denied.eligibility.authorized = false;
    denied.eligibility.safe_information = true;
    denied.deadline_tick = Some(20);
    assert_eq!(
        compare(Turn::default(), &[denied]).assessments[0].result,
        Err(BlockReason::Unauthorized)
    );
    let mut route = candidate("route", 10000, 40);
    route.goal_id = "g7".into();
    route.signals = vec![signal("observation", 10000, 3), signal("prior", 2000, 1)];
    route.method_success = unit(7000);
    route.deadline_tick = Some(480);
    route.resources = vec![Resource {
        required: 1,
        remaining: 5,
    }];
    let mut ask = candidate("ask", 10000, 60);
    ask.goal_id = "g7".into();
    ask.relevance = unit(8000);
    ask.signals = vec![signal("observation", 10000, 1), signal("prior", 6000, 1)];
    ask.method_success = unit(8000);
    ask.deadline_tick = Some(490);
    ask.resources = vec![Resource {
        required: 2,
        remaining: 5,
    }];
    let turn = Turn {
        tick: 460,
        ..Turn::default()
    };
    let clear = compare(turn, &[route.clone(), ask.clone()]);
    assert_eq!(clear.chosen.as_deref(), Some("route"));
    assert_eq!(
        clear
            .assessments
            .iter()
            .map(|a| a.result.unwrap().score())
            .collect::<Vec<_>>(),
        vec![720000, 800000]
    );
    route.signals[0].precision = 1;
    route.signals[1].precision = 3;
    let noisy = compare(turn, &[route.clone(), ask.clone()]);
    assert_eq!(noisy.chosen.as_deref(), Some("ask"));
    assert_eq!(
        noisy
            .assessments
            .iter()
            .map(|a| a.result.unwrap().score())
            .collect::<Vec<_>>(),
        vec![720000, 700000]
    );
    assert_eq!(
        compare(
            Turn {
                paused: true,
                ..turn
            },
            &[route.clone(), ask.clone()]
        )
        .chosen,
        None
    );
    let high = candidate("high", 10000, 1);
    let old = candidate("old", 1000, 90);
    assert_eq!(
        compare(
            Turn {
                completed_discretionary_slots: 9,
                ..turn
            },
            &[high, old]
        )
        .chosen
        .as_deref(),
        Some("old")
    );
}
