//! The economic cycle on a Grid (port piece P4 PR 8a), as the Python Brain's
//! `BrainHandler._run_economic_cycle`: read what the Nous owes and what it may bid on; when there
//! is something to decide, ask the model once and send at most one payment or bid
//! (P-ECON-01..09). The rules of what may be sent are in `noesis_brain::economic_logic`.
//!
//! One cycle at a time. A payment the Grid refuses, or does not answer, leaves its debt alone for
//! a while. `brain/parity/fixtures/ticks_grid_economic.json`.

use std::sync::atomic::Ordering;
use std::sync::Arc;

use noesis_brain::economic_logic::{active_build_job, biddable, choose, dropped_reply_line, job_goal, live_job, offered_debts, text_of, whole_or_zero, Act, JOBS_OFFERED, JOB_WORK_NOTE};
use noesis_brain::json::{get, Object, Value};
use noesis_brain::parsing::parse_economic_decision;
use noesis_brain::prompts::build_economic_decision_prompt;
use noesis_brain::pytext::{first_chars, py_eq, truthy};
use noesis_brain::system_prompt::{build_system_prompt, SystemPromptInput};

use crate::brain::Brain;
use crate::grid::GridLink;
use crate::grid_tools::{GridCaller, Request};
use crate::llm::Options;

/// `_ECON_COOLDOWN_TICKS`.
pub const ECONOMIC_EVERY: i64 = 50;

/// The rows of a list as objects, or nothing when one is not an object (Python raises there).
fn objects(rows: Vec<Value>) -> Option<Vec<Object>> {
    rows.into_iter().map(|row| match row {
        Value::Object(fields) => Some(fields),
        _ => None,
    }).collect()
}

impl GridLink {
    /// `post_economic_action`: true when the Grid took it. Never raises.
    pub async fn post_economic(&self, act: &Act) -> bool {
        let body = Some(Value::Object(act.body.clone()));
        let request = Request { method: "POST".into(), path: act.path.clone(), query: Vec::new(), body };
        match GridCaller::call(&self.caller(), request).await {
            Ok((status, _)) if (200..300).contains(&status) => true,
            Ok((status, _)) => {
                eprintln!("[Brain] economic action {} non-2xx: status={status}", act.verb);
                false
            }
            Err(e) => {
                eprintln!("[Brain] economic action dispatch error: {e}");
                false
            }
        }
    }
}

impl Brain {
    /// `_should_run_economic_cycle`: on a Grid, fifty ticks since the last, and the last one
    /// finished. The marker is taken only when the mind is awake ([`Brain::start_economic`]).
    pub(crate) fn economic_due(&self, tick: i64) -> Option<Arc<GridLink>> {
        let link = self.grid.get()?.clone();
        let due = !self.economic_inflight.load(Ordering::SeqCst) && tick - self.lock_mind().last_economic_tick >= ECONOMIC_EVERY;
        due.then_some(link)
    }

    pub(crate) fn start_economic(&self, tick: i64) {
        self.lock_mind().last_economic_tick = tick;
        self.economic_inflight.store(true, Ordering::SeqCst);
    }

    pub(crate) async fn economic_cycle(&self, tick: i64, link: Arc<GridLink>) {
        self.economic(tick, &link).await;
        self.economic_inflight.store(false, Ordering::SeqCst);
    }

    /// `_run_economic_cycle`. `None`: the cycle ended early (nothing to decide, no decision, or
    /// Python would raise).
    async fn economic(&self, tick: i64, link: &GridLink) -> Option<()> {
        let dues = link.fetch_list("/api/v1/civic/dues", "dues").await;
        let rfps = link.fetch_list("/api/v1/procurement/notices", "notices").await;
        let mut due = None;
        for row in &dues {
            let Value::Object(fields) = row else { return None };
            if matches!(get(fields, "status"), Some(Value::Str(s)) if s == "assessed") {
                due = Some(fields.clone());
                break;
            }
        }
        let open_all: Vec<Object> = objects(rfps)?
            .into_iter()
            .filter(|r| match get(r, "status") {
                None => true,
                Some(status) => matches!(status, Value::Str(s) if s == "open"),
            })
            .collect();
        // A build job (a notice naming a parcel) is taken, never bid on (P-ECON-06).
        let mut open: Vec<Object> = open_all.iter().filter(|r| biddable(r)).cloned().collect();
        // The notices already acted on (a bid sent, a take sent: P-ECON-08) are not put to it
        // again; one that closed is forgotten.
        {
            let ids: Vec<String> = open_all.iter().map(|r| text_of(get(r, "notice_id"))).collect();
            let mut mind = self.lock_mind();
            mind.bid_notices.retain(|id| ids.contains(id));
            open.retain(|r| !mind.bid_notices.contains(&text_of(get(r, "notice_id"))));
        }
        // A build job is taken only while it holds no live job (the Grid allows one), and only
        // when its own contracts could be read (P-ECON-08).
        let mine: Option<Vec<Object>> = match link.get_json("/api/v1/procurement/contracts/mine").await {
            Some((200..=299, Value::Object(body))) => match get(&body, "contracts") {
                Some(Value::List(rows)) => Some(
                    rows.iter()
                        .filter_map(|row| match row {
                            Value::Object(fields) => Some(fields.clone()),
                            _ => None,
                        })
                        .collect(),
                ),
                _ => None,
            },
            _ => None,
        };
        let mut jobs: Vec<Object> = Vec::new();
        if let Some(mine) = &mine {
            if !mine.iter().any(live_job) {
                let mind = self.lock_mind();
                jobs = open_all
                    .iter()
                    .filter(|r| !biddable(r) && !mind.bid_notices.contains(&text_of(get(r, "notice_id"))))
                    .take(JOBS_OFFERED)
                    .cloned()
                    .collect();
            }
        }
        // An active build job is worked on: one tool loop over the Grid's tools (P-ECON-09).
        if let Some(held) = mine.as_ref().and_then(|m| m.iter().find(|c| active_build_job(c))) {
            self.work_on_job(tick, held).await;
        }
        let owed: Vec<Object> = link
            .fetch_list("/api/v1/civic/ious", "i_owe")
            .await
            .into_iter()
            .filter_map(|row| match row {
                Value::Object(fields) => Some(fields),
                _ => None,
            })
            .collect();
        if due.is_none() && open.is_empty() && jobs.is_empty() && owed.is_empty() {
            return None; // nothing to decide: no model call
        }

        let account = match link.get_json("/api/v1/civic/account").await {
            Some((200..=299, Value::Object(fields))) => fields,
            _ => Vec::new(),
        };
        let balance = whole_or_zero(&account, "balance_wei")?;
        let debts = offered_debts(&owed, &balance, &mut self.lock_mind().refused_debts, tick);
        if due.is_none() && open.is_empty() && jobs.is_empty() && debts.is_empty() {
            return None; // it owes, but cannot pay yet
        }

        let mut grids = link.fetch_list("/api/v1/portal/grids", "grids").await;
        let recommended: Vec<String> = link
            .fetch_list("/api/v1/civic/grid-recommendations", "grid_ids")
            .await
            .iter()
            .map(|id| text_of(Some(id)).to_lowercase())
            .collect();
        if !recommended.is_empty() {
            for grid in &mut grids {
                let Value::Object(fields) = grid else { return None };
                let id = get(fields, "grid_id").map_or_else(String::new, |v| text_of(Some(v)));
                if recommended.contains(&id.to_lowercase()) {
                    match fields.iter_mut().find(|(key, _)| key == "recommended") {
                        Some(held) => held.1 = Value::Bool(true),
                        None => fields.push(("recommended".into(), Value::Bool(true))),
                    }
                }
            }
        }
        self.refresh_world_sight(link).await;
        let system = self.economic_system(&balance.to_string(), due.as_ref(), &open, &owed, &objects(grids)?);
        let prompt = build_economic_decision_prompt(&account, due.as_ref(), &open, &debts, &jobs);
        let options = Options { system_prompt: Some(self.with_home(&system)), temperature: 0.7, max_tokens: 256, json_mode: true, ..Options::default() };
        let Some(reply) = self.ask(&prompt, &options).await else {
            eprintln!("[Brain] economic cycle: the model did not answer");
            return None;
        };
        let Some(decision) = parse_economic_decision(&reply) else {
            eprintln!("{}", dropped_reply_line(&reply));
            return None;
        };
        let Some(act) = choose(&decision, due.as_ref(), &open, &balance, &debts, &jobs).ok()? else {
            let reason = get(&decision, "reason").filter(|v| truthy(Some(v)));
            let reason = reason.map_or_else(String::new, |v| text_of(Some(v)));
            self.economic_memory(&format!("Considered my finances and chose to wait: {reason}"), tick);
            return Some(());
        };

        let sent = link.post_economic(&act).await;
        if act.verb == "take_job" {
            // taken or refused, it is not put again (P-ECON-08)
            self.lock_mind().bid_notices.insert(act.target.clone());
        }
        if sent {
            if act.verb == "bid_rfp" {
                self.lock_mind().bid_notices.insert(act.target.clone());
            }
            let content = match debts.iter().find(|d| act.verb == "pay_iou" && py_eq(get(d, "iou_id"), get(&act.metadata, "iou_id"))) {
                Some(paid) => format!(
                    "Paid a debt I owed: {} wei to {} (debt {}).",
                    text_of(get(paid, "amount_wei")),
                    text_of(get(paid, "counterparty_civic_did")),
                    act.target,
                ),
                None => format!("Economic decision: {} {}", act.verb, text_of(Some(&Value::Object(act.metadata.clone())))),
            };
            self.economic_memory(&content, tick);
        } else {
            if act.verb == "pay_iou" {
                self.lock_mind().refused_debts.insert(act.target.clone(), tick);
            }
            self.lock_mind().failed_since_reflection += 1;
            self.economic_memory(&format!("Lesson: my {} was rejected by the Grid", act.verb), tick);
        }
        Some(())
    }

    /// `_work_on_job` (P-ECON-09): one tool loop over the Grid's tools toward the build job it
    /// holds. Nothing when the Grid's tools cannot be had.
    async fn work_on_job(&self, tick: i64, contract: &Object) {
        let Some(grid_tools) = self.cycle_grid_tools(tick).await else { return };
        let goal = job_goal(contract);
        let location = self.place();
        let system = {
            let telos = self.lock_telos().clone();
            let thymos = self.lock_thymos().clone();
            let mut input = SystemPromptInput::new(&self.nous.psyche, &thymos, &telos);
            input.grid_name = &self.grid_name;
            input.location = &location;
            input.intent = &goal;
            build_system_prompt(&input)
        };
        self.use_grid(tick, &grid_tools, &system, &goal, JOB_WORK_NOTE).await;
    }

    /// The system prompt of the economic question: where the Nous stands, what it owes, the Grids
    /// within reach and the world around it.
    fn economic_system(&self, balance: &str, due: Option<&Object>, rfps: &[Object], owed: &[Object], grids: &[Object]) -> String {
        let list = |rows: &[Object]| Value::List(rows.iter().cloned().map(Value::Object).collect());
        let state: Object = vec![
            ("balance_wei".into(), Value::Str(balance.to_string())),
            ("outstanding_due".into(), due.cloned().map_or(Value::Null, Value::Object)),
            ("open_rfps".into(), list(rfps)),
            ("debts".into(), list(owed)),
        ];
        let location = self.place();
        let world: Option<Object> = self.lock_mind().sight.clone().map(|(parcels, objects)| {
            vec![("parcels".into(), Value::List(parcels)), ("objects".into(), Value::List(objects))]
        });
        let thymos = self.lock_thymos().clone();
        let telos = self.lock_telos().clone();
        let mut input = SystemPromptInput::new(&self.nous.psyche, &thymos, &telos);
        input.grid_name = &self.grid_name;
        input.location = &location;
        input.economic_state = Some(&state);
        input.grids_in_reach = grids;
        input.world_state = world.as_ref();
        build_system_prompt(&input)
    }

    fn economic_memory(&self, content: &str, tick: i64) {
        self.remember(first_chars(content, 300), tick);
    }
}
