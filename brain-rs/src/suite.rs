//! D-PQC-02 (post-quantum plan P1, crypto agility) — the ONE place in the Rust Brain that names a
//! signature algorithm, the mirror of `brain/src/noesis_brain/crypto/suite.py` byte for byte
//! (fixture `brain/parity/fixtures/enrollment.json`). The Brain's public JWK, its key id and every
//! JWS it makes come from here, so moving to ML-DSA (P2) is a new row in `SUITES`.
//! CI gate: `scripts/check-crypto-suite.mjs`.
//!
//! `kid` is the RFC 7638 JWK thumbprint of the public key (SHA-256, base64url).

use ed25519_dalek::{Signer, SigningKey};
use sha2::{Digest, Sha256};

use crate::enroll::b64url;
use crate::json::Value;

pub struct Suite {
    pub id: &'static str,
    pub alg: &'static str,
    pub kty: &'static str,
    pub crv: &'static str,
}

pub const SUITES: &[Suite] = &[Suite {
    id: "ed25519",
    alg: "EdDSA",
    kty: "OKP",
    crv: "Ed25519",
}];
pub const BRAIN_SUITE: &str = "ed25519";

fn brain() -> &'static Suite {
    SUITES
        .iter()
        .find(|s| s.id == BRAIN_SUITE)
        .expect("the Brain suite is in SUITES")
}

/// The Brain's public key as a JWK: `kty, crv, x, alg`, in that order.
pub fn public_jwk(key: &SigningKey) -> Value {
    let s = brain();
    Value::Object(vec![
        ("kty".into(), Value::Str(s.kty.into())),
        ("crv".into(), Value::Str(s.crv.into())),
        (
            "x".into(),
            Value::Str(b64url(key.verifying_key().as_bytes())),
        ),
        ("alg".into(), Value::Str(s.alg.into())),
    ])
}

/// RFC 7638 thumbprint: `{"crv":…,"kty":…,"x":…}` (required members, sorted, no spaces), SHA-256.
pub fn kid(key: &SigningKey) -> String {
    let s = brain();
    let canonical = format!(
        r#"{{"crv":"{}","kty":"{}","x":"{}"}}"#,
        s.crv,
        s.kty,
        b64url(key.verifying_key().as_bytes())
    );
    b64url(&Sha256::digest(canonical.as_bytes()))
}

/// PyJWT's compact JWS with the key id: `b64url({"alg":…,"kid":…,"typ":"JWT"}) . b64url(payload) . b64url(sig)`.
pub fn compact_jws(key: &SigningKey, payload: &[u8]) -> String {
    let header = format!(
        r#"{{"alg":"{}","kid":"{}","typ":"JWT"}}"#,
        brain().alg,
        kid(key)
    );
    let signing_input = format!("{}.{}", b64url(header.as_bytes()), b64url(payload));
    let signature = key.sign(signing_input.as_bytes());
    format!("{signing_input}.{}", b64url(&signature.to_bytes()))
}
