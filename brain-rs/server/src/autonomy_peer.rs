//! Versioned peer work for a bounded, inspectable Grid-only task.
use std::{sync::atomic::Ordering, sync::Arc};

#[cfg(test)]
use noesis_brain::json::Value;

mod invitations;
use crate::{brain::Brain, grid::GridLink};
pub(crate) use invitations::is_peer_goal;

const GOAL: &str = "Check the Grid clock";
#[cfg(test)]
const CHECK: &str = "Record the observed Grid tick";
#[cfg(test)]
const CLOCK: &str = "/api/v1/grid/clock";

pub(crate) fn is_clock_work_goal(goal: &str) -> bool {
    goal == GOAL || invitations::title_epoch(goal).is_some()
}

#[cfg(test)]
fn text(value: &str) -> Value {
    Value::Str(value.into())
}

impl Brain {
    pub(crate) fn start_configured_peer_work(
        self: &Arc<Self>,
        tick: i64,
    ) -> Option<tokio::task::JoinHandle<()>> {
        let Some(revision) = self.autonomy.started() else {
            if self.autonomy.configured() {
                self.report_paused_work(tick);
            }
            return None;
        };
        // Durable grants and pending receipts do not need the discretionary planner.
        // Empty automatic discovery remains in the single reserved mind poll.
        if self.autonomy.current(revision) && !self.work_protocol_pending() {
            return None;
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

    pub(crate) async fn poll_configured_peer(
        &self,
        link: &GridLink,
        tick: i64,
        revision: u64,
    ) -> bool {
        let attempted = self.configured_peer_step(link, tick, revision).await;
        self.work_inflight.store(false, Ordering::SeqCst);
        attempted
    }

    async fn configured_peer_step(&self, link: &GridLink, tick: i64, revision: u64) -> bool {
        // Persisted legacy modes never inherit authority to use versionless writes.
        if !self.autonomy.current(revision) {
            return false;
        }
        self.configured_joined_work(tick, link, revision).await
    }
}
