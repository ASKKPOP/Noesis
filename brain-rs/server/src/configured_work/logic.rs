//! P-RUSTWORK-01/02/03: exact typed Work projection, authorized role and receipt transition.
use crate::grid_tools::Request;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value as J};
use sha2::{Digest, Sha256};

pub(super) const WORKS: &str = "/api/v1/works";
pub(super) const CLOCK: &str = "/api/v1/grid/clock";
const CHECK: &str = "Record the observed Grid tick";
const CLOCK_NOTE: &str = "Read the Grid clock at its authenticated endpoint.";
const CLOCK_VERIFY: &str = "Independently read the Grid clock at or beyond the recorded tick.";
const MAX: u64 = 9_007_199_254_740_991;

pub(super) fn hash(data: impl AsRef<[u8]>) -> String {
    format!("{:x}", Sha256::digest(data))
}
fn hex(s: &str, n: usize) -> bool {
    s.len() == n
        && s.bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}
pub(super) fn key(s: &str) -> bool {
    let p: Vec<_> = s.split('-').collect();
    p.len() == 5
        && p.iter().zip([8, 4, 4, 4, 12]).all(|(x, n)| hex(x, n))
        && s.as_bytes()[14] == b'4'
        && matches!(s.as_bytes()[19], b'8' | b'9' | b'a' | b'b')
}
pub(super) fn civic(s: &str) -> bool {
    s.strip_prefix("did:civic:noesis:").is_some_and(|x| {
        !x.is_empty()
            && s.len() <= 255
            && x.bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b':' | b'_' | b'-'))
    })
}
fn integer(v: &J, low: u64) -> bool {
    v.as_u64().is_some_and(|n| (low..=MAX).contains(&n))
}
fn text(s: &str, max: usize, empty: bool) -> bool {
    s.trim() == s && (empty || !s.is_empty()) && s.encode_utf16().count() <= max
}
fn words(v: &J, max: usize, empty: bool) -> bool {
    v.as_str().is_some_and(|s| text(s, max, empty))
}
fn texts(v: &J, low: usize, high: usize, bound: usize) -> bool {
    v.as_array().is_some_and(|a| {
        (low..=high).contains(&a.len()) && a.iter().all(|x| words(x, bound, false))
    })
}
fn exact(v: &J, fields: &[&str]) -> bool {
    v.as_object()
        .is_some_and(|o| o.len() == fields.len() && fields.iter().all(|k| o.contains_key(*k)))
}
// Public owner fields are exact JSON. Refuse duplicates before serde can silently
// select a last value; the preview and stored request must bind the same object.
fn strict_json<'de, D: serde::Deserializer<'de>>(d: D) -> Result<J, D::Error> {
    use serde::de::{MapAccess, SeqAccess, Visitor};
    struct Strict;
    impl<'de> Visitor<'de> for Strict {
        type Value = J;
        fn expecting(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
            f.write_str("an unambiguous JSON value")
        }
        fn visit_bool<E: serde::de::Error>(self, v: bool) -> Result<J, E> {
            Ok(json!(v))
        }
        fn visit_i64<E: serde::de::Error>(self, v: i64) -> Result<J, E> {
            Ok(json!(v))
        }
        fn visit_u64<E: serde::de::Error>(self, v: u64) -> Result<J, E> {
            Ok(json!(v))
        }
        fn visit_str<E: serde::de::Error>(self, v: &str) -> Result<J, E> {
            Ok(json!(v))
        }
        fn visit_unit<E: serde::de::Error>(self) -> Result<J, E> {
            Ok(J::Null)
        }
        fn visit_none<E: serde::de::Error>(self) -> Result<J, E> {
            Ok(J::Null)
        }
        fn visit_seq<A: SeqAccess<'de>>(self, mut a: A) -> Result<J, A::Error> {
            let mut vs = vec![];
            while let Some(v) = a.next_element::<StrictValue>()? {
                vs.push(v.0);
            }
            Ok(J::Array(vs))
        }
        fn visit_map<A: MapAccess<'de>>(self, mut a: A) -> Result<J, A::Error> {
            let mut out = serde_json::Map::new();
            while let Some((k, v)) = a.next_entry::<String, StrictValue>()? {
                if out.insert(k, v.0).is_some() {
                    return Err(serde::de::Error::custom("duplicate Work field"));
                }
            }
            Ok(J::Object(out))
        }
    }
    struct StrictValue(J);
    impl<'de> Deserialize<'de> for StrictValue {
        fn deserialize<D: serde::Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
            strict_json(d).map(Self)
        }
    }
    d.deserialize_any(Strict)
}
fn nullable<'de, D: serde::Deserializer<'de>, T: Deserialize<'de>>(
    d: D,
) -> Result<Option<T>, D::Error> {
    Option::deserialize(d)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub(super) enum Action {
    Create,
    Answer,
    Define,
    Plan,
    PlanApprove,
    Build,
    Test,
    Verify,
    Deploy,
    Notice,
}
impl Action {
    pub(super) fn name(self) -> &'static str {
        match self {
            Self::Create => "create",
            Self::Answer => "answer",
            Self::Define => "define",
            Self::Plan => "plan",
            Self::PlanApprove => "plan_approve",
            Self::Build => "build",
            Self::Test => "test",
            Self::Verify => "verify",
            Self::Deploy => "deploy",
            Self::Notice => "notice",
        }
    }
    fn route(self) -> &'static str {
        if self == Self::PlanApprove {
            "plan/approve"
        } else {
            self.name()
        }
    }
    pub(super) fn automatic(self) -> bool {
        matches!(self, Self::Build | Self::Test | Self::Deploy)
    }
    pub(super) fn from_stage(stage: &str) -> Option<Self> {
        match stage {
            "build" => Some(Self::Build),
            "test" => Some(Self::Test),
            "deploy" => Some(Self::Deploy),
            _ => None,
        }
    }
    fn stage(self) -> &'static str {
        match self {
            Self::Answer => "goal",
            Self::PlanApprove => "plan",
            _ => self.name(),
        }
    }
    fn op(self) -> &'static str {
        match self {
            Self::Plan => "set_plan",
            Self::PlanApprove => "approve_plan",
            Self::Build => "complete_step",
            Self::Test => "record_check",
            Self::Notice => "announce",
            _ => self.name(),
        }
    }
    pub(super) fn operation(self) -> String {
        format!("work_{}", self.name())
    }
    fn public(self, b: &J) -> bool {
        match self {
            Self::Create => {
                exact(b, &["goal", "for_whom", "builder"])
                    && words(&b["goal"], 500, false)
                    && words(&b["for_whom"], 200, false)
                    && b["builder"].as_str().is_some_and(civic)
            }
            Self::Answer => {
                exact(b, &["accept", "reason"])
                    && b["accept"]
                        .as_bool()
                        .is_some_and(|a| words(&b["reason"], 1000, a))
            }
            Self::Define => {
                exact(b, &["for_what", "how", "which", "checks"])
                    && words(&b["for_what"], 1000, false)
                    && words(&b["how"], 1000, false)
                    && texts(&b["which"], 0, 20, 120)
                    && texts(&b["checks"], 1, 20, 300)
            }
            Self::Plan => {
                exact(b, &["steps"])
                    && b["steps"].as_array().is_some_and(|s| {
                        (1..=50).contains(&s.len())
                            && s.iter().all(|r| {
                                exact(r, &["do", "by_tick"])
                                    && words(&r["do"], 1000, false)
                                    && integer(&r["by_tick"], 0)
                            })
                    })
            }
            Self::PlanApprove => exact(b, &[]),
            Self::Build => {
                exact(b, &["step", "note"])
                    && integer(&b["step"], 1)
                    && words(&b["note"], 1000, false)
            }
            Self::Test => {
                exact(b, &["check", "passed", "evidence"])
                    && integer(&b["check"], 1)
                    && b["passed"].is_boolean()
                    && words(&b["evidence"], 1000, false)
            }
            Self::Verify => {
                exact(b, &["confirm", "reason"])
                    && b["confirm"].is_boolean()
                    && words(&b["reason"], 1000, false)
            }
            Self::Deploy => {
                exact(b, &["where", "changed"])
                    && words(&b["where"], 1000, false)
                    && words(&b["changed"], 1000, false)
            }
            Self::Notice => {
                exact(b, &["goal_info", "guide", "presentation"])
                    && ["goal_info", "guide", "presentation"]
                        .iter()
                        .all(|k| words(&b[k], 4000, false))
            }
        }
    }
}
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Grant {
    pub(super) did: String,
    pub(super) revision: u64,
    pub(super) operation_key: String,
    pub(super) action: Action,
    #[serde(deserialize_with = "nullable")]
    pub(super) work_id: Option<String>,
    #[serde(deserialize_with = "nullable")]
    pub(super) version: Option<u64>,
    #[serde(deserialize_with = "nullable")]
    pub(super) expected_work_sha256: Option<String>,
    #[serde(deserialize_with = "strict_json")]
    pub(super) public_fields: J,
}
impl Grant {
    pub(super) fn valid(&self, automatic: bool) -> bool {
        !self.did.is_empty()
            && self.revision <= MAX
            && key(&self.operation_key)
            && self.action.automatic() == automatic
            && self.action.public(&self.public_fields)
            && if self.action == Action::Create {
                self.work_id.is_none()
                    && self.version.is_none()
                    && self.expected_work_sha256.is_none()
            } else {
                self.work_id.as_deref().is_some_and(key)
                    && self.version.is_some_and(|v| (1..MAX).contains(&v))
                    && self
                        .expected_work_sha256
                        .as_deref()
                        .is_some_and(|h| hex(h, 64))
            }
    }
    pub(super) fn request(&self) -> Option<Request> {
        if !self.valid(self.action.automatic()) {
            return None;
        }
        let mut body = self.public_fields.clone();
        body["work_cas_version"] = json!(1);
        body["operation_key"] = json!(self.operation_key);
        let path = if let Some(id) = &self.work_id {
            body["version"] = json!(self.version);
            body["expected_work_sha256"] = json!(self.expected_work_sha256);
            format!("{WORKS}/{id}/{}", self.action.route())
        } else {
            WORKS.into()
        };
        Some(Request {
            method: "POST".into(),
            path,
            query: vec![],
            body: noesis_brain::json::parse(&body.to_string()),
        })
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Answer {
    accepted: bool,
    reason: String,
    tick: u64,
}
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct PlanStep {
    step: u64,
    #[serde(rename = "do")]
    task: String,
    by_tick: u64,
    done: bool,
    #[serde(deserialize_with = "nullable")]
    done_tick: Option<u64>,
    note: String,
}
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct CheckResult {
    passed: bool,
    evidence: String,
    tick: u64,
}
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Review {
    by: String,
    reason: String,
    tick: u64,
}
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Deployment {
    #[serde(rename = "where")]
    location: String,
    changed: String,
    built_by: String,
    verified_by: String,
    built_from: Vec<String>,
    tick: u64,
}
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Notice {
    goal_info: String,
    guide: String,
    presentation: String,
    by: String,
    tick: u64,
}

// Declaration order matches the Grid WorkCard JSON.stringify projection.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Card {
    pub(super) work_id: String,
    pub(super) grid: String,
    pub(super) stage: String,
    pub(super) version: u64,
    pub(super) goal: String,
    for_whom: String,
    owner: String,
    owner_kind: String,
    builder: String,
    #[serde(deserialize_with = "nullable")]
    answer: Option<Answer>,
    for_what: String,
    how: String,
    which: Vec<String>,
    checks: Vec<String>,
    plan: Vec<PlanStep>,
    plan_approved: bool,
    results: Vec<Option<CheckResult>>,
    refusals: u64,
    #[serde(deserialize_with = "nullable")]
    last_refusal: Option<Review>,
    #[serde(deserialize_with = "nullable")]
    verified: Option<Review>,
    #[serde(deserialize_with = "nullable")]
    result: Option<Deployment>,
    #[serde(deserialize_with = "nullable")]
    notice: Option<Notice>,
    created_tick: u64,
    updated_tick: u64,
}
impl Card {
    pub(super) fn valid(&self) -> bool {
        let review = |r: &Review| civic(&r.by) && text(&r.reason, 1000, false) && r.tick <= MAX;
        key(&self.work_id)
            && !self.grid.is_empty()
            && matches!(
                self.stage.as_str(),
                "goal"
                    | "define"
                    | "plan"
                    | "build"
                    | "test"
                    | "verify"
                    | "deploy"
                    | "notice"
                    | "done"
                    | "declined"
            )
            && (1..=MAX).contains(&self.version)
            && text(&self.goal, 500, false)
            && text(&self.for_whom, 200, false)
            && civic(&self.owner)
            && civic(&self.builder)
            && matches!(self.owner_kind.as_str(), "person" | "nous")
            && text(&self.for_what, 1000, true)
            && text(&self.how, 1000, true)
            && self.which.len() <= 20
            && self.which.iter().all(|s| text(s, 120, false))
            && self.checks.len() <= 20
            && self.checks.iter().all(|s| text(s, 300, false))
            && self.created_tick <= MAX
            && self.updated_tick <= MAX
            && self.refusals <= MAX
            && self
                .answer
                .as_ref()
                .is_none_or(|a| text(&a.reason, 1000, a.accepted) && a.tick <= MAX)
            && self.plan.len() <= 50
            && self.plan.iter().enumerate().all(|(i, p)| {
                p.step == i as u64 + 1
                    && text(&p.task, 1000, false)
                    && p.by_tick <= MAX
                    && p.done == p.done_tick.is_some()
                    && p.done_tick.is_none_or(|t| t <= MAX)
                    && text(&p.note, 1000, true)
            })
            && self.plan.windows(2).all(|p| p[0].done || !p[1].done)
            && self.results.len() == self.checks.len()
            && self
                .results
                .iter()
                .flatten()
                .all(|r| text(&r.evidence, 1000, false) && r.tick <= MAX)
            && self.last_refusal.as_ref().is_none_or(review)
            && self.verified.as_ref().is_none_or(review)
            && self.result.as_ref().is_none_or(|r| {
                text(&r.location, 1000, false)
                    && text(&r.changed, 1000, false)
                    && civic(&r.built_by)
                    && civic(&r.verified_by)
                    && r.built_from.len() <= 20
                    && r.built_from.iter().all(|x| text(x, 120, false))
                    && r.tick <= MAX
            })
            && self.notice.as_ref().is_none_or(|n| {
                text(&n.goal_info, 4000, false)
                    && text(&n.guide, 4000, false)
                    && text(&n.presentation, 4000, false)
                    && civic(&n.by)
                    && n.tick <= MAX
            })
    }
    pub(super) fn updated_tick(&self) -> u64 {
        self.updated_tick
    }
    pub(super) fn hash(&self) -> String {
        hash(serde_json::to_string(self).expect("valid Work Card"))
    }
    fn accepted(&self) -> bool {
        self.owner == self.builder || self.answer.as_ref().is_some_and(|a| a.accepted)
    }
    fn approved(&self) -> bool {
        self.accepted()
            && self.plan_approved
            && !self.plan.is_empty()
            && !self.checks.is_empty()
            && !self.for_what.is_empty()
            && !self.how.is_empty()
    }
    pub(super) fn has_unrecorded(&self) -> bool {
        self.results.iter().any(Option::is_none)
    }
    fn passed(&self) -> bool {
        self.approved()
            && self.plan.iter().all(|p| p.done)
            && !self.results.is_empty()
            && self
                .results
                .iter()
                .all(|r| r.as_ref().is_some_and(|x| x.passed))
    }
    fn independent(&self) -> bool {
        self.verified
            .as_ref()
            .is_some_and(|v| !v.by.eq_ignore_ascii_case(&self.builder))
    }
    pub(super) fn clock_card(&self) -> bool {
        self.goal == "Check the Grid clock" || self.goal.starts_with("Check the Grid clock (epoch ")
    }
    fn epoch(&self) -> Option<u64> {
        let rest = self
            .goal
            .strip_prefix("Check the Grid clock (epoch ")?
            .strip_suffix(')')?;
        let (epoch, digest) = rest.split_once(", invitation ")?;
        let n = epoch.parse::<u64>().ok()?;
        if n > MAX || n.to_string() != epoch || !hex(digest, 24) {
            return None;
        }
        let expected = hash(format!("{}\0{}\0{epoch}", self.grid, self.owner));
        (digest == &expected[..24]).then_some(n)
    }
    pub(super) fn deadline(&self) -> Option<u64> {
        (self.clock_card() && self.stage == "build")
            .then(|| self.plan.iter().find(|p| !p.done).map(|p| p.by_tick))
            .flatten()
    }
    pub(super) fn expired(&self, tick: u64) -> bool {
        self.clock_card()
            && self.stage == "build"
            && self
                .plan
                .iter()
                .find(|p| !p.done)
                .is_some_and(|p| tick > p.by_tick)
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Binding {
    epoch: u64,
    started_at: u64,
    lifetime_origin: u64,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Detail {
    work_cas_version: u8,
    civic_did: String,
    kind: String,
    lifetime_tick: u64,
    pub(super) work: Card,
    pub(super) work_sha256: String,
    may: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    clock_binding: Option<Binding>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) clock_tick: Option<u64>,
}
impl Detail {
    pub(super) fn valid(&self, who: &str, grid: &str, id: &str) -> bool {
        if self.work_cas_version != 1
            || self.civic_did != who
            || !civic(who)
            || self.kind != "nous"
            || self.lifetime_tick > MAX
            || !self.work.valid()
            || self.work.work_id != id
            || self.work.grid != grid
            || self.work.hash() != self.work_sha256
        {
            return false;
        }
        let owner = self.work.owner == who;
        let builder = self.work.builder == who;
        let mut expected = Vec::new();
        for a in [
            Action::Answer,
            Action::Define,
            Action::Plan,
            Action::PlanApprove,
            Action::Build,
            Action::Test,
            Action::Verify,
            Action::Deploy,
            Action::Notice,
        ] {
            let role = match a {
                Action::Define | Action::Plan => owner || builder,
                Action::PlanApprove => owner,
                Action::Verify => !builder,
                _ => builder,
            };
            if role && a.stage() == self.work.stage {
                expected.push(a.op());
            }
        }
        if self.may.len() != expected.len()
            || !expected.iter().all(|x| self.may.iter().any(|v| v == x))
        {
            return false;
        }
        match (&self.clock_binding, self.clock_tick) {
            (None, None) => true,
            (Some(b), Some(t)) => {
                b.started_at > 0
                    && b.started_at <= MAX
                    && b.epoch <= MAX
                    && t <= MAX
                    && b.lifetime_origin <= MAX
                    && self.lifetime_tick.checked_sub(t) == Some(b.lifetime_origin)
                    && self.work.epoch() == Some(b.epoch)
            }
            _ => false,
        }
    }
    pub(super) fn bound_clock(&self, observed: &J) -> bool {
        let (Some(b), Some(t)) = (&self.clock_binding, self.clock_tick) else {
            return false;
        };
        self.work.epoch() == Some(b.epoch)
            && self.lifetime_tick.checked_sub(t) == Some(b.lifetime_origin)
            && observed["startedAt"].as_u64() == Some(b.started_at)
            && observed["epoch"].as_u64() == Some(b.epoch)
            && observed["tick"]
                .as_u64()
                .is_some_and(|n| (t..=MAX).contains(&n))
    }
    pub(super) fn eligible(&self, g: &Grant, who: &str) -> bool {
        let c = &self.work;
        let a = g.action;
        if !g.valid(a.automatic())
            || g.work_id.as_deref() != Some(&c.work_id)
            || g.version != Some(c.version)
            || g.expected_work_sha256.as_deref() != Some(&self.work_sha256)
            || a.stage() != c.stage
            || !self.may.iter().any(|m| m == a.op())
        {
            return false;
        }
        let owner = c.owner == who;
        let builder = c.builder == who;
        match a {
            Action::Create => false,
            Action::Answer => builder && !owner && c.answer.is_none(),
            Action::Define => (owner || builder) && c.accepted(),
            Action::Plan => {
                (owner || builder)
                    && c.accepted()
                    && !c.checks.is_empty()
                    && !c.plan_approved
                    && !c.for_what.is_empty()
                    && !c.how.is_empty()
            }
            Action::PlanApprove => {
                owner
                    && c.accepted()
                    && !c.plan.is_empty()
                    && !c.checks.is_empty()
                    && !c.plan_approved
                    && !c.for_what.is_empty()
                    && !c.how.is_empty()
                    && c.plan.iter().all(|p| !p.done)
            }
            Action::Verify => !builder && c.passed() && c.verified.is_none(),
            Action::Notice => {
                builder
                    && c.passed()
                    && c.independent()
                    && c.notice.is_none()
                    && c.result.as_ref().is_some_and(|r| {
                        r.built_by == who
                            && c.verified.as_ref().is_some_and(|v| r.verified_by == v.by)
                            && r.built_from == c.which
                    })
            }
            _ => {
                builder
                    && c.approved()
                    && c.result.is_none()
                    && c.notice.is_none()
                    && match a {
                        Action::Build => c
                            .plan
                            .iter()
                            .find(|p| !p.done)
                            .is_some_and(|p| Some(p.step) == g.public_fields["step"].as_u64()),
                        Action::Test => {
                            c.plan.iter().all(|p| p.done)
                                && c.results
                                    .iter()
                                    .position(Option::is_none)
                                    .or_else(|| {
                                        c.results
                                            .iter()
                                            .position(|r| r.as_ref().is_some_and(|r| !r.passed))
                                    })
                                    .is_some_and(|i| {
                                        Some(i as u64 + 1) == g.public_fields["check"].as_u64()
                                    })
                        }
                        Action::Deploy => c.passed() && c.independent(),
                        _ => false,
                    }
            }
        }
    }
    pub(super) fn clock_body(&self, a: Action, observed: &J) -> Option<J> {
        let c = &self.work;
        let now = observed["tick"].as_u64()?;
        if !self.bound_clock(observed)
            || c.checks != [CHECK]
            || c.plan.len() != 1
            || c.plan[0].task != CHECK
            || c.for_what != "Check that the simulated Grid clock is running."
            || c.how != "Read the Grid clock endpoint and record its observed tick."
            || c.which != [CLOCK]
            || !c.approved()
        {
            return None;
        }
        let step = &c.plan[0];
        if a == Action::Build {
            return (!step.done && (c.updated_tick..=step.by_tick).contains(&now))
                .then(|| json!({"step":1,"note":CLOCK_NOTE}));
        }
        let done = step.done_tick?;
        if !step.done || step.note != CLOCK_NOTE || done > step.by_tick || now < done {
            return None;
        }
        let evidence = format!("{CLOCK} reached at least tick {done}.");
        if a == Action::Test {
            return c.results[0]
                .as_ref()
                .is_none_or(|r| !r.passed)
                .then(|| json!({"check":1,"passed":true,"evidence":evidence}));
        }
        let r = c.results[0].as_ref()?;
        if !r.passed || now < r.tick {
            return None;
        }
        if r.evidence != evidence || r.tick < done {
            return (a==Action::Verify).then(||json!({"confirm":false,"reason":"Recorded evidence does not match the approved clock observation."}));
        }
        match a {
            Action::Verify => Some(json!({"confirm":true,"reason":CLOCK_VERIFY})),
            Action::Deploy => Some(deploy_body()),
            _ => None,
        }
    }
}
#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Listing {
    work_cas_version: u8,
    civic_did: String,
    kind: String,
    lifetime_tick: u64,
    pub(super) works: Vec<Card>,
    count: usize,
}
impl Listing {
    pub(super) fn valid(&self, who: &str, grid: &str, role: &str) -> bool {
        let mut seen = std::collections::HashSet::new();
        self.work_cas_version == 1
            && self.civic_did == who
            && civic(who)
            && self.kind == "nous"
            && self.lifetime_tick <= MAX
            && self.count == self.works.len()
            && self.works.iter().all(|c| {
                c.valid()
                    && c.grid == grid
                    && seen.insert(&c.work_id)
                    && match role {
                        "owner" => c.owner == who,
                        "builder" => c.builder == who,
                        "verify" => c.builder != who && c.stage == "verify",
                        _ => false,
                    }
            })
    }
}
pub(super) fn deploy_body() -> J {
    json!({"where":"This Work Card, in its recorded build notes and test evidence.","changed":"The completed plan and passing checks are recorded here, with independent verification."})
}

fn resulting(
    g: &Grant,
    before: Option<&Card>,
    after: &Card,
    who: &str,
    grid: &str,
) -> Option<Card> {
    let b = &g.public_fields;
    let now = after.updated_tick;
    if g.action == Action::Create {
        return Some(Card {
            work_id: after.work_id.clone(),
            grid: grid.into(),
            stage: if b["builder"] == who {
                "define"
            } else {
                "goal"
            }
            .into(),
            version: 1,
            goal: b["goal"].as_str()?.into(),
            for_whom: b["for_whom"].as_str()?.into(),
            owner: who.into(),
            owner_kind: "nous".into(),
            builder: b["builder"].as_str()?.into(),
            answer: None,
            for_what: String::new(),
            how: String::new(),
            which: vec![],
            checks: vec![],
            plan: vec![],
            plan_approved: false,
            results: vec![],
            refusals: 0,
            last_refusal: None,
            verified: None,
            result: None,
            notice: None,
            created_tick: now,
            updated_tick: now,
        });
    }
    let mut c = before?.clone();
    if c.clock_card()
        && matches!(
            g.action,
            Action::Build | Action::Test | Action::Verify | Action::Deploy
        )
        && now < c.updated_tick
    {
        return None;
    }
    c.version = c.version.checked_add(1)?;
    c.updated_tick = now;
    let strings = |key: &str| serde_json::from_value::<Vec<String>>(b[key].clone()).ok();
    match g.action {
        Action::Create => return None,
        Action::Answer => {
            let accepted = b["accept"].as_bool()?;
            c.stage = if accepted { "define" } else { "declined" }.into();
            c.answer = Some(Answer {
                accepted,
                reason: b["reason"].as_str()?.into(),
                tick: now,
            });
        }
        Action::Define => {
            c.stage = "plan".into();
            c.for_what = b["for_what"].as_str()?.into();
            c.how = b["how"].as_str()?.into();
            c.which = strings("which")?;
            c.checks = strings("checks")?;
            c.results = vec![None; c.checks.len()];
        }
        Action::Plan => {
            c.plan = b["steps"]
                .as_array()?
                .iter()
                .enumerate()
                .map(|(i, s)| {
                    Some(PlanStep {
                        step: i as u64 + 1,
                        task: s["do"].as_str()?.into(),
                        by_tick: s["by_tick"].as_u64()?,
                        done: false,
                        done_tick: None,
                        note: String::new(),
                    })
                })
                .collect::<Option<_>>()?;
            c.plan_approved = false;
        }
        Action::PlanApprove => {
            c.stage = "build".into();
            c.plan_approved = true;
        }
        Action::Build => {
            let clock_card = c.clock_card();
            let p = c
                .plan
                .get_mut(usize::try_from(b["step"].as_u64()?.checked_sub(1)?).ok()?)?;
            if clock_card && now > p.by_tick {
                return None;
            }
            p.done = true;
            p.done_tick = Some(now);
            p.note = b["note"].as_str()?.into();
            c.stage = if c.plan.iter().all(|p| p.done) {
                "test"
            } else {
                "build"
            }
            .into();
        }
        Action::Test => {
            let r = c
                .results
                .get_mut(usize::try_from(b["check"].as_u64()?.checked_sub(1)?).ok()?)?;
            *r = Some(CheckResult {
                passed: b["passed"].as_bool()?,
                evidence: b["evidence"].as_str()?.into(),
                tick: now,
            });
            c.stage = if c
                .results
                .iter()
                .all(|r| r.as_ref().is_some_and(|x| x.passed))
            {
                "verify"
            } else {
                "test"
            }
            .into();
        }
        Action::Verify => {
            let review = Review {
                by: who.into(),
                reason: b["reason"].as_str()?.into(),
                tick: now,
            };
            if b["confirm"].as_bool()? {
                c.verified = Some(review);
                c.stage = "deploy".into();
            } else {
                c.stage = "test".into();
                c.results = vec![None; c.results.len()];
                c.refusals = c.refusals.checked_add(1)?;
                c.last_refusal = Some(review);
            }
        }
        Action::Deploy => {
            c.stage = "notice".into();
            c.result = Some(Deployment {
                location: b["where"].as_str()?.into(),
                changed: b["changed"].as_str()?.into(),
                built_by: who.into(),
                verified_by: c.verified.as_ref()?.by.clone(),
                built_from: c.which.clone(),
                tick: now,
            });
        }
        Action::Notice => {
            c.stage = "done".into();
            c.notice = Some(Notice {
                goal_info: b["goal_info"].as_str()?.into(),
                guide: b["guide"].as_str()?.into(),
                presentation: b["presentation"].as_str()?.into(),
                by: who.into(),
                tick: now,
            });
        }
    }
    Some(c)
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Receipt {
    operation_key: String,
    action: String,
    work_id: String,
    civic_did: String,
    #[serde(deserialize_with = "nullable")]
    base_version: Option<u64>,
    #[serde(deserialize_with = "nullable")]
    base_work_sha256: Option<String>,
    #[serde(deserialize_with = "strict_json")]
    request: J,
    result_version: u64,
    result_work_sha256: String,
    work: Card,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Envelope {
    work_cas_version: u8,
    civic_did: String,
    ok: Option<bool>,
    receipt: Receipt,
}
pub(super) fn receipt(
    g: &Grant,
    before: Option<&Card>,
    who: &str,
    grid: &str,
    text: &str,
    status: Option<i64>,
) -> Option<Card> {
    if !g.valid(g.action.automatic()) || !civic(who) || grid.is_empty() {
        return None;
    }
    if g.action == Action::Create {
        if before.is_some() {
            return None;
        }
    } else {
        let c = before?;
        if !c.valid()
            || c.grid != grid
            || g.work_id.as_deref() != Some(&c.work_id)
            || g.version != Some(c.version)
            || g.expected_work_sha256.as_deref() != Some(&c.hash())
        {
            return None;
        }
    }
    let e: Envelope = serde_json::from_str(text).ok()?;
    let r = e.receipt;
    if e.work_cas_version != 1
        || e.civic_did != who
        || status.is_some_and(|s| s != if g.action == Action::Create { 201 } else { 200 })
        || e.ok != status.map(|_| true)
        || r.operation_key != g.operation_key
        || r.action != g.action.operation()
        || r.civic_did != who
        || !key(&r.work_id)
        || g.work_id.as_ref().is_some_and(|id| id != &r.work_id)
        || r.base_version != g.version
        || r.base_work_sha256 != g.expected_work_sha256
        || r.request != g.public_fields
        || r.result_version != g.version.unwrap_or(0).checked_add(1)?
        || !r.work.valid()
        || r.work.work_id != r.work_id
        || r.work.version != r.result_version
        || r.work.hash() != r.result_work_sha256
    {
        return None;
    }
    (resulting(g, before, &r.work, who, grid)? == r.work).then_some(r.work)
}

pub(super) fn read(path: String, query: Vec<(String, String)>) -> Request {
    Request {
        method: "GET".into(),
        path,
        query,
        body: None,
    }
}
pub(super) fn versioned(name: &str, value: &str) -> Vec<(String, String)> {
    vec![("work_cas".into(), "1".into()), (name.into(), value.into())]
}
pub(super) fn detail_read(id: &str) -> Request {
    read(
        format!("{WORKS}/{id}"),
        vec![("work_cas".into(), "1".into())],
    )
}
pub(super) fn list_read(role: &str) -> Request {
    let mut q = versioned("role", role);
    q.push(("limit".into(), "200".into()));
    read(WORKS.into(), q)
}
pub(super) fn receipt_read(key: &str) -> Request {
    read(WORKS.into(), versioned("receipt_operation_key", key))
}
