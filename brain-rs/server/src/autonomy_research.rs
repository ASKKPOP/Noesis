//! A configured Nous can retrieve a curated public reference through the
//! first-party tools connector. The task never supplies a model-generated URL.
pub(crate) mod eia;
mod public;
pub(crate) use public::is_public_research_goal;

use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc,
};

use noesis_brain::{
    json::{self, Value},
    telos::GoalStatus,
};
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use tokio::task::JoinHandle;

use crate::{brain::Brain, llm::Adapter, store};

const RETRY_COOLDOWN_TICKS: i64 = 200;

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(crate) enum PublicReference {
    W3cProvenance,
    IetfRobots,
}

pub(crate) fn is_research_goal(goal: &str) -> bool {
    is_public_research_goal(goal) || PublicReference::from_goal(goal).is_some()
}

impl PublicReference {
    fn from_goal(goal: &str) -> Option<Self> {
        match goal {
            "Read the W3C PROV-O public reference" => Some(Self::W3cProvenance),
            "Read the IETF robots exclusion public reference" => Some(Self::IetfRobots),
            _ => None,
        }
    }

    fn url(self) -> &'static str {
        match self {
            Self::W3cProvenance => "https://www.w3.org/TR/prov-o/",
            Self::IetfRobots => "https://www.rfc-editor.org/rfc/rfc9309.html",
        }
    }
}

#[derive(Debug, Deserialize, Serialize)]
struct Locator {
    basis: String,
    start: usize,
    end: usize,
}

#[derive(Debug, Deserialize, Serialize)]
pub(crate) struct PublicEvidence {
    status: String,
    requested_url: String,
    fetched_at: String,
    content_type: String,
    source_kind: String,
    body_sha256: String,
    locator: Locator,
    excerpt_truncated: bool,
    excerpt: String,
}

impl PublicEvidence {
    fn read(reference: PublicReference, raw: &str) -> Option<Self> {
        Self::read_url(reference.url(), raw)
    }

    fn read_url(url: &str, raw: &str) -> Option<Self> {
        let evidence: Self = serde_json::from_str(raw).ok()?;
        let length = evidence.excerpt.chars().count();
        (evidence.status == "retrieved"
            && evidence.requested_url == url
            && !evidence.fetched_at.is_empty()
            && evidence.body_sha256.len() == 64
            && evidence.body_sha256.bytes().all(|b| b.is_ascii_hexdigit())
            && evidence.locator.basis == "extracted_text"
            && evidence.locator.start == 0
            && evidence.locator.end == length
            && (1..=8_000).contains(&length))
        .then_some(evidence)
    }
}

#[derive(Debug, Eq, PartialEq)]
pub(crate) enum ResearchError {
    Disabled,
    PolicyChanged,
    Unavailable,
    MissingEvidence,
    Storage,
}

struct Inflight<'a>(&'a AtomicBool);

impl Drop for Inflight<'_> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::Release);
    }
}

impl Brain {
    fn autonomous_research_enabled(&self) -> bool {
        self.autonomy.configured()
            && self.allows_external_extensions()
            && !matches!(&self.router().primary, Adapter::OpenAi(_))
            && self.autonomy.public_research_enabled()
            && self.tools.get().is_some_and(|tools| {
                tools.specs().iter().any(|spec| {
                    let Value::Object(schema) = &spec.input_schema else {
                        return false;
                    };
                    let Some(Value::Object(properties)) = json::get(schema, "properties") else {
                        return false;
                    };
                    spec.name == "web_fetch" && json::get(properties, "public_evidence").is_some()
                })
            })
    }

    /// Keep the source record out of chat memory and provider prompts. The task
    /// may use the resulting receipt only after its evidence has been saved.
    pub(crate) async fn retrieve_public_reference(
        &self,
        reference: PublicReference,
        revision: u64,
    ) -> Result<PublicEvidence, ResearchError> {
        if !self.autonomous_research_enabled() {
            return Err(ResearchError::Disabled);
        }
        if !self.autonomy.current(revision) {
            return Err(ResearchError::PolicyChanged);
        }

        let cached = self
            .with_memory(|conn| {
                conn.execute_batch(
                    "CREATE TABLE IF NOT EXISTS autonomous_public_evidence (
                    did TEXT NOT NULL, requested_url TEXT NOT NULL, record TEXT NOT NULL,
                    PRIMARY KEY (did, requested_url)
                 )",
                )?;
                conn.query_row(
                "SELECT record FROM autonomous_public_evidence WHERE did = ? AND requested_url = ?",
                params![self.did, reference.url()],
                |row| row.get::<_, String>(0),
            )
            .optional()
            })
            .map_err(|_| ResearchError::Storage)?;
        if let Some(evidence) = cached
            .as_deref()
            .and_then(|raw| PublicEvidence::read(reference, raw))
        {
            return Ok(evidence);
        }

        let tools = self.tools.get().ok_or(ResearchError::Disabled)?;
        let input = Value::Object(vec![
            ("url".into(), Value::Str(reference.url().into())),
            ("public_evidence".into(), Value::Bool(true)),
        ]);
        if !self.autonomy.current(revision) {
            return Err(ResearchError::PolicyChanged);
        }
        let tool = self.router().usage.activity.begin(crate::activity::Kind::Tools);
        let raw = tools
            .execute("web_fetch".into(), input)
            .await
            .map_err(|_| ResearchError::Unavailable)?;
        drop(tool);
        let evidence =
            PublicEvidence::read(reference, &raw).ok_or(ResearchError::MissingEvidence)?;
        self.with_memory(|conn| {
            conn.execute(
                "INSERT INTO autonomous_public_evidence VALUES (?, ?, ?)
                 ON CONFLICT (did, requested_url) DO UPDATE SET record = excluded.record",
                params![self.did, reference.url(), &raw],
            )
        })
        .map_err(|_| ResearchError::Storage)?;
        if !self.autonomy.current(revision) {
            return Err(ResearchError::PolicyChanged);
        }
        Ok(evidence)
    }

    pub(crate) fn autonomy_research_outcome(&self) -> Option<String> {
        let record = self.with_memory(|conn| {
            conn.query_row(
                "SELECT record FROM autonomous_public_evidence WHERE did = ? ORDER BY rowid DESC LIMIT 1",
                [&self.did],
                |row| row.get::<_, String>(0),
            )
            .optional()
        }).ok()??;
        let evidence = serde_json::from_str::<PublicEvidence>(&record).ok()?;
        Some(format!(
            "Saved public reference {} at {} (SHA-256 {})",
            evidence.requested_url, evidence.fetched_at, evidence.body_sha256
        ))
    }

    pub(crate) fn start_autonomous_research(self: &Arc<Self>, tick: i64) -> Option<JoinHandle<()>> {
        let revision = self.autonomy.planning()?;
        if let Some(job) = self.declared_research_goal(revision) {
            return self.start_declared_research(job, tick, revision);
        }
        if !self.autonomous_research_enabled() {
            return None;
        }
        let revision = self.autonomy.started()?;
        let (goal, reference) = self.lock_telos().goals.iter().find_map(|goal| {
            if !goal.is_active() {
                return None;
            }
            Some((
                (if self.data_dir.is_some() { goal.id.clone() } else { goal.description.clone() }),
                PublicReference::from_goal(&goal.description)?,
            ))
        })?;
        if tick.saturating_sub(self.lock_mind().last_tool_tick) < RETRY_COOLDOWN_TICKS {
            return None;
        }

        let description = format!("Retrieve {}", reference.url());
        let (task, terminal_status) = {
            let ledger = self.lock_ledger();
            if store::total_count(&ledger, &goal).ok()? == 0 {
                store::add_tasks(&ledger, &goal, std::slice::from_ref(&description), tick).ok()?;
            }
            let task = store::next_task(&ledger, &goal).ok()?;
            let terminal_status = ledger
                .query_row(
                    "SELECT status FROM goal_tasks WHERE goal_key = ? AND description = ?",
                    params![goal, description],
                    |row| row.get::<_, String>(0),
                )
                .optional()
                .ok()?;
            (task, terminal_status)
        };
        let Some(task) = task.filter(|task| task.description == description) else {
            // The ledger survives restart. Project any terminal row back onto a goal
            // reloaded from its profile without sending the request again.
            if self.autonomy.current(revision) {
                self.update_reference_goal(&goal, terminal_status.as_deref(), tick);
            }
            return None;
        };
        self.mind_step_inflight
            .compare_exchange(false, true, Ordering::Acquire, Ordering::Relaxed)
            .ok()?;
        self.lock_mind().last_tool_tick = tick;
        let brain = self.clone();
        Some(tokio::spawn(async move {
            let _inflight = Inflight(&brain.mind_step_inflight);
            match brain.retrieve_public_reference(reference, revision).await {
                Ok(evidence) if brain.autonomy.current(revision) => {
                    if store::mark_done(&brain.lock_ledger(), task.task_id, tick).is_ok() {
                        brain.update_reference_goal(&goal, Some("done"), tick);
                        brain.remember(
                            &format!(
                                "Saved public reference {} (SHA-256 {})",
                                reference.url(),
                                evidence.body_sha256
                            ),
                            tick,
                        );
                    }
                }
                Err(ResearchError::Unavailable | ResearchError::MissingEvidence)
                    if brain.autonomy.current(revision)
                        && store::mark_attempt(&brain.lock_ledger(), task.task_id, tick)
                            .unwrap_or(false) =>
                {
                    brain.update_reference_goal(&goal, Some("failed"), tick);
                    brain.remember("Public reference unavailable after three attempts", tick);
                }
                _ => {}
            }
        }))
    }

    fn update_reference_goal(&self, goal: &str, status: Option<&str>, tick: i64) {
        let _ = self.change_telos(|telos| {
        if let Some(active) = telos
            .goals
            .iter_mut()
            .find(|g| g.is_active() && (g.id == goal || (self.data_dir.is_none() && g.description == goal)))
        {
            match status {
                Some("done") => active.advance(1.0, Some(tick)),
                Some("failed") => active.status = GoalStatus::Blocked,
                _ => {}
            }
        }
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use proptest::prelude::*;

    fn record(reference: PublicReference, excerpt: &str) -> serde_json::Value {
        serde_json::json!({
            "status": "retrieved",
            "requested_url": reference.url(),
            "fetched_at": "2026-12-11T00:00:00+00:00",
            "content_type": "text/html",
            "source_kind": "web",
            "body_sha256": "a".repeat(64),
            "locator": {"basis": "extracted_text", "start": 0, "end": excerpt.chars().count()},
            "excerpt_truncated": false,
            "excerpt": excerpt,
        })
    }

    #[test]
    fn curated_source_and_excerpt_are_required() {
        let reference = PublicReference::W3cProvenance;
        let mut record = record(reference, "é文");
        assert!(PublicEvidence::read(reference, &record.to_string()).is_some());
        assert!(PublicEvidence::read(PublicReference::IetfRobots, &record.to_string()).is_none());
        record["locator"]["end"] = 5.into();
        assert!(PublicEvidence::read(reference, &record.to_string()).is_none());
        assert!(PublicReference::from_goal("Read https://example.com").is_none());
    }

    proptest! {
        #![proptest_config(ProptestConfig::with_cases(1000))]
        #[test]
        fn evidence_requires_the_exact_source_and_matching_unicode_locator(
            excerpt in ".{1,120}",
            defect in 0u8..5,
        ) {
            let reference = PublicReference::W3cProvenance;
            let mut record = record(reference, &excerpt);
            prop_assert!(PublicEvidence::read(reference, &record.to_string()).is_some());
            match defect {
                0 => record["requested_url"] = PublicReference::IetfRobots.url().into(),
                1 => record["locator"]["end"] = (excerpt.chars().count() + 1).into(),
                2 => record["body_sha256"] = "not a SHA-256 hash".into(),
                3 => record["excerpt"] = "".into(),
                _ => record["status"] = "fetch_unavailable".into(),
            }
            prop_assert!(PublicEvidence::read(reference, &record.to_string()).is_none());
        }
    }
}
