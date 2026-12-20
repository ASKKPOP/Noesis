//! P-POLCONFIG-01/02: authoritative Police intake and conviction duty. No model input.
use crate::{
    brain::Brain,
    configured_obligations::{DutyOperation, DutyState},
    grid::GridLink,
    grid_tools::{GridCaller, Request},
    stage0_dispatch::{IndependentPermit, Workflow},
};
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::sync::{atomic::Ordering, Arc};

const LIMIT: u64 = 9_007_199_254_740_991;
const PATH: &str = "/api/v1/police/officers";
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
enum Action {
    #[serde(rename = "police_execute_sanction")]
    ExecuteSanction,
    #[serde(rename = "police_investigate_complaint")]
    InvestigateComplaint,
    #[serde(rename = "police_investigate_dispute")]
    InvestigateDispute,
}
impl Action {
    fn duty(self) -> DutyOperation {
        match self {
            Self::ExecuteSanction => DutyOperation::PoliceExecuteSanction,
            Self::InvestigateComplaint => DutyOperation::PoliceInvestigateComplaint,
            Self::InvestigateDispute => DutyOperation::PoliceInvestigateDispute,
        }
    }
}
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Candidate {
    action: Action,
    target_id: String,
    officer_law_id: String,
    source_sha256: String,
    sanction_type: Option<String>,
}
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
                b.is_ascii_digit() || (b'a'..=b'f').contains(&b)
            }
        })
}
fn opkey(s: &str) -> bool {
    uuid(s) && s.as_bytes()[14] == b'4' && b"89ab".contains(&s.as_bytes()[19])
}
impl Candidate {
    fn valid(&self) -> bool {
        uuid(&self.target_id)
            && uuid(&self.officer_law_id)
            && hex(&self.source_sha256, 64)
            && match self.action {
                Action::ExecuteSanction => matches!(
                    self.sanction_type.as_deref(),
                    Some("warning" | "exile" | "freeze")
                ),
                _ => self.sanction_type.is_none(),
            }
    }
    fn request(&self, key: &str) -> Option<(Request, Option<&str>)> {
        if !self.valid() || !opkey(key) {
            return None;
        }
        let mut body = json!({"police_cas_version":1,"operation_key":key,"expected_officer_law_id":self.officer_law_id,"expected_source_sha256":self.source_sha256});
        let (path, target) = match self.action {
            Action::ExecuteSanction => (
                format!("/api/v1/police/charge/{}/execute-sanction", self.target_id),
                Some(self.target_id.as_str()),
            ),
            Action::InvestigateComplaint => (
                format!("/api/v1/police/complaint/{}/investigate", self.target_id),
                Some(self.target_id.as_str()),
            ),
            Action::InvestigateDispute => {
                body["source_type"] = json!("marketplace_dispute");
                body["source_ref"] = json!(self.target_id);
                ("/api/v1/police/investigate".into(), None)
            }
        };
        Some((
            Request {
                method: "POST".into(),
                path,
                query: vec![],
                body: Some(noesis_brain::json::parse(&body.to_string())?),
            },
            target,
        ))
    }
}
fn strict(text: &str) -> Option<Value> {
    fn unique(v: &noesis_brain::json::Value) -> bool {
        use noesis_brain::json::Value::*;
        match v {
            Object(fields) => {
                let mut seen = std::collections::HashSet::new();
                fields.iter().all(|(k, v)| seen.insert(k) && unique(v))
            }
            List(values) => values.iter().all(unique),
            _ => true,
        }
    }
    if !unique(&noesis_brain::json::parse(text)?) {
        return None;
    }
    serde_json::from_str(text).ok()
}
fn fields(v: &Value, keys: &[&str]) -> bool {
    v.as_object()
        .is_some_and(|m| m.len() == keys.len() && keys.iter().all(|k| m.contains_key(*k)))
}
const CANDIDATE_FIELDS: [&str; 5] = [
    "action",
    "target_id",
    "officer_law_id",
    "source_sha256",
    "sanction_type",
];
fn snapshot(text: &str, did: &str) -> Option<(u64, Vec<Candidate>)> {
    if did
        .to_ascii_lowercase()
        .starts_with("did:civic:noesis:human:")
    {
        return None;
    }
    let v = strict(text)?;
    if !fields(
        &v,
        &[
            "police_cas_version",
            "civic_did",
            "lifetime_tick",
            "candidates",
            "count",
        ],
    ) || v["police_cas_version"].as_u64() != Some(1)
        || v["civic_did"].as_str() != Some(did)
    {
        return None;
    }
    let now = v["lifetime_tick"].as_u64().filter(|x| *x <= LIMIT)?;
    let list = v["candidates"].as_array()?;
    if list.len() > 300 || v["count"].as_u64() != Some(list.len() as u64) {
        return None;
    }
    let mut rows: Vec<Candidate> = vec![];
    for val in list {
        if !fields(val, &CANDIDATE_FIELDS) {
            return None;
        }
        let row: Candidate = serde_json::from_value(val.clone()).ok()?;
        if !row.valid()
            || rows.iter().any(|r| {
                r.officer_law_id != row.officer_law_id
                    || (r.action == row.action && r.target_id == row.target_id)
            })
        {
            return None;
        }
        rows.push(row);
    }
    Some((now, rows))
}
fn exact_receipt(text: &str, did: &str, row: &Candidate, key: &str, floor: u64) -> bool {
    let Some(v) = strict(text) else { return false };
    if !fields(&v, &["police_cas_version", "civic_did", "receipt"])
        || v["police_cas_version"].as_u64() != Some(1)
        || v["civic_did"].as_str() != Some(did)
    {
        return false;
    }
    let r = &v["receipt"];
    let Some(expected) = serde_json::to_value(row).ok() else {
        return false;
    };
    let mut keys = CANDIDATE_FIELDS.to_vec();
    keys.extend([
        "operation_key",
        "civic_did",
        "result_id",
        "executed_lifetime_tick",
    ]);
    fields(r, &keys)
        && CANDIDATE_FIELDS.iter().all(|k| r[*k] == expected[*k])
        && r["operation_key"].as_str() == Some(key)
        && r["civic_did"].as_str() == Some(did)
        && r["result_id"].as_str().is_some_and(uuid)
        && r["executed_lifetime_tick"]
            .as_u64()
            .is_some_and(|t| floor <= t && t <= LIMIT)
}
fn read(key: Option<&str>) -> Request {
    let mut query = vec![("police_cas".into(), "1".into())];
    if let Some(k) = key {
        query.push(("receipt_operation_key".into(), k.into()));
    }
    Request {
        method: "GET".into(),
        path: PATH.into(),
        query,
        body: None,
    }
}
struct Job {
    row: Candidate,
    key: String,
    floor: u64,
    hold: bool,
    checked: i64,
}
fn init(c: &Connection) -> rusqlite::Result<()> {
    c.execute_batch("CREATE TABLE IF NOT EXISTS local_police_pending (grid TEXT,did TEXT,civic TEXT,action TEXT,target TEXT,job TEXT,key TEXT,floor INTEGER,checked INTEGER,hold INTEGER,PRIMARY KEY(grid,did,civic,key))")
}
fn choose(
    c: &Connection,
    grid: &str,
    did: &str,
    civic: &str,
    view: Option<&(u64, Vec<Candidate>)>,
) -> rusqlite::Result<Option<Job>> {
    init(c)?;
    let tx = c.unchecked_transaction()?;
    let mut rows = {
        let mut s=tx.prepare("SELECT job,key,floor,checked,hold FROM local_police_pending WHERE grid=? AND did=? AND civic=?")?;
        let out = s
            .query_map(params![grid, did, civic], |r| {
                let text: String = r.get(0)?;
                let candidate: Candidate =
                    serde_json::from_str(&text).map_err(|_| rusqlite::Error::InvalidQuery)?;
                let key: String = r.get(1)?;
                let floor: u64 = r.get(2)?;
                let checked: i64 = r.get(3)?;
                let hold: i64 = r.get(4)?;
                if !candidate.valid()
                    || !opkey(&key)
                    || floor > LIMIT
                    || checked < 0
                    || !(0..=1).contains(&hold)
                {
                    return Err(rusqlite::Error::InvalidQuery);
                }
                Ok(Job {
                    row: candidate,
                    key,
                    floor,
                    checked,
                    hold: hold == 1,
                })
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        out
    };
    let checked = rows
        .iter()
        .map(|j| j.checked)
        .max()
        .unwrap_or(0)
        .checked_add(1)
        .ok_or(rusqlite::Error::InvalidQuery)?;
    if let Some((floor, candidates)) = view {
        for row in candidates {
            if !rows.iter().any(|j| j.row == *row) {
                let key=tx.query_row("SELECT lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)),2) || '-8' || substr(hex(randomblob(2)),2) || '-' || hex(randomblob(6)))",[],|r|r.get(0))?;
                tx.execute(
                    "INSERT INTO local_police_pending VALUES (?,?,?,?,?,?,?,?,?,?)",
                    params![
                        grid,
                        did,
                        civic,
                        row.action.duty().name(),
                        row.target_id,
                        serde_json::to_string(row).map_err(|_| rusqlite::Error::InvalidQuery)?,
                        key,
                        floor,
                        checked,
                        false
                    ],
                )?;
                rows.push(Job {
                    row: row.clone(),
                    key,
                    floor: *floor,
                    hold: false,
                    checked,
                });
            }
        }
    }
    // Persist all discovered work and rotate by the oldest poll sequence, independent of boot ticks.
    rows.sort_by_key(|j| {
        (
            j.checked,
            j.row.action.duty().name(),
            j.row.target_id.clone(),
        )
    });
    let Some(job) = rows.into_iter().next() else {
        return Ok(None);
    };
    let next_checked = checked
        .checked_add(1)
        .ok_or(rusqlite::Error::InvalidQuery)?;
    tx.execute(
        "UPDATE local_police_pending SET checked=? WHERE grid=? AND did=? AND civic=? AND key=?",
        params![next_checked, grid, did, civic, job.key],
    )?;
    tx.commit()?;
    Ok(Some(job))
}
impl Brain {
    pub(crate) fn start_configured_police(
        self: &Arc<Self>,
        tick: i64,
    ) -> Option<tokio::task::JoinHandle<()>> {
        if tick % 10 != 0 || self.data_dir.is_none() {
            return None;
        }
        let revision = self.autonomy.started()?;
        let link = self.grid.get()?.clone();
        if self
            .configured_police_inflight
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
                        .configured_police_inflight
                        .store(false, Ordering::SeqCst);
                }
            }
            let _release = Release(brain.clone());
            brain.configured_police(&link, revision, tick).await;
        }))
    }
    async fn configured_police(&self, link: &Arc<GridLink>, revision: u64, tick: i64) {
        let Some(caller) = link.restricted_caller() else {
            return;
        };
        let civic = caller.tokens.civic_did();
        let grid = link.base_url.as_str();
        let current = || {
            self.autonomy.configured()
                && self.autonomy.current(revision)
                && self.grid.get().is_some_and(|l| Arc::ptr_eq(l, link))
        };
        if !current() {
            return;
        }
        let view = caller
            .call(read(None))
            .await
            .ok()
            .filter(|(s, _)| *s == 200)
            .and_then(|(_, t)| snapshot(&t, civic));
        if !current() {
            return;
        }
        let Ok(Some(job)) = self.with_memory(|c| choose(c, grid, &self.did, civic, view.as_ref()))
        else {
            return;
        };
        let alert =
            |state| self.duty_alert(job.row.action.duty(), state, Some(&job.key), None, tick);
        let finish = |done: bool| {
            self.with_memory(|c|if done {c.execute("DELETE FROM local_police_pending WHERE grid=? AND did=? AND civic=? AND key=?",params![grid,self.did,civic,job.key])}else{c.execute("UPDATE local_police_pending SET hold=1 WHERE grid=? AND did=? AND civic=? AND key=?",params![grid,self.did,civic,job.key])})
        };
        let history = caller.call(read(Some(&job.key))).await.ok();
        if !current() {
            alert(DutyState::Paused);
            return;
        }
        if history.as_ref().is_some_and(|(s, t)| {
            *s == 200 && exact_receipt(t, civic, &job.row, &job.key, job.floor)
        }) {
            if finish(true).is_ok() {
                alert(DutyState::Recovered);
            }
            return;
        }
        if job.hold
            || !history.as_ref().is_some_and(|(s, t)| {
                *s == 404 && strict(t) == Some(json!({"error":"police_receipt_not_found"}))
            })
        {
            alert(DutyState::Unavailable);
            return;
        }
        let fresh = caller
            .call(read(None))
            .await
            .ok()
            .filter(|(s, _)| *s == 200)
            .and_then(|(_, t)| snapshot(&t, civic));
        let Some((floor, rows)) = fresh else {
            alert(DutyState::Unavailable);
            return;
        };
        if floor < job.floor || !rows.contains(&job.row) || !current() {
            alert(DutyState::Unavailable);
            return;
        }
        let Some((request, target)) = job.row.request(&job.key) else {
            return;
        };
        let Some(permit) = IndependentPermit::issue(
            Workflow::Police,
            job.row.action.duty().name(),
            target,
            request.clone(),
        ) else {
            return;
        };
        if !self.with_memory(|c|c.execute("UPDATE local_police_pending SET checked=checked WHERE grid=? AND did=? AND civic=? AND key=? AND hold=0 AND floor<=?",params![grid,self.did,civic,job.key,floor])).is_ok_and(|n|n==1){return;}
        let result = permit.send(&caller, request, current).await.ok();
        let done = result
            .as_ref()
            .is_some_and(|(s, t)| *s == 201 && exact_receipt(t, civic, &job.row, &job.key, floor));
        if result.is_some() && finish(done).is_err() {
            alert(DutyState::Uncertain);
            return;
        }
        alert(if done {
            DutyState::Recovered
        } else {
            DutyState::Uncertain
        });
    }
}

#[cfg(test)]
mod readiness;
