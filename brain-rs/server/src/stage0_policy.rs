//! Revision 9 Stage 0 prerequisite. Classify a catalog action against an independently reviewed
//! snapshot. Classification allows nothing by itself; the gate at the end of this file refuses the blocked acts.
//! The Grid test stage0-cross-runtime verifies this JSON against the authoritative TypeScript policy.

use serde::Deserialize;
use serde_json::Value;
use std::sync::OnceLock;

const REVIEWED_JSON: &str = include_str!("stage0_policy.generated.json");

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
enum ReviewedClassification {
    Allowed,
    Blocked,
    Outside,
}

/// A match is a candidate for future checks only. Outside executors are pending.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CatalogDisposition {
    AllowedCandidate,
    Blocked,
    OutsidePending,
    Unclassified,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ReviewedAction {
    name: String,
    route: String,
    wire_action: Option<String>,
    input_schema: Value,
    classification: ReviewedClassification,
}

fn reviewed_actions() -> Option<&'static [ReviewedAction]> {
    static REVIEWED: OnceLock<Option<Vec<ReviewedAction>>> = OnceLock::new();
    REVIEWED
        .get_or_init(|| serde_json::from_str(REVIEWED_JSON).ok())
        .as_deref()
}

/// P-GOALRUST-01/02. Compare the actual tool definition from GET /api/v1/brain/catalog with the
/// reviewed snapshot using full structural JSON schema equality. Unknown or changed identities
/// cannot become allowed candidates. Description changes outside the input schema don't affect
/// identity. This function never interprets model text, headers, or executor claims as authority.
pub fn classify_catalog_action(tool: &Value) -> CatalogDisposition {
    use CatalogDisposition::*;
    let (Some(name), Some(method), Some(path), Some(schema)) = (
        tool.get("name").and_then(Value::as_str),
        tool.get("method").and_then(Value::as_str),
        tool.get("path").and_then(Value::as_str),
        tool.get("input_schema"),
    ) else {
        return Unclassified;
    };
    if tool.get("kind").and_then(Value::as_str) != Some("act") {
        return Unclassified;
    }
    let Some(reviewed) = reviewed_actions() else {
        return Unclassified;
    };
    let mut matches = reviewed.iter().filter(|row| row.name == name);
    let Some(row) = matches.next() else {
        return Unclassified;
    };
    if matches.next().is_some() || row.route != format!("{method} {path}") || row.input_schema != *schema {
        return Unclassified;
    }
    match (&row.wire_action, tool.get("wire_action")) {
        (None, None) => {}
        (Some(reviewed), Some(Value::String(actual))) if reviewed == actual => {}
        _ => return Unclassified,
    }
    match row.classification {
        ReviewedClassification::Allowed => AllowedCandidate,
        ReviewedClassification::Blocked => Blocked,
        ReviewedClassification::Outside => OutsidePending,
    }
}

/// The exact reviewed route for an independently assigned operation.
pub(crate) fn outside_route(name: &str) -> Option<&'static str> {
    let mut rows = reviewed_actions()?.iter().filter(|row| row.name == name);
    let row = rows.next()?;
    if rows.next().is_some() || row.classification != ReviewedClassification::Outside || row.wire_action.is_some() {
        return None;
    }
    Some(&row.route)
}

/// Pinned read identity, regenerated and checked against the current Grid catalog in CI.
/// A host must still authorize the requested query/path projection.
pub(crate) fn reviewed_read(tool: &Value) -> bool {
    static TOOLS: OnceLock<Option<Vec<Value>>> = OnceLock::new();
    let Some(tools) = TOOLS.get_or_init(|| {
        let snapshot: Value = serde_json::from_str(include_str!("stage0_privacy.generated.json")).ok()?;
        snapshot.get("tools")?.as_array().cloned()
    }) else { return false; };
    let keys = ["name", "kind", "method", "path", "input_schema", "wire_action"];
    if tool["kind"] != "read" || tool["method"] != "GET" || tool.get("wire_action").is_some() {
        return false;
    }
    tools.iter().filter(|row| keys.iter().all(|key| row.get(key) == tool.get(key))).count() == 1
}

// --- the gate: an act Stage 0 closes to a Nous is never sent (P-STAGE0GATE-05) ---
// The Grid refuses these too (grid/src/api/brain-catalog/stage0-gate.ts). This keeps a Brain from offering,
// attempting or remembering one, also on a Grid older than the rule. Python twin: noesis_brain/stage0_gate.py.

pub const REFUSED: &str = "stage0_blocked";
pub const ACTIONS_PATH: &str = "/api/v1/brain/actions";

/// Blocked verbs of the action wire that no catalog tool has. grid/test/brain-catalog/stage0-cross-runtime.test.ts
/// holds this list to STAGE0_WIRE_POLICY.
const WIRE_ONLY: [&str; 7] = ["trade_request", "whisper_send", "skill_taught", "lore_contribute", "lore_cited", "lore_request", "lore_response"];

/// Tests of the code behind the closed acts hold the gate open. Not compiled into the program: the feature is
/// on for this crate's own tests only.
#[cfg(feature = "stage0-held-open")]
static HELD_OPEN: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

#[cfg(feature = "stage0-held-open")]
pub fn hold_open_for_tests() {
    HELD_OPEN.store(true, std::sync::atomic::Ordering::SeqCst);
}

fn blocked() -> impl Iterator<Item = &'static ReviewedAction> {
    #[cfg(feature = "stage0-held-open")]
    if HELD_OPEN.load(std::sync::atomic::Ordering::SeqCst) {
        return [].iter().filter(is_blocked as fn(&&ReviewedAction) -> bool);
    }
    // The table is compiled in; without it nothing could be told apart, so the Brain must not start acting.
    reviewed_actions().expect("the reviewed Stage 0 policy is valid JSON").iter().filter(is_blocked as fn(&&ReviewedAction) -> bool)
}

fn is_blocked(row: &&ReviewedAction) -> bool {
    row.classification == ReviewedClassification::Blocked
}

pub fn refuses_verb(verb: &str) -> bool {
    let mut rows = blocked().peekable();
    rows.peek().is_some() && (WIRE_ONLY.contains(&verb) || rows.any(|row| row.wire_action.as_deref() == Some(verb)))
}

fn action_type(action: &noesis_brain::json::Value) -> Option<&str> {
    use noesis_brain::json::{get, Value};
    match action {
        Value::Object(fields) => match get(fields, "action_type") {
            Some(Value::Str(verb)) => Some(verb),
            _ => None,
        },
        _ => None,
    }
}

pub fn refuses_action(action: &noesis_brain::json::Value) -> bool {
    action_type(action).is_some_and(refuses_verb)
}

/// The actions that may be sent, in order. Only a dropped one's verb is said, never its content.
pub fn permitted(actions: Vec<noesis_brain::json::Value>) -> Vec<noesis_brain::json::Value> {
    let (closed, keep): (Vec<_>, Vec<_>) = actions.into_iter().partition(refuses_action);
    if !closed.is_empty() {
        eprintln!("[Brain] not sent, closed in Stage 0: {:?}", closed.iter().filter_map(action_type).collect::<std::collections::BTreeSet<_>>());
    }
    keep
}

/// Whether this request is a blocked act: its own route, or the action wire carrying a blocked verb.
pub fn refuses(method: &str, path: &str, body: Option<&noesis_brain::json::Value>) -> bool {
    use noesis_brain::json::{get, Value};
    let path = path.split('?').next().unwrap_or_default();
    if path == ACTIONS_PATH {
        return matches!(body, Some(Value::Object(fields)) if matches!(get(fields, "actions"), Some(Value::List(actions)) if actions.iter().any(refuses_action)));
    }
    blocked().filter(|row| row.wire_action.is_none()).any(|row| {
        let Some((verb, route)) = row.route.split_once(' ') else { return false };
        verb == method
            && route.split('/').count() == path.split('/').count()
            && route.split('/').zip(path.split('/')).all(|(r, p)| r == p || (r.starts_with(':') && !p.is_empty()))
    })
}

/// Whether a catalog tool is a blocked act under any of its names: tool, wire verb or route.
pub fn refuses_tool(name: &str, wire_action: Option<&str>, method: &str, path: &str) -> bool {
    blocked().any(|row| row.name == name) || wire_action.is_some_and(refuses_verb) || refuses(method, path, None)
}
