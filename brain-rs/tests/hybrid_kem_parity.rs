//! D-PQC-09 (post-quantum plan P3): the Rust Brain's hybrid key agreement — X25519 + ML-KEM-768 for
//! whispers and P2P offers — computes what the Python Brain and the Grid's reference compute: every
//! case of `brain/parity/fixtures/hybrid_kem.json`. Keys, kid, encapsulations, sealed blobs byte for
//! byte, blobs that must not open, the register-kem request (ML-DSA signatures verified, the rest
//! equal), how each answer is read, and the blobs the Grid and Rust sealed with their own randomness.
//! Properties P-KEMPQ-01/02 (verification/PROPERTIES.md).
#![cfg(feature = "pq")]

use noesis_brain::enroll::{self, PqBind};
use noesis_brain::hybrid::{self, HybridError};
use noesis_brain::json::{self, dumps_compact, Value};
use noesis_brain::suite::{kem, pq};

fn fixture() -> Value {
    let path = format!("{}/../brain/parity/fixtures/hybrid_kem.json", env!("CARGO_MANIFEST_DIR"));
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

fn hex(text: &str) -> Vec<u8> {
    (0..text.len()).step_by(2).map(|n| u8::from_str_radix(&text[n..n + 2], 16).unwrap()).collect()
}

fn to_hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn arr<const N: usize>(bytes: &[u8]) -> [u8; N] {
    bytes.try_into().expect("length")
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

struct Party {
    kem: kem::KemKey,
    ek: Vec<u8>,
    x_secret: [u8; 32],
    x_public: [u8; 32],
}

fn parties(doc: &Value) -> Vec<Party> {
    list(get(doc, "keys"))
        .iter()
        .map(|k| {
            let kem = kem::key_from_seed(&arr(&hex(s(get(k, "kem_seed")))));
            let ek = kem::public_bytes(&kem);
            let x_secret = arr(&hex(s(get(k, "x25519_secret"))));
            Party { kem, ek, x_secret, x_public: arr(&hex(s(get(k, "x25519_public")))) }
        })
        .collect()
}

#[test]
fn keys_and_encapsulations_are_python_s() {
    let doc = fixture();
    let keys = list(get(&doc, "keys"));
    assert!(keys.len() >= 4);
    for (n, k) in keys.iter().enumerate() {
        let key = kem::key_from_seed(&arr(&hex(s(get(k, "kem_seed")))));
        assert_eq!(kem::public_bytes(&key).len(), kem::PUBLIC_BYTES);
        assert_eq!(dumps_compact(&kem::public_jwk(&key)).unwrap(), dumps_compact(get(k, "kem_jwk")).unwrap(), "case {n} jwk");
        assert_eq!(kem::kid(&key), s(get(k, "kem_kid")), "case {n} kid");
        assert_eq!(kem::public_bytes_from_jwk(get(k, "kem_jwk")), Some(kem::public_bytes(&key)), "case {n} jwk parses");
        let enc = get(k, "encaps");
        assert_eq!(kem::decapsulate(&key, &hex(s(get(enc, "ct_m")))).map(|x| x.to_vec()), Some(hex(s(get(enc, "ss_m")))), "case {n} decapsulates");
        // The X25519 key of the Ed25519 Brain key: libsodium's conversion.
        let ed = enroll::key_from_seed(&arr(&hex(s(get(k, "ed_seed")))));
        let x_secret = hybrid::x25519_secret_of_ed25519(&ed);
        assert_eq!(to_hex(&x_secret), s(get(k, "x25519_secret")), "case {n} X25519 secret");
        assert_eq!(to_hex(&hybrid::x25519_public(&x_secret)), s(get(k, "x25519_public")), "case {n} X25519 public");
        assert_eq!(hybrid::x25519_public(&x_secret), ed.verifying_key().to_montgomery().to_bytes(), "case {n} Edwards to Montgomery");
    }
}

#[test]
fn whispers_and_p2p_blobs_are_byte_for_byte() {
    let doc = fixture();
    let ps = parties(&doc);
    let whispers = list(get(&doc, "whispers"));
    assert!(whispers.len() >= 5);
    for (n, w) in whispers.iter().enumerate() {
        let (snd, rcp) = (&ps[i(get(w, "sender")) as usize], &ps[i(get(w, "recipient")) as usize]);
        let msg = s(get(w, "message")).as_bytes();
        let blob = hybrid::whisper_seal_with(&snd.x_secret, &rcp.x_public, &rcp.ek, msg, &hex(s(get(w, "ss_m"))), &hex(s(get(w, "ct_m")))).unwrap();
        assert_eq!(to_hex(&blob), s(get(w, "blob")), "whisper {n}");
        assert_eq!(hybrid::whisper_open(&rcp.x_secret, &rcp.kem, &snd.x_public, &blob).unwrap(), msg, "whisper {n} opens");
    }
    let p2p = list(get(&doc, "p2p"));
    assert!(p2p.len() >= 5);
    for (n, p) in p2p.iter().enumerate() {
        let rcp = &ps[i(get(p, "recipient")) as usize];
        let msg = s(get(p, "message")).as_bytes();
        let eph = arr(&hex(s(get(p, "ephemeral_secret"))));
        let blob = hybrid::p2p_seal_with(&eph, &rcp.x_public, &rcp.ek, msg, &hex(s(get(p, "ss_m"))), &hex(s(get(p, "ct_m")))).unwrap();
        assert_eq!(to_hex(&blob), s(get(p, "blob")), "p2p {n}");
        assert_eq!(hybrid::p2p_open(&rcp.x_secret, &rcp.kem, &blob).unwrap(), msg, "p2p {n} opens");
    }
}

#[test]
fn what_must_not_open_does_not() {
    let doc = fixture();
    let ps = parties(&doc);
    let refused = get(&doc, "refused");
    let w = get(refused, "whisper");
    let (snd, rcp) = (&ps[i(get(w, "sender")) as usize], &ps[i(get(w, "recipient")) as usize]);
    let Value::Object(blobs) = get(w, "blobs") else { panic!() };
    assert!(blobs.len() >= 8);
    for (name, b) in blobs {
        assert!(hybrid::whisper_open(&rcp.x_secret, &rcp.kem, &snd.x_public, &hex(s(b))).is_err(), "tampered whisper {name} opened");
    }
    let good = hex(s(get(&list(get(&doc, "whispers"))[1], "blob")));
    let wrong_sender = &ps[i(get(w, "wrong_sender")) as usize];
    assert!(hybrid::whisper_open(&rcp.x_secret, &rcp.kem, &wrong_sender.x_public, &good).is_err(), "a whisper opens under its sender only");
    let wrong = &ps[i(get(w, "wrong_recipient")) as usize];
    assert!(hybrid::whisper_open(&wrong.x_secret, &wrong.kem, &snd.x_public, &good).is_err(), "a whisper opens for its recipient only");
    // One half alone is not enough (P-KEMPQ-01): the right X25519 secret with another KEM key, and the reverse.
    assert!(hybrid::whisper_open(&rcp.x_secret, &wrong.kem, &snd.x_public, &good).is_err());
    assert!(hybrid::whisper_open(&wrong.x_secret, &rcp.kem, &snd.x_public, &good).is_err());

    let p = get(refused, "p2p");
    let rcp = &ps[i(get(p, "recipient")) as usize];
    let Value::Object(blobs) = get(p, "blobs") else { panic!() };
    assert!(blobs.len() >= 9);
    for (name, b) in blobs {
        assert!(hybrid::p2p_open(&rcp.x_secret, &rcp.kem, &hex(s(b))).is_err(), "tampered p2p {name} opened");
    }
    let good = hex(s(get(&list(get(&doc, "p2p"))[1], "blob")));
    let wrong = &ps[i(get(p, "wrong_recipient")) as usize];
    assert!(hybrid::p2p_open(&wrong.x_secret, &wrong.kem, &good).is_err());
    assert!(hybrid::p2p_open(&rcp.x_secret, &wrong.kem, &good).is_err());
    assert!(hybrid::p2p_open(&wrong.x_secret, &rcp.kem, &good).is_err());

    for lo in list(get(refused, "low_order_publics")) {
        let lo: [u8; 32] = arr(&hex(s(lo)));
        assert_eq!(hybrid::whisper_seal(&ps[0].x_secret, &lo, &ps[1].ek, b"x"), Err(HybridError::LowOrder));
        assert_eq!(hybrid::p2p_seal(&lo, &ps[1].ek, b"x"), Err(HybridError::LowOrder));
    }
    let Value::Object(bad) = get(&doc, "bad_jwks") else { panic!() };
    assert!(bad.len() >= 7);
    for (name, jwk) in bad {
        assert_eq!(kem::public_bytes_from_jwk(jwk), None, "bad KEM JWK {name} accepted");
    }
}

#[test]
fn the_bind_request_and_answers_are_python_s() {
    let doc = fixture();
    let keys = list(get(&doc, "keys"));
    let binds = list(get(&doc, "binds"));
    assert!(binds.len() >= 4);
    let mut with_pq = 0;
    for (n, b) in binds.iter().enumerate() {
        let k = &keys[i(get(b, "key")) as usize];
        let kem_key = kem::key_from_seed(&arr(&hex(s(get(k, "kem_seed")))));
        let ed = enroll::key_from_seed(&arr(&hex(s(get(k, "ed_seed")))));
        let (did, now) = (s(get(b, "nous_did")), i(get(b, "now")));
        let message = enroll::kem_bind_message(did, &kem_key, now);
        assert_eq!(message, s(get(b, "message")), "bind {n} text");
        assert_eq!(s(get(b, "path")), "/api/v1/brain/token/register-kem");
        let Value::Object(theirs) = json::parse(s(get(b, "body"))).unwrap() else { panic!() };
        let theirs_rest: Vec<_> = theirs.iter().filter(|(k, _)| k != "signature_pq").cloned().collect();
        let pq_public = match get(b, "pq_jwk") {
            Value::Null => None,
            jwk => Some(unb64url(s(get(jwk, "pub")))),
        };
        // Ed25519 is deterministic: the body without the ML-DSA signature is equal byte for byte.
        // Our ML-DSA key is not in the fixture (only its public half), so ours is signed without one
        // and compared to Python's minus its ML-DSA signature, which must verify.
        let ours = enroll::kem_bind_body(did, &ed, None, &kem_key, now);
        assert_eq!(dumps_compact(&ours).unwrap(), dumps_compact(&Value::Object(theirs_rest)).unwrap(), "bind {n} body");
        match pq_public {
            Some(public) => {
                with_pq += 1;
                let sig = unb64url(s(json::get(&theirs, "signature_pq").expect("signature_pq")));
                assert!(pq::verify(&public, message.as_bytes(), &sig), "bind {n} Python's ML-DSA signature verifies");
            }
            None => assert!(json::get(&theirs, "signature_pq").is_none(), "bind {n}: no ML-DSA key, no signature_pq"),
        }
    }
    assert!(with_pq >= 1 && with_pq < binds.len(), "both shapes of the request are covered");
    // And with an ML-DSA key of ours: the extra signature covers the same text.
    let pq_key = pq::key_from_seed(&[7u8; 32]);
    let kem_key = kem::key_from_seed(&[9u8; 64]);
    let body = enroll::kem_bind_body("did:noesis:nous:x", &enroll::key_from_seed(&[1u8; 32]), Some(&pq_key), &kem_key, 1);
    let Value::Object(o) = body else { panic!() };
    let sig = unb64url(s(json::get(&o, "signature_pq").unwrap()));
    assert!(pq::verify(&pq::public_bytes(&pq_key), enroll::kem_bind_message("did:noesis:nous:x", &kem_key, 1).as_bytes(), &sig));

    for (n, c) in list(get(&doc, "classify")).iter().enumerate() {
        let Value::Object(body) = get(c, "body") else { panic!("body") };
        let got = match enroll::classify_kem_bind(i(get(c, "status")), body) {
            PqBind::Bound => ("bound".to_string(), Value::Null),
            PqBind::Legacy => ("legacy".to_string(), Value::Null),
            PqBind::Wait(r) => ("wait".to_string(), Value::Str(r)),
            PqBind::Refused(r) => ("refused".to_string(), Value::Str(r)),
        };
        let want = list(get(c, "outcome"));
        assert_eq!((got.0.as_str(), &got.1), (s(&want[0]), &want[1]), "classify {n}");
    }
}

/// Blobs the Grid's reference and the Rust Brain sealed with their own randomness (their own
/// ML-KEM encapsulation and ephemeral key) open here — real interop, not only the fixed vectors.
#[test]
fn blobs_made_by_other_languages_open() {
    let doc = fixture();
    let ps = parties(&doc);
    for by in ["made_by_grid", "made_by_rust"] {
        let section = get(&doc, by);
        let (ws, p2ps) = (list(get(section, "whispers")), list(get(section, "p2p")));
        assert!(!ws.is_empty() && !p2ps.is_empty(), "{by} is recorded");
        for w in ws {
            let (snd, rcp) = (&ps[i(get(w, "sender")) as usize], &ps[i(get(w, "recipient")) as usize]);
            let got = hybrid::whisper_open(&rcp.x_secret, &rcp.kem, &snd.x_public, &hex(s(get(w, "blob")))).unwrap();
            assert_eq!(got, s(get(w, "message")).as_bytes(), "{by} whisper");
        }
        for p in p2ps {
            let rcp = &ps[i(get(p, "recipient")) as usize];
            let got = hybrid::p2p_open(&rcp.x_secret, &rcp.kem, &hex(s(get(p, "blob")))).unwrap();
            assert_eq!(got, s(get(p, "message")).as_bytes(), "{by} p2p");
        }
    }
}

/// Writes the `made_by_rust` section (whispers and P2P blobs sealed with Rust's own randomness) to
/// the file `HYBRID_KEM_RECORD_RUST` names; the Python recorder then copies it into the fixture.
#[test]
fn record_made_by_rust() {
    let Ok(out) = std::env::var("HYBRID_KEM_RECORD_RUST") else { return };
    let doc = fixture();
    let ps = parties(&doc);
    let messages = ["", "from rust", "νοῦς — 마음 🧠"];
    let mut ws = Vec::new();
    let mut p2ps = Vec::new();
    for (n, m) in messages.iter().enumerate() {
        let (snd, rcp) = (n % ps.len(), (n + 1) % ps.len());
        let blob = hybrid::whisper_seal(&ps[snd].x_secret, &ps[rcp].x_public, &ps[rcp].ek, m.as_bytes()).unwrap();
        ws.push(Value::Object(vec![
            ("sender".into(), Value::Int(snd as i64)),
            ("recipient".into(), Value::Int(rcp as i64)),
            ("message".into(), Value::Str((*m).into())),
            ("blob".into(), Value::Str(to_hex(&blob))),
        ]));
        let blob = hybrid::p2p_seal(&ps[rcp].x_public, &ps[rcp].ek, m.as_bytes()).unwrap();
        p2ps.push(Value::Object(vec![
            ("recipient".into(), Value::Int(rcp as i64)),
            ("message".into(), Value::Str((*m).into())),
            ("blob".into(), Value::Str(to_hex(&blob))),
        ]));
    }
    let section = Value::Object(vec![("whispers".into(), Value::List(ws)), ("p2p".into(), Value::List(p2ps))]);
    std::fs::write(out, dumps_compact(&section).unwrap()).unwrap();
}

fn runner(name: &str) -> (proptest::test_runner::TestRunner, u32) {
    use proptest::test_runner::{Config, RngAlgorithm, TestRng, TestRunner};
    let seed: u64 = std::env::var("PBT_SEED").ok().and_then(|s| s.parse().ok()).unwrap_or_else(|| {
        std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos() as u64
    });
    let cases: u32 = std::env::var("PBT_CASES").ok().and_then(|s| s.parse().ok()).unwrap_or(1000);
    eprintln!("[hybrid_kem_parity::{name}] PBT_SEED={seed} PBT_CASES={cases}");
    let mut bytes = [0u8; 32];
    bytes[..8].copy_from_slice(&seed.to_le_bytes());
    let config = Config { cases, failure_persistence: None, max_shrink_iters: 1000, ..Config::default() };
    (TestRunner::new_with_rng(config, TestRng::from_seed(RngAlgorithm::ChaCha, &bytes)), cases)
}

/// P-KEMPQ-01/02 on generated inputs: a sealed message opens for its recipient with both of its
/// secrets; flipping any one bit of the blob, or holding only one of the two secrets, opens nothing.
/// Seed: `PBT_SEED` (printed). Cases: `PBT_CASES` (default 1000).
#[test]
fn p_kempq_01_02_seal_open_and_tamper_on_generated_inputs() {
    use proptest::prelude::*;
    let (mut runner, _) = runner("p_kempq_01_02");
    let strategy = (
        proptest::array::uniform32(any::<u8>()), // KEM seed half d
        proptest::array::uniform32(any::<u8>()), // KEM seed half z
        proptest::array::uniform32(any::<u8>()), // recipient X25519 secret
        proptest::array::uniform32(any::<u8>()), // sender / ephemeral X25519 secret
        proptest::array::uniform32(any::<u8>()), // encapsulation randomness m
        proptest::collection::vec(any::<u8>(), 0..300),
        any::<prop::sample::Index>(),
        0u8..8,
        any::<bool>(),
    );
    runner
        .run(&strategy, |(d, z, rs, ss, m, msg, at, bit, whisper)| {
            let mut seed = [0u8; 64];
            seed[..32].copy_from_slice(&d);
            seed[32..].copy_from_slice(&z);
            let key = kem::key_from_seed(&seed);
            let ek = kem::public_bytes(&key);
            let (ct, ss_m) = kem::encapsulate_with(&ek, &m).unwrap();
            let rpub = hybrid::x25519_public(&rs);
            let spub = hybrid::x25519_public(&ss);
            let blob = if whisper {
                hybrid::whisper_seal_with(&ss, &rpub, &ek, &msg, &ss_m, &ct).unwrap()
            } else {
                hybrid::p2p_seal_with(&ss, &rpub, &ek, &msg, &ss_m, &ct).unwrap()
            };
            let open = |secret: &[u8; 32], k: &kem::KemKey, b: &[u8]| {
                if whisper { hybrid::whisper_open(secret, k, &spub, b) } else { hybrid::p2p_open(secret, k, b) }
            };
            prop_assert_eq!(open(&rs, &key, &blob).unwrap(), msg.clone());
            let mut bad = blob.clone();
            let idx = at.index(bad.len());
            bad[idx] ^= 1 << bit;
            prop_assert!(open(&rs, &key, &bad).is_err(), "a flipped bit at {} opened", idx);
            let mut other_seed = seed;
            other_seed[0] ^= 1;
            prop_assert!(open(&rs, &kem::key_from_seed(&other_seed), &blob).is_err(), "the X25519 half alone opened it");
            let mut other_x = rs;
            other_x[1] ^= 1;
            prop_assert!(open(&other_x, &key, &blob).is_err(), "the ML-KEM half alone opened it");
            Ok(())
        })
        .unwrap();
}

/// P-KEMPQ-01 for the combiner: changing either shared secret, or any field of the transcript,
/// changes the key and the nonce.
#[test]
fn p_kempq_01_combiner_binds_every_input() {
    use proptest::prelude::*;
    let (mut runner, _) = runner("p_kempq_01_combiner");
    let strategy = (proptest::collection::vec(any::<u8>(), 32 * 4 + 1184 + 1088), 0usize..6, any::<prop::sample::Index>());
    runner
        .run(&strategy, |(bytes, field, at)| {
            let (ssx, rest) = bytes.split_at(32);
            let (ssm, rest) = rest.split_at(32);
            let (pka, rest) = rest.split_at(32);
            let (pkr, rest) = rest.split_at(32);
            let (ek, ct) = rest.split_at(1184);
            let base = hybrid::combine(ssx, ssm, hybrid::WHISPER_LABEL, pka, pkr, ek, ct);
            let mut parts: Vec<Vec<u8>> = vec![ssx.to_vec(), ssm.to_vec(), pka.to_vec(), pkr.to_vec(), ek.to_vec(), ct.to_vec()];
            let idx = at.index(parts[field].len());
            parts[field][idx] ^= 1;
            let changed = hybrid::combine(&parts[0], &parts[1], hybrid::WHISPER_LABEL, &parts[2], &parts[3], &parts[4], &parts[5]);
            prop_assert_ne!(base.0, changed.0);
            prop_assert_ne!(base.1, changed.1);
            prop_assert_ne!(base, hybrid::combine(ssx, ssm, hybrid::P2P_LABEL, pka, pkr, ek, ct), "the label separates the two uses");
            Ok(())
        })
        .unwrap();
}
