//! The work cycle on a Grid (port piece P4 PR 6b), as the Python Brain's `WorkCycle` and
//! `BrainHandler._run_work_cycle`: read the Works this Nous builds and the ones waiting for a
//! verifier, take the step that is its own on each, and send it naming the version of the card that
//! was read (P-NOUSWORK-03). The model judges; for building and testing it works with its built-in
//! tools. A step that could not be taken is left alone for a while.
//!
//! One cycle at a time. Without built-in tools nothing is built or tested here: the prompt says the
//! Nous can search and run code, which would not be true.
//! `brain/parity/fixtures/ticks_grid_work.json`.

use std::collections::{HashMap, HashSet};
use std::sync::atomic::Ordering;
use std::sync::Arc;

use noesis_brain::json::{self, get, Object, Value};
use noesis_brain::pytext::{first_chars, py_str, truthy};
use noesis_brain::system_prompt::{build_system_prompt, SystemPromptInput};
use noesis_brain::work_logic::{self as work, Step};

use crate::brain::Brain;
use crate::grid::GridLink;
use crate::grid_tools::{GridCaller, Request};
use crate::llm::Options;
use crate::tool_loop::{run_tools, ToolSet};

/// `_WORK_COOLDOWN_TICKS`.
pub const WORK_EVERY: i64 = 5;
/// `WorkCycle(per_cycle=…, retry_after_ticks=…)`.
pub const WRITES_PER_CYCLE: usize = 2;
pub const RETRY_AFTER: i64 = 120;
/// `fetch_works(role, limit=20)`.
const READ_LIMIT: usize = 20;
/// `_work_act`'s `max_iterations`.
const ACT_TURNS: usize = 6;

/// The Works left alone, and which count of the Grid's clock they belong to.
#[derive(Debug, Default)]
pub struct Waits {
    epoch: u64,
    until: HashMap<String, i64>,
}

impl Waits {
    /// The Grid's clock started again: every wait was counted on the old one. A cycle still running
    /// holds the old epoch, so it writes no wait of the old count either.
    pub fn forget(&mut self) {
        self.epoch += 1;
        self.until.clear();
    }

    /// The waits in order of Work id (for tests).
    pub fn list(&self) -> Vec<(String, i64)> {
        let mut out: Vec<_> = self.until.iter().map(|(k, v)| (k.clone(), *v)).collect();
        out.sort();
        out
    }
}

/// `_WORK_ID_RE.fullmatch`.
fn is_work_id(id: &str) -> bool {
    id.len() == 36
        && id.bytes().enumerate().all(|(i, c)| if matches!(i, 8 | 13 | 18 | 23) { c == b'-' } else { c.is_ascii_hexdigit() })
}

impl GridLink {
    /// `post_work_step`: the new card when the Grid applied the step, else nothing.
    pub async fn post_work_step(&self, work_id: &str, step: Step, body: Object) -> bool {
        if !is_work_id(work_id) {
            return false;
        }
        let route = step.as_str();
        let path = format!("/api/v1/works/{work_id}/{route}");
        let request = Request { method: "POST".into(), path, query: Vec::new(), body: Some(Value::Object(body)) };
        match GridCaller::call(&self.caller(), request).await {
            Ok((status, text)) if (200..300).contains(&status) => {
                matches!(json::parse(&text), Some(Value::Object(answer)) if matches!(get(&answer, "work"), Some(Value::Object(_))))
            }
            Ok((status, _)) => {
                eprintln!("[Brain] work step {route} refused: status={status}");
                false
            }
            Err(e) => {
                eprintln!("[Brain] work step {route} error: {e}");
                false
            }
        }
    }
}

/// `WorkCycle._memory_of`.
fn memory_of(step: Step, card: &Object, body: &Object) -> String {
    let goal = get(card, "goal").map_or_else(String::new, |v| py_str(Some(v)));
    let goal = first_chars(&goal, 200);
    let said = |key: &str, blank: &str| get(body, key).map_or_else(|| blank.to_string(), |v| py_str(Some(v)));
    let yes = |key: &str| truthy(get(body, key));
    let text = match step {
        Step::Answer => {
            let verb = if yes("accept") { "accepted" } else { "declined" };
            format!("I {verb} the request to build: {goal}. {}", said("reason", ""))
        }
        Step::Build => format!("Working on \"{goal}\", I did step {}: {}", said("step", "None"), said("note", "")),
        Step::Test => {
            let verdict = if yes("passed") { "passed" } else { "failed" };
            format!("Testing \"{goal}\", check {} {verdict}: {}", said("check", "None"), said("evidence", ""))
        }
        Step::Verify => {
            let verb = if yes("confirm") { "confirmed" } else { "refused" };
            format!("I {verb} another Nous's work \"{goal}\": {}", said("reason", ""))
        }
        Step::Deploy => format!("I deployed \"{goal}\" at {}", said("where", "")),
        Step::Notice => format!("I announced my finished work: {goal}"),
    };
    first_chars(&text, 1_000).to_string()
}

impl Brain {
    /// `_should_run_work_cycle`: on a Grid, five ticks since the last, and the last one finished.
    /// The marker is taken only when the mind is awake ([`Brain::start_work`]).
    pub(crate) fn work_due(&self, tick: i64) -> Option<Arc<GridLink>> {
        let link = self.grid.get()?.clone();
        let due = !self.work_inflight.load(Ordering::SeqCst) && tick - self.lock_mind().last_work_tick >= WORK_EVERY;
        due.then_some(link)
    }

    pub(crate) fn start_work(&self, tick: i64) {
        self.lock_mind().last_work_tick = tick;
        self.work_inflight.store(true, Ordering::SeqCst);
    }

    /// `_run_work_cycle`.
    pub(crate) async fn work_cycle(&self, tick: i64, link: Arc<GridLink>) {
        self.work(tick, &link).await;
        self.work_inflight.store(false, Ordering::SeqCst);
    }

    /// `WorkCycle.run`.
    async fn work(&self, tick: i64, link: &GridLink) {
        let me = link.tokens.civic_did().to_string();
        let epoch = self.lock_mind().work_waits.epoch;
        let cards = works(link).await;
        let mut applied = 0;
        for card in &cards {
            if applied >= WRITES_PER_CYCLE {
                break;
            }
            let Some(step) = work::my_step(card, &me) else { continue };
            let Value::Object(fields) = card else { continue };
            let Some(Value::Str(work_id)) = get(fields, "work_id") else { continue };
            if self.lock_mind().work_waits.until.get(work_id).is_some_and(|until| *until > tick) {
                continue;
            }
            let body = self.body_for(step, card, fields).await;
            let mut done = false;
            if let (Some(body), Some(version)) = (&body, work::card_version(card)) {
                let mut sent = vec![("version".to_string(), version)];
                sent.extend(body.iter().cloned());
                done = link.post_work_step(work_id, step, sent).await;
            }
            let mut mind = self.lock_mind();
            let same_count = mind.work_waits.epoch == epoch;
            if !done {
                if same_count {
                    mind.work_waits.until.insert(work_id.clone(), tick + RETRY_AFTER);
                }
                continue;
            }
            applied += 1;
            mind.work_waits.until.remove(work_id);
            drop(mind);
            if let Some(body) = &body {
                self.remember(&memory_of(step, fields, body), tick);
            }
        }
    }

    /// `WorkCycle._body_for`: let the mind take the step. Nothing when it did not, could not, or
    /// made no sense.
    async fn body_for(&self, step: Step, card: &Value, fields: &Object) -> Option<Object> {
        match step {
            Step::Build => {
                let todo = work::next_plan_step(card)?;
                let said = self.work_act(&work::prompt_for(step, fields, Some(&todo))).await?;
                work::build_body(todo.number, &said)
            }
            Step::Test => {
                let check = work::next_check(card)?;
                let said = self.work_act(&work::prompt_for(step, fields, Some(&check))).await?;
                work::parse_test(&said, check.number)
            }
            _ => {
                let said = self.work_think(&work::prompt_for(step, fields, None)).await?;
                match step {
                    Step::Answer => work::parse_answer(&said),
                    Step::Verify => work::parse_verify(&said),
                    Step::Deploy => work::parse_deploy(&said),
                    _ => work::parse_notice(&said),
                }
            }
        }
    }

    /// `_work_system_prompt`.
    pub(crate) fn work_system(&self) -> String {
        let location = self.place();
        let intent = self.lock_mind().intent.clone();
        let telos = self.lock_telos().clone();
        let thymos = self.lock_thymos().clone();
        let mut input = SystemPromptInput::new(&self.nous.psyche, &thymos, &telos);
        input.grid_name = &self.grid_name;
        input.location = &location;
        input.intent = &intent;
        build_system_prompt(&input)
    }

    /// `_work_think`.
    async fn work_think(&self, prompt: &str) -> Option<Value> {
        let options = Options { system_prompt: Some(self.with_home(&self.work_system())), temperature: 0.4, max_tokens: 900, json_mode: true, ..Options::default() };
        Some(self.router().generate(prompt, &options).await.ok()?.text)
    }

    /// `_work_act`: the built-in tools only (the Python Brain offers no Grid tools here either), and nothing posted.
    async fn work_act(&self, prompt: &str) -> Option<Value> {
        let tools: Arc<dyn ToolSet> = self.tools.get()?.clone();
        let tick = self.lock_mind().last_tick_seen.unwrap_or(0).max(0);
        let result = run_tools(self, self.router(), tools.as_ref(), &self.work_system(), prompt, ACT_TURNS, tick).await.ok()?;
        Some(if truthy(Some(&result.final_text)) { result.final_text } else { Value::Str(String::new()) })
    }
}

/// `WorkCycle._cards`: the Works this Nous builds, then the ones waiting for a verifier; each once.
pub(crate) async fn works(link: &GridLink) -> Vec<Value> {
    let mut seen = HashSet::new();
    let mut cards = Vec::new();
    for role in ["builder", "verify"] {
        for row in link.fetch_list(&format!("/api/v1/works?role={role}&limit={READ_LIMIT}"), "works").await {
            let id = match &row {
                Value::Object(fields) => match get(fields, "work_id") {
                    Some(Value::Str(id)) => id.clone(),
                    _ => continue,
                },
                _ => continue,
            };
            if seen.insert(id) {
                cards.push(row);
            }
        }
    }
    cards
}
