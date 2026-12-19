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

    dues.dues
        .sort_by(|a, b| (&a.due_tick, &a.due_id).cmp(&(&b.due_tick, &b.due_id)));
    for due in dues
        .dues
        .into_iter()
        .filter(|due| due.status == DueStatus::Assessed)
    {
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
        return Ok(Some(Candidate::Due {
            id: due.due_id,
            method,
            amount,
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
            covered(
                &iou.amount_wei,
                &account.balance_wei,
                limits.iou_wei.as_ref(),
            )
        })
        .map(|iou| Candidate::Iou {
            id: iou.iou_id,
            amount: iou.amount_wei,
        }))
}
