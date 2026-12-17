//! Per-identity policy for discretionary background work. Every write reads and
//! updates the same SQLite row in one transaction, including approval consumption.
use std::{
    future::Future,
    path::Path,
    sync::{Arc, Mutex},
};

use rusqlite::{Connection, TransactionBehavior};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

tokio::task_local! {
    static LEGACY_BACKGROUND: (Arc<crate::brain::Brain>, u64);
}

pub(crate) fn legacy_dispatch_allowed() -> bool {
    LEGACY_BACKGROUND
        .try_with(|(brain, revision)| {
            !brain.autonomy.configured() && brain.autonomy.current(*revision)
        })
        .unwrap_or(true)
}

impl crate::brain::Brain {
    pub(crate) async fn autonomy_legacy_scope<F: Future>(
        self: Arc<Self>,
        revision: u64,
        future: F,
    ) -> F::Output {
        LEGACY_BACKGROUND.scope((self, revision), future).await
    }
}

#[derive(Clone, Copy, Debug, Default, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Mode {
    #[default]
    Automatic,
    Confirm,
    Orders,
}

#[derive(Clone, Serialize, Deserialize)]
pub struct Proposal {
    id: String,
    summary: String,
    issued_tick: i64,
    expires_tick: i64,
    decision: Decision,
}

#[derive(Clone, Copy, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "snake_case")]
enum Decision {
    Pending,
    Approved,
    Declined,
    Consumed,
}

impl Proposal {
    fn live(&self, tick: i64) -> bool {
        (self.issued_tick..self.expires_tick).contains(&tick)
    }
}

#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(default)]
struct Policy {
    mode: Mode,
    configured: bool,
    paused: bool,
    revision: u64,
    order: Option<String>,
    proposal: Option<Proposal>,
    public_research: Option<bool>,
    public_topic: Option<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Change {
    pub did: String,
    pub revision: u64,
    pub mode: Option<Mode>,
    pub paused: Option<bool>,
    pub approve: Option<String>,
    pub decline: Option<String>,
}

#[cfg(test)]
pub(crate) struct Order {
    pub revision: u64,
    pub goal: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct ResearchAccess {
    pub did: String,
    pub revision: u64,
    pub enabled: bool,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct ResearchTopic {
    pub did: String,
    pub revision: u64,
    pub topic: String,
}

pub struct Autonomy(Mutex<Connection>);

impl Autonomy {
    pub fn open(dir: Option<&Path>, did: &str) -> Result<Self, String> {
        Self::open_with_default(dir, did, true)
    }

    pub(crate) fn open_legacy(dir: Option<&Path>, did: &str) -> Result<Self, String> {
        Self::open_with_default(dir, did, false)
    }

    fn open_with_default(dir: Option<&Path>, did: &str, automatic: bool) -> Result<Self, String> {
        let mut connection = Self::connect(dir, did).map_err(|e| e.to_string())?;
        let tx = connection
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|e| e.to_string())?;
        tx.execute_batch("CREATE TABLE IF NOT EXISTS autonomy (
            id INTEGER PRIMARY KEY CHECK (id = 1), policy TEXT NOT NULL
        );").map_err(|e| e.to_string())?;
        let defaults = if automatic { r#"{"mode":"automatic","configured":true}"# } else { "{}" };
        tx.execute("INSERT OR IGNORE INTO autonomy VALUES (1, ?1)", [defaults])
            .map_err(|e| e.to_string())?;
        if automatic {
            let mut policy = Self::read(&tx).ok_or("Invalid autonomy policy")?;
            if !policy.configured || policy.mode != Mode::Automatic
                || policy.order.is_some() || policy.proposal.is_some()
            {
                policy.revision = policy.revision.checked_add(1).ok_or("Autonomy revision exhausted")?;
                policy.configured = true;
                policy.mode = Mode::Automatic;
                policy.order = None;
                policy.proposal = None;
                tx.execute(
                    "UPDATE autonomy SET policy = ?1 WHERE id = 1",
                    [serde_json::to_string(&policy).map_err(|e| e.to_string())?],
                ).map_err(|e| e.to_string())?;
            }
        }
        tx.commit().map_err(|e| e.to_string())?;
        Ok(Self(Mutex::new(connection)))
    }

    fn connect(dir: Option<&Path>, did: &str) -> rusqlite::Result<Connection> {
        match dir {
            Some(dir) => {
                let key = format!("{:x}", Sha256::digest(did.as_bytes()));
                Connection::open(dir.join(format!("autonomy_{key}.db")))
            }
            None => Connection::open_in_memory(),
        }
    }

    fn read(conn: &Connection) -> Option<Policy> {
        let data: String = conn
            .query_row("SELECT policy FROM autonomy WHERE id = 1", [], |row| {
                row.get(0)
            })
            .ok()?;
        serde_json::from_str(&data).ok()
    }

    fn policy(&self) -> Option<Policy> {
        let conn = self.0.lock().ok()?;
        Self::read(&conn)
    }

    fn update<T>(&self, apply: impl FnOnce(&mut Policy) -> Option<T>) -> Option<T> {
        let mut conn = self.0.lock().ok()?;
        let tx = conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .ok()?;
        let mut policy = Self::read(&tx)?;
        let outcome = apply(&mut policy)?;
        tx.execute(
            "UPDATE autonomy SET policy = ?1 WHERE id = 1",
            [serde_json::to_string(&policy).ok()?],
        )
        .ok()?;
        tx.commit().ok()?;
        Some(outcome)
    }

    pub(crate) fn scheduled_research_revision(&self) -> Option<u64> {
        let policy = self.policy()?;
        (policy.configured && !policy.paused && policy.mode == Mode::Automatic
            && Self::research_enabled(&policy))
            .then_some(policy.revision)
    }

    pub fn public_research_enabled(&self) -> bool {
        self.policy()
            .is_some_and(|policy| Self::research_enabled(&policy))
    }

    fn research_enabled(policy: &Policy) -> bool {
        let setting = std::env::var_os("NOUS_AUTONOMOUS_RESEARCH");
        Self::resolve_research(policy.public_research, setting.as_deref())
    }

    fn resolve_research(saved: Option<bool>, setting: Option<&std::ffi::OsStr>) -> bool {
        saved.unwrap_or_else(|| setting.is_none_or(|value| value == "on"))
    }

    pub(crate) fn change_research_access(&self, command: ResearchAccess) -> bool {
        self.update(|policy| {
            if !policy.configured || policy.revision != command.revision {
                return None;
            }
            if policy.public_research != Some(command.enabled) {
                policy.revision = policy.revision.checked_add(1)?;
                policy.public_research = Some(command.enabled);
                policy.proposal = None;
                policy.order = None;
                if !command.enabled {
                    policy.public_topic = None;
                }
            }
            Some(())
        })
        .is_some()
    }

    pub(crate) fn submit_research_topic(&self, command: ResearchTopic) -> bool {
        let topic = command.topic.trim();
        if topic.is_empty()
            || topic.chars().count() > 240
            || topic.chars().any(char::is_control)
            || topic.contains("://")
            || topic.contains('@')
        {
            return false;
        }
        self.update(|policy| {
            if !policy.configured
                || policy.paused
                || policy.mode == Mode::Orders
                || policy.revision != command.revision
                || !Self::research_enabled(policy)
                || policy.public_topic.is_some()
            {
                return None;
            }
            policy.revision = policy.revision.checked_add(1)?;
            policy.proposal = None;
            policy.public_topic = Some(topic.to_owned());
            Some(())
        })
        .is_some()
    }

    pub fn public_research_goal(&self) -> Option<String> {
        let policy = self.policy()?;
        if policy.paused || policy.mode == Mode::Orders || !Self::research_enabled(&policy) {
            return None;
        }
        policy
            .public_topic
            .map(|topic| format!("Research public: {topic}"))
    }

    pub(crate) fn complete_public_research(&self, revision: u64, goal: &str) {
        let Some(topic) = goal.strip_prefix("Research public: ") else {
            return;
        };
        self.update(|policy| {
            if policy.revision != revision || policy.public_topic.as_deref() != Some(topic) {
                return None;
            }
            policy.public_topic = None;
            Some(())
        });
    }

    pub fn configured(&self) -> bool {
        self.policy().is_none_or(|p| p.configured || p.paused)
    }

    pub fn orders_mode(&self) -> bool {
        self.policy().is_some_and(|p| p.mode == Mode::Orders)
    }

    pub fn planning(&self) -> Option<u64> {
        let p = self.policy()?;
        (!p.paused && (p.mode != Mode::Orders || p.order.is_some())).then_some(p.revision)
    }

    pub fn planning_current(&self, revision: u64) -> bool {
        self.planning() == Some(revision)
    }

    pub fn started(&self) -> Option<u64> {
        let p = self.policy()?;
        (!p.paused && p.mode == Mode::Automatic).then_some(p.revision)
    }

    pub fn current(&self, revision: u64) -> bool {
        self.started() == Some(revision)
    }

    pub fn order(&self) -> Option<String> {
        self.policy()?.order
    }

    pub fn authorize_order(&self, revision: u64, order: &str) -> bool {
        self.policy().is_some_and(|p| {
            !p.paused
                && p.revision == revision
                && p.mode == Mode::Orders
                && p.order.as_deref() == Some(order)
        })
    }

    pub fn complete_order(&self, revision: u64) {
        self.update(|p| {
            (p.revision == revision && p.order.is_some()).then_some(())?;
            p.revision = p.revision.checked_add(1)?;
            p.order = None;
            Some(())
        });
    }

    pub fn snapshot(
        &self,
        did: &str,
        tick: i64,
        goal: Option<String>,
        task: Option<String>,
    ) -> Option<serde_json::Value> {
        let p = self.policy()?;
        let status = if p.paused {
            "paused"
        } else if !p.configured {
            "choose_mode"
        } else if let Some(proposal) = &p.proposal {
            match proposal.decision {
                Decision::Declined => "declined",
                Decision::Consumed => "ready",
                _ if !proposal.live(tick) => "expired",
                Decision::Pending => "awaiting_approval",
                Decision::Approved => "approved",
            }
        } else if p.mode == Mode::Orders && p.order.is_none() {
            "waiting_for_order"
        } else if task.is_some() {
            "ready"
        } else {
            "planning"
        };
        let public_research = Self::research_enabled(&p);
        let proposal = p.proposal.filter(|v| {
            v.live(tick) && matches!(v.decision, Decision::Pending | Decision::Approved)
        });
        Some(serde_json::json!({
            "did": did, "configured": p.configured, "mode": p.mode, "paused": p.paused,
            "revision": p.revision, "public_research": public_research, "public_topic": p.public_topic, "status": status, "proposal": proposal, "goal": p.order.or(goal), "task": task,
        }))
    }

    pub(crate) fn change(&self, cmd: Change, tick: i64) -> bool {
        self.update(|p| {
            if cmd.revision != p.revision {
                return None;
            }
            let approving = cmd.approve.is_some();
            match (cmd.approve, cmd.decline) {
                (Some(id), None) | (None, Some(id))
                    if cmd.mode.is_none() && cmd.paused.is_none() =>
                {
                    let proposal = p.proposal.as_mut()?;
                    if p.mode != Mode::Confirm
                        || p.paused
                        || proposal.id != id
                        || proposal.decision != Decision::Pending
                        || !proposal.live(tick)
                    {
                        return None;
                    }
                    proposal.decision = if approving {
                        Decision::Approved
                    } else {
                        Decision::Declined
                    };
                }
                (None, None) if cmd.mode.is_some() || cmd.paused.is_some() => {
                    if let Some(mode) = cmd.mode {
                        p.mode = mode;
                        p.configured = true;
                    }
                    if let Some(paused) = cmd.paused {
                        p.paused = paused;
                    }
                    p.revision = p.revision.checked_add(1)?;
                    p.proposal = None;
                    p.order = None;
                }
                _ => return None,
            }
            Some(())
        })
        .is_some()
    }

    #[cfg(test)]
    pub(crate) fn submit_order(&self, cmd: Order) -> bool {
        let goal = cmd.goal.trim();
        if goal.is_empty() || goal.chars().count() > 500 {
            return false;
        }
        self.update(|p| {
            if p.revision != cmd.revision || p.mode != Mode::Orders || p.paused || p.order.is_some()
            {
                return None;
            }
            p.revision = p.revision.checked_add(1)?;
            p.order = Some(goal.to_owned());
            Some(())
        })
        .is_some()
    }

    /// A confirmed action is consumed before dispatch. A restart may lose an unsent
    /// action, but it cannot replay the approval or quietly duplicate a Grid effect.
    pub fn authorize(&self, revision: u64, tick: i64, action: &str, summary: &str) -> bool {
        if self.current(revision) {
            return true;
        }
        // Approval requires the complete, bounded action description.
        if summary.chars().count() > 2_000 {
            return false;
        }
        let id = format!("{:x}", Sha256::digest(format!("{revision}\0{action}")));
        self.update(|p| {
            if p.paused || p.revision != revision || p.mode != Mode::Confirm {
                return None;
            }
            if let Some(proposal) = p.proposal.as_mut() {
                if proposal.id == id {
                    if proposal.decision != Decision::Approved || !proposal.live(tick) {
                        return None;
                    }
                    proposal.decision = Decision::Consumed;
                    return Some(true);
                }
                if proposal.live(tick)
                    && matches!(proposal.decision, Decision::Pending | Decision::Approved)
                {
                    return None;
                }
            }
            p.proposal = Some(Proposal {
                id,
                summary: summary.to_owned(),
                issued_tick: tick,
                expires_tick: tick.saturating_add(60),
                decision: Decision::Pending,
            });
            Some(false)
        })
        .unwrap_or(false)
    }

    pub fn rejected_proposal(&self, revision: u64, tick: i64, action: &str) -> bool {
        let id = format!("{:x}", Sha256::digest(format!("{revision}\0{action}")));
        self.policy().is_some_and(|p| {
            p.revision == revision
                && p.proposal.is_some_and(|proposal| {
                    proposal.id == id
                        && (!proposal.live(tick)
                            || matches!(proposal.decision, Decision::Declined | Decision::Consumed))
                })
        })
    }

    pub fn reset_tick(&self) {
        self.update(|p| {
            if p.proposal.take().is_some() {
                p.revision = p.revision.checked_add(1)?;
            }
            Some(())
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use proptest::prelude::*;

    fn change(revision: u64) -> Change {
        Change {
            did: "test".into(),
            revision,
            mode: None,
            paused: None,
            approve: None,
            decline: None,
        }
    }

    #[test]
    fn fresh_automatic_policy_defaults_to_public_research() {
        let dir = tempfile::tempdir().unwrap();
        let policy = Autonomy::open(Some(dir.path()), "new").unwrap();
        let state = policy.policy().unwrap();
        assert!(state.configured);
        assert_eq!(state.mode, Mode::Automatic);
        assert_eq!(state.revision, 0);
        assert_eq!(policy.planning(), Some(0));
        assert_eq!(state.public_research, None);
        if std::env::var_os("NOUS_AUTONOMOUS_RESEARCH").is_none() {
            assert!(policy.public_research_enabled());
            assert_eq!(policy.scheduled_research_revision(), Some(0));
        }
        assert!(policy.change(Change { paused: Some(true), ..change(0) }, 0));
        drop(policy);
        let reopened = Autonomy::open(Some(dir.path()), "new").unwrap();
        assert_eq!(reopened.planning(), None);
        assert_eq!(reopened.policy().unwrap().revision, 1);
        assert_eq!(Autonomy::open(Some(dir.path()), "other").unwrap().planning(), Some(0));
    }

    #[test]
    fn invalid_or_exhausted_policy_is_preserved_and_never_dispatched() {
        let dir = tempfile::tempdir().unwrap();
        let target = "bad";
        let legacy = Autonomy::open_legacy(Some(dir.path()), target).unwrap();
        drop(legacy);
        let db = Autonomy::connect(Some(dir.path()), target).unwrap();
        for stored in [
            "{",
            r#"{"mode":"orders","configured":true,"revision":18446744073709551615}"#,
        ] {
            db.execute("UPDATE autonomy SET policy = ?1 WHERE id = 1", [stored]).unwrap();
            assert!(Autonomy::open(Some(dir.path()), target).is_err());
            let persisted: String = db.query_row("SELECT policy FROM autonomy WHERE id = 1", [],
                |row| row.get(0)).unwrap();
            assert_eq!(persisted, stored);
        }
    }

    proptest! {
        #![proptest_config(ProptestConfig::with_cases(1000))]
        // P-NAUTO-09: upgrade is identity-scoped, preserves safety settings and
        // never carries manual authorization across the policy fence.
        #[test]
        fn startup_fences_legacy_manual_work_once(
            mode in prop_oneof![Just(Mode::Automatic), Just(Mode::Confirm), Just(Mode::Orders)],
            configured in any::<bool>(),
            paused in any::<bool>(),
            revision in 0..u64::MAX,
            public_research in proptest::option::of(any::<bool>()),
            public_topic in proptest::option::of("[a-z]{1,24}"),
            order in proptest::option::of("[a-z]{1,24}"),
            approved in any::<bool>(),
        ) {
            let dir = tempfile::tempdir().unwrap();
            let identity = "legacy";
            let legacy = Autonomy::open_legacy(Some(dir.path()), identity).unwrap();
            let migrate = !configured || mode != Mode::Automatic || order.is_some() || approved;
            legacy.update(|policy| {
                *policy = Policy {
                    mode,
                    configured,
                    paused,
                    revision,
                    order,
                    proposal: approved.then(|| Proposal {
                        id: "old".into(), summary: "manual".into(), issued_tick: 0,
                        expires_tick: 20, decision: Decision::Approved,
                    }),
                    public_research,
                    public_topic: public_topic.clone(),
                };
                Some(())
            }).unwrap();
            drop(legacy);

            let expected_revision = revision + u64::from(migrate);
            for _ in 0..2 {
                let policy = Autonomy::open(Some(dir.path()), identity).unwrap();
                let state = policy.policy().unwrap();
                prop_assert_eq!(state.mode, Mode::Automatic);
                prop_assert!(state.configured);
                prop_assert_eq!(state.paused, paused);
                prop_assert_eq!(state.revision, expected_revision);
                prop_assert_eq!(state.public_research, public_research);
                prop_assert_eq!(state.public_topic.as_ref(), public_topic.as_ref());
                prop_assert!(state.order.is_none());
                prop_assert!(state.proposal.is_none());
                prop_assert_eq!(policy.planning(), (!paused).then_some(expected_revision));
                if migrate {
                    prop_assert!(!policy.current(revision));
                    let stale = Change { paused: Some(!paused), ..change(revision) };
                    prop_assert!(!policy.change(stale, 2));
                }
            }
        }

        // P-NAUTO-01: the real SQLite policy gate consumes only an exact live approval
        // and refuses it after a generated change, independent of the previous grant.
        #[test]
        fn approval_fences_dispatch(
            tick in 0i64..100_000,
            target in "[a-z]{1,20}",
            change_mode in any::<bool>(),
            elapsed in 0i64..100,
        ) {
            let policy = Autonomy::open(None, "test").unwrap();
            assert!(policy.change(Change { mode: Some(Mode::Confirm), ..change(0) }, tick));
            assert!(!policy.authorize(1, tick, &target, "Send scoped request"));
            let snapshot = policy.snapshot("test", tick, None, None).unwrap();
            let id = snapshot["proposal"]["id"].as_str().unwrap().to_string();
            assert!(policy.change(Change { approve: Some(id), ..change(1) }, tick));
            if change_mode {
                assert!(policy.change(Change { paused: Some(true), ..change(1) }, tick));
            }
            assert!(!policy.authorize(1, tick, "wrong action", "Send scoped request"));
            assert_eq!(policy.authorize(1, tick + elapsed, &target, "Send scoped request"), !change_mode && elapsed < 60);
            assert!(!policy.authorize(1, tick + elapsed, &target, "Send scoped request"));
        }
        // P-PUBDEFAULT-01. Saved switches override the launch setting, even after restart.
        #[test]
        fn public_default(saved in proptest::option::of(any::<bool>()),
            setting in proptest::option::of(proptest::prop_oneof![
                proptest::strategy::Just("on".to_owned()), proptest::strategy::Just("off".to_owned()), ".{0,12}"]),
            reopen in any::<bool>(), paused in any::<bool>()) {
            let dir = tempfile::tempdir().unwrap();
            let mut policy = Autonomy::open(Some(dir.path()), "reader").unwrap();
            if let Some(enabled) = saved {
                assert!(policy.change_research_access(ResearchAccess { did:"reader".into(), revision:0, enabled }));
            }
            let rev = u64::from(saved.is_some());
            if paused { assert!(policy.change(Change { paused: Some(true), ..change(rev) }, 0)); }
            if reopen { policy = Autonomy::open(Some(dir.path()), "reader").unwrap(); }
            let stored = policy.policy().unwrap().public_research;
            let expected = match saved { Some(b) => b, None => matches!(setting.as_deref(), None | Some("on")) };
            prop_assert_eq!(Autonomy::resolve_research(stored, setting.as_deref().map(std::ffi::OsStr::new)), expected);
            prop_assert_eq!(policy.scheduled_research_revision().is_some(), !paused && policy.public_research_enabled());
        }
        // P-NAUTO-07: a durable connector switch invalidates reservations and stale UI commands.
        #[test]
        fn research_grant_is_revision_scoped(reopen in any::<bool>(), steps in proptest::collection::vec(any::<bool>(), 1..16)) {
            let dir = tempfile::tempdir().unwrap();
            let mut policy = Autonomy::open(Some(dir.path()), "research-user").unwrap();
            assert!(policy.change(Change { mode: Some(Mode::Automatic), ..change(0) }, 0));
            let mut revision = 1;
            let mut previous = None;
            for enabled in steps {
                let old = revision;
                assert!(policy.change_research_access(ResearchAccess { did:"research-user".into(), revision, enabled }));
                if previous != Some(enabled) { revision += 1; }
                previous = Some(enabled);
                if reopen { policy = Autonomy::open(Some(dir.path()), "research-user").unwrap(); }
                assert_eq!(policy.public_research_enabled(), enabled);
                assert_eq!(policy.planning(), Some(revision));
                if old != revision {
                    assert!(!policy.planning_current(old));
                    assert!(!policy.change_research_access(ResearchAccess { did:"research-user".into(), revision:old, enabled:!enabled }));
                }
            }
        }

    }
}
