//! Revision 9 Stage 0 prerequisite. Classify a catalog action against an independently reviewed
//! snapshot. No caller, network transport, permission, or executor is activated by classification.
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
