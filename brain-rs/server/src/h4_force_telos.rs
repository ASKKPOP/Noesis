//! P-H4TELOS-01/02: exact application of a transport-verified H4 command.
//!
//! No inbound local HTTP, tool, or RPC path constructs this authority. The internal authenticated
//! joined-Grid delivery boundary supplies it after checking the existing operator grant and target.
use crate::brain::Brain;
use noesis_brain::telos::TelosManager;
use rusqlite::Connection;
use serde::Deserialize;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

const LIMIT: u64 = 9_007_199_254_740_991;

#[derive(Clone, Debug)]
pub(crate) struct VerifiedH4Scope {
    pub(crate) grid_name: String,
    pub(crate) target_did: String,
    pub(crate) operator_id: String,
    pub(crate) tier: u8,
}
impl VerifiedH4Scope {
    pub(crate) fn binding(&self, grid: &str, did: &str) -> Result<String, String> {
        if grid.is_empty()
            || did.is_empty()
            || !grid.is_ascii()
            || !did.is_ascii()
            || self.grid_name != grid
            || self.target_did != did
            || !matches!(self.tier, 4 | 5)
            || !self
                .operator_id
                .to_ascii_lowercase()
                .strip_prefix("op:")
                .is_some_and(crate::activity_grid_candidates::uuid)
        {
            return Err("H4 issuer scope mismatch".into());
        }
        let scope = json!([grid, did, self.operator_id, self.tier]).to_string();
        Ok(format!("{:x}", Sha256::digest(scope.as_bytes())))
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct NewTelos {
    short_term: Vec<String>,
    medium_term: Vec<String>,
    long_term: Vec<String>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Command {
    force_telos_version: u8,
    target_did: String,
    grid_name: String,
    request_id: String,
    expected_revision: u64,
    new_telos: NewTelos,
}

pub(crate) fn apply_verified_h4(
    conn: &Connection,
    grid: &str,
    did: &str,
    profile: &mut TelosManager,
    issuer: &VerifiedH4Scope,
    bytes: &[u8],
) -> Result<Value, String> {
    apply_verified_h4_delivery(conn, grid, did, profile, issuer, bytes, None)
}

pub(crate) fn apply_verified_h4_delivery(
    conn: &Connection,
    grid: &str,
    did: &str,
    profile: &mut TelosManager,
    issuer: &VerifiedH4Scope,
    bytes: &[u8],
    delivery: Option<crate::durable_telos::H4Delivery<'_>>,
) -> Result<Value, String> {
    let binding = issuer.binding(grid, did)?;
    let command: Command = serde_json::from_slice(bytes).map_err(|_| "invalid H4 command")?;
    if command.force_telos_version != 1
        || command.target_did != did
        || command.grid_name != grid
        || !crate::activity_grid_candidates::uuid(&command.request_id)
        || command.expected_revision > LIMIT
    {
        return Err("invalid H4 command".into());
    }
    let reviewed = [
        ("short_term", 0.8f64, command.new_telos.short_term),
        ("medium_term", 0.5f64, command.new_telos.medium_term),
        ("long_term", 0.3f64, command.new_telos.long_term),
    ];
    if reviewed
        .iter()
        .map(|(_, _, rows)| rows.len())
        .sum::<usize>()
        > 1000
        || reviewed
            .iter()
            .flat_map(|(_, _, rows)| rows.iter())
            .any(|s| s.trim().is_empty() || s.chars().count() > 4000)
    {
        return Err("invalid H4 replacement".into());
    }
    // Match the established Python H4 from_yaml priorities and insertion order.
    let mut goals = Vec::new();
    for (kind, priority, rows) in reviewed {
        for (i, text) in rows.into_iter().enumerate() {
            goals.push(json!({"description":text,"goal_type":kind,"priority":(priority-i as f64*0.05).max(0.1)}));
        }
    }
    let replacement = json!({"did":did,"request_id":command.request_id,"expected_revision":command.expected_revision,
                             "action":"replace","goals":goals});
    let receipt = crate::durable_telos::request_bound_with_delivery(
        conn,
        did,
        profile,
        &replacement,
        "operator",
        Some(&binding),
        delivery,
    )?;
    Ok(
        json!({"force_telos_version":1,"grid_name":grid,"target_did":did,"request_id":receipt["request_id"],
              "revision":receipt["revision"],"telos_hash_before":receipt["telos_hash_before"],"telos_hash_after":receipt["telos_hash_after"]}),
    )
}

impl Brain {
    pub(crate) fn apply_verified_h4(
        &self,
        issuer: &VerifiedH4Scope,
        command: &[u8],
    ) -> Result<Value, String> {
        if self.data_dir.is_none() {
            return Err("durable Telos profile unavailable".into());
        }
        let mut profile = self.lock_telos();
        apply_verified_h4(
            &self.lock_ledger(),
            &self.grid_name,
            &self.did,
            &mut profile,
            issuer,
            command,
        )
    }
}

#[cfg(test)]
mod tests;
