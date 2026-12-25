//! Durable private comparison observations. The module has no action transport.
use noesis_brain::activity_weighting::{
    compare, BlockReason, Candidate, Components, Eligibility, MethodHistory, Receipt, Signal, Turn,
    strategy, Unit,
};
use noesis_brain::telos::{GoalStatus, TelosManager};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value as J};
use std::collections::{BTreeMap, BTreeSet};

const SCHEMA: &str = "
CREATE TABLE IF NOT EXISTS activity_comparison_state (did TEXT PRIMARY KEY, state_json TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS activity_movement_timing (
    did TEXT PRIMARY KEY, plan_id TEXT NOT NULL, arrive_by_lifetime_tick INTEGER NOT NULL,
    executed_lifetime_tick INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS activity_arbitrations (did TEXT NOT NULL, decision_json TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS activity_selected_pending (did TEXT PRIMARY KEY, plan_id TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS activity_comparison_receipts (
    did TEXT NOT NULL, receipt_id TEXT NOT NULL, goal_id TEXT NOT NULL, goal_revision INTEGER NOT NULL,
    plan_id TEXT NOT NULL, method TEXT NOT NULL, tick INTEGER NOT NULL, outcome TEXT NOT NULL, PRIMARY KEY(did, receipt_id)
);";
const MEMORY_RECEIPTS_SCHEMA: &str = "CREATE TABLE IF NOT EXISTS activity_note_receipts (
    did TEXT NOT NULL, memory_id INTEGER NOT NULL, goal_id TEXT NOT NULL,
    goal_revision INTEGER NOT NULL, tick INTEGER NOT NULL, PRIMARY KEY(did,memory_id)
);";
const REVIEW: &str = "review_plan";
const NOTE: &str = "local_note_save";
const CATEGORIES: [&str; 5] = ["paused", "busy", "mandatory", "eligible", "none"];

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct State {
    clock_scope: String,
    tick: i64,
    observations: u64,
    slots: u64,
    waiting: BTreeMap<String, u64>,
    watermarks: BTreeMap<String, i64>,
    counts: BTreeMap<String, u64>,
    latest: Option<J>,
}
impl Default for State {
    fn default() -> Self {
        Self {
            clock_scope: String::new(),
            tick: -1,
            observations: 0,
            slots: 0,
            waiting: BTreeMap::new(),
            watermarks: BTreeMap::new(),
            counts: CATEGORIES
                .into_iter()
                .map(|name| (name.into(), 0))
                .collect(),
            latest: None,
        }
    }
}

pub(crate) struct VerifiedReceipt {
    pub(crate) id: String,
    pub(crate) goal_id: String,
    pub(crate) goal_revision: u64,
    pub(crate) plan_id: String,
    pub(crate) method: String,
    pub(crate) tick: i64,
    pub(crate) outcome: Receipt,
    pub(crate) arrive_by_lifetime_tick: Option<u64>,
}
fn sql(e: rusqlite::Error) -> String {
    e.to_string()
}
fn load(conn: &Connection, did: &str) -> Result<State, String> {
    let raw: Option<String> = conn
        .query_row(
            "SELECT state_json FROM activity_comparison_state WHERE did=?",
            [did],
            |r| r.get(0),
        )
        .optional()
        .map_err(sql)?;
    raw.map(|s| serde_json::from_str(&s).map_err(|e| e.to_string()))
        .unwrap_or_else(|| Ok(State::default()))
}
fn persist(conn: &Connection, did: &str, state: &State) -> Result<(), String> {
    let raw = serde_json::to_string(state).map_err(|e| e.to_string())?;
    conn.execute("INSERT INTO activity_comparison_state VALUES (?,?) ON CONFLICT(did) DO UPDATE SET state_json=excluded.state_json",params![did,raw]).map_err(sql)?;
    Ok(())
}
/// A trusted clock follower confirms a new Grid clock epoch after observing regression.
pub(crate) fn reset_clock_if_regressed(
    conn: &Connection,
    did: &str,
    scope: &str,
    tick: i64,
) -> Result<(), String> {
    conn.execute_batch(SCHEMA).map_err(sql)?;
    let tx = conn.unchecked_transaction().map_err(sql)?;
    let mut state = load(&tx, did)?;
    if tick < *state.watermarks.get(scope).unwrap_or(&-1) {
        state.watermarks.remove(scope);
        persist(&tx, did, &state)?;
    }
    tx.commit().map_err(sql)
}

pub(crate) fn history(conn: &Connection, did: &str) -> Result<MethodHistory, String> {
    let mut query=conn.prepare("SELECT receipt_id,goal_id,method,outcome FROM activity_comparison_receipts WHERE did=? ORDER BY rowid").map_err(sql)?;
    let rows = query
        .query_map([did], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
                r.get::<_, String>(3)?,
            ))
        })
        .map_err(sql)?;
    let mut history = MethodHistory::default();
    for row in rows {
        let (id, goal_id, method, outcome) = row.map_err(sql)?;
        let receipt = match outcome.as_str() {
            "verified_success" => Receipt::VerifiedSuccess,
            "verified_failure" => Receipt::VerifiedFailure,
            _ => return Err("invalid comparison receipt".into()),
        };
        history.observe_for_goal(&id, &goal_id, &method, receipt);
    }
    Ok(history)
}

/// Trusted private note writer. The local storage receipt is atomic with the memory row.
/// It verifies persistence only, not the quality or factual content of the draft.
pub(crate) fn save_note(
    conn: &Connection,
    did: &str,
    goal: &noesis_brain::telos::Goal,
    tick: i64,
    content: &str,
    created: &str,
) -> Result<(), String> {
    conn.execute_batch(MEMORY_RECEIPTS_SCHEMA).map_err(sql)?;
    let tx = conn.unchecked_transaction().map_err(sql)?;
    crate::store::record_event(&tx, content, did, tick, created).map_err(|e| e.0)?;
    let id = tx.last_insert_rowid();
    tx.execute(
        "INSERT INTO activity_note_receipts VALUES (?,?,?,?,?)",
        params![did, id, goal.id, goal.revision, tick],
    )
    .map_err(sql)?;
    tx.commit().map_err(sql)
}
pub(crate) fn note_receipts(conn: &Connection, did: &str) -> Result<Vec<VerifiedReceipt>, String> {
    let exists:bool=conn.query_row("SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='activity_note_receipts')",[],|r|r.get(0)).map_err(sql)?;
    if !exists {
        return Ok(Vec::new());
    }
    let mut query=conn.prepare("SELECT memory_id,goal_id,goal_revision,tick FROM activity_note_receipts WHERE did=? ORDER BY memory_id").map_err(sql)?;
    let rows = query
        .query_map([did], |r| {
            Ok(VerifiedReceipt {
                id: format!("note:{}", r.get::<_, i64>(0)?),
                goal_id: r.get(1)?,
                goal_revision: r.get(2)?,
                plan_id: format!("note:{}", r.get::<_, String>(1)?),
                method: NOTE.into(),
                arrive_by_lifetime_tick: None,
                tick: r.get(3)?,
                outcome: Receipt::VerifiedSuccess,
            })
        })
        .map_err(sql)?;
    rows.collect::<Result<_, _>>().map_err(sql)
}

// P-WRITELEARN-01. The writing ledger stores no completion clock. The receipt
// records the observation tick and revision, never an invented execution time.
// Writing runs outside discretionary selection and must not consume its slots.
fn import_writing(
    conn: &Connection,
    did: &str,
    profile: &TelosManager,
    tick: i64,
) -> Result<(), String> {
    if !conn
        .query_row(
            "SELECT count(*)=3 FROM sqlite_master WHERE type='table'
         AND name IN ('durable_telos','autonomous_tasks','autonomous_writing_plans')",
            [],
            |r| r.get::<_, bool>(0),
        )
        .map_err(sql)?
    {
        return Ok(());
    }

    let mut query = conn
        .prepare(
            "SELECT t.task_id,t.origin,t.status,t.evidence,p.plan
         FROM autonomous_tasks t JOIN autonomous_writing_plans p ON p.work_id=t.task_id
         WHERE t.status IN ('done','blocked') AND t.evidence IS NOT NULL
         AND EXISTS(SELECT 1 FROM durable_telos WHERE singleton=1 AND did=?1)
         AND NOT EXISTS(SELECT 1 FROM activity_comparison_receipts
                        WHERE did=?1 AND receipt_id='writing:'||t.task_id)
         ORDER BY t.task_id",
        )
        .map_err(sql)?;
    let mut rows = query.query([did]).map_err(sql)?;
    while let Some(row) = rows.next().map_err(sql)? {
        let work: i64 = row.get(0).map_err(sql)?;
        let origin: String = row.get(1).map_err(sql)?;
        let status: String = row.get(2).map_err(sql)?;
        let evidence: String = row.get(3).map_err(sql)?;
        let raw: String = row.get(4).map_err(sql)?;
        let Some(goal) = profile.goals.iter().find(|g| {
            origin == format!("goal:{}", g.id)
                || origin == format!("retry-history:goal:{}:{work}", g.id)
        }) else {
            continue;
        };
        let Some(outcome) = crate::brain::Brain::verified_writing_result(&raw, &status, &evidence)
        else {
            continue;
        };
        conn.execute(
            "INSERT INTO activity_comparison_receipts
             VALUES (?1,?2,?3,?4,?2,'local_writing',?5,?6)",
            params![
                did,
                format!("writing:{work}"),
                goal.id,
                goal.revision,
                tick,
                outcome
            ],
        )
        .map_err(sql)?;
    }
    Ok(())
}

fn accept_receipts(
    conn: &Connection,
    did: &str,
    state: &mut State,
    receipts: &[VerifiedReceipt],
) -> Result<(), String> {
    for receipt in receipts {
        if receipt.id.is_empty()
            || !receipt.goal_id.starts_with("g-")
            || receipt.goal_revision == 0
            || receipt.tick < 0
            || receipt.plan_id.is_empty()
            || receipt.method.is_empty()
        {
            continue;
        }
        let outcome = match receipt.outcome {
            Receipt::Pending => continue,
            Receipt::VerifiedSuccess => "verified_success",
            Receipt::VerifiedFailure => "verified_failure",
        };
        let inserted = conn
            .execute(
                "INSERT OR IGNORE INTO activity_comparison_receipts VALUES (?,?,?,?,?,?,?,?)",
                params![
                    did,
                    receipt.id,
                    receipt.goal_id,
                    receipt.goal_revision,
                    receipt.plan_id,
                    receipt.method,
                    receipt.tick,
                    outcome
                ],
            )
            .map_err(sql)?;
        conn.execute("DELETE FROM activity_selected_pending WHERE did=? AND plan_id=?",params![did,receipt.plan_id]).map_err(sql)?;
        if inserted == 1 {
            if let Some(by) = receipt.arrive_by_lifetime_tick {
                let plan = receipt.plan_id.strip_prefix("movement:").ok_or("invalid timed movement")?;
                conn.execute(
                    "INSERT INTO activity_movement_timing VALUES (?,?,?,?)
                     ON CONFLICT(did) DO UPDATE SET plan_id=excluded.plan_id,
                     arrive_by_lifetime_tick=excluded.arrive_by_lifetime_tick,
                     executed_lifetime_tick=excluded.executed_lifetime_tick
                     WHERE excluded.executed_lifetime_tick >= activity_movement_timing.executed_lifetime_tick",
                    params![did, plan, by, receipt.tick],
                ).map_err(sql)?;
            }
            state.slots = state.slots.checked_add(1).ok_or("slot counter exhausted")?;
            state.waiting.remove(&receipt.plan_id);
        }
    }
    Ok(())
}

fn collect(
    conn: &Connection,
    did: &str,
    profile: &TelosManager,
    history: &MethodHistory,
) -> Result<Vec<Candidate>, String> {
    let completed: BTreeSet<_> = profile
        .goals
        .iter()
        .filter(|g| g.status == GoalStatus::Completed)
        .map(|g| g.id.as_str())
        .collect();
    let mut candidates = Vec::new();
    for goal in &profile.goals {
        if matches!(goal.status, GoalStatus::Completed | GoalStatus::Abandoned) {
            continue;
        }
        let task:Option<i64>=conn.query_row("SELECT task_id FROM goal_tasks WHERE goal_key=? AND status='pending' ORDER BY task_id LIMIT 1",[&goal.id],|r|r.get(0)).optional().map_err(sql)?;
        // The actual local row proves a review target exists; its model-written task text is never evidence of feasibility.
        let (id, signals) = if let Some(task) = task {
            (
                format!("review:{}:task:{task}", goal.id),
                vec![Signal {
                    source: format!("ledger-task:{task}"),
                    value: Unit::ONE,
                    precision: 1,
                }],
            )
        } else {
            (format!("review:{}", goal.id), Vec::new())
        };
        let reviewed: bool = conn.query_row("SELECT EXISTS(SELECT 1 FROM activity_comparison_receipts WHERE did=? AND receipt_id=? AND method=?)", params![did,format!("{id}:revision:{}",goal.revision),REVIEW], |row| row.get(0)).map_err(sql)?;
        if reviewed { continue; }
        let strategy_input = history.strategy_input(REVIEW, &signals);
        let signals = history.calibrated_signals(&goal.id, REVIEW, &signals);
        let method_success = history.strategy_score(&goal.id, REVIEW, &signals);
        candidates.push(Candidate {
            id,
            goal_id: goal.id.clone(),
            priority: Unit::new((goal.priority * 10000.0) as u16).ok_or("invalid goal priority")?,
            relevance: Unit::ONE,
            strategy_input,
            signals,
            method_success,
            eligible_wait: 0,
            deadline_tick: goal
                .deadline_tick
                .map(|tick| u64::try_from(tick).unwrap_or(0)),
            resources: Vec::new(),
            eligibility: Eligibility {
                authorized: true,
                dependencies_ready: goal.is_active()
                    && goal
                        .dependencies
                        .iter()
                        .all(|d| completed.contains(d.as_str())),
                cooldown_ready: true,
                commitments_clear: true,
                safe_information: true,
            },
        });
    }
    Ok(candidates)
}
fn blocked(reason: BlockReason) -> &'static str {
    match reason {
        BlockReason::Paused => "paused",
        BlockReason::Busy => "busy",
        BlockReason::InvalidIdentity => "invalid_identity",
        BlockReason::Unauthorized => "unauthorized",
        BlockReason::Dependency => "dependency",
        BlockReason::Cooldown => "cooldown",
        BlockReason::Commitment => "commitment",
        BlockReason::Expired => "expired",
        BlockReason::Resource => "resource",
        BlockReason::UnknownEvidence => "unknown_evidence",
    }
}
fn components(c: Components) -> J {
    json!({"goal_fit":c.goal_fit.units(),"evidence":c.evidence.units(),"evidence_known":c.evidence_known,"urgency":c.urgency.units(),"method_success":c.method_success.units(),"queue_age":c.queue_age.units(),"resource_cost":c.resource_cost.units()})
}
pub(crate) fn observe_with_physics(
    conn: &Connection,
    did: &str,
    scope: &str,
    mut turn: Turn,
    profile: &TelosManager,
    receipts: &[VerifiedReceipt],
    grid_observations: (Option<&crate::activity_grid_candidates::Observation>, Option<&crate::activity_movement_candidates::Observation>),
) -> Result<J, String> {
    let (physics, movement) = grid_observations;
    if scope.is_empty() {
        return Err("missing clock scope".into());
    }
    conn.execute_batch(SCHEMA).map_err(sql)?;
    let tx = conn.unchecked_transaction().map_err(sql)?;
    let mut state = load(&tx, did)?;
    crate::workshop_policy::trace(&tx,did,None)?;
    accept_receipts(&tx, did, &mut state, receipts)?;
    if let Some(p)=physics { accept_receipts(&tx,did,&mut state,&p.receipts)?; }
    if let Some(m)=movement { accept_receipts(&tx,did,&mut state,&m.receipts)?; }
    let tick = i64::try_from(turn.tick).map_err(|_| "invalid tick")?;
    if tick > *state.watermarks.get(scope).unwrap_or(&-1) {
        import_writing(&tx, did, profile, tick)?;
        let history = history(&tx, did)?;
        turn.completed_discretionary_slots = state.slots;
        let mut candidates = collect(&tx, did, profile, &history)?;
        if let Some(p)=physics { candidates.extend(crate::activity_grid_candidates::collect(&tx,did,profile,&history,p.view.as_ref(),p.revision,&p.endpoint)?); }
        let mut movement_methods=BTreeMap::new();
        if let Some(m)=movement{for (candidate,method) in crate::activity_movement_candidates::collect(&tx,did,profile,&history,m,turn.tick)?{movement_methods.insert(candidate.id.clone(),method);candidates.push(candidate);}}
        let pre = compare(turn, &candidates);
        if state.clock_scope != scope {
            state.waiting.clear();
        }
        let mut waiting = BTreeMap::new();
        for assessment in pre.assessments {
            let old = *state.waiting.get(&assessment.id).unwrap_or(&0);
            let age = if assessment.result.is_ok() {
                old.saturating_add(1).min(i64::MAX as u64)
            } else if turn.paused || turn.foreground_busy || turn.mandatory_busy {
                old
            } else {
                0
            };
            waiting.insert(assessment.id, age);
        }
        for candidate in &mut candidates {
            candidate.eligible_wait = *waiting.get(&candidate.id).unwrap_or(&0);
        }
        let compared = compare(turn, &candidates);
        let category = if turn.paused {
            "paused"
        } else if turn.mandatory_busy {
            "mandatory"
        } else if turn.foreground_busy {
            "busy"
        } else if compared.chosen.is_some() {
            "eligible"
        } else {
            "none"
        };
        *state.counts.entry(category.into()).or_default() += 1;
        state.observations += 1;
        state.watermarks.insert(scope.into(), tick);
        state.clock_scope = scope.into();
        state.tick = tick;
        state.waiting = waiting;
        let inputs: BTreeMap<_, _> = candidates.iter()
            .filter_map(|c| c.strategy_input.as_ref().map(|input| (&c.id, input)))
            .collect();
        let assessed: Vec<_> = compared.assessments.into_iter().map(|a| {
            let (c, score, b) = match a.result {
                Ok(c) => (Some(components(c)), Some(c.score()), None),
                Err(reason) => (None, None, Some(blocked(reason))),
            };
            let revision = profile.goals.iter().find(|goal| goal.id == a.goal_id).map(|goal| goal.revision);
            let method = if a.id.starts_with("physics:") {
                "physics_check"
            } else {
                movement_methods.get(&a.id).map(String::as_str).unwrap_or(REVIEW)
            };
            let input = inputs.get(&a.id);
            let raw = input.map(|i| i.raw.iter().map(|s| {
                json!({"value":s.value.units(),"precision":s.precision})
            }).collect::<Vec<_>>());
            json!({"id":a.id,"goal_id":a.goal_id,"goal_revision":revision,"method":method,
                "strategy":strategy(method),"strategy_reliability":input.map(|i|i.reliability.units()),
                "raw_signals":raw,"eligible_wait":a.eligible_wait,"components":c,"score":score,"blocked":b})
        }).collect();
        let latest = json!({"chosen":compared.chosen,"strongest_alternative":compared.strongest_alternative,
            "reserved_turn":compared.reserved_turn,"decision_basis":compared.decision_basis,"assessments":assessed});
        // P-ARB-01. Keep the two most recent comparisons with their pre-receipt inputs.
        if compared.decision_basis == "strategy_reliability" {
            let mut decision = latest.clone();
            decision["tick"] = json!(tick);
            tx.execute("INSERT INTO activity_arbitrations (did,decision_json) VALUES (?,?)",
                params![did,decision.to_string()]).map_err(sql)?;
            tx.execute("DELETE FROM activity_arbitrations WHERE did=?1 AND rowid NOT IN
                (SELECT rowid FROM activity_arbitrations WHERE did=?1 ORDER BY rowid DESC LIMIT 2)",
                [did]).map_err(sql)?;
        }
        state.latest = Some(latest);
    }
    persist(&tx, did, &state)?;
    tx.commit().map_err(sql)?;
    snapshot(conn, did)
}
/// The exact eligible selection must come from this tick's committed comparison.
pub(crate) fn selected(conn: &Connection, did: &str, tick: i64) -> Option<String> {
    let state = load(conn,did).ok()?;
    if state.tick != tick { return None; }
    let latest = state.latest?;
    let chosen = latest["chosen"].as_str()?;
    latest["assessments"].as_array()?.iter().any(|a|a["id"] == chosen && a["blocked"].is_null()).then(||chosen.to_owned())
}

/// P-WEIGHTDISPATCH-01. Uncertain outgoing weighted operations retain a single
/// durable exact-key reservation across Brain restarts and engine switches.
pub(crate) fn reserve_selected(conn:&Connection,did:&str,tick:i64,chosen:&str)->bool {
    let Ok(tx)=conn.unchecked_transaction() else{return false;};
    if selected(&tx,did,tick).as_deref()!=Some(chosen) {return false;}
    if tx.execute("INSERT OR IGNORE INTO activity_selected_pending (did,plan_id) VALUES (?,?)",params![did,chosen]).is_err(){return false;}
    let current=tx.query_row("SELECT plan_id FROM activity_selected_pending WHERE did=?",[did],|r|r.get::<_,String>(0)).ok();
    if current.as_deref()!=Some(chosen){return false;}
    let Some(latest)=load(&tx,did).ok().and_then(|s|s.latest) else{return false};
    if crate::workshop_policy::trace(&tx,did,Some((tick,&latest))).is_err(){return false;}
    tx.commit().is_ok()
}

pub(crate) fn record_dispatch_receipt(conn:&Connection,did:&str,receipt:VerifiedReceipt)->Result<(),String> {
    let tx=conn.unchecked_transaction().map_err(sql)?;
    let mut state=load(&tx,did)?;
    accept_receipts(&tx,did,&mut state,&[receipt])?;
    persist(&tx,did,&state)?;
    tx.commit().map_err(sql)
}

/// A local plan review reads the actual active goal/task from the ledger; the
/// confirmed receipt counts the review slot, never task or goal completion.
pub(crate) fn execute_local_review(conn: &Connection,did: &str,tick:i64,chosen:&str,profile:&TelosManager)->Result<bool,String> {
    let tx=conn.unchecked_transaction().map_err(sql)?;
    if selected(&tx,did,tick).as_deref()!=Some(chosen) {return Ok(false);}
    let history=history(&tx,did)?;
    let candidates=collect(&tx,did,profile,&history)?;
    let Some(candidate)=candidates.iter().find(|c|c.id==chosen) else {return Ok(false);};
    let turn=Turn{tick:u64::try_from(tick).map_err(|_|"invalid tick")?,..Default::default()};
    if compare(turn,std::slice::from_ref(candidate)).chosen.as_deref()!=Some(chosen) {return Ok(false);}
    let goal=profile.goals.iter().find(|g|g.id==candidate.goal_id).ok_or("goal unavailable")?;
    let mut state=load(&tx,did)?;
    if !state.latest.as_ref().and_then(|latest|latest["assessments"].as_array()).is_some_and(|rows|rows.iter().any(|row|row["id"]==chosen&&row["goal_revision"].as_u64()==Some(goal.revision))){return Ok(false);}
    let receipt=VerifiedReceipt{id:format!("{chosen}:revision:{}",goal.revision),goal_id:goal.id.clone(),goal_revision:goal.revision,plan_id:chosen.into(),method:REVIEW.into(),arrive_by_lifetime_tick:None,tick,outcome:Receipt::VerifiedSuccess};
    let before=state.slots;
    accept_receipts(&tx,did,&mut state,&[receipt])?;
    persist(&tx,did,&state)?;
    tx.commit().map_err(sql)?;
    Ok(state.slots>before)
}

#[cfg(test)]
pub(crate) fn observe(conn:&Connection,did:&str,scope:&str,turn:Turn,profile:&TelosManager,receipts:&[VerifiedReceipt])->Result<J,String>{observe_with_physics(conn,did,scope,turn,profile,receipts,(None,None))}
pub(crate) fn snapshot(conn: &Connection, did: &str) -> Result<J, String> {
    conn.execute_batch(SCHEMA).map_err(sql)?;
    let tx = conn.unchecked_transaction().map_err(sql)?;
    let state = load(&tx, did)?;
    let history = history(&tx, did)?;
    let mut query=tx.prepare("SELECT goal_id,count(*) FROM activity_comparison_receipts WHERE did=? AND method<>'local_writing' GROUP BY goal_id ORDER BY goal_id").map_err(sql)?;
    let completions = query
        .query_map([did], |r| {
            Ok(json!({"goal_id":r.get::<_,String>(0)?,"count":r.get::<_,u64>(1)?}))
        })
        .map_err(sql)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(sql)?;
    drop(query);
    let mut writing = tx.prepare(
        "SELECT goal_id,outcome,count(*) FROM activity_comparison_receipts
         WHERE did=? AND method='local_writing' GROUP BY goal_id,outcome ORDER BY goal_id,outcome",
    ).map_err(sql)?;
    let outcomes = writing.query_map([did], |r| Ok(json!({
        "goal_id": r.get::<_,String>(0)?, "outcome": r.get::<_,String>(1)?, "count": r.get::<_,u64>(2)?
    }))).map_err(sql)?.collect::<Result<Vec<_>,_>>().map_err(sql)?;
    drop(writing);
    let mut decisions = tx.prepare(
        "SELECT decision_json FROM activity_arbitrations WHERE did=? ORDER BY rowid"
    ).map_err(sql)?;
    let recent = decisions.query_map([did], |r| r.get::<_, String>(0)).map_err(sql)?
        .map(|row| serde_json::from_str::<J>(&row.map_err(sql)?).map_err(|e| e.to_string()))
        .collect::<Result<Vec<_>, _>>()?;
    drop(decisions);
    let timing = tx.query_row(
        "SELECT plan_id,arrive_by_lifetime_tick,executed_lifetime_tick FROM activity_movement_timing WHERE did=?",
        [did],
        |r| {
            let by: u64 = r.get(1)?;
            let executed: u64 = r.get(2)?;
            Ok(json!({"plan_id":r.get::<_,String>(0)?, "arrive_by_lifetime_tick":by,
                "executed_lifetime_tick":executed, "missed":executed > by}))
        },
    ).optional().map_err(sql)?;
    tx.commit().map_err(sql)?;
    Ok(
        json!({"writing_outcomes":outcomes,"did":did,"comparison_only":true,"ranking_active":false,"tick":state.tick,"observations":state.observations,
        "completed_slots":state.slots,"counts":state.counts,"methods":{"local_writing":history.estimate("local_writing").units(),REVIEW:history.estimate(REVIEW).units(),NOTE:history.estimate(NOTE).units(),"physics_check":history.estimate("physics_check").units(),"act_move":history.estimate("act_move").units(),"parcel_join":history.estimate("parcel_join").units(),"parcel_leave":history.estimate("parcel_leave").units()},
        "strategies": history.strategies().iter().map(|(name, weight)| (*name, weight.units())).collect::<BTreeMap<_, _>>(),
        "associations": history.associations().map(|(goal_id, method, weight)|json!({"goal_id":goal_id,"method":method,"weight":weight.units()})).collect::<Vec<_>>(),
        "network": history.network().iter().map(|edge|json!({"from":edge.from,"to":edge.to,"count":edge.count,"weight":edge.weight.units()})).collect::<Vec<_>>(),
        "latest_movement_timing":timing,
        "confirmed_completions":completions,"recent_arbitrations":recent,"latest":state.latest,"grid_candidates_available":state.latest.as_ref().and_then(|v|v["assessments"].as_array()).is_some_and(|rows|rows.iter().any(|a|matches!(a["method"].as_str(),Some("physics_check"|"act_move"|"parcel_join"|"parcel_leave"))&&a["blocked"].is_null()))}),
    )
}
#[cfg(test)]
mod tests;
