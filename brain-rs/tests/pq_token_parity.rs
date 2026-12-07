//! The ML-DSA-44 bearer-token key (D-PQC-06, post-quantum plan P2 step 3b) computes what the
//! Python Brain computes: every case of `brain/parity/fixtures/pq_token.json` — the JWK and kid of
//! a seed, the bind text and the register-pq request, the bearer JWT at a fixed clock, and how each
//! Grid answer is classified (P-BRAINPQ-03). ML-DSA signatures are hedged (randomised): Python's
//! signatures must verify here, ours must verify too, and everything else is equal byte for byte.
#![cfg(feature = "pq")]

use noesis_brain::enroll::{self, PqBind};
use noesis_brain::json::{self, dumps_compact, Value};
use noesis_brain::suite::pq;

fn fixture() -> Value {
    let path = format!("{}/../brain/parity/fixtures/pq_token.json", env!("CARGO_MANIFEST_DIR"));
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

/// base64url without padding, strict: any other character fails.
fn unb64url(text: &str) -> Vec<u8> {
    const A: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    let (mut out, mut bits, mut held) = (Vec::new(), 0u32, 0u32);
    for c in text.bytes() {
        let v = A.iter().position(|a| *a == c).expect("base64url") as u32;
        bits = (bits << 6 | v) & 0xFFFF;
        held += 6;
        if held >= 8 {
            held -= 8;
            out.push((bits >> held) as u8);
        }
    }
    out
}

/// The body without `signature_pq`, and `signature_pq` itself.
fn split_pq(body: &Value) -> (Value, String) {
    let Value::Object(o) = body else { panic!("object") };
    let sig = s(json::get(o, "signature_pq").expect("signature_pq")).to_string();
    (Value::Object(o.iter().filter(|(k, _)| k != "signature_pq").cloned().collect()), sig)
}

#[test]
fn keys_bind_requests_and_tokens_are_python_s() {
    let doc = fixture();
    let keys = list(get(&doc, "keys"));
    assert!(keys.len() >= 8);
    for (n, k) in keys.iter().enumerate() {
        let key = enroll::key_from_seed(&seed(s(get(k, "ed_seed"))));
        let pq_key = pq::key_from_seed(&seed(s(get(k, "pq_seed"))));
        let (did, civic, now) = (s(get(k, "nous_did")), s(get(k, "civic_did")), i(get(k, "now")));
        let public = pq::public_bytes(&pq_key);
        assert_eq!(public.len(), 1312, "case {n} public key length");

        assert_eq!(dumps_compact(&pq::public_jwk(&pq_key)).unwrap(), dumps_compact(get(k, "pq_jwk")).unwrap(), "case {n} jwk");
        assert_eq!(pq::kid(&pq_key), s(get(k, "pq_kid")), "case {n} kid");
        let message = enroll::pq_bind_message(did, &pq_key, now);
        assert_eq!(message, s(get(k, "bind_message")), "case {n} bind text");

        // The register-pq request: Python's, as it went on the wire.
        let bind = get(k, "bind");
        assert_eq!(s(get(bind, "path")), "/api/v1/brain/token/register-pq");
        let theirs = json::parse(s(get(bind, "body"))).expect("bind body");
        let (theirs_rest, theirs_sig) = split_pq(&theirs);
        assert!(pq::verify(&public, message.as_bytes(), &unb64url(&theirs_sig)), "case {n} Python's bind signature verifies");
        let ours = enroll::pq_bind_body(did, &key, &pq_key, now);
        let (ours_rest, ours_sig) = split_pq(&ours);
        assert_eq!(dumps_compact(&ours_rest).unwrap(), dumps_compact(&theirs_rest).unwrap(), "case {n} bind body (Ed25519 signature exact)");
        assert!(pq::verify(&public, message.as_bytes(), &unb64url(&ours_sig)), "case {n} our bind signature verifies");
        assert!(!pq::verify(&public, b"another text", &unb64url(&ours_sig)), "case {n} a signature covers its text only");

        // The bearer token: header and payload equal, both signatures verify.
        let bearer = get(k, "bearer");
        let theirs: Vec<&str> = s(get(bearer, "token")).split('.').collect();
        let (token, exp) = enroll::bearer_token_pq(did, civic, &pq_key, now);
        let ours: Vec<&str> = token.split('.').collect();
        assert_eq!((ours.len(), theirs.len()), (3, 3));
        assert_eq!(ours[..2], theirs[..2], "case {n} token header and payload");
        assert_eq!(exp, i(get(bearer, "expires_at")));
        let input = format!("{}.{}", theirs[0], theirs[1]);
        assert!(pq::verify(&public, input.as_bytes(), &unb64url(theirs[2])), "case {n} Python's token verifies");
        assert!(pq::verify(&public, input.as_bytes(), &unb64url(ours[2])), "case {n} our token verifies");
    }
}

#[test]
fn answers_are_read_as_python_reads_them() {
    let doc = fixture();
    let cases = list(get(&doc, "classify"));
    assert!(cases.len() >= 100);
    for (n, c) in cases.iter().enumerate() {
        let Value::Object(body) = get(c, "body") else { panic!("body") };
        let got = match enroll::classify_pq_bind(i(get(c, "status")), body) {
            PqBind::Bound => ("bound".to_string(), Value::Null),
            PqBind::Legacy => ("legacy".to_string(), Value::Null),
            PqBind::Wait(r) => ("wait".to_string(), Value::Str(r)),
            PqBind::Refused(r) => ("refused".to_string(), Value::Str(r)),
        };
        let want = list(get(c, "outcome"));
        assert_eq!((got.0.as_str(), &got.1), (s(&want[0]), &want[1]), "case {n} {:?}", get(c, "body"));
    }
}

/// P-BRAINPQ-03 (Rust side), on generated answers: only 200 binds, only 404 and 401 `did_required`
/// keep Ed25519, 429 and 5xx wait, everything else is refused — and a refusal names the status and the Grid's error.
/// Seed: `PBT_SEED` repeats a run (printed either way). Cases: `PBT_CASES` (default 1000). Each
/// case also signs and verifies a bearer token from a generated seed.
#[test]
fn p_brainpq_03_answers_and_tokens_on_generated_inputs() {
    use proptest::prelude::*;
    use proptest::test_runner::{Config, RngAlgorithm, TestRng, TestRunner};
    let seed: u64 = std::env::var("PBT_SEED").ok().and_then(|s| s.parse().ok()).unwrap_or_else(|| {
        std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos() as u64
    });
    let cases: u32 = std::env::var("PBT_CASES").ok().and_then(|s| s.parse().ok()).unwrap_or(1000);
    eprintln!("[pq_token_parity] PBT_SEED={seed} PBT_CASES={cases}");
    let mut bytes = [0u8; 32];
    bytes[..8].copy_from_slice(&seed.to_le_bytes());
    let config = Config { cases, failure_persistence: None, max_shrink_iters: 1000, ..Config::default() };
    let mut runner = TestRunner::new_with_rng(config, TestRng::from_seed(RngAlgorithm::ChaCha, &bytes));
    let strategy = (100i64..700, proptest::option::of(prop_oneof![3 => "[a-z_]{0,12}", 1 => Just("did_required".to_string()), 1 => Just("did_required_x".to_string())]), proptest::array::uniform32(any::<u8>()), 0i64..(1 << 40));
    runner
        .run(&strategy, |(status, error, pq_seed, now)| {
            let body: json::Object = match &error {
                Some(e) => vec![("error".to_string(), Value::Str(e.clone()))],
                None => vec![],
            };
            let got = enroll::classify_pq_bind(status, &body);
            let no_route = status == 404 || (status == 401 && error.as_deref() == Some("did_required"));
            let want = match status {
                200 => PqBind::Bound,
                _ if no_route => PqBind::Legacy,
                429 | 500..=599 => PqBind::Wait(format!("grid_busy_http_{status}")),
                _ => PqBind::Refused(format!("http_{status} {}", error.as_deref().unwrap_or("None"))),
            };
            prop_assert_eq!(got, want);
            let key = pq::key_from_seed(&pq_seed);
            let (token, _) = enroll::bearer_token_pq("did:noesis:nous:p", "did:civic:noesis:c", &key, now);
            let (input, sig) = token.rsplit_once('.').unwrap();
            prop_assert!(pq::verify(&pq::public_bytes(&key), input.as_bytes(), &unb64url(sig)));
            let mut other = pq_seed;
            other[0] ^= 1;
            prop_assert!(!pq::verify(&pq::public_bytes(&pq::key_from_seed(&other)), input.as_bytes(), &unb64url(sig)));
            Ok(())
        })
        .unwrap();
}
