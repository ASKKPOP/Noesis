//! Enrolment (port piece P2, D-V3-39) computes what the Python Brain computes, byte for byte:
//! every case of `brain/parity/fixtures/enrollment.json` — the Brain's public key, the signed
//! Civic-DID request and token registration exactly as Python sends them, the bearer JWT at a fixed
//! clock, token rotation, and how each Grid answer is classified (P-ENROLL-02).

use noesis_brain::enroll::{self, Outcome};
use noesis_brain::json::{self, dumps_compact, Value};

fn fixture() -> Value {
    let path = format!("{}/../brain/parity/fixtures/enrollment.json", env!("CARGO_MANIFEST_DIR"));
    json::parse(&std::fs::read_to_string(&path).expect("fixture")).expect("JSON")
}

fn get<'a>(v: &'a Value, k: &str) -> &'a Value {
    let Value::Object(o) = v else { panic!("object") };
    json::get(o, k).unwrap_or_else(|| panic!("missing {k}"))
}

fn s(v: &Value) -> &str {
    let Value::Str(s) = v else { panic!("string") };
    s
}

fn i(v: &Value) -> i64 {
    let Value::Int(n) = v else { panic!("int") };
    *n
}

fn list(v: &Value) -> &Vec<Value> {
    let Value::List(l) = v else { panic!("list") };
    l
}

fn seed(hex: &str) -> [u8; 32] {
    let mut out = [0u8; 32];
    for (n, b) in out.iter_mut().enumerate() {
        *b = u8::from_str_radix(&hex[2 * n..2 * n + 2], 16).unwrap();
    }
    out
}

#[test]
fn keys_requests_and_tokens_are_python_s() {
    let doc = fixture();
    let keys = list(get(&doc, "keys"));
    assert!(keys.len() >= 12);
    for (n, k) in keys.iter().enumerate() {
        let key = enroll::key_from_seed(&seed(s(get(k, "seed"))));
        let (did, civic, now) = (s(get(k, "nous_did")), s(get(k, "civic_did")), i(get(k, "now")));
        assert_eq!(enroll::public_key_x(&key), s(get(k, "public_key_x")), "case {n} key");
        let req = get(k, "civic_request");
        assert_eq!(s(get(req, "path")), "/api/v1/registry/civic-did/request");
        assert_eq!(dumps_compact(&enroll::civic_did_request(did, &key)).unwrap(), s(get(req, "body")), "case {n} civic request");
        let reg = get(k, "token_register");
        assert_eq!(s(get(reg, "path")), "/api/v1/brain/token/register");
        assert_eq!(dumps_compact(&enroll::token_register_body(did, civic, &key, now)).unwrap(), s(get(reg, "body")), "case {n} token register");
        let bearer = get(k, "bearer");
        let (token, exp) = enroll::bearer_token(did, civic, &key, now);
        assert_eq!(token, s(get(bearer, "token")), "case {n} bearer");
        assert_eq!(exp, i(get(bearer, "expires_at")));
    }
}

#[test]
fn rotation_and_answers_are_read_as_python_reads_them() {
    let doc = fixture();
    for r in list(get(&doc, "rotate")) {
        assert_eq!(Value::Bool(enroll::should_rotate(i(get(r, "expires_at")), i(get(r, "now")))), *get(r, "rotate"));
    }
    let cases = list(get(&doc, "classify"));
    assert!(cases.len() >= 100);
    for (n, c) in cases.iter().enumerate() {
        let Value::Object(body) = get(c, "body") else { panic!("body") };
        let got = match enroll::classify(i(get(c, "status")), body) {
            Outcome::Issued(d) => ("issued", d),
            Outcome::Wait(r) => ("wait", r),
            Outcome::Refused(r) => ("refused", r),
        };
        let want = list(get(c, "outcome"));
        assert_eq!((got.0, got.1.as_str()), (s(&want[0]), s(&want[1])), "case {n} {:?}", get(c, "body"));
    }
    for r in list(get(&doc, "reads")) {
        assert_eq!(Value::Object(enroll::read_body(s(get(r, "text")))), *get(r, "object"), "read {:?}", get(r, "text"));
    }
}
