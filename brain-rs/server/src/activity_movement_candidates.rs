//! P-MOVPLAN-01/02: exact owner-approved current route and parcel projection, no POST transport.
use crate::{
    activity_comparison::VerifiedReceipt,
    activity_grid_candidates::{fields, sha, strict, uuid},
    brain::Brain,
    grid::GridLink,
    grid_tools::{relay_request, GridCaller, PlannerGrant, Request},
};
use noesis_brain::activity_weighting::{
    Candidate, Eligibility, MethodHistory, Receipt, Resource, Signal, Unit,
};
use noesis_brain::telos::{GoalStatus, TelosManager};
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{collections::BTreeMap, sync::Arc};
const LIMIT: u64 = 9_007_199_254_740_991;
const PATH: &str = "/api/v1/grid/regions";
pub(crate) const ACTIONS: [&str; 3] = ["act_move", "parcel_join", "parcel_leave"];
const SCHEMA:&str="CREATE TABLE IF NOT EXISTS activity_movement_plans (did TEXT,plan_id TEXT,action TEXT,goal_id TEXT,goal_revision INTEGER,task_id INTEGER,grid TEXT,civic TEXT,endpoint TEXT,grant_json TEXT,issued_tick INTEGER,clock_origin INTEGER,travel_ticks INTEGER,active INTEGER NOT NULL,checked INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(did,plan_id));";
fn slug(v: &str, zone: bool) -> bool {
    !v.is_empty()
        && v.bytes().all(|b| {
            b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_' || (!zone && b == b'-')
        })
}
fn target_valid(a: &str, v: &str) -> bool {
    match a {
        "act_move" => v.len() <= 128 && slug(v, false),
        "parcel_join" | "parcel_leave" => {
            let parts: Vec<_> = v.split(':').collect();
            parts.len() == 3
                && slug(parts[0], false)
                && slug(parts[1], true)
                && parts[2].len() == 4
                && parts[2].bytes().all(|b| b.is_ascii_digit())
        }
        _ => false,
    }
}
fn projection_hash(v: &Value) -> Option<String> {
    let n = v["travel_cost_ticks"]
        .as_f64()
        .filter(|n| n.is_finite() && *n >= 0.0 && *n <= LIMIT as f64)?;
    let bits = format!("{:016x}", if n == 0.0 { 0 } else { n.to_bits() });
    let canon = json!([
        v["action"],
        v["target"],
        v["origin_region"],
        v["hidden"],
        v["eligible"],
        v["permission"],
        v["structure_visibility"],
        v["present"],
        bits,
        v["travel_budget_ticks"],
        v["cost_wei"]
    ]);
    Some(format!(
        "{:x}",
        Sha256::digest(canon.to_string().as_bytes())
    ))
}
fn projection_valid(v: &Value) -> bool {
    let (
        Some(a),
        Some(t),
        Some(eligible),
        Some(present),
        Some(cost),
        Some(ticks),
        Some(permission),
    ) = (
        v["action"].as_str(),
        v["target"].as_str(),
        v["eligible"].as_bool(),
        v["present"].as_bool(),
        v["travel_cost_ticks"].as_f64(),
        v["travel_budget_ticks"].as_u64(),
        v["permission"].as_str(),
    )
    else {
        return false;
    };
    if !fields(
        v,
        &[
            "action",
            "target",
            "origin_region",
            "hidden",
            "eligible",
            "permission",
            "structure_visibility",
            "present",
            "travel_cost_ticks",
            "travel_budget_ticks",
            "cost_wei",
        ],
    ) || !target_valid(a, t)
        || !v["hidden"].is_boolean()
        || !cost.is_finite()
        || cost < 0.0
        || cost > LIMIT as f64
        || ticks != cost.ceil() as u64
        || v["cost_wei"] != "0"
    {
        return false;
    }
    if a == "act_move" {
        return v["origin_region"]
            .as_str()
            .is_some_and(|s| target_valid(a, s) && (!eligible || s != t))
            && permission == "public_region"
            && v["structure_visibility"].is_null()
            && !present;
    }
    let visibility = &v["structure_visibility"];
    if !v["origin_region"].is_null()
        || cost != 0.0
        || ticks != 0
        || !(visibility.is_null() || visibility == "open" || visibility == "private")
    {
        return false;
    }
    if a == "parcel_join" {
        matches!(permission, "owner" | "open" | "allowlist" | "none")
            && (!eligible || (!present && permission != "none" && !visibility.is_null()))
    } else {
        permission == if present { "present" } else { "none" } && (!eligible || present)
    }
}
fn scope(v: &Value, grid: &str, civic: &str) -> bool {
    fields(
        v,
        &[
            "movement_cas_version",
            "grid_name",
            "civic_did",
            "lifetime_tick",
            "clock_tick",
            "projection",
            "projection_sha256",
        ],
    ) && v["movement_cas_version"].as_u64() == Some(1)
        && v["grid_name"].as_str() == Some(grid)
        && v["civic_did"].as_str() == Some(civic)
        && !civic
            .to_ascii_lowercase()
            .starts_with("did:civic:noesis:human:")
        && v["lifetime_tick"].as_u64().is_some_and(|t| t <= LIMIT)
        && v["clock_tick"].as_u64().is_some_and(|t| {
            t <= LIMIT && v["lifetime_tick"].as_u64().is_some_and(|life| t <= life)
        })
        && projection_valid(&v["projection"])
        && projection_hash(&v["projection"]).as_deref() == v["projection_sha256"].as_str()
}
#[derive(Clone, Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub(crate) struct Grant {
    did: String,
    policy_revision: u64,
    goal_id: String,
    goal_revision: u64,
    task_id: u64,
    plan_id: String,
    action: String,
    target: String,
    expected_projection_sha256: String,
    move_budget: u64,
    travel_tick_budget: u64,
    relevance: u16,
    visibility_consent: bool,
    #[serde(default, skip_serializing_if = "Option::is_none", deserialize_with = "present_tick")]
    arrive_by_lifetime_tick: Option<u64>,
}
fn present_tick<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Option<u64>, D::Error> {
    u64::deserialize(d).map(Some)
}
impl Grant {
    fn valid(&self) -> bool {
        !self.did.is_empty()
            && self.policy_revision <= LIMIT
            && self.goal_id.starts_with("g-")
            && (1..=LIMIT).contains(&self.goal_revision)
            && (1..=LIMIT).contains(&self.task_id)
            && uuid(&self.plan_id)
            && target_valid(&self.action, &self.target)
            && sha(&self.expected_projection_sha256)
            && self.move_budget <= LIMIT
            && self.travel_tick_budget <= LIMIT
            && self.relevance <= 10000
            && self.visibility_consent
            && self.arrive_by_lifetime_tick.is_none_or(|by| {
                self.action == "act_move" && (1..=LIMIT).contains(&by)
            })
    }
    fn projection(&self, tick: u64) -> Option<PlannerGrant> {
        if !self.valid() || tick > LIMIT {
            return None;
        }
        let catalog: Value =
            serde_json::from_str(include_str!("stage0_privacy.generated.json")).ok()?;
        let tool = catalog["tools"]
            .as_array()?
            .iter()
            .filter(|t| t["name"].as_str() == Some(&self.action))
            .collect::<Vec<_>>();
        if tool.len() != 1 {
            return None;
        }
        let noesis_brain::json::Value::Object(tool) =
            noesis_brain::json::parse(&tool[0].to_string())?
        else {
            return None;
        };
        let input = if self.action == "act_move" {
            json!({"region":self.target})
        } else {
            json!({"id":self.target})
        };
        let request = relay_request(
            &tool,
            &noesis_brain::json::parse(&input.to_string())?,
            tick as i64,
        )
        .ok()?;
        PlannerGrant::from_approved(tool, request)
    }
}
fn exact_scope(g: &Grant, v: &Value) -> bool {
    v["projection"]["eligible"] == true
        && v["projection"]["action"].as_str() == Some(&g.action)
        && v["projection"]["target"].as_str() == Some(&g.target)
        && v["projection_sha256"].as_str() == Some(&g.expected_projection_sha256)
        && v["clock_tick"]
            .as_u64()
            .is_some_and(|t| g.projection(t).is_some())
}
fn task_current(c: &Connection, goals: &TelosManager, g: &Grant) -> bool {
    goals.goals.iter().any(|x|x.id==g.goal_id&&x.revision==g.goal_revision&&x.is_active())&&c.query_row("SELECT EXISTS(SELECT 1 FROM goal_tasks WHERE task_id=? AND goal_key=? AND status='pending')",params![g.task_id,g.goal_id],|r|r.get::<_,bool>(0)).unwrap_or(false)
}
#[derive(Clone)]
struct Plan {
    grant: Grant,
    grid: String,
    civic: String,
    endpoint: String,
    issued: u64,
    origin: u64,
    travel: u64,
    active: bool,
}
fn plans(c: &Connection, did: &str) -> rusqlite::Result<Vec<Plan>> {
    c.execute_batch(SCHEMA)?;
    let mut q=c.prepare("SELECT grant_json,grid,civic,endpoint,issued_tick,clock_origin,travel_ticks,active FROM activity_movement_plans WHERE did=? ORDER BY checked,rowid")?;
    let rows = q
        .query_map([did], |r| {
            let raw: String = r.get(0)?;
            let grant: Grant =
                serde_json::from_str(&raw).map_err(|_| rusqlite::Error::InvalidQuery)?;
            let issued: u64 = r.get(4)?;
            let origin: u64 = r.get(5)?;
            let travel: u64 = r.get(6)?;
            let active: i64 = r.get(7)?;
            if !grant.valid()
                || grant.did != did
                || issued > LIMIT
                || origin > LIMIT
                || travel > LIMIT
                || !(0..=1).contains(&active)
            {
                return Err(rusqlite::Error::InvalidQuery);
            }
            Ok(Plan {
                grant,
                grid: r.get(1)?,
                civic: r.get(2)?,
                endpoint: r.get(3)?,
                issued,
                origin,
                travel,
                active: active == 1,
            })
        })?
        .collect();
    rows
}
fn register(
    c: &Connection,
    grid: &str,
    civic: &str,
    endpoint: &str,
    goals: &TelosManager,
    g: &Grant,
    v: &Value,
) -> rusqlite::Result<bool> {
    let tx = c.unchecked_transaction()?;
    if !crate::workshop_policy::manual_allowed(&tx, &g.did, &g.plan_id)
        || !register_in(&tx, grid, civic, endpoint, goals, g, v)?
    {
        return Ok(false);
    }
    tx.commit()?;
    Ok(true)
}

pub(crate) fn register_in(
    tx: &rusqlite::Transaction<'_>,
    grid: &str,
    civic: &str,
    endpoint: &str,
    goals: &TelosManager,
    g: &Grant,
    v: &Value,
) -> rusqlite::Result<bool> {
    if !exact_scope(g, v) || !task_current(tx, goals, g) {
        return Ok(false);
    }
    tx.execute_batch(SCHEMA)?;
    let origin = v["lifetime_tick"]
        .as_u64()
        .zip(v["clock_tick"].as_u64())
        .and_then(|(l, t)| l.checked_sub(t))
        .ok_or(rusqlite::Error::InvalidQuery)?;
    if let Some(by) = g.arrive_by_lifetime_tick {
        let issued = v["lifetime_tick"].as_u64().ok_or(rusqlite::Error::InvalidQuery)?;
        let travel = v["projection"]["travel_budget_ticks"].as_u64().ok_or(rusqlite::Error::InvalidQuery)?;
        let hard = goals.goals.iter().find(|goal| goal.id == g.goal_id)
            .and_then(|goal| goal.deadline_tick);
        if by <= issued || by - issued < travel
            || hard.is_some_and(|deadline| by - origin > deadline.max(0) as u64)
        {
            return Ok(false);
        }
    }
    for p in plans(tx, &g.did)? {
        if p.grant.plan_id == g.plan_id {
            let mut old = p.grant.clone();
            old.policy_revision = g.policy_revision;
            if old != *g
                || p.grid != grid
                || p.civic != civic
                || p.endpoint != endpoint
                || p.origin != origin
            {
                return Ok(false);
            }
        }
        if p.active
            && p.grant.action != g.action
            && p.grant.goal_id == g.goal_id
            && p.grant.goal_revision == g.goal_revision
            && p.grant.task_id == g.task_id
            && (p.grant.move_budget != g.move_budget
                || p.grant.travel_tick_budget != g.travel_tick_budget)
        {
            return Ok(false);
        }
    }
    tx.execute(
        "UPDATE activity_movement_plans SET active=0 WHERE did=? AND action=?",
        params![g.did, g.action],
    )?;
    tx.execute("INSERT INTO activity_movement_plans (did,plan_id,action,goal_id,goal_revision,task_id,grid,civic,endpoint,grant_json,issued_tick,clock_origin,travel_ticks,active) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,1) ON CONFLICT(did,plan_id) DO UPDATE SET active=1,grant_json=excluded.grant_json",params![g.did,g.plan_id,g.action,g.goal_id,g.goal_revision,g.task_id,grid,civic,endpoint,serde_json::to_string(g).map_err(|_|rusqlite::Error::InvalidQuery)?,v["lifetime_tick"].as_u64().ok_or(rusqlite::Error::InvalidQuery)?,origin,v["projection"]["travel_budget_ticks"].as_u64().ok_or(rusqlite::Error::InvalidQuery)?])?;
    Ok(true)
}
fn id(p: &Plan) -> String {
    format!("movement:{}", p.grant.plan_id)
}
fn has_receipt(c: &Connection, did: &str, p: &Plan) -> rusqlite::Result<bool> {
    if !c.query_row("SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='activity_comparison_receipts')",[],|r|r.get::<_,bool>(0))?{return Ok(false);}
    c.query_row(
        "SELECT EXISTS(SELECT 1 FROM activity_comparison_receipts WHERE did=? AND receipt_id=?)",
        params![did, id(p)],
        |r| r.get(0),
    )
}
fn exact_receipt(v: &Value, p: &Plan) -> Option<VerifiedReceipt> {
    if !fields(v, &["receipt"]) || !p.grant.valid() {
        return None;
    }
    let r = &v["receipt"];
    let g = &p.grant;
    // P-HFAIL-01. Transport errors and denials never qualify as learned failures.
    let (evidence, outcome) = match r["status"].as_str()? {
        "completed" if r["audit_event_hash"].as_str().is_some_and(sha) => {
            ("audit_event_hash", Receipt::VerifiedSuccess)
        }
        "failed" if g.action == "act_move" && r["failure_reason"] == "destination_full" => {
            ("failure_reason", Receipt::VerifiedFailure)
        }
        _ => return None,
    };
    let tick = r["executed_lifetime_tick"]
        .as_u64()
        .filter(|t| p.issued <= *t && *t <= LIMIT)?;
    if !fields(
        r,
        &[
            "movement_cas_version",
            "grid_name",
            "civic_did",
            "operation_key",
            "action",
            "target",
            "projection_sha256",
            "executed_lifetime_tick",
            "travel_budget_ticks",
            "cost_wei",
            "status",
            evidence,
        ],
    ) || r["movement_cas_version"].as_u64() != Some(1)
        || r["grid_name"].as_str() != Some(&p.grid)
        || r["civic_did"].as_str() != Some(&p.civic)
        || r["operation_key"].as_str() != Some(&g.plan_id)
        || r["action"].as_str() != Some(&g.action)
        || r["target"].as_str() != Some(&g.target)
        || r["projection_sha256"].as_str() != Some(&g.expected_projection_sha256)
        || r["travel_budget_ticks"].as_u64() != Some(p.travel)
        || r["cost_wei"] != "0"
    {
        return None;
    }
    // P-MDEAD-01. Transport delays after the Grid move do not affect its outcome.
    let arrive_by_lifetime_tick = g.arrive_by_lifetime_tick.filter(|_| r["status"] == "completed");
    if arrive_by_lifetime_tick.is_some_and(|by| by <= p.issued || by - p.issued < p.travel) {
        return None;
    }
    let outcome = if arrive_by_lifetime_tick.is_some_and(|by| tick > by) {
        Receipt::VerifiedFailure
    } else {
        outcome
    };
    Some(VerifiedReceipt {
        arrive_by_lifetime_tick,
        id: id(p),
        goal_id: g.goal_id.clone(),
        goal_revision: g.goal_revision,
        plan_id: id(p),
        method: g.action.clone(),
        tick: tick as i64,
        outcome,
    })
}
pub(crate) struct Observation {
    pub(crate) views: BTreeMap<String, Value>,
    pub(crate) receipts: Vec<VerifiedReceipt>,
    pub(crate) revision: u64,
    pub(crate) endpoint: String,
}
pub(crate) fn collect(
    c: &Connection,
    did: &str,
    goals: &TelosManager,
    history: &MethodHistory,
    o: &Observation,
    current_tick: u64,
) -> Result<Vec<(Candidate, String)>, String> {
    let mut out = vec![];
    for p in plans(c, did).map_err(|e| e.to_string())? {
        let g = &p.grant;
        if !p.active
            || !crate::workshop_policy::permitted(c, did, &g.plan_id)
            || g.policy_revision != o.revision
            || !task_current(c, goals, g)
            || has_receipt(c, did, &p).map_err(|e| e.to_string())?
        {
            continue;
        }
        let goal = goals
            .goals
            .iter()
            .find(|x| x.id == g.goal_id)
            .ok_or("goal unavailable")?;
        let (spent,ticks):(u64,u64)=c.query_row("SELECT count(*),COALESCE(sum(p.travel_ticks),0) FROM activity_comparison_receipts r JOIN activity_movement_plans p ON p.did=r.did AND r.receipt_id='movement:'||p.plan_id WHERE p.did=? AND p.goal_id=? AND p.goal_revision=? AND p.task_id=?",params![did,g.goal_id,g.goal_revision,g.task_id],|r|Ok((r.get(0)?,r.get(1)?))).map_err(|e|e.to_string())?;
        let actual = p.endpoint == o.endpoint
            && o.views.get(&g.plan_id).is_some_and(|v| {
                v["grid_name"].as_str() == Some(&p.grid)
                    && v["civic_did"].as_str() == Some(&p.civic)
                    && v["lifetime_tick"].as_u64().is_some_and(|t| t >= p.issued)
                    && v["lifetime_tick"]
                        .as_u64()
                        .zip(v["clock_tick"].as_u64())
                        .and_then(|(l, t)| l.checked_sub(t))
                        == Some(p.origin)
                    && exact_scope(g, v)
                    && v["projection"]["travel_budget_ticks"].as_u64() == Some(p.travel)
            });
        let mut remaining_ticks = g.travel_tick_budget.saturating_sub(ticks);
        if let Some(deadline) = goal.deadline_tick {
            let observed_tick = o
                .views
                .get(&g.plan_id)
                .and_then(|v| v["clock_tick"].as_u64())
                .unwrap_or(current_tick)
                .max(current_tick);
            remaining_ticks = remaining_ticks.min(
                u64::try_from(deadline)
                    .unwrap_or(0)
                    .saturating_sub(observed_tick),
            );
        }
        let raw = if actual {
            vec![Signal {
                source: format!("grid-movement:{}", g.expected_projection_sha256),
                value: Unit::ONE,
                precision: 1,
            }]
        } else {
            vec![]
        };
        let signals = history.calibrated_signals(&g.goal_id, &g.action, &raw);
        let method_success = history.strategy_score(&g.goal_id, &g.action, &signals);
        let candidate = Candidate {
            id: id(&p),
            goal_id: g.goal_id.clone(),
            priority: Unit::new((goal.priority * 10000.0) as u16).ok_or("invalid priority")?,
            relevance: Unit::new(g.relevance).ok_or("invalid relevance")?,
            strategy_input: history.strategy_input(&g.action, &raw),
            signals,
            method_success,
            eligible_wait: 0,
            deadline_tick: goal.deadline_tick.map(|t| u64::try_from(t).unwrap_or(0)),
            resources: vec![
                Resource {
                    required: 1,
                    remaining: g.move_budget.saturating_sub(spent),
                },
                Resource {
                    required: p.travel,
                    remaining: remaining_ticks,
                },
            ],
            eligibility: Eligibility {
                authorized: actual,
                dependencies_ready: goal.dependencies.iter().all(|d| {
                    goals
                        .goals
                        .iter()
                        .any(|x| x.id == *d && x.status == GoalStatus::Completed)
                }),
                cooldown_ready: true,
                commitments_clear: true,
                safe_information: false,
            },
        };
        out.push((candidate, g.action.clone()));
    }
    Ok(out)
}
pub(crate) fn read(key: Option<&str>, target: Option<(&str, &str)>) -> Request {
    let mut query = vec![("movement_cas".into(), "1".into())];
    if let Some(k) = key {
        query.push(("receipt_operation_key".into(), k.into()));
    }
    if let Some((a, t)) = target {
        query.push(("action".into(), a.into()));
        query.push(("target".into(), t.into()));
    }
    Request {
        method: "GET".into(),
        path: PATH.into(),
        query,
        body: None,
    }
}
pub(crate) fn parse_grant(bytes: &[u8]) -> Option<Grant> {
    serde_json::from_value(strict(std::str::from_utf8(bytes).ok()?)?).ok()
}
async fn read_plan(
    caller: &dyn GridCaller,
    p: Option<&Plan>,
) -> Option<(Plan, Option<Value>, Option<(i64, String)>)> {
    let p = p?;
    let target = (&*p.grant.action, &*p.grant.target);
    let (view, receipt) = if p.active {
        let (v, r) = tokio::join!(
            caller.call(read(None, Some(target))),
            caller.call(read(Some(&p.grant.plan_id), None))
        );
        (
            v.ok()
                .filter(|(s, _)| *s == 200)
                .and_then(|(_, t)| strict(&t)),
            r.ok(),
        )
    } else {
        (
            None,
            caller.call(read(Some(&p.grant.plan_id), None)).await.ok(),
        )
    };
    Some((p.clone(), view, receipt))
}
impl Brain {
    fn movement_current(&self, link: &Arc<GridLink>, revision: u64) -> bool {
        self.autonomy.configured()
            && self.autonomy.current(revision)
            && self.grid.get().is_some_and(|l| Arc::ptr_eq(l, link))
    }
    pub(crate) async fn movement_review(&self, action: &str, target: &str) -> Option<Value> {
        self.data_dir.as_ref()?;
        if !target_valid(action, target) {
            return None;
        }
        let link = self.grid.get()?;
        let revision = self.autonomy.started()?;
        let caller = link.restricted_caller()?;
        let (s, t) = caller.call(read(None, Some((action, target)))).await.ok()?;
        let v = strict(&t)?;
        if s != 200
            || !scope(&v, &self.grid_name, caller.tokens.civic_did())
            || v["projection"]["action"].as_str() != Some(action)
            || v["projection"]["target"].as_str() != Some(target)
            || !self.movement_current(link, revision)
        {
            return None;
        }
        let goals = self.lock_telos();
        let c = self.lock_ledger();
        let rows:Vec<_>=goals.goals.iter().filter(|g|g.is_active()).filter_map(|g|{let mut q=c.prepare("SELECT task_id,description FROM goal_tasks WHERE goal_key=? AND status='pending' ORDER BY task_id").ok()?;let tasks=q.query_map([&g.id],|r|Ok(json!({"task_id":r.get::<_,u64>(0)?,"description":r.get::<_,String>(1)?}))).ok()?.collect::<rusqlite::Result<Vec<_>>>().ok()?;Some(json!({"goal_id":g.id,"goal_revision":g.revision,"description":g.description,"deadline_tick":g.deadline_tick,"tasks":tasks}))}).collect();
        Some(json!({"did":self.did,"policy_revision":revision,"observation":v,"goals":rows}))
    }
    pub(crate) async fn approve_movement(&self, g: Grant) -> Option<Value> {
        if self.data_dir.is_none() || g.did != self.did || !g.valid() {
            return None;
        }
        let link = self.grid.get()?;
        if !self.movement_current(link, g.policy_revision) {
            return None;
        }
        let caller = link.restricted_caller()?;
        let civic = caller.tokens.civic_did();
        let (s, t) = caller.call(read(Some(&g.plan_id), None)).await.ok()?;
        if s != 404 || strict(&t) != Some(json!({"error":"movement_receipt_not_found"})) {
            return None;
        }
        let (s, t) = caller
            .call(read(None, Some((&g.action, &g.target))))
            .await
            .ok()?;
        let v = strict(&t)?;
        if s != 200
            || !scope(&v, &self.grid_name, civic)
            || !self.movement_current(link, g.policy_revision)
        {
            return None;
        }
        let goals = self.lock_telos();
        if !register(
            &self.lock_ledger(),
            &self.grid_name,
            civic,
            &link.base_url,
            &goals,
            &g,
            &v,
        )
        .ok()?
        {
            return None;
        }
        Some(json!({"comparison_only":true,"plan_id":g.plan_id}))
    }
    pub(crate) async fn execute_ranked_movement(&self,link:&Arc<GridLink>,revision:u64,tick:i64,chosen:&str,activation:&crate::stage0_release::ActiveStage0)->Option<()> {
        let caller=link.restricted_caller()?;let civic=caller.tokens.civic_did();
        let plan={let conn=self.lock_ledger();plans(&conn,&self.did).ok()?.into_iter().find(|p|id(p)==chosen && p.active && p.grid==self.grid_name && p.civic==civic && p.endpoint==link.base_url && p.grant.policy_revision==revision)?};
        let g=&plan.grant;
        let (status,text)=caller.call(read(Some(&g.plan_id),None)).await.ok()?;
        if status!=404 || strict(&text)!=Some(json!({"error":"movement_receipt_not_found"})) {return None;}
        let (status,text)=caller.call(read(None,Some((&g.action,&g.target)))).await.ok()?;
        let view=strict(&text)?;
        if status!=200 || !scope(&view,&self.grid_name,civic) || !self.movement_current(link,revision) {return None;}
        let observed=Observation{views:BTreeMap::from([(g.plan_id.clone(),view.clone())]),receipts:vec![],revision,endpoint:link.base_url.clone()};
        let eligible=|| {
            let _foreground=match self.foreground.try_write(){Ok(guard)=>guard,Err(_)=>return false};
            let goals=self.lock_telos();let conn=self.lock_ledger();
            if !self.movement_current(link,revision) || crate::activity_comparison::selected(&conn,&self.did,tick).as_deref()!=Some(chosen) {return false;}
            let Ok(history)=crate::activity_comparison::history(&conn,&self.did) else{return false;};
            let Ok(candidates)=collect(&conn,&self.did,&goals,&history,&observed,link.tick().max(tick) as u64) else{return false;};
            candidates.iter().find(|(c,_)|c.id==chosen).is_some_and(|(c,_)|noesis_brain::activity_weighting::compare(noesis_brain::activity_weighting::Turn{tick:link.tick().max(tick) as u64,..Default::default()},std::slice::from_ref(c)).chosen.as_deref()==Some(chosen)) && crate::activity_comparison::reserve_selected(&conn,&self.did,tick,chosen)
        };
        let path=match g.action.as_str(){"act_move"=>"/api/v1/brain/actions".into(),"parcel_join"=>format!("/api/v1/civic/parcels/{}/join",crate::grid_tools::quote(&g.target)),"parcel_leave"=>format!("/api/v1/civic/parcels/{}/leave",crate::grid_tools::quote(&g.target)),_=>return None};
        let request=Request{method:"POST".into(),path,query:vec![],body:Some(noesis_brain::json::parse(&json!({"movement_cas_version":1,"operation_key":g.plan_id,"action":g.action,"target":g.target,"expected_projection_sha256":g.expected_projection_sha256}).to_string())?)};
        let grant=g.projection(view["clock_tick"].as_u64()?)?.with_protocol(request)?;
        let (status,text)=grant.send_exact(&caller,||activation.with_current(eligible)==Some(true)).await.ok()?;
        if status!=201{return None;}
        let receipt=exact_receipt(&strict(&text)?,&plan)?;
        crate::activity_comparison::record_dispatch_receipt(&self.lock_ledger(),&self.did,receipt).ok()?;
        Some(())
    }
    pub(crate) async fn observe_movement(&self) -> Option<Observation> {
        let link = self.grid.get()?;
        let revision = self.autonomy.started()?;
        if !self.movement_current(link, revision) {
            return None;
        }
        let caller = link.restricted_caller()?;
        let civic = caller.tokens.civic_did();
        let pending = {
            let c = self.lock_ledger();
            plans(&c, &self.did)
                .ok()?
                .into_iter()
                .filter(|p| {
                    p.grid == self.grid_name
                        && p.civic == civic
                        && p.endpoint == link.base_url
                        && !has_receipt(&c, &self.did, p).unwrap_or(true)
                })
                .collect::<Vec<_>>()
        };
        let active: Vec<_> = ACTIONS
            .iter()
            .map(|a| pending.iter().find(|p| p.active && p.grant.action == *a))
            .collect();
        let other = pending.iter().find(|p| !p.active);
        let (a, b, c, d) = tokio::join!(
            read_plan(&caller, active[0]),
            read_plan(&caller, active[1]),
            read_plan(&caller, active[2]),
            read_plan(&caller, other)
        );
        if !self.movement_current(link, revision) {
            return None;
        }
        let mut views = BTreeMap::new();
        let mut receipts = vec![];
        for (p, view, result) in [a, b, c, d].into_iter().flatten() {
            let _=self.lock_ledger().execute("UPDATE activity_movement_plans SET checked=(SELECT COALESCE(MAX(checked),0)+1 FROM activity_movement_plans WHERE did=?) WHERE did=? AND plan_id=?",params![self.did,self.did,p.grant.plan_id]);
            if p.active
                && result.as_ref().is_some_and(|(s, t)| {
                    *s == 404 && strict(t) == Some(json!({"error":"movement_receipt_not_found"}))
                })
            {
                if let Some(v) = view.filter(|v| scope(v, &self.grid_name, civic)) {
                    views.insert(p.grant.plan_id.clone(), v);
                }
            }
            if let Some(r) = result
                .filter(|(s, _)| *s == 200)
                .and_then(|(_, t)| strict(&t))
                .and_then(|v| exact_receipt(&v, &p))
            {
                receipts.push(r);
            }
        }
        Some(Observation {
            views,
            receipts,
            revision,
            endpoint: link.base_url.clone(),
        })
    }
}

#[cfg(test)]
mod tests;
