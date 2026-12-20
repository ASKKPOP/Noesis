//! The verified Work's card-resident deployment receipt. This is an independent,
//! callable executor used by configured automatic Work. There is no model, private
//! memory access, external deployment, or notice publication in this path.

use super::{is_work_id, joined_caller, WorkMode};
use crate::brain::Brain;
use crate::grid::GridLink;
use crate::grid_tools::{GridCaller, Request};
use noesis_brain::json::Value;
use serde::{Deserialize, Deserializer};

const WHERE: &str = "This Work Card, in its recorded build notes and test evidence.";
const CHANGED: &str =
    "The completed plan and passing checks are recorded here, with independent verification.";
const MAX_SAFE_VERSION: i64 = 9_007_199_254_740_991;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ReceiptOutcome {
    /// Prerequisites failed before dispatch.
    Refused,
    /// The request was dispatched; an exact receipt did not arrive. Reread the card.
    Unacknowledged,
    /// The Grid returned the expected next Work Card with the recorded receipt.
    Recorded,
}

#[derive(Deserialize, PartialEq, Eq)]
struct Answer {
    accepted: bool,
    reason: String,
    tick: i64,
}

#[derive(Deserialize, PartialEq, Eq)]
struct PlanStep {
    step: usize,
    #[serde(rename = "do")]
    task: String,
    by_tick: i64,
    done: bool,
    done_tick: Option<i64>,
    note: String,
}

#[derive(Deserialize, PartialEq, Eq)]
struct CheckResult {
    passed: bool,
    evidence: String,
    tick: i64,
}

#[derive(Deserialize, PartialEq, Eq)]
struct Verified {
    by: String,
    reason: String,
    tick: i64,
}

#[derive(Deserialize)]
struct Deployment {
    #[serde(rename = "where")]
    location: String,
    changed: String,
    built_by: String,
    verified_by: String,
    built_from: Vec<String>,
    tick: i64,
}

// Work Cards include these nullable fields even when no record exists. Missing fields
// are malformed, unlike serde's default treatment of absent Option fields.
fn nullable<'de, D: Deserializer<'de>, T: Deserialize<'de>>(d: D) -> Result<Option<T>, D::Error> {
    Option::deserialize(d)
}

#[derive(Deserialize)]
struct Card {
    work_id: String,
    grid: String,
    stage: String,
    version: i64,
    owner: String,
    owner_kind: String,
    builder: String,
    goal: String,
    for_whom: String,
    for_what: String,
    how: String,
    which: Vec<String>,
    #[serde(deserialize_with = "nullable")]
    answer: Option<Answer>,
    checks: Vec<String>,
    plan: Vec<PlanStep>,
    plan_approved: bool,
    results: Vec<Option<CheckResult>>,
    #[serde(deserialize_with = "nullable")]
    verified: Option<Verified>,
    #[serde(deserialize_with = "nullable")]
    result: Option<Deployment>,
    #[serde(deserialize_with = "nullable")]
    notice: Option<serde_json::Value>,
    updated_tick: i64,
}

#[derive(Deserialize)]
struct Viewer {
    civic_did: String,
    kind: String,
    may: Vec<String>,
}

#[derive(Deserialize)]
struct Detail {
    work: Card,
    you: Viewer,
}

#[derive(Deserialize)]
struct Receipt {
    work: Card,
}

fn civic_did(did: &str) -> bool {
    did.strip_prefix("did:civic:noesis:").is_some_and(|suffix| {
        !suffix.is_empty()
            && did.len() <= 255
            && suffix
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b':' | b'_' | b'-'))
    })
}

fn text(value: &str, max: usize) -> bool {
    !value.trim().is_empty() && value.encode_utf16().count() <= max
}

fn known_reference(path: &str) -> bool {
    matches!(
        path,
        "/api/v1/grid/clock"
            | "/api/v1/grid/regions"
            | "/api/v1/zoning/zones"
            | "/api/v1/physics/environments"
            | "/api/v1/eais/records"
            | "/api/v1/library/entries"
    ) || ["/api/v1/grid/regions/", "/api/v1/library/entries/"]
        .into_iter()
        .any(|prefix| {
            path.strip_prefix(prefix).is_some_and(|id| {
                !id.is_empty()
                    && id.len() <= 120
                    && id != "."
                    && id != ".."
                    && id.bytes().all(|b| {
                        b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~')
                    })
            })
        })
}

/// The configured joined Work's reference appendix is made from actual public reads.
/// Restrict this receipt to notes and test evidence present on the card with that
/// appendix; a bare model assertion or private artifact title does not qualify.
fn card_evidence(value: &str) -> bool {
    if !text(value, 1000) {
        return false;
    }
    let Some((note, appendix)) = value.split_once("\nJoined Grid references:\n") else {
        return false;
    };
    !note.trim().is_empty()
        && !appendix.is_empty()
        && appendix.lines().all(|line| {
            let Some((path, digest)) = line.split_once(" (SHA-256 prefix ") else {
                return false;
            };
            let Some(digest) = digest.strip_suffix(')') else {
                return false;
            };
            known_reference(path)
                && digest.len() == 16
                && digest
                    .bytes()
                    .all(|b| b.is_ascii_digit() || matches!(b, b'a'..=b'f'))
        })
}

fn eligible(card: &Card, me: &str, grid: &str, id: &str, version: i64) -> bool {
    card.work_id == id
        && card.grid == grid
        && card.version == version
        && card.stage == "deploy"
        && card.builder == me
        && card.owner_kind == "person"
        && civic_did(&card.owner)
        && !card.owner.eq_ignore_ascii_case(me)
        && card
            .answer
            .as_ref()
            .is_some_and(|a| a.accepted && a.tick >= 0)
        && card.plan_approved
        && card.result.is_none()
        && card.notice.is_none()
        && text(&card.goal, 500)
        && text(&card.for_what, 1000)
        && text(&card.how, 1000)
        && (1..=50).contains(&card.plan.len())
        && card.plan.iter().enumerate().all(|(n, step)| {
            step.step == n + 1
                && step.done
                && step.by_tick >= 0
                && step.done_tick.is_some_and(|tick| tick >= 0)
                && text(&step.task, 1000)
                && card_evidence(&step.note)
        })
        && (1..=20).contains(&card.checks.len())
        && card.checks.iter().all(|check| text(check, 300))
        && card.results.len() == card.checks.len()
        && card.results.iter().all(|result| {
            result.as_ref().is_some_and(|result| {
                result.passed && result.tick >= 0 && card_evidence(&result.evidence)
            })
        })
        && card.verified.as_ref().is_some_and(|verified| {
            civic_did(&verified.by)
                && !verified.by.eq_ignore_ascii_case(me)
                && !verified.by.eq_ignore_ascii_case(&card.owner)
                && text(&verified.reason, 1000)
                && verified.tick >= 0
        })
}

pub(crate) fn fixed_projection(card:&serde_json::Value,me:&str,grid:&str)->Option<serde_json::Value>{
    let row:Card=serde_json::from_value(card.clone()).ok()?;
    eligible(&row,me,grid,&row.work_id,row.version).then(||serde_json::json!({"where":WHERE,"changed":CHANGED}))
}

fn acknowledged(before: &Card, after: &Card) -> bool {
    let Some(verified) = &before.verified else {
        return false;
    };
    after.work_id == before.work_id
        && after.grid == before.grid
        && after.version == before.version + 1
        && after.stage == "notice"
        && after.notice.is_none()
        && after.builder == before.builder
        && after.owner == before.owner
        && after.owner_kind == before.owner_kind
        && after.goal == before.goal
        && after.for_whom == before.for_whom
        && after.for_what == before.for_what
        && after.how == before.how
        && after.which == before.which
        && after.answer == before.answer
        && after.plan == before.plan
        && after.plan_approved == before.plan_approved
        && after.checks == before.checks
        && after.results == before.results
        && after.verified == before.verified
        && after.result.as_ref().is_some_and(|result| {
            result.location == WHERE
                && result.changed == CHANGED
                && result.built_by == before.builder
                && result.verified_by == verified.by
                && result.built_from == before.which
                && result.tick == after.updated_tick
                && result.tick >= 0
        })
}

/// P-GOALDEPLOY-01: dispatch only from the named joined identity, a fresh exact
/// authorized and independently verified Work version, with current automatic mode.
/// P-GOALDEPLOY-02: the request is a fixed card-resident receipt only; only the exact
/// resulting next version, stage and lineage can establish success.
pub async fn record_card_receipt(
    brain: &Brain,
    link: &GridLink,
    id: &str,
    version: i64,
    revision: u64,
) -> ReceiptOutcome {
    use ReceiptOutcome::*;
    let current = || {
        brain
            .grid
            .get()
            .is_some_and(|joined| std::ptr::eq(joined.as_ref(), link))
            && brain.autonomy.configured()
            && WorkMode::ConfiguredAutomatic(revision).active(brain)
    };
    let me = link.tokens.civic_did();
    if !is_work_id(id) || !(1..MAX_SAFE_VERSION).contains(&version) || !civic_did(me) || !current()
    {
        return Refused;
    }
    let Some(caller) = joined_caller(link) else {
        return Refused;
    };
    let path = format!("/api/v1/works/{id}");
    let Ok((200, raw)) = caller
        .call(Request {
            method: "GET".into(),
            path: path.clone(),
            query: vec![],
            body: None,
        })
        .await
    else {
        return Refused;
    };
    let Ok(detail) = serde_json::from_str::<Detail>(&raw) else {
        return Refused;
    };
    let Detail { work, you } = detail;
    if you.civic_did != me
        || you.kind != "nous"
        || you.may != ["deploy"]
        || !eligible(&work, me, &brain.grid_name, id, version)
        || !current()
    {
        return Refused;
    }
    let payload = Value::Object(vec![
        ("version".into(), Value::Int(version)),
        ("where".into(), Value::Str(WHERE.into())),
        ("changed".into(), Value::Str(CHANGED.into())),
    ]);
    let request = Request {
        method: "POST".into(),
        path: format!("{path}/deploy"),
        query: vec![],
        body: Some(payload),
    };
    let Some(permit) = crate::stage0_dispatch::IndependentPermit::issue(
        crate::stage0_dispatch::Workflow::Work, "work_deploy", Some(id), request.clone(),
    ) else {
        return Refused;
    };
    let Ok((200, raw)) = permit.send(&caller, request, current).await else {
        return Unacknowledged;
    };
    let Ok(receipt) = serde_json::from_str::<Receipt>(&raw) else {
        return Unacknowledged;
    };
    if acknowledged(&work, &receipt.work) {
        Recorded
    } else {
        Unacknowledged
    }
}

#[cfg(test)]
mod tests;
