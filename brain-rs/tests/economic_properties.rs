//! Property tests for the rules of the economic cycle (P-ECON-02, P-ECON-03, P-ECON-05, P-ECON-06, P-ECON-08), generated
//! inputs only. The same IDs mark verification/tla/EconomicCycle.tla and
//! verification/lean/Verification/EconomicCycle.lean; the whole cycle on the real Brain is
//! server/tests/grid_economic_properties.rs.
//!
//! Seed: `PBT_SEED` repeats a run (it is printed either way). Cases: `PBT_CASES` (default 1000).

use std::collections::BTreeMap;
use std::sync::Mutex;

use noesis_brain::economic_logic::{biddable, choose, offered_debts, Big, DEBTS_OFFERED, RETRY_TICKS};
use noesis_brain::json::{self, Object, Value};
use proptest::prelude::*;
use proptest::test_runner::{Config, RngAlgorithm, TestRng, TestRunner};
use serde_json::{json, Value as J};

fn runner(name: &str) -> TestRunner {
    let seed: u64 = std::env::var("PBT_SEED").ok().and_then(|s| s.parse().ok()).unwrap_or_else(|| {
        std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(1, |d| d.as_nanos() as u64)
    });
    let cases: u32 = std::env::var("PBT_CASES").ok().and_then(|s| s.parse().ok()).unwrap_or(1000);
    eprintln!("[{name}] PBT_SEED={seed} PBT_CASES={cases}");
    let mut bytes = [0u8; 32];
    bytes[..8].copy_from_slice(&seed.to_le_bytes());
    let config = Config { cases, failure_persistence: None, max_shrink_iters: 1000, ..Config::default() };
    TestRunner::new_with_rng(config, TestRng::from_seed(RngAlgorithm::ChaCha, &bytes))
}

fn object(text: &str) -> Object {
    match json::parse(text).unwrap() {
        Value::Object(fields) => fields,
        other => panic!("not an object: {other:?}"),
    }
}

/// Wei beyond 64 bits.
const HUGE: u128 = 1_000_000_000_000_000_000_000_000;

fn wei() -> impl Strategy<Value = u128> {
    prop_oneof![4 => prop::sample::select(vec![0u128, 1, 100, 1000, HUGE, HUGE + 1]), 2 => 0u128..2000, 1 => any::<u128>()]
}

#[test]
fn p_econ_02_big_numbers_order_as_numbers_do() {
    runner("P-ECON-02 amounts")
        .run(&(wei(), wei(), any::<bool>(), any::<bool>()), |(a, b, na, nb)| {
            // A sign in text, up to the size i128 holds, so that the standard order is the oracle.
            let half = |v: u128| (v % (i128::MAX as u128)) as i128;
            let (a, b) = (if na { -half(a) } else { half(a) }, if nb { -half(b) } else { half(b) });
            let big = |v: i128| Big::parse(&v.to_string()).unwrap();
            prop_assert_eq!(big(a).cmp(&big(b)), a.cmp(&b));
            prop_assert_eq!(big(a).to_string(), a.to_string());
            prop_assert_eq!(big(a).is_positive(), a > 0);
            Ok(())
        })
        .unwrap();
}

/// A debt as the Grid may list it, and what it is worth when it can be read: (id, amount).
fn debt() -> impl Strategy<Value = (J, Option<(String, u128)>)> {
    let id = prop::sample::select((0..30).map(|i| format!("i{i}")).collect::<Vec<_>>());
    prop_oneof![
        12 => (id.clone(), wei()).prop_map(|(i, a)| (J::Null, Some((i, a)))),
        1 => (id.clone(), wei()).prop_map(|(i, a)| (json!({"iou_id": i, "amount_wei": a.to_string()}), None)),
        1 => wei().prop_map(|a| (json!({"iou_id": 7, "amount_wei": (a % 1000) as u64}), None)),
        1 => id.prop_map(|i| (json!({"iou_id": i}), None)),
    ]
}

/// The debt written for the Brain's own reader, which holds numbers of any size.
fn as_object(listed: &(J, Option<(String, u128)>)) -> Object {
    match &listed.1 {
        Some((i, a)) => object(&format!(r#"{{"iou_id": "{i}", "amount_wei": {a}, "counterparty_civic_did": "did:x"}}"#)),
        None => object(&listed.0.to_string()),
    }
}

#[test]
fn p_econ_02_05_only_debts_it_can_pay_and_was_not_just_refused() {
    let balance = wei();
    let refused = prop::collection::btree_map(
        prop::sample::select((0..30).map(|i| format!("i{i}")).collect::<Vec<_>>()),
        0i64..1500,
        0..8,
    );
    let seen = Mutex::new([0u64; 4]);
    runner("P-ECON-02/05 offered debts")
        .run(&(prop::collection::vec(debt(), 0..40), balance, refused, 0i64..1500), |(listed, balance, refused, tick)| {
            let owed: Vec<Object> = listed.iter().map(as_object).collect();
            let can: Vec<(usize, String)> = listed
                .iter()
                .enumerate()
                .filter_map(|(n, (_, read))| read.as_ref().filter(|(_, a)| *a > 0 && *a <= balance).map(|(i, _)| (n, i.clone())))
                .collect();
            let waits: BTreeMap<String, i64> = refused
                .iter()
                .filter(|(i, at)| can.iter().any(|(_, c)| c == *i) && tick - **at >= 0 && tick - **at < RETRY_TICKS)
                .map(|(i, at)| (i.clone(), *at))
                .collect();
            let want: Vec<Object> =
                can.iter().filter(|(_, i)| !waits.contains_key(i)).take(DEBTS_OFFERED).map(|(n, _)| owed[*n].clone()).collect();
            let mut held = refused.clone();
            let got = offered_debts(&owed, &Big::parse(&balance.to_string()).unwrap(), &mut held, tick);
            let mut n = seen.lock().unwrap();
            n[0] += u64::from(!got.is_empty());
            n[1] += u64::from(!waits.is_empty());
            n[2] += u64::from(can.len() > DEBTS_OFFERED + waits.len());
            n[3] += u64::from(held.len() < refused.len());
            prop_assert_eq!(got, want);
            prop_assert_eq!(held, waits);
            Ok(())
        })
        .unwrap();
    let n = seen.lock().unwrap();
    assert!(n.iter().all(|c| *c > 0), "{n:?}");
}

const NOTICES: [&str; 3] = ["n0", "n1", "n2"];
const DEBTS: [&str; 3] = ["i0", "i1", "i2"];

#[derive(Debug, Clone)]
enum Said {
    Due(&'static str),
    Debt(&'static str),
    Bid(&'static str, J),
    Other(String),
}

fn said() -> impl Strategy<Value = Said> {
    let price = prop_oneof![
        5 => wei().prop_map(|v| json!(v.to_string())),
        3 => Just(json!(HUGE.to_string())),
        1 => prop::sample::select(vec!["-1", "1.5", "", " 1", "1_0", "+1", "１", "²", "01", "0x1"]).prop_map(|s| json!(s)),
        1 => (0u64..2000).prop_map(|v| json!(v)),
        1 => Just(J::Null),
    ];
    prop_oneof![
        3 => prop::sample::select(vec!["wei", "labor", "gold", ""]).prop_map(Said::Due),
        3 => prop::sample::select(vec!["i0", "i1", "i2", "zz"]).prop_map(Said::Debt),
        4 => (prop::sample::select(vec!["n0", "n1", "n2", "zz"]), price).prop_map(|(n, p)| Said::Bid(n, p)),
        1 => "[a-z_]{0,8}".prop_map(Said::Other),
    ]
}

#[test]
fn p_econ_02_03_what_is_sent_names_only_what_was_listed_and_covered() {
    let due = prop::option::of(wei());
    let budget = prop_oneof![3 => wei(), 2 => Just(HUGE + 1)];
    let notices = prop::collection::vec(prop::option::of(budget), NOTICES.len());
    let debts = prop::collection::vec(any::<bool>(), DEBTS.len());
    let seen = Mutex::new([0u64; 5]);
    runner("P-ECON-02/03 choice")
        .run(&(due, notices, debts, wei(), said()), |(due, notices, debts, balance, said)| {
            let due_row = due.map(|a| object(&format!(r#"{{"due_id": "d", "status": "assessed", "amount_wei": "{a}"}}"#)));
            let rfps: Vec<Object> = NOTICES
                .iter()
                .zip(&notices)
                .filter_map(|(id, budget)| budget.map(|b| object(&format!(r#"{{"notice_id": "{id}", "budget_wei": "{b}"}}"#))))
                .collect();
            let offered: Vec<Object> = DEBTS
                .iter()
                .zip(&debts)
                .filter(|(_, listed)| **listed)
                .map(|(id, _)| object(&format!(r#"{{"iou_id": "{id}", "amount_wei": 1}}"#)))
                .collect();
            let decision = match &said {
                Said::Due(method) => json!({"action": "pay_due", "method": method}),
                Said::Debt(id) => json!({"action": "pay_iou", "iou_id": id}),
                Said::Bid(notice, price) => json!({"action": "bid_rfp", "notice_id": notice, "price_wei": price}),
                Said::Other(action) => json!({"action": action, "iou_id": "i0", "notice_id": "n0", "price_wei": "0"}),
            };
            // The one thing that may be sent: (verb, path, body).
            let want: Option<(&str, String, J)> = match &said {
                Said::Due(method) => due.and_then(|amount| {
                    let ok = *method == "labor" || (*method == "wei" && balance >= amount);
                    ok.then(|| ("pay_due", "/api/v1/civic/dues/d/pay".to_string(), json!({"method": method})))
                }),
                Said::Debt(id) => DEBTS
                    .iter()
                    .zip(&debts)
                    .any(|(d, listed)| d == id && *listed)
                    .then(|| ("pay_iou", format!("/api/v1/civic/ious/{id}/pay"), json!({}))),
                Said::Bid(notice, price) => {
                    let budget = NOTICES.iter().zip(&notices).find(|(n, _)| *n == notice).and_then(|(_, b)| *b);
                    let digits = price.as_str().filter(|p| !p.is_empty() && p.chars().all(|c| "0123456789".contains(c)));
                    match (budget, digits) {
                        (Some(budget), Some(price)) if price.parse::<u128>().is_ok_and(|p| p <= budget) => Some((
                            "bid_rfp",
                            format!("/api/v1/procurement/notices/{notice}/bids"),
                            json!({"price_wei": price, "artifact_spec": "Build per the RFP specification."}),
                        )),
                        _ => None,
                    }
                }
                // "none" and any other word send nothing, whatever else the answer carries.
                Said::Other(action) => {
                    prop_assume!(!["pay_due", "pay_iou", "bid_rfp"].contains(&action.as_str()));
                    None
                }
            };
            let got = choose(&object(&decision.to_string()), due_row.as_ref(), &rfps, &Big::parse(&balance.to_string()).unwrap(), &offered, &[])
                .map_err(|()| TestCaseError::fail("raised"))?;
            let got = got.map(|act| {
                let body: serde_json::Map<String, J> =
                    act.body.iter().map(|(k, v)| (k.clone(), serde_json::from_str(&json::dumps_python(v)).unwrap())).collect();
                (act.verb, act.path, J::Object(body))
            });
            let mut n = seen.lock().unwrap();
            match &want {
                Some(("pay_due", ..)) => n[0] += 1,
                Some(("pay_iou", ..)) => n[1] += 1,
                Some(_) => n[2] += 1,
                None => n[3] += 1,
            }
            n[4] += u64::from(matches!(&said, Said::Bid(_, p) if p.as_str().is_some_and(|p| p.parse::<u128>().is_ok_and(|v| v > u128::from(u64::MAX)))) && want.is_some());
            prop_assert_eq!(got, want);
            Ok(())
        })
        .unwrap();
    let n = seen.lock().unwrap();
    assert!(n.iter().all(|c| *c > 0), "{n:?}");
}

/// Any JSON value, a few levels deep.
fn any_json() -> impl Strategy<Value = J> {
    let leaf = prop_oneof![
        Just(J::Null),
        any::<bool>().prop_map(J::Bool),
        any::<i64>().prop_map(|n| json!(n)),
        any::<f64>().prop_filter("finite", |f| f.is_finite()).prop_map(|f| json!(f)),
        prop::sample::select(vec!["", "genesis:infrastructure:0001", "null", "0"]).prop_map(|s| json!(s)),
        ".{0,8}".prop_map(J::String),
    ];
    leaf.prop_recursive(2, 8, 3, |inner| {
        prop_oneof![
            prop::collection::vec(inner.clone(), 0..3).prop_map(J::Array),
            prop::collection::btree_map("[a-z_]{1,9}", inner, 0..3).prop_map(|m| J::Object(m.into_iter().collect())),
        ]
    })
}

#[test]
fn p_econ_06_a_notice_naming_a_parcel_is_never_biddable() {
    // The Grid's own test (procurement-store.ts placeBid): a parcel_id that is not null makes a
    // build job, which is taken, never bid on. The oracle reads the notice with serde_json.
    runner("P-ECON-06 build jobs")
        .run(&(any_json(), prop::option::of(any_json()), any::<bool>()), |(mut notice, parcel, at_front)| {
            if !notice.is_object() {
                notice = json!({"notice_id": "n", "status": "open", "budget_wei": "300", "extra": notice});
            }
            let fields = notice.as_object_mut().unwrap();
            fields.remove("parcel_id");
            if let Some(parcel) = &parcel {
                if at_front {
                    let rest = std::mem::take(fields);
                    fields.insert("parcel_id".into(), parcel.clone());
                    fields.extend(rest);
                } else {
                    fields.insert("parcel_id".into(), parcel.clone());
                }
            }
            let want = notice.get("parcel_id").is_none_or(J::is_null);
            prop_assert_eq!(biddable(&object(&notice.to_string())), want);
            // a build job never reaches the bid: an offer without it has nothing to choose
            if !want {
                let decision = object(r#"{"action": "bid_rfp", "notice_id": "n", "price_wei": "1"}"#);
                let offered: Vec<Object> = [object(&notice.to_string())].into_iter().filter(biddable).collect();
                prop_assert!(choose(&decision, None, &offered, &Big::parse("1000").unwrap(), &[], &[]).unwrap().is_none());
            }
            Ok(())
        })
        .unwrap();
}

#[test]
fn p_econ_08_a_take_names_only_a_job_that_was_offered() {
    // choose: take_job goes out for a listed job only, to its own take route, with no body; any
    // other id (or a job with no id) sends nothing. Oracle: serde_json over the same listing.
    let id = || prop_oneof![Just(J::Null), prop::sample::select(vec!["n0", "n1", "n2", "zz", ""]).prop_map(|s| json!(s)), any::<i64>().prop_map(|n| json!(n % 3))];
    let seen = Mutex::new([0u64; 2]);
    runner("P-ECON-08 take_job")
        .run(&(prop::collection::vec(id(), 0..4), id()), |(listed, named)| {
            let jobs: Vec<J> = listed.iter().map(|n| json!({"notice_id": n, "status": "open", "parcel_id": "p"})).collect();
            let rows: Vec<Object> = jobs.iter().map(|j| object(&j.to_string())).collect();
            let decision = object(&json!({"action": "take_job", "notice_id": named}).to_string());
            let got = choose(&decision, None, &[], &Big::parse("0").unwrap(), &[], &rows);
            // Python's == : the first listed id equal to the named one (null equals null)
            let hit = listed.iter().find(|n| **n == named);
            match hit {
                None => prop_assert_eq!(got, Ok(None)),
                Some(J::Null) => prop_assert_eq!(got, Err(())),
                Some(n) => {
                    let act = got.unwrap().expect("a listed job is taken");
                    let target = match n { J::String(s) => s.clone(), other => other.to_string() };
                    prop_assert_eq!(act.verb, "take_job");
                    prop_assert_eq!(act.path, format!("/api/v1/procurement/notices/{target}/take"));
                    prop_assert!(act.body.is_empty());
                    seen.lock().unwrap()[0] += 1;
                }
            }
            seen.lock().unwrap()[1] += u64::from(hit.is_none());
            Ok(())
        })
        .unwrap();
    let n = seen.lock().unwrap();
    assert!(n.iter().all(|c| *c > 0), "{n:?}");
}
