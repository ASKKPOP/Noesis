//! Local comparison of discretionary activity plans. The caller supplies current
//! trusted eligibility, goal state and resource budgets; comparison grants no authority.

use std::collections::{BTreeMap, BTreeSet};

/// Normalized input in units of 1/10,000. Integer arithmetic makes replay portable.
#[derive(Clone, Copy, Debug, Eq, PartialEq, Ord, PartialOrd)]
pub struct Unit(u16);
const SCALE: u64 = 10_000;
impl Unit {
    pub const ZERO: Self = Self(0);
    pub const NEUTRAL: Self = Self(5000);
    pub const ONE: Self = Self(10000);

    pub fn new(value: u16) -> Option<Self> {
        (u64::from(value) <= SCALE).then_some(Self(value))
    }

    pub fn units(self) -> u16 {
        self.0
    }

    fn product(self, other: Self) -> Self {
        Self((u64::from(self.0) * u64::from(other.0) / SCALE) as u16)
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Signal {
    pub source: String,
    pub value: Unit,
    pub precision: u32,
}

/// P-ACTWEIGHT-03. A retransmission is counted once. Disagreement under the
/// same source identity makes the evidence ambiguous, so the decision must seek a check.
pub fn support(signals: &[Signal]) -> Option<Unit> {
    let mut unique = BTreeMap::new();
    for signal in signals {
        if signal.source.is_empty() {
            return None;
        }
        if let Some(previous) = unique.insert(&signal.source, (signal.value, signal.precision)) {
            if previous != (signal.value, signal.precision) {
                return None;
            }
        }
    }
    let mut weighted = 0u128;
    let mut precision = 0u128;
    for (value, weight) in unique.into_values() {
        weighted += u128::from(value.0) * u128::from(weight);
        precision += u128::from(weight);
    }
    (precision != 0).then(|| Unit((weighted / precision) as u16))
}

#[derive(Clone, Copy, Debug, Default, Eq, PartialEq)]
pub struct Turn {
    pub paused: bool,
    pub foreground_busy: bool,
    pub mandatory_busy: bool,
    /// Number of discretionary slots actually consumed before this comparison.
    pub completed_discretionary_slots: u64,
    pub tick: u64,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct Eligibility {
    pub authorized: bool,
    pub dependencies_ready: bool,
    pub cooldown_ready: bool,
    pub commitments_clear: bool,
    /// Only a trusted planner may identify a plan as safe information gathering.
    pub safe_information: bool,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct Resource {
    pub required: u64,
    pub remaining: u64,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Candidate {
    pub id: String,
    pub goal_id: String,
    pub priority: Unit,
    pub relevance: Unit,
    pub signals: Vec<Signal>,
    pub method_success: Unit,
    /// Number of continuously eligible waiting ticks (provided by the queue).
    pub eligible_wait: u64,
    pub deadline_tick: Option<u64>,
    pub resources: Vec<Resource>,
    pub eligibility: Eligibility,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum BlockReason {
    Paused,
    Busy,
    InvalidIdentity,
    Unauthorized,
    Dependency,
    Cooldown,
    Commitment,
    Expired,
    Resource,
    UnknownEvidence,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct Components {
    pub goal_fit: Unit,
    pub evidence: Unit,
    /// Distinguishes a zero-strength observation from unknown precision.
    pub evidence_known: bool,
    pub urgency: Unit,
    pub method_success: Unit,
    pub queue_age: Unit,
    pub resource_cost: Unit,
}

impl Components {
    /// Points scaled by 10,000, in [-10, 100] points.
    pub fn score(self) -> i32 {
        35 * i32::from(self.goal_fit.0)
            + 25 * i32::from(self.evidence.0)
            + 20 * i32::from(self.urgency.0)
            + 10 * i32::from(self.method_success.0)
            + 10 * i32::from(self.queue_age.0)
            - 10 * i32::from(self.resource_cost.0)
    }
}

fn resource_cost(resources: &[Resource]) -> Result<Unit, BlockReason> {
    let mut max_cost = Unit::ZERO;
    for resource in resources {
        if resource.required > resource.remaining {
            return Err(BlockReason::Resource);
        }
        if resource.required != 0 {
            let cost =
                u128::from(resource.required) * u128::from(SCALE) / u128::from(resource.remaining);
            max_cost = max_cost.max(Unit(cost as u16));
        }
    }
    Ok(max_cost)
}

/// P-ACTWEIGHT-01. A score is only calculated after every hard gate passes.
fn evaluate(turn: Turn, candidate: &Candidate) -> Result<Components, BlockReason> {
    if turn.paused {
        return Err(BlockReason::Paused);
    }
    if turn.foreground_busy || turn.mandatory_busy {
        return Err(BlockReason::Busy);
    }
    if candidate.id.is_empty() || candidate.goal_id.is_empty() {
        return Err(BlockReason::InvalidIdentity);
    }
    let gate = candidate.eligibility;
    if !gate.authorized {
        return Err(BlockReason::Unauthorized);
    }
    if !gate.dependencies_ready {
        return Err(BlockReason::Dependency);
    }
    if !gate.cooldown_ready {
        return Err(BlockReason::Cooldown);
    }
    if !gate.commitments_clear {
        return Err(BlockReason::Commitment);
    }
    let urgency = match candidate.deadline_tick {
        None => Unit::ZERO,
        Some(deadline) if deadline <= turn.tick => return Err(BlockReason::Expired),
        Some(deadline) => Unit((100 - (deadline - turn.tick).min(100)) as u16 * 100),
    };
    let cost = resource_cost(&candidate.resources)?;
    let evidence = support(&candidate.signals);
    if evidence.is_none() && !gate.safe_information {
        return Err(BlockReason::UnknownEvidence);
    }
    Ok(Components {
        goal_fit: candidate.priority.product(candidate.relevance),
        evidence: evidence.unwrap_or(Unit::ZERO),
        evidence_known: evidence.is_some(),
        urgency,
        method_success: candidate.method_success,
        queue_age: Unit(candidate.eligible_wait.min(100) as u16 * 100),
        resource_cost: cost,
    })
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Assessment {
    pub id: String,
    pub goal_id: String,
    pub eligible_wait: u64,
    pub result: Result<Components, BlockReason>,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Comparison {
    pub chosen: Option<String>,
    pub strongest_alternative: Option<String>,
    pub reserved_turn: bool,
    pub assessments: Vec<Assessment>,
}

/// P-ACTWEIGHT-02. Comparison is pure: the counter is advanced by the actual
/// scheduler only after a slot is consumed. Duplicate stable IDs cannot rank.
pub fn compare(turn: Turn, candidates: &[Candidate]) -> Comparison {
    let mut seen = BTreeSet::new();
    let mut duplicates = BTreeSet::new();
    for candidate in candidates {
        if !seen.insert(&candidate.id) {
            duplicates.insert(&candidate.id);
        }
    }
    let mut assessments: Vec<_> = candidates
        .iter()
        .map(|candidate| Assessment {
            id: candidate.id.clone(),
            goal_id: candidate.goal_id.clone(),
            eligible_wait: candidate.eligible_wait,
            result: if duplicates.contains(&candidate.id) {
                Err(BlockReason::InvalidIdentity)
            } else {
                evaluate(turn, candidate)
            },
        })
        .collect();
    assessments.sort_by(|a, b| a.id.cmp(&b.id));
    let mut eligible: Vec<_> = assessments
        .iter()
        .filter(|a| a.result.is_ok_and(|c| c.score() > 0))
        .collect();
    eligible.sort_by(|a, b| {
        b.result
            .unwrap()
            .score()
            .cmp(&a.result.unwrap().score())
            .then_with(|| b.eligible_wait.cmp(&a.eligible_wait))
            .then_with(|| a.id.cmp(&b.id))
    });
    let reserve = turn.completed_discretionary_slots % 10 == 9 && !eligible.is_empty();
    let chosen = if reserve {
        eligible.iter().copied().min_by(|a, b| {
            b.eligible_wait
                .cmp(&a.eligible_wait)
                .then_with(|| a.id.cmp(&b.id))
        })
    } else {
        eligible.first().copied()
    };
    let alternative = eligible
        .iter()
        .find(|a| chosen.is_none_or(|selected| selected.id != a.id));
    Comparison {
        chosen: chosen.map(|a| a.id.clone()),
        strongest_alternative: alternative.map(|a| a.id.clone()),
        reserved_turn: reserve,
        assessments,
    }
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Receipt {
    Pending,
    VerifiedSuccess,
    VerifiedFailure,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Update {
    Applied,
    Pending,
    Duplicate,
    Conflict,
}

/// P-ACTWEIGHT-04. The receipt ledger is retained with method estimates; callers
/// must persist both together before treating an outcome as learned.
#[derive(Clone, Debug, Default, Eq, PartialEq)]
pub struct MethodHistory {
    estimates: BTreeMap<String, Unit>,
    receipts: BTreeMap<String, (String, Receipt)>,
}

fn toward(old: Unit, target: Unit) -> Unit {
    let diff = old.0.abs_diff(target.0);
    // 90% old / 10% new, quantized toward the target to avoid a stuck tail.
    let step = diff.div_ceil(10);
    Unit(if old < target {
        old.0 + step
    } else {
        old.0 - step
    })
}

impl MethodHistory {
    pub fn estimate(&self, method: &str) -> Unit {
        self.estimates.get(method).copied().unwrap_or(Unit::NEUTRAL)
    }

    pub fn observe(&mut self, id: &str, method: &str, receipt: Receipt) -> Update {
        if id.is_empty() || method.is_empty() {
            return Update::Conflict;
        }
        if let Some((previous_method, previous_receipt)) = self.receipts.get(id) {
            return if previous_method == method && *previous_receipt == receipt {
                Update::Duplicate
            } else {
                Update::Conflict
            };
        }
        let target = match receipt {
            Receipt::Pending => return Update::Pending,
            Receipt::VerifiedSuccess => Unit::ONE,
            Receipt::VerifiedFailure => Unit::ZERO,
        };
        let next = toward(self.estimate(method), target);
        self.estimates.insert(method.to_string(), next);
        self.receipts
            .insert(id.to_string(), (method.to_string(), receipt));
        Update::Applied
    }

    /// Called on an explicitly scheduled decay event, never during comparison.
    pub fn decay(&mut self, method: &str) -> Unit {
        let next = toward(self.estimate(method), Unit::NEUTRAL);
        if let Some(current) = self.estimates.get_mut(method) {
            *current = next;
        }
        next
    }
}
