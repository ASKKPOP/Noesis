//! Trusted Stage 0 request boundary. A model tool never receives these capabilities.
//! A workflow must establish the provenance of its approved projection before issuing
//! a permit. Exact request equality then prevents substitutions at the transport boundary.

use crate::grid_tools::{quote, GridCaller, Request};
use crate::stage0_policy::outside_route;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Workflow {
    Obligations,
    Police,
    Court,
    Polis,
    Procurement,
    Work,
    Library,
    Market,
    Registry,
    Governance,
}

fn owner(operation: &str) -> Option<Workflow> {
    use Workflow::*;
    Some(match operation {
        "dues_pay" | "iou_pay" => Obligations,
        "police_complaint" | "police_investigate_complaint" | "police_investigate_dispute"
        | "police_charge" | "police_execute_sanction" => Police,
        "court_vote" => Court,
        "bill_draft" | "bill_cosponsor" | "session_argument" | "appeal_sanction" => Polis,
        "procurement_bid" | "procurement_take" | "procurement_design" | "procurement_built" => Procurement,
        "work_create" | "work_answer" | "work_define" | "work_plan" | "work_plan_approve"
        | "work_build" | "work_test" | "work_verify" | "work_deploy" | "work_notice" => Work,
        "library_curate" => Library,
        "market_confirm_settlement" | "market_dispute" => Market,
        "registry_type_b_finalize" | "registry_type_b_bond_refund" => Registry,
        "governance_propose" | "governance_ballot_commit" | "governance_ballot_reveal" => Governance,
        _ => return None,
    })
}

fn target_segment(operation: &str, target: &str) -> Option<String> {
    if target.is_empty() || matches!(target, "." | "..")
        || target.contains(['/', '\\', '?', '#', '%'])
        || target.chars().any(|c| c.is_whitespace() || c.is_control())
    {
        return None;
    }
    let encoded = quote(target);
    Some(if operation == "governance_ballot_reveal" {
        encoded.replace("%3A", ":")
    } else {
        encoded
    })
}

fn exact_route(operation: &str, target: Option<&str>, request: &Request) -> bool {
    let Some(route) = outside_route(operation) else { return false };
    let Some((method, template)) = route.split_once(' ') else { return false };
    let mut found = false;
    let mut segments = Vec::new();
    for segment in template.split('/') {
        if segment.starts_with(':') {
            if found { return false; }
            found = true;
            let Some(encoded) = target.and_then(|id| target_segment(operation, id)) else { return false };
            segments.push(encoded);
        } else {
            segments.push(segment.to_owned());
        }
    }
    found == target.is_some() && method == request.method
        && segments.join("/") == request.path && request.query.is_empty()
        && matches!(request.body, Some(noesis_brain::json::Value::Object(_)))
}

/// P-GOALBOUND-01. Only the named workflow and exact catalog route can issue a capability.
/// The approved body and route must be derived by the caller from authoritative job state.
pub(crate) struct IndependentPermit {
    approved: Request,
}

impl IndependentPermit {
    pub(crate) fn issue(workflow: Workflow, operation: &str, target: Option<&str>, approved: Request) -> Option<Self> {
        if owner(operation) != Some(workflow) || !exact_route(operation, target, &approved) {
            return None;
        }
        Some(Self { approved })
    }

    /// P-GOALBOUND-02. The permit is consumed once, and a revoked or modified request never
    /// reaches transport. A retry must reload the job and issue another permit.
    pub(crate) async fn send(
        self, caller: &dyn GridCaller, request: Request, current: impl FnOnce() -> bool,
    ) -> Result<(i64, String), String> {
        if !current() || !same_projection(&self.approved, &request) {
            return Err("Independent workflow request refused".into());
        }
        caller.call(request).await
    }
}

/// P-GOALBOUND-02. Compare the entire projection, including method, encoded path,
/// query pairs, nested values, dynamic keys and all protocol metadata.
pub(crate) fn same_projection(approved: &Request, candidate: &Request) -> bool {
    approved == candidate
        && match (&approved.body, &candidate.body) {
            (None, None) => true,
            (Some(left), Some(right)) => noesis_brain::json::dumps_compact(left)
                .is_some_and(|bytes| noesis_brain::json::dumps_compact(right) == Some(bytes)),
            _ => false,
        }
}

#[cfg(test)]
mod tests;
