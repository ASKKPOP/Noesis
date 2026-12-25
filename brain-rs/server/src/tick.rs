//! A Nous's tick without the model: what `BrainHandler._on_tick` does while its mind rests, in
//! the same order (P4L step 1 off a Grid; P4 PR 1 on a Grid):
//!
//! 1. the mood decays;
//! 2. one due scheduled task runs (`remember` writes a memory, `reminder` sets a reminder);
//! 3. due reminders fire (each writes a memory);
//! 4. goals evolve (stale after 500 ticks, priority floor 0.1);
//! 5. a synopsis of recent memories is written, every 120 ticks;
//! 6. the reflection counter advances;
//! 7. drives, then needs, step;
//! 8. lore is searched for the goal list; each hit is a `lore_cited` deed;
//! 9. praxis journals the tick's deeds.
//!
//! The cycles that need the model (planner, decision, reflection, tools) start after the body
//! (`mind.rs`). Off a Grid the tick's actions go nowhere (`ticks_quiet.json`); on a Grid they are
//! posted to it as one batch (P-GRIDTICK-04, `ticks_grid_body.json`), and a decision may speak or
//! walk there (P-GRIDMIND, `ticks_grid_mind.json`).

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use noesis_brain::aisthesis::Aisthesis;
use noesis_brain::body::Body;
use noesis_brain::json::{self, Value};
use noesis_brain::praxis::{ActionSeen, PraxisTracker};
use noesis_brain::pyint::parse_int;
use noesis_brain::pytext::{first_chars, py_repr, py_str, strip, truthy};
use noesis_brain::reminders::ReminderStore;
use noesis_brain::synopsis::synthesize;
use noesis_brain::thymos::Emotion;

use crate::brain::{now_isoformat, Brain};
use crate::mind::MindDue;
use crate::store;

/// `_SYNOPSIS_COOLDOWN_TICKS`.
pub const SYNOPSIS_EVERY: i64 = 120;
/// `TelosManager.evolve` defaults.
pub const GOAL_STALE_TICKS: i64 = 500;
pub const GOAL_PRIORITY_FLOOR: f64 = 0.1;
/// Lore entries cited per tick.
pub const LORE_K: i64 = 3;
/// Calls to the world sight between two reads of the Grid.
pub const SIGHT_EVERY: i64 = 20;

/// What the tick keeps between ticks (all of it in memory, as in Python: a restart begins anew).
pub struct Mind {
    pub body: Body,
    pub reminders: ReminderStore,
    /// `ReflectionEngine._cycles_since_reflection`.
    pub reflection_counter: i64,
    pub praxis: PraxisTracker,
    pub last_synopsis_tick: i64,
    pub lore_ready: bool,
    pub last_tick_seen: Option<i64>,
    /// Hooks the tick body fired, started once the body is done (`brain_hooks.rs`).
    pub hook_calls: Vec<crate::brain_hooks::HookCall>,
    /// `_last_plan_tick`, `_last_decision_tick` (`mind.rs`).
    pub last_plan_tick: i64,
    pub last_decision_tick: i64,
    /// `_failed_since_reflection`.
    pub failed_since_reflection: i64,
    /// `_last_tool_tick` (`tool_loop.rs`).
    pub last_tool_tick: i64,
    /// `_last_conversation_tick` (`conversation.rs`).
    pub last_conversation_tick: i64,
    /// `_last_work_tick` and the Works left alone (`work.rs`).
    pub last_work_tick: i64,
    pub work_waits: crate::work::Waits,
    /// `_last_social_tick` and `_joined_group_ids`: the Groups asked to be joined since this Brain
    /// started (`social.rs`).
    pub last_social_tick: i64,
    pub joined_groups: std::collections::HashSet<String>,
    /// `_last_econ_tick`, `_bid_notice_ids` and `_refused_iou_ticks` (`economic.rs`): the notices bid
    /// on while they stay open, and the debts whose payment was refused, by the tick of it.
    pub last_economic_tick: i64,
    pub bid_notices: std::collections::BTreeSet<String>,
    pub refused_debts: std::collections::BTreeMap<String, i64>,
    /// `_last_property_tick` (`property.rs`).
    pub last_property_tick: i64,
    /// `_last_reveal_tick` (`reveal.rs`).
    pub last_reveal_tick: i64,
    /// `_current_intent`: what the last decision was about; empty before the first.
    pub intent: String,
    /// `_last_peer_inbox_tick` (`inbox.rs`).
    pub last_inbox_tick: i64,
    /// `_pending_actions`: what a cycle queued for the next tick's actions.
    pub pending_actions: Vec<Value>,
    /// What the Nous perceives of its surroundings (`noesis_brain::aisthesis`), on a Grid.
    pub aisthesis: Aisthesis,
    /// `_world_sight_cache`: the parcels and the built objects last read from the Grid.
    pub sight: Option<(Vec<Value>, Vec<Value>)>,
    /// `_world_sight_counter`.
    pub sight_counter: i64,
    pub last_survey_tick: Option<i64>,
    /// The place's name as the Grid last gave it (`self.location` after `_see_places`).
    pub place: Option<String>,
}

impl Default for Mind {
    fn default() -> Self {
        Mind {
            body: Body::new(0, false),
            reminders: ReminderStore::default(),
            reflection_counter: 0,
            praxis: PraxisTracker::default(),
            last_synopsis_tick: -10_000,
            lore_ready: false,
            last_tick_seen: None,
            hook_calls: Vec::new(),
            last_plan_tick: -10_000,
            last_decision_tick: -10_000,
            failed_since_reflection: 0,
            last_tool_tick: -10_000,
            last_conversation_tick: -10_000,
            last_work_tick: -10_000,
            work_waits: Default::default(),
            last_social_tick: -10_000,
            joined_groups: Default::default(),
            last_economic_tick: -10_000,
            bid_notices: Default::default(),
            refused_debts: Default::default(),
            last_property_tick: -10_000,
            last_reveal_tick: -10_000,
            intent: String::new(),
            last_inbox_tick: -10_000,
            pending_actions: Vec::new(),
            aisthesis: Aisthesis::default(),
            sight: None,
            sight_counter: 0,
            last_survey_tick: None,
            place: None,
        }
    }
}

/// `Action.to_dict` for the tick body's actions (no channel, no text).
pub(crate) fn action(verb: &str, metadata: &[(&str, &str)]) -> Value {
    let text = |s: &str| Value::Str(s.to_string());
    Value::Object(vec![
        ("action_type".into(), text(verb)),
        ("channel".into(), text("")),
        ("text".into(), text("")),
        ("metadata".into(), Value::Object(metadata.iter().map(|(k, v)| (k.to_string(), text(v))).collect())),
    ])
}

/// What praxis journals of an action: its verb and its metadata's keys.
fn seen(action: &Value) -> ActionSeen {
    let Value::Object(fields) = action else { return ActionSeen { verb: String::new(), metadata_keys: vec![] } };
    let metadata_keys = match json::get(fields, "metadata") {
        Some(Value::Object(m)) => m.iter().map(|(k, _)| k.clone()).collect(),
        _ => vec![],
    };
    ActionSeen { verb: py_text(json::get(fields, "action_type")), metadata_keys }
}

/// `str(value)` of a JSON value.
pub(crate) fn py_text(v: Option<&Value>) -> String {
    match v {
        Some(v @ (Value::List(_) | Value::Object(_))) => py_repr(v),
        other => py_str(other),
    }
}

/// `int(value)`: the value, or the name of the exception Python raises.
pub(crate) fn py_int(v: &Value) -> Result<i64, &'static str> {
    match v {
        Value::Int(n) => Ok(*n),
        Value::Bool(b) => Ok(i64::from(*b)),
        Value::BigInt(t) => Ok(if t.starts_with('-') { i64::MIN } else { i64::MAX }),
        Value::Float(x) if x.is_nan() => Err("ValueError"),
        Value::Float(x) if x.is_infinite() => Err("OverflowError"),
        Value::Float(x) => Ok(x.trunc() as i64),
        Value::Str(s) => parse_int(s).ok_or("ValueError"),
        _ => Err("TypeError"),
    }
}

/// The guard that keeps ticks one at a time (`_guarded_tick`): a tick that arrives while one
/// runs is skipped, never queued.
#[derive(Default)]
pub struct TickGuard(AtomicBool);

impl TickGuard {
    /// Take the guard; false when a tick already holds it.
    pub fn begin(&self) -> bool {
        !self.0.swap(true, Ordering::SeqCst)
    }

    pub fn end(&self) {
        self.0.store(false, Ordering::SeqCst);
    }
}

impl Brain {
    /// One tick. Returns false when it was skipped because another was still running.
    /// The body runs first; the mind's due steps (probed once, `mind.rs`) then start in the
    /// background, as Python's `create_task` starts them.
    pub async fn tick(self: &Arc<Self>, tick: i64) -> bool {
        if !self.tick_guard.begin() {
            return false;
        }
        // On a Grid the surroundings are read first (the one wait before the body); the body then
        // perceives them where Python does.
        if let Some(link) = self.grid.get().cloned() {
            self.refresh_world_sight(&link).await;
        }
        // Active Workshop pairs need both authenticated Grid reads and receipt lookups.
        let observation_secs = if crate::workshop_policy::active(&self.lock_ledger(), &self.did) { 5 } else { 1 };
        let (physics,movement)=tokio::time::timeout(std::time::Duration::from_secs(observation_secs),async{tokio::join!(self.observe_physics(),self.observe_movement())}).await.unwrap_or((None,None));
        let (due, actions) = self.quiet_tick(tick,physics.as_ref(),movement.as_ref());
        // As in Python, where a hook task runs only once the tick body yields: the hooks the body
        // fired start now, after it (and its synopsis) read and wrote what they do.
        if self.autonomy.configured() {
            self.lock_mind().hook_calls.clear();
        } else {
            self.start_hook_calls();
        }
        // On a Grid the body's batch leaves first; the mind's steps then run as they do off it.
        if let Some(link) = self.grid.get().cloned() {
            self.post_tick(link, tick, actions);
        }
        self.start_mind(tick, due).await;
        self.tick_guard.end();
        true
    }

    /// `_get_world_sight`: the parcels and objects, read again on every 20th call (P-SIGHT-01).
    /// A read that fails is kept as an empty list, as in Python; it never stops the tick.
    pub(crate) async fn refresh_world_sight(&self, link: &crate::grid::GridLink) {
        let due = {
            let mut mind = self.lock_mind();
            mind.sight_counter += 1;
            mind.sight.is_none() || mind.sight_counter % SIGHT_EVERY == 1
        };
        if due {
            let parcels = link.fetch_list("/api/v1/civic/parcels", "parcels").await;
            let objects = link.fetch_list("/api/v1/orbital/objects", "objects").await;
            self.lock_mind().sight = Some((parcels, objects));
        }
    }

    /// The aisthesis step of `_on_tick`: what changed around the Nous is remembered and stirs
    /// curiosity. A memory that cannot be written leaves the mood as it was.
    fn perceive(&self, tick: i64) {
        let (salient, description) = {
            let mut mind = self.lock_mind();
            let Mind { sight, aisthesis, .. } = &mut *mind;
            let Some((parcels, objects)) = sight else { return };
            aisthesis.perceive(parcels, objects);
            (aisthesis.salient(), aisthesis.describe())
        };
        if salient == 0 {
            return;
        }
        let content = first_chars(&description, 300).to_string();
        if self.with_memory(|conn| store::record_event(conn, &content, &self.did, tick, &now_isoformat())).is_ok() {
            self.lock_thymos().feel(Emotion::Curiosity, (0.1 * salient as f64).min(0.3), "perceived change");
        }
    }

    /// The tick's batch to the Grid, in the background as Python's task sends it: once; one the Grid did
    /// not take is kept by the offline queue (`queue.rs`) and sent again.
    fn post_tick(self: &Arc<Self>, link: Arc<crate::grid::GridLink>, tick: i64, actions: Vec<Value>) {
        let brain = self.clone();
        let sent = tokio::spawn(async move {
            if brain.autonomy.configured() {
                // Body events still reach the Grid. Old discretionary batches stay parked.
                crate::queue::post_actions(&link.caller(), None, tick, actions).await;
            } else {
                link.post_actions(tick, actions).await;
            }
        });
        let mut background = self.background.lock().unwrap_or_else(|p| p.into_inner());
        background.retain(|h| !h.is_finished());
        background.push(sent);
    }

    /// `reset_tick_markers`: the Grid restarted and counts from 0 again; every cycle's cooldown is
    /// `tick - last >= n`, so each marker returns to a fresh Brain's value (P-GRIDTICK-03).
    pub fn reset_tick_markers(&self) {
        self.autonomy.reset_tick();
        let fresh = Mind::default();
        let mut mind = self.lock_mind();
        mind.last_synopsis_tick = fresh.last_synopsis_tick;
        mind.last_plan_tick = fresh.last_plan_tick;
        mind.last_decision_tick = fresh.last_decision_tick;
        mind.last_tool_tick = fresh.last_tool_tick;
        mind.last_conversation_tick = fresh.last_conversation_tick;
        mind.last_inbox_tick = fresh.last_inbox_tick;
        mind.last_work_tick = fresh.last_work_tick;
        mind.work_waits.forget(); // its waits are ticks of the old count too
        mind.last_reveal_tick = fresh.last_reveal_tick;
        mind.last_social_tick = fresh.last_social_tick;
        mind.last_economic_tick = fresh.last_economic_tick;
        mind.last_property_tick = fresh.last_property_tick;
        mind.last_tick_seen = None;
    }

    fn quiet_tick(&self, tick: i64, physics:Option<&crate::activity_grid_candidates::Observation>,movement:Option<&crate::activity_movement_candidates::Observation>) -> (MindDue, Vec<Value>) {
        self.lock_mind().last_tick_seen = Some(tick);
        self.lock_mind().hook_calls.push(crate::brain_hooks::HookCall::Tick(tick));
        self.lock_thymos().decay();
        self.run_due_task(tick);
        self.fire_due_reminders(tick);
        let _ = self.change_telos(|telos| telos.evolve(tick, GOAL_STALE_TICKS, GOAL_PRIORITY_FLOOR));
        if self.data_dir.is_some() && self.autonomy.configured() && tick >= 0 {
            let receipts=self.with_memory(|conn|crate::activity_comparison::note_receipts(conn,&self.did));
            if let Ok(receipts)=receipts {
                let goals=self.lock_telos().clone();
                use std::sync::atomic::Ordering;
                let mandatory=self.configured_obligations_inflight.load(Ordering::SeqCst)||self.work_inflight.load(Ordering::SeqCst)||self.economic_inflight.load(Ordering::SeqCst);
                let busy=self.foreground.try_write().is_err()||self.mind_step_inflight.load(Ordering::SeqCst)||self.conversation_inflight.load(Ordering::SeqCst)||self.property_inflight.load(Ordering::SeqCst)||self.social_inflight.load(Ordering::SeqCst)||self.reflection_inflight.load(Ordering::SeqCst);
                let turn=noesis_brain::activity_weighting::Turn{tick:tick as u64,paused:self.autonomy.started().is_none(),foreground_busy:busy,mandatory_busy:mandatory,..Default::default()};
                let scope=if self.grid.get().is_some(){format!("grid:{}",self.grid_name)}else{"own".into()};
                let _=crate::activity_comparison::observe_with_physics(&self.lock_ledger(),&self.did,&scope,turn,&goals,&receipts,(physics.filter(|p|self.autonomy.current(p.revision)),movement.filter(|p|self.autonomy.current(p.revision))));
            }
        }

        if self.grid.get().is_some() {
            self.perceive(tick);
        }
        let synopsis_due = {
            let mut mind = self.lock_mind();
            let due = self.db.is_some() && tick - mind.last_synopsis_tick >= SYNOPSIS_EVERY;
            if due {
                mind.last_synopsis_tick = tick;
            }
            due
        };
        // The tool cycle first (Python's order), then the planner refills a dry ledger, else the
        // decision works it (one of the two).
        let tool = self.tool_cycle_due(tick);
        let plan = self.planner_due(tick);
        let decide = !plan && self.decision_due(tick);
        let mut actions: Vec<Value> = Vec::new();
        let reflect;
        {
            let mut mind = self.lock_mind();
            mind.reflection_counter += 1;
            drop(mind);
            reflect = self.reflection_due();
            let mut mind = self.lock_mind();
            let events = mind.body.on_tick(tick);
            actions.extend(events.drive_crossings.iter().map(|c| {
                action(
                    "drive_crossed",
                    &[("drive", c.drive.as_str()), ("level", c.level.as_str()), ("direction", c.direction.as_str())],
                )
            }));
            if events.starved {
                actions.push(action("bios_death", &[("cause", "starvation")]));
            }
        }
        let query = self.lock_telos().describe();
        let first_lore = !self.lock_mind().lore_ready;
        let cited = self.with_memory(|conn| {
            if first_lore && store::ensure_lore(conn).is_err() {
                return Vec::new();
            }
            store::lore_retrieve(conn, &query, LORE_K)
        });
        {
            let mut mind = self.lock_mind();
            mind.lore_ready = true;
            // What the cycles queued since the last tick goes first, then this tick's citations.
            actions.append(&mut mind.pending_actions);
            actions.extend(cited.iter().map(|hash| action("lore_cited", &[("content_hash", hash)])));
            if actions.is_empty() {
                actions.push(action("noop", &[]));
            }
            let seen: Vec<ActionSeen> = actions.iter().map(seen).collect();
            mind.praxis.observe(&seen, tick);
        }
        // Python runs the synopsis as a background task that starts once the tick returns;
        // nothing after it in the tick reads or writes what it reads.
        if synopsis_due {
            self.run_synopsis(tick);
        }
        (MindDue { tool, plan, decide, reflect }, actions)
    }

    /// `_run_due_task`: at most one due task; a failure is written on the task, never raised.
    fn run_due_task(&self, tick: i64) {
        let Some(db) = &self.db else { return };
        let task = match store::first_due_task(&self.lock_db(db).scheduler, tick) {
            Ok(Some(task)) => task,
            _ => return,
        };
        if store::set_task_status(&self.lock_db(db).scheduler, task.id, "started", "").is_err() {
            return;
        }
        let reason: Option<String> = match &task.kind {
            Value::Str(kind) if kind == "remember" || kind == "reminder" => match &task.payload {
                Value::Object(payload) => {
                    let note = strip(&py_text(Some(json::get(payload, "note").unwrap_or(&Value::Str(String::new()))))).to_string();
                    if note.is_empty() {
                        Some("empty_note".into())
                    } else if kind == "remember" {
                        let content = format!("Scheduled task: {note}");
                        match self.with_memory(|conn| store::record_event(conn, &content, &self.did, tick, &now_isoformat())) {
                            Ok(()) => None,
                            Err(_) => Some("error:OperationalError".into()),
                        }
                    } else {
                        match json::get(payload, "due_tick").map_or(Ok(tick), py_int) {
                            Ok(due) => {
                                self.lock_mind().reminders.schedule(&note, Some(due));
                                None
                            }
                            Err(exception) => Some(format!("error:{exception}")),
                        }
                    }
                }
                // `task.payload.get(...)` on a list, a string or a number
                _ => Some("error:AttributeError".into()),
            },
            other => Some(format!("unknown_kind:{}", py_text(Some(other)))),
        };
        let db = self.lock_db(db);
        let _ = match reason {
            None => store::set_task_status(&db.scheduler, task.id, "done", ""),
            Some(why) => store::set_task_status(&db.scheduler, task.id, "failed", &why),
        };
    }

    /// `_fire_due_reminders`: each one due is written as a memory.
    fn fire_due_reminders(&self, tick: i64) {
        let fired = self.lock_mind().reminders.fire_due(tick);
        for note in &fired {
            let content = format!("Reminder: {note}");
            let _ = self.with_memory(|conn| store::record_event(conn, &content, &self.did, tick, &now_isoformat()));
        }
        let mut mind = self.lock_mind();
        for note in fired {
            let fields = vec![("note".into(), Value::Str(note.clone()))];
            mind.hook_calls.push(crate::brain_hooks::HookCall::Fire("ReminderFired", note, tick, fields));
        }
    }

    /// `_run_synopsis_cycle`: the last 12 memories seen together, under the top goal's name.
    fn run_synopsis(&self, tick: i64) {
        let Some(db) = &self.db else { return };
        let topic: String = self
            .lock_telos()
            .top_priority(1)
            .first()
            .map_or_else(|| "recent experience".to_string(), |g| g.description.chars().take(120).collect());
        let memories = match store::recent_memories(&self.lock_db(db).nous, 12) {
            Ok(m) => m,
            Err(_) => return, // a memory Python cannot read stops the cycle
        };
        if memories.len() < 2 {
            return;
        }
        let mut sources = Vec::with_capacity(memories.len());
        for (i, m) in memories.iter().enumerate() {
            let content = match &m.content {
                Value::Str(s) => s.clone(),
                v if !truthy(Some(v)) => String::new(),
                _ => return, // the sentence split of a number fails in Python
            };
            sources.push((format!("mem-{i}"), content));
        }
        let synopsis = synthesize(&topic, &sources, tick);
        if !synopsis.key_points.is_empty() {
            let _ = store::save_synopsis(&self.lock_db(db).synopsis, &self.did, &synopsis);
        }
    }
}

impl Brain {
    /// `compute_pre_deletion_state_hash`: psyche, mood, goals and the memory stream (the last
    /// 1,000 memories, oldest first, as id and content digest; an unreadable stream hashes empty).
    pub fn state_hashes(&self) -> [String; 4] {
        use noesis_brain::state_hash::{hash_memory_stream, hash_psyche, hash_telos, hash_thymos};
        let thymos = self.lock_thymos().clone();
        let telos = self.lock_telos().clone();
        let goals: Vec<(&str, f64)> = telos.active_goals().iter().map(|g| (g.description.as_str(), g.priority)).collect();
        let memories = self.with_memory(|conn| store::recent_memories(conn, 1000)).unwrap_or_default();
        let entries: Vec<(Option<i64>, String)> = memories
            .iter()
            .rev()
            .map(|m| (if let Value::Int(n) = m.id { Some(n) } else { None }, py_text(Some(&m.content))))
            .collect();
        let refs: Vec<(Option<i64>, &str)> = entries.iter().map(|(i, c)| (*i, c.as_str())).collect();
        [
            hash_psyche(&self.nous.psyche),
            hash_thymos(&thymos.baseline_mood, &thymos.intensities),
            hash_telos(&goals),
            hash_memory_stream(Some(&refs)),
        ]
    }
}
