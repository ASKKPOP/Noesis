//! P-H4DELIVERY-01/02: trusted internal joined-Grid H4 delivery under paired activation.
#![allow(dead_code)] // Caller wiring is supplied by the paired activation scheduler.
use crate::{brain::Brain, h4_force_telos::VerifiedH4Scope};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use noesis_brain::{
    hybrid,
    suite::kem::{self, KemKey},
};
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

const ROUTE: &str = "/api/v1/brain/h4-delivery";
const MAX: usize = 512 * 1024;
const LIMIT: u64 = 9_007_199_254_740_991;
const FIELDS: [&str; 13] = [
    "force_telos_version",
    "grid_name",
    "target_did",
    "civic_did",
    "operator_id",
    "tier",
    "request_id",
    "expected_revision",
    "key_sha256",
    "command_sha256",
    "claim_id",
    "claimed_at",
    "claim_expires_at",
];
const SCHEMA: &str = "CREATE TABLE IF NOT EXISTS h4_delivery_receipts (
    grid_name TEXT NOT NULL, target_did TEXT NOT NULL, civic_did TEXT NOT NULL,
    request_id TEXT NOT NULL, claim_json TEXT NOT NULL, receipt_json TEXT NOT NULL,
    audit_event_hash TEXT,
    PRIMARY KEY(grid_name,target_did,civic_did,request_id))";

fn digest(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}
fn strict(raw: &[u8]) -> Option<Value> {
    crate::goal_sharing_consent::strict(std::str::from_utf8(raw).ok()?)
}
fn fields(v: &Value, keys: &[&str]) -> bool {
    v.as_object()
        .is_some_and(|obj| obj.len() == keys.len() && keys.iter().all(|k| obj.contains_key(*k)))
}
fn projection(v: &Value, keys: &[&str]) -> Value {
    Value::Object(
        keys.iter()
            .map(|key| ((*key).into(), v[*key].clone()))
            .collect(),
    )
}
fn uint(v: &Value) -> Option<u64> {
    v.as_u64().filter(|x| *x <= LIMIT)
}
fn uuid(v: &Value) -> bool {
    v.as_str()
        .is_some_and(crate::activity_grid_candidates::uuid)
}
fn hash(v: &Value) -> bool {
    v.as_str().is_some_and(crate::activity_grid_candidates::sha)
}
fn blob(v: &Value) -> Option<Vec<u8>> {
    let s = v.as_str().filter(|s| !s.is_empty() && s.len() <= MAX)?;
    let bytes = URL_SAFE_NO_PAD.decode(s).ok()?;
    (URL_SAFE_NO_PAD.encode(&bytes) == s).then_some(bytes)
}
fn unix_seconds() -> Option<f64> {
    Some(
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .ok()?
            .as_secs_f64(),
    )
}
struct Window {
    started: Instant,
    received: Instant,
    wall: f64,
    wall_now: fn() -> Option<f64>,
}
impl Window {
    fn applied_at(&self, claim: &Value) -> Option<u64> {
        let now = (self.wall_now)()?;
        let mono = Instant::now();
        let elapsed = mono.checked_duration_since(self.received)?.as_secs_f64();
        let since_start = mono.checked_duration_since(self.started)?.as_secs_f64();
        let claimed = uint(&claim["claimed_at"])? as f64;
        let expires = uint(&claim["claim_expires_at"])? as f64;
        if since_start > 30.0
            || elapsed > 30.0
            || self.wall < claimed
            || self.wall > expires
            || now < self.wall
            || now > expires
            || (now - self.wall - elapsed).abs() > 1.0
            || self.wall + elapsed > expires
        {
            return None;
        }
        Some(now as u64)
    }
}
struct Recipient<'a> {
    grid: &'a str,
    did: &'a str,
    civic: &'a str,
    ed_x: &'a str,
    secret: &'a [u8; 32],
    kem: &'a KemKey,
}

fn open_claim(
    raw: &[u8],
    recipient: &Recipient<'_>,
    window: &Window,
) -> Option<(Value, Value, VerifiedH4Scope)> {
    let outer = strict(raw)?;
    let mut keys = FIELDS.to_vec();
    keys.extend(["command_ciphertext", "authorization_ciphertext"]);
    if !fields(&outer, &keys) {
        return None;
    }
    let claim = projection(&outer, &FIELDS);
    if uint(&claim["force_telos_version"]) != Some(1)
        || claim["grid_name"].as_str() != Some(recipient.grid)
        || claim["target_did"].as_str() != Some(recipient.did)
        || claim["civic_did"].as_str() != Some(recipient.civic)
        || recipient.civic.is_empty()
        || !uuid(&claim["request_id"])
        || !uuid(&claim["claim_id"])
        || uint(&claim["expected_revision"])? >= LIMIT
        || uint(&claim["claim_expires_at"])?.checked_sub(uint(&claim["claimed_at"])?) != Some(30)
        || !hash(&claim["command_sha256"])
    {
        return None;
    }
    let issuer = VerifiedH4Scope {
        grid_name: recipient.grid.into(),
        target_did: recipient.did.into(),
        operator_id: claim["operator_id"].as_str()?.into(),
        tier: u8::try_from(uint(&claim["tier"])?).ok()?,
    };
    issuer.binding(recipient.grid, recipient.did).ok()?;
    let kem_pub = URL_SAFE_NO_PAD.encode(kem::public_bytes(recipient.kem));
    let fingerprint = digest(json!([recipient.ed_x, kem_pub]).to_string().as_bytes());
    let command_cipher = blob(&outer["command_ciphertext"])?;
    if claim["key_sha256"].as_str() != Some(&fingerprint)
        || claim["command_sha256"].as_str() != Some(&digest(&command_cipher))
    {
        return None;
    }
    window.applied_at(&claim)?;
    let auth_bytes = hybrid::h4_open(
        recipient.secret,
        recipient.kem,
        &blob(&outer["authorization_ciphertext"])?,
    )
    .ok()?;
    let mut expected_auth = claim.clone();
    expected_auth.as_object_mut()?.remove("force_telos_version");
    expected_auth["purpose"] = json!("noesis-h4-telos-claim-v1");
    if strict(&auth_bytes)? != expected_auth {
        return None;
    }
    let command_bytes = hybrid::h4_open(recipient.secret, recipient.kem, &command_cipher).ok()?;
    let inner = strict(&command_bytes)?;
    if !fields(&inner, &["purpose", "issuer", "recipient", "command"]) {
        return None;
    }
    let command = inner["command"].as_object()?;
    let mut bound = command.clone();
    for key in [
        "force_telos_version",
        "grid_name",
        "target_did",
        "request_id",
        "expected_revision",
    ] {
        bound.insert(key.into(), claim[key].clone());
    }
    let expected = json!({
        "purpose":"noesis-h4-telos-command-v1",
        "issuer": projection(&claim, &["grid_name","target_did","operator_id","tier"]),
        "recipient": projection(&claim, &["civic_did","key_sha256"]),
        "command": bound,
    });
    if inner != expected {
        return None;
    }
    Some((claim, inner["command"].clone(), issuer))
}

const RECEIPT_BINDING: [&str; 7] = [
    "force_telos_version",
    "grid_name",
    "target_did",
    "request_id",
    "claim_id",
    "command_sha256",
    "expected_revision",
];

fn receipt_valid(receipt: &Value, claim: &Value, result: &Value, scope: [&str; 4]) -> bool {
    let [grid, did, civic, request] = scope;
    let mut keys = RECEIPT_BINDING.to_vec();
    keys.extend([
        "applied_at",
        "revision",
        "telos_hash_before",
        "telos_hash_after",
    ]);
    if !fields(claim, &FIELDS)
        || !fields(receipt, &keys)
        || claim["grid_name"].as_str() != Some(grid)
        || claim["target_did"].as_str() != Some(did)
        || claim["civic_did"].as_str() != Some(civic)
        || claim["request_id"].as_str() != Some(request)
        || uint(&claim["force_telos_version"]) != Some(1)
        || !uuid(&claim["claim_id"])
        || !hash(&claim["command_sha256"])
        || !hash(&receipt["telos_hash_before"])
        || !hash(&receipt["telos_hash_after"])
        || !RECEIPT_BINDING.iter().all(|key| claim[key] == receipt[key])
    {
        return false;
    }
    let (Some(expected), Some(revision), Some(start), Some(end), Some(applied)) = (
        uint(&claim["expected_revision"]),
        uint(&receipt["revision"]),
        uint(&claim["claimed_at"]),
        uint(&claim["claim_expires_at"]),
        uint(&receipt["applied_at"]),
    ) else {
        return false;
    };
    expected < LIMIT
        && end.checked_sub(start) == Some(30)
        && (start..=end).contains(&applied)
        && (expected..=expected + 1).contains(&revision)
        && (revision != expected || receipt["telos_hash_before"] == receipt["telos_hash_after"])
        && *result
            == json!({"did":did,"request_id":request,"revision":revision,
            "telos_hash_before":receipt["telos_hash_before"],"telos_hash_after":receipt["telos_hash_after"]})
}

fn persist_receipt(
    conn: &Connection,
    claim: &Value,
    result: &Value,
    window: &Window,
) -> Result<(), String> {
    // P-H4DELIVERY-02: part of the same local transaction as the profile mutation.
    let mut receipt = projection(
        claim,
        &[
            "force_telos_version",
            "grid_name",
            "target_did",
            "request_id",
            "claim_id",
            "command_sha256",
            "expected_revision",
        ],
    );
    for key in ["revision", "telos_hash_before", "telos_hash_after"] {
        receipt[key] = result[key].clone();
    }
    receipt["applied_at"] = json!(window.applied_at(claim).ok_or("expired H4 claim")?);
    let text = |key: &str| claim[key].as_str().ok_or("invalid H4 claim");
    if !receipt_valid(
        &receipt,
        claim,
        result,
        [
            text("grid_name")?,
            text("target_did")?,
            text("civic_did")?,
            text("request_id")?,
        ],
    ) {
        return Err("invalid H4 receipt".into());
    }
    conn.execute(
        "INSERT INTO h4_delivery_receipts VALUES (?,?,?,?,?,?,NULL)",
        params![
            claim["grid_name"].as_str(),
            claim["target_did"].as_str(),
            claim["civic_did"].as_str(),
            claim["request_id"].as_str(),
            claim.to_string(),
            receipt.to_string()
        ],
    )
    .map_err(|_| "H4 receipt unavailable")?;
    Ok(())
}

async fn post(
    client: &reqwest::Client,
    origin: &str,
    bearer: &str,
    path: &str,
    body: &Value,
) -> Option<(u16, Vec<u8>)> {
    let mut response = client
        .post(format!("{origin}{path}"))
        .bearer_auth(bearer)
        .header("Content-Type", "application/json")
        .body(body.to_string())
        .timeout(Duration::from_secs(10))
        .send()
        .await
        .ok()?;
    let status = response.status().as_u16();
    let mut raw = Vec::new();
    while let Some(chunk) = response.chunk().await.ok()? {
        if raw.len().checked_add(chunk.len())? > MAX {
            return None;
        }
        raw.extend_from_slice(&chunk);
    }
    Some((status, raw))
}

#[derive(Debug, Eq, PartialEq)]
pub(crate) enum Outcome {
    Held,
    Empty,
    Applied,
    Completed,
}

/// Trusted internal delivery. The existing enrolled ML-KEM key is supplied by the joined runtime.
/// A claimed but locally uncommitted request is never reapplied or acknowledged after ambiguity.
pub(crate) async fn deliver_once(
    brain: &Brain,
    kem: &KemKey,
    allow_claim: impl Fn() -> bool,
) -> Outcome {
    deliver(brain, kem, allow_claim)
        .await
        .unwrap_or(Outcome::Held)
}
async fn deliver(brain: &Brain, kem: &KemKey, allow_claim: impl Fn() -> bool) -> Option<Outcome> {
    let link = brain.grid.get()?;
    brain.data_dir.as_ref()?;
    let (ed_x, secret) = link.tokens.h4_recipient(&brain.did)?;
    let civic = link.tokens.civic_did();
    let origin = crate::stage0_release::joined_https_origin(&link.base_url)?;
    let client = crate::tls::client_builder()
        .redirect(reqwest::redirect::Policy::none())
        .no_proxy()
        .build()
        .ok()?;
    let pending: Option<(String, String, String, Option<String>)> = {
        let conn = brain.lock_ledger();
        conn.execute_batch(SCHEMA).ok()?;
        conn.query_row(
            "SELECT request_id,claim_json,receipt_json,(SELECT response_json FROM durable_telos_requests WHERE request_id=h4_delivery_receipts.request_id) FROM h4_delivery_receipts WHERE grid_name=? AND target_did=? AND civic_did=? AND audit_event_hash IS NULL ORDER BY request_id LIMIT 1",
            params![brain.grid_name,brain.did,civic], |row| Ok((row.get(0)?,row.get(1)?,row.get(2)?,row.get(3)?))
        ).optional().ok()?
    };
    if let Some((request, claim, encoded, result)) = pending {
        if !uuid(&json!(request)) {
            return None;
        }
        let receipt = strict(encoded.as_bytes())?;
        if !receipt_valid(
            &receipt,
            &strict(claim.as_bytes())?,
            &strict(result?.as_bytes())?,
            [&brain.grid_name, &brain.did, civic, &request],
        ) {
            return None;
        }
        let path = format!("{ROUTE}/{request}/receipt");
        let (status, raw) = post(&client, &origin, &link.tokens.token(), &path, &receipt).await?;
        let reply = strict(&raw)?;
        if status != 200
            || !hash(&reply["audit_event_hash"])
            || reply
                != json!({
                    "force_telos_version":1,"request_id":request,"status":"completed","audit_event_hash":reply["audit_event_hash"]
                })
        {
            return None;
        }
        brain.lock_ledger().execute(
            "UPDATE h4_delivery_receipts SET audit_event_hash=? WHERE grid_name=? AND target_did=? AND civic_did=? AND request_id=? AND receipt_json=? AND audit_event_hash IS NULL",
            params![reply["audit_event_hash"].as_str(),brain.grid_name,brain.did,civic,request,encoded]
        ).ok()?;
        return Some(Outcome::Completed);
    }
    if !allow_claim() {
        return Some(Outcome::Held);
    }
    let started = Instant::now();
    let (status, raw) = post(
        &client,
        &origin,
        &link.tokens.token(),
        &format!("{ROUTE}/claim"),
        &json!({"force_telos_version":1}),
    )
    .await?;
    let window = Window {
        started,
        received: Instant::now(),
        wall: unix_seconds()?,
        wall_now: unix_seconds,
    };
    if status != 200 {
        return Some(if status == 204 {
            Outcome::Empty
        } else {
            Outcome::Held
        });
    }
    let recipient = Recipient {
        grid: &brain.grid_name,
        did: &brain.did,
        civic,
        ed_x: &ed_x,
        secret: &secret,
        kem,
    };
    let (claim, command, issuer) = open_claim(&raw, &recipient, &window)?;
    if !allow_claim()
        || !brain
            .grid
            .get()
            .is_some_and(|current| std::sync::Arc::ptr_eq(current, link))
    {
        return Some(Outcome::Held);
    }
    let mut profile = brain.lock_telos();
    let conn = brain.lock_ledger();
    crate::h4_force_telos::apply_verified_h4_delivery(
        &conn,
        &brain.grid_name,
        &brain.did,
        &mut profile,
        &issuer,
        command.to_string().as_bytes(),
        Some(&|tx, result| persist_receipt(tx, &claim, result, &window)),
    )
    .ok()?;
    Some(Outcome::Applied)
}

struct DeliverRelease<'a>(&'a crate::grid::GridLink);
impl Drop for DeliverRelease<'_> {
    fn drop(&mut self) {
        self.0
            .h4_inflight
            .store(false, std::sync::atomic::Ordering::SeqCst);
    }
}
impl Brain {
    /// Run at a scheduler tick. A false paired authorization can reconcile an already applied
    /// receipt, but will never ask the Grid to claim or execute a new private replacement.
    pub(crate) fn start_h4_delivery(
        self: &std::sync::Arc<Self>,
        tick: i64,
        allow_claim: impl Fn(&Brain) -> bool + Send + Sync + 'static,
    ) -> Option<tokio::task::JoinHandle<()>> {
        use std::sync::{atomic::Ordering, Arc};
        if tick % 10 != 0 || self.data_dir.is_none() {
            return None;
        }
        let link = self.grid.get()?.clone();
        link.h4_kem.as_ref()?;
        if link
            .h4_inflight
            .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
            .is_err()
        {
            return None;
        }
        let brain = self.clone();
        Some(tokio::spawn(async move {
            let _guard = DeliverRelease(&link);
            let Some(kem) = link.h4_kem.as_ref() else {
                return;
            };
            let _ = deliver_once(&brain, kem, || {
                allow_claim(&brain)
                    && brain
                        .grid
                        .get()
                        .is_some_and(|current| Arc::ptr_eq(current, &link))
            })
            .await;
        }))
    }
}

#[cfg(test)]
mod tests;
