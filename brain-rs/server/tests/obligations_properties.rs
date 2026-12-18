//! P-GOALDUE-01 and P-GOALDUE-02. Exercise the real typed selector on JSON in the
//! actual Grid route shapes, with transport provenance and explicitly supplied caps.
use noesis_brain_server::obligations::{
    select_obligation, Amount, AuthenticatedResponse, Candidate, DueMethod, InvalidSnapshot,
    Responses, SpendLimits,
};
use proptest::prelude::*;
use proptest::test_runner::{Config, RngAlgorithm, TestRng, TestRunner};
use serde_json::{json, Value};

const ME: &str = "did:civic:noesis:genesis:nous:owner";
const OTHER: &str = "did:civic:noesis:genesis:nous:other";

fn runner(name: &str) -> TestRunner {
    let seed = std::env::var("PBT_SEED")
        .ok()
        .and_then(|s| s.parse::<u64>().ok())
        .unwrap_or(9171);
    let cases = std::env::var("PBT_CASES")
        .ok()
        .and_then(|s| s.parse().ok())
        .unwrap_or(10_000);
    eprintln!("[{name}] PBT_SEED={seed} PBT_CASES={cases}");
    let mut bytes = [0; 32];
    bytes[..8].copy_from_slice(&seed.to_le_bytes());
    let config = Config {
        cases,
        failure_persistence: None,
        ..Config::default()
    };
    TestRunner::new_with_rng(config, TestRng::from_seed(RngAlgorithm::ChaCha, &bytes))
}

fn amount(n: u128) -> Amount {
    Amount::from_decimal(&n.to_string()).unwrap()
}

fn limits(
    wei: Option<u128>,
    labor: Option<u128>,
    iou: Option<u128>,
    prefer_wei: bool,
) -> SpendLimits {
    SpendLimits {
        due_wei: wei.map(amount),
        due_labor: labor.map(amount),
        iou_wei: iou.map(amount),
        preferred_due_method: if prefer_wei {
            DueMethod::Wei
        } else {
            DueMethod::Labor
        },
    }
}

fn uuid(n: usize) -> String {
    format!("823b1e76-1830-487b-8cdd-{n:012x}")
}
fn iou_id(n: usize) -> String {
    format!("iou:{}", n + 1)
}

fn due(n: usize, tick: u64, wei: u128, labor: u128, status: u8) -> Value {
    json!({
        "due_id":uuid(n), "period":format!("p{n}"), "amount_wei":wei.to_string(),
        "amount_credit":labor.to_string(), "due_tick":tick.to_string(),
        "status":(["assessed","paid","delinquent"][status as usize]),
        "paid_in": if status == 1 { Some("wei") } else { None }
    })
}

fn iou(n: usize, tick: u64, wei: u64) -> Value {
    json!({"iou_id":iou_id(n), "created_tick":tick, "amount_wei":wei, "counterparty_civic_did":OTHER})
}

struct Snapshot {
    account: String,
    credit: String,
    dues: String,
    ious: String,
}
impl Snapshot {
    fn new(
        wei: u128,
        labor: u128,
        dues: Vec<Value>,
        owe: Vec<Value>,
        owed: Vec<Value>,
        denied: bool,
    ) -> Self {
        Self {
            account: json!({"civic_did":ME,"balance_wei":wei.to_string()}).to_string(),
            credit: json!({"civic_did":ME,"credit_balance":labor.to_string()}).to_string(),
            dues: json!({"count":dues.len(),"dues":dues,"standing":if denied { "denied" } else { "met" }}).to_string(),
            ious: json!({"i_owe":owe,"owed_to_me":owed}).to_string(),
        }
    }
    fn responses(&self) -> Responses<'_> {
        fn response(body: &str) -> AuthenticatedResponse<'_> {
            AuthenticatedResponse {
                civic_did: ME,
                status: 200,
                body,
            }
        }
        Responses {
            account: response(&self.account),
            credit: response(&self.credit),
            dues: response(&self.dues),
            ious: response(&self.ious),
        }
    }
    fn select(&self, caps: &SpendLimits) -> Result<Option<Candidate>, InvalidSnapshot> {
        select_obligation(ME, self.responses(), caps)
    }
}

#[test]
fn p_goaldue_01_malformed_or_foreign_snapshot_refuses_even_valid_candidate() {
    runner("P-GOALDUE-01 invalid snapshot")
        .run(&(1u64..1_000_000, 0u64..100, 0u8..30), |(n, tick, case)| {
            let mut first = due(1, tick, n as u128, n as u128, 0);
            let valid = due(2, tick + 1, 1, 1, 0);
            let mut debt = iou(1, tick, n);
            let mut owed = vec![];
            let mut due_duplicate = vec![];
            match case {
                0 => first["due_id"] = json!(format!("../{n}")),
                1 => first["amount_wei"] = json!(format!("+{n}")),
                2 => first["amount_credit"] = json!(true),
                3 => first["status"] = json!("pending"),
                4 => first["paid_in"] = json!("labor"),
                5 => debt["iou_id"] = json!(format!("iou:{n}/pay")),
                6 => debt["amount_wei"] = json!(0),
                7 => debt["counterparty_civic_did"] = json!(ME),
                8 => due_duplicate.push(first.clone()),
                9 => owed.push(debt.clone()),
                10 => first["due_tick"] = json!(-1),
                11 => debt["amount_wei"] = json!(9_007_199_254_740_992u64),
                12 => first["civic_did"] = json!(OTHER),
                13 => debt["amount_wei"] = json!(format!("{n}.0")),
                14 => first["amount_wei"] = json!("9".repeat(66)),
                21 => first["amount_wei"] = json!(0),
                22 => debt["amount_wei"] = json!(n as f64 + 0.5),
                23 => first["amount_credit"] = json!(format!("-{}", n)),
                24 => first["due_id"] = json!(uuid(1).to_ascii_uppercase()),
                25 => debt["iou_id"] = json!(format!("iou:{n:013}")),
                _ => {}
            }
            let mut rows = vec![first, valid];
            rows.extend(due_duplicate);
            let mut debts = vec![debt.clone()];
            if case == 26 {
                debts.push(debt);
            }
            let mut snapshot = Snapshot::new(n as u128, n as u128, rows, debts, owed, false);
            if case == 15 {
                snapshot.account = snapshot.account.replace(ME, OTHER);
            }
            if case == 16 {
                snapshot.credit = snapshot.credit.replace(ME, OTHER);
            }
            if case == 17 {
                snapshot.dues = snapshot
                    .dues
                    .replacen("\"count\":", "\"count\":2,\"count\":", 1);
            }
            if case == 18 {
                snapshot.ious = snapshot
                    .ious
                    .replacen("\"i_owe\":", "\"i_owe\":[],\"i_owe\":", 1);
            }
            let mut responses = snapshot.responses();
            if case == 19 {
                responses.dues.civic_did = OTHER;
            }
            if case == 20 {
                responses.ious.status = 403;
            }
            if case == 27 {
                responses.ious.civic_did = OTHER;
            }
            if case == 28 {
                responses.account.civic_did = OTHER;
            }
            if case == 29 {
                responses.credit.civic_did = OTHER;
            }
            let caps = limits(Some(n as u128), Some(n as u128), Some(n as u128), true);
            prop_assert!(
                select_obligation(ME, responses, &caps).is_err(),
                "accepted invalid case {case}"
            );
            Ok(())
        })
        .unwrap();
}

#[test]
fn p_goaldue_01_amounts_are_whole_exact_and_bounded() {
    runner("P-GOALDUE-01 strict decimal")
        .run(&(any::<u128>(), 1usize..70, 0u8..9), |(n, width, kind)| {
            let raw = format!("{:0>width$}", n.to_string());
            let text = match kind {
                0 => format!(" {raw}"),
                1 => format!("{raw} "),
                2 => format!("+{raw}"),
                3 => format!("-{raw}"),
                4 => format!("{raw}.0"),
                5 => format!("{raw}e1"),
                6 => format!("{raw}_0"),
                7 => format!("{raw}０"),
                _ => raw,
            };
            let parsed = Amount::from_decimal(&text);
            if kind == 8 && text.len() <= 65 {
                prop_assert_eq!(parsed.unwrap().decimal(), n.to_string());
            } else {
                prop_assert!(parsed.is_none());
            }
            Ok(())
        })
        .unwrap();
}

#[test]
fn p_goaldue_02_selection_matches_independent_eligibility_oracle() {
    type Row = (u64, u64, u64, u8);
    let dues = prop::collection::vec((0u64..6, 1u64..20, 1u64..20, 0u8..3), 0..8);
    let debts = prop::collection::vec((0u64..6, 1u64..20), 0..8);
    let cap = prop::option::of(0u64..20);
    runner("P-GOALDUE-02 selection and order")
        .run(
            &(
                dues,
                debts,
                0u64..20,
                0u64..20,
                cap.clone(),
                cap.clone(),
                cap,
                any::<bool>(),
                any::<bool>(),
            ),
            |(dues, debts, wei, labor, due_wei, due_labor, iou_wei, prefer_wei, denied)| {
                let all_dues: Vec<Value> = dues
                    .iter()
                    .enumerate()
                    .map(|(n, (t, w, l, s)): (usize, &Row)| due(n, *t, *w as u128, *l as u128, *s))
                    .collect();
                let all_owed: Vec<Value> = debts
                    .iter()
                    .enumerate()
                    .map(|(n, (t, w))| iou(n, *t, *w))
                    .collect();
                let received = vec![iou(100, 0, 1)]; // even an affordable credit is never our debt
                let caps = limits(
                    due_wei.map(u128::from),
                    due_labor.map(u128::from),
                    iou_wei.map(u128::from),
                    prefer_wei,
                );
                let snapshot = Snapshot::new(
                    wei as u128,
                    labor as u128,
                    all_dues.clone(),
                    all_owed.clone(),
                    received.clone(),
                    denied,
                );
                let reverse = Snapshot::new(
                    wei as u128,
                    labor as u128,
                    all_dues.into_iter().rev().collect(),
                    all_owed.into_iter().rev().collect(),
                    received,
                    denied,
                );
                // Independent integer oracle: enumerate each valid method, sort by priority / tick /
                // ID and explicit method tie breaker, then take the first.
                let mut oracle = Vec::new();
                for (n, (t, w, l, s)) in dues.iter().copied().enumerate() {
                    if s != 0 {
                        continue;
                    }
                    if w <= wei && due_wei.is_some_and(|c| w <= c) {
                        oracle.push((
                            (0, t, uuid(n), u8::from(!prefer_wei)),
                            Candidate::Due {
                                id: uuid(n),
                                method: DueMethod::Wei,
                                amount: amount(w as u128),
                            },
                        ));
                    }
                    if l <= labor && due_labor.is_some_and(|c| l <= c) {
                        oracle.push((
                            (0, t, uuid(n), u8::from(prefer_wei)),
                            Candidate::Due {
                                id: uuid(n),
                                method: DueMethod::Labor,
                                amount: amount(l as u128),
                            },
                        ));
                    }
                }
                if !denied {
                    for (n, (t, w)) in debts.iter().copied().enumerate() {
                        if w <= wei && iou_wei.is_some_and(|c| w <= c) {
                            oracle.push((
                                (1, t, iou_id(n), 0),
                                Candidate::Iou {
                                    id: iou_id(n),
                                    amount: amount(w as u128),
                                },
                            ));
                        }
                    }
                }
                let expected = oracle
                    .into_iter()
                    .min_by(|a, b| a.0.cmp(&b.0))
                    .map(|(_, c)| c);
                prop_assert_eq!(snapshot.select(&caps).unwrap(), expected.clone());
                prop_assert_eq!(reverse.select(&caps).unwrap(), expected);
                Ok(())
            },
        )
        .unwrap();
}

#[test]
fn p_goaldue_02_large_wei_compared_by_value_and_explicit_limit() {
    runner("P-GOALDUE-02 amounts above 64 bits")
        .run(
            &(any::<u128>(), any::<u128>(), any::<u128>(), any::<bool>()),
            |(a, b, c, granted)| {
                let a = a.max(1);
                let snapshot = Snapshot::new(b, 0, vec![due(1, 0, a, 1, 0)], vec![], vec![], false);
                let caps = limits(granted.then_some(c), None, None, true);
                let actual = snapshot.select(&caps).unwrap();
                let expected = (granted && a <= b && a <= c).then(|| Candidate::Due {
                    id: uuid(1),
                    method: DueMethod::Wei,
                    amount: amount(a),
                });
                prop_assert_eq!(actual, expected);
                Ok(())
            },
        )
        .unwrap();
}

#[test]
fn p_goaldue_02_full_decimal_precision() {
    let digits = "[1-9][0-9]{0,64}";
    runner("P-GOALDUE-02 full decimal precision")
        .run(&(digits, digits, digits), |(due_text, balance, cap)| {
            let mut row = due(1, 0, 1, 1, 0);
            row["amount_wei"] = json!(due_text);
            let mut snapshot = Snapshot::new(1, 0, vec![row], vec![], vec![], false);
            snapshot.account = json!({"civic_did":ME,"balance_wei":balance}).to_string();
            let caps = SpendLimits {
                due_wei: Amount::from_decimal(&cap),
                due_labor: None,
                iou_wei: None,
                preferred_due_method: DueMethod::Wei,
            };
            let compare = |a: &str, b: &str| a.len().cmp(&b.len()).then_with(|| a.cmp(b));
            let expected =
                if compare(&due_text, &balance).is_le() && compare(&due_text, &cap).is_le() {
                    Some(Candidate::Due {
                        id: uuid(1),
                        method: DueMethod::Wei,
                        amount: Amount::from_decimal(&due_text).unwrap(),
                    })
                } else {
                    None
                };
            prop_assert_eq!(snapshot.select(&caps).unwrap(), expected);
            Ok(())
        })
        .unwrap();
}

#[test]
fn mutation_counterexamples_are_regressions() {
    // Seed 9171, duplicate due mutation shrank to n=1, tick=0, invalid case 8.
    let duplicated = due(1, 0, 1, 1, 0);
    let snapshot = Snapshot::new(
        1,
        1,
        vec![duplicated.clone(), duplicated],
        vec![],
        vec![],
        false,
    );
    assert_eq!(
        snapshot.select(&limits(Some(1), Some(1), Some(1), true)),
        Err(InvalidSnapshot::DuplicateObligation)
    );
    // Seed 9171, ignored-cap mutant selected an IOU of 8 while cap=0 and balance=8.
    let snapshot = Snapshot::new(8, 0, vec![], vec![iou(0, 0, 8)], vec![], false);
    assert_eq!(
        snapshot.select(&limits(None, None, Some(0), false)),
        Ok(None)
    );
}
