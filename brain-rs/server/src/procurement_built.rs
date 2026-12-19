//! Typed first-design completion protocol. No automation scheduler calls it and it does not
//! grant an independent permission. The trusted caller must retain the accepted design receipt.
use crate::grid_tools::{GridCaller, Request};
use noesis_brain::json::Value;
use serde_json::Value as Json;

const MINE: &str = "/api/v1/procurement/contracts/mine";

#[derive(Debug, PartialEq, Eq)]
pub struct AcceptedFirstDesign {
    contract_id: String,
    design_sha256: String,
}

fn lower_hex(value: &str, len: usize) -> bool {
    value.len() == len && value.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

fn uuid(value: &str) -> bool {
    let widths = [8, 4, 4, 4, 12];
    let parts: Vec<_> = value.split('-').collect();
    parts.len() == widths.len() && parts.iter().zip(widths).all(|(p, w)| lower_hex(p, w))
}

impl AcceptedFirstDesign {
    /// Bind an actual successful procurement_design response to its requested contract.
    pub fn from_design_response(contract_id: &str, status: i64, body: &str) -> Option<Self> {
        if status != 200 || !uuid(contract_id) {
            return None;
        }
        let response: Json = serde_json::from_str(body).ok()?;
        let hash = response.get("design_sha256")?.as_str()?;
        if !response.get("ok")?.as_bool()? || !lower_hex(hash, 64) {
            return None;
        }
        Some(Self { contract_id: contract_id.into(), design_sha256: hash.into() })
    }
}

#[derive(Debug, PartialEq, Eq)]
pub enum BuildResult {
    Built,
    AlreadyBuilt,
    Pending,
}

fn mine_status(body: &str, design: &AcceptedFirstDesign) -> Option<bool> {
    let body: Json = serde_json::from_str(body).ok()?;
    // An older Grid ignores the conditional request body. Never send to it.
    if body.get("first_design_cas_version")?.as_u64()? != 1 {
        return None;
    }
    let mut matches = body.get("contracts")?.as_array()?.iter().filter(|row| row.get("contract_id").and_then(Json::as_str) == Some(&design.contract_id));
    let row = matches.next()?;
    if matches.next().is_some()
        || row.get("design_sha256")?.as_str()? != design.design_sha256
        || row.get("returned_count")?.as_u64()? != 0
        || row.get("parcel_id")?.as_str()?.is_empty()
    {
        return None;
    }
    match row.get("status")?.as_str()? {
        "active" => Some(false),
        "built" => Some(true),
        _ => None,
    }
}

/// P-GOALBUILD-01/02. The existing authorized GridCaller performs both requests with the same
/// Nous identity. An uncertain reply stays pending; a later exact read can establish it is built.
/// This function neither obtains authorization nor exposes the operation as a model tool.
pub async fn complete_first_design(
    caller: &dyn GridCaller, design: &AcceptedFirstDesign, current: impl Fn() -> bool,
) -> BuildResult {
    if !current() { return BuildResult::Pending; }
    let read = Request { method: "GET".into(), path: MINE.into(), query: vec![("first_design_cas".into(), "1".into())], body: None };
    let Ok((200, body)) = caller.call(read).await else { return BuildResult::Pending };
    match mine_status(&body, design) {
        Some(true) => return BuildResult::AlreadyBuilt,
        Some(false) => {},
        None => return BuildResult::Pending,
    }
    let write = Request {
        method: "POST".into(),
        path: format!("/api/v1/procurement/contracts/{}/built", design.contract_id),
        query: vec![],
        body: Some(Value::Object(vec![
            ("expected_design_sha256".into(), Value::Str(design.design_sha256.clone())),
            ("expected_returned_count".into(), Value::Int(0)),
        ])),
    };
    let Some(permit) = crate::stage0_dispatch::IndependentPermit::issue(
        crate::stage0_dispatch::Workflow::Procurement, "procurement_built",
        Some(&design.contract_id), write.clone(),
    ) else { return BuildResult::Pending };
    let Ok((200, body)) = permit.send(caller, write, current).await else { return BuildResult::Pending };
    let Ok(value) = serde_json::from_str::<Json>(&body) else { return BuildResult::Pending };
    if value.get("ok").and_then(Json::as_bool) == Some(true)
        && value.get("status").and_then(Json::as_str) == Some("built")
        && value.get("design_sha256").and_then(Json::as_str) == Some(&design.design_sha256)
        && value.get("returned_count").and_then(Json::as_u64) == Some(0)
    {
        BuildResult::Built
    } else {
        BuildResult::Pending
    }
}
