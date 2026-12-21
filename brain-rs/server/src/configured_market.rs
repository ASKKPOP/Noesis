//! P-RSMARKET-01: explicit local party declaration and exact immutable receipt.
use crate::{
    brain::Brain,
    configured_obligations::{DutyOperation, DutyState},
    grid::GridLink,
    grid_tools::{GridCaller, Request},
    stage0_dispatch::{IndependentPermit, Workflow},
};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::sync::{atomic::Ordering, Arc};
const LIMIT: u64 = 9_007_199_254_740_991;
const PATH: &str = "/api/v1/market/settlement/mine";
fn hash(s: &str) -> String {
    format!("{:x}", Sha256::digest(s.as_bytes()))
}
fn sha(s: &str) -> bool {
    s.len() == 64
        && s.bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}
fn uuid(s: &str) -> bool {
    s.len() == 36
        && s.bytes().enumerate().all(|(i, b)| {
            if [8, 13, 18, 23].contains(&i) {
                b == b'-'
            } else {
                b.is_ascii_digit() || (b'a'..=b'f').contains(&b)
            }
        })
        && s.as_bytes()[14] == b'4'
        && b"89ab".contains(&s.as_bytes()[19])
}
fn amount(s: &str) -> Option<u64> {
    let n = s.parse::<u64>().ok()?;
    (n <= LIMIT && s == n.to_string()).then_some(n)
}
fn civic_did(s: &str) -> bool {
    s.len() <= 255
        && s.to_ascii_lowercase()
            .strip_prefix("did:civic:noesis:")
            .is_some_and(|suffix| {
                !suffix.is_empty()
                    && suffix
                        .bytes()
                        .all(|b| b.is_ascii_alphanumeric() || matches!(b, b':' | b'_' | b'-'))
            })
}
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Sale {
    listing_id: String,
    escrow_id: String,
    bid_id: String,
    title: String,
    description: String,
    buyer_civic_did: String,
    seller_civic_did: String,
    seller_business_did: String,
    party: String,
    amount_wei: String,
    accepted_at_tick: u64,
    buyer_confirmed: bool,
    seller_confirmed: bool,
    irs_fee_bps: u64,
    settlement_timeout_ticks: u64,
    zone_parcel_id: Option<String>,
    zone_tax_bps: u64,
    zone_tax_wei: String,
}
impl Sale {
    fn own_confirmed(&self) -> bool {
        if self.party == "buyer" {
            self.buyer_confirmed
        } else {
            self.seller_confirmed
        }
    }
    fn other_confirmed(&self) -> bool {
        if self.party == "seller" {
            self.buyer_confirmed
        } else {
            self.seller_confirmed
        }
    }
    fn valid(&self) -> bool {
        [&self.listing_id, &self.escrow_id, &self.bid_id]
            .iter()
            .all(|v| uuid(v))
            && civic_did(&self.buyer_civic_did)
            && civic_did(&self.seller_civic_did)
            && self.buyer_civic_did != self.seller_civic_did
            && matches!(self.party.as_str(), "buyer" | "seller")
            && amount(&self.amount_wei)
                .is_some_and(|n| n > 0 && amount(&self.zone_tax_wei).is_some_and(|z| z <= n))
            && self.accepted_at_tick <= LIMIT
            && (100..=300).contains(&self.irs_fee_bps)
            && (1..=LIMIT).contains(&self.settlement_timeout_ticks)
            && self.zone_tax_bps <= LIMIT
    }
    fn digest(&self) -> Option<String> {
        serde_json::to_string(self).ok().map(|x| hash(&x))
    }
    fn live(&self, now: u64) -> bool {
        self.accepted_at_tick <= now && now - self.accepted_at_tick <= self.settlement_timeout_ticks
    }
    fn belongs(&self, civic: &str) -> bool {
        if self.party == "buyer" {
            self.buyer_civic_did == civic
        } else {
            self.seller_civic_did == civic
        }
    }
}
#[derive(Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Approval {
    did: String,
    revision: u64,
    operation_key: String,
    listing_id: String,
    expected_sale_sha256: String,
    declaration: String,
    sale: Sale,
}
impl Approval {
    fn valid(&self) -> bool {
        !self.did.is_empty()
            && self.revision <= LIMIT
            && uuid(&self.operation_key)
            && uuid(&self.listing_id)
            && sha(&self.expected_sale_sha256)
            && matches!(
                self.declaration.as_str(),
                "delivery_confirmed" | "sale_disputed"
            )
            && self.sale.valid()
            && self.sale.listing_id == self.listing_id
            && self.sale.digest().as_ref() == Some(&self.expected_sale_sha256)
            && (self.declaration == "sale_disputed" || !self.sale.own_confirmed())
    }
    fn action(&self) -> &str {
        if self.declaration == "delivery_confirmed" {
            "market_confirm_settlement"
        } else {
            "market_dispute"
        }
    }
    fn duty(&self) -> DutyOperation {
        if self.declaration == "delivery_confirmed" {
            DutyOperation::MarketConfirmSettlement
        } else {
            DutyOperation::MarketDispute
        }
    }
    fn request(&self) -> Option<Request> {
        if !self.valid() {
            return None;
        }
        let suffix = if self.declaration == "delivery_confirmed" {
            "confirm-settlement"
        } else {
            "dispute"
        };
        Some(Request{method:"POST".into(),path:format!("/api/v1/market/listing/{}/{suffix}",self.listing_id),query:vec![],body:Some(noesis_brain::json::parse(&json!({"market_cas_version":1,"operation_key":self.operation_key,"expected_sale_sha256":self.expected_sale_sha256,"party":self.sale.party,"declaration":self.declaration}).to_string())?)})
    }
}
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Card {
    sale: Sale,
    sale_sha256: String,
}
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Scope {
    market_cas_version: u8,
    civic_did: String,
    lifetime_tick: u64,
    sales: Vec<Card>,
    count: usize,
}
fn scope(text: &str, civic: &str) -> Option<Scope> {
    let s: Scope = serde_json::from_str(text).ok()?;
    let mut seen = std::collections::HashSet::new();
    (s.market_cas_version == 1
        && s.civic_did == civic
        && !civic
            .to_ascii_lowercase()
            .starts_with("did:civic:noesis:human:")
        && s.lifetime_tick <= LIMIT
        && s.count == s.sales.len()
        && s.count <= 100
        && s.sales.iter().all(|c| {
            c.sale.valid()
                && c.sale.belongs(civic)
                && c.sale.live(s.lifetime_tick)
                && c.sale.digest().as_ref() == Some(&c.sale_sha256)
                && seen.insert(&c.sale.listing_id)
        }))
    .then_some(s)
}
fn exact_scope(text: &str, civic: &str, g: &Approval) -> Option<u64> {
    let v = scope(text, civic)?;
    (g.valid()
        && v.count == 1
        && v.sales[0].sale == g.sale
        && v.sales[0].sale_sha256 == g.expected_sale_sha256)
        .then_some(v.lifetime_tick)
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Receipt {
    market_cas_version: u8,
    grid_name: String,
    civic_did: String,
    operation_key: String,
    action: String,
    listing_id: String,
    sale_sha256: String,
    party: String,
    declaration: String,
    applied_lifetime_tick: u64,
    status: String,
    seller_payout_wei: String,
    irs_fee_wei: String,
    zone_tax_wei: String,
    dispute_id: Option<String>,
    investigation_id: Option<String>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Envelope {
    receipt: Receipt,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct MissingReceipt {
    error: String,
}
fn receipt_missing(s: &str) -> bool {
    serde_json::from_str::<MissingReceipt>(s).is_ok_and(|r| r.error == "market_receipt_not_found")
}
fn exact_receipt(text: &str, grid: &str, civic: &str, g: &Approval, floor: u64) -> bool {
    let Ok(Envelope { receipt: r }) = serde_json::from_str::<Envelope>(text) else {
        return false;
    };
    let s = &g.sale;
    if !g.valid()
        || r.market_cas_version != 1
        || r.grid_name != grid
        || r.civic_did != civic
        || r.operation_key != g.operation_key
        || r.action != g.action()
        || r.listing_id != g.listing_id
        || r.sale_sha256 != g.expected_sale_sha256
        || r.party != s.party
        || r.declaration != g.declaration
        || r.applied_lifetime_tick < floor
        || r.applied_lifetime_tick > LIMIT
        || !s.live(r.applied_lifetime_tick)
    {
        return false;
    }
    if g.declaration == "sale_disputed" {
        return r.status == "disputed"
            && r.seller_payout_wei == "0"
            && r.irs_fee_wei == "0"
            && r.zone_tax_wei == "0"
            && r.dispute_id.as_deref().is_some_and(uuid)
            && r.investigation_id.as_deref().is_some_and(uuid)
            && r.dispute_id != r.investigation_id;
    }
    let total = amount(&s.amount_wei).unwrap_or(0);
    let irs = if s.other_confirmed() {
        total * s.irs_fee_bps / 10000
    } else {
        0
    };
    let zone = if s.other_confirmed() {
        amount(&s.zone_tax_wei).unwrap_or(0)
    } else {
        0
    };
    let Some(payout) = (if s.other_confirmed() {
        total.checked_sub(irs + zone)
    } else {
        Some(0)
    }) else {
        return false;
    };
    r.status
        == if s.other_confirmed() {
            "settled"
        } else {
            "confirmed"
        }
        && r.seller_payout_wei == payout.to_string()
        && r.irs_fee_wei == irs.to_string()
        && r.zone_tax_wei == zone.to_string()
        && r.dispute_id.is_none()
        && r.investigation_id.is_none()
}
fn read(kind: &str, target: Option<&str>) -> Request {
    let mut query = vec![("market_cas".into(), "1".into())];
    if let Some(id) = target {
        query.push((kind.into(), id.into()));
    }
    Request {
        method: "GET".into(),
        path: PATH.into(),
        query,
        body: None,
    }
}
fn table(c: &Connection) -> rusqlite::Result<()> {
    c.execute_batch("CREATE TABLE IF NOT EXISTS local_market_authority (did TEXT,grid TEXT,civic TEXT,opkey TEXT,grant_json TEXT,phase TEXT,floor INTEGER,PRIMARY KEY(did,grid,civic))")
}
struct Job {
    key: String,
    grant: Option<Approval>,
    phase: String,
    floor: u64,
}
fn load(c: &Connection, did: &str, grid: &str, civic: &str) -> rusqlite::Result<Option<Job>> {
    table(c)?;
    c.query_row("SELECT opkey,grant_json,phase,floor FROM local_market_authority WHERE did=? AND grid=? AND civic=?",params![did,grid,civic],|r|{
    let key:String=r.get(0)?;let raw:Option<String>=r.get(1)?;let phase:String=r.get(2)?;let floor:u64=r.get(3)?;
    let grant=raw.map(|s|serde_json::from_str::<Approval>(&s).map_err(|_|rusqlite::Error::InvalidQuery)).transpose()?;
    if !uuid(&key)||floor>LIMIT||if phase=="done"{grant.is_some()}else{!matches!(phase.as_str(),"ready"|"sent"|"hold")||!grant.as_ref().is_some_and(|g|g.valid()&&g.operation_key==key&&g.did==did)}{return Err(rusqlite::Error::InvalidQuery);}
    Ok(Job{key,grant,phase,floor})}).optional()
}
fn authorize(
    c: &Connection,
    did: &str,
    grid: &str,
    civic: &str,
    g: &Approval,
) -> rusqlite::Result<bool> {
    let tx = c.unchecked_transaction()?;
    let prior = load(&tx, did, grid, civic)?;
    let mut phase = "ready";
    let mut floor = 0;
    if let Some(ref p) = prior {
        if p.phase == "done" {
            if p.key == g.operation_key {
                return Ok(false);
            }
        } else {
            if p.phase == "hold" {
                return Ok(false);
            }
            let old = p.grant.as_ref().ok_or(rusqlite::Error::InvalidQuery)?;
            if p.phase == "sent" || p.key == g.operation_key {
                let mut compare = old.clone();
                compare.revision = g.revision;
                if compare != *g {
                    return Ok(false);
                }
                phase = &p.phase;
                floor = p.floor;
            }
        }
    }
    tx.execute("INSERT INTO local_market_authority VALUES(?,?,?,?,?,?,?) ON CONFLICT(did,grid,civic) DO UPDATE SET opkey=excluded.opkey,grant_json=excluded.grant_json,phase=excluded.phase,floor=excluded.floor",params![did,grid,civic,g.operation_key,serde_json::to_string(g).map_err(|_|rusqlite::Error::InvalidQuery)?,phase,floor])?;
    tx.commit()?;
    Ok(true)
}
struct Release<'a>(&'a Brain);
impl Drop for Release<'_> {
    fn drop(&mut self) {
        self.0
            .configured_market_inflight
            .store(false, Ordering::SeqCst);
    }
}
impl Brain {
    fn market_current(&self, link: &Arc<GridLink>, revision: u64) -> bool {
        self.autonomy.configured()
            && self.autonomy.current(revision)
            && self.grid.get().is_some_and(|l| Arc::ptr_eq(l, link))
    }
    pub(crate) async fn market_review(&self, query: &[(String, String)]) -> Option<Value> {
        let mut target = None;
        let mut seen = std::collections::HashSet::new();
        for (k, v) in query {
            if !seen.insert(k)
                || match k.as_str() {
                    "did" => v != &self.did,
                    "listing_id" => {
                        target = Some(v.as_str());
                        !uuid(v)
                    }
                    _ => true,
                }
            {
                return None;
            }
        }
        let link = self.grid.get()?;
        let revision = self.autonomy.started()?;
        if !self.market_current(link, revision) {
            return None;
        }
        let caller = link.restricted_caller()?;
        let (status, text) = caller.call(read("listing_id", target)).await.ok()?;
        if status != 200 || !self.market_current(link, revision) {
            return None;
        }
        let v = scope(&text, caller.tokens.civic_did())?;
        if let Some(id) = target {
            if v.count != 1 || v.sales[0].sale.listing_id != id {
                return None;
            }
        }
        let pending = self
            .with_memory(|c| load(c, &self.did, &link.base_url, caller.tokens.civic_did()))
            .ok()?
            .and_then(|job| job.grant.map(|g| json!({"grant":g,"phase":job.phase})));
        Some(json!({"did":self.did,"revision":revision,"observation":v,"pending":pending}))
    }
    pub(crate) async fn approve_market(&self, g: Approval) -> Option<Value> {
        if self.data_dir.is_none()
            || !g.valid()
            || g.did != self.did
            || self
                .configured_market_inflight
                .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
                .is_err()
        {
            return None;
        }
        let _release = Release(self);
        let link = self.grid.get()?;
        if !self.market_current(link, g.revision) {
            return None;
        }
        let caller = link.restricted_caller()?;
        let civic = caller.tokens.civic_did();
        let (status, text) = caller
            .call(read("listing_id", Some(&g.listing_id)))
            .await
            .ok()?;
        if status != 200
            || exact_scope(&text, civic, &g).is_none()
            || !self.market_current(link, g.revision)
        {
            return None;
        }
        if !self
            .with_memory(|c| authorize(c, &self.did, &link.base_url, civic, &g))
            .ok()?
        {
            return None;
        }
        Some(json!({"did":self.did,"revision":g.revision,"status":"ready"}))
    }
    pub(crate) fn start_configured_market(
        self: &Arc<Self>,
        tick: i64,
    ) -> Option<tokio::task::JoinHandle<()>> {
        self.data_dir.as_ref()?;
        let revision = self.autonomy.started()?;
        let link = self.grid.get()?.clone();
        if !self
            .with_memory(|c| load(c, &self.did, &link.base_url, link.tokens.civic_did()))
            .ok()?
            .is_some_and(|j| j.phase != "done")
        {
            return None;
        }
        if self
            .configured_market_inflight
            .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
            .is_err()
        {
            return None;
        }
        let brain = self.clone();
        Some(tokio::spawn(async move {
            let _release = Release(&brain);
            brain.configured_market(&link, revision, tick).await;
        }))
    }
    async fn configured_market(&self, link: &Arc<GridLink>, revision: u64, tick: i64) {
        let Some(caller) = link.restricted_caller() else {
            return;
        };
        let civic = caller.tokens.civic_did();
        let grid = &link.base_url;
        let current = || self.market_current(link, revision);
        if !current() {
            return;
        }
        let Ok(Some(job)) = self.with_memory(|c| load(c, &self.did, grid, civic)) else {
            return;
        };
        let Some(g) = job.grant.as_ref() else { return };
        let alert = |state| self.duty_alert(g.duty(), state, Some(&job.key), None, tick);
        let done = || {
            self.with_memory(|c|c.execute("UPDATE local_market_authority SET phase='done',grant_json=NULL WHERE did=? AND grid=? AND civic=? AND opkey=?",params![self.did,grid,civic,job.key])).is_ok_and(|n|n==1)
        };
        let history = caller
            .call(read("receipt_operation_key", Some(&job.key)))
            .await
            .ok();
        if !current() {
            alert(DutyState::Paused);
            return;
        }
        if history.as_ref().is_some_and(|(s, t)| {
            *s == 200 && exact_receipt(t, &self.grid_name, civic, g, job.floor)
        }) {
            if done() {
                alert(DutyState::Recovered);
            }
            return;
        }
        if job.phase == "hold"
            || g.revision != revision
            || !history
                .as_ref()
                .is_some_and(|(s, t)| *s == 404 && receipt_missing(t))
        {
            alert(DutyState::Unavailable);
            return;
        }
        let floor = caller
            .call(read("listing_id", Some(&g.listing_id)))
            .await
            .ok()
            .filter(|(s, _)| *s == 200)
            .and_then(|(_, t)| exact_scope(&t, civic, g));
        let Some(floor) = floor.filter(|t| *t >= job.floor) else {
            alert(DutyState::Unavailable);
            return;
        };
        if !current() {
            alert(DutyState::Paused);
            return;
        }
        let Some(request) = g.request() else { return };
        let Some(permit) = IndependentPermit::issue(
            Workflow::Market,
            g.action(),
            Some(&g.listing_id),
            request.clone(),
        ) else {
            return;
        };
        let stored_floor = if job.phase == "ready" {
            floor
        } else {
            job.floor
        };
        if !self.with_memory(|c|c.execute("UPDATE local_market_authority SET phase='sent',floor=? WHERE did=? AND grid=? AND civic=? AND opkey=? AND phase=?",params![stored_floor,self.did,grid,civic,job.key,job.phase])).is_ok_and(|n|n==1){return;}
        let result = permit.send(&caller, request, current).await.ok();
        if result
            .as_ref()
            .is_some_and(|(s, t)| *s == 201 && exact_receipt(t, &self.grid_name, civic, g, floor))
            && done()
        {
            alert(DutyState::Recovered);
            return;
        }
        if result.is_some() {
            let _=self.with_memory(|c|c.execute("UPDATE local_market_authority SET phase='hold' WHERE did=? AND grid=? AND civic=? AND opkey=? AND phase='sent'",params![self.did,grid,civic,job.key]));
        }
        alert(DutyState::Uncertain);
    }
}

#[cfg(test)]
mod readiness;
