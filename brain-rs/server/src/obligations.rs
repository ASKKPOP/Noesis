//! Selection for the dedicated configured civic-obligation executor. This module does not
//! authorize a spend, make a network request or mark anything paid.

use noesis_brain::economic_logic::Big;
use serde::{Deserialize, Deserializer};
use std::collections::HashSet;

const MAX_SAFE_INTEGER: u64 = 9_007_199_254_740_991;

/// A nonnegative whole amount with the same precision as the Grid's DECIMAL(65,0).
/// Numeric JSON values must also fit JavaScript's exact integer range; larger values
/// must be conveyed as decimal text.
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord)]
pub struct Amount(Big);

impl Amount {
    pub fn from_decimal(text: &str) -> Option<Self> {
        if text.is_empty() || text.len() > 65 || !text.bytes().all(|b| b.is_ascii_digit()) {
            return None;
        }
        Big::parse(text).map(Self)
    }

    pub fn decimal(&self) -> String {
        self.0.to_string()
    }

    fn positive(&self) -> bool {
        self.0.is_positive()
    }
}

impl<'de> Deserialize<'de> for Amount {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        #[derive(Deserialize)]
        #[serde(untagged)]
        enum WireAmount {
            Text(String),
            Integer(u64),
        }
        let amount = match WireAmount::deserialize(deserializer)? {
            WireAmount::Text(text) => Self::from_decimal(&text),
            WireAmount::Integer(n) if n <= MAX_SAFE_INTEGER => Self::from_decimal(&n.to_string()),
            WireAmount::Integer(_) => None,
        };
        amount.ok_or_else(|| serde::de::Error::custom("invalid decimal amount"))
    }
}

/// Each response comes from a caller-scoped endpoint. The authenticated DID is supplied
/// by the transport, never copied from a response body (dues/IOU rows omit their owner).
#[derive(Clone, Copy)]
pub struct AuthenticatedResponse<'a> {
    pub civic_did: &'a str,
    pub status: u16,
    pub body: &'a str,
}

pub struct Responses<'a> {
    pub account: AuthenticatedResponse<'a>,
    pub credit: AuthenticatedResponse<'a>,
    pub dues: AuthenticatedResponse<'a>,
    pub ious: AuthenticatedResponse<'a>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum DueMethod {
    Wei,
    Labor,
}

/// Authority is an explicit input. An absent cap grants no spend in that category.
/// The caller explicitly selects the method used first when both can pay a due.
pub struct SpendLimits {
    pub due_wei: Option<Amount>,
    pub due_labor: Option<Amount>,
    pub iou_wei: Option<Amount>,
    pub preferred_due_method: DueMethod,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Candidate {
    Due {
        id: String,
        method: DueMethod,
        amount: Amount,
    },
    Iou {
        id: String,
        amount: Amount,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum InvalidSnapshot {
    Identity,
    InvalidResponse,
    InvalidObligation,
    DuplicateObligation,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Account {
    civic_did: String,
    balance_wei: Amount,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Credit {
    civic_did: String,
    credit_balance: Amount,
}

#[derive(Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
enum Standing {
    Met,
    Denied,
}

#[derive(Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
enum DueStatus {
    Assessed,
    Paid,
    Delinquent,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Due {
    due_id: String,
    period: String,
    amount_wei: Amount,
    amount_credit: Amount,
    status: DueStatus,
    paid_in: Option<DueMethod>,
    due_tick: Amount,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Dues {
    dues: Vec<Due>,
    count: usize,
    standing: Standing,
    #[serde(default)]
    obligation_cas_version: Option<u8>,
    #[serde(default)]
    lifetime_tick: Option<Amount>,
    #[serde(default)]
    civic_did: Option<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Iou {
    iou_id: String,
    counterparty_civic_did: String,
    amount_wei: Amount,
    created_tick: Amount,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Ious {
    i_owe: Vec<Iou>,
    owed_to_me: Vec<Iou>,
    #[serde(default)]
    obligation_cas_version: Option<u8>,
    #[serde(default)]
    civic_did: Option<String>,
}

fn civic_did(did: &str) -> bool {
    const PREFIX: &str = "did:civic:noesis:";
    let Some(prefix) = did.get(..PREFIX.len()) else {
        return false;
    };
    prefix.eq_ignore_ascii_case(PREFIX)
        && did.len() > PREFIX.len()
        && did.len() <= 255
        && did[PREFIX.len()..]
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b':' | b'-'))
}

fn due_id(id: &str) -> bool {
    id.len() == 36
        && id.bytes().enumerate().all(|(index, b)| {
            if matches!(index, 8 | 13 | 18 | 23) {
                b == b'-'
            } else {
                b.is_ascii_digit() || (b'a'..=b'f').contains(&b)
            }
        })
}

fn iou_id(id: &str) -> bool {
    id.strip_prefix("iou:")
        .is_some_and(|n| (1..=12).contains(&n.len()) && n.bytes().all(|b| b.is_ascii_digit()))
}

fn read<T: serde::de::DeserializeOwned>(
    response: AuthenticatedResponse<'_>,
    expected_did: &str,
) -> Result<T, InvalidSnapshot> {
    if response.civic_did != expected_did {
        return Err(InvalidSnapshot::Identity);
    }
    if response.status != 200 {
        return Err(InvalidSnapshot::InvalidResponse);
    }
    serde_json::from_str(response.body).map_err(|_| InvalidSnapshot::InvalidResponse)
}

fn covered(amount: &Amount, balance: &Amount, cap: Option<&Amount>) -> bool {
    amount.positive() && amount <= balance && cap.is_some_and(|cap| amount <= cap)
}

/// P-GOALDUE-01: only valid obligations from the expected authenticated principal's
/// caller-scoped responses qualify. Invalid responses or duplicate obligations refuse
/// all selection, including otherwise eligible records in the same snapshot.
/// P-GOALDUE-02: any candidate is positive, covered by its balance and an explicit cap;
/// prefer an eligible assessed due (earliest due tick, then ID), then an outstanding
/// IOU (earliest created tick, then ID), and never an IOU while standing is denied.
pub fn select_obligation(
    expected_did: &str,
    responses: Responses<'_>,
    limits: &SpendLimits,
) -> Result<Option<Candidate>, InvalidSnapshot> {
    select(expected_did, responses, Some(limits), None, &[])
        .map(|result| result.map(|payment| payment.candidate))
}

/// P-GOALPAY-01: configured authority covers existing obligations up to the current
/// balance of their own rail, within the Grid's live assessed period. No discretionary spend.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Payment {
    candidate: Candidate,
    counterparty: Option<String>,
}

pub fn select_configured_obligation(
    expected_did: &str,
    responses: Responses<'_>,
) -> Result<Option<Payment>, InvalidSnapshot> {
    select(expected_did, responses, None, None, &[])
}

/// Fully authenticated observations for the owner-local duty alert list.
#[derive(Clone, Copy, Debug)]
pub(crate) enum AssessmentState { Pending, Unfunded, Expired, Paid }
pub(crate) struct ObligationAssessment {
    pub(crate) id: String,
    pub(crate) iou: bool,
    pub(crate) state: AssessmentState,
    pub(crate) deadline: Option<String>,
}

pub(crate) fn assess_configured_obligations(
    expected_did: &str, responses: Responses<'_>, pending: &[PendingIouReceipt],
) -> Result<(Option<Payment>, Vec<ObligationAssessment>), InvalidSnapshot> {
    let mut observations = Vec::new();
    let selected = select(expected_did, responses, None, Some(&mut observations), pending)?;
    Ok((selected, observations))
}

fn select(
    expected_did: &str,
    responses: Responses<'_>,
    limits: Option<&SpendLimits>,
    observations: Option<&mut Vec<ObligationAssessment>>,
    pending: &[PendingIouReceipt],
) -> Result<Option<Payment>, InvalidSnapshot> {
    if !civic_did(expected_did) {
        return Err(InvalidSnapshot::Identity);
    }
    let account: Account = read(responses.account, expected_did)?;
    let credit: Credit = read(responses.credit, expected_did)?;
    if account.civic_did != expected_did || credit.civic_did != expected_did {
        return Err(InvalidSnapshot::Identity);
    }
    let mut dues: Dues = read(responses.dues, expected_did)?;
    let mut ious: Ious = read(responses.ious, expected_did)?;
    let lifetime = if limits.is_none() {
        if dues.obligation_cas_version != Some(1) || ious.obligation_cas_version != Some(1) {
            return Err(InvalidSnapshot::InvalidResponse);
        }
        if dues.civic_did.as_deref() != Some(expected_did)
            || ious.civic_did.as_deref() != Some(expected_did)
        {
            return Err(InvalidSnapshot::Identity);
        }
        Some(
            dues.lifetime_tick
                .take()
                .ok_or(InvalidSnapshot::InvalidResponse)?,
        )
    } else {
        None
    };
    let limits = limits.map_or_else(
        || SpendLimits {
            due_wei: Some(account.balance_wei.clone()),
            due_labor: Some(credit.credit_balance.clone()),
            iou_wei: Some(account.balance_wei.clone()),
            preferred_due_method: DueMethod::Labor,
        },
        |limits| SpendLimits {
            due_wei: limits.due_wei.clone(),
            due_labor: limits.due_labor.clone(),
            iou_wei: limits.iou_wei.clone(),
            preferred_due_method: limits.preferred_due_method,
        },
    );
    if dues.count != dues.dues.len() {
        return Err(InvalidSnapshot::InvalidResponse);
    }
    let mut ids = HashSet::new();
    for due in &dues.dues {
        if !due_id(&due.due_id)
            || due.period.is_empty()
            || !due.amount_wei.positive()
            || !due.amount_credit.positive()
            || (due.status == DueStatus::Paid) != due.paid_in.is_some()
        {
            return Err(InvalidSnapshot::InvalidObligation);
        }
        if !ids.insert(&due.due_id) {
            return Err(InvalidSnapshot::DuplicateObligation);
        }
    }
    for iou in ious.i_owe.iter().chain(&ious.owed_to_me) {
        if !iou_id(&iou.iou_id)
            || !iou.amount_wei.positive()
            || !civic_did(&iou.counterparty_civic_did)
            || iou
                .counterparty_civic_did
                .eq_ignore_ascii_case(expected_did)
        {
            return Err(InvalidSnapshot::InvalidObligation);
        }
        if !ids.insert(&iou.iou_id) {
            return Err(InvalidSnapshot::DuplicateObligation);
        }
    }

    if let Some(observations) = observations {
        let lifetime = lifetime.as_ref().ok_or(InvalidSnapshot::InvalidResponse)?;
        for due in &dues.dues {
            let state = if due.status == DueStatus::Paid { AssessmentState::Paid }
                else if due.status == DueStatus::Delinquent || lifetime > &due.due_tick { AssessmentState::Expired }
                else if due.amount_wei > account.balance_wei && due.amount_credit > credit.credit_balance { AssessmentState::Unfunded }
                else { AssessmentState::Pending };
            observations.push(ObligationAssessment { id: due.due_id.clone(), iou: false, state, deadline: Some(due.due_tick.decimal()) });
        }
        for iou in &ious.i_owe {
            let state = if iou.amount_wei > account.balance_wei || dues.standing == Standing::Denied { AssessmentState::Unfunded }
                else { AssessmentState::Pending };
            observations.push(ObligationAssessment { id: iou.iou_id.clone(), iou: true, state, deadline: None });
        }
    }

    dues.dues
        .sort_by(|a, b| (&a.due_tick, &a.due_id).cmp(&(&b.due_tick, &b.due_id)));
    for due in dues.dues.into_iter().filter(|due| {
        due.status == DueStatus::Assessed
            && lifetime.as_ref().is_none_or(|tick| tick <= &due.due_tick)
    }) {
        let wei = covered(
            &due.amount_wei,
            &account.balance_wei,
            limits.due_wei.as_ref(),
        );
        let labor = covered(
            &due.amount_credit,
            &credit.credit_balance,
            limits.due_labor.as_ref(),
        );
        let method = match (wei, labor) {
            (false, false) => continue,
            (true, false) => DueMethod::Wei,
            (false, true) => DueMethod::Labor,
            (true, true) => limits.preferred_due_method,
        };
        let amount = match method {
            DueMethod::Wei => due.amount_wei,
            DueMethod::Labor => due.amount_credit,
        };
        return Ok(Some(Payment {
            candidate: Candidate::Due {
                id: due.due_id,
                method,
                amount,
            },
            counterparty: None,
        }));
    }
    if dues.standing == Standing::Denied {
        return Ok(None);
    }
    ious.i_owe
        .sort_by(|a, b| (&a.created_tick, &a.iou_id).cmp(&(&b.created_tick, &b.iou_id)));
    Ok(ious
        .i_owe
        .into_iter()
        .find(|iou| {
            pending.iter().all(|bound| bound.id != iou.iou_id ||
                (bound.amount == iou.amount_wei.decimal() && bound.counterparty == iou.counterparty_civic_did))
            && covered(
                &iou.amount_wei,
                &account.balance_wei,
                limits.iou_wei.as_ref(),
            )
        })
        .map(|iou| Payment {
            candidate: Candidate::Iou {
                id: iou.iou_id,
                amount: iou.amount_wei,
            },
            counterparty: Some(iou.counterparty_civic_did),
        }))
}

/// Exact private binding for recovery of an uncertain IOU payment. No raw binding
/// is included in the owner alert projection or a model prompt.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct PendingIouReceipt {
    pub(crate) id: String,
    pub(crate) amount: String,
    pub(crate) counterparty: String,
}
impl PendingIouReceipt {
    pub(crate) fn reconciled(&self, identity: &str, status: i64, body: &str) -> bool {
        if status != 200 { return false; }
        #[derive(Deserialize)]
        #[serde(deny_unknown_fields)]
        struct Receipt { obligation_cas_version:u8, civic_did:String, iou_id:String,
            counterparty_civic_did:String, amount_wei:String, paid_tick:u64, paid:bool }
        if !body.trim_start().starts_with('{') { return false; }
        serde_json::from_str::<Receipt>(body).ok().is_some_and(|receipt| {
            receipt.obligation_cas_version == 1 && receipt.paid && receipt.paid_tick <= MAX_SAFE_INTEGER
                && receipt.civic_did == identity && receipt.iou_id == self.id
                && receipt.counterparty_civic_did == self.counterparty && receipt.amount_wei == self.amount
        })
    }
}

impl Payment {
    pub(crate) fn pending_iou_receipt(&self) -> Option<PendingIouReceipt> {
        let Candidate::Iou { id, amount } = &self.candidate else { return None; };
        Some(PendingIouReceipt { id: id.clone(), amount: amount.decimal(), counterparty: self.counterparty.clone()? })
    }

    pub fn candidate(&self) -> &Candidate {
        &self.candidate
    }

    /// Only the type produced by configured selection constructs these fixed requests.
    pub fn request(&self, civic_did: &str) -> crate::grid_tools::Request {
        let (path, body) = match &self.candidate {
            Candidate::Due { id, method, amount } => (
                format!("/api/v1/civic/dues/{id}/pay"),
                serde_json::json!({
                    "method": match method { DueMethod::Wei => "wei", DueMethod::Labor => "labor" },
                    "expected_amount": amount.decimal(), "expected_civic_did": civic_did,
                    "obligation_cas_version": 1,
                }),
            ),
            Candidate::Iou { id, amount } => (
                format!("/api/v1/civic/ious/{}/pay", crate::grid_tools::quote(id)),
                serde_json::json!({
                    "expected_amount": amount.decimal(), "expected_civic_did": civic_did,
                    "expected_counterparty": self.counterparty, "obligation_cas_version": 1,
                }),
            ),
        };
        crate::grid_tools::Request {
            method: "POST".into(),
            path,
            query: Vec::new(),
            body: noesis_brain::json::parse(&body.to_string()),
        }
    }

    /// P-GOALPAY-02: a 2xx alone is not an acknowledgement. An uncertain response
    /// stays unacknowledged; the next scheduled cycle must read all four endpoints afresh.
    pub fn acknowledged(&self, civic_did: &str, status: i64, text: &str) -> bool {
        if status != 200 {
            return false;
        }
        #[derive(Deserialize)]
        #[serde(deny_unknown_fields)]
        struct DueReceipt {
            ok: bool,
            paid_in: DueMethod,
            obligation_cas_version: u8,
            due_id: String,
            amount: Amount,
            civic_did: String,
        }
        #[derive(Deserialize)]
        #[serde(deny_unknown_fields)]
        struct IouReceipt {
            paid: bool,
            iou_id: String,
            amount_wei: Amount,
            obligation_cas_version: u8,
            civic_did: String,
            counterparty_civic_did: String,
        }
        match &self.candidate {
            Candidate::Due { id, method, amount } => serde_json::from_str::<DueReceipt>(text)
                .is_ok_and(|r| {
                    r.ok && r.obligation_cas_version == 1
                        && r.civic_did == civic_did
                        && r.due_id == *id
                        && r.paid_in == *method
                        && r.amount == *amount
                }),
            Candidate::Iou { id, amount } => {
                serde_json::from_str::<IouReceipt>(text).is_ok_and(|r| {
                    r.paid
                        && r.obligation_cas_version == 1
                        && r.civic_did == civic_did
                        && r.iou_id == *id
                        && r.amount_wei == *amount
                        && self.counterparty.as_deref() == Some(r.counterparty_civic_did.as_str())
                })
            }
        }
    }
}
