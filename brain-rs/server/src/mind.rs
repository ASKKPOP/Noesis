//! A local Nous's mind on its own clock (port piece P4L step 2): the planner, the decision and
//! reflection, as `BrainHandler` runs them off the Grid (`_run_planner_cycle`,
//! `_run_decision_cycle`, `record_task_outcome`, `ReflectionEngine.reflect`).
//!
//! The tick decides which step is due and probes the model once (the rest gate, `_mind_awake`);
//! the steps then run in the background, as Python's `create_task` runs them, so a slow model
//! never holds up the clock. At most one planner or decision step at a time, and one reflection.
//! Off the Grid a decision to speak is kept as a private memory, and a decision to move does
//! nothing (`brain/parity/fixtures/ticks_mind.json`). On a Grid a decision first reads where the
//! Nous stands, and may speak there or walk to a place listed as reachable (P-GRIDMIND,
//! `ticks_grid_mind.json`).

use std::sync::atomic::Ordering;
use std::sync::Arc;

use noesis_brain::json::{self, Value};
use noesis_brain::memory::{ranked_memories, Memory as Scored};
use noesis_brain::parsing::{parse_decision, parse_task_list};
use noesis_brain::prompts::{build_decision_prompt, build_planning_prompt};
use noesis_brain::pytext::{strip, truthy};
use noesis_brain::system_prompt::{build_system_prompt, SystemPromptInput};

use crate::brain::{now_isoformat, Brain};
use crate::llm::{Options, Reply};
use crate::store::{self, LedgerTask};
use crate::tick::py_text;

mod autonomous;
pub(crate) use autonomous::continuation::notebook_task;

pub(crate) fn is_draft(text: &str) -> bool {
    text.starts_with("Goal notebook draft · ")
}

/// `_PLAN_COOLDOWN_TICKS`, `_DECISION_COOLDOWN_TICKS`.
pub const PLAN_EVERY: i64 = 200;
pub const DECIDE_EVERY: i64 = 20;
/// `ReflectionEngine` defaults: every 20 ticks, from at least 3 memories; a reflection after
/// 3 failed tasks too.
pub const REFLECT_EVERY: i64 = 20;
pub const REFLECT_AFTER_FAILURES: i64 = 3;

/// `memory/reflection.py REFLECTION_PROMPT`.
pub const REFLECTION_PROMPT: &str = "Review these recent experiences and generate a brief reflection.

Recent memories:
{memories}

Tasks:
1. What patterns do you notice?
2. What did you learn?
3. How have your relationships changed?

Write a concise reflection (2-4 sentences) capturing the most important insight.
Also suggest one wiki page title that should be created or updated, in the format:
WIKI_UPDATE: <page title>";

/// The first `n` characters (a Python slice `[:n]`).
fn first(s: &str, n: usize) -> String {
    s.chars().take(n).collect()
}

/// A planner step, its prompt built.
struct Planning {
    goal: String,
    goal_key: String,
    goal_revision: u64,
    prompt: String,
}

/// A decision step: what was read when it started. The user prompt is built once the places are
/// known.
struct Deciding {
    goal: String,
    goal_id: String,
    goal_revision: u64,
    task: Option<LedgerTask>,
    lessons: Vec<String>,
    system: String,
}

enum Step {
    Plan(Planning),
    Decide(Deciding),
}

/// `Action.to_dict` of a step's action.
fn step_action(verb: &str, channel: &str, text: &str, metadata: json::Object) -> Value {
    let s = |x: &str| Value::Str(x.to_string());
    Value::Object(vec![
        ("action_type".into(), s(verb)),
        ("channel".into(), s(channel)),
        ("text".into(), s(text)),
        ("metadata".into(), Value::Object(metadata)),
    ])
}

/// Which mind steps a tick found due (before the rest gate).
#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct MindDue {
    pub tool: bool,
    pub plan: bool,
    pub decide: bool,
    pub reflect: bool,
}

impl Brain {
    fn top_goal(&self) -> Option<noesis_brain::telos::Goal> {
        self.lock_telos().top_priority(1).first().map(|g| (*g).clone())
    }

    /// `_mind_can_step`: a planner or decision step may start (a Rust Brain's ticks are always
    /// its own clock's).
    fn mind_can_step(&self) -> bool {
        !self.mind_step_inflight.load(Ordering::SeqCst)
    }

    /// `_should_run_planner_cycle`: the top goal's ledger is dry and the last plan 200 ticks back.
    pub(crate) fn planner_due(&self, tick: i64) -> bool {
        if !self.mind_can_step() || tick - self.lock_mind().last_plan_tick < PLAN_EVERY {
            return false;
        }
        let Some(goal) = self.top_goal() else { return false };
        store::pending_count(&self.lock_ledger(), if self.data_dir.is_some() { &goal.id } else { &goal.description }).is_ok_and(|n| n == 0)
    }

    /// `_should_run_decision_cycle`.
    pub(crate) fn decision_due(&self, tick: i64) -> bool {
        self.mind_can_step() && tick - self.lock_mind().last_decision_tick >= DECIDE_EVERY && self.top_goal().is_some()
    }

    /// `_should_run_reflection_cycle`.
    pub(crate) fn reflection_due(&self) -> bool {
        if self.reflection_inflight.load(Ordering::SeqCst) {
            return false;
        }
        let mind = self.lock_mind();
        mind.reflection_counter >= REFLECT_EVERY || mind.failed_since_reflection >= REFLECT_AFTER_FAILURES
    }

    /// After the quiet tick: the rest gate (one probe, only when a step is due), then the steps,
    /// started in the background in Python's order (tool, planner or decision, reflection). The
    /// conversation cycle starts after every prompt of this tick is read: it asks the Grid who
    /// waits before it needs the model. The peer inbox cycle starts last and needs no model.
    pub(crate) async fn start_mind(self: &Arc<Self>, tick: i64, due: MindDue) {
        if self.autonomy.configured() {
            if self.autonomy.started().is_some() && tick.rem_euclid(REFLECT_EVERY) == 0 {
                self.consolidate_experience();
            }
            // Reserve the model-free statutory cycle before starting discretionary work.
            let obligations = self.start_configured_obligations(tick);
            let procurement = self.start_configured_procurement(tick);
            let bonds = self.start_configured_bond_refund(tick);
            let curation = self.start_configured_curation(tick);
            let polis = self.start_configured_polis(tick);
            let police = self.start_configured_police(tick);
            let civic_evidence=self.start_civic_evidence(tick);
            let appeal=self.start_configured_appeal(tick);
            let market=self.start_configured_market(tick);
            let type_b_finalize=self.start_configured_type_b_finalize(tick);
            let work = self.start_autonomous_research(tick).or_else(|| self.start_configured_work(tick));
            // A previous turn may still be running. Keep checking the Portal inbox
            // once per tick, but leave any waiting reply for a free turn.
            let conversation = self.autonomy.started().and_then(|revision| {
                if work.is_some() {
                    return None;
                }
                let link = self.conversation_due(tick)?;
                let brain = self.clone();
                Some(tokio::spawn(async move {
                    brain.conversation_cycle(tick, link, Some(false), revision).await;
                }))
            });
            let peer = self.start_configured_peer_work(tick);
            let inbox = self.autonomy.started().and_then(|revision| {
                let link = self.inbox_due(tick)?;
                let brain = self.clone();
                Some(tokio::spawn(async move { brain.inbox_cycle(tick, link, revision).await }))
            });
            let reveal = self.reveal_due(tick).map(|(link, revision)| {
                self.lock_mind().last_reveal_tick = tick;
                let brain = self.clone();
                tokio::spawn(async move { brain.reveal_cycle(tick, link, revision).await })
            });
            let mut background = self.background.lock().unwrap_or_else(|p| p.into_inner());
            background.retain(|handle| !handle.is_finished());
            let duties:Vec<_>=work.into_iter().chain(conversation).chain(peer).chain(reveal).chain(inbox).chain(obligations).chain(procurement).chain(bonds).chain(curation).chain(polis).chain(police).chain(appeal).chain(market).chain(type_b_finalize).chain(civic_evidence).collect();
            if std::env::var_os("NOESIS_STAGE0_STATE_FILE").is_some() {
                let brain=self.clone();
                background.push(tokio::spawn(async move {
                    for duty in duties {let _=duty.await;}
                    if let Some(activity)=brain.start_weighted_activity(tick){let _=activity.await;}
                }));
            } else {
                background.extend(duties);
                if let Some(delivery)=self.start_h4_delivery(tick,|_|false){background.push(delivery);}
            }
            return;
        }
        let Some(revision) = self.autonomy.started() else { return };
        let converse = self.conversation_due(tick);
        let inbox = self.inbox_due(tick);
        let work = self.work_due(tick);
        let social = self.social_due(tick);
        let economic = self.economic_due(tick);
        let property = self.property_due(tick);
        let wanted = due.tool || due.plan || due.decide || due.reflect || work.is_some() || social.is_some() || economic.is_some() || property.is_some();
        let awake = if wanted { Some(self.router().is_available().await) } else { None };
        if !self.autonomy.current(revision) || self.autonomy.configured() {
            return;
        }
        // With no model the Nous rests; the body went on without it.
        let due = if awake == Some(true) { due } else { MindDue::default() };
        let work = work.filter(|_| awake == Some(true));
        let social = social.filter(|_| awake == Some(true));
        let economic = economic.filter(|_| awake == Some(true));
        let property = property.filter(|_| awake == Some(true));
        let mut started = Vec::new();
        if due.tool {
            self.lock_mind().last_tool_tick = tick;
            let topic = self.tool_topic(); // read when the cycle starts, as Python's task does
            let brain = self.clone();
            started.push(tokio::spawn(async move { brain.clone().autonomy_legacy_scope(revision, brain.tool_cycle(tick, topic)).await }));
        }
        if let Some(link) = economic {
            self.start_economic(tick);
            let brain = self.clone();
            started.push(tokio::spawn(async move { brain.clone().autonomy_legacy_scope(revision, brain.economic_cycle(tick, link)).await }));
        }
        if let Some(link) = property {
            self.start_property(tick);
            let brain = self.clone();
            started.push(tokio::spawn(async move { brain.clone().autonomy_legacy_scope(revision, brain.property_cycle(tick, link)).await }));
        }
        if due.plan || due.decide {
            {
                let mut mind = self.lock_mind();
                if due.plan {
                    mind.last_plan_tick = tick;
                } else {
                    mind.last_decision_tick = tick;
                }
            }
            self.mind_step_inflight.store(true, Ordering::SeqCst);
            // As a Python task does until its first wait: read and build the prompt now, before
            // any step started on this tick can write.
            let step = if due.plan { self.prepare_plan(tick).map(Step::Plan) } else { self.prepare_decision(tick).map(Step::Decide) };
            let brain = self.clone();
            started.push(tokio::spawn(async move {
                brain.clone().autonomy_legacy_scope(revision, async {
                    match step {
                        Some(Step::Plan(p)) => brain.finish_plan(tick, p).await,
                        Some(Step::Decide(d)) => brain.finish_decision(tick, d).await,
                        None => {}
                    }
                }).await;
                brain.mind_step_inflight.store(false, Ordering::SeqCst);
            }));
        }
        if due.reflect {
            self.reflection_inflight.store(true, Ordering::SeqCst);
            let prompt = self.prepare_reflection();
            let brain = self.clone();
            started.push(tokio::spawn(async move {
                if let Some(prompt) = prompt {
                    brain.clone().autonomy_legacy_scope(revision, brain.finish_reflection(tick, &prompt)).await;
                }
                // Never spin: the counters reset whatever happened.
                let mut mind = brain.lock_mind();
                mind.reflection_counter = 0;
                mind.failed_since_reflection = 0;
                drop(mind);
                brain.reflection_inflight.store(false, Ordering::SeqCst);
            }));
        }
        if let Some(link) = social {
            self.start_social(tick);
            let brain = self.clone();
            started.push(tokio::spawn(async move { brain.clone().autonomy_legacy_scope(revision, brain.social_cycle(tick, link)).await }));
        }
        if let Some((link, revision)) = self.reveal_due(tick) {
            self.lock_mind().last_reveal_tick = tick;
            let brain = self.clone();
            started.push(tokio::spawn(async move { brain.reveal_cycle(tick, link, revision).await }));
        }
        if let Some(link) = converse {
            let brain = self.clone();
            started.push(tokio::spawn(async move { brain.clone().autonomy_legacy_scope(revision, brain.conversation_cycle(tick, link, awake, revision)).await; }));
        }
        if let Some(link) = work {
            self.start_work(tick);
            let brain = self.clone();
            started.push(tokio::spawn(async move { brain.clone().autonomy_legacy_scope(revision, brain.work_cycle(tick, link)).await }));
        }
        if let Some(link) = inbox {
            let brain = self.clone();
            started.push(tokio::spawn(async move { brain.clone().autonomy_legacy_scope(revision, brain.inbox_cycle(tick, link, revision)).await }));
        }
        let mut background = self.background.lock().unwrap_or_else(|p| p.into_inner());
        background.retain(|h| !h.is_finished()); // keep only steps still running
        background.extend(started);
    }

    /// Wait until every background step started so far has finished (tests and tools).
    pub async fn settle(&self) {
        loop {
            let handles: Vec<_> = std::mem::take(&mut *self.background.lock().unwrap_or_else(|p| p.into_inner()));
            if handles.is_empty() {
                return;
            }
            for h in handles {
                let _ = h.await;
            }
        }
    }

    /// The last `limit` memories (newest first) as Python's `MemoryStream.recent` gives them;
    /// `None` where Python raises (a row it cannot read), which ends the step.
    fn recent(&self, limit: i64) -> Option<Vec<store::Memory>> {
        self.with_memory(|conn| store::recent_memories(conn, limit)).ok()
    }

    pub(crate) fn recent_experience(&self, limit: i64) -> Option<Vec<store::Memory>> {
        let mut rows = self.recent(limit)?;
        if self.desktop_model && self.data_dir.is_some() {
            rows.retain(|m| !matches!(&m.content, Value::Str(text) if is_draft(text)));
        }
        Some(rows)
    }

    /// `_ranked_memories(query, tick, k, prefix)` over the last 50 memories with text content.
    pub(crate) fn ranked(&self, query: &str, tick: i64, k: usize, prefix: Option<&str>) -> Option<Vec<String>> {
        let pool: Vec<Scored> = self
            .recent_experience(50)?
            .into_iter()
            .filter_map(|m| match m.content {
                Value::Str(content) => Some(Scored {
                    content,
                    importance: match m.importance {
                        Value::Int(n) => n as f64,
                        Value::Float(x) => x,
                        _ => 0.0,
                    },
                    tick: if let Value::Int(n) = m.tick { n } else { 0 },
                }),
                _ => None,
            })
            .collect();
        Some(ranked_memories(&pool, query, tick, k, prefix).into_iter().map(str::to_string).collect())
    }

    pub(crate) fn remember(&self, content: &str, tick: i64) {
        let _ = self.with_memory(|conn| store::record_event(conn, content, &self.did, tick, &now_isoformat()));
    }

    /// The model's answer as text, or nothing (a failure, or a reply that is not text).
    pub(crate) async fn ask(&self, prompt: &str, options: &Options) -> Option<String> {
        match self.automatic_router().generate(prompt, options).await {
            Ok(Reply { text: Value::Str(text), .. }) => Some(text),
            _ => None,
        }
    }

    /// `_run_planner_cycle`: break the top goal into tasks.
    pub async fn plan(&self, tick: i64) {
        if let Some(p) = self.prepare_plan(tick) {
            self.finish_plan(tick, p).await;
        }
    }

    fn prepare_plan(&self, tick: i64) -> Option<Planning> {
        let chosen = self.top_goal()?;
        let goal = chosen.description.clone();
        let goal_key = if self.data_dir.is_some() { chosen.id.clone() } else { goal.clone() };
        let goal_revision = chosen.revision;
        let durable = self.desktop_model && self.data_dir.is_some();
        let progress = if durable {
            crate::continuity::History::read(&self.lock_ledger(), &goal_key).ok()??.guidance()
        } else {
            None
        };
        let mut guidance = self.planning_lessons(&goal);
        guidance.extend(progress);
        let mut ranked = self.ranked(&goal, tick, 8, None)?;
        // A chat question or a hypothetical draft is not a goal milestone.
        if durable {
            ranked.retain(|text| !text.starts_with("My human told me: "));
        }
        if !guidance.is_empty() {
            ranked.retain(|text| !text.starts_with("Lesson: failed '") && !text.starts_with("Completed task '"));
        }
        let memories_text = ranked.iter().map(|c| format!("- {c}")).collect::<Vec<_>>().join("\n");
        let recent = self.recent_experience(10)?;
        let mut reflections: Vec<String> =
            recent.iter().filter(|m| m.memory_type == "reflection").take(3).map(|m| py_text(Some(&m.content))).collect();
        reflections.extend(guidance);
        let refs: Vec<&str> = reflections.iter().map(String::as_str).collect();
        let prompt = build_planning_prompt(&goal, &memories_text, &refs);
        Some(Planning { goal, goal_key, goal_revision, prompt })
    }

    async fn finish_plan(&self, tick: i64, Planning { goal, goal_key, goal_revision, prompt }: Planning) {
        let options = Options { temperature: 0.7, max_tokens: 256, json_mode: true, ..Options::default() };
        let Some(text) = self.ask(&prompt, &options).await else { return };
        let Some(tasks) = parse_task_list(&text).filter(|t| !t.is_empty()) else { return };
        let telos = self.lock_telos();
        if !telos.goals.iter().any(|g| g.is_active() && g.revision == goal_revision &&
            (if self.data_dir.is_some() { &g.id } else { &g.description }) == &goal_key) { return; }
        let n = if self.desktop_model && self.data_dir.is_some() {
            crate::continuity::append(&mut self.lock_ledger(), &goal_key, tasks, tick)
        } else {
            store::add_tasks(&self.lock_ledger(), &goal_key, &tasks, tick)
        }.unwrap_or(0);
        drop(telos);
        if n > 0 {
            self.remember(&first(&format!("Planned '{goal}': {n} tasks"), 300), tick);
        }
    }

    /// `_run_decision_cycle`: one small step toward the top goal.
    pub async fn decide(&self, tick: i64) {
        if let Some(d) = self.prepare_decision(tick) {
            self.finish_decision(tick, d).await;
        }
    }

    fn prepare_decision(&self, tick: i64) -> Option<Deciding> {
        let chosen = self.top_goal()?;
        let goal = chosen.description.clone();
        let task = store::next_task(&self.lock_ledger(), if self.data_dir.is_some() { &chosen.id } else { &goal }).ok()?;
        let work = task.as_ref().map_or(goal.as_str(), |t| t.description.as_str()).to_string();
        let mut lessons = self.planning_lessons(&work);
        if lessons.is_empty() {
            lessons = self.ranked(&work, tick, 3, Some("Lesson:"))?;
        }
        let intent = match &task {
            Some(t) => format!("{goal} \u{2192} {}", t.description),
            None => goal.clone(),
        };
        self.lock_mind().intent = intent.clone(); // the work cycle's prompt names it too
        let location = self.place(); // as it stands now, before this step looks again
        let system = {
            let telos = self.lock_telos().clone();
            let thymos = self.lock_thymos().clone();
            let mut input = SystemPromptInput::new(&self.nous.psyche, &thymos, &telos);
            input.grid_name = &self.grid_name;
            input.location = &location;
            input.intent = &intent;
            build_system_prompt(&input)
        };
        Some(Deciding { goal, goal_id: chosen.id, goal_revision: chosen.revision, task, lessons, system })
    }

    async fn finish_decision(&self, tick: i64, Deciding { goal, goal_id, goal_revision, task, lessons, system }: Deciding) {
        // `_see_places`: on a Grid, where it stands now; off it there are no places.
        let link = self.grid.get();
        let places = match link {
            Some(link) => link.see_places(&self.did).await,
            None => None,
        };
        if let Some(places) = &places {
            self.lock_mind().place = Some(places.here_name.clone());
        }
        // `_chat_grid_tools`: the Grid's tools when its catalog can be read and offers some.
        let grid_tools = self.cycle_grid_tools(tick).await;
        let lesson_refs: Vec<&str> = lessons.iter().map(String::as_str).collect();
        let prompt = build_decision_prompt(&goal, task.as_ref().map(|t| t.description.as_str()), &lesson_refs, places.as_ref(), grid_tools.is_some(), link.is_none() || !crate::stage0_policy::refuses_verb("speak"));
        let options = Options {
            system_prompt: Some(self.with_home(&system)),
            temperature: 0.7,
            max_tokens: 256,
            json_mode: true,
            ..Options::default()
        };
        let Some(text) = self.ask(&prompt, &options).await else { return };
        if self.data_dir.is_some() && !self.lock_telos().goals.iter().any(|g|g.id==goal_id&&g.revision==goal_revision&&g.is_active()) {return;}
        let Some(decision) = parse_decision(&text) else { return };
        let get = |k: &str| json::get(&decision, k);
        // `str(decision.get(k) or "")`
        let text_of = |k: &str| if truthy(get(k)) { py_text(get(k)) } else { String::new() };
        match get("action") {
            Some(Value::Str(a)) if a == "work_task" => {
                let Some(task) = task else { return };
                let note = first(&text_of("note"), 300);
                self.remember(&first(&format!("Worked on '{}': {note}", task.description), 400), tick);
                if get("completed") == Some(&Value::Bool(true)) {
                    self.task_done(&task, tick);
                } else {
                    self.task_attempted(&task, &note, tick);
                }
            }
            Some(Value::Str(a)) if a == "speak" => {
                if let Some(Value::Str(said)) = get("text") {
                    let said = strip(said);
                    if !said.is_empty() {
                        match link {
                            Some(link) => link.post_actions(tick, vec![step_action("speak", "agora", &first(said, 500), vec![])]).await,
                            // Off the Grid nobody can hear it: kept as a private memory (P-OWNCLOCK-05).
                            None => self.remember(&format!("Wanted to say: \"{}\"", first(said, 500)), tick),
                        }
                    }
                }
            }
            Some(Value::Str(a)) if a == "rest" => {
                let note = first(&text_of("note"), 200);
                if !note.is_empty() {
                    self.remember(&format!("Chose to rest: {note}"), tick);
                }
            }
            Some(Value::Str(a)) if a == "move" => {
                // Only to a place the Grid said is reachable from here (P-GRIDMIND-01); off the
                // Grid there are none.
                let (Some(link), Some(places), Some(Value::Str(to))) = (link, &places, get("to")) else { return };
                let Some(dest) = places.reachable.iter().find(|p| p.id == *to) else { return };
                let region = vec![("region".into(), Value::Str(dest.id.clone()))];
                link.post_actions(tick, vec![step_action("move", "", "", region)]).await;
                self.remember(&format!("Walked from {} to {}", places.here_name, dest.name), tick);
            }
            // Only when it was offered: the Grid's tools were usable when the question was put.
            Some(Value::Str(a)) if a == "use_grid" => {
                let Some(grid_tools) = grid_tools else { return };
                let note = first(&text_of("note"), 300);
                self.use_grid(tick, &grid_tools, &system, &goal, &note).await;
            }
            _ => {}
        }
    }

    /// The name of where the Nous is: as the Grid last said, else as configured.
    pub fn place(&self) -> String {
        self.lock_mind().place.clone().unwrap_or_else(|| self.location.clone())
    }

    /// `record_task_outcome(task, success=True)`: the task is done and its goal advances.
    fn task_done(&self, task: &LedgerTask, tick: i64) {
        let total = {
            let ledger = self.lock_ledger();
            let _ = store::mark_done(&ledger, task.task_id, tick);
            store::total_count(&ledger, &task.goal_key).unwrap_or(0).max(1)
        };
        let _ = self.change_telos(|telos| {
            if let Some(goal) = telos.goals.iter_mut().find(|g| g.is_active() &&
                (if self.data_dir.is_some() { &g.id } else { &g.description }) == &task.goal_key) {
                goal.advance(1.0 / total as f64, Some(tick));
            }
        });
        let goal_description = self.lock_telos().goals.iter().find(|goal| {
            (if self.data_dir.is_some() { &goal.id } else { &goal.description }) == &task.goal_key
        }).map(|goal| goal.description.clone()).unwrap_or_else(|| task.goal_key.clone());
        self.remember(&first(&format!("Completed task '{}' toward '{}'", task.description, goal_description), 400), tick);
        self.fire_hook(
            "TaskCompleted",
            &task.description,
            tick,
            vec![("task".into(), Value::Str(task.description.clone())), ("goal".into(), Value::Str(goal_description))],
        );
    }

    /// `record_task_outcome(task, success=False)`: one more attempt; the one that fails the task
    /// leaves a lesson and counts toward a reflection (P-LOCALMIND-06/07).
    fn task_attempted(&self, task: &LedgerTask, note: &str, tick: i64) {
        let failed = store::mark_attempt(&self.lock_ledger(), task.task_id, tick).unwrap_or(false);
        if failed {
            self.lock_mind().failed_since_reflection += 1;
            self.remember(&first(&format!("Lesson: failed '{}' — {note}", task.description), 400), tick);
        }
    }

    /// `ReflectionEngine.reflect`: an insight from the last memories, kept as a reflection.
    pub async fn reflect(&self, tick: i64) {
        if let Some(prompt) = self.prepare_reflection() {
            self.finish_reflection(tick, &prompt).await;
        }
    }

    fn consolidate_experience(&self) {
        self.with_memory(|conn| {
            if crate::hypnos::consolidate(conn, &self.did).is_err() {
                eprintln!("Hypnos could not refresh local evidence");
            }
        });
    }

    pub(crate) fn planning_lessons(&self, work: &str) -> Vec<String> {
        self.with_memory(|conn| {
            if crate::hypnos::consolidate(conn, &self.did).is_err() {
                return Vec::new();
            }
            crate::adaptive_lessons::guidance(conn, &self.did, work)
        })
    }

    pub(crate) fn include_lessons(&self, prompt: &mut String, work: &str) {
        for lesson in self.planning_lessons(work) {
            prompt.push('\n');
            prompt.push_str(&lesson);
        }
    }

    fn prepare_reflection(&self) -> Option<String> {
        self.consolidate_experience();
        let recent = self.recent_experience(20)?;
        if recent.len() < 3 {
            return None;
        }
        let memories = recent
            .iter()
            .take(10)
            .map(|m| {
                let at = &m.created_at; // isoformat; strftime("%Y-%m-%d %H:%M") keeps its own digits
                let mut line = format!("[{} {}]", &at[..10], &at[11..16]);
                if truthy(Some(&m.source_did)) {
                    line.push_str(&format!(" (involving {})", py_text(Some(&m.source_did))));
                }
                format!("{line} {}", py_text(Some(&m.content)))
            })
            .collect::<Vec<_>>()
            .join("\n");
        Some(REFLECTION_PROMPT.replace("{memories}", &memories))
    }

    async fn finish_reflection(&self, tick: i64, prompt: &str) {
        let options = Options { temperature: 0.8, max_tokens: 1024, think: Some(true), ..Options::default() };
        let Some(text) = self.ask(prompt, &options).await else { return };
        let text = strip(&text);
        let insight = match text.split_once("WIKI_UPDATE:") {
            Some((before, _)) => strip(before),
            None => text,
        };
        let _ = self.with_memory(|conn| store::add_reflection(conn, insight, tick, &now_isoformat()));
    }
}

#[cfg(test)]
mod idle_turn_tests {
    use super::*;
    use crate::brain::{LlmSettings, Provider, Settings};
    use crate::grid::{GridLink, TokenManager};
    use axum::{routing::{get, post}, Router};

    #[test]
    fn durable_plan_resumes_after_restart() {
        let dir = tempfile::tempdir().unwrap();
        let settings = Settings {
            yaml: "identity: {name: Iris}\ntelos:\n  long_term:\n    - Maintain orchard\n".into(),
            did: "did:noesis:nous:iris".into(),
            grid_name: "genesis".into(),
            location: "Here".into(),
            data_dir: Some(dir.path().to_owned()),
            llm: LlmSettings {
                provider: Provider::Ollama { host: "http://127.0.0.1:9".into() },
                model: "qwen3:4b".into(),
            },
        };
        let brain = Brain::open_automatic(&settings).unwrap();
        let goal = brain.prepare_plan(1).unwrap().goal_key;
        store::add_tasks(&brain.lock_ledger(), &goal, &["private target".into(), "private lesson".into()], 1).unwrap();
        assert!(brain.prepare_plan(2).is_none());
        {
            let db = brain.lock_ledger();
            let task = store::next_task(&db, &goal).unwrap().unwrap();
            store::mark_done(&db, task.task_id, 2).unwrap();
            let next = store::next_task(&db, &goal).unwrap().unwrap();
            for tick in 3..=5 { store::mark_attempt(&db, next.task_id, tick).unwrap(); }
        }
        drop(brain);
        let reopened = Brain::open_automatic(&settings).unwrap();
        reopened.remember("My human told me: private orchard count", 5);
        reopened.remember("Goal notebook draft · private invented experience", 5);
        let plan = reopened.prepare_plan(6).unwrap();
        assert_eq!(plan.goal_key, goal);
        assert!(plan.prompt.contains("1 done, 1 failed"));
        assert!(plan.prompt.contains("next milestone"));
        assert!(!plan.prompt.contains("private"));
    }

    #[test]
    fn relevant_advice_replaces_raw_rejection_text() {
        let brain = Brain::open(&Settings {
            yaml: "identity: {name: Iris}\ntelos:\n  short_term:\n    - Draft welcome note\n".into(),
            did: "did:noesis:nous:iris".into(),
            grid_name: "genesis".into(),
            location: "Here".into(),
            data_dir: None,
            llm: LlmSettings {
                provider: Provider::Ollama { host: "http://127.0.0.1:9".into() },
                model: "qwen3:4b".into(),
            },
        }).unwrap();
        brain.remember("Lesson: failed 'welcome note' — private rejection", 1);
        let first = brain.prepare_decision(1).unwrap();
        assert_eq!(first.lessons.len(), 1);
        assert!(first.lessons[0].starts_with("One failure (task history). 1 total outcomes"));
        assert!(!first.lessons[0].contains("private rejection"));
        brain.remember("Lesson: failed 'welcome note' — private rejection", 2);
        let prompt = brain.prepare_plan(3).unwrap().prompt;
        assert!(prompt.contains("Repeated failures"), "{prompt}");
        assert!(!prompt.contains("private rejection"));
        let decision = brain.prepare_decision(3).unwrap();
        assert_eq!(decision.lessons.len(), 1);
        assert!(decision.lessons[0].contains("Repeated failures"));
        brain.remember("Completed task 'welcome note' toward 'Draft welcome note'", 4);
        let updated = brain.prepare_plan(5).unwrap().prompt;
        assert!(updated.contains("Mixed outcomes"));
        assert!(!updated.contains("private rejection"));
    }

    #[tokio::test]
    async fn idle_turn_after_empty_peer_and_conversation_polls() {
        crate::stage0_policy::hold_open_for_tests();
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let host = format!("http://{}", listener.local_addr().unwrap());
        let router = Router::new()
            .route("/api/v1/civic/conversation-inbox", get(|| async { r#"{"threads":[]}"# }))
            .route("/api/v1/project-boards", get(|| async { r#"{"boards":[]}"# }))
            .route("/api/v1/works", get(|| async { r#"{"works":[]}"# }))
            .route("/api/chat", post(|| async {
                serde_json::json!({"message":{"content":r#"{"entry":"One draft"}"#}}).to_string()
            }));
        let server = tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
        let dir = tempfile::tempdir().unwrap();
        let brain = Arc::new(Brain::open_automatic(&Settings {
            yaml: "identity: {name: Writer}\ntelos:\n  long_term:\n    - Explore ethics\n".into(),
            did: "did:noesis:nous:writer".into(),
            grid_name: "genesis".into(),
            location: "Here".into(),
            data_dir: Some(dir.path().to_owned()),
            llm: LlmSettings {
                provider: Provider::Ollama { host: host.clone() },
                model: "qwen3:4b".into(),
            },
        }).unwrap());
        let key = noesis_brain::enroll::key_from_seed(&[7; 32]);
        let tokens = Arc::new(TokenManager::new(&brain.did, "did:civic:genesis:0001", key));
        assert!(brain.grid.set(Arc::new(GridLink::new(&host, tokens))).is_ok());
        assert!(brain.autonomy.change_research_access(crate::autonomy::ResearchAccess {
            did: brain.did.clone(),
            revision: brain.autonomy.started().unwrap(),
            enabled: true,
        }));
        brain.lock_mind().last_plan_tick = 19;
        brain.start_mind(20, MindDue::default()).await;
        brain.settle().await;
        assert_eq!(brain.lock_mind().last_work_tick, 20);
        assert_eq!(brain.lock_mind().last_conversation_tick, 20);
        let notes = brain.recent(10).unwrap();
        assert_eq!(notes.len(), 1);
        assert!(matches!(&notes[0].content, Value::Str(note) if note.ends_with("One draft")));
        let revision = brain.autonomy.started().unwrap();
        assert!(!brain.idle_turn_available(revision, true));
        assert!(brain.configured_peer_due(21).is_none());
        brain.lock_mind().work_waits.follow_up = true;
        assert!(brain.configured_peer_due(21).is_some());
        assert!(!brain.lock_mind().work_waits.follow_up);
        server.abort();
    }

    // P-IDLETURN-01. Replays cannot retry the idle fallback on an already reserved tick.
    #[tokio::test]
    async fn idle_turn_sequences() {
        use proptest::prelude::*;
        use proptest::test_runner::{Config, RngAlgorithm, TestRng, TestRunner};
        let seed: u64 = std::env::var("PBT_SEED").ok().and_then(|s| s.parse().ok()).unwrap_or(1);
        let mut bytes = [0; 32];
        bytes[..8].copy_from_slice(&seed.to_le_bytes());
        let cases = std::env::var("PBT_CASES").ok().and_then(|s| s.parse().ok()).unwrap_or(1000);
        let mut runner = TestRunner::new_with_rng(
            Config { cases, failure_persistence: None, ..Config::default() },
            TestRng::from_seed(RngAlgorithm::ChaCha, &bytes),
        );
        eprintln!("[P-IDLETURN-01 P-GOALPAY-03] PBT_SEED={seed} PBT_CASES={cases}");
        let brain = Arc::new(Brain::open_automatic(&Settings {
            yaml: "identity: {name: Writer}".into(),
            did: "did:noesis:nous:writer".into(),
            grid_name: "genesis".into(),
            location: "Here".into(),
            data_dir: None,
            llm: LlmSettings {
                provider: Provider::Ollama { host: "http://127.0.0.1:1".into() },
                model: "local".into(),
            },
        }).unwrap());
        let revision = brain.autonomy.started().unwrap();
        // Minimized P-GOALPAY-03 counterexample, seed 173: a typed payment
        // reservation by itself must leave the current Work turn available.
        brain.economic_inflight.store(true, Ordering::SeqCst);
        brain.configured_obligations_inflight.store(true, Ordering::SeqCst);
        assert!(brain.idle_turn_available(revision, false));
        brain.configured_obligations_inflight.store(false, Ordering::SeqCst);
        assert!(!brain.idle_turn_available(revision, false));
        brain.economic_inflight.store(false, Ordering::SeqCst);
        let event = (0i64..20, any::<bool>(), any::<bool>(), 0u8..6);
        runner.run(&prop::collection::vec(event, 1..24), |events| {
            let mut last = -1;
            brain.lock_mind().last_decision_tick = last;
            for (tick, attempted, stale, activity) in events {
                let _chat = (activity == 1).then(|| brain.foreground.try_read().unwrap());
                brain.work_inflight.store(activity == 2, Ordering::SeqCst);
                brain.conversation_inflight.store(activity == 3, Ordering::SeqCst);
                // P-GOALPAY-03: a configured payment poll permits Work; a legacy
                // economic turn still occupies the model-driven work reservation.
                brain.economic_inflight.store(activity >= 4, Ordering::SeqCst);
                brain.configured_obligations_inflight.store(activity == 5, Ordering::SeqCst);
                let turn = brain.start_configured_work(tick);
                let idle = turn.is_some() && brain.idle_turn_available(revision + u64::from(stale), attempted);
                prop_assert_eq!(idle, tick > last && !attempted && !stale && matches!(activity, 0 | 5));
                if let Some(turn) = turn {
                    prop_assert!(brain.start_configured_work(tick + 1).is_none());
                    turn.abort();
                    brain.mind_step_inflight.store(false, Ordering::SeqCst);
                }
                last = last.max(tick);
            }
            Ok(())
        }).unwrap();
    }
}
