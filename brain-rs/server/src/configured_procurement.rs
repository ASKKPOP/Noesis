//! Owner-approved procurement; the model and weighted planner have no dispatch authority.
use std::sync::{atomic::Ordering, Arc};

use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value as Json};
use sha2::{Digest, Sha256};

use crate::brain::Brain;
use crate::configured_obligations::{duty_alert_table, DutyOperation, DutyState};
use crate::grid::GridLink;
use crate::grid_tools::{GridCaller, Request};
use crate::stage0_dispatch::{IndependentPermit, Workflow};

const MINE: &str = "/api/v1/procurement/contracts/mine";

// P-RUSTPROC-01: a current owner's exact grant is the only source of a new commitment;
// accepted, persisted receipts authorize the subsequent design/built stages only.
// P-RUSTPROC-02: reserve durably before any POST; pending attempts reconcile by immutable key.
// P-RUSTPROC-03: the versioned, authenticated target, fingerprint, amount and design round
// must match; pause or revision change fences all subsequent writes.
#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct DesignItem {
    kind: String,
    pos: [f64; 3],
    size: [f64; 3],
    #[serde(rename = "rotY", skip_serializing_if = "Option::is_none", default)]
    rot_y: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none", default)]
    color: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none", default)]
    label: Option<String>,
}

fn required_hash<'de, D: serde::Deserializer<'de>>(
    deserializer: D,
) -> Result<Option<String>, D::Error> {
    Option::deserialize(deserializer)
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(tag = "action", rename_all = "snake_case", deny_unknown_fields)]
enum Action {
    Bid {
        target_id: String,
        expected_notice_sha256: String,
        price_wei: String,
        artifact_spec: String,
    },
    Take {
        target_id: String,
        expected_notice_sha256: String,
        wage_wei: String,
        design_items: Vec<DesignItem>,
    },
    Design {
        target_id: String,
        #[serde(deserialize_with = "required_hash")]
        expected_design_sha256: Option<String>,
        expected_returned_count: u32,
        design_items: Vec<DesignItem>,
    },
    Built {
        target_id: String,
        expected_design_sha256: String,
        expected_returned_count: u32,
    },
}

#[derive(Debug, Deserialize, Serialize)]
pub(crate) struct Approval {
    did: String,
    revision: u64,
    operation_key: String,
    #[serde(flatten)]
    action: Action,
}

fn hash(bytes: impl AsRef<[u8]>) -> String {
    format!("{:x}", Sha256::digest(bytes))
}
fn hex(s: &str, n: usize) -> bool {
    s.len() == n
        && s.bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}
fn uuid(s: &str) -> bool {
    let widths = [8, 4, 4, 4, 12];
    let parts: Vec<_> = s.split('-').collect();
    parts.len() == widths.len()
        && parts.iter().zip(widths).all(|(part, n)| hex(part, n))
        && s.as_bytes()[14] == b'4'
        && matches!(s.as_bytes()[19], b'8' | b'9' | b'a' | b'b')
}
fn operation_key(s: &str) -> bool {
    uuid(s)
}
fn amount(s: &str) -> bool {
    (s == "0" || !s.starts_with('0'))
        && !s.is_empty()
        && s.len() <= 65
        && s.bytes().all(|b| b.is_ascii_digit())
}
fn within_budget(price: &str, budget: &str) -> bool {
    amount(price)
        && amount(budget)
        && (price.len() < budget.len() || price.len() == budget.len() && price <= budget)
}

// Match the Grid's canonical fixed key order. Bounded decimal geometry ensures Rust and
// JSON.stringify agree about the number text. Decline unrepresentable geometry before writes.
fn design_hash(items: &[DesignItem]) -> Option<String> {
    fn number(n: f64) -> Option<String> {
        if !n.is_finite() || n.abs() > 1_000_000.0 {
            return None;
        }
        if n == 0.0 {
            return Some("0".into());
        }
        let s = n.to_string();
        (!s.contains('e') && s.split_once('.').is_none_or(|(_, d)| d.len() <= 6)).then_some(s)
    }
    fn vector(v: [f64; 3]) -> Option<String> {
        Some(format!(
            "[{},{},{}]",
            number(v[0])?,
            number(v[1])?,
            number(v[2])?
        ))
    }
    if items.is_empty() || items.len() > 400 {
        return None;
    }
    let mut projected = Vec::with_capacity(items.len());
    for item in items {
        if item.kind.is_empty()
            || item.kind.len() > 40
            || !item.kind.as_bytes()[0].is_ascii_lowercase()
            || !item
                .kind
                .bytes()
                .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_')
            || !item.size.iter().all(|n| *n > 0.0 && *n <= 60.0)
        {
            return None;
        }
        let mut s = format!(
            "{{\"kind\":{},\"pos\":{},\"size\":{}",
            serde_json::to_string(&item.kind).ok()?,
            vector(item.pos)?,
            vector(item.size)?
        );
        if let Some(n) = item.rot_y {
            s.push_str(&format!(",\"rotY\":{}", number(n)?));
        }
        if let Some(color) = &item.color {
            if color.len() != 7
                || !color.starts_with('#')
                || !color[1..].bytes().all(|b| b.is_ascii_hexdigit())
            {
                return None;
            }
            s.push_str(&format!(
                ",\"color\":{}",
                serde_json::to_string(color).ok()?
            ));
        }
        if let Some(label) = &item.label {
            if label.encode_utf16().count() > 80 {
                return None;
            }
            s.push_str(&format!(
                ",\"label\":{}",
                serde_json::to_string(label).ok()?
            ));
        }
        s.push('}');
        projected.push(s);
    }
    let text = format!("[{}]", projected.join(","));
    (text.len() <= 200 * 1024).then(|| hash(text))
}

impl Action {
    fn kind(&self) -> &'static str {
        match self {
            Self::Bid { .. } => "bid",
            Self::Take { .. } => "take",
            Self::Design { .. } => "design",
            Self::Built { .. } => "built",
        }
    }
    fn target(&self) -> &str {
        match self {
            Self::Bid { target_id, .. }
            | Self::Take { target_id, .. }
            | Self::Design { target_id, .. }
            | Self::Built { target_id, .. } => target_id,
        }
    }
    fn operation(&self) -> DutyOperation {
        match self {
            Self::Bid { .. } => DutyOperation::ProcurementBid,
            Self::Take { .. } => DutyOperation::ProcurementTake,
            Self::Design { .. } => DutyOperation::ProcurementDesign,
            Self::Built { .. } => DutyOperation::ProcurementBuilt,
        }
    }
    fn valid(&self) -> bool {
        uuid(self.target())
            && match self {
                Self::Bid {
                    expected_notice_sha256,
                    price_wei,
                    artifact_spec,
                    ..
                } => {
                    hex(expected_notice_sha256, 64)
                        && amount(price_wei)
                        && !artifact_spec.trim().is_empty()
                        && artifact_spec.encode_utf16().count() <= 4000
                }
                Self::Take {
                    expected_notice_sha256,
                    wage_wei,
                    design_items,
                    ..
                } => {
                    hex(expected_notice_sha256, 64)
                        && amount(wage_wei)
                        && wage_wei != "0"
                        && design_hash(design_items).is_some()
                }
                Self::Design {
                    expected_design_sha256,
                    design_items,
                    ..
                } => {
                    expected_design_sha256.as_deref().is_none_or(|s| hex(s, 64))
                        && design_hash(design_items).is_some()
                }
                Self::Built {
                    expected_design_sha256,
                    ..
                } => hex(expected_design_sha256, 64),
            }
    }
    fn request(&self, key: &str) -> Option<Request> {
        if !self.valid() || !operation_key(key) {
            return None;
        }
        let (path, mut body) = match self {
            Self::Bid {
                target_id,
                expected_notice_sha256,
                price_wei,
                artifact_spec,
            } => (
                format!("/api/v1/procurement/notices/{target_id}/bids"),
                json!({"expected_notice_sha256":expected_notice_sha256,"price_wei":price_wei,"artifact_spec":artifact_spec}),
            ),
            Self::Take {
                target_id,
                expected_notice_sha256,
                ..
            } => (
                format!("/api/v1/procurement/notices/{target_id}/take"),
                json!({"expected_notice_sha256":expected_notice_sha256}),
            ),
            Self::Design {
                target_id,
                expected_design_sha256,
                expected_returned_count,
                design_items,
            } => (
                format!("/api/v1/procurement/contracts/{target_id}/design"),
                json!({"expected_design_sha256":expected_design_sha256,"expected_returned_count":expected_returned_count,"items":design_items}),
            ),
            Self::Built {
                target_id,
                expected_design_sha256,
                expected_returned_count,
            } => (
                format!("/api/v1/procurement/contracts/{target_id}/built"),
                json!({"expected_design_sha256":expected_design_sha256,"expected_returned_count":expected_returned_count}),
            ),
        };
        body["procurement_cas_version"] = json!(1);
        body["operation_key"] = json!(key);
        Some(Request {
            method: "POST".into(),
            path,
            query: vec![],
            body: Some(noesis_brain::json::parse(&body.to_string())?),
        })
    }
}

fn read(path: String, receipt_key: Option<&str>) -> Request {
    let mut query = vec![("procurement_cas".into(), "1".into())];
    if let Some(key) = receipt_key {
        query.push(("receipt_operation_key".into(), key.into()));
    }
    Request {
        method: "GET".into(),
        path,
        query,
        body: None,
    }
}
fn envelope(text: &str, did: &str) -> Option<Json> {
    let value: Json = serde_json::from_str(text).ok()?;
    (value["procurement_cas_version"].as_u64() == Some(1)
        && value["civic_did"].as_str() == Some(did))
    .then_some(value)
}

#[derive(Debug, PartialEq, Eq)]
enum Eligibility {
    Ready(Option<u64>),
    Expired(u64),
    Unavailable,
}
fn eligibility(action: &Action, notice: Option<&Json>, mine: Option<&Json>) -> Eligibility {
    use Eligibility::*;
    match action {
        Action::Bid {
            target_id,
            expected_notice_sha256,
            price_wei,
            ..
        }
        | Action::Take {
            target_id,
            expected_notice_sha256,
            wage_wei: price_wei,
            ..
        } => {
            let Some(observation) = notice else {
                return Unavailable;
            };
            let n = &observation["notice"];
            let Some(tick) = observation["lifetime_tick"].as_u64() else {
                return Unavailable;
            };
            let Some(deadline) = n["deadline_tick"].as_u64() else {
                return Unavailable;
            };
            if n["notice_id"].as_str() != Some(target_id) {
                return Unavailable;
            }
            if tick > deadline {
                return Expired(deadline);
            }
            if observation["notice_sha256"].as_str() != Some(expected_notice_sha256)
                || n["status"] != "open"
            {
                return Unavailable;
            }
            let Some(budget) = n["budget_wei"].as_str() else {
                return Unavailable;
            };
            if !within_budget(price_wei, budget) {
                return Unavailable;
            }
            match action {
                Action::Bid { .. } if n.get("parcel_id").is_some_and(Json::is_null) => {
                    Ready(Some(deadline))
                }
                Action::Take { .. }
                    if price_wei == budget
                        && n["parcel_id"].as_str().is_some_and(|s| !s.is_empty()) =>
                {
                    let Some(contracts) = mine.and_then(|m| m["contracts"].as_array()) else {
                        return Unavailable;
                    };
                    if contracts.iter().any(|c| {
                        matches!(c["status"].as_str(), Some("active" | "built"))
                            || c["status"] == "fired" && c["parcel_id"].is_string()
                    }) {
                        Unavailable
                    } else {
                        Ready(Some(deadline))
                    }
                }
                _ => Unavailable,
            }
        }
        Action::Design {
            target_id,
            expected_design_sha256,
            expected_returned_count,
            ..
        } => contract_ready(
            mine,
            target_id,
            expected_design_sha256.as_deref(),
            *expected_returned_count,
        ),
        Action::Built {
            target_id,
            expected_design_sha256,
            expected_returned_count,
        } => contract_ready(
            mine,
            target_id,
            Some(expected_design_sha256),
            *expected_returned_count,
        ),
    }
}
fn contract_ready(mine: Option<&Json>, target: &str, sha: Option<&str>, round: u32) -> Eligibility {
    let Some(rows) = mine.and_then(|v| v["contracts"].as_array()) else {
        return Eligibility::Unavailable;
    };
    let mut matching = rows
        .iter()
        .filter(|c| c["contract_id"].as_str() == Some(target));
    let Some(c) = matching.next() else {
        return Eligibility::Unavailable;
    };
    if matching.next().is_some()
        || c["status"] != "active"
        || !c["parcel_id"].as_str().is_some_and(|s| !s.is_empty())
        || c["returned_count"].as_u64() != Some(u64::from(round))
        || c.get("design_sha256") != Some(&json!(sha))
    {
        return Eligibility::Unavailable;
    }
    Eligibility::Ready(None)
}

fn exact_receipt(action: &Action, key: &str, did: &str, response: &Json) -> Option<Json> {
    let r = response.get("receipt")?;
    if r["operation_key"].as_str() != Some(key)
        || r["action"].as_str() != Some(&format!("procurement_{}", action.kind()))
        || r["target_id"].as_str() != Some(action.target())
        || r["civic_did"].as_str() != Some(did)
    {
        return None;
    }
    let valid = match action {
        Action::Bid {
            expected_notice_sha256,
            price_wei,
            artifact_spec,
            ..
        } => {
            r["notice_sha256"].as_str() == Some(expected_notice_sha256)
                && r["bid_id"].as_str().is_some_and(uuid)
                && r["price_wei"].as_str() == Some(price_wei)
                && r["artifact_sha256"].as_str() == Some(&hash(artifact_spec))
        }
        Action::Take {
            expected_notice_sha256,
            wage_wei,
            ..
        } => {
            r["notice_sha256"].as_str() == Some(expected_notice_sha256)
                && r["wage_wei"].as_str() == Some(wage_wei)
                && r["contract_id"].as_str().is_some_and(uuid)
        }
        Action::Design {
            expected_returned_count,
            design_items,
            ..
        } => {
            r["design_sha256"].as_str() == design_hash(design_items).as_deref()
                && r["returned_count"].as_u64() == Some(u64::from(*expected_returned_count))
        }
        Action::Built {
            expected_design_sha256,
            expected_returned_count,
            ..
        } => {
            r["design_sha256"].as_str() == Some(expected_design_sha256)
                && r["returned_count"].as_u64() == Some(u64::from(*expected_returned_count))
        }
    };
    valid.then(|| r.clone())
}

fn child_action(action: &Action, receipt: &Json) -> Option<Action> {
    match action {
        Action::Take { design_items, .. } => Some(Action::Design {
            target_id: receipt["contract_id"].as_str()?.into(),
            expected_design_sha256: None,
            expected_returned_count: 0,
            design_items: design_items.clone(),
        }),
        Action::Design {
            target_id,
            expected_returned_count,
            ..
        } => Some(Action::Built {
            target_id: target_id.clone(),
            expected_design_sha256: receipt["design_sha256"].as_str()?.into(),
            expected_returned_count: *expected_returned_count,
        }),
        _ => None,
    }
}

fn table(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS local_procurement_approvals (
        did TEXT NOT NULL, civic_did TEXT NOT NULL, operation_key TEXT NOT NULL,
        revision INTEGER NOT NULL, action_json TEXT NOT NULL, state TEXT NOT NULL,
        deadline_tick TEXT, receipt_json TEXT, parent_key TEXT, PRIMARY KEY (did,operation_key)
    )",
    )
}
struct Job {
    key: String,
    revision: u64,
    action: Action,
    state: String,
    deadline: Option<String>,
    parent_key: Option<String>,
}
impl Job {
    fn pending(&self) -> bool {
        self.state != "ready"
    }
}
fn load(conn: &Connection, did: &str, civic: &str) -> rusqlite::Result<Vec<Job>> {
    table(conn)?;
    let mut stmt = conn.prepare("SELECT operation_key,revision,action_json,state,deadline_tick,parent_key FROM local_procurement_approvals WHERE did=? AND civic_did=? AND state IN ('ready','pending','pending_hold') ORDER BY CASE WHEN state='ready' THEN 1 ELSE 0 END,rowid")?;
    let rows = stmt.query_map(params![did, civic], |r| {
        let text: String = r.get(2)?;
        let action = serde_json::from_str(&text).map_err(|err| {
            rusqlite::Error::FromSqlConversionFailure(2, rusqlite::types::Type::Text, Box::new(err))
        })?;
        Ok(Job {
            key: r.get(0)?,
            revision: r.get(1)?,
            action,
            state: r.get(3)?,
            deadline: r.get(4)?,
            parent_key: r.get(5)?,
        })
    })?;
    rows.collect()
}
// Existing contractual duties may resume in a later Automatic revision only when
// their exact own predecessor receipt still binds the persisted child projection.
fn parent_binding(conn: &Connection, did: &str, civic: &str, job: &Job) -> Option<(Action, Json)> {
    let key = job.parent_key.as_deref()?;
    let (action,receipt):(String,String)=conn.query_row("SELECT action_json,receipt_json FROM local_procurement_approvals WHERE did=? AND civic_did=? AND operation_key=? AND state='complete'",params![did,civic,key],|r|Ok((r.get(0)?,r.get(1)?))).ok()?;
    let parent: Action = serde_json::from_str(&action).ok()?;
    let receipt: Json = serde_json::from_str(&receipt).ok()?;
    let exact = exact_receipt(&parent, key, civic, &json!({"receipt":receipt}))?;
    let expected = child_action(&parent, &exact)?;
    (serde_json::to_value(&expected).ok()? == serde_json::to_value(&job.action).ok()?)
        .then_some((parent, exact))
}
fn reserve(
    conn: &Connection,
    did: &str,
    job: &Job,
    deadline: Option<&str>,
) -> rusqlite::Result<bool> {
    Ok(conn.execute("UPDATE local_procurement_approvals SET state='pending',deadline_tick=? WHERE did=? AND operation_key=? AND revision=? AND state=?",params![deadline,did,job.key,job.revision,job.state])? == 1)
}
fn finish(
    conn: &Connection,
    did: &str,
    civic: &str,
    job: &Job,
    receipt: &Json,
    tick: i64,
) -> rusqlite::Result<bool> {
    duty_alert_table(conn)?;
    let tx = conn.unchecked_transaction()?;
    if tx.execute("UPDATE local_procurement_approvals SET state='complete',receipt_json=? WHERE did=? AND civic_did=? AND operation_key=? AND state IN ('pending','pending_hold')",params![receipt.to_string(),did,civic,job.key])? != 1 { return Ok(false); }
    if let Some(child) = child_action(&job.action, receipt) {
        // An independent random UUID is recorded alongside the receipt, before any child POST.
        let key = tx.query_row("SELECT lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)),2) || '-8' || substr(hex(randomblob(2)),2) || '-' || hex(randomblob(6)))",[],|r| r.get::<_,String>(0))?;
        tx.execute("INSERT INTO local_procurement_approvals (did,civic_did,operation_key,revision,action_json,state,parent_key) VALUES (?,?,?,?,?,'ready',?)",params![did,civic,key,job.revision,serde_json::to_string(&child).expect("validated child action"),job.key])?;
    }
    // The receipt, recovered owner alert and derived job are one durable transition.
    let digest = Sha256::digest(job.key.as_bytes()).to_vec();
    tx.execute("INSERT INTO local_duty_alerts (did,operation,subject_digest,state,deadline_tick,observed_tick)
        SELECT did,?,?,'recovered',deadline_tick,? FROM local_procurement_approvals WHERE did=? AND operation_key=?
        ON CONFLICT (did,operation,subject_digest) DO UPDATE SET state='recovered',deadline_tick=COALESCE(excluded.deadline_tick,local_duty_alerts.deadline_tick),observed_tick=excluded.observed_tick",params![job.action.operation().name(),digest,tick,did,job.key])?;
    tx.commit()?;
    Ok(true)
}

impl Brain {
    /// Owner-only caller after the local secret check. This exposes the exact Grid snapshot
    /// the owner may review and bind to a new approval; it never authorizes a write.
    pub(crate) async fn procurement_review(&self, query: &[(String, String)]) -> Option<Json> {
        let link = self.grid.get()?;
        let caller = link.restricted_caller()?;
        let civic = caller.tokens.civic_did();
        let [(name, value)] = query else {
            return None;
        };
        let path = match name.as_str() {
            "notice_id" if uuid(value) => format!("/api/v1/procurement/notices/{value}"),
            "contracts" if value == "1" => MINE.into(),
            _ => return None,
        };
        let (200, text) = caller.call(read(path, None)).await.ok()? else {
            return None;
        };
        let observation = envelope(&text, civic)?;
        Some(json!({"did":self.did,"revision":self.autonomy.started(),"observation":observation}))
    }
    pub(crate) fn approve_procurement(&self, cmd: Approval) -> bool {
        if cmd.did != self.did
            || !self.autonomy.current(cmd.revision)
            || !operation_key(&cmd.operation_key)
            || !cmd.action.valid()
            || matches!(cmd.action, Action::Built { .. })
        {
            return false;
        }
        let Some(link) = self.grid.get() else {
            return false;
        };
        let civic = link.tokens.civic_did();
        let Ok(action) = serde_json::to_string(&cmd.action) else {
            return false;
        };
        self.with_memory(|conn| {
            table(conn)?;
            // An unresolved earlier attempt on this target fences issuing another operation key.
            let existing = load(conn,&self.did,civic)?;
            if existing.iter().any(|j| j.action.target() == cmd.action.target() && (j.pending() || j.parent_key.is_some() || j.revision == cmd.revision)) { return Ok(false); }
            conn.execute("INSERT INTO local_procurement_approvals (did,civic_did,operation_key,revision,action_json,state) VALUES (?,?,?,?,?,'ready') ON CONFLICT DO NOTHING",params![self.did,civic,cmd.operation_key,cmd.revision,action]).map(|n| n == 1)
        }).unwrap_or(false)
    }
    fn procurement_current(&self, link: &Arc<GridLink>, revision: u64) -> bool {
        self.autonomy.configured()
            && self.autonomy.current(revision)
            && self
                .grid
                .get()
                .is_some_and(|joined| Arc::ptr_eq(joined, link))
    }
    pub(crate) fn start_configured_procurement(
        self: &Arc<Self>,
        tick: i64,
    ) -> Option<tokio::task::JoinHandle<()>> {
        if tick % 10 != 0 {
            return None;
        }
        let link = self.grid.get()?.clone();
        let jobs = self
            .with_memory(|c| load(c, &self.did, link.tokens.civic_did()))
            .ok()?;
        if jobs.is_empty() {
            return None;
        }
        let Some(revision) = self.autonomy.started() else {
            if self.economic_inflight.load(Ordering::SeqCst) {
                return None;
            }
            for job in jobs {
                self.duty_alert(
                    job.action.operation(),
                    DutyState::Paused,
                    Some(&job.key),
                    job.deadline.as_deref(),
                    tick,
                );
            }
            return None;
        };
        if self
            .economic_inflight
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
                    self.0.economic_inflight.store(false, Ordering::SeqCst);
                }
            }
            let _release = Release(brain.clone());
            let Some(caller) = link.restricted_caller() else {
                return;
            };
            let civic = caller.tokens.civic_did();
            // Reload after the reservation; a previous background turn can finish between
            // the initial existence probe and acquisition of the shared lock.
            let Ok(jobs) = brain.with_memory(|c| load(c, &brain.did, civic)) else {
                return;
            };
            for job in jobs {
                if !brain.procurement_current(&link, revision) {
                    break;
                }
                brain
                    .procurement_job(&caller, civic, &job, tick, || {
                        brain.procurement_current(&link, revision)
                            && (revision == job.revision || job.parent_key.is_some())
                    })
                    .await;
            }
        }))
    }
    async fn procurement_job(
        &self,
        caller: &dyn GridCaller,
        civic: &str,
        job: &Job,
        tick: i64,
        current: impl Fn() -> bool,
    ) {
        let operation = job.action.operation();
        let alert = |state, deadline: Option<&str>| {
            self.duty_alert(operation, state, Some(&job.key), deadline, tick)
        };
        let reconciled = if job.pending() {
            // Recovery is allowed after revision changes. An absent receipt can authorize a
            // retry only for unresolved transport ambiguity and the same current grant/key.
            match caller.call(read(MINE.into(), Some(&job.key))).await {
                Ok((200, text)) => {
                    let exact = envelope(&text, civic)
                        .and_then(|v| exact_receipt(&job.action, &job.key, civic, &v));
                    if exact.is_none() {
                        alert(DutyState::Uncertain, job.deadline.as_deref());
                        return;
                    }
                    exact
                }
                Ok((404, text))
                    if job.state == "pending"
                        && current()
                        && serde_json::from_str::<Json>(&text)
                            .is_ok_and(|v| v["error"] == "procurement_receipt_not_found") =>
                {
                    None
                }
                _ => {
                    alert(DutyState::Uncertain, job.deadline.as_deref());
                    return;
                }
            }
        } else {
            None
        };
        let receipt = if reconciled.is_some() {
            reconciled
        } else {
            if !current() {
                alert(DutyState::Paused, job.deadline.as_deref());
                return;
            }
            if matches!(job.action, Action::Built { .. }) && job.parent_key.is_none() {
                alert(DutyState::Unavailable, job.deadline.as_deref());
                return;
            }
            if let Some(key) = job.parent_key.as_deref() {
                let Some((parent, stored)) =
                    self.with_memory(|c| parent_binding(c, &self.did, civic, job))
                else {
                    alert(DutyState::Unavailable, job.deadline.as_deref());
                    return;
                };
                let Ok((200, text)) = caller.call(read(MINE.into(), Some(key))).await else {
                    alert(DutyState::Unavailable, job.deadline.as_deref());
                    return;
                };
                let observed =
                    envelope(&text, civic).and_then(|v| exact_receipt(&parent, key, civic, &v));
                if observed.as_ref() != Some(&stored) {
                    alert(DutyState::Unavailable, job.deadline.as_deref());
                    return;
                }
            }
            let notice = if matches!(job.action, Action::Bid { .. } | Action::Take { .. }) {
                let Ok((200, text)) = caller
                    .call(read(
                        format!("/api/v1/procurement/notices/{}", job.action.target()),
                        None,
                    ))
                    .await
                else {
                    alert(DutyState::Unavailable, None);
                    return;
                };
                envelope(&text, civic)
            } else {
                None
            };
            let mine = if !matches!(job.action, Action::Bid { .. }) {
                let Ok((200, text)) = caller.call(read(MINE.into(), None)).await else {
                    alert(DutyState::Unavailable, None);
                    return;
                };
                envelope(&text, civic)
            } else {
                None
            };
            let deadline = match eligibility(&job.action, notice.as_ref(), mine.as_ref()) {
                Eligibility::Ready(deadline) => deadline.map(|d| d.to_string()),
                Eligibility::Expired(deadline) => {
                    alert(
                        if job.pending() {
                            DutyState::Uncertain
                        } else {
                            DutyState::Expired
                        },
                        Some(&deadline.to_string()),
                    );
                    let _=self.with_memory(|c|c.execute("UPDATE local_procurement_approvals SET state='expired' WHERE did=? AND operation_key=? AND state='ready'",params![self.did,job.key]));
                    return;
                }
                Eligibility::Unavailable => {
                    alert(DutyState::Unavailable, None);
                    return;
                }
            };
            let Some(request) = job.action.request(&job.key) else {
                alert(DutyState::Unavailable, deadline.as_deref());
                return;
            };
            let Some(permit) = IndependentPermit::issue(
                Workflow::Procurement,
                &format!("procurement_{}", job.action.kind()),
                Some(job.action.target()),
                request.clone(),
            ) else {
                alert(DutyState::Unavailable, deadline.as_deref());
                return;
            };
            if !current() {
                alert(DutyState::Paused, deadline.as_deref());
                return;
            }
            if !self
                .with_memory(|c| reserve(c, &self.did, job, deadline.as_deref()))
                .unwrap_or(false)
            {
                return;
            }
            let expected_status = if matches!(job.action, Action::Bid { .. } | Action::Take { .. })
            {
                201
            } else {
                200
            };
            let Ok((status, text)) = permit.send(caller, request, &current).await else {
                alert(DutyState::Uncertain, deadline.as_deref());
                return;
            };
            let exact = (status == expected_status)
                .then(|| envelope(&text, civic))
                .flatten()
                .filter(|v| v["ok"] == true)
                .and_then(|v| exact_receipt(&job.action, &job.key, civic, &v));
            if exact.is_none() {
                // An explicit rejection or malformed response is held; it can recover by
                // exact immutable receipt but cannot authorize another POST.
                let _ = self.with_memory(|c| c.execute("UPDATE local_procurement_approvals SET state='pending_hold' WHERE did=? AND operation_key=? AND state='pending'",params![self.did,job.key]));
            }
            exact
        };
        if let Some(receipt) = receipt {
            if self
                .with_memory(|c| finish(c, &self.did, civic, job, &receipt, tick))
                .unwrap_or(false)
            {
                return;
            }
        }
        alert(DutyState::Uncertain, job.deadline.as_deref());
    }
}

#[cfg(test)]
mod properties;
#[cfg(test)]
mod readiness;
