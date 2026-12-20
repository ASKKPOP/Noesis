//! Configured Work runtime: one durable reviewed operation; only fixed public
//! evidence can authorize automatic Build/Test/Deploy. The planner owns no writer.
mod logic;
use crate::{
    brain::Brain,
    configured_obligations::{duty_alert_table, DutyOperation, DutyState},
    grid::GridLink,
    grid_tools::GridCaller,
    stage0_dispatch::{IndependentPermit, Workflow},
};
use logic::*;
use noesis_brain::{json as wire_json, work_logic::Step};
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value as J};

pub(crate) use logic::Grant;

#[derive(Debug, Clone)]
struct Job {
    grant: Grant,
    civic: String,
    grid: String,
    automatic: bool,
    phase: String,
    before: Option<Card>,
    clock_floor: Option<u64>,
}
fn table(c: &Connection) -> rusqlite::Result<()> {
    c.execute_batch(
        "CREATE TABLE IF NOT EXISTS local_work_approvals (
    did TEXT NOT NULL, operation_key TEXT NOT NULL, civic_did TEXT NOT NULL, grid TEXT NOT NULL,
    grant_json TEXT NOT NULL, automatic INTEGER NOT NULL, phase TEXT NOT NULL,
    before_json TEXT, clock_floor INTEGER, receipt_json TEXT, PRIMARY KEY(did,operation_key)
)",
    )
}
fn parse_error(index: usize, e: serde_json::Error) -> rusqlite::Error {
    rusqlite::Error::FromSqlConversionFailure(index, rusqlite::types::Type::Text, Box::new(e))
}
fn load(c: &Connection, did: &str) -> rusqlite::Result<Option<Job>> {
    table(c)?;
    c.query_row("SELECT grant_json,civic_did,grid,automatic,phase,before_json,clock_floor FROM local_work_approvals WHERE did=? AND phase IN ('ready','sent','sent_hold') ORDER BY rowid LIMIT 1",[did],|r|{
        let raw:String=r.get(0)?;let grant:Grant=serde_json::from_str(&raw).map_err(|e|parse_error(0,e))?;
        let automatic:bool=r.get(3)?;let phase:String=r.get(4)?;let before:Option<String>=r.get(5)?;
        let before=before.map(|s|serde_json::from_str::<Card>(&s)).transpose().map_err(|e|parse_error(5,e))?;
        let civic:String=r.get(1)?;let grid:String=r.get(2)?;let clock_floor:Option<u64>=r.get(6)?;
        let matches=before.as_ref().is_some_and(|c|c.valid()&&c.grid==grid&&grant.work_id.as_deref()==Some(&c.work_id)&&grant.version==Some(c.version)&&grant.expected_work_sha256.as_deref()==Some(&c.hash()));
        if !grant.valid(automatic)||grant.did!=did||!logic::civic(&civic)||((phase!="ready"&&grant.action!=Action::Create)!=matches)||((phase=="ready"||grant.action==Action::Create)&&before.is_some()){
            return Err(rusqlite::Error::InvalidQuery);
        }
        Ok(Job{grant,civic,grid,automatic,phase,before,clock_floor})
    }).optional()
}
fn authorize(
    c: &Connection,
    g: &Grant,
    identity: &str,
    grid: &str,
    automatic: bool,
) -> rusqlite::Result<bool> {
    if !g.valid(automatic) || !logic::civic(identity) {
        return Ok(false);
    }
    table(c)?;
    let tx = c.unchecked_transaction()?;
    if let Some(old) = load(&tx, &g.did)? {
        if old.phase != "ready"
            || old.automatic
            || automatic
            || old.civic != identity
            || old.grid != grid
        {
            return Ok(false);
        }
        if old.grant.operation_key == g.operation_key {
            return Ok(false);
        }
        tx.execute("UPDATE local_work_approvals SET phase='superseded' WHERE did=? AND operation_key=? AND phase='ready'",params![g.did,old.grant.operation_key])?;
    }
    let inserted=tx.execute("INSERT INTO local_work_approvals(did,operation_key,civic_did,grid,grant_json,automatic,phase) VALUES (?,?,?,?,?,?,'ready') ON CONFLICT DO NOTHING",params![g.did,g.operation_key,identity,grid,serde_json::to_string(g).expect("typed grant"),automatic])?;
    if inserted != 1 {
        return Ok(false);
    }
    tx.commit()?;
    Ok(true)
}
fn reserve(
    c: &Connection,
    job: &Job,
    before: Option<&Card>,
    clock_floor: Option<u64>,
) -> rusqlite::Result<bool> {
    if !matches!(job.phase.as_str(), "ready" | "sent") {
        return Ok(false);
    }
    let card = before.map(|v| serde_json::to_string(v).expect("typed Work"));
    Ok(c.execute("UPDATE local_work_approvals SET phase='sent',before_json=?,clock_floor=? WHERE did=? AND operation_key=? AND phase=?",params![card,clock_floor,job.grant.did,job.grant.operation_key,job.phase])?==1)
}
fn finish(
    c: &Connection,
    job: &Job,
    raw: &str,
    before: Option<&Card>,
    tick: i64,
) -> rusqlite::Result<bool> {
    use sha2::{Digest, Sha256};
    duty_alert_table(c)?;
    let tx = c.unchecked_transaction()?;
    if tx.execute("UPDATE local_work_approvals SET phase='done',receipt_json=? WHERE did=? AND operation_key=? AND phase IN ('sent','sent_hold')",params![raw,job.grant.did,job.grant.operation_key])?!=1{return Ok(false);}
    let subject = job
        .grant
        .work_id
        .as_deref()
        .unwrap_or(&job.grant.operation_key);
    let digest = Sha256::digest(subject.as_bytes()).to_vec();
    let deadline = before
        .or(job.before.as_ref())
        .and_then(Card::deadline)
        .map(|t| t.to_string());
    tx.execute("INSERT INTO local_duty_alerts(did,operation,subject_digest,state,deadline_tick,observed_tick) VALUES(?,?,?,'recovered',?,?) ON CONFLICT(did,operation,subject_digest) DO UPDATE SET state='recovered',deadline_tick=COALESCE(excluded.deadline_tick,local_duty_alerts.deadline_tick),observed_tick=excluded.observed_tick",params![job.grant.did,duty(job.grant.action).name(),digest,deadline,tick])?;
    tx.commit()?;
    Ok(true)
}
fn change(c: &Connection, job: &Job, from: &str, to: &str) -> rusqlite::Result<bool> {
    Ok(c.execute(
        "UPDATE local_work_approvals SET phase=? WHERE did=? AND operation_key=? AND phase=?",
        params![to, job.grant.did, job.grant.operation_key, from],
    )? == 1)
}
fn fresh_key(c: &Connection) -> rusqlite::Result<String> {
    c.query_row("SELECT lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)),2) || '-8' || substr(hex(randomblob(2)),2) || '-' || hex(randomblob(6)))",[],|r|r.get(0))
}
fn duty(a: Action) -> DutyOperation {
    match a {
        Action::Create => DutyOperation::WorkCreate,
        Action::Answer => DutyOperation::WorkAnswer,
        Action::Define => DutyOperation::WorkDefine,
        Action::Plan => DutyOperation::WorkPlan,
        Action::PlanApprove => DutyOperation::WorkPlanApprove,
        Action::Build => DutyOperation::WorkBuild,
        Action::Test => DutyOperation::WorkTest,
        Action::Verify => DutyOperation::WorkVerify,
        Action::Deploy => DutyOperation::WorkDeploy,
        Action::Notice => DutyOperation::WorkNotice,
    }
}

async fn detail(caller: &dyn GridCaller, who: &str, grid: &str, id: &str) -> Option<Detail> {
    let (200, raw) = caller.call(detail_read(id)).await.ok()? else {
        return None;
    };
    let v: Detail = serde_json::from_str(&raw).ok()?;
    v.valid(who, grid, id).then_some(v)
}
async fn listing(caller: &dyn GridCaller, who: &str, grid: &str, role: &str) -> Option<Listing> {
    let (200, raw) = caller.call(list_read(role)).await.ok()? else {
        return None;
    };
    let v: Listing = serde_json::from_str(&raw).ok()?;
    v.valid(who, grid, role).then_some(v)
}
async fn clock(caller: &dyn GridCaller) -> Option<J> {
    let (200, raw) = caller.call(read(CLOCK.into(), vec![])).await.ok()? else {
        return None;
    };
    serde_json::from_str(&raw).ok()
}

impl Brain {
    pub(crate) fn work_protocol_pending(&self) -> bool {
        self.with_memory(|c| load(c, &self.did))
            .ok()
            .flatten()
            .is_some()
    }
    pub(crate) fn authorize_work(&self, g: Grant) -> bool {
        let Some(link) = self.grid.get() else {
            return false;
        };
        if g.did != self.did
            || !self.autonomy.configured()
            || !self.autonomy.current(g.revision)
            || self.work_inflight.load(std::sync::atomic::Ordering::SeqCst)
            || !g.valid(false)
        {
            return false;
        }
        self.with_memory(|c| authorize(c, &g, link.tokens.civic_did(), &self.grid_name, false))
            .unwrap_or(false)
    }
    pub(crate) fn report_paused_work(&self, tick: i64) {
        if self.work_inflight.load(std::sync::atomic::Ordering::SeqCst) {
            return;
        }
        if let Ok(Some(job)) = self.with_memory(|c| load(c, &self.did)) {
            self.duty_alert(
                duty(job.grant.action),
                DutyState::Paused,
                job.grant
                    .work_id
                    .as_deref()
                    .or(Some(&job.grant.operation_key)),
                None,
                tick,
            );
        }
    }
    pub(crate) fn work_autonomy(&self) -> J {
        let job=self.with_memory(|c|{
            table(c)?;
            c.query_row("SELECT grant_json,phase FROM local_work_approvals WHERE did=? ORDER BY rowid DESC LIMIT 1",[&self.did],|r|{
                let raw:String=r.get(0)?;let g:Grant=serde_json::from_str(&raw).map_err(|e|parse_error(0,e))?;let phase:String=r.get(1)?;Ok((g.action.name(),phase))
            }).optional()
        });
        let (action, status) = match job {
            Ok(Some((action, phase))) => (Some(action), phase),
            Ok(None) => (None, "unassigned".into()),
            Err(_) => (None, "blocked".into()),
        };
        json!({"did":self.did,"revision":self.autonomy.started(),"action":action,"status":status})
    }
    pub(crate) async fn work_projection(&self, query: &[(String, String)]) -> Option<J> {
        let link = self.grid.get()?;
        let caller = link.restricted_caller()?;
        let who = caller.tokens.civic_did();
        let revision = self.autonomy.started()?;
        let [(name, target)] = query else {
            return None;
        };
        let observation = match name.as_str() {
            "work_id" if key(target) => {
                serde_json::to_value(detail(&caller, who, &self.grid_name, target).await?).ok()?
            }
            "role" if matches!(target.as_str(), "owner" | "builder" | "verify") => {
                serde_json::to_value(listing(&caller, who, &self.grid_name, target).await?).ok()?
            }
            _ => return None,
        };
        self.work_current(link, revision)
            .then(|| json!({"did":self.did,"revision":revision,"observation":observation}))
    }
    fn work_current(&self, link: &GridLink, revision: u64) -> bool {
        self.autonomy.configured()
            && self.autonomy.current(revision)
            && self.foreground.try_write().is_ok()
            && self
                .grid
                .get()
                .is_some_and(|l| std::ptr::eq(l.as_ref(), link))
    }
    // P-GOALWORKPRIV-02: trusted public evidence reads still honor the owner's
    // pre-tool policy, but the private denial reason never reaches Grid or inference.
    pub(crate) async fn work_read_allowed(&self, name: &str, input: wire_json::Value) -> bool {
        match self.hooks.get() {
            Some(hooks) => hooks.pre_tool(name, input, self.seen_tick()).await.is_none(),
            None => true,
        }
    }

    async fn work_clock(&self, caller: &dyn GridCaller) -> Option<J> {
        if !self.work_read_allowed("grid_clock", wire_json::Value::Object(vec![])).await {
            return None;
        }
        clock(caller).await
    }

    async fn work_evidence(
        &self,
        link: &GridLink,
        caller: &dyn GridCaller,
        scoped: &Detail,
        action: Action,
        revision: u64,
    ) -> Option<(J, Option<u64>)> {
        if scoped.work.clock_card() {
            let observed = self.work_clock(caller).await?;
            let floor = observed["tick"].as_u64()?;
            return scoped
                .clock_body(action, &observed)
                .map(|body| (body, Some(floor)));
        }
        if action == Action::Deploy {
            return crate::work::deploy_receipt::fixed_projection(
                &serde_json::to_value(&scoped.work).ok()?,
                link.tokens.civic_did(),
                &self.grid_name,
            )
            .map(|body| (body, None));
        }
        let step = match action {
            Action::Build => Step::Build,
            Action::Test if scoped.work.has_unrecorded() => Step::Test,
            _ => return None,
        };
        let card = wire_json::parse(&serde_json::to_string(&scoped.work).ok()?)?;
        let public =
            crate::work::progress::configured_projection(self, link, &card, step, revision).await?;
        // Existing public projection has no model-generated field; retain its fixed text exactly.
        serde_json::from_str::<J>(&wire_json::dumps_compact(&wire_json::Value::Object(
            public,
        ))?)
        .ok()
        .map(|body| (body, None))
    }
    /// Called from the configured independent Work/peer reservation, including when
    /// the discretionary planner is absent. No versionless configured writes remain.
    pub(crate) async fn configured_work_protocol(
        &self,
        tick: i64,
        link: &GridLink,
        revision: u64,
    ) -> bool {
        if !self.work_current(link, revision) {
            return false;
        }
        let Some(caller) = link.restricted_caller() else {
            return false;
        };
        let identity = caller.tokens.civic_did();
        let grid = &self.grid_name;
        let current = || self.work_current(link, revision);
        let epoch = self.lock_mind().work_waits.epoch;
        let Ok(mut job) = self.with_memory(|c| load(c, &self.did)) else {
            return true;
        };
        if job.is_none() {
            let Some(list) = listing(&caller, identity, grid, "builder").await else {
                return false;
            };
            for card in list.works {
                let Some(action) = Action::from_stage(&card.stage) else {
                    continue;
                };
                let Some(scoped) = detail(&caller, identity, grid, &card.work_id).await else {
                    self.duty_alert(
                        duty(action),
                        DutyState::Unavailable,
                        Some(&card.work_id),
                        None,
                        tick,
                    );
                    continue;
                };
                if scoped.work != card || !current() {
                    continue;
                }
                let Some((body, _)) = self
                    .work_evidence(link, &caller, &scoped, action, revision)
                    .await
                else {
                    let expired = if card.clock_card() {
                        self.work_clock(&caller)
                            .await
                            .filter(|v| scoped.bound_clock(v))
                            .and_then(|v| v["tick"].as_u64())
                            .is_some_and(|t| card.expired(t))
                    } else {
                        false
                    };
                    self.duty_alert(
                        duty(action),
                        if expired {
                            DutyState::Expired
                        } else {
                            DutyState::Unavailable
                        },
                        Some(&card.work_id),
                        card.deadline().map(|d| d.to_string()).as_deref(),
                        tick,
                    );
                    continue;
                };
                let Ok(key) = self.with_memory(fresh_key) else {
                    return true;
                };
                let g = Grant {
                    did: self.did.clone(),
                    revision,
                    operation_key: key,
                    action,
                    work_id: Some(card.work_id.clone()),
                    version: Some(card.version),
                    expected_work_sha256: Some(scoped.work_sha256.clone()),
                    public_fields: body,
                };
                if !current() || !scoped.eligible(&g, identity) {
                    continue;
                }
                if !self
                    .with_memory(|c| authorize(c, &g, identity, grid, true))
                    .unwrap_or(false)
                {
                    return true;
                }
                job = self.with_memory(|c| load(c, &self.did)).ok().flatten();
                break;
            }
        }
        let Some(job) = job else {
            return false;
        };
        let g = &job.grant;
        let alert = |state, deadline: Option<&str>| {
            self.duty_alert(
                duty(g.action),
                state,
                Some(g.work_id.as_deref().unwrap_or(&g.operation_key)),
                deadline,
                tick,
            )
        };
        if job.civic != identity || job.grid != *grid || !current() {
            alert(DutyState::Unavailable, None);
            return true;
        }
        let observation = caller.call(receipt_read(&g.operation_key)).await;
        if !current() {
            alert(DutyState::Paused, None);
            return true;
        }
        match observation {
            Ok((200, text)) => {
                let acknowledged = receipt(g, job.before.as_ref(), identity, grid, &text, None)
                    .is_some_and(|card| {
                        job.clock_floor
                            .is_none_or(|floor| card.updated_tick() >= floor)
                    })
                    && self
                        .with_memory(|c| finish(c, &job, &text, job.before.as_ref(), tick))
                        .unwrap_or(false);
                if !acknowledged {
                    alert(DutyState::Uncertain, None);
                } else {
                    let mut mind = self.lock_mind();
                    if mind.work_waits.epoch == epoch {
                        mind.work_waits.follow_up = true;
                    }
                }
                return true;
            }
            Ok((404, text))
                if serde_json::from_str::<J>(&text)
                    .is_ok_and(|v| v == json!({"error":"work_receipt_not_found"}))
                    && job.phase != "sent_hold" => {}
            _ => {
                alert(
                    if job.phase == "ready" {
                        DutyState::Unavailable
                    } else {
                        DutyState::Uncertain
                    },
                    None,
                );
                return true;
            }
        }
        if !job.automatic && g.revision != revision {
            alert(DutyState::Paused, None);
            return true;
        }
        let mut clock_floor = None;
        let before = if g.action == Action::Create {
            if listing(&caller, identity, grid, "owner").await.is_none() {
                alert(DutyState::Unavailable, None);
                return true;
            }
            None
        } else {
            let Some(id) = g.work_id.as_deref() else {
                return true;
            };
            let Some(scoped) = detail(&caller, identity, grid, id).await else {
                alert(DutyState::Unavailable, None);
                return true;
            };
            if !scoped.eligible(g, identity)
                || job.before.as_ref().is_some_and(|c| c != &scoped.work)
            {
                // A ready automatic observation can be retired when an exact fresh
                // card proves that no write on that version is still authorized.
                if job.automatic && job.phase == "ready" && g.version != Some(scoped.work.version) {
                    let _ = self.with_memory(|c| change(c, &job, "ready", "superseded"));
                }
                alert(DutyState::Unavailable, None);
                return true;
            }
            if job.automatic || g.action == Action::Verify {
                let evidence = self
                    .work_evidence(link, &caller, &scoped, g.action, revision)
                    .await;
                if evidence.as_ref().map(|(body, _)| body) != Some(&g.public_fields) {
                    alert(DutyState::Unavailable, None);
                    return true;
                }
                clock_floor = evidence.and_then(|(_, floor)| floor);
            } else if scoped.work.clock_card()
                && matches!(
                    g.action,
                    Action::Answer | Action::Define | Action::Plan | Action::PlanApprove
                )
                && !(g.action == Action::Answer && g.public_fields["accept"] == false)
            {
                let Some(observed) = self.work_clock(&caller).await else {
                    alert(DutyState::Unavailable, None);
                    return true;
                };
                if !scoped.bound_clock(&observed) {
                    alert(DutyState::Unavailable, None);
                    return true;
                }
                clock_floor = observed["tick"].as_u64();
            }
            Some(scoped.work)
        };
        let Some(request) = g.request() else {
            alert(DutyState::Unavailable, None);
            return true;
        };
        let Some(permit) = IndependentPermit::issue(
            Workflow::Work,
            &g.action.operation(),
            g.work_id.as_deref(),
            request.clone(),
        ) else {
            alert(DutyState::Unavailable, None);
            return true;
        };
        if !current() {
            alert(DutyState::Paused, None);
            return true;
        }
        if job
            .clock_floor
            .is_some_and(|old| clock_floor.is_none_or(|floor| floor < old))
        {
            alert(DutyState::Uncertain, None);
            return true;
        }
        if !self
            .with_memory(|c| reserve(c, &job, before.as_ref(), clock_floor))
            .unwrap_or(false)
        {
            alert(DutyState::Unavailable, None);
            return true;
        }
        let response = permit.send(&caller, request, current).await;
        match response {
            Ok((status, raw))
                if receipt(g, before.as_ref(), identity, grid, &raw, Some(status)).is_some_and(
                    |card| clock_floor.is_none_or(|floor| card.updated_tick() >= floor),
                ) =>
            {
                if self
                    .with_memory(|c| finish(c, &job, &raw, before.as_ref(), tick))
                    .unwrap_or(false)
                {
                    let mut mind = self.lock_mind();
                    if mind.work_waits.epoch == epoch {
                        mind.work_waits.follow_up = true;
                    }
                } else {
                    alert(DutyState::Uncertain, None);
                }
            }
            Ok(_) => {
                let _ = self.with_memory(|c| change(c, &job, "sent", "sent_hold"));
                alert(DutyState::Uncertain, None);
            }
            Err(_) => alert(DutyState::Uncertain, None),
        }
        true
    }
}

#[cfg(test)]
mod properties;
#[cfg(test)]
mod readiness;
