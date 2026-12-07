//! The Brain key code and the hybrid civic oath (D-PQC-07, post-quantum plan P2 step 4) compute
//! what the Python Brain computes: every case of `brain/parity/fixtures/pq_oath.json` — the key code
//! the sponsor files (P-OATHPQ-01), the oath text both keys sign, and the Civic-DID request with
//! and without the ML-DSA key. ML-DSA signatures are hedged (randomised): Python's must verify
//! here, ours must verify too, and everything else (Ed25519 is deterministic) is equal byte for byte.
#![cfg(feature = "pq")]

use noesis_brain::enroll;
use noesis_brain::json::{self, dumps_compact, Value};
use noesis_brain::suite::pq;

fn fixture() -> Value {
    let path = format!("{}/../brain/parity/fixtures/pq_oath.json", env!("CARGO_MANIFEST_DIR"));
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

fn seed(hex: &str) -> [u8; 32] {
    let mut out = [0u8; 32];
    for (n, b) in out.iter_mut().enumerate() {
        *b = u8::from_str_radix(&hex[2 * n..2 * n + 2], 16).unwrap();
    }
    out
}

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

/// The body without `oath_signature_pq`, and `oath_signature_pq` itself.
fn split_pq(body: &Value) -> (Value, String) {
    let Value::Object(o) = body else { panic!("object") };
    let sig = s(json::get(o, "oath_signature_pq").expect("oath_signature_pq")).to_string();
    (Value::Object(o.iter().filter(|(k, _)| k != "oath_signature_pq").cloned().collect()), sig)
}

#[test]
fn key_codes_oaths_and_requests_are_python_s() {
    let doc = fixture();
    assert_eq!(s(get(&doc, "filename")), enroll::KEY_CODE_FILENAME);
    assert_eq!(s(get(&doc, "purpose")), enroll::OATH_V2_PURPOSE);
    let Value::List(keys) = get(&doc, "keys") else { panic!("keys") };
    assert!(keys.len() >= 8);
    for (n, k) in keys.iter().enumerate() {
        let key = enroll::key_from_seed(&seed(s(get(k, "ed_seed"))));
        let pq_key = pq::key_from_seed(&seed(s(get(k, "pq_seed"))));
        let public = pq::public_bytes(&pq_key);
        let did = s(get(k, "nous_did"));

        let code = enroll::public_key_code(&key, &pq_key);
        assert_eq!(code, s(get(k, "key_code")), "case {n} key code");
        assert_eq!(code.len(), 87, "case {n} key code length");
        let message = enroll::oath_v2_message(did, &pq_key);
        assert_eq!(message, s(get(k, "oath_message")), "case {n} oath text");

        let hybrid = get(k, "hybrid");
        assert_eq!(s(get(hybrid, "path")), "/api/v1/registry/civic-did/request");
        let theirs = json::parse(s(get(hybrid, "body"))).expect("hybrid body");
        let (theirs_rest, theirs_sig) = split_pq(&theirs);
        assert!(pq::verify(&public, message.as_bytes(), &unb64url(&theirs_sig)), "case {n} Python's oath signature verifies");
        let ours = enroll::civic_did_request_pq(did, &key, &pq_key);
        let (ours_rest, ours_sig) = split_pq(&ours);
        assert_eq!(dumps_compact(&ours_rest).unwrap(), dumps_compact(&theirs_rest).unwrap(), "case {n} hybrid body (Ed25519 signatures exact)");
        assert!(pq::verify(&public, message.as_bytes(), &unb64url(&ours_sig)), "case {n} our oath signature verifies");
        assert!(!pq::verify(&public, enroll::oath_v2_message("did:noesis:nous:other", &pq_key).as_bytes(), &unb64url(&ours_sig)),
            "case {n} the oath signature covers this Nous only");

        let legacy = get(k, "ed25519_only");
        let theirs = json::parse(s(get(legacy, "body"))).expect("legacy body");
        assert_eq!(dumps_compact(&enroll::civic_did_request(did, &key)).unwrap(), dumps_compact(&theirs).unwrap(), "case {n} Ed25519-only body");
    }
}

/// P-OATHPQ-01 (Rust side), on generated seeds and Nous DIDs: the key code is the Ed25519 `x`, a
/// dot and the ML-DSA thumbprint (87 characters, the shape the Grid parses); both oath signatures in
/// the request verify over the text for this Nous and this ML-DSA key, and over no other Nous's text
/// and under no other key. Seed: `PBT_SEED` (printed). Cases: `PBT_CASES` (default 1000).
#[test]
fn p_oathpq_01_key_code_and_hybrid_oath_on_generated_inputs() {
    use ed25519_dalek::{Signature, VerifyingKey};
    use proptest::prelude::*;
    use proptest::test_runner::{Config, RngAlgorithm, TestRng, TestRunner};
    let seed: u64 = std::env::var("PBT_SEED").ok().and_then(|s| s.parse().ok()).unwrap_or_else(|| {
        std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos() as u64
    });
    let cases: u32 = std::env::var("PBT_CASES").ok().and_then(|s| s.parse().ok()).unwrap_or(1000);
    eprintln!("[pq_oath_parity] PBT_SEED={seed} PBT_CASES={cases}");
    let mut bytes = [0u8; 32];
    bytes[..8].copy_from_slice(&seed.to_le_bytes());
    let config = Config { cases, failure_persistence: None, max_shrink_iters: 1000, ..Config::default() };
    let mut runner = TestRunner::new_with_rng(config, TestRng::from_seed(RngAlgorithm::ChaCha, &bytes));
    let b64 = |c: &str| c.len() == 43 && c.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_');
    let strategy = (proptest::array::uniform32(any::<u8>()), proptest::array::uniform32(any::<u8>()), "[a-z0-9_-]{1,24}", 0usize..32);
    runner
        .run(&strategy, |(ed_seed, pq_seed, name, flip)| {
            let (key, pq_key) = (enroll::key_from_seed(&ed_seed), pq::key_from_seed(&pq_seed));
            let did = format!("did:noesis:nous:{name}");
            let code = enroll::public_key_code(&key, &pq_key);
            let (x, kid) = code.split_once('.').expect("a dot");
            prop_assert_eq!(code.len(), 87);
            prop_assert!(b64(x) && b64(kid));
            prop_assert_eq!(x, enroll::public_key_x(&key));
            prop_assert_eq!(kid, pq::kid(&pq_key));

            let message = enroll::oath_v2_message(&did, &pq_key);
            let body = enroll::civic_did_request_pq(&did, &key, &pq_key);
            let Value::Object(o) = &body else { panic!("object") };
            let field = |k: &str| s(json::get(o, k).unwrap()).to_string();
            let ed_sig = Signature::from_slice(&unb64url(&field("oath_signature"))).unwrap();
            let pq_sig = unb64url(&field("oath_signature_pq"));
            let vk: VerifyingKey = key.verifying_key();
            prop_assert!(vk.verify_strict(message.as_bytes(), &ed_sig).is_ok());
            prop_assert!(pq::verify(&pq::public_bytes(&pq_key), message.as_bytes(), &pq_sig));
            prop_assert_eq!(dumps_compact(json::get(o, "pq_public_key_jwk").unwrap()).unwrap(), dumps_compact(&pq::public_jwk(&pq_key)).unwrap());

            let other = enroll::oath_v2_message(&format!("{did}x"), &pq_key);
            prop_assert!(vk.verify_strict(other.as_bytes(), &ed_sig).is_err());
            prop_assert!(!pq::verify(&pq::public_bytes(&pq_key), other.as_bytes(), &pq_sig));
            let mut seed2 = pq_seed;
            seed2[flip] ^= 1;
            prop_assert!(!pq::verify(&pq::public_bytes(&pq::key_from_seed(&seed2)), message.as_bytes(), &pq_sig));
            let mut ed2 = ed_seed;
            ed2[flip] ^= 1;
            prop_assert!(enroll::key_from_seed(&ed2).verifying_key().verify_strict(message.as_bytes(), &ed_sig).is_err());
            prop_assert_ne!(enroll::public_key_code(&key, &pq::key_from_seed(&seed2)), code);
            Ok(())
        })
        .unwrap();
}
