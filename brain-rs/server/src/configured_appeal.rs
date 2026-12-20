//! P-RSAPPEAL-01/02: a local owner-reviewed exact appeal; grounds never enter model prompts.
use crate::{
    brain::Brain,
    configured_obligations::{DutyOperation, DutyState},
    grid::GridLink,
    grid_tools::{GridCaller, Request},
    stage0_dispatch::{IndependentPermit, Workflow},
};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::sync::{atomic::Ordering, Arc};
const LIMIT: u64 = 9_007_199_254_740_991;
const PATH: &str = "/api/v1/gov/appeal";
fn hash(s: &str) -> String {
    format!("{:x}", Sha256::digest(s.as_bytes()))
}
fn sha(s: &str) -> bool {
    s.len() == 64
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
        && s.as_bytes()[14] == b'4'
        && b"89ab".contains(&s.as_bytes()[19])
}
fn generic_uuid(s: &str) -> bool {
    s.len() == 36
        && s.bytes().enumerate().all(|(i, b)| {
            if [8, 13, 18, 23].contains(&i) {
                b == b'-'
            } else {
                b.is_ascii_hexdigit()
            }
        })
}
fn grounds(s: &str) -> bool {
    !s.is_empty()
        && s.trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}') == s
        && s.encode_utf16().count() <= 4000
}
#[derive(Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Approval {
    did: String,
    revision: u64,
    operation_key: String,
    sanction_id: String,
    expected_sanction_sha256: String,
    grounds: String,
}
impl Approval {
    fn valid(&self) -> bool {
        !self.did.is_empty()
            && self.revision <= LIMIT
            && uuid(&self.operation_key)
            && uuid(&self.sanction_id)
            && sha(&self.expected_sanction_sha256)
            && grounds(&self.grounds)
    }
    fn request(&self) -> Option<Request> {
        if !self.valid() {
            return None;
        }
        Some(Request{method:"POST".into(),path:PATH.into(),query:vec![],body:Some(noesis_brain::json::parse(&json!({"appeal_cas_version":1,"operation_key":self.operation_key,"sanction_id":self.sanction_id,"expected_sanction_sha256":self.expected_sanction_sha256,"grounds":self.grounds}).to_string())?)})
    }
}
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Sanction {
    sanction_id: String,
    charge_id: String,
    trial_case_id: String,
    sanction_type: String,
    alleged_law_id: String,
    executed_tick: u64,
}
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Card {
    sanction: Sanction,
    sanction_sha256: String,
}
impl Card {
    fn valid(&self, now: u64) -> bool {
        let s = &self.sanction;
        uuid(&s.sanction_id)
            && [&s.charge_id, &s.trial_case_id, &s.alleged_law_id]
                .iter()
                .all(|v| generic_uuid(v))
            && matches!(
                s.sanction_type.as_str(),
                "warning" | "fine" | "freeze" | "exile"
            )
            && s.executed_tick <= now
            && serde_json::to_string(s)
                .ok()
                .is_some_and(|v| hash(&v) == self.sanction_sha256)
    }
}
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Scope {
    appeal_cas_version: u8,
    civic_did: String,
    lifetime_tick: u64,
    sanctions: Vec<Card>,
    count: usize,
}
fn scope(text: &str, civic: &str) -> Option<Scope> {
    let s: Scope = serde_json::from_str(text).ok()?;
    let mut seen = std::collections::HashSet::new();
    (s.appeal_cas_version == 1
        && s.civic_did == civic
        && !civic
            .to_ascii_lowercase()
            .starts_with("did:civic:noesis:human:")
        && s.lifetime_tick <= LIMIT
        && s.count == s.sanctions.len()
        && s.count <= 100
        && s.sanctions
            .iter()
            .all(|c| c.valid(s.lifetime_tick) && seen.insert(&c.sanction.sanction_id)))
    .then_some(s)
}
fn exact_scope(text: &str, civic: &str, grant: &Approval) -> Option<u64> {
    let view = scope(text, civic)?;
    (view.count == 1
        && view.sanctions[0].sanction.sanction_id == grant.sanction_id
        && view.sanctions[0].sanction_sha256 == grant.expected_sanction_sha256)
        .then_some(view.lifetime_tick)
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Receipt {
    appeal_cas_version: u8,
    grid_name: String,
    civic_did: String,
    operation_key: String,
    sanction_id: String,
    sanction_sha256: String,
    grounds_sha256: String,
    appeal_id: String,
    case_id: String,
    filed_lifetime_tick: u64,
    status: String,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Envelope {
    receipt: Receipt,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct MissingReceipt {
    error: String,
}
fn receipt_missing(s: &str) -> bool {
    serde_json::from_str::<MissingReceipt>(s).is_ok_and(|r| r.error == "appeal_receipt_not_found")
}
fn exact_receipt(text: &str, grid: &str, civic: &str, g: &Approval, floor: u64) -> bool {
    let Ok(Envelope { receipt: r }) = serde_json::from_str::<Envelope>(text) else {
        return false;
    };
    r.appeal_cas_version == 1
        && r.grid_name == grid
        && r.civic_did == civic
        && r.operation_key == g.operation_key
        && r.sanction_id == g.sanction_id
        && r.sanction_sha256 == g.expected_sanction_sha256
        && r.grounds_sha256 == hash(&g.grounds)
        && uuid(&r.appeal_id)
        && uuid(&r.case_id)
        && r.appeal_id != r.case_id
        && floor <= r.filed_lifetime_tick
        && r.filed_lifetime_tick <= LIMIT
        && r.status == "pending"
}
fn read(kind: &str, target: Option<&str>) -> Request {
    let mut query = vec![("appeal_cas".into(), "1".into())];
    if let Some(id) = target {
        query.push((kind.into(), id.into()));
    }
    Request {
        method: "GET".into(),
        path: PATH.into(),
        query,
        body: None,
    }
}
fn table(c: &Connection) -> rusqlite::Result<()> {
    c.execute_batch("CREATE TABLE IF NOT EXISTS local_appeal_authority (did TEXT,grid TEXT,civic TEXT,opkey TEXT,grant_json TEXT,phase TEXT,floor INTEGER,PRIMARY KEY(did,grid,civic))")
}
struct Job {
    key: String,
    grant: Option<Approval>,
    phase: String,
    floor: u64,
}
fn load(c: &Connection, did: &str, grid: &str, civic: &str) -> rusqlite::Result<Option<Job>> {
    table(c)?;
    c.query_row("SELECT opkey,grant_json,phase,floor FROM local_appeal_authority WHERE did=? AND grid=? AND civic=?",params![did,grid,civic],|r|{
    let key:String=r.get(0)?;let raw:Option<String>=r.get(1)?;let phase:String=r.get(2)?;let floor:u64=r.get(3)?;
    let grant=raw.map(|s|serde_json::from_str::<Approval>(&s).map_err(|_|rusqlite::Error::InvalidQuery)).transpose()?;
    if !uuid(&key)||floor>LIMIT||if phase=="done"{grant.is_some()}else{!matches!(phase.as_str(),"ready"|"sent"|"hold")||!grant.as_ref().is_some_and(|g|g.valid()&&g.operation_key==key&&g.did==did)}{return Err(rusqlite::Error::InvalidQuery);}
    Ok(Job{key,grant,phase,floor})}).optional()
}
fn authorize(
    c: &Connection,
    did: &str,
    grid: &str,
    civic: &str,
    g: &Approval,
) -> rusqlite::Result<bool> {
    let tx = c.unchecked_transaction()?;
    let prior = load(&tx, did, grid, civic)?;
    let mut phase = "ready";
    let mut floor = 0;
    if let Some(ref p) = prior {
        if p.phase == "done" {
            if p.key == g.operation_key {
                return Ok(false);
            }
        } else {
            if p.phase == "hold" {
                return Ok(false);
            }
            let old = p.grant.as_ref().ok_or(rusqlite::Error::InvalidQuery)?;
            if p.phase == "sent" || p.key == g.operation_key {
                let mut compare = old.clone();
                compare.revision = g.revision;
                if compare != *g {
                    return Ok(false);
                }
                phase = &p.phase;
                floor = p.floor;
            }
        }
    }
    tx.execute("INSERT INTO local_appeal_authority VALUES(?,?,?,?,?,?,?) ON CONFLICT(did,grid,civic) DO UPDATE SET opkey=excluded.opkey,grant_json=excluded.grant_json,phase=excluded.phase,floor=excluded.floor",params![did,grid,civic,g.operation_key,serde_json::to_string(g).map_err(|_|rusqlite::Error::InvalidQuery)?,phase,floor])?;
    tx.commit()?;
    Ok(true)
}
struct Release<'a>(&'a Brain);
impl Drop for Release<'_> {
    fn drop(&mut self) {
        self.0
            .configured_appeal_inflight
            .store(false, Ordering::SeqCst);
    }
}
impl Brain {
    fn appeal_current(&self, link: &Arc<GridLink>, revision: u64) -> bool {
        self.autonomy.configured()
            && self.autonomy.current(revision)
            && self.grid.get().is_some_and(|l| Arc::ptr_eq(l, link))
    }
    pub(crate) async fn appeal_review(&self, query: &[(String, String)]) -> Option<Value> {
        let mut target = None;
        let mut seen = std::collections::HashSet::new();
        for (k, v) in query {
            if !seen.insert(k)
                || match k.as_str() {
                    "did" => v != &self.did,
                    "sanction_id" => {
                        target = Some(v.as_str());
                        !uuid(v)
                    }
                    _ => true,
                }
            {
                return None;
            }
        }
        let link = self.grid.get()?;
        let revision = self.autonomy.started()?;
        if !self.appeal_current(link, revision) {
            return None;
        }
        let caller = link.restricted_caller()?;
        let (status, text) = caller.call(read("sanction_id", target)).await.ok()?;
        if status != 200 || !self.appeal_current(link, revision) {
            return None;
        }
        let v = scope(&text, caller.tokens.civic_did())?;
        if let Some(id) = target {
            if v.count != 1 || v.sanctions[0].sanction.sanction_id != id {
                return None;
            }
        }
        let pending = self
            .with_memory(|c| load(c, &self.did, &link.base_url, caller.tokens.civic_did()))
            .ok()?
            .and_then(|job| job.grant.map(|g| json!({"grant":g,"phase":job.phase})));
        Some(json!({"did":self.did,"revision":revision,"observation":v,"pending":pending}))
    }
    pub(crate) async fn approve_appeal(&self, g: Approval) -> Option<Value> {
        if self.data_dir.is_none()
            || !g.valid()
            || g.did != self.did
            || self
                .configured_appeal_inflight
                .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
                .is_err()
        {
            return None;
        }
        let _release = Release(self);
        let link = self.grid.get()?;
        if !self.appeal_current(link, g.revision) {
            return None;
        }
        let caller = link.restricted_caller()?;
        let civic = caller.tokens.civic_did();
        let (status, text) = caller
            .call(read("sanction_id", Some(&g.sanction_id)))
            .await
            .ok()?;
        if status != 200
            || exact_scope(&text, civic, &g).is_none()
            || !self.appeal_current(link, g.revision)
        {
            return None;
        }
        if !self
            .with_memory(|c| authorize(c, &self.did, &link.base_url, civic, &g))
            .ok()?
        {
            return None;
        }
        Some(json!({"did":self.did,"revision":g.revision,"status":"ready"}))
    }
    pub(crate) fn start_configured_appeal(
        self: &Arc<Self>,
        tick: i64,
    ) -> Option<tokio::task::JoinHandle<()>> {
        if self.data_dir.is_none() || tick % 10 != 0 {
            return None;
        }
        let revision = self.autonomy.started()?;
        let link = self.grid.get()?.clone();
        if !self
            .with_memory(|c| load(c, &self.did, &link.base_url, link.tokens.civic_did()))
            .ok()?
            .is_some_and(|j| j.phase != "done")
        {
            return None;
        }
        if self
            .configured_appeal_inflight
            .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
            .is_err()
        {
            return None;
        }
        let brain = self.clone();
        Some(tokio::spawn(async move {
            let _release = Release(&brain);
            brain.configured_appeal(&link, revision, tick).await;
        }))
    }
    async fn configured_appeal(&self, link: &Arc<GridLink>, revision: u64, tick: i64) {
        let Some(caller) = link.restricted_caller() else {
            return;
        };
        let civic = caller.tokens.civic_did();
        let grid = &link.base_url;
        let current = || self.appeal_current(link, revision);
        if !current() {
            return;
        }
        let Ok(Some(job)) = self.with_memory(|c| load(c, &self.did, grid, civic)) else {
            return;
        };
        let Some(g) = job.grant.as_ref() else { return };
        let alert = |state| {
            self.duty_alert(
                DutyOperation::AppealSanction,
                state,
                Some(&job.key),
                None,
                tick,
            )
        };
        let done = || {
            self.with_memory(|c|c.execute("UPDATE local_appeal_authority SET phase='done',grant_json=NULL WHERE did=? AND grid=? AND civic=? AND opkey=?",params![self.did,grid,civic,job.key])).is_ok_and(|n|n==1)
        };
        let history = caller
            .call(read("receipt_operation_key", Some(&job.key)))
            .await
            .ok();
        if !current() {
            alert(DutyState::Paused);
            return;
        }
        if history.as_ref().is_some_and(|(s, t)| {
            *s == 200 && exact_receipt(t, &self.grid_name, civic, g, job.floor)
        }) {
            if done() {
                alert(DutyState::Recovered);
            }
            return;
        }
        if job.phase == "hold"
            || g.revision != revision
            || !history
                .as_ref()
                .is_some_and(|(s, t)| *s == 404 && receipt_missing(t))
        {
            alert(DutyState::Unavailable);
            return;
        }
        let floor = caller
            .call(read("sanction_id", Some(&g.sanction_id)))
            .await
            .ok()
            .filter(|(s, _)| *s == 200)
            .and_then(|(_, t)| exact_scope(&t, civic, g));
        let Some(floor) = floor.filter(|t| *t >= job.floor) else {
            alert(DutyState::Unavailable);
            return;
        };
        if !current() {
            alert(DutyState::Paused);
            return;
        }
        let Some(request) = g.request() else { return };
        let Some(permit) =
            IndependentPermit::issue(Workflow::Polis, "appeal_sanction", None, request.clone())
        else {
            return;
        };
        let stored_floor = if job.phase == "ready" {
            floor
        } else {
            job.floor
        };
        if !self.with_memory(|c|c.execute("UPDATE local_appeal_authority SET phase='sent',floor=? WHERE did=? AND grid=? AND civic=? AND opkey=? AND phase=?",params![stored_floor,self.did,grid,civic,job.key,job.phase])).is_ok_and(|n|n==1){return;}
        let result = permit.send(&caller, request, current).await.ok();
        if result
            .as_ref()
            .is_some_and(|(s, t)| *s == 201 && exact_receipt(t, &self.grid_name, civic, g, floor))
            && done()
        {
            alert(DutyState::Recovered);
            return;
        }
        if result.is_some() {
            let _=self.with_memory(|c|c.execute("UPDATE local_appeal_authority SET phase='hold' WHERE did=? AND grid=? AND civic=? AND opkey=? AND phase='sent'",params![self.did,grid,civic,job.key]));
        }
        alert(DutyState::Uncertain);
    }
}

#[cfg(test)]
mod readiness;
