//! The rules of the economic cycle (port piece P4 PR 8a), as the Python Brain's
//! `_run_economic_cycle`, `_payable` and `_economic_action_from_decision`: which debts are put to
//! the model, and what a decision of the model may send to the Grid. The Brain pays only a listed
//! due or a listed debt it can cover (P-ECON-02) and bids only on a listed notice, at most its
//! budget (P-ECON-03), and never on a build job (P-ECON-06). Amounts are wei and may be larger than 64 bits, as Python's integers are.

use std::cmp::Ordering;
use std::collections::BTreeMap;
use std::fmt;

use crate::json::{get, Object, Value};
use crate::pytext::{is_space, py_eq, py_repr, py_str, truthy};

/// `_IOU_RETRY_TICKS`: how long a debt whose payment was refused is left alone.
pub const RETRY_TICKS: i64 = 500;
/// `_DEBTS_OFFERED`: most debts put to the Nous in one question.
pub const DEBTS_OFFERED: usize = 20;
/// Python's limit on the digits `int()` reads from text.
const MAX_DIGITS: usize = 4300;
const DEFAULT_SPEC: &str = "Build per the RFP specification.";

/// A whole number of any size: a sign and its decimal digits, without leading zeros.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Big {
    negative: bool,
    digits: String,
}

impl Big {
    pub fn zero() -> Big {
        Big { negative: false, digits: "0".into() }
    }

    fn new(negative: bool, digits: &str) -> Big {
        let digits = digits.trim_start_matches('0');
        if digits.is_empty() {
            Big::zero()
        } else {
            Big { negative, digits: digits.to_string() }
        }
    }

    /// `int(value)`. `None` where Python raises.
    pub fn of(value: &Value) -> Option<Big> {
        match value {
            Value::Int(n) => Some(Big::new(*n < 0, &n.unsigned_abs().to_string())),
            Value::Bool(b) => Some(Big::new(false, if *b { "1" } else { "0" })),
            Value::BigInt(text) => Big::parse(text),
            Value::Float(x) if x.is_finite() => Some(Big::new(*x < 0.0, &format!("{:.0}", x.trunc().abs()))),
            Value::Str(s) => Big::parse(s),
            _ => None,
        }
    }

    /// `int(text)`: Unicode spaces around it, a sign, Unicode decimal digits with single
    /// underscores between them.
    pub fn parse(text: &str) -> Option<Big> {
        let mapped: String = text
            .chars()
            .map(|c| if is_space(c) { ' ' } else { crate::pyint::decimal_digit(c).map_or(c, |d| char::from(b'0' + d)) })
            .collect();
        let body = mapped.trim_matches(|c: char| c == ' ' || c.is_ascii_whitespace());
        let (negative, body) = match body.as_bytes().first() {
            Some(b'-') => (true, &body[1..]),
            Some(b'+') => (false, &body[1..]),
            _ => (false, body),
        };
        if body.is_empty() || body.starts_with('_') || body.ends_with('_') || body.contains("__") {
            return None;
        }
        let digits: String = body.chars().filter(|c| *c != '_').collect();
        if digits.len() > MAX_DIGITS || !digits.bytes().all(|b| b.is_ascii_digit()) {
            return None;
        }
        Some(Big::new(negative, &digits))
    }

    pub fn is_positive(&self) -> bool {
        !self.negative && self.digits != "0"
    }

    /// `self + other`, signs and all.
    pub fn plus(&self, other: &Big) -> Big {
        if self.negative == other.negative {
            return Big::new(self.negative, &add_digits(&self.digits, &other.digits));
        }
        // different signs: the larger size decides the sign, the difference is its size minus the other's
        match cmp_digits(&self.digits, &other.digits) {
            Ordering::Equal => Big::zero(),
            Ordering::Greater => Big::new(self.negative, &sub_digits(&self.digits, &other.digits)),
            Ordering::Less => Big::new(other.negative, &sub_digits(&other.digits, &self.digits)),
        }
    }

    /// `self * 1000 // 10000`, that is `self // 10`, rounding down also below zero.
    pub fn floor_tenth(&self) -> Big {
        let n = self.digits.len();
        let kept = if n > 1 { &self.digits[..n - 1] } else { "0" };
        if !self.negative || self.digits.ends_with('0') {
            return Big::new(self.negative, kept);
        }
        Big::new(true, &add_digits(kept, "1")) // a remainder below zero rounds away from it
    }

    /// The number as a JSON value: an `Int` when it fits 64 bits.
    pub fn to_value(&self) -> Value {
        match self.to_string().parse::<i64>() {
            Ok(n) => Value::Int(n),
            Err(_) => Value::BigInt(self.to_string()),
        }
    }
}

fn cmp_digits(a: &str, b: &str) -> Ordering {
    a.len().cmp(&b.len()).then_with(|| a.cmp(b))
}

fn add_digits(a: &str, b: &str) -> String {
    let (a, b) = (a.as_bytes(), b.as_bytes());
    let mut out = Vec::with_capacity(a.len().max(b.len()) + 1);
    let mut carry = 0u8;
    for i in 0..a.len().max(b.len()) {
        let x = if i < a.len() { a[a.len() - 1 - i] - b'0' } else { 0 };
        let y = if i < b.len() { b[b.len() - 1 - i] - b'0' } else { 0 };
        let sum = x + y + carry;
        out.push(b'0' + sum % 10);
        carry = sum / 10;
    }
    if carry > 0 {
        out.push(b'0' + carry);
    }
    out.reverse();
    String::from_utf8(out).unwrap()
}

/// `a - b` for digit strings with `a >= b`.
fn sub_digits(a: &str, b: &str) -> String {
    let (a, b) = (a.as_bytes(), b.as_bytes());
    let mut out = Vec::with_capacity(a.len());
    let mut borrow = 0i8;
    for i in 0..a.len() {
        let x = (a[a.len() - 1 - i] - b'0') as i8;
        let y = if i < b.len() { (b[b.len() - 1 - i] - b'0') as i8 } else { 0 };
        let mut d = x - y - borrow;
        borrow = 0;
        if d < 0 {
            d += 10;
            borrow = 1;
        }
        out.push(b'0' + d as u8);
    }
    out.reverse();
    String::from_utf8(out).unwrap()
}

impl Ord for Big {
    fn cmp(&self, other: &Big) -> Ordering {
        let size = |a: &Big, b: &Big| a.digits.len().cmp(&b.digits.len()).then_with(|| a.digits.cmp(&b.digits));
        match (self.negative, other.negative) {
            (false, false) => size(self, other),
            (true, true) => size(other, self),
            (true, false) => Ordering::Less,
            (false, true) => Ordering::Greater,
        }
    }
}

impl PartialOrd for Big {
    fn partial_cmp(&self, other: &Big) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

impl fmt::Display for Big {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}{}", if self.negative { "-" } else { "" }, self.digits)
    }
}

/// `str(value)` of a value read from JSON.
pub fn text_of(value: Option<&Value>) -> String {
    match value {
        Some(v @ (Value::List(_) | Value::Object(_))) => py_repr(v),
        other => py_str(other),
    }
}

/// `int(fields.get(key, "0") or 0)`. `None` where Python raises.
pub fn whole_or_zero(fields: &Object, key: &str) -> Option<Big> {
    match get(fields, key) {
        Some(value) if truthy(Some(value)) => Big::of(value),
        _ => Some(Big::zero()),
    }
}

fn iou_id(debt: &Object) -> Option<&str> {
    match get(debt, "iou_id") {
        Some(Value::Str(id)) => Some(id),
        _ => None,
    }
}

/// `_payable`: a debt with a text id and a whole positive amount the balance covers.
pub fn payable(debt: &Object, balance: &Big) -> bool {
    let amount = match get(debt, "amount_wei") {
        Some(v @ (Value::Int(_) | Value::BigInt(_))) => Big::of(v),
        _ => None,
    };
    iou_id(debt).is_some() && amount.is_some_and(|a| a.is_positive() && a <= *balance)
}

/// The debts put to the Nous: those it can pay in full now, without the ones whose payment was
/// refused less than [`RETRY_TICKS`] ago (P-ECON-05), at most [`DEBTS_OFFERED`]. A refusal of a
/// debt no longer payable, or from before the Grid's clock started again, is forgotten.
pub fn offered_debts(owed: &[Object], balance: &Big, refused: &mut BTreeMap<String, i64>, tick: i64) -> Vec<Object> {
    let debts: Vec<&Object> = owed.iter().filter(|d| payable(d, balance)).collect();
    refused.retain(|id, at| {
        debts.iter().any(|d| iou_id(d) == Some(id.as_str())) && (0..RETRY_TICKS).contains(&tick.saturating_sub(*at))
    });
    debts.into_iter().filter(|d| iou_id(d).is_some_and(|id| !refused.contains_key(id))).take(DEBTS_OFFERED).cloned().collect()
}

/// A payment or a bid to send: `POST path` with `body`.
#[derive(Debug, Clone, PartialEq)]
pub struct Act {
    /// `pay_due`, `pay_iou`, `bid_rfp` or `take_job`.
    pub verb: &'static str,
    /// The due, debt or notice it is about (`str(...)`, as it stands in the path).
    pub target: String,
    pub path: String,
    pub body: Object,
    /// `action.metadata`, in Python's order.
    pub metadata: Object,
}

fn act(verb: &'static str, key: &str, id: &Value, path: (&str, &str), body: Object) -> Act {
    let target = text_of(Some(id));
    let mut metadata = vec![(key.to_string(), id.clone())];
    metadata.extend(body.iter().cloned());
    Act { verb, path: format!("{}{target}{}", path.0, path.1), target, body, metadata }
}

/// `_dropped_reply_line`: the log line for a model reply the cycle could not read (no JSON object
/// with a known action), so nothing was sent and nothing remembered. On one line, at most 300
/// characters of the reply, so an owner can see why a cycle did nothing.
/// The same bytes as Python's: split on `str.isspace` characters, JSON-quoted without escaping
/// non-ASCII.
pub fn dropped_reply_line(reply: &str) -> String {
    let flat = reply.split(is_space).filter(|w| !w.is_empty()).collect::<Vec<_>>().join(" ");
    let quoted = crate::json::dumps_canonical(&Value::Str(flat.chars().take(300).collect()), false);
    format!("[Brain] economic reply not understood, nothing sent: {quoted}")
}

/// `_biddable`: a notice that is not a build job, so names no parcel (`parcel_id` absent or
/// `null`, the Grid's own test). The Grid refuses every bid on a build job (`build_job_use_take`):
/// it is taken, never bid on, so it is not put to the model (P-ECON-06).
pub fn biddable(notice: &Object) -> bool {
    matches!(get(notice, "parcel_id"), None | Some(Value::Null))
}

/// `JOB_WORK_NOTE`: what the economic cycle sets out to do while it holds an active build job
/// (P-ECON-09).
pub const JOB_WORK_NOTE: &str = "Read the job's design brief and any crew note with procurement_my_jobs, design the hall following the brief exactly (its colour rule too), send the design with procurement_design, and when the Grid accepts it say built with procurement_built.";

/// `_JOBS_OFFERED`: at most this many build jobs are put to the model at once.
pub const JOBS_OFFERED: usize = 3;

/// `_live_job`: a contract that still holds the Nous's one job, active or built and waiting for
/// the crew. While it has one it is offered no other (P-ECON-08).
pub fn live_job(contract: &Object) -> bool {
    matches!(get(contract, "status"), Some(Value::Str(s)) if s == "active" || s == "built")
}

/// `_active_build_job`: a build job (it names a parcel) the Nous still has to design or finish
/// (P-ECON-09).
pub fn active_build_job(contract: &Object) -> bool {
    matches!(get(contract, "status"), Some(Value::Str(s)) if s == "active") && !biddable(contract)
}

/// `_job_goal`: what the work step sets out to do.
pub fn job_goal(contract: &Object) -> String {
    format!(
        "Finish my build job '{}' (contract {})",
        crate::pytext::py_str(get(contract, "title")),
        crate::pytext::py_str(get(contract, "contract_id")),
    )
}

/// `_economic_action_from_decision`. `Ok(None)`: nothing to send. `Err`: Python raises here, which
/// ends the cycle.
#[allow(clippy::result_unit_err)]
pub fn choose(decision: &Object, due: Option<&Object>, rfps: &[Object], balance: &Big, debts: &[Object], jobs: &[Object]) -> Result<Option<Act>, ()> {
    let said = |key: &str| get(decision, key);
    let word = |key: &str| match said(key) {
        Some(Value::Str(s)) => Some(s.as_str()),
        _ => None,
    };
    let text = |s: &str| Value::Str(s.to_string());
    Ok(match word("action") {
        Some("pay_due") => {
            let Some(due) = due else { return Ok(None) };
            let Some(method @ ("wei" | "labor")) = word("method") else { return Ok(None) };
            if method == "wei" && *balance < whole_or_zero(due, "amount_wei").ok_or(())? {
                return Ok(None);
            }
            let id = get(due, "due_id").filter(|v| !matches!(v, Value::Null)).ok_or(())?;
            let body = vec![("method".to_string(), text(method))];
            Some(act("pay_due", "due_id", id, ("/api/v1/civic/dues/", "/pay"), body))
        }
        Some("pay_iou") => {
            // Only a debt that was put to it: the id is matched against the offered list.
            let chosen = debts.iter().find(|d| py_eq(get(d, "iou_id"), said("iou_id")));
            let Some(chosen) = chosen else { return Ok(None) };
            let id = get(chosen, "iou_id").ok_or(())?;
            Some(act("pay_iou", "iou_id", id, ("/api/v1/civic/ious/", "/pay"), Vec::new()))
        }
        Some("bid_rfp") => {
            let notice_id = said("notice_id");
            let Some(chosen) = rfps.iter().find(|r| py_eq(get(r, "notice_id"), notice_id)) else { return Ok(None) };
            let Some(price) = word("price_wei").filter(|p| !p.is_empty() && p.bytes().all(|b| b.is_ascii_digit())) else {
                return Ok(None); // the Grid takes ASCII digits only
            };
            if Big::parse(price).ok_or(())? > whole_or_zero(chosen, "budget_wei").ok_or(())? {
                return Ok(None);
            }
            let spec = said("artifact_spec").filter(|v| truthy(Some(v)));
            let spec = spec.map_or_else(|| DEFAULT_SPEC.to_string(), |v| text_of(Some(v)));
            let id = notice_id.filter(|v| !matches!(v, Value::Null)).ok_or(())?;
            let body = vec![("price_wei".to_string(), text(price)), ("artifact_spec".to_string(), text(&spec))];
            Some(act("bid_rfp", "notice_id", id, ("/api/v1/procurement/notices/", "/bids"), body))
        }
        Some("take_job") => {
            // Only a build job that was put to it (P-ECON-08).
            let Some(chosen) = jobs.iter().find(|j| py_eq(get(j, "notice_id"), said("notice_id"))) else { return Ok(None) };
            let id = get(chosen, "notice_id").filter(|v| !matches!(v, Value::Null)).ok_or(())?;
            Some(act("take_job", "notice_id", id, ("/api/v1/procurement/notices/", "/take"), Vec::new()))
        }
        _ => None,
    })
}
