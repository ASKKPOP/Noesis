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

/// D-PQC-06 (post-quantum plan P2, step 3b): the Brain's ML-DSA-44 bearer-token key (FIPS 204),
/// kept next to its Ed25519 key. Only with feature `pq` (the server program; the Mac app's
/// static library does not carry aws-lc). The key is a 32-byte seed; its JWK is `kty, alg, pub`
/// and its `kid` the RFC 7638 thumbprint of `{alg, kty, pub}` — the Python Brain's, byte for byte.
#[cfg(feature = "pq")]
pub mod pq {
    use aws_lc_rs::signature::KeyPair;
    use aws_lc_rs::signature::{PqdsaKeyPair, UnparsedPublicKey, ML_DSA_44, ML_DSA_44_SIGNING};
    use sha2::{Digest, Sha256};

    use crate::enroll::b64url;
    use crate::json::Value;

    pub const TOKEN_SUITE: &str = "ml-dsa-44";
    pub const TOKEN_ALG: &str = "ML-DSA-44";
    pub const TOKEN_KTY: &str = "AKP";
    pub const SIGNATURE_BYTES: usize = 2420;

    pub struct PqKey(PqdsaKeyPair);

    /// The ML-DSA-44 key of a 32-byte seed (FIPS 204 KeyGen from ξ: the same seed gives the same key
    /// in every language).
    pub fn key_from_seed(seed: &[u8; 32]) -> PqKey {
        PqKey(PqdsaKeyPair::from_seed(&ML_DSA_44_SIGNING, seed).expect("a 32-byte seed is an ML-DSA-44 key"))
    }

    pub fn public_bytes(key: &PqKey) -> Vec<u8> {
        key.0.public_key().as_ref().to_vec()
    }

    /// The token key as a JWK: `kty, alg, pub`, in that order.
    pub fn public_jwk(key: &PqKey) -> Value {
        Value::Object(vec![
            ("kty".into(), Value::Str(TOKEN_KTY.into())),
            ("alg".into(), Value::Str(TOKEN_ALG.into())),
            ("pub".into(), Value::Str(b64url(&public_bytes(key)))),
        ])
    }

    /// RFC 7638 thumbprint: `{"alg":…,"kty":"AKP","pub":…}`, SHA-256.
    pub fn kid(key: &PqKey) -> String {
        let canonical = format!(r#"{{"alg":"{TOKEN_ALG}","kty":"{TOKEN_KTY}","pub":"{}"}}"#, b64url(&public_bytes(key)));
        b64url(&Sha256::digest(canonical.as_bytes()))
    }

    /// A pure ML-DSA-44 signature (empty context) of `msg`. Randomised (hedged), so two signatures
    /// of one message differ; both verify.
    pub fn sign(key: &PqKey, msg: &[u8]) -> Vec<u8> {
        let mut sig = vec![0u8; SIGNATURE_BYTES];
        let n = key.0.sign(msg, &mut sig).expect("ML-DSA-44 signs");
        sig.truncate(n);
        sig
    }

    /// True when `sig` is a valid ML-DSA-44 signature of `msg` under the raw public key `public`.
    pub fn verify(public: &[u8], msg: &[u8], sig: &[u8]) -> bool {
        UnparsedPublicKey::new(&ML_DSA_44, public).verify(msg, sig).is_ok()
    }

    /// The compact JWS `b64url({"alg":"ML-DSA-44","kid":…,"typ":"JWT"}) . b64url(payload) . b64url(sig)`.
    pub fn compact_jws(key: &PqKey, payload: &[u8]) -> String {
        let header = format!(r#"{{"alg":"{TOKEN_ALG}","kid":"{}","typ":"JWT"}}"#, kid(key));
        let signing_input = format!("{}.{}", b64url(header.as_bytes()), b64url(payload));
        let sig = sign(key, signing_input.as_bytes());
        format!("{signing_input}.{}", b64url(&sig))
    }
}
