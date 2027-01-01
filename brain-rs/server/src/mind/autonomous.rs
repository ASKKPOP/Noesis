//! Finite work for a Brain with an explicit automation setting.
//!
//! A task keeps one identity across restarts. Movement is authorized from a
//! fresh Grid observation, then recorded before dispatch. Since the action
//! endpoint has no per-action receipt, the location read is the evidence.

use std::sync::atomic::Ordering;
use std::sync::Arc;

use noesis_brain::json::{self, Value};
use noesis_brain::prompts::Places;
use noesis_brain::pytext::strip;
use noesis_brain::telos::{GoalDomain, GoalType};
use rusqlite::{params, Connection, OptionalExtension};
use sha2::{Digest, Sha256};

use super::{step_action, DECIDE_EVERY};
use crate::brain::Brain;
use crate::grid_tools::{GridCaller, Request};
pub(super) mod continuation;
mod desk;
mod writing;

const SCHEMA: &str = "
CREATE TABLE IF NOT EXISTS autonomous_tasks (
    task_id INTEGER PRIMARY KEY,
    origin TEXT NOT NULL,
    goal TEXT NOT NULL,
    task TEXT NOT NULL,
    from_region TEXT,
    to_region TEXT,
    status TEXT NOT NULL DEFAULT 'ready'
        CHECK (status IN ('ready', 'dispatch_recorded', 'done', 'blocked')),
    evidence TEXT,
    attempts INTEGER NOT NULL DEFAULT 0,
    CHECK ((from_region IS NULL) = (to_region IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS autonomous_local_order
ON autonomous_tasks(origin) WHERE to_region IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS autonomous_motion_edge
ON autonomous_tasks(origin, from_region, to_region)
WHERE to_region IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS autonomous_observed_passage
ON autonomous_tasks(min(from_region, to_region), max(from_region, to_region))
WHERE origin = 'observation' AND to_region IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS autonomous_awaiting_reconciliation
ON autonomous_tasks(status) WHERE status = 'dispatch_recorded';
";

#[derive(Debug)]
struct Work {
    id: i64,
    origin: String,
    goal: String,
    task: String,
    movement: Option<(String, String)>,
    status: String,
}

fn read_work(row: &rusqlite::Row<'_>) -> rusqlite::Result<Work> {
    let from: Option<String> = row.get(4)?;
    let to: Option<String> = row.get(5)?;
    Ok(Work {
        id: row.get(0)?,
        origin: row.get(1)?,
        goal: row.get(2)?,
        task: row.get(3)?,
        movement: from.zip(to),
        status: row.get(6)?,
    })
}

fn work_for(ledger: &Connection, origin: &str) -> rusqlite::Result<Option<Work>> {
    ledger
        .query_row(
            "SELECT task_id, origin, goal, task, from_region, to_region, status
         FROM autonomous_tasks WHERE origin = ? AND status IN ('ready', 'dispatch_recorded')
         ORDER BY task_id LIMIT 1",
            [origin],
            read_work,
        )
        .optional()
}

fn uncertain(ledger: &Connection) -> rusqlite::Result<Option<Work>> {
    ledger
        .query_row(
            "SELECT task_id, origin, goal, task, from_region, to_region, status
         FROM autonomous_tasks WHERE status = 'dispatch_recorded' ORDER BY task_id LIMIT 1",
            [],
            read_work,
        )
        .optional()
}

fn insert_work(
    ledger: &Connection,
    origin: &str,
    goal: &str,
    task: &str,
    movement: Option<(&str, &str)>,
) -> rusqlite::Result<()> {
    let (from, to) = movement.map_or((None, None), |(from, to)| (Some(from), Some(to)));
    ledger.execute(
        "INSERT OR IGNORE INTO autonomous_tasks (origin, goal, task, from_region, to_region)
         VALUES (?, ?, ?, ?, ?)",
        params![origin, goal, task, from, to],
    )?;
    Ok(())
}

fn claim_visit(ledger: &Connection, id: i64) -> rusqlite::Result<bool> {
    Ok(ledger.execute(
        "UPDATE autonomous_tasks SET status = 'dispatch_recorded'
         WHERE task_id = ? AND status = 'ready' AND to_region IS NOT NULL
           AND NOT EXISTS (SELECT 1 FROM autonomous_tasks WHERE status = 'dispatch_recorded')",
        [id],
    )? == 1)
}

fn pick_visit(
    ledger: &Connection,
    places: &Places,
    target: Option<&str>,
    origin: &str,
) -> rusqlite::Result<()> {
    if target.is_some()
        && places
            .reachable
            .iter()
            .filter(|place| {
                Some(place.name.as_str()) == target || Some(place.id.as_str()) == target
            })
            .count()
            != 1
    {
        return Ok(());
    }
    let mut destinations: Vec<_> = places
        .reachable
        .iter()
        .filter(|p| p.id != places.here && target.is_none_or(|t| t == p.name || t == p.id))
        .collect();
    destinations.sort_by(|a, b| a.id.cmp(&b.id));
    for place in destinations {
        if target.is_none() {
            // Visiting the opposite end of the same passage is useful only
            // once. A stable edge prevents unproductive back-and-forth movement.
            let known: bool = ledger.query_row(
                "SELECT EXISTS (
                    SELECT 1 FROM autonomous_tasks WHERE origin = 'observation'
                      AND ((from_region = ?1 AND to_region = ?2) OR (from_region = ?2 AND to_region = ?1))
                 )",
                params![&places.here, &place.id],
                |row| row.get(0),
            )?;
            if known {
                continue;
            }
        }
        let goal = format!(
            "Check the Grid route from {} to {}",
            places.here_name, place.name
        );
        let task = format!(
            "Visit {} and verify the location in the Grid roster",
            place.name
        );
        insert_work(
            ledger,
            origin,
            &goal,
            &task,
            Some((&places.here, &place.id)),
        )?;
        break;
    }
    Ok(())
}

/// The visit command is explicit. Region labels are exact as in a single visit.
fn itinerary(order: &str) -> Option<Vec<&str>> {
    let targets: Vec<_> = order
        .strip_prefix("Visit ")?
        .split(" then ")
        .map(strip)
        .collect();
    (1..=4).contains(&targets.len()).then_some(())?;
    if targets.iter().any(|target| target.is_empty()) {
        return None;
    }
    Some(targets)
}

fn terminal(status: &str) -> bool {
    matches!(status, "done" | "blocked")
}

fn reserved_goal(goal: &str) -> bool {
    crate::autonomy_research::is_research_goal(goal) || crate::autonomy_peer::is_peer_goal(goal)
}

impl Brain {
    pub(crate) fn init_autonomous_tasks(ledger: &Connection) -> rusqlite::Result<()> {
        ledger.execute_batch(SCHEMA)?;
        ledger.execute_batch(writing::SCHEMA)
    }

    /// Compact disclosure for the authenticated local activity view.
    pub(crate) fn autonomy_goal_task(&self) -> (Option<String>, Option<String>) {
        let ledger = self.lock_ledger();
        let work = uncertain(&ledger).ok().flatten().or_else(|| {
            let origin = if self.autonomy.orders_mode() {
                self.autonomy
                    .planning()
                    .map(|revision| format!("order:{revision}"))?
            } else {
                "observation".to_string()
            };
            work_for(&ledger, &origin).ok().flatten().or_else(|| {
                if self.autonomy.orders_mode() {
                    return None;
                }
                ledger
                    .query_row(
                        "SELECT task_id, origin, goal, task, from_region, to_region, status
                     FROM autonomous_tasks WHERE origin LIKE 'goal:%' AND status = 'ready'
                     ORDER BY task_id LIMIT 1",
                        [],
                        read_work,
                    )
                    .optional()
                    .ok()
                    .flatten()
            })
        });
        match work {
            Some(work) if work.status == "dispatch_recorded" => (
                Some(work.goal),
                Some("Awaiting Grid location evidence".into()),
            ),
            Some(work) => (Some(work.goal), Some(work.task)),
            None => (None, None),
        }
    }

    pub(crate) fn autonomy_history(&self) -> rusqlite::Result<Vec<serde_json::Value>> {
        let ledger = self.lock_ledger();
        let mut query = ledger.prepare(
            "SELECT task_id, task, status FROM autonomous_tasks
             ORDER BY task_id DESC LIMIT 8",
        )?;
        let entries = query
            .query_map([], |row| {
                Ok(serde_json::json!({
                    "id": row.get::<_, i64>(0)?,
                    "task": row.get::<_, String>(1)?,
                    "state": row.get::<_, String>(2)?,
                }))
            })?
            .collect();
        entries
    }

    pub(crate) fn autonomy_outcome(&self) -> Option<String> {
        self.lock_ledger().query_row(
            "SELECT evidence FROM autonomous_tasks WHERE evidence IS NOT NULL ORDER BY task_id DESC LIMIT 1",
            [],
            |row| row.get(0),
        ).optional().ok().flatten()
    }

    pub(super) fn start_configured_work(
        self: &Arc<Self>,
        tick: i64,
    ) -> Option<tokio::task::JoinHandle<()>> {
        let revision = self.autonomy.planning()?;
        let local_turn = if self.autonomy.current(revision) {
            true
        } else if self.autonomy.orders_mode() {
            self.autonomy
                .order()
                .is_some_and(|goal| !reserved_goal(&goal))
        } else {
            self.lock_ledger()
                .query_row(
                    "SELECT EXISTS (SELECT 1 FROM autonomous_tasks
                 WHERE origin LIKE 'goal:%' AND status = 'ready')",
                    [],
                    |row| row.get(0),
                )
                .unwrap_or(false)
        };
        let cooldown = if local_turn { 1 } else { DECIDE_EVERY };
        {
            let mut mind = self.lock_mind();
            if tick.saturating_sub(mind.last_decision_tick) < cooldown
                || self.mind_step_inflight.swap(true, Ordering::SeqCst)
            {
                return None;
            }
            mind.last_decision_tick = tick;
        }
        // Publish the inbox reservation before tick returns. A slow reply owns this turn.
        let conversation = self.autonomy.current(revision).then(|| self.conversation_due(tick)).flatten();
        let brain = self.clone();
        Some(tokio::spawn(async move {
            let attempted = match conversation {
                Some(link) => brain.conversation_cycle(tick, link, None, revision).await,
                None => false,
            };
            if !attempted {
                if let Err(error) = brain.configured_work(tick, revision).await {
                    eprintln!("[Brain] autonomous task ledger: {error}");
                }
            }
            brain.mind_step_inflight.store(false, Ordering::SeqCst);
        }))
    }

    pub(crate) fn idle_turn_available(&self, revision: u64, attempted: bool) -> bool {
        !attempted && self.autonomy.current(revision) && !self.other_work_active()
    }

    async fn automatic_polls_empty(&self, tick: i64, revision: u64) -> bool {
        if !self.idle_turn_available(revision, false) {
            return false;
        }
        if self.poll_informed_ballot(tick, revision).await || !self.idle_turn_available(revision, false) {
            return false;
        }
        if self.genesis_space_step(tick, revision).await || !self.idle_turn_available(revision,false) {
            return false;
        }
        if let Some(link) = self.configured_peer_due(tick) {
            let attempted = self.poll_configured_peer(&link, tick, revision).await;
            if !self.idle_turn_available(revision, attempted) {
                return false;
            }
        }
        if self.genesis_research_step(tick, revision).await || !self.idle_turn_available(revision,false) {
            return false;
        }
        let researched = self.poll_eia_research(revision).await;
        self.idle_turn_available(revision, researched)
    }

    async fn configured_work(&self, tick: i64, revision: u64) -> rusqlite::Result<()> {
        let order = self
            .autonomy
            .order()
            .filter(|_| self.autonomy.orders_mode());
        let origin = if self.autonomy.orders_mode() {
            if order.is_none() {
                return Ok(());
            }
            format!("order:{revision}")
        } else {
            "observation".into()
        };
        if !self.autonomy.planning_current(revision) {
            return Ok(());
        }
        let automatic = self.autonomy.current(revision);
        if automatic && !self.automatic_polls_empty(tick, revision).await {
            return Ok(());
        }
        if automatic {
            self.index_genesis(tick, revision).await?;
            if !self.idle_turn_available(revision,false) { return Ok(()) }
        }
        let uncertain_work = uncertain(&self.lock_ledger())?;
        if let Some(work) = uncertain_work {
            if automatic && !self.observation_due(tick) {
                return self.continue_goal(tick, revision).await;
            }
            self.reconcile_visit(&work, tick).await?;
            return Ok(());
        }
        if order.as_deref().is_some_and(reserved_goal) {
            return Ok(());
        }
        let route = order.as_deref().and_then(itinerary);
        if let Some(order) = order.as_deref().filter(|order| order.starts_with("Visit ")) {
            let Some(stops) = &route else {
                self.block_itinerary(
                    &origin,
                    order,
                    "Use one to four nonempty stops separated by ' then '.",
                )?;
                self.autonomy.complete_order(revision);
                return Ok(());
            };
            let blocked = self
                .writing_status(&origin)?
                .is_some_and(|status| status == "blocked");
            if blocked || self.arrived_stops(&origin)? == stops.len() {
                self.autonomy.complete_order(revision);
                return Ok(());
            }
        }
        let existing = work_for(&self.lock_ledger(), &origin)?;
        let work = if let Some(existing) = existing {
            if automatic && existing.movement.is_some() && !self.observation_due(tick) {
                return self.continue_goal(tick, revision).await;
            }
            Some(existing)
        } else if let Some(candidate) = if order.is_none() && !self.autonomy.orders_mode() {
            self.next_telos_work(tick)?
        } else {
            None
        } {
            Some(candidate)
        } else if automatic && !self.observation_due(tick) {
            None
        } else {
            self.create_autonomous_work(&origin, order.as_deref(), route.as_deref(), revision)
                .await?;
            work_for(&self.lock_ledger(), &origin)?
        };
        let Some(work) = work else {
            if self.autonomy.current(revision) {
                self.continue_goal(tick, revision).await?;
            } else if order.is_some()
                && route.is_none()
                && self
                    .writing_status(&origin)?
                    .is_some_and(|status| terminal(&status))
            {
                self.autonomy.complete_order(revision);
            }
            return Ok(());
        };
        if work.movement.is_some() {
            self.visit_region(&work, order.as_deref(), tick, revision)
                .await?;
        } else {
            self.advance_writing(&work, order.as_deref(), tick, revision)
                .await?;
            if let Some(status) = self
                .writing_status(&work.origin)?
                .filter(|status| terminal(status))
            {
                if order.is_some() {
                    self.autonomy.complete_order(revision);
                } else {
                    self.project_telos(if self.data_dir.is_some() { work.origin.strip_prefix("goal:").unwrap_or("") } else { &work.goal }, &status, tick);
                }
            }
        }
        Ok(())
    }

    fn writing_status(&self, origin: &str) -> rusqlite::Result<Option<String>> {
        self.lock_ledger().query_row(
            "SELECT status FROM autonomous_tasks WHERE origin = ? ORDER BY task_id DESC LIMIT 1",
            [origin],
            |row| row.get(0),
        ).optional()
    }

    fn project_telos(&self, goal: &str, status: &str, tick: i64) {
        let _ = self.change_telos(|telos| {
        if let Some(active) = telos
            .goals
            .iter_mut()
            .find(|entry| entry.is_active() && (if self.data_dir.is_some() { &entry.id } else { &entry.description }) == goal)
        {
            if status == "done" {
                active.advance(1.0, Some(tick));
            } else {
                active.block();
            }
        }
        });
    }

    fn next_telos_work(&self, tick: i64) -> rusqlite::Result<Option<Work>> {
        let mut candidates: Vec<_> = self
            .lock_telos()
            .goals
            .iter()
            .filter(|g| {
                g.is_active()
                    && g.domain == GoalDomain::General
                    && g.goal_type != GoalType::LongTerm
                    && !g.description.starts_with("Visit ")
                    && !reserved_goal(&g.description)
            })
            .map(|g| (g.priority, g.description.clone(), g.id.clone()))
            .collect();
        candidates.sort_by(|a, b| b.0.total_cmp(&a.0).then_with(|| a.1.cmp(&b.1)));
        for (_, goal, id) in candidates {
            let origin = if self.data_dir.is_some() { format!("goal:{id}") } else { format!("goal:{:x}", Sha256::digest(goal.as_bytes())) };
            if let Some(status) = self
                .writing_status(&origin)?
                .filter(|status| terminal(status))
            {
                // Restore the durable terminal observation after a process restart.
                self.project_telos(if self.data_dir.is_some() { &id } else { &goal }, &status, tick);
                continue;
            }
            let ledger = self.lock_ledger();
            insert_work(&ledger, &origin, &goal, "Plan a local deliverable", None)?;
            return work_for(&ledger, &origin);
        }
        Ok(None)
    }

    // Configured mode replaces the legacy planner. Keep Grid discovery on
    // its original cadence while local work can advance on each tick.
    fn observation_due(&self, tick: i64) -> bool {
        let mut mind = self.lock_mind();
        if tick.saturating_sub(mind.last_plan_tick) < DECIDE_EVERY {
            return false;
        }
        mind.last_plan_tick = tick;
        true
    }

    async fn create_autonomous_work(
        &self,
        origin: &str,
        order: Option<&str>,
        route: Option<&[&str]>,
        revision: u64,
    ) -> rusqlite::Result<()> {
        let visit = match route {
            Some(stops) => stops.get(self.arrived_stops(origin)?).copied(),
            None => None,
        };
        if let Some(order) = order.filter(|_| route.is_none()) {
            if self.autonomy.planning_current(revision) {
                insert_work(
                    &self.lock_ledger(),
                    origin,
                    order,
                    "Plan a local deliverable for this order",
                    None,
                )?;
            }
            return Ok(());
        }
        let Some(link) = self.grid.get() else {
            return Ok(());
        };
        let Some(places) = link.see_places(&self.did).await else {
            return Ok(());
        };
        if !self.autonomy.planning_current(revision) {
            return Ok(());
        }
        pick_visit(&self.lock_ledger(), &places, visit, origin)?;
        if let (Some(order), Some(target)) = (order, visit) {
            let ready = work_for(&self.lock_ledger(), origin)?.is_some();
            if !ready {
                self.block_itinerary(
                    origin,
                    order,
                    &format!("The stop '{target}' did not resolve to one reachable next region."),
                )?;
                self.autonomy.complete_order(revision);
            }
        }
        Ok(())
    }

    fn arrived_stops(&self, origin: &str) -> rusqlite::Result<usize> {
        self.lock_ledger().query_row(
            "SELECT COUNT(*) FROM autonomous_tasks
             WHERE origin = ? AND to_region IS NOT NULL AND status = 'done'",
            [origin],
            |row| row.get(0),
        )
    }

    fn block_itinerary(&self, origin: &str, order: &str, reason: &str) -> rusqlite::Result<()> {
        self.lock_ledger().execute(
            "INSERT OR IGNORE INTO autonomous_tasks (origin, goal, task, status, evidence)
             VALUES (?, ?, 'Resolve the next visit', 'blocked', ?)",
            params![origin, order, reason],
        )?;
        Ok(())
    }

    async fn visit_region(
        &self,
        work: &Work,
        order: Option<&str>,
        tick: i64,
        revision: u64,
    ) -> rusqlite::Result<()> {
        let Some((from, to)) = &work.movement else {
            return Ok(());
        };
        let Some(link) = self.grid.get() else {
            return Ok(());
        };
        let Some(places) = link.see_places(&self.did).await else {
            return Ok(());
        };
        if !self.autonomy.planning_current(revision) {
            return Ok(());
        }
        if &places.here != from || !places.reachable.iter().any(|place| &place.id == to) {
            self.record_work(
                work.id,
                "blocked",
                "The original Grid route is no longer available.",
            )?;
            return Ok(());
        }
        let action = step_action(
            "move",
            "",
            "",
            vec![("region".into(), Value::Str(to.clone()))],
        );
        let Some(payload) = json::dumps_compact(&action) else {
            return Ok(());
        };
        let fingerprint = format!("{}:{from}:{payload}", work.id);
        let authorized = match order {
            Some(order) => self.autonomy.authorize_order(revision, order),
            None => self
                .autonomy
                .authorize(revision, tick, &fingerprint, &work.task),
        };
        if !authorized {
            if self
                .autonomy
                .rejected_proposal(revision, tick, &fingerprint)
            {
                self.record_work(work.id, "blocked", "The proposal was declined or expired.")?;
            }
            return Ok(());
        }
        if !claim_visit(&self.lock_ledger(), work.id)? {
            return Ok(());
        }
        if !self.autonomy.planning_current(revision) {
            self.record_work(
                work.id,
                "blocked",
                "The authority changed before the action was sent.",
            )?;
            return Ok(());
        }
        let result = link
            .caller()
            .call(Request {
                method: "POST".into(),
                path: "/api/v1/brain/actions".into(),
                query: Vec::new(),
                body: Some(Value::Object(vec![
                    ("tick".into(), Value::Int(tick)),
                    ("actions".into(), Value::List(vec![action])),
                ])),
            })
            .await;
        if matches!(result, Ok((400..=499, _))) {
            self.record_work(
                work.id,
                "blocked",
                "The Grid rejected the movement request.",
            )?;
            return Ok(());
        }
        self.reconcile_visit(work, tick).await
    }

    async fn reconcile_visit(&self, work: &Work, tick: i64) -> rusqlite::Result<()> {
        let Some((_, to)) = &work.movement else {
            return Ok(());
        };
        let Some(link) = self.grid.get() else {
            return Ok(());
        };
        let Some(places) = link.see_places(&self.did).await else {
            return Ok(());
        };
        if &places.here == to {
            let evidence = format!(
                "Grid roster confirmed location {} at tick {tick}.",
                places.here_name
            );
            self.record_work(work.id, "done", &evidence)?;
            self.remember(&evidence, tick);
        }
        Ok(())
    }

    fn record_work(&self, id: i64, status: &str, evidence: &str) -> rusqlite::Result<()> {
        self.lock_ledger().execute(
            "UPDATE autonomous_tasks SET status = ?, evidence = ? WHERE task_id = ?",
            params![status, evidence, id],
        )?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use noesis_brain::prompts::Place;
    use proptest::prelude::*;
    use proptest::test_runner::{Config, RngAlgorithm, TestRng, TestRunner};

    fn places(here: &str, other: &str) -> Places {
        Places {
            here: here.into(),
            here_name: here.into(),
            reachable: vec![Place {
                id: other.into(),
                name: other.into(),
                description: String::new(),
            }],
        }
    }

    // P-NAUTO-02: a durable dispatch intent cannot be claimed and sent again.
    #[test]
    fn autonomous_claim_survives_reopen_and_reverse_observation() {
        let seed: u64 = std::env::var("PBT_SEED")
            .ok()
            .and_then(|value| value.parse().ok())
            .unwrap_or(1);
        let mut bytes = [0u8; 32];
        bytes[..8].copy_from_slice(&seed.to_le_bytes());
        let config = Config {
            cases: 1_000,
            failure_persistence: None,
            ..Config::default()
        };
        let mut runner =
            TestRunner::new_with_rng(config, TestRng::from_seed(RngAlgorithm::ChaCha, &bytes));
        eprintln!("[P-NAUTO-02] PBT_SEED={seed} PBT_CASES=1000");
        runner
            .run(
                &("[a-z]{1,8}", "[a-z]{1,8}", 1_u8..=8),
                |(from, to, retries)| {
                    prop_assume!(from != to);
                    let dir = tempfile::tempdir().unwrap();
                    let path = dir.path().join("test-ledger.sqlite");
                    let ledger = Connection::open(&path).unwrap();
                    Brain::init_autonomous_tasks(&ledger).unwrap();
                    let route = places(&from, &to);
                    for _ in 0..retries {
                        pick_visit(&ledger, &route, None, "observation").unwrap();
                    }
                    let task = work_for(&ledger, "observation").unwrap().unwrap();
                    prop_assert_eq!(task.movement, Some((from.clone(), to.clone())));
                    prop_assert!(claim_visit(&ledger, task.id).unwrap());
                    drop(ledger);

                    let ledger = Connection::open(&path).unwrap();
                    Brain::init_autonomous_tasks(&ledger).unwrap();
                    prop_assert_eq!(uncertain(&ledger).unwrap().unwrap().id, task.id);
                    for _ in 0..retries {
                        prop_assert!(!claim_visit(&ledger, task.id).unwrap());
                        pick_visit(&ledger, &places(&to, &from), None, "observation").unwrap();
                    }
                    let rows: u64 = ledger
                        .query_row("SELECT COUNT(*) FROM autonomous_tasks", [], |row| {
                            row.get(0)
                        })
                        .unwrap();
                    prop_assert_eq!(rows, 1);
                    Ok(())
                },
            )
            .unwrap();
    }

    #[test]
    fn orders_do_not_guess_between_destinations_with_the_same_name() {
        let ledger = Connection::open_in_memory().unwrap();
        Brain::init_autonomous_tasks(&ledger).unwrap();
        let mut route = places("a", "Garden");
        route.reachable.push(Place {
            id: "c".into(),
            name: "Garden".into(),
            description: String::new(),
        });
        pick_visit(&ledger, &route, Some("Garden"), "order:2").unwrap();
        assert!(work_for(&ledger, "order:2").unwrap().is_none());
        pick_visit(&ledger, &route, Some("c"), "order:2").unwrap();
        assert_eq!(
            work_for(&ledger, "order:2").unwrap().unwrap().movement,
            Some(("a".into(), "c".into()))
        );
    }
}

#[cfg(test)]
mod grid_tests {
    use std::sync::atomic::AtomicUsize;

    use axum::extract::State;
    use axum::http::StatusCode;
    use axum::Router;
    use serde_json::{json, Value};

    use super::*;
    use crate::autonomy::{Change, Mode};
    use crate::brain::{LlmSettings, Provider, Settings};
    use crate::grid::{GridLink, TokenManager};

    const DID: &str = "did:noesis:nous:map-reader";

    #[derive(Default)]
    struct GridState {
        actions: AtomicUsize,
        location: AtomicUsize,
    }

    async fn setup_grid() -> (String, Arc<GridState>, tokio::task::JoinHandle<()>) {
        let state = Arc::new(GridState::default());
        let app = Router::new()
            .route(
                "/api/v1/grid/nous",
                axum::routing::get(|State(grid): State<Arc<GridState>>| async move {
                    let region = if grid.location.load(Ordering::SeqCst) == 0 {
                        "a"
                    } else {
                        "b"
                    };
                    json!({ "nous": [{ "did": DID, "region": region }] }).to_string()
                }),
            )
            .route(
                "/api/v1/grid/regions",
                axum::routing::get(|| async {
                    json!({
                        "regions": [{"id": "a", "name": "Entrance"}, {"id": "b", "name": "Garden"}],
                        "connections": [{"fromRegion": "a", "toRegion": "b", "bidirectional": true}]
                    })
                    .to_string()
                }),
            )
            .route(
                "/api/v1/brain/actions",
                axum::routing::post(
                    |State(grid): State<Arc<GridState>>, body: String| async move {
                        let body: Value = serde_json::from_str(&body).unwrap();
                        assert_eq!(body["actions"][0]["metadata"]["region"], "b");
                        grid.actions.fetch_add(1, Ordering::SeqCst);
                        StatusCode::SERVICE_UNAVAILABLE
                    },
                ),
            )
            .with_state(state.clone());
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let task = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        (url, state, task)
    }

    fn open(dir: &std::path::Path, url: &str) -> Brain {
        let brain = Brain::open(&Settings {
            yaml: "identity: {name: Map reader}".into(),
            did: DID.into(),
            grid_name: "genesis".into(),
            location: "Entrance".into(),
            data_dir: Some(dir.to_owned()),
            llm: LlmSettings {
                provider: Provider::Ollama { host: url.into() },
                model: "local".into(),
            },
        })
        .unwrap();
        let key = noesis_brain::enroll::key_from_seed(&[7; 32]);
        let tokens = Arc::new(TokenManager::new(DID, "did:civic:genesis:0001", key));
        assert!(brain.grid.set(Arc::new(GridLink::new(url, tokens))).is_ok());
        brain
    }

    #[tokio::test]
    async fn automatic_turn_starts_on_next_tick_without_a_ready_goal() {
        let dir = tempfile::tempdir().unwrap();
        let brain = Arc::new(open(dir.path(), "http://127.0.0.1:1"));
        brain.lock_mind().last_decision_tick = 10;
        assert!(brain.start_configured_work(10).is_none());
        let turn = brain
            .start_configured_work(11)
            .expect("next automatic turn");
        assert!(brain.start_configured_work(12).is_none());
        turn.abort();
    }

    #[tokio::test]
    async fn automatic_turn_preserves_observation_and_confirm_cadence() {
        let dir = tempfile::tempdir().unwrap();
        let brain = Arc::new(open(dir.path(), "http://127.0.0.1:1"));
        assert!(brain.observation_due(10));
        assert!(!brain.observation_due(29));
        assert!(brain.observation_due(30));
        assert!(brain.autonomy.change(
            Change {
                did: DID.into(),
                revision: 0,
                mode: Some(Mode::Confirm),
                paused: None,
                approve: None,
                decline: None,
            },
            10
        ));
        brain.lock_mind().last_decision_tick = 10;
        assert!(brain.start_configured_work(29).is_none());
        brain.start_configured_work(30).unwrap().abort();
    }

    // P-CONTTURN-01: replay, rollback and overlap cannot claim a new turn.
    #[tokio::test]
    async fn automatic_turn_sequences() {
        use proptest::prelude::*;
        use proptest::test_runner::{Config, RngAlgorithm, TestRng, TestRunner};

        let seed: u64 = std::env::var("PBT_SEED")
            .ok()
            .and_then(|value| value.parse().ok())
            .unwrap_or(1);
        let mut bytes = [0; 32];
        bytes[..8].copy_from_slice(&seed.to_le_bytes());
        let mut runner = TestRunner::new_with_rng(
            Config {
                cases: 1_000,
                failure_persistence: None,
                ..Config::default()
            },
            TestRng::from_seed(RngAlgorithm::ChaCha, &bytes),
        );
        eprintln!("[P-CONTTURN-01] PBT_SEED={seed} PBT_CASES=1000");
        let dir = tempfile::tempdir().unwrap();
        let brain = Arc::new(open(dir.path(), "http://127.0.0.1:1"));
        runner
            .run(
                &prop::collection::vec((0i64..24, any::<bool>()), 1..32),
                |events| {
                    let mut last = -1;
                    let mut busy = false;
                    brain.lock_mind().last_decision_tick = last;
                    brain.mind_step_inflight.store(false, Ordering::SeqCst);
                    for (tick, finish) in events {
                        if finish {
                            busy = false;
                            brain.mind_step_inflight.store(false, Ordering::SeqCst);
                        }
                        let expected = !busy && tick > last;
                        let turn = brain.start_configured_work(tick);
                        prop_assert_eq!(turn.is_some(), expected);
                        if let Some(turn) = turn {
                            // The single-thread runtime never polls the task before abort.
                            turn.abort();
                            last = tick;
                            busy = true;
                        }
                        prop_assert_eq!(brain.lock_mind().last_decision_tick, last);
                        prop_assert_eq!(brain.mind_step_inflight.load(Ordering::SeqCst), busy);
                    }
                    Ok(())
                },
            )
            .unwrap();
    }

    // P-NAUTO-02: after an ambiguous response, reopen and reconcile through
    // the actual Grid client. There is no repeat POST, even across a restart.
    #[tokio::test]
    async fn approved_movement_reconciles_after_restart_without_resend() {
        let (url, grid, server) = setup_grid().await;
        let dir = tempfile::tempdir().unwrap();
        let mut brain = open(dir.path(), &url);
        let revision = brain.autonomy.planning().unwrap();
        assert!(brain.autonomy.change(
            Change {
                did: DID.into(),
                revision,
                mode: Some(Mode::Confirm),
                paused: None,
                approve: None,
                decline: None,
            },
            10
        ));
        let revision = brain.autonomy.planning().unwrap();
        brain.configured_work(10, revision).await.unwrap();
        assert_eq!(grid.actions.load(Ordering::SeqCst), 0);
        let panel = brain.autonomy.snapshot(DID, 10, None, None).unwrap();
        let id = panel["proposal"]["id"].as_str().unwrap();
        assert!(brain.autonomy.change(
            Change {
                did: DID.into(),
                revision,
                mode: None,
                paused: None,
                approve: Some(id.into()),
                decline: None,
            },
            10
        ));
        brain.configured_work(11, revision).await.unwrap();
        assert_eq!(grid.actions.load(Ordering::SeqCst), 1);
        assert_eq!(
            brain.autonomy_goal_task().1.as_deref(),
            Some("Awaiting Grid location evidence")
        );
        drop(brain);

        brain = open(dir.path(), &url);
        brain.configured_work(12, revision).await.unwrap();
        assert_eq!(grid.actions.load(Ordering::SeqCst), 1);
        assert!(brain.autonomy_outcome().is_none());
        grid.location.store(1, Ordering::SeqCst);
        brain.configured_work(13, revision).await.unwrap();
        assert_eq!(grid.actions.load(Ordering::SeqCst), 1);
        assert_eq!(
            brain.autonomy_outcome().as_deref(),
            Some("Grid roster confirmed location Garden at tick 13.")
        );
        server.abort();
    }

    #[tokio::test]
    async fn visit_itinerary_resumes_only_the_next_reachable_leg() {
        use crate::autonomy::Order;
        let state = Arc::new(GridState::default());
        let app = Router::new()
            .route("/api/v1/grid/nous", axum::routing::get(|State(grid): State<Arc<GridState>>| async move {
                let region = ["a", "b", "c"][grid.location.load(Ordering::SeqCst)];
                json!({"nous":[{"did":DID,"region":region}]}).to_string()
            }))
            .route("/api/v1/grid/regions", axum::routing::get(|| async {
                json!({
                    "regions":[{"id":"a","name":"Entrance"},{"id":"b","name":"Garden"},{"id":"c","name":"Gallery"}],
                    "connections":[{"fromRegion":"a","toRegion":"b","bidirectional":true},{"fromRegion":"b","toRegion":"c","bidirectional":true}]
                }).to_string()
            }))
            .route("/api/v1/brain/actions", axum::routing::post(
                |State(grid): State<Arc<GridState>>, request: String| async move {
                    let body: Value = serde_json::from_str(&request).unwrap();
                    let at = grid.location.load(Ordering::SeqCst);
                    assert_eq!(body["actions"][0]["metadata"]["region"], ["b", "c"][at]);
                    grid.actions.fetch_add(1, Ordering::SeqCst);
                    grid.location.store(at + 1, Ordering::SeqCst);
                    StatusCode::OK
                }
            )).with_state(state.clone());
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let server = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        let dir = tempfile::tempdir().unwrap();
        let mut brain = open(dir.path(), &url);
        assert!(brain.autonomy.change(
            Change {
                did: DID.into(),
                revision: 0,
                mode: Some(Mode::Orders),
                paused: None,
                approve: None,
                decline: None,
            },
            0
        ));
        let itinerary = "Visit Garden then Gallery";
        assert!(brain.autonomy.submit_order(Order {
            revision: 1,
            goal: itinerary.into(),
        }));
        brain.configured_work(1, 2).await.unwrap();
        assert_eq!(state.actions.load(Ordering::SeqCst), 1);
        assert_eq!(brain.arrived_stops("order:2").unwrap(), 1);
        assert_eq!(brain.autonomy.order().as_deref(), Some(itinerary));
        drop(brain);

        brain = open(dir.path(), &url);
        brain.configured_work(2, 2).await.unwrap();
        assert_eq!(brain.arrived_stops("order:2").unwrap(), 2);
        assert_eq!(state.actions.load(Ordering::SeqCst), 2);
        brain.configured_work(3, 2).await.unwrap();
        assert_eq!(brain.autonomy.order(), None);
        brain.configured_work(4, 2).await.unwrap();
        assert_eq!(state.actions.load(Ordering::SeqCst), 2);
        server.abort();
    }
}
