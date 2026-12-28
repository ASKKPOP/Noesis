//! P-GRIDPLAN-01/02. Comparison-only owner-approved physics plans. No POST transport here.
use crate::{
    activity_comparison::VerifiedReceipt,
    brain::Brain,
    grid::GridLink,
    grid_tools::{GridCaller, PlannerGrant, Request},
};
use noesis_brain::activity_weighting::{
    Candidate, Eligibility, MethodHistory, Receipt, Resource, Signal, Unit,
};
use noesis_brain::telos::{GoalStatus, TelosManager};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::sync::Arc;
const LIMIT: u64 = 9_007_199_254_740_991;
const PATH: &str = "/api/v1/physics/environments";
pub(crate) const METHOD: &str = "physics_check";
pub(crate) const SPEC_KEYS: [&str; 12] = [
    "mass_kg",
    "massIn_kg",
    "massOut_kg",
    "energyIn_J",
    "energyOut_J",
    "load_N",
    "yield_N",
    "dissipated_W",
    "radiated_W",
    "generation_W",
    "consumption_W",
    "altitude_km",
];
const ENV_KEYS: [&str; 5] = [
    "gravity_ms2",
    "solar_constant_wm2",
    "orbital_ref_radius_km",
    "light_delay_ms",
    "min_stable_altitude_km",
];
const SCHEMA:&str="CREATE TABLE IF NOT EXISTS activity_physics_plans (did TEXT,plan_id TEXT,goal_id TEXT,goal_revision INTEGER,task_id INTEGER,grid TEXT,civic TEXT,endpoint TEXT,grant_json TEXT,issued_tick INTEGER,active INTEGER NOT NULL,checked INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(did,plan_id));";
pub(crate) fn uuid(s: &str) -> bool {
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
pub(crate) fn sha(s: &str) -> bool {
    s.len() == 64
        && s.bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}
fn hash_numbers(v: &Value, keys: &[&str], prefix: &[u8]) -> Option<String> {
    let mut h = Sha256::new();
    h.update(prefix);
    for k in keys {
        let n = v[*k]
            .as_f64()
            .filter(|n| n.is_finite() && n.abs() <= LIMIT as f64)?;
        h.update(if n == 0.0 { 0.0f64 } else { n }.to_be_bytes());
    }
    Some(format!("{:x}", h.finalize()))
}
pub(crate) fn fields(v: &Value, keys: &[&str]) -> bool {
    v.as_object()
        .is_some_and(|m| m.len() == keys.len() && keys.iter().all(|k| m.contains_key(*k)))
}
fn valid_spec(v: &Value) -> bool {
    fields(v, &SPEC_KEYS) && hash_numbers(v, &SPEC_KEYS, b"").is_some()
}
fn env_name(s: &str) -> bool {
    matches!(s, "Earth-orbit" | "Moon" | "Mars")
}
fn env_valid(v: &Value) -> bool {
    if !fields(v, &["environment", "environment_sha256"]) {
        return false;
    }
    let e = &v["environment"];
    let Some(name) = e["name"].as_str().filter(|n| env_name(n)) else {
        return false;
    };
    let mut keys = ENV_KEYS.to_vec();
    keys.push("name");
    fields(e, &keys)
        && ENV_KEYS
            .iter()
            .all(|k| e[*k].as_f64().is_some_and(|v| v >= 0.0))
        && hash_numbers(e, &ENV_KEYS, format!("{name}\0").as_bytes()).as_deref()
            == v["environment_sha256"].as_str()
}
fn scope(v: &Value, grid: &str, civic: &str) -> bool {
    let Some(envs) = v["environments"].as_array() else {
        return false;
    };
    let mut names = std::collections::HashSet::new();
    fields(
        v,
        &[
            "comparison_cas_version",
            "grid_name",
            "civic_did",
            "lifetime_tick",
            "eligible",
            "environments",
            "count",
        ],
    ) && v["comparison_cas_version"].as_u64() == Some(1)
        && v["grid_name"].as_str() == Some(grid)
        && v["civic_did"].as_str() == Some(civic)
        && !civic
            .to_ascii_lowercase()
            .starts_with("did:civic:noesis:human:")
        && v["lifetime_tick"].as_u64().is_some_and(|t| t <= LIMIT)
        && v["eligible"].is_boolean()
        && (1..=3).contains(&envs.len())
        && v["count"].as_u64() == Some(envs.len() as u64)
        && envs
            .iter()
            .all(|e| env_valid(e) && names.insert(e["environment"]["name"].as_str().unwrap_or("")))
}
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub(crate) struct Grant {
    did: String,
    policy_revision: u64,
    goal_id: String,
    goal_revision: u64,
    task_id: u64,
    plan_id: String,
    env: String,
    expected_environment_sha256: String,
    spec: Value,
    check_budget: u64,
    relevance: u16,
    public_spec: bool,
}
impl Grant {
    fn valid(&self) -> bool {
        !self.did.is_empty()
            && self.policy_revision <= LIMIT
            && self.goal_id.starts_with("g-")
            && (1..=LIMIT).contains(&self.goal_revision)
            && (1..=LIMIT).contains(&self.task_id)
            && uuid(&self.plan_id)
            && env_name(&self.env)
            && sha(&self.expected_environment_sha256)
            && valid_spec(&self.spec)
            && self.check_budget <= LIMIT
            && self.relevance <= 10000
            && self.public_spec
    }
    fn projection(&self) -> Option<PlannerGrant> {
        if !self.valid() {
            return None;
        }
        let catalog: Value =
            serde_json::from_str(include_str!("stage0_privacy.generated.json")).ok()?;
        let tools: Vec<_> = catalog["tools"]
            .as_array()?
            .iter()
            .filter(|t| t["name"] == METHOD)
            .collect();
        if tools.len() != 1 {
            return None;
        }
        let noesis_brain::json::Value::Object(tool) =
            noesis_brain::json::parse(&tools[0].to_string())?
        else {
            return None;
        };
        PlannerGrant::from_approved(
            tool,
            Request {
                method: "POST".into(),
                path: "/api/v1/physics/check".into(),
                query: vec![],
                body: Some(noesis_brain::json::parse(
                    &json!({"env":self.env,"spec":self.spec}).to_string(),
                )?),
            },
        )
    }
}
fn exact_env(g: &Grant, v: &Value) -> bool {
    v["eligible"] == true
        && v["environments"].as_array().is_some_and(|es| {
            es.iter().any(|e| {
                e["environment"]["name"].as_str() == Some(&g.env)
                    && e["environment_sha256"].as_str() == Some(&g.expected_environment_sha256)
            })
        })
}
fn task_current(c: &Connection, goals: &TelosManager, g: &Grant) -> bool {
    goals.goals.iter().any(|x|x.id==g.goal_id&&x.revision==g.goal_revision&&x.is_active())&&c.query_row("SELECT EXISTS(SELECT 1 FROM goal_tasks WHERE task_id=? AND goal_key=? AND status='pending')",params![g.task_id,g.goal_id],|r|r.get::<_,bool>(0)).unwrap_or(false)
}
#[derive(Debug, Clone)]
pub(crate) struct Plan {
    grant: Grant,
    grid: String,
    civic: String,
    endpoint: String,
    issued: u64,
    active: bool,
}
fn plans(c: &Connection, did: &str) -> rusqlite::Result<Vec<Plan>> {
    c.execute_batch(SCHEMA)?;
    let mut q=c.prepare("SELECT grant_json,grid,civic,endpoint,issued_tick,active FROM activity_physics_plans WHERE did=? ORDER BY checked,rowid")?;
    let rows = q
        .query_map([did], |r| {
            let raw: String = r.get(0)?;
            let g: Grant = serde_json::from_str(&raw).map_err(|_| rusqlite::Error::InvalidQuery)?;
            let issued: u64 = r.get(4)?;
            let active: i64 = r.get(5)?;
            if !g.valid() || g.did != did || issued > LIMIT || !(0..=1).contains(&active) {
                return Err(rusqlite::Error::InvalidQuery);
            }
            Ok(Plan {
                grant: g,
                grid: r.get(1)?,
                civic: r.get(2)?,
                endpoint: r.get(3)?,
                issued,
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
    view: &Value,
) -> rusqlite::Result<bool> {
    let tx = c.unchecked_transaction()?;
    if !crate::workshop_policy::manual_allowed(&tx, &g.did, &g.plan_id)
        || !register_in(&tx, grid, civic, endpoint, goals, g, view)?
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
    view: &Value,
) -> rusqlite::Result<bool> {
    let did = &g.did;
    if g.projection().is_none() || !task_current(tx, goals, g) || !exact_env(g, view) {
        return Ok(false);
    }
    tx.execute_batch(SCHEMA)?;
    if let Some(p) = plans(tx, did)?
        .into_iter()
        .find(|p| p.grant.plan_id == g.plan_id)
    {
        let mut old = p.grant;
        old.policy_revision = g.policy_revision;
        if old != *g || p.grid != grid || p.civic != civic || p.endpoint != endpoint {
            return Ok(false);
        }
    }
    tx.execute(
        "UPDATE activity_physics_plans SET active=0 WHERE did=?",
        [did],
    )?;
    tx.execute("INSERT INTO activity_physics_plans (did,plan_id,goal_id,goal_revision,task_id,grid,civic,endpoint,grant_json,issued_tick,active) VALUES (?,?,?,?,?,?,?,?,?,?,1) ON CONFLICT(did,plan_id) DO UPDATE SET active=1,grant_json=excluded.grant_json",params![did,g.plan_id,g.goal_id,g.goal_revision,g.task_id,grid,civic,endpoint,serde_json::to_string(g).map_err(|_|rusqlite::Error::InvalidQuery)?,view["lifetime_tick"].as_u64().ok_or(rusqlite::Error::InvalidQuery)?])?;
    Ok(true)
}
fn id(p: &Plan) -> String {
    format!("physics:{}", p.grant.plan_id)
}
fn has_receipt(c: &Connection, did: &str, p: &Plan) -> rusqlite::Result<bool> {
    if !c.query_row("SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='activity_comparison_receipts')",[],|r|r.get::<_,bool>(0))? {return Ok(false);}

    c.query_row(
        "SELECT EXISTS(SELECT 1 FROM activity_comparison_receipts WHERE did=? AND receipt_id=?)",
        params![did, id(p)],
        |r| r.get(0),
    )
}
fn exact_receipt(v: &Value, p: &Plan) -> Option<VerifiedReceipt> {
    if !fields(v, &["receipt"]) {
        return None;
    }
    let r = &v["receipt"];
    let g = &p.grant;
    g.projection()?;
    let tick = r["checked_lifetime_tick"]
        .as_u64()
        .filter(|t| p.issued <= *t && *t <= LIMIT)?;
    let ok = r["ok"].as_bool()?;
    let violations = r["violations"].as_array()?;
    let mut seen = std::collections::HashSet::new();
    if !fields(
        r,
        &[
            "comparison_cas_version",
            "grid_name",
            "civic_did",
            "operation_key",
            "environment_sha256",
            "spec_sha256",
            "env",
            "checked_lifetime_tick",
            "ok",
            "violations",
        ],
    ) || r["comparison_cas_version"].as_u64() != Some(1)
        || r["grid_name"].as_str() != Some(&p.grid)
        || r["civic_did"].as_str() != Some(&p.civic)
        || r["operation_key"].as_str() != Some(&g.plan_id)
        || r["environment_sha256"].as_str() != Some(&g.expected_environment_sha256)
        || r["spec_sha256"].as_str() != hash_numbers(&g.spec, &SPEC_KEYS, b"").as_deref()
        || r["env"].as_str() != Some(&g.env)
        || ok != violations.is_empty()
        || !violations.iter().all(|v| {
            v.as_str().is_some_and(|s| {
                matches!(
                    s,
                    "dimensional"
                        | "mass"
                        | "energy"
                        | "structural"
                        | "thermal"
                        | "power"
                        | "orbital"
                ) && seen.insert(s)
            })
        })
    {
        return None;
    }
    Some(VerifiedReceipt {
        arrive_by_lifetime_tick: None,
        id: id(p),
        goal_id: g.goal_id.clone(),
        goal_revision: g.goal_revision,
        plan_id: id(p),
        method: METHOD.into(),
        tick: tick as i64,
        outcome: if ok {
            Receipt::VerifiedSuccess
        } else {
            Receipt::VerifiedFailure
        },
    })
}
pub(crate) fn collect(
    c: &Connection,
    did: &str,
    goals: &TelosManager,
    history: &MethodHistory,
    view: Option<&Value>,
    revision: u64,
    endpoint: &str,
) -> Result<Vec<Candidate>, String> {
    let mut result = vec![];
    for p in plans(c, did).map_err(|e| e.to_string())? {
        let g = &p.grant;
        if !p.active
            || !crate::workshop_policy::permitted(c, did, &g.plan_id)
            || g.policy_revision != revision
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
        let spent:u64=c.query_row("SELECT count(*) FROM activity_comparison_receipts r JOIN activity_physics_plans p ON p.did=r.did AND r.receipt_id='physics:'||p.plan_id WHERE p.did=? AND p.goal_id=? AND p.goal_revision=? AND p.task_id=?",params![did,g.goal_id,g.goal_revision,g.task_id],|r|r.get(0)).map_err(|e|e.to_string())?;
        let actual = p.endpoint == endpoint
            && view.is_some_and(|v| {
                v["grid_name"].as_str() == Some(&p.grid)
                    && v["civic_did"].as_str() == Some(&p.civic)
                    && exact_env(g, v)
                    && v["lifetime_tick"].as_u64().is_some_and(|t| t >= p.issued)
            });
        let raw = if actual {
            vec![Signal {
                source: format!("grid-env:{}", g.expected_environment_sha256),
                value: Unit::ONE,
                precision: 1,
            }]
        } else {
            vec![]
        };
        let signals = history.calibrated_signals(&g.goal_id, METHOD, &raw);
        let method_success = history.strategy_score(&g.goal_id, METHOD, &signals);
        result.push(Candidate {
            id: id(&p),
            goal_id: g.goal_id.clone(),
            priority: Unit::new((goal.priority * 10000.0) as u16).ok_or("invalid priority")?,
            relevance: Unit::new(g.relevance).ok_or("invalid relevance")?,
            strategy_input: history.strategy_input(METHOD, &raw),
            signals,
            method_success,
            eligible_wait: 0,
            deadline_tick: goal.deadline_tick.map(|t| u64::try_from(t).unwrap_or(0)),
            resources: vec![Resource {
                required: 1,
                remaining: g.check_budget.saturating_sub(spent),
            }],
            eligibility: Eligibility {
                authorized: actual && g.projection().is_some(),
                dependencies_ready: goal.dependencies.iter().all(|d| {
                    goals
                        .goals
                        .iter()
                        .any(|x| x.id == *d && x.status == GoalStatus::Completed)
                }),
                cooldown_ready: true,
                commitments_clear: true,
                safe_information: true,
            },
        });
    }
    Ok(result)
}
pub(crate) fn read(key: Option<&str>) -> Request {
    let mut query = vec![("comparison_cas".into(), "1".into())];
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
pub(crate) fn strict(text: &str) -> Option<Value> {
    fn unique(v: &noesis_brain::json::Value) -> bool {
        use noesis_brain::json::Value::*;
        match v {
            Object(fields) => {
                let mut seen = std::collections::HashSet::new();
                fields.iter().all(|(k, v)| seen.insert(k) && unique(v))
            }
            List(v) => v.iter().all(unique),
            _ => true,
        }
    }
    if !unique(&noesis_brain::json::parse(text)?) {
        return None;
    }
    serde_json::from_str(text).ok()
}
pub(crate) fn parse_grant(bytes: &[u8]) -> Option<Grant> {
    serde_json::from_value(strict(std::str::from_utf8(bytes).ok()?)?).ok()
}
pub(crate) struct Observation {
    pub(crate) view: Option<Value>,
    pub(crate) receipts: Vec<VerifiedReceipt>,
    pub(crate) revision: u64,
    pub(crate) endpoint: String,
}
// P-PHYSLEARN-01. A completed round remains evidence after its policy expires.
fn failed_workshop_plan(
    c: &Connection,
    did: &str,
    grid: &str,
    round: &crate::workshop_policy::Round,
) -> rusqlite::Result<Option<(Plan, i64)>> {
    c.execute_batch(SCHEMA)?;
    c.query_row(
        "SELECT p.grant_json,w.physics_json,p.issued_tick,p.plan_id,r.tick,o.revision
         FROM workshop_rounds w
         JOIN workshop_policy o USING(did,policy_id)
         JOIN activity_physics_plans p ON p.did=w.did AND p.plan_id=w.physics_id
         JOIN activity_comparison_receipts r ON r.did=w.did AND r.receipt_id='physics:'||w.physics_id
         WHERE p.did=?1 AND p.grid=?2 AND p.civic=?3 AND p.endpoint=?4
           AND p.goal_id=?5 AND p.goal_revision=?6 AND p.task_id=?7
           AND json_extract(p.grant_json,'$.env')=?8
           AND o.grid=p.grid AND o.civic=p.civic AND o.endpoint=p.endpoint
           AND o.goal=p.goal_id AND o.goal_revision=p.goal_revision AND o.task=p.task_id
           AND r.goal_id=p.goal_id AND r.goal_revision=p.goal_revision AND r.plan_id=r.receipt_id
           AND r.method='physics_check' AND r.outcome='verified_failure'
         ORDER BY r.tick DESC,r.rowid DESC LIMIT 1",
        params![did, grid, round.civic, round.endpoint, round.goal_id,
                round.goal_revision, round.task_id, round.env],
        |row| {
            let grant = parse_grant(row.get::<_, String>(0)?.as_bytes())
                .ok_or(rusqlite::Error::InvalidQuery)?;
            if !grant.valid() || grant.did != did || grant.plan_id != row.get::<_, String>(3)?
                || grant.goal_id != round.goal_id || grant.goal_revision != round.goal_revision
                || grant.task_id != round.task_id || grant.env != round.env
                || grant.policy_revision != row.get::<_, u64>(5)?
                || parse_grant(row.get::<_, String>(1)?.as_bytes()).as_ref() != Some(&grant)
            {
                return Err(rusqlite::Error::InvalidQuery);
            }
            let plan = Plan {
                grant,
                grid: grid.into(),
                civic: round.civic.clone(),
                endpoint: round.endpoint.clone(),
                issued: row.get(2)?,
                active: false,
            };
            Ok((plan, row.get(4)?))
        },
    ).optional()
}

fn verified_feedback(p: &Plan, tick: i64, body: &Value) -> Option<Value> {
    let receipt = exact_receipt(body, p)?;
    if receipt.tick != tick || receipt.outcome != Receipt::VerifiedFailure {
        return None;
    }
    Some(json!({
        "source_id": p.grant.plan_id,
        "tick": tick,
        "violations": body["receipt"]["violations"],
        "spec": p.grant.spec,
    }))
}

impl Brain {
    pub(crate) async fn workshop_feedback(
        &self,
        round: &crate::workshop_policy::Round,
    ) -> Option<Value> {
        let link = self.grid.get()?;
        let caller = link.restricted_caller()?;
        if round.endpoint != link.base_url
            || round.civic != caller.tokens.civic_did()
            || !self.physics_current(link, round.revision)
        {
            return None;
        }
        let source =
            failed_workshop_plan(&self.lock_ledger(), &self.did, &self.grid_name, round).ok()?;
        let Some((plan, tick)) = source else {
            return Some(Value::Null);
        };
        let (status, text) = caller.call(read(Some(&plan.grant.plan_id))).await.ok()?;
        if status != 200 || !self.physics_current(link, round.revision) {
            return None;
        }
        verified_feedback(&plan, tick, &strict(&text)?)
    }
    fn physics_current(&self, link: &Arc<GridLink>, revision: u64) -> bool {
        self.autonomy.configured()
            && self.autonomy.current(revision)
            && self.grid.get().is_some_and(|l| Arc::ptr_eq(l, link))
    }
    pub(crate) async fn physics_review(&self) -> Option<Value> {
        self.data_dir.as_ref()?;
        let link = self.grid.get()?;
        let revision = self.autonomy.started()?;
        let caller = link.restricted_caller()?;
        let (status, text) = caller.call(read(None)).await.ok()?;
        let v = strict(&text)?;
        if status != 200
            || !scope(&v, &self.grid_name, caller.tokens.civic_did())
            || !self.physics_current(link, revision)
        {
            return None;
        }
        let goals = self.lock_telos();
        let c = self.lock_ledger();
        let rows:Vec<_>=goals.goals.iter().filter(|g|g.is_active()).filter_map(|g|{let mut q=c.prepare("SELECT task_id,description FROM goal_tasks WHERE goal_key=? AND status='pending' ORDER BY task_id").ok()?;let tasks=q.query_map([&g.id],|r|Ok(json!({"task_id":r.get::<_,u64>(0)?,"description":r.get::<_,String>(1)?}))).ok()?.collect::<rusqlite::Result<Vec<_>>>().ok()?;Some(json!({"goal_id":g.id,"goal_revision":g.revision,"description":g.description,"deadline_tick":g.deadline_tick,"tasks":tasks}))}).collect();
        Some(json!({"did":self.did,"policy_revision":revision,"observation":v,"goals":rows}))
    }
    pub(crate) async fn approve_physics(&self, g: Grant) -> Option<Value> {
        if self.data_dir.is_none() || g.did != self.did || g.projection().is_none() {
            return None;
        }
        let link = self.grid.get()?;
        if !self.physics_current(link, g.policy_revision) {
            return None;
        }
        let caller = link.restricted_caller()?;
        let civic = caller.tokens.civic_did();
        let (s, t) = caller.call(read(Some(&g.plan_id))).await.ok()?;
        if s != 404 || strict(&t) != Some(json!({"error":"physics_receipt_not_found"})) {
            return None;
        }
        let (s, t) = caller.call(read(None)).await.ok()?;
        let v = strict(&t)?;
        if s != 200
            || !scope(&v, &self.grid_name, civic)
            || !self.physics_current(link, g.policy_revision)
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
    pub(crate) async fn execute_ranked_physics(&self,link:&Arc<GridLink>,revision:u64,tick:i64,chosen:&str,activation:&crate::stage0_release::ActiveStage0)->Option<()> {
        let caller=link.restricted_caller()?;
        let civic=caller.tokens.civic_did();
        let plan={let conn=self.lock_ledger();plans(&conn,&self.did).ok()?.into_iter().find(|p|id(p)==chosen && p.active && p.grid==self.grid_name && p.civic==civic && p.endpoint==link.base_url && p.grant.policy_revision==revision)?};
        let g=&plan.grant;
        let (status,text)=caller.call(read(Some(&g.plan_id))).await.ok()?;
        if status!=404 || strict(&text)!=Some(json!({"error":"physics_receipt_not_found"})) {return None;}
        let (status,text)=caller.call(read(None)).await.ok()?;
        let view=strict(&text)?;
        if status!=200 || !scope(&view,&self.grid_name,civic) || !self.physics_current(link,revision) {return None;}
        let eligible=|| {
            let _foreground=match self.foreground.try_write(){Ok(guard)=>guard,Err(_)=>return false};
            let goals=self.lock_telos();let conn=self.lock_ledger();
            if !self.physics_current(link,revision) || crate::activity_comparison::selected(&conn,&self.did,tick).as_deref()!=Some(chosen) {return false;}
            let Ok(history)=crate::activity_comparison::history(&conn,&self.did) else{return false;};
            let Ok(candidates)=collect(&conn,&self.did,&goals,&history,Some(&view),revision,&link.base_url) else{return false;};
            candidates.iter().find(|c|c.id==chosen).is_some_and(|c|noesis_brain::activity_weighting::compare(noesis_brain::activity_weighting::Turn{tick:link.tick().max(tick) as u64,..Default::default()},std::slice::from_ref(c)).chosen.as_deref()==Some(chosen)) && crate::activity_comparison::reserve_selected(&conn,&self.did,tick,chosen)
        };
        let request=Request{method:"POST".into(),path:"/api/v1/physics/check".into(),query:vec![],body:Some(noesis_brain::json::parse(&json!({"comparison_cas_version":1,"operation_key":g.plan_id,"env":g.env,"expected_environment_sha256":g.expected_environment_sha256,"expected_spec_sha256":hash_numbers(&g.spec,&SPEC_KEYS,b"")?,"spec":g.spec}).to_string())?)};
        let grant=g.projection()?.with_protocol(request)?;
        let (status,text)=grant.send_exact(&caller,||activation.with_current(eligible)==Some(true)).await.ok()?;
        if status!=201 {return None;}
        let receipt=exact_receipt(&strict(&text)?,&plan)?;
        crate::activity_comparison::record_dispatch_receipt(&self.lock_ledger(),&self.did,receipt).ok()?;
        Some(())
    }
    pub(crate) async fn observe_physics(&self) -> Option<Observation> {
        let link = self.grid.get()?;
        let revision = self.autonomy.started()?;
        if !self.physics_current(link, revision) {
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
        if pending.is_empty() {
            return Some(Observation {
                view: None,
                receipts: vec![],
                revision,
                endpoint: link.base_url.clone(),
            });
        }
        let mut view = caller
            .call(read(None))
            .await
            .ok()
            .filter(|(s, _)| *s == 200)
            .and_then(|(_, t)| strict(&t))
            .filter(|v| scope(v, &self.grid_name, civic));
        if !self.physics_current(link, revision) {
            return None;
        }
        let mut receipts = vec![];
        for p in [
            pending.iter().find(|p| p.active),
            pending.iter().find(|p| !p.active),
        ]
        .into_iter()
        .flatten()
        {
            let result = caller.call(read(Some(&p.grant.plan_id))).await.ok();
            if !self.physics_current(link, revision) {
                return None;
            }
            let _=self.lock_ledger().execute("UPDATE activity_physics_plans SET checked=(SELECT COALESCE(MAX(checked),0)+1 FROM activity_physics_plans WHERE did=?) WHERE did=? AND plan_id=?",params![self.did,self.did,p.grant.plan_id]);
            if p.active
                && !result.as_ref().is_some_and(|(s, t)| {
                    *s == 404 && strict(t) == Some(json!({"error":"physics_receipt_not_found"}))
                })
            {
                view = None;
            }
            if let Some(receipt) = result
                .filter(|(s, _)| *s == 200)
                .and_then(|(_, t)| strict(&t))
                .and_then(|v| exact_receipt(&v, p))
            {
                receipts.push(receipt);
            }
        }
        Some(Observation {
            view,
            receipts,
            revision,
            endpoint: link.base_url.clone(),
        })
    }
}

#[cfg(test)]
pub(crate) mod tests;
