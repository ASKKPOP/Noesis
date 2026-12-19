//! Versioned peer work for a bounded, inspectable Grid-only task.
use std::{sync::atomic::Ordering, sync::Arc};

use noesis_brain::{
    json::{self, get, Value},
    work_logic::{self, Step},
};

use crate::work::works;

mod invitations;
use crate::{brain::Brain, grid::GridLink};
pub(crate) use invitations::is_peer_goal;

const GOAL: &str = "Check the Grid clock";
const CHECK: &str = "Record the observed Grid tick";
const CLOCK: &str = "/api/v1/grid/clock";
const NOTE: &str = "Read the Grid clock at its authenticated endpoint.";

pub(crate) fn is_clock_work_goal(goal: &str) -> bool {
    goal == GOAL || invitations::title_epoch(goal).is_some()
}

fn text(value: &str) -> Value {
    Value::Str(value.into())
}

fn reading(fields: &noesis_brain::json::Object) -> Option<i64> {
    match get(fields, "tick") {
        Some(Value::Int(n)) if *n >= 0 => Some(*n),
        _ => None,
    }
}

async fn read_clock(link: &GridLink, expected_epoch: Option<i64>) -> Option<i64> {
    let (200, Value::Object(fields)) = link.get_json(CLOCK).await? else {
        return None;
    };
    if expected_epoch.is_some_and(|epoch| get(&fields, "epoch") != Some(&Value::Int(epoch))) {
        return None;
    }
    reading(&fields)
}

impl Brain {
    pub(crate) fn start_configured_peer_work(
        self: &Arc<Self>,
        tick: i64,
    ) -> Option<tokio::task::JoinHandle<()>> {
        let revision = self.autonomy.planning()?;
        if self.autonomy.current(revision) {
            return None; // Automatic polls belong to the single reserved mind turn.
        }
        let link = self.configured_peer_due(tick)?;
        let brain = self.clone();
        Some(tokio::spawn(async move {
            brain.poll_configured_peer(&link, tick, revision).await;
        }))
    }

    pub(crate) fn configured_peer_due(&self, tick: i64) -> Option<Arc<GridLink>> {
        let link = self.grid.get()?.clone();
        let mut mind = self.lock_mind();
        if (!mind.work_waits.follow_up && tick.saturating_sub(mind.last_work_tick) < 20)
            || self.work_inflight.swap(true, Ordering::SeqCst)
        {
            return None;
        }
        mind.last_work_tick = tick;
        mind.work_waits.follow_up = false;
        Some(link)
    }

    pub(crate) async fn poll_configured_peer(&self, link: &GridLink, tick: i64, revision: u64) -> bool {
        let attempted = self.configured_peer_step(link, tick, revision).await;
        self.work_inflight.store(false, Ordering::SeqCst);
        attempted
    }

    async fn configured_peer_step(&self, link: &GridLink, tick: i64, revision: u64) -> bool {
        if self.autonomy.current(revision) && self.configured_joined_work(tick, link, revision).await {
            return true;
        }
        let progressed = self.configured_invitation_step(link, tick, revision).await;
        if progressed || self.autonomy.orders_mode() {
            return progressed;
        }
        for card in works(link).await {
            let Value::Object(fields) = &card else {
                continue;
            };
            let Some(Value::Str(goal)) = get(fields, "goal") else {
                continue;
            };
            let expected_epoch = invitations::title_epoch(goal);
            if goal != GOAL && expected_epoch.is_none() {
                continue;
            }
            let Some(step) = work_logic::my_step(&card, link.tokens.civic_did()) else {
                continue;
            };
            let Some(Value::Str(id)) = get(fields, "work_id") else {
                continue;
            };
            let Some(version) = work_logic::card_version(&card) else {
                continue;
            };
            let Some(mut body) = peer_body(link, fields, step, expected_epoch).await else {
                continue;
            };
            body.push(("version".into(), version));
            let Some(encoded) = json::dumps_compact(&Value::Object(body.clone())) else {
                continue;
            };
            let fingerprint = format!("work:{id}:{}:{encoded}", step.as_str());
            let summary = format!("{} on Work Card {id}. Payload {}", step.as_str(), encoded);
            if !self
                .autonomy
                .authorize(revision, tick, &fingerprint, &summary)
                || !self.autonomy.planning_current(revision)
            {
                continue;
            }
            let Some(caller) = crate::work::joined_caller(link) else { return true };
            if crate::work::post_independent_work(&caller, id, step.as_str(), body, || {
                self.autonomy.planning_current(revision)
                    && self.grid.get().is_some_and(|joined| std::ptr::eq(joined.as_ref(), link))
            }).await {
                self.remember(
                    &format!("Grid acknowledged {} on Work Card {id}.", step.as_str()),
                    tick,
                );
            }
            return true;
        }
        false
    }
}

async fn peer_body(
    link: &GridLink,
    fields: &noesis_brain::json::Object,
    step: Step,
    expected_epoch: Option<i64>,
) -> Option<noesis_brain::json::Object> {
    let pair = |key: &str, value| (key.to_string(), value);
    let card = Value::Object(fields.clone());
    if step != Step::Answer && get(fields, "checks") != Some(&Value::List(vec![text(CHECK)])) {
        return None;
    }
    Some(match step {
        Step::Answer => {
            if expected_epoch.is_some() {
                read_clock(link, expected_epoch).await?;
            }
            vec![
                pair("accept", Value::Bool(true)),
                pair("reason", text(NOTE)),
            ]
        }
        Step::Build => {
            let todo = work_logic::next_plan_step(&card)?;
            if todo.text != CHECK {
                return None;
            }
            read_clock(link, expected_epoch).await?;
            vec![
                pair("step", Value::Int(todo.number)),
                pair("note", text(NOTE)),
            ]
        }
        Step::Test => {
            // Derive the evidence from the card's own fixed version so the
            // approval payload stays exact as the Grid clock advances.
            let Some(Value::Int(built_tick)) = get(fields, "updated_tick") else {
                return None;
            };
            if read_clock(link, expected_epoch).await? < *built_tick {
                return None;
            }
            vec![
                pair("check", Value::Int(1)),
                pair("passed", Value::Bool(true)),
                pair(
                    "evidence",
                    text(&format!("{CLOCK} reached at least tick {built_tick}.")),
                ),
            ]
        }
        Step::Verify => {
            let Some(Value::List(results)) = get(fields, "results") else {
                return None;
            };
            let [Value::Object(result)] = results.as_slice() else {
                return None;
            };
            let Some(Value::Str(evidence)) = get(result, "evidence") else {
                return None;
            };
            let claimed = evidence
                .strip_prefix(&format!("{CLOCK} reached at least tick "))?
                .strip_suffix('.')?
                .parse::<i64>()
                .ok()?;
            if claimed < 0 || read_clock(link, expected_epoch).await? < claimed {
                return None;
            }
            vec![
                pair("confirm", Value::Bool(true)),
                pair(
                    "reason",
                    text("Independently read the Grid clock at or beyond the recorded tick."),
                ),
            ]
        }
        Step::Deploy => vec![
            pair("where", text("This Work Card's test evidence")),
            pair(
                "changed",
                text("Recorded and independently checked a Grid clock reading."),
            ),
        ],
        Step::Notice => vec![
            pair("goal_info", text(GOAL)),
            pair("guide", text("Read the test evidence on this Work Card.")),
            pair("presentation", text("Grid clock reading checked.")),
        ],
    })
}
