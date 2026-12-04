//! The Nous API relay (D-MIND-16) gives what the Python Brain gives: every case of
//! `brain/parity/fixtures/grid_relay.json` (generated inputs recorded from Python's
//! `relay_request` and `read_answer`), reproduced exactly.

use noesis_brain::json::{self, Value};
use noesis_brain_server::grid_tools::{read_answer, relay_request};

fn fixture() -> Value {
    let path = format!("{}/../../brain/parity/fixtures/grid_relay.json", env!("CARGO_MANIFEST_DIR"));
    json::parse(&std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{path}: {e}"))).expect("fixture is JSON")
}

fn field<'a>(v: &'a Value, key: &str) -> &'a Value {
    let Value::Object(o) = v else { panic!("not an object") };
    json::get(o, key).unwrap_or_else(|| panic!("missing {key}"))
}

fn list(v: &Value) -> &Vec<Value> {
    let Value::List(l) = v else { panic!("not a list") };
    l
}

#[test]
fn requests_are_built_as_python_builds_them() {
    let doc = fixture();
    let cases = list(field(&doc, "requests"));
    assert!(cases.len() >= 400);
    for (n, case) in cases.iter().enumerate() {
        let Value::Object(tool) = field(case, "tool") else { panic!("tool") };
        let Value::Int(tick) = field(case, "tick") else { panic!("tick") };
        let got = relay_request(tool, field(case, "input"), *tick);
        let Value::Object(c) = case else { unreachable!() };
        match (json::get(c, "ok"), json::get(c, "error"), got) {
            (Some(ok), None, Ok(req)) => {
                assert_eq!(&Value::Str(req.method), field(ok, "method"), "case {n} method");
                assert_eq!(&Value::Str(req.path), field(ok, "path"), "case {n} path");
                let query: Vec<Value> = req.query.into_iter().map(|(k, v)| Value::List(vec![Value::Str(k), Value::Str(v)])).collect();
                assert_eq!(&Value::List(query), field(ok, "query"), "case {n} query");
                assert_eq!(&req.body.unwrap_or(Value::Null), field(ok, "body"), "case {n} body");
            }
            (None, Some(Value::Str(e)), Err(got)) => assert_eq!(&got, e, "case {n} error"),
            (ok, err, got) => panic!("case {n}: python ok={ok:?} error={err:?}, rust {got:?}"),
        }
    }
}

#[test]
fn answers_are_read_as_python_reads_them() {
    let doc = fixture();
    let cases = list(field(&doc, "answers"));
    assert!(cases.len() >= 300);
    for (n, case) in cases.iter().enumerate() {
        let Value::Int(status) = field(case, "status") else { panic!("status") };
        let Value::Str(text) = field(case, "text") else { panic!("text") };
        let (output, is_error) = read_answer(*status, text, field(case, "refusals"));
        assert_eq!(&Value::Str(output), field(case, "output"), "case {n} output");
        assert_eq!(&Value::Bool(is_error), field(case, "is_error"), "case {n} is_error");
    }
}
