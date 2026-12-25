//! Local, bounded owner authorization and private autonomous provenance.
use rusqlite::{params, Connection, OptionalExtension, Result};
use serde::Deserialize;
use serde_json::{json, Value};
use std::sync::OnceLock;

pub(crate) const SCHEMA:&str="
CREATE TABLE IF NOT EXISTS workshop_policy(
 did TEXT,policy_id TEXT PRIMARY KEY,grid TEXT,revision INTEGER,goal TEXT,goal_revision INTEGER,task INTEGER,
 cap INTEGER CHECK(cap BETWEEN 1 AND 10),spent INTEGER DEFAULT 0,attempts INTEGER DEFAULT 0,
 last_tick INTEGER,enabled INTEGER DEFAULT 1,endpoint TEXT,civic TEXT,UNIQUE(did,policy_id));
CREATE UNIQUE INDEX IF NOT EXISTS workshop_owner ON workshop_policy(did) WHERE enabled=1;
CREATE TABLE IF NOT EXISTS workshop_rounds(
 did TEXT,policy_id TEXT,round_no INTEGER,boot_id TEXT,tick INTEGER,movement_id TEXT,physics_id TEXT,
 blueprint_json TEXT,movement_json TEXT,physics_json TEXT,PRIMARY KEY(policy_id,round_no),
 UNIQUE(did,movement_id),UNIQUE(did,physics_id));
CREATE TABLE IF NOT EXISTS workshop_boots(did TEXT,boot_id TEXT,receipt_count INTEGER,strategies_json TEXT,PRIMARY KEY(did,boot_id));
CREATE TABLE IF NOT EXISTS workshop_choices(did TEXT,boot_id TEXT,tick INTEGER,decision_json TEXT,strategies_json TEXT,receipt_count INTEGER,PRIMARY KEY(did,boot_id,tick));";

#[derive(Debug, PartialEq)]
pub(crate) struct Round {
    pub policy_id: String,
    pub goal_id: String,
    pub goal_revision: u64,
    pub task_id: u64,
    pub targets: Vec<String>,
    pub env: String,
    pub move_budget: u64,
    pub travel_tick_budget: u64,
    pub check_budget: u64,
    pub revision: u64,
    pub endpoint: String,
    pub civic: String,
    number: u64,
    grid: String,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Consent {
    policy_id: String,
    did: String,
    grid: String,
    policy_revision: u64,
    goal_id: String,
    goal_revision: u64,
    task_id: u64,
    rounds: u64,
    public_earth_orbit_specs: bool,
    visible_free_market_workshop_moves: bool,
    model_requests_per_round: u64,
}
fn boot() -> Result<&'static str> {
    static ID: OnceLock<String> = OnceLock::new();
    let id = ID.get_or_init(|| crate::social::nonce().unwrap_or_default());
    if id.is_empty() {
        Err(rusqlite::Error::InvalidQuery)
    } else {
        Ok(id)
    }
}
fn status(c: &Connection, did: &str) -> Result<Value> {
    c.execute_batch(SCHEMA)?;
    Ok(c.query_row("SELECT policy_id,cap,spent,attempts,enabled FROM workshop_policy WHERE did=? ORDER BY rowid DESC LIMIT 1",[did],|r|Ok(json!({"policy_id":r.get::<_,String>(0)?,"rounds":r.get::<_,u64>(1)?,"reserved":r.get::<_,u64>(2)?,"attempts":r.get::<_,u64>(3)?,"enabled":r.get::<_,bool>(4)?}))).optional()?.unwrap_or(json!({"enabled":false})))
}
pub(crate) fn configure(brain: &crate::brain::Brain, method: &str, body: &[u8]) -> Option<Value> {
    let did = &brain.did;
    if method == "GET" {
        return status(&brain.lock_ledger(), did).ok();
    }
    if method == "DELETE" {
        let c = brain.lock_ledger();
        c.execute_batch(SCHEMA).ok()?;
        c.execute(
            "UPDATE workshop_policy SET enabled=0 WHERE did=? AND enabled=1",
            [did],
        )
        .ok()?;
        return status(&c, did).ok();
    }
    if method != "POST" {
        return None;
    }
    let g: Consent = serde_json::from_slice(body).ok()?;
    if g.policy_id.len() != 32
        || !g.policy_id.bytes().all(|b| b.is_ascii_hexdigit())
        || &g.did != did
        || g.grid != brain.grid_name
        || g.grid != "genesis"
        || !brain.autonomy.current(g.policy_revision)
        || !g.public_earth_orbit_specs
        || !g.visible_free_market_workshop_moves
        || g.model_requests_per_round != 3
        || !(1..=10).contains(&g.rounds)
        || !brain.stage0_verified()
    {
        return None;
    }
    let link = brain.grid.get()?;
    let caller = link.restricted_caller()?;
    let goals = brain.lock_telos();
    if !goals
        .goals
        .iter()
        .any(|x| x.is_active() && x.id == g.goal_id && x.revision == g.goal_revision)
    {
        return None;
    }
    let c = brain.lock_ledger();
    c.execute_batch(SCHEMA).ok()?;
    let tx = c.unchecked_transaction().ok()?;
    if !task(&tx, &g.goal_id, g.task_id) {
        return None;
    }
    tx.execute(
        "UPDATE workshop_policy SET enabled=0 WHERE did=? AND enabled=1",
        [did],
    )
    .ok()?;
    tx.execute("INSERT INTO workshop_policy(did,policy_id,grid,revision,goal,goal_revision,task,cap,endpoint,civic) VALUES(?,?,?,?,?,?,?,?,?,?)",params![did,g.policy_id,g.grid,g.policy_revision,g.goal_id,g.goal_revision,g.task_id,g.rounds,link.base_url,caller.tokens.civic_did()]).ok()?;
    trace(&tx, did, None).ok()?;
    tx.commit().ok()?;
    status(&c, did).ok()
}
fn task(c: &Connection, goal: &str, id: u64) -> bool {
    c.query_row("SELECT EXISTS(SELECT 1 FROM goal_tasks WHERE goal_key=? AND task_id=? AND status='pending')",params![goal,id],|r|r.get(0)).unwrap_or(false)
}
fn exists(c: &Connection, name: &str) -> Result<bool> {
    c.query_row(
        "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name=?)",
        [name],
        |r| r.get(0),
    )
}
fn allowed(c: &Connection, did: &str, id: &str, manual: bool) -> Result<bool> {
    if !exists(c, "workshop_rounds")? {
        return Ok(true);
    }
    let owner=c.query_row("SELECT p.enabled FROM workshop_rounds r JOIN workshop_policy p USING(policy_id,did) WHERE r.did=?1 AND (movement_id=?2 OR physics_id=?2)",params![did,id],|r|r.get::<_,bool>(0)).optional()?;
    Ok(match owner {
        Some(on) => on && !manual,
        None => !manual || !active(c, did),
    })
}
pub(crate) fn manual_allowed(c: &Connection, did: &str, id: &str) -> bool {
    allowed(c, did, id, true).unwrap_or(false)
}
pub(crate) fn permitted(c: &Connection, did: &str, id: &str) -> bool {
    allowed(c, did, id, false).unwrap_or(false)
}
pub(crate) fn active(c: &Connection, did: &str) -> bool {
    if !exists(c, "workshop_rounds").unwrap_or(false) {
        return false;
    }
    c.query_row("SELECT EXISTS(SELECT 1 FROM workshop_rounds r JOIN workshop_policy p USING(policy_id,did)
 WHERE r.did=? AND p.enabled=1 AND r.round_no=p.spent AND
 (SELECT COUNT(*) FROM activity_comparison_receipts a WHERE a.did=r.did AND a.receipt_id IN ('movement:'||movement_id,'physics:'||physics_id))<2)",[did],|r|r.get(0)).unwrap_or(true)
}
pub(crate) fn next(
    c: &Connection,
    did: &str,
    grid: &str,
    revision: u64,
    _tick: u64,
) -> Option<Round> {
    if !exists(c, "workshop_policy").ok()? {
        return None;
    }
    let mut r = c
        .query_row(
            "SELECT policy_id,goal,goal_revision,task,spent+1,endpoint,civic FROM workshop_policy
 WHERE did=? AND grid=? AND revision=? AND enabled=1 AND spent<cap AND (attempts<3 OR last_tick=?)",
            params![did, grid, revision, _tick],
            |row| {
                Ok(Round {
                    policy_id: row.get(0)?,
                    goal_id: row.get(1)?,
                    goal_revision: row.get(2)?,
                    task_id: row.get(3)?,
                    number: row.get(4)?,
                    endpoint: row.get(5)?,
                    civic: row.get(6)?,
                    grid: grid.into(),
                    revision,
                    targets: vec!["market".into(), "workshop".into()],
                    env: "Earth-orbit".into(),
                    move_budget: 1,
                    travel_tick_budget: 1,
                    check_budget: 1,
                })
            },
        )
        .ok()?;
    if !task(c, &r.goal_id, r.task_id) || active(c, did) {
        return None;
    }
    for kind in ["movement", "physics"] {
        let table = format!("activity_{kind}_plans");
        if !exists(c, &table).ok()? {
            continue;
        }
        let mut pending=c.prepare(&format!("SELECT plan_id FROM {table} p WHERE did=? AND active=1 AND NOT EXISTS
 (SELECT 1 FROM activity_comparison_receipts a WHERE a.did=p.did AND receipt_id='{kind}:'||p.plan_id)")).ok()?;
        if pending
            .query_map([did], |x| x.get::<_, String>(0))
            .ok()?
            .any(|id| id.map_or(true, |id| permitted(c, did, &id)))
        {
            return None;
        }
        let travel = if kind == "movement" {
            "coalesce(sum(p.travel_ticks),0)"
        } else {
            "0"
        };
        let (count,ticks):(u64,u64)=c.query_row(&format!("SELECT count(*),{travel} FROM {table} p JOIN activity_comparison_receipts a
 ON a.did=p.did AND a.receipt_id='{kind}:'||p.plan_id WHERE p.did=? AND p.goal_id=? AND p.goal_revision=? AND p.task_id=?"),
 params![did,r.goal_id,r.goal_revision,r.task_id],|x|Ok((x.get(0)?,x.get(1)?))).ok()?;
        if kind == "movement" {
            r.move_budget += count;
            r.travel_tick_budget += ticks
        } else {
            r.check_budget += count
        }
    }
    Some(r)
}
pub(crate) fn attempt(c: &Connection, did: &str, r: &Round, tick: u64) -> bool {
    c.execute("UPDATE workshop_policy SET attempts=attempts+1,last_tick=?1 WHERE did=?2 AND policy_id=?3 AND revision=?4 AND enabled=1 AND spent+1=?5 AND spent<cap AND attempts<3 AND (last_tick IS NULL OR last_tick<?1)",params![tick,did,r.policy_id,r.revision,r.number])==Ok(1)
}
pub(crate) fn record(
    c: &Connection,
    did: &str,
    r: &Round,
    tick: u64,
    plan: &Value,
    m: &Value,
    p: &Value,
) -> Result<bool> {
    if c.is_autocommit() || next(c, did, &r.grid, r.revision, tick).as_ref() != Some(r) {
        return Ok(false);
    }
    let (Some(mid), Some(pid)) = (m["plan_id"].as_str(), p["plan_id"].as_str()) else {
        return Ok(false);
    };
    if mid == pid
        || !manual_allowed(c, did, mid)
        || !manual_allowed(c, did, pid)
        || [m, p].iter().any(|v| {
            v["did"] != did
                || v["goal_id"] != r.goal_id
                || v["goal_revision"] != r.goal_revision
                || v["task_id"] != r.task_id
                || v["policy_revision"] != r.revision
        })
        || m["action"] != "act_move"
        || m["target"] != plan["target"]
        || !r.targets.iter().any(|t| m["target"] == *t)
        || p["env"] != r.env
        || p["spec"] != plan["spec"]
        || m["move_budget"] != r.move_budget
        || m["travel_tick_budget"] != r.travel_tick_budget
        || p["check_budget"] != r.check_budget
    {
        return Ok(false);
    }
    if c.execute("UPDATE workshop_policy SET spent=spent+1,attempts=0 WHERE did=? AND policy_id=? AND spent+1=? AND enabled=1 AND spent<cap AND attempts>0 AND last_tick=?",params![did,r.policy_id,r.number,tick])?!=1{return Ok(false)}
    c.execute(
        "INSERT INTO workshop_rounds VALUES(?,?,?,?,?,?,?,?,?,?)",
        params![
            did,
            r.policy_id,
            r.number,
            boot()?,
            tick,
            mid,
            pid,
            plan.to_string(),
            m.to_string(),
            p.to_string()
        ],
    )?;
    Ok(true)
}

pub(crate) fn trace(
    c: &Connection,
    did: &str,
    decision: Option<(i64, &Value)>,
) -> std::result::Result<(), String> {
    let sql = |e: rusqlite::Error| e.to_string();
    if !exists(c, "workshop_policy").map_err(sql)? {
        return Ok(());
    }
    let id = boot().map_err(sql)?;
    if decision.is_none()
        && c.query_row(
            "SELECT EXISTS(SELECT 1 FROM workshop_boots WHERE did=? AND boot_id=?)",
            params![did, id],
            |r| r.get::<_, bool>(0),
        )
        .map_err(sql)?
    {
        return Ok(());
    }
    let count: u64 = c
        .query_row(
            "SELECT count(*) FROM activity_comparison_receipts WHERE did=?",
            [did],
            |r| r.get(0),
        )
        .map_err(sql)?;
    let history = crate::activity_comparison::history(c, did)?;
    let weights = json!(history
        .strategies()
        .iter()
        .map(|(k, w)| (*k, w.units()))
        .collect::<std::collections::BTreeMap<_, _>>())
    .to_string();
    c.execute(
        "INSERT OR IGNORE INTO workshop_boots VALUES(?,?,?,?)",
        params![did, id, count, weights],
    )
    .map_err(sql)?;
    if let Some((tick, x)) = decision {
        c.execute("INSERT OR IGNORE INTO workshop_choices SELECT ?1,?2,?3,?4,?5,?6 WHERE EXISTS(SELECT 1 FROM workshop_rounds WHERE did=?1 AND (?7='movement:'||movement_id OR ?7='physics:'||physics_id))",params![did,id,tick,x.to_string(),weights,count,x["chosen"].as_str()]).map_err(sql)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use proptest::prelude::*;

    // P-AWORK-01. Exercise real SQLite transactions, reopening between attempts.
    proptest! {
     #![proptest_config(ProptestConfig::with_cases(1000))]
     #[test]
     fn workshop_reservations(cap in 1u64..=10, steps in prop::collection::vec(0u8..8,2..12)){
     let dir=tempfile::tempdir().unwrap();let path=dir.path().join("ledger");
     let mut c=Connection::open(&path).unwrap();
     c.execute_batch("PRAGMA synchronous=OFF;CREATE TABLE goal_tasks(goal_key,task_id INTEGER,status);INSERT INTO goal_tasks VALUES('g',1,'pending');CREATE TABLE activity_comparison_receipts(did,receipt_id);").unwrap();
     c.execute_batch(SCHEMA).unwrap();
     c.execute("INSERT INTO workshop_policy(did,policy_id,grid,revision,goal,goal_revision,task,cap,endpoint,civic) VALUES('d','p','genesis',1,'g',1,1,?,'e','i')",[cap]).unwrap();
     let mut spent=0;
     for (i,op) in steps.into_iter().enumerate(){
     let tick=i as u64+1;
     if op==0{c=Connection::open(&path).unwrap();c.execute_batch("PRAGMA synchronous=OFF").unwrap();}
     prop_assert!(next(&c,"d","genesis",2,tick).is_none());
     let opt=next(&c,"d","genesis",1,tick);
     prop_assert_eq!(opt.is_some(),spent<cap);
     let Some(mut r)=opt else{continue};
     prop_assert_eq!(r.number,spent+1);
     prop_assert!(attempt(&c,"d",&r,tick));
     prop_assert!(!attempt(&c,"d",&r,tick));
     let tx=c.unchecked_transaction().unwrap();
     let mid=format!("m{}",if op==1&&spent>0{1}else{spent+1});
     let pid=format!("p{}",spent+1);
     let m=json!({"did":"d","goal_id":"g","goal_revision":1,"task_id":1,"policy_revision":1,"plan_id":mid,"action":"act_move","target":"market","move_budget":1,"travel_tick_budget":1});
     let p=json!({"did":"d","goal_id":"g","goal_revision":1,"task_id":1,"policy_revision":1,"plan_id":pid,"env":"Earth-orbit","check_budget":1,"spec":{}});
     let plan=json!({"target":"market","spec":{}});
     if op==2{r.policy_id="stale".into()}
     if op==3{tx.execute("UPDATE workshop_policy SET enabled=0",[]).unwrap();}
     let accepted=record(&tx,"d",&r,tick,&plan,&m,&p).unwrap();
     prop_assert_eq!(accepted,!(op==1&&spent>0||op==2||op==3));
     if accepted{
     prop_assert!(active(&tx,"d"));
     prop_assert!(!record(&tx,"d",&r,tick,&plan,&m,&p).unwrap());
     prop_assert!(!manual_allowed(&tx,"d",&mid));
     tx.execute("INSERT INTO activity_comparison_receipts VALUES ('d',?),('d',?)",params![format!("movement:{mid}"),format!("physics:{pid}")]).unwrap();
     tx.commit().unwrap();spent+=1;
     }else{tx.rollback().unwrap();if c.query_row("SELECT attempts FROM workshop_policy",[],|r|r.get::<_,u64>(0)).unwrap()==3{
     prop_assert!(next(&c,"d","genesis",1,tick+1).is_none());break;
     }}
     }
     prop_assert_eq!(c.query_row("SELECT count(*) FROM workshop_rounds",[],|r|r.get::<_,u64>(0)).unwrap(),spent);
     }
    }
}
