//! Replays `brain/parity/fixtures/property_logic.json` — what the Python Brain offers a Nous that
//! may buy, build on and furnish land, and what it lets the model's answer do — against
//! `noesis_brain::property` (P-PROPERTY-01..03).

use noesis_brain::economic_logic::Big;
use noesis_brain::json::{self, Object, Value};
use noesis_brain::parsing;
use noesis_brain::property::{self as property, Options, Stage};
use serde_json::Value as J;

fn fixture() -> J {
    let path = format!("{}/../brain/parity/fixtures/property_logic.json", env!("CARGO_MANIFEST_DIR"));
    let doc: J = serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
    assert_eq!(doc["fixture"], "property_logic");
    assert_eq!(doc["version"], 1);
    doc
}

/// A field of the fixture kept as JSON text, as the Brain's own reader holds it.
fn parsed(v: &J) -> Value {
    json::parse(v.as_str().unwrap_or_else(|| panic!("not text: {v}"))).unwrap()
}

fn big(v: &J) -> Big {
    Big::parse(v.as_str().unwrap()).unwrap()
}

fn strs(v: &J) -> Vec<&str> {
    v.as_array().unwrap().iter().map(|s| s.as_str().unwrap()).collect()
}

fn list(v: Value) -> Vec<Value> {
    match v {
        Value::List(items) => items,
        other => panic!("not a list: {other:?}"),
    }
}

fn objects(items: Vec<Value>) -> Vec<Object> {
    items.into_iter().map(|i| match i { Value::Object(o) => o, other => panic!("{other:?}") }).collect()
}

fn stage_of(v: &J) -> Option<Stage> {
    if v.is_null() {
        return None;
    }
    let parcel = match parsed(&v["parcel"]) {
        Value::Object(o) => Some(o),
        Value::Null => None,
        other => panic!("{other:?}"),
    };
    let name = v["name"].as_str().unwrap().to_string();
    let options = list(parsed(&v["options"]));
    let options = if name == "land" {
        Options::Parcels(objects(options))
    } else {
        Options::Names(options.into_iter().map(|o| match o { Value::Str(s) => s, other => panic!("{other:?}") }).collect())
    };
    Some(Stage { name, parcel, options })
}

fn verdict(v: Option<property::Verdict>) -> Value {
    match v {
        None => Value::Null,
        Some(v) => Value::List(vec![Value::Str(v.verb.into()), Value::Str(v.parcel), Value::Object(v.metadata)]),
    }
}

fn names(items: Vec<String>) -> Value {
    Value::List(items.into_iter().map(Value::Str).collect())
}

fn summary(items: Vec<(String, Vec<String>)>) -> Value {
    Value::Object(items.into_iter().map(|(k, v)| (k, names(v))).collect())
}

fn object_list(items: Vec<Object>) -> Value {
    Value::List(items.into_iter().map(Value::Object).collect())
}

fn feed(text: &J) -> Option<Vec<Value>> {
    match parsed(text) {
        Value::List(items) => Some(items),
        _ => None,
    }
}

#[test]
fn the_constants_are_pythons() {
    let c = &fixture()["constants"];
    assert_eq!(strs(&c["purchasable_zones"]), property::PURCHASABLE_ZONES);
    let fit: Vec<(&str, Vec<&str>)> = c["structure_zone_fit"].as_array().unwrap().iter().map(|p| (p[0].as_str().unwrap(), strs(&p[1]))).collect();
    let mine: Vec<(&str, Vec<&str>)> = property::STRUCTURE_ZONE_FIT.iter().map(|(t, z)| (*t, z.to_vec())).collect();
    assert_eq!(fit, mine);
    assert_eq!(strs(&c["mirror_kinds"]), property::MIRROR_KINDS);
    assert_eq!(strs(&c["functional_kinds"]), property::FUNCTIONAL_KINDS);
    assert_eq!(strs(&c["visibilities"]), property::VISIBILITIES);
    assert_eq!(c["reserve_bps"], property::RESERVE_BPS);
    assert_eq!(c["max_candidates"], property::MAX_CANDIDATES);
    assert_eq!(c["furnish_cap"], property::FURNISH_CAP);
    assert_eq!(c["name_max"], property::NAME_MAX);
    assert_eq!(strs(&c["verbs"]), [property::VERB_BUY, property::VERB_BUILD, property::VERB_EXTEND]);
    assert_eq!(strs(&c["valid_actions"]), parsing::PROPERTY_ACTIONS);
    assert_eq!(strs(&c["keys"]), parsing::PROPERTY_KEYS);
    assert_eq!(c["closing"], "Choosing \"none\" is a real choice.");
    let mut required: Vec<(&str, Vec<&str>)> = property::CIVIC_LAND_REQUIRED.iter().filter(|(_, k)| !k.is_empty()).map(|(v, k)| (*v, k.to_vec())).collect();
    required.sort();
    let python: Vec<(&str, Vec<&str>)> = c["civic_land_required"].as_object().unwrap().iter().map(|(v, k)| (v.as_str(), strs(k))).collect();
    assert_eq!(required, python);
    let mut verbs: Vec<&str> = property::CIVIC_LAND_REQUIRED.iter().map(|(v, _)| *v).collect();
    verbs.sort_unstable();
    assert_eq!(verbs, strs(&c["civic_land_verbs"]));
}

#[test]
fn small_rules_match_python() {
    let doc = fixture();
    for r in doc["reserves"].as_array().unwrap() {
        assert_eq!(property::reserve_for(&big(&r["price"])).to_string(), r["reserve"].as_str().unwrap(), "reserve {}", r["price"]);
    }
    for h in doc["hashes"].as_array().unwrap() {
        assert_eq!(property::civic_did_hash(h["did"].as_str().unwrap()), h["hash"].as_str().unwrap());
    }
    for z in doc["zones"].as_array().unwrap() {
        let zone = parsed(&z["zone"]);
        assert_eq!(property::allowed_types(Some(&zone)), strs(&z["types"]), "zone {}", z["zone"]);
    }
    for k in doc["kinds"].as_array().unwrap() {
        let t = parsed(&k["type"]);
        assert_eq!(property::valid_kinds(Some(&t), k["tick"].as_i64().unwrap()), strs(&k["kinds"]), "kinds {} {}", k["type"], k["tick"]);
    }
    for i in doc["interiors"].as_array().unwrap() {
        let interior = parsed(&i["interior"]);
        assert_eq!(summary(property::interior_summary(Some(&interior))), parsed(&i["summary"]), "interior {}", i["interior"]);
        assert_eq!(property::interior_count(Some(&interior)) as u64, i["count"].as_u64().unwrap());
    }
}

#[test]
fn what_is_offered_and_what_is_allowed_match_python() {
    let doc = fixture();
    let (mut stages, mut allowed, mut prompts) = (0, 0, 0);
    for (n, case) in doc["cases"].as_array().unwrap().iter().enumerate() {
        let balance = big(&case["balance"]);
        let did = case["did"].as_str().unwrap();
        let interior = parsed(&case["interior"]);
        let parcels = feed(&case["feed"]);
        let own = parcels.as_ref().and_then(|p| property::own_parcel(p, did));
        match &case["own"] {
            J::Null => assert!(own.is_none(), "own {n}"),
            text => assert_eq!(Value::Object(own.unwrap_or_else(|| panic!("own {n}"))), parsed(text), "own {n}"),
        }
        match (&case["candidates"], &parcels) {
            (J::Null, None) => {}
            (text, Some(p)) => assert_eq!(object_list(property::candidates(p, &balance)), parsed(text), "candidates {n}"),
            other => panic!("case {n}: {other:?}"),
        }
        let stage = parcels.as_ref().and_then(|p| property::plan_stage(p, did, &balance, case["tick"].as_i64().unwrap()));
        let want = stage_of(&case["stage"]);
        assert_eq!(stage, want, "stage {n}");
        stages += usize::from(stage.is_some());
        let Some(stage) = stage else { continue };
        for (m, check) in case["checks"].as_array().unwrap().iter().enumerate() {
            let decision = parsed(&check["decision"]);
            let got = verdict(property::validate(&stage, &decision, &balance, Some(&interior)));
            let want = if check["verdict"].is_null() { Value::Null } else { parsed(&check["verdict"]) };
            assert_eq!(got, want, "case {n} decision {m}: {}", check["decision"]);
            allowed += usize::from(want != Value::Null);
        }
        if case.get("prompt").is_none() {
            continue; // the one case with a price of more than 4300 digits asks no question
        }
        let lessons = match parsed(&case["prompt"]["lessons"]) {
            Value::List(items) => items,
            _ => Vec::new(),
        };
        let with = parsed(&case["prompt"]["with_interior"]);
        let text = case["prompt"]["text"].as_str().unwrap();
        let given = case["prompt"]["interior_given"].as_bool().unwrap();
        assert_eq!(property::build_property_decision_prompt(&stage, &balance, given.then_some(&with), &lessons), text, "prompt {n}");
        prompts += 1;
    }
    assert!(stages >= 150 && allowed >= 150 && prompts + 1 == stages, "{stages} stages, {allowed} allowed");
}

#[test]
fn a_stage_made_by_hand_is_judged_as_python_does() {
    let doc = fixture();
    let mut allowed = 0;
    for (n, case) in doc["manual"].as_array().unwrap().iter().enumerate() {
        let stage = stage_of(&case["stage"]).unwrap();
        let balance = big(&case["balance"]);
        let interior = parsed(&case["interior"]);
        for (m, check) in case["checks"].as_array().unwrap().iter().enumerate() {
            let decision = parsed(&check["decision"]);
            let got = verdict(property::validate(&stage, &decision, &balance, Some(&interior)));
            let want = if check["verdict"].is_null() { Value::Null } else { parsed(&check["verdict"]) };
            assert_eq!(got, want, "manual {n} decision {m}: {}", check["decision"]);
            allowed += usize::from(want != Value::Null);
        }
    }
    assert!(allowed >= 30, "{allowed} allowed");
}

#[test]
fn an_answer_is_read_as_python_reads_it() {
    let doc = fixture();
    let mut read = 0;
    for (n, r) in doc["replies"].as_array().unwrap().iter().enumerate() {
        let got = match parsed(&r["reply"]) {
            Value::Str(text) => parsing::parse_property_decision(&text).map_or(Value::Null, Value::Object),
            _ => Value::Null,
        };
        assert_eq!(got, parsed(&r["parsed"]), "reply {n}: {}", r["reply"]);
        read += usize::from(got != Value::Null);
    }
    assert!(read >= 150, "{read} read");
}

#[test]
fn the_schema_gate_matches_python() {
    let doc = fixture();
    let (mut ok, mut refused) = (0, 0);
    for (n, l) in doc["land"].as_array().unwrap().iter().enumerate() {
        let verb = l["verb"].as_str().unwrap();
        let Value::Object(metadata) = parsed(&l["metadata"]) else { panic!("metadata") };
        let got = property::civic_land_metadata(verb, &metadata);
        match (l.get("ok"), l.get("error")) {
            (Some(ok_text), _) if ok_text != "?" => {
                let want = parsed(ok_text);
                let Value::Object(want) = want else { panic!() };
                assert_eq!(Value::Object(got.unwrap_or_else(|e| panic!("land {n}: {e}"))), want.iter().find(|(k, _)| k == "metadata").unwrap().1, "land {n}");
                ok += 1;
            }
            (_, Some(error)) => {
                let error = error.as_str().unwrap();
                // Python names a verb that is not a civic-land one as `<ActionType.SPEAK: 'speak'>`; Rust has no such type
                if error.contains("is not a civic-land verb") {
                    assert!(got.is_err(), "land {n}");
                } else {
                    assert_eq!(got.unwrap_err(), error, "land {n}");
                }
                refused += 1;
            }
            _ => panic!("land {n}"),
        }
    }
    assert!(ok >= 50 && refused >= 50, "{ok} ok, {refused} refused");
}
