//! P-RSTYPEBFINAL-01: exact approved own sponsorship and durable receipt.
use crate::{
    brain::Brain,
    configured_obligations::{DutyOperation, DutyState},
    grid::GridLink,
    grid_tools::{GridCaller, Request},
    stage0_dispatch::{IndependentPermit, Workflow},
};
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use serde_json::json;
use sha2::{Digest, Sha256};
use std::sync::{atomic::Ordering, Arc};
const MINE: &str = "/api/v1/registry/type-b/sponsor/finalization";
const LIMIT: u64 = 9_007_199_254_740_991;
const COOLDOWN: u64 = 50;
fn hex(s: &str, n: usize) -> bool {
    s.len() == n
        && s.bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}
fn uuid(s: &str) -> bool {
    s.len() == 36
        && s.bytes().enumerate().all(|(i, b)| {
            if [8, 13, 18, 23].contains(&i) {
                b == b'-'
            } else {
                b.is_ascii_hexdigit()
            }
        })
}
fn hash(s: &str) -> String {
    format!("{:x}", Sha256::digest(s.as_bytes()))
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
struct Decision {
    request_id: String,
    type_b_did: String,
    sponsor_civic_did: String,
    portal_approval_id: String,
    brain_key_sha256: String,
    pq_key_sha256: Option<String>,
    filed_lifetime_tick: u64,
    eligible_lifetime_tick: u64,
    approval_lifetime_tick: u64,
    bond_amount_wei: String,
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
struct Card {
    decision: Decision,
    approval_sha256: String,
}
impl Card {
    fn valid(&self, me: &str, now: u64) -> bool {
        let d = &self.decision;
        hex(&d.request_id, 32)
            && d.type_b_did
                .strip_prefix("did:noesis:nous:typeb:")
                .is_some_and(|s| hex(s, 16))
            && d.sponsor_civic_did == me
            && uuid(&d.portal_approval_id)
            && hex(&d.brain_key_sha256, 64)
            && d.pq_key_sha256.as_deref().is_none_or(|s| hex(s, 64))
            && d.eligible_lifetime_tick.checked_sub(d.filed_lifetime_tick) == Some(20160)
            && d.eligible_lifetime_tick <= d.approval_lifetime_tick
            && d.approval_lifetime_tick <= now
            && now <= LIMIT
            && d.bond_amount_wei
                .parse::<u64>()
                .is_ok_and(|n| n > 0 && n <= LIMIT && n.to_string() == d.bond_amount_wei)
            && serde_json::to_string(d).is_ok_and(|s| hash(&s) == self.approval_sha256)
    }
    fn key(&self) -> String {
        let h = hash(&format!("type-b-finalization:{}", self.approval_sha256));
        format!(
            "{}-{}-4{}-8{}-{}",
            &h[..8],
            &h[8..12],
            &h[13..16],
            &h[17..20],
            &h[20..32]
        )
    }
}
#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Snapshot {
    finalization_cas_version: u32,
    sponsor_civic_did: String,
    lifetime_tick: u64,
    decisions: Vec<Card>,
    count: usize,
}
fn snapshot(raw: &str, me: &str) -> Option<Snapshot> {
    let s: Snapshot = serde_json::from_str(raw).ok()?;
    let mut ids = std::collections::HashSet::new();
    (me.starts_with("did:civic:noesis:")
        && !me
            .to_ascii_lowercase()
            .starts_with("did:civic:noesis:human:")
        && s.finalization_cas_version == 1
        && s.sponsor_civic_did == me
        && s.lifetime_tick <= LIMIT
        && s.count == s.decisions.len()
        && s.count <= 100
        && s.decisions
            .iter()
            .all(|b| b.valid(me, s.lifetime_tick) && ids.insert(&b.decision.request_id)))
    .then_some(s)
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Receipt {
    finalization_cas_version: u32,
    grid_name: String,
    sponsor_civic_did: String,
    operation_key: String,
    request_id: String,
    type_b_did: String,
    portal_approval_id: String,
    approval_sha256: String,
    finalized_lifetime_tick: u64,
    status: String,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Envelope {
    receipt: Receipt,
}
fn receipt(raw: &str, grid: &str, me: &str, b: &Card, floor: u64) -> bool {
    serde_json::from_str::<Envelope>(raw).is_ok_and(|Envelope { receipt: r }| {
        r.finalization_cas_version == 1
            && r.grid_name == grid
            && r.sponsor_civic_did == me
            && r.operation_key == b.key()
            && r.request_id == b.decision.request_id
            && r.type_b_did == b.decision.type_b_did
            && r.portal_approval_id == b.decision.portal_approval_id
            && r.approval_sha256 == b.approval_sha256
            && r.finalized_lifetime_tick <= LIMIT
            && r.finalized_lifetime_tick >= floor.max(b.decision.approval_lifetime_tick)
            && r.status == "sponsored"
    })
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Missing {
    error: String,
}
fn table(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch("CREATE TABLE IF NOT EXISTS local_pending_type_b_finalizations(did TEXT,grid TEXT,sponsor TEXT,id TEXT,card TEXT,floor INTEGER,checked INTEGER,PRIMARY KEY(did,grid,sponsor,id))")
}
fn select(
    conn: &Connection,
    did: &str,
    grid: &str,
    me: &str,
    s: &Snapshot,
) -> rusqlite::Result<Option<(Card, u64)>> {
    table(conn)?;
    let tx = rusqlite::Transaction::new_unchecked(conn, rusqlite::TransactionBehavior::Immediate)?;
    let mut stmt=tx.prepare("SELECT id,card,floor,checked FROM local_pending_type_b_finalizations WHERE did=? AND grid=? AND sponsor=?")?;
    let rows = stmt.query_map(params![did, grid, me], |r| {
        Ok((
            r.get::<_, String>(0)?,
            r.get::<_, String>(1)?,
            r.get::<_, u64>(2)?,
            r.get::<_, u64>(3)?,
        ))
    })?;
    let mut all = std::collections::HashMap::new();
    for row in rows {
        let (id, raw, floor, checked) = row?;
        let b: Card = serde_json::from_str(&raw).map_err(|_| rusqlite::Error::InvalidQuery)?;
        if b.decision.request_id != id || !b.valid(me, floor) || checked < floor || checked > LIMIT
        {
            return Err(rusqlite::Error::InvalidQuery);
        }
        all.insert(id, (b, floor, Some(checked)));
    }
    drop(stmt);
    for b in &s.decisions {
        all.entry(b.decision.request_id.clone())
            .or_insert_with(|| (b.clone(), s.lifetime_tick, None));
    }
    let Some((b, floor, _)) = all
        .into_values()
        .filter(|(_, _, c)| {
            c.is_none_or(|t| {
                s.lifetime_tick
                    .checked_sub(t)
                    .is_some_and(|n| n >= COOLDOWN)
            })
        })
        .min_by_key(|(b, _, c)| (*c, b.decision.request_id.clone()))
    else {
        return Ok(None);
    };
    let raw = serde_json::to_string(&b).map_err(|_| rusqlite::Error::InvalidQuery)?;
    tx.execute("INSERT INTO local_pending_type_b_finalizations VALUES(?,?,?,?,?,?,?) ON CONFLICT(did,grid,sponsor,id) DO UPDATE SET checked=excluded.checked",params![did,grid,me,b.decision.request_id,raw,floor,s.lifetime_tick])?;
    tx.commit()?;
    Ok(Some((b, floor)))
}
fn complete(conn: &Connection, did: &str, grid: &str, me: &str, b: &Card) -> rusqlite::Result<()> {
    let raw = serde_json::to_string(b).map_err(|_| rusqlite::Error::InvalidQuery)?;
    conn.execute("DELETE FROM local_pending_type_b_finalizations WHERE did=? AND grid=? AND sponsor=? AND id=? AND card=?",params![did,grid,me,b.decision.request_id,raw])?;
    Ok(())
}
impl Brain {
    pub(crate) fn start_configured_type_b_finalize(
        self: &Arc<Self>,
        tick: i64,
    ) -> Option<tokio::task::JoinHandle<()>> {
        if tick % 10 != 0 || !self.autonomy.configured() {
            return None;
        }
        let revision = self.autonomy.started()?;
        let link = self.grid.get()?.clone();
        if self
            .configured_type_b_finalize_inflight
            .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
            .is_err()
        {
            return None;
        }
        let brain = self.clone();
        Some(tokio::spawn(async move {
            struct Release(Arc<Brain>);
            impl Drop for Release {
                fn drop(&mut self) {
                    self.0
                        .configured_type_b_finalize_inflight
                        .store(false, Ordering::SeqCst);
                }
            }
            let _release = Release(brain.clone());
            if brain
                .configured_type_b_finalize(&link, revision, tick)
                .await
                .is_none()
                && brain.autonomy.current(revision)
            {
                brain.duty_alert(
                    DutyOperation::TypeBFinalize,
                    DutyState::Unavailable,
                    None,
                    None,
                    tick,
                );
            }
        }))
    }
    async fn configured_type_b_finalize(
        &self,
        link: &Arc<GridLink>,
        revision: u64,
        tick: i64,
    ) -> Option<()> {
        let caller = link.restricted_caller()?;
        let me = caller.tokens.civic_did();
        let current = || {
            self.autonomy.configured()
                && self.autonomy.current(revision)
                && self.grid.get().is_some_and(|g| Arc::ptr_eq(g, link))
                && caller.tokens.civic_did() == me
        };
        let read = |id: Option<&str>| {
            let mut query = vec![("finalization_cas".into(), "1".into())];
            if let Some(id) = id {
                query.push(("receipt_operation_key".into(), id.into()));
            }
            caller.call(Request {
                method: "GET".into(),
                path: MINE.into(),
                query,
                body: None,
            })
        };
        let (200, raw) = read(None).await.ok()? else {
            return None;
        };
        let view = snapshot(&raw, me)?;
        if !current() {
            return Some(());
        }
        let Some((bond, floor)) = self
            .with_memory(|c| select(c, &self.did, &link.base_url, me, &view))
            .ok()?
        else {
            return Some(());
        };
        let (status, raw) = read(Some(&bond.key())).await.ok()?;
        if !current() {
            return Some(());
        }
        if status == 200 && receipt(&raw, &self.grid_name, me, &bond, floor) {
            self.with_memory(|c| complete(c, &self.did, &link.base_url, me, &bond))
                .ok()?;
            self.duty_alert(
                DutyOperation::TypeBFinalize,
                DutyState::Recovered,
                Some(&bond.decision.request_id),
                None,
                tick,
            );
            return Some(());
        }
        if status != 404
            || !serde_json::from_str::<Missing>(&raw)
                .is_ok_and(|r| r.error == "finalization_receipt_not_found")
        {
            return None;
        }
        let (200, raw) = read(None).await.ok()? else {
            return None;
        };
        let fresh = snapshot(&raw, me)?;
        if fresh.lifetime_tick < view.lifetime_tick
            || !fresh.decisions.contains(&bond)
            || !current()
        {
            return None;
        }
        let request=Request{method:"POST".into(),path:format!("/api/v1/registry/type-b/sponsor/{}/finalize",bond.decision.request_id),query:vec![],
          body:noesis_brain::json::parse(&json!({"finalization_cas_version":1,"operation_key":bond.key(),"expected_approval_sha256":bond.approval_sha256}).to_string())};
        let permit = IndependentPermit::issue(
            Workflow::Registry,
            "registry_type_b_finalize",
            Some(&bond.decision.request_id),
            request.clone(),
        )?;
        if !current() {
            return Some(());
        }
        let ok = permit
            .send(&caller, request, current)
            .await
            .is_ok_and(|(s, r)| s == 201 && receipt(&r, &self.grid_name, me, &bond, floor));
        if ok {
            self.with_memory(|c| complete(c, &self.did, &link.base_url, me, &bond))
                .ok()?;
        }
        self.duty_alert(
            DutyOperation::TypeBFinalize,
            if ok {
                DutyState::Recovered
            } else {
                DutyState::Uncertain
            },
            Some(&bond.decision.request_id),
            None,
            tick,
        );
        Some(())
    }
}

#[cfg(test)]
mod readiness;
