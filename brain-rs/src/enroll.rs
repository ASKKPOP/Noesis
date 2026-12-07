//! Brain enrolment with a Grid (port piece P2, D-V3-39), the pure part: what the Python Brain's
//! `wire/enrollment.py` and `wire/token_manager.py` compute, byte for byte (Ed25519 is
//! deterministic, RFC 8032, so signatures match PyNaCl exactly). Fixture:
//! `brain/parity/fixtures/enrollment.json`.
//!
//! The Brain holds its own Ed25519 key (a 32-byte seed in `brain-wire.key`). Once the Portal →
//! Polis registration is approved it asks for its Civic-DID with an oath signed by that key, then
//! registers the same key as its bearer-token key, and from then on signs short-lived JWTs (suite.rs).
//! The I/O (the key file, the requests, the waiting) is the server's (`server/src/grid.rs`).

use ed25519_dalek::{Signer, SigningKey};

use crate::json::{self, dumps_compact, Object, Value};

pub const KEY_FILENAME: &str = "brain-wire.key";
pub const CIVIC_DID_FILENAME: &str = "civic-did";
pub const NOUS_CIVIC_OATH: &str = "I pledge to uphold the Genesis Grid civic charter.";
pub const APPROVAL_POLL_SECONDS: u64 = 30;
/// A token lives 24 hours and is replaced one hour before it ends.
pub const TOKEN_TTL_SECONDS: i64 = 24 * 60 * 60;
pub const ROTATE_BEFORE_EXPIRY_SECONDS: i64 = 60 * 60;

/// `base64.urlsafe_b64encode(data).rstrip(b"=")`.
pub fn b64url(data: &[u8]) -> String {
    const A: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    let mut out = String::with_capacity(data.len().div_ceil(3) * 4);
    for chunk in data.chunks(3) {
        let b = [chunk[0], *chunk.get(1).unwrap_or(&0), *chunk.get(2).unwrap_or(&0)];
        let n = (u32::from(b[0]) << 16) | (u32::from(b[1]) << 8) | u32::from(b[2]);
        let chars = chunk.len() + 1;
        for i in 0..chars {
            out.push(A[((n >> (18 - 6 * i)) & 63) as usize] as char);
        }
    }
    out
}

pub fn key_from_seed(seed: &[u8; 32]) -> SigningKey {
    SigningKey::from_bytes(seed)
}

/// `public_key_x`: the public key as the JWK `x` value (what the sponsor files in the Portal).
pub fn public_key_x(key: &SigningKey) -> String {
    b64url(key.verifying_key().as_bytes())
}

/// `public_jwk` (algorithm and order: `suite.rs`, D-PQC-02).
pub use crate::suite::public_jwk;

/// The compact JWS with the key id (`suite.rs`, D-PQC-02).
pub use crate::suite::compact_jws;

/// The Civic-DID request body (`_request_civic_did_once`): the oath signed with the Brain's key.
pub fn civic_did_request(nous_did: &str, key: &SigningKey) -> Value {
    Value::Object(vec![
        ("existence_did".into(), Value::Str(nous_did.into())),
        ("civic_oath".into(), Value::Str(NOUS_CIVIC_OATH.into())),
        ("existence_public_key_jwk".into(), public_jwk(key)),
        ("existence_key_signature".into(), Value::Str(compact_jws(key, NOUS_CIVIC_OATH.as_bytes()))),
    ])
}

/// The token-registration body (`_register_token`): the fields, then `signature` over their
/// compact JSON in this order (the Grid verifies JSON.stringify of them).
pub fn token_register_body(nous_did: &str, civic_did: &str, key: &SigningKey, now: i64) -> Value {
    let fields = vec![
        ("brain_did".to_string(), Value::Str(nous_did.into())),
        ("civic_did".to_string(), Value::Str(civic_did.into())),
        ("public_key_jwk".to_string(), public_jwk(key)),
        ("issued_at".to_string(), Value::Int(now)),
        ("expires_at".to_string(), Value::Int(now + TOKEN_TTL_SECONDS)),
    ];
    let canonical = dumps_compact(&Value::Object(fields.clone())).expect("no floats here");
    let signature = b64url(&key.sign(canonical.as_bytes()).to_bytes());
    let mut body = fields;
    body.push(("signature".into(), Value::Str(signature)));
    Value::Object(body)
}

/// `TokenManager.create`: the bearer JWT `{iss, sub, iat, exp, scope}` at `now`; (token, expires_at).
pub fn bearer_token(existence_did: &str, civic_did: &str, key: &SigningKey, now: i64) -> (String, i64) {
    let exp = now + TOKEN_TTL_SECONDS;
    let payload = Value::Object(vec![
        ("iss".into(), Value::Str(existence_did.into())),
        ("sub".into(), Value::Str(civic_did.into())),
        ("iat".into(), Value::Int(now)),
        ("exp".into(), Value::Int(exp)),
        ("scope".into(), Value::Str("brain_wire".into())),
    ]);
    (compact_jws(key, dumps_compact(&payload).expect("no floats here").as_bytes()), exp)
}

/// `TokenManager._should_rotate`: a token is replaced from one hour before it ends.
pub fn should_rotate(expires_at: i64, now: i64) -> bool {
    now >= expires_at - ROTATE_BEFORE_EXPIRY_SECONDS
}

/// What a Grid answer to the Civic-DID request means (`classify`, P-ENROLL-02).
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Outcome {
    /// 201, or 409 that echoes the Civic-DID.
    Issued(String),
    /// Approval pending, rate-limited or a server-side failure: asking again can succeed.
    Wait(String),
    /// Anything else: waiting will not fix it.
    Refused(String),
}

/// `classify(status, body)`; `body` is the answer as `_json` reads it (`{}` when not an object).
pub fn classify(status: i64, body: &Object) -> Outcome {
    if let Some(Value::Str(civic)) = json::get(body, "civic_did") {
        if status == 201 || status == 409 {
            return Outcome::Issued(civic.clone());
        }
    }
    let error = json::get(body, "error");
    if status == 403 && error == Some(&Value::Str("portal_approval_required".into())) {
        return Outcome::Wait("portal_approval_required".into());
    }
    if status == 429 || (500..=599).contains(&status) {
        return Outcome::Wait(format!("grid_busy_http_{status}"));
    }
    let shown = match error {
        None | Some(Value::Null) => "None".to_string(),
        Some(Value::Str(s)) => s.clone(),
        Some(other) => crate::pytext::py_repr(other),
    };
    Outcome::Refused(format!("http_{status} {shown}"))
}

/// What a token-registration answer means: done, wait (a reason), or refused (a reason).
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Registration {
    Done,
    Wait(String),
    Refused(String),
}

pub fn classify_registration(status: i64, body: &Object) -> Registration {
    if status == 200 {
        return Registration::Done;
    }
    if status == 429 || (500..=599).contains(&status) {
        return Registration::Wait(format!("grid_busy_http_{status}"));
    }
    let shown = match json::get(body, "error") {
        None | Some(Value::Null) => "None".to_string(),
        Some(Value::Str(s)) => s.clone(),
        Some(other) => crate::pytext::py_repr(other),
    };
    Registration::Refused(format!("brain token registration refused: http_{status} {shown}"))
}

/// `_json(resp)`: the answer as an object; `{}` for an empty, unreadable or non-object body.
pub fn read_body(text: &str) -> Object {
    match json::parse(text) {
        Some(Value::Object(o)) => o,
        _ => Object::new(),
    }
}

/// `models_for_provider`: the (small, primary, large) models a Brain joining a Grid uses
/// (2026-12-01). The Grid's Local AI settings (`local_ai`) name local models and apply only to an
/// Ollama Brain. A Claude Brain uses the Claude model its owner chose (`LLM_MODEL`, a `claude-`
/// name) or the sentinel `qwen3:4b`, which the Claude branch reads as "not chosen".
pub fn models_for_provider(claude: bool, local_ai: &Object, env_model: Option<&str>) -> [Value; 3] {
    if claude {
        let chosen = match env_model {
            Some(m) if m.starts_with("claude-") => m.to_string(),
            _ => "qwen3:4b".to_string(),
        };
        return [Value::Str(chosen.clone()), Value::Str(chosen.clone()), Value::Str(chosen)];
    }
    let pick = |k: &str| json::get(local_ai, k).cloned().unwrap_or_else(|| Value::Str("qwen3:4b".into()));
    [pick("small_model"), pick("primary_model"), pick("large_model")]
}

// ── D-PQC-06: the ML-DSA-44 bearer-token key (`wire/enrollment.py`, byte for byte) ─────────────

pub const PQ_KEY_FILENAME: &str = "brain-token-pq.key";
pub const PQ_BIND_PURPOSE: &str = "noesis-brain-pq-key-v1";

/// What a Grid answer to register-pq means (`classify_pq_bind`, P-BRAINPQ-03).
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PqBind {
    /// 200: sign bearer tokens with the ML-DSA-44 key.
    Bound,
    /// 404, or 401 `did_required`: a Grid without the route (before D-PQC-06; an unknown route meets
    /// its DID gate): keep Ed25519 tokens. A Grid with the route never says `did_required` here.
    Legacy,
    /// Rate-limited or a server-side failure: ask again.
    Wait(String),
    /// Anything else: waiting will not fix it.
    Refused(String),
}

pub fn classify_pq_bind(status: i64, body: &Object) -> PqBind {
    if status == 200 {
        return PqBind::Bound;
    }
    if status == 404 || (status == 401 && matches!(json::get(body, "error"), Some(Value::Str(e)) if e == "did_required")) {
        return PqBind::Legacy;
    }
    if status == 429 || (500..=599).contains(&status) {
        return PqBind::Wait(format!("grid_busy_http_{status}"));
    }
    let shown = match json::get(body, "error") {
        None | Some(Value::Null) => "None".to_string(),
        Some(Value::Str(s)) => s.clone(),
        Some(other) => crate::pytext::py_repr(other),
    };
    PqBind::Refused(format!("http_{status} {shown}"))
}

/// `pq_bind_message`: `{"purpose":…,"brain_did":…,"pq_public_key_jwk":{kty,alg,pub},"issued_at":…}`.
#[cfg(feature = "pq")]
pub fn pq_bind_message(nous_did: &str, pq_key: &crate::suite::pq::PqKey, now: i64) -> String {
    dumps_compact(&Value::Object(vec![
        ("purpose".into(), Value::Str(PQ_BIND_PURPOSE.into())),
        ("brain_did".into(), Value::Str(nous_did.into())),
        ("pq_public_key_jwk".into(), crate::suite::pq::public_jwk(pq_key)),
        ("issued_at".into(), Value::Int(now)),
    ]))
    .expect("no floats here")
}

/// `pq_bind_body`: the fields, the Ed25519 signature and the ML-DSA-44 one, over the same text.
#[cfg(feature = "pq")]
pub fn pq_bind_body(nous_did: &str, key: &SigningKey, pq_key: &crate::suite::pq::PqKey, now: i64) -> Value {
    let message = pq_bind_message(nous_did, pq_key, now);
    Value::Object(vec![
        ("brain_did".into(), Value::Str(nous_did.into())),
        ("pq_public_key_jwk".into(), crate::suite::pq::public_jwk(pq_key)),
        ("issued_at".into(), Value::Int(now)),
        ("signature".into(), Value::Str(b64url(&key.sign(message.as_bytes()).to_bytes()))),
        ("signature_pq".into(), Value::Str(b64url(&crate::suite::pq::sign(pq_key, message.as_bytes())))),
    ])
}

// ── D-PQC-09: the ML-KEM-768 key for hybrid whispers and P2P offers ───────────────────────────

pub const KEM_KEY_FILENAME: &str = "brain-kem.key";
pub const KEM_BIND_PURPOSE: &str = "noesis-brain-kem-key-v1";

/// What a Grid answer to register-kem means (`classify_kem_bind`, P-KEMPQ-03): the same reading as
/// register-pq — 200 bound, 404 a Grid before D-PQC-09, 429/5xx wait, anything else refused. A
/// refused KEM key does not stop the Brain: it stays classical.
pub fn classify_kem_bind(status: i64, body: &Object) -> PqBind {
    classify_pq_bind(status, body)
}

/// `kem_bind_message`: `{"purpose":…,"brain_did":…,"kem_public_key_jwk":{kty,alg,pub},"issued_at":…}`.
#[cfg(feature = "pq")]
pub fn kem_bind_message(nous_did: &str, kem_key: &crate::suite::kem::KemKey, now: i64) -> String {
    dumps_compact(&Value::Object(vec![
        ("purpose".into(), Value::Str(KEM_BIND_PURPOSE.into())),
        ("brain_did".into(), Value::Str(nous_did.into())),
        ("kem_public_key_jwk".into(), crate::suite::kem::public_jwk(kem_key)),
        ("issued_at".into(), Value::Int(now)),
    ]))
    .expect("no floats here")
}

/// `kem_bind_body`: the fields and the Ed25519 signature, plus the ML-DSA-44 one when `pq_key` is
/// given (the Grid requires it once a token key is bound).
#[cfg(feature = "pq")]
pub fn kem_bind_body(nous_did: &str, key: &SigningKey, pq_key: Option<&crate::suite::pq::PqKey>, kem_key: &crate::suite::kem::KemKey, now: i64) -> Value {
    let message = kem_bind_message(nous_did, kem_key, now);
    let mut body = vec![
        ("brain_did".into(), Value::Str(nous_did.into())),
        ("kem_public_key_jwk".into(), crate::suite::kem::public_jwk(kem_key)),
        ("issued_at".into(), Value::Int(now)),
        ("signature".into(), Value::Str(b64url(&key.sign(message.as_bytes()).to_bytes()))),
    ];
    if let Some(pq_key) = pq_key {
        body.push(("signature_pq".into(), Value::Str(b64url(&crate::suite::pq::sign(pq_key, message.as_bytes())))));
    }
    Value::Object(body)
}

/// `TokenManager.create` with the ML-DSA-44 key: the same payload, signed with it.
#[cfg(feature = "pq")]
pub fn bearer_token_pq(existence_did: &str, civic_did: &str, pq_key: &crate::suite::pq::PqKey, now: i64) -> (String, i64) {
    let exp = now + TOKEN_TTL_SECONDS;
    let payload = Value::Object(vec![
        ("iss".into(), Value::Str(existence_did.into())),
        ("sub".into(), Value::Str(civic_did.into())),
        ("iat".into(), Value::Int(now)),
        ("exp".into(), Value::Int(exp)),
        ("scope".into(), Value::Str("brain_wire".into())),
    ]);
    (crate::suite::pq::compact_jws(pq_key, dumps_compact(&payload).expect("no floats here").as_bytes()), exp)
}

// ── D-PQC-07: the Brain key code and the hybrid civic oath (`wire/enrollment.py`) ──────────────

pub const KEY_CODE_FILENAME: &str = "brain-key-code";
pub const OATH_V2_PURPOSE: &str = "noesis-civic-oath-v2";

/// `public_key_code`: what the sponsor files (P-OATHPQ-01) — the Ed25519 `x`, a dot, the
/// ML-DSA-44 key's RFC 7638 thumbprint.
#[cfg(feature = "pq")]
pub fn public_key_code(key: &SigningKey, pq_key: &crate::suite::pq::PqKey) -> String {
    format!("{}.{}", public_key_x(key), crate::suite::pq::kid(pq_key))
}

/// `oath_v2_message`: `{"purpose":…,"existence_did":…,"civic_oath":…,"pq_public_key_jwk":{kty,alg,pub}}`.
#[cfg(feature = "pq")]
pub fn oath_v2_message(nous_did: &str, pq_key: &crate::suite::pq::PqKey) -> String {
    dumps_compact(&Value::Object(vec![
        ("purpose".into(), Value::Str(OATH_V2_PURPOSE.into())),
        ("existence_did".into(), Value::Str(nous_did.into())),
        ("civic_oath".into(), Value::Str(NOUS_CIVIC_OATH.into())),
        ("pq_public_key_jwk".into(), crate::suite::pq::public_jwk(pq_key)),
    ]))
    .expect("no floats here")
}

/// `civic_did_request_body` with an ML-DSA-44 key: the Ed25519 oath, then the hybrid oath (both
/// keys sign `oath_v2_message`). Without one the body is `civic_did_request`.
#[cfg(feature = "pq")]
pub fn civic_did_request_pq(nous_did: &str, key: &SigningKey, pq_key: &crate::suite::pq::PqKey) -> Value {
    let Value::Object(mut body) = civic_did_request(nous_did, key) else { unreachable!("an object") };
    let message = oath_v2_message(nous_did, pq_key);
    body.push(("pq_public_key_jwk".into(), crate::suite::pq::public_jwk(pq_key)));
    body.push(("oath_signature".into(), Value::Str(b64url(&key.sign(message.as_bytes()).to_bytes()))));
    body.push(("oath_signature_pq".into(), Value::Str(b64url(&crate::suite::pq::sign(pq_key, message.as_bytes())))));
    Value::Object(body)
}
