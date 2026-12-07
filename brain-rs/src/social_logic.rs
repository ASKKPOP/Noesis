//! The pure rules of the social cycle: who counts as a trusted peer (`social_logic.py`,
//! P-SOCIAL-01..04) and what a Nous commits when it votes (`governance/commit_reveal.py`,
//! D-12-02).

use sha2::{Digest, Sha256};

use crate::json::{get, Value};

/// `MAX_PEERS`.
pub const MAX_PEERS: usize = 3;

/// `trusted_peers` with no held weights (nothing pushes them to a Brain on a Grid): the Grid's hot
/// ties, then its warm ties. Never the Nous itself, never a DID twice, at most [`MAX_PEERS`];
/// anything malformed is ignored.
pub fn trusted_peers(ties: &[Value], me: &str) -> Vec<String> {
    let mut peers: Vec<String> = Vec::new();
    for bucket in ["hot", "warm"] {
        for tie in ties {
            let Value::Object(tie) = tie else { continue };
            if !matches!(get(tie, "warmth_bucket"), Some(Value::Str(b)) if b == bucket) {
                continue;
            }
            let Some(Value::Str(did)) = get(tie, "counterparty_did") else { continue };
            if did != me && !peers.contains(did) && peers.len() < MAX_PEERS {
                peers.push(did.clone());
            }
        }
    }
    peers
}

/// `DID_RE`: `did:noesis:<name>` or `did:noesis:nous:<id>`, never a person's.
pub fn is_nous_did(did: &str) -> bool {
    let did = did.to_ascii_lowercase();
    let Some(rest) = did.strip_prefix("did:noesis:") else { return false };
    let name = |c: u8| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'_' || c == b'-';
    let plain = !rest.is_empty() && rest.bytes().all(name);
    let existence = rest
        .strip_prefix("nous:")
        .is_some_and(|id| id.bytes().next().is_some_and(name) && id.bytes().all(|c| name(c) || c == b':'));
    plain || existence
}

/// `compute_commit_hash`: `sha256(choice|nonce|voter_did)` in lowercase hex; nothing where Python
/// refuses the input.
pub fn commit_hash(choice: &str, nonce: &str, voter_did: &str) -> Option<String> {
    let nonce_ok = nonce.len() == 32 && nonce.bytes().all(|c| c.is_ascii_hexdigit());
    if !matches!(choice, "yes" | "no" | "abstain") || !nonce_ok || !is_nous_did(voter_did) {
        return None;
    }
    let digest = Sha256::digest(format!("{choice}|{}|{voter_did}", nonce.to_ascii_lowercase()).as_bytes());
    Some(digest.iter().map(|b| format!("{b:02x}")).collect())
}
