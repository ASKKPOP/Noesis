//! Property tests for the rules of the property cycle (P-PROPERTY-01, 02, 03), generated inputs
//! only. The same IDs mark verification/lean/Verification/NousProperty.lean (the TLA+ leg is
//! N/A, V-9.2: pure functions, no state between calls) and
//! brain/test/test_property_logic_properties.py.
//!
//! Seed: `PBT_SEED` repeats a run (it is printed either way). Cases: `PBT_CASES` (default 1000).

use std::sync::Mutex;

use noesis_brain::economic_logic::Big;
use noesis_brain::json::{self, get, Object, Value};
use noesis_brain::parsing::{self, PROPERTY_ACTIONS};
use noesis_brain::property::{self as property, Options, Stage, FURNISH_CAP, MAX_CANDIDATES, NAME_MAX, PURCHASABLE_ZONES};
use proptest::prelude::*;
use proptest::test_runner::{Config, RngAlgorithm, TestRng, TestRunner};
use serde_json::{json, Value as J};

const DID: &str = "did:civic:genesis:0001";
const OTHER: &str = "did:civic:genesis:0002";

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

fn val(j: &J) -> Value {
    json::parse(&j.to_string()).unwrap()
}

fn obj(j: &J) -> Object {
    match val(j) {
        Value::Object(o) => o,
        other => panic!("{other:?}"),
    }
}

fn big(n: u128) -> Big {
    Big::parse(&n.to_string()).unwrap()
}

fn text_of(o: &Object, key: &str) -> Option<String> {
    match get(o, key) {
        Some(Value::Str(s)) => Some(s.clone()),
        _ => None,
    }
}

/// Prices an owner might meet, and the number each is worth when it can be read.
fn price() -> impl Strategy<Value = (J, Option<u128>)> {
    prop_oneof![
        6 => (1u128..3000).prop_map(|n| (json!(n as u64), Some(n))),
        2 => (1u128..3000).prop_map(|n| (json!(n.to_string()), Some(n))),
        2 => prop::sample::select(vec![10u128.pow(20), 10u128.pow(24) + 7, 10u128.pow(30)]).prop_map(|n| (val_text(n), Some(n))),
        1 => prop::sample::select(vec![json!("²"), json!("٣"), json!("1_0"), json!(" 5"), json!(""), json!("-5"), json!(0), json!(-4), json!(2.5),
                                       json!(true), J::Null, json!([]), json!("0")]).prop_map(|j| (j, None)),
    ]
}

/// A number beyond 64 bits as the JSON the Brain's reader keeps whole: a text, here, as the Grid sends.
fn val_text(n: u128) -> J {
    json!(n.to_string())
}

#[derive(Debug, Clone)]
struct Row {
    id: String,
    zone: String,
    status: &'static str,
    price: (J, Option<u128>),
    owner: u8,
    structure: u8,
}

fn row() -> impl Strategy<Value = Row> {
    (
        prop::sample::select((0..12).map(|i| format!("p{i}")).collect::<Vec<_>>()),
        prop::sample::select(vec!["residential", "business", "shopping", "manufacture", "government", "infrastructure", "x"]),
        prop::sample::select(vec!["available", "available", "available", "owned"]),
        price(),
        0u8..5,
        0u8..4,
    )
        .prop_map(|(id, zone, status, price, owner, structure)| Row { id, zone: zone.to_string(), status, price, owner, structure })
}

fn json_of(r: &Row) -> J {
    let mut o = json!({"id": r.id, "zone": r.zone, "status": r.status, "price_wei": r.price.0});
    match r.owner {
        0 => o["owner_civic_did_hash"] = json!(property::civic_did_hash(DID)),
        1 => o["owner_civic_did_hash"] = json!(property::civic_did_hash(OTHER)),
        _ => {}
    }
    match r.structure {
        0 => o["structure"] = json!({"type": "home"}),
        1 => o["structure"] = json!({"type": "shop"}),
        _ => {}
    }
    o
}

fn feed() -> impl Strategy<Value = Vec<Row>> {
    prop::collection::vec(row(), 0..12)
}

fn balance() -> impl Strategy<Value = u128> {
    prop_oneof![3 => 0u128..4000, 1 => prop::sample::select(vec![10u128.pow(20), 10u128.pow(24) * 2, 10u128.pow(31)])]
}

fn rows_json(rows: &[Row]) -> Vec<Value> {
    rows.iter().map(|r| val(&json_of(r))).collect()
}

fn is_listed(c: &Object, rows: &[Value]) -> bool {
    rows.iter().any(|r| matches!(r, Value::Object(o) if o == c))
}

fn buyable_price(c: &Object) -> Option<u128> {
    match get(c, "price_wei") {
        Some(Value::Int(n)) if *n > 0 => Some(*n as u128),
        Some(Value::Str(s)) if !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit()) => s.parse::<u128>().ok(),
        _ => None,
    }
}

/// Does the row show a parcel this Nous could buy, with the price it is worth?
fn buyable(c: &Object, balance: u128) -> Option<u128> {
    let price = match get(c, "price_wei") {
        Some(Value::Int(n)) if *n > 0 => *n as u128,
        Some(Value::Str(s)) if !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit()) => s.parse::<u128>().ok().filter(|n| *n > 0)?,
        _ => return None,
    };
    let zone = text_of(c, "zone")?;
    let ok = text_of(c, "status").as_deref() == Some("available")
        && PURCHASABLE_ZONES.contains(&zone.as_str())
        && !text_of(c, "id").unwrap_or_default().is_empty()
        && price + price / 10 <= balance;
    ok.then_some(price)
}

#[test]
fn p_property_01_only_what_the_grid_would_accept_is_offered() {
    let seen = Mutex::new([0u64; 6]);
    runner("P-PROPERTY-01 offered")
        .run(&(feed(), balance(), 0i64..60), |(rows, balance, tick)| {
            let parcels = rows_json(&rows);
            let b = big(balance);
            let picked = property::candidates(&parcels, &b);
            // every candidate is a row of the feed that is for sale, in a zone that may be bought, and affordable with the reserve
            for c in &picked {
                prop_assert!(is_listed(c, &parcels));
                prop_assert!(buyable(c, balance).is_some(), "{c:?}");
            }
            prop_assert!(picked.len() <= MAX_CANDIDATES);
            let key = |c: &Object| (buyable(c, balance).unwrap(), text_of(c, "id").unwrap());
            prop_assert!(picked.windows(2).all(|w| key(&w[0]) <= key(&w[1])), "ordered by price then id");
            // every affordable zone is shown before any zone is shown twice
            let affordable: Vec<Object> = parcels.iter().filter_map(|p| match p { Value::Object(o) if buyable(o, balance).is_some() => Some(o.clone()), _ => None }).collect();
            let zones = |l: &[Object]| -> std::collections::BTreeSet<String> { l.iter().filter_map(|c| text_of(c, "zone")).collect() };
            if zones(&affordable).len() <= MAX_CANDIDATES {
                prop_assert_eq!(zones(&picked), zones(&affordable));
            }
            prop_assert_eq!(picked.len(), affordable.len().min(MAX_CANDIDATES));
            let mine = property::own_parcel(&parcels, DID);
            let stage = property::plan_stage(&parcels, DID, &b, tick);
            let mut n = seen.lock().unwrap();
            match (&mine, &stage) {
                (None, Some(s)) => {
                    prop_assert_eq!(&s.name, "land");
                    prop_assert!(matches!(&s.options, Options::Parcels(p) if *p == picked && !p.is_empty()));
                    n[0] += 1;
                }
                (None, None) => {
                    prop_assert!(picked.is_empty());
                    n[1] += 1;
                }
                (Some(m), Some(s)) => {
                    // an owner is never offered a second parcel
                    prop_assert!(!matches!(s.options, Options::Parcels(_)));
                    prop_assert_eq!(s.parcel.as_ref(), Some(m));
                    match get(m, "structure") {
                        Some(Value::Object(st)) => {
                            prop_assert_eq!(&s.name, "furnish");
                            let Options::Names(k) = &s.options else { unreachable!() };
                            let home = matches!(get(st, "type"), Some(Value::Str(t)) if t == "home");
                            prop_assert_eq!(k.len(), if home { 13 } else { 7 });
                            prop_assert!(!k.iter().any(|x| !home && property::MIRROR_KINDS.contains(&x.as_str())));
                            n[2] += 1;
                        }
                        _ => {
                            prop_assert_eq!(&s.name, "build");
                            let Options::Names(t) = &s.options else { unreachable!() };
                            let zone = text_of(m, "zone").unwrap_or_default();
                            let fit: Vec<&str> = property::STRUCTURE_ZONE_FIT.iter().filter(|(_, z)| z.contains(&zone.as_str())).map(|(t, _)| *t).collect();
                            prop_assert_eq!(t.iter().map(String::as_str).collect::<Vec<_>>(), fit);
                            n[3] += 1;
                        }
                    }
                }
                (Some(_), None) => n[4] += 1,
            }
            n[5] += u64::from(picked.len() == MAX_CANDIDATES);
            Ok(())
        })
        .unwrap();
    let n = seen.lock().unwrap();
    assert!(n.iter().all(|c| *c > 0), "{n:?}");
}

/// A decision for a stage: sometimes exactly what was offered, sometimes something else.
fn decision(stage: &Stage) -> BoxedStrategy<J> {
    let (parcels, names): (Vec<String>, Vec<String>) = match &stage.options {
        Options::Parcels(p) => (p.iter().filter_map(|c| text_of(c, "id")).collect(), Vec::new()),
        Options::Names(n) => (Vec::new(), n.clone()),
    };
    let pick = |v: Vec<String>, extra: Vec<&'static str>| {
        let mut all: Vec<String> = v;
        all.extend(extra.iter().map(|s| s.to_string()));
        prop::sample::select(all)
    };
    let action = prop::sample::select(vec!["buy_parcel", "build", "furnish", "none", "teleport", ""]);
    let name = prop_oneof![
        3 => prop::sample::select(vec!["a lighthouse".to_string(), "  padded  ".to_string(), "x".repeat(40), "y".repeat(41), String::new(), "   ".to_string(), "名前".to_string()]).prop_map(|s| json!(s)),
        1 => prop::sample::select(vec![J::Null, json!(5), json!(["a"])]),
    ];
    let area = prop::sample::select(vec!["kitchen", "room_1", "a_24_chars_exactly_12345", "a_25_chars_exactly_123456", "", "Room", "room 1", "ä", "room\n"]);
    (
        action,
        pick(parcels, vec!["zz", ""]),
        pick(names.clone(), vec!["palace", "home"]),
        name,
        prop::sample::select(vec!["open", "private", "public", ""]),
        area,
        pick(names, vec!["sofa", "bed", ""]),
        prop::sample::select(vec![true, true, false]),
    )
        .prop_map(|(action, parcel, kind, name, visibility, area, k2, full)| {
            let mut d = json!({"action": action, "parcel": parcel, "type": kind, "name": name, "visibility": visibility, "area": area, "kind": k2});
            if !full {
                d.as_object_mut().unwrap().remove("parcel");
            }
            if action.is_empty() {
                d.as_object_mut().unwrap().remove("action"); // no action named at all
            }
            d
        })
        .boxed()
}

fn interior(n: usize) -> Value {
    val(&json!({"areas": [{"name": "main", "objects": (0..n).map(|_| json!({"kind": "bed", "name": "n"})).collect::<Vec<_>>()}]}))
}

#[test]
fn p_property_01_02_what_a_decision_may_send() {
    let seen = Mutex::new([0u64; 4]);
    let strat = (feed(), balance(), 0i64..60, (0usize..16, 0u32..5)).prop_flat_map(|(rows, balance, tick, filled)| {
        let parcels = rows_json(&rows);
        let stage = property::plan_stage(&parcels, DID, &big(balance), tick);
        let decisions = match &stage {
            Some(s) => prop::collection::vec(decision(s), 1..6).boxed(),
            None => Just(Vec::new()).boxed(),
        };
        (Just((rows, balance, tick, filled)), decisions)
    });
    runner("P-PROPERTY-01/02 validate")
        .run(&strat, |((rows, offered_at, tick, (filled, spent)), decisions)| {
            let parcels = rows_json(&rows);
            let Some(stage) = property::plan_stage(&parcels, DID, &big(offered_at), tick) else { return Ok(()) };
            // the balance may have gone down while the model was thinking: the decision is judged against what is left
            let first = match &stage.options {
                Options::Parcels(p) => buyable_price(&p[0]).unwrap_or(0),
                _ => 0,
            };
            // one wei short of the first parcel's price and its reserve
            let balance = match spent { 0 => offered_at / 2, 1 => (first + first / 10).saturating_sub(1), _ => offered_at };
            let b = big(balance);
            let inside = interior(filled);
            for d in decisions {
                let decision = val(&d);
                let Some(v) = property::validate(&stage, &decision, &b, Some(&inside)) else {
                    seen.lock().unwrap()[0] += 1;
                    continue;
                };
                let said = |k: &str| d[k].as_str().map(str::to_string);
                match stage.name.as_str() {
                    "land" => {
                        // P-PROPERTY-01: a parcel that was offered, nothing else
                        let Options::Parcels(offered) = &stage.options else { unreachable!() };
                        let chosen = offered.iter().find(|c| text_of(c, "id") == said("parcel")).expect("only an offered parcel");
                        prop_assert_eq!(v.verb, "buy_parcel");
                        prop_assert_eq!(&d["action"], "buy_parcel");
                        // P-PROPERTY-02: the price is the listed one, and the balance holds it with its reserve
                        let price = buyable(chosen, balance).expect("an offered parcel is affordable");
                        prop_assert_eq!(get(&v.metadata, "max_price"), Some(&big(price).to_value()));
                        prop_assert!(price + price / 10 <= balance, "spend {price} + reserve of {balance}");
                        prop_assert_eq!(get(&v.metadata, "zone"), get(chosen, "zone"));
                        seen.lock().unwrap()[1] += 1;
                    }
                    "build" => {
                        let Options::Names(types) = &stage.options else { unreachable!() };
                        prop_assert!(types.contains(&text_of(&v.metadata, "type").unwrap()));
                        prop_assert!(property::VISIBILITIES.contains(&text_of(&v.metadata, "visibility").unwrap().as_str()));
                        let name = text_of(&v.metadata, "name").unwrap();
                        prop_assert!((1..=NAME_MAX).contains(&name.chars().count()) && name == name.trim());
                        prop_assert_eq!(v.verb, "build");
                        seen.lock().unwrap()[2] += 1;
                    }
                    _ => {
                        let Options::Names(kinds) = &stage.options else { unreachable!() };
                        prop_assert!(kinds.contains(&text_of(&v.metadata, "kind").unwrap()));
                        let area = text_of(&v.metadata, "area").unwrap();
                        prop_assert!((1..=24).contains(&area.len()) && area.bytes().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'_'));
                        prop_assert!(filled < FURNISH_CAP, "furnishing past the cap");
                        prop_assert_eq!(v.verb, "extend_interior");
                        seen.lock().unwrap()[3] += 1;
                    }
                }
                let about = match stage.name.as_str() { "land" => said("parcel"), _ => text_of(stage.parcel.as_ref().unwrap(), "id") };
                prop_assert_eq!(Some(v.parcel.clone()), about);
            }
            Ok(())
        })
        .unwrap();
    let n = seen.lock().unwrap();
    assert!(n.iter().all(|c| *c > 0), "{n:?}");
}

#[test]
fn p_property_02_the_reserve_is_a_tenth_of_the_price() {
    runner("P-PROPERTY-02 reserve")
        .run(&(any::<u64>(), 0u128..1u128 << 100), |(small, large)| {
            for p in [small as u128, large] {
                let r = property::reserve_for(&big(p));
                prop_assert_eq!(r.to_string(), (p / 10).to_string());
                // price and reserve add as numbers do
                prop_assert_eq!(big(p).plus(&r).to_string(), (p + p / 10).to_string());
            }
            Ok(())
        })
        .unwrap();
}

fn reply() -> impl Strategy<Value = String> {
    let chunk = prop::sample::select(vec![
        "{", "}", "\"", "action", ":", "none", "build", "buy_parcel", "furnish", "teleport", "{\"action\": \"none\"}", "{\"action\":\"build\",\"type\":\"home\"}",
        " ", "\n", "text", "[", "]", "null", ",", "```", "{\"a\": NaN}", "5",
    ]);
    prop::collection::vec(chunk, 0..14).prop_map(|c| c.concat())
}

#[test]
fn p_property_03_an_answer_that_cannot_be_read_does_nothing() {
    let seen = Mutex::new([0u64; 3]);
    let stages = vec![
        Stage { name: "land".into(), parcel: None, options: Options::Parcels(vec![obj(&json!({"id": "p1", "zone": "business", "status": "available", "price_wei": 10}))]) },
        Stage { name: "build".into(), parcel: Some(obj(&json!({"id": "m1", "zone": "residential"}))), options: Options::Names(vec!["home".into(), "venue".into()]) },
        Stage { name: "furnish".into(), parcel: Some(obj(&json!({"id": "m1", "zone": "residential", "structure": {"type": "home"}}))), options: Options::Names(vec!["bed".into()]) },
    ];
    runner("P-PROPERTY-03 unreadable")
        .run(&(reply(), prop::sample::select(vec![json!(null), json!(5), json!("buy_parcel"), json!([{"action": "none"}]), json!(true)])), |(text, other)| {
            let parsed = parsing::parse_property_decision(&text);
            let mut n = seen.lock().unwrap();
            match &parsed {
                // what is read is an object with one of the four actions, and its eight keys
                Some(o) => {
                    prop_assert!(matches!(get(o, "action"), Some(Value::Str(a)) if PROPERTY_ACTIONS.contains(&a.as_str())));
                    prop_assert_eq!(o.iter().map(|(k, _)| k.as_str()).collect::<Vec<_>>(), parsing::PROPERTY_KEYS.to_vec());
                    n[0] += 1;
                }
                None => n[1] += 1,
            }
            for s in &stages {
                let b = big(1_000_000);
                let nothing = |d: &Value| property::validate(s, d, &b, None).is_none();
                // nothing to decide, or not a decision at all
                prop_assert!(nothing(&Value::Null) && nothing(&val(&other)));
                if let Some(o) = &parsed {
                    let mut o = o.clone();
                    for (k, v) in o.iter_mut() {
                        if k == "action" {
                            *v = Value::Str("none".into());
                        }
                    }
                    prop_assert!(nothing(&Value::Object(o)), "`none` sends nothing");
                    n[2] += 1;
                }
            }
            Ok(())
        })
        .unwrap();
    let n = seen.lock().unwrap();
    assert!(n.iter().all(|c| *c > 0), "{n:?}");
}
