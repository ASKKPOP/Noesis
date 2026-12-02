//! Replays the pure parts of the local-surface fixtures (port piece P1): how a stored
//! timestamp is read back (`sqlite.json`) and the Nous ID rule (`nous-id-cases.json`,
//! shared with the Python Brain and the Mac app).

use noesis_brain::identity::default_nous_did;
use noesis_brain::isotime::read_back;
use serde_json::Value as J;

fn read(path: &str) -> J {
    let path = format!("{}/../brain/{path}", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{path}: {e}"))).unwrap()
}

#[test]
fn stored_timestamps_read_back_as_python_reads_them() {
    let doc = read("parity/fixtures/sqlite.json");
    assert_eq!(doc["fixture"], "sqlite");
    let cases = doc["timestamps"].as_array().unwrap();
    assert!(cases.len() >= 50);
    let (mut read_ok, mut refused) = (0, 0);
    for case in cases {
        let input = case["in"].as_str().unwrap();
        let want = case["out"].as_str().map(str::to_string);
        assert_eq!(read_back(input), want, "read_back({input:?})");
        if want.is_some() { read_ok += 1 } else { refused += 1 }
    }
    assert!(read_ok >= 20 && refused >= 20, "the fixture must exercise both outcomes");
}

#[test]
fn nous_id_matches_the_shared_fixture() {
    let doc = read("test/fixtures/nous-id-cases.json");
    for case in doc["cases"].as_array().unwrap() {
        let name = case["name"].as_str().unwrap();
        assert_eq!(default_nous_did(name), case["did"].as_str().map(str::to_string), "name {name:?}");
    }
}

/// A value loaded by the Rust reader, written in the fixture's tagged form. Mapping keys are
/// compared as text (`str(key)`), which is how the Brain uses them.
fn tagged(v: &noesis_brain::json::Value) -> J {
    use noesis_brain::json::{float_repr, Value};
    match v {
        Value::Null => serde_json::json!({"null": null}),
        Value::Bool(b) => serde_json::json!({"bool": b}),
        Value::Int(n) => serde_json::json!({"int": n.to_string()}),
        Value::BigInt(t) => serde_json::json!({"int": t}),
        Value::Float(x) if x.is_nan() => serde_json::json!({"float": "nan"}),
        Value::Float(x) if x.is_infinite() => serde_json::json!({"float": if *x > 0.0 { "inf" } else { "-inf" }}),
        Value::Float(x) => serde_json::json!({"float": float_repr(*x)}),
        Value::Str(s) => serde_json::json!({"str": s}),
        Value::List(items) => serde_json::json!({"list": items.iter().map(tagged).collect::<Vec<_>>()}),
        Value::Object(object) => serde_json::json!({"map": object.iter().map(|(k, v)| serde_json::json!([k, tagged(v)])).collect::<Vec<_>>()}),
    }
}

/// The fixture's keys as `str(key)`, to compare with the Rust reader's text keys.
fn keys_as_text(v: &J) -> J {
    if let Some(map) = v.get("map") {
        let entries = map.as_array().unwrap().iter().map(|kv| {
            let key = &kv[0];
            let text = match key.as_object().unwrap().iter().next().unwrap() {
                (t, J::Bool(b)) if t == "bool" => if *b { "True".to_string() } else { "False".to_string() },
                (t, _) if t == "null" => "None".to_string(),
                (_, J::String(s)) => s.clone(),
                other => panic!("key {other:?}"),
            };
            serde_json::json!([text, keys_as_text(&kv[1])])
        });
        return serde_json::json!({"map": entries.collect::<Vec<_>>()});
    }
    if let Some(list) = v.get("list") {
        return serde_json::json!({"list": list.as_array().unwrap().iter().map(keys_as_text).collect::<Vec<_>>()});
    }
    v.clone()
}

#[test]
fn configuration_yaml_reads_as_pyyaml_reads_it() {
    let doc = read("parity/fixtures/pyyaml.json");
    assert_eq!(doc["fixture"], "pyyaml");
    for case in doc["scalars"].as_array().unwrap() {
        let text = case["in"].as_str().unwrap();
        let got = noesis_brain::pyyaml::safe_load(&format!("v: {text}\n"));
        match &case["out"] {
            J::Null => assert!(got.is_err(), "{text:?} must be refused, got {got:?}"),
            want => {
                let got = got.unwrap_or_else(|e| panic!("{text:?}: {e}")).unwrap();
                let v = noesis_brain::json::get(match &got { noesis_brain::json::Value::Object(o) => o, _ => panic!() }, "v").unwrap();
                assert_eq!(&tagged(v), want, "scalar {text:?}");
            }
        }
    }
    for case in doc["documents"].as_array().unwrap() {
        let got = noesis_brain::pyyaml::safe_load(case["yaml"].as_str().unwrap()).unwrap().unwrap();
        assert_eq!(tagged(&got), keys_as_text(&case["out"]), "document {}", case["name"]);
    }
}
