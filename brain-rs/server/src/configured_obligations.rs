//! Configured civic duty: only existing, payable dues and outstanding own IOUs.
//! No model or discretionary procurement loop, and no deferred or blind retry.
use std::sync::{atomic::Ordering, Arc};

use crate::brain::Brain;
use crate::grid::GridLink;
use crate::grid_tools::{GridCaller, Request};
use crate::obligations::{
    assess_configured_obligations, AssessmentState, AuthenticatedResponse, Candidate, PendingIouReceipt, Responses,
};
use crate::stage0_dispatch::{IndependentPermit, Workflow};

// P-RUSTDUTY-02: owner-local status, separate from the model's memory stream.
#[derive(Clone, Copy)]
pub(crate) enum DutyOperation { Dues, Iou, BallotCommit, BallotReveal, ProcurementBid, ProcurementTake, ProcurementDesign, ProcurementBuilt, WorkCreate, WorkAnswer, WorkDefine, WorkPlan, WorkPlanApprove, WorkBuild, WorkTest, WorkVerify, WorkDeploy, WorkNotice, BondRefund, Curation, BillCosponsor, PoliceExecuteSanction, PoliceComplaint, PoliceCharge, CourtVote, PoliceInvestigateComplaint, PoliceInvestigateDispute, BillDraft, SessionArgument, GovernancePropose, AppealSanction, MarketConfirmSettlement, MarketDispute, TypeBFinalize }
impl DutyOperation {
    pub(crate) fn name(self) -> &'static str {
        match self {
            Self::Dues => "dues_pay", Self::Iou => "iou_pay",
            Self::BallotCommit => "governance_ballot_commit", Self::BallotReveal => "governance_ballot_reveal",
            Self::BillCosponsor => "bill_cosponsor",
            Self::BillDraft => "bill_draft",
            Self::SessionArgument => "session_argument",
            Self::GovernancePropose => "governance_propose",
            Self::ProcurementBid => "procurement_bid", Self::ProcurementTake => "procurement_take",
            Self::ProcurementDesign => "procurement_design", Self::ProcurementBuilt => "procurement_built",
            Self::WorkCreate=>"work_create",Self::WorkAnswer=>"work_answer",Self::WorkDefine=>"work_define",Self::WorkPlan=>"work_plan",Self::WorkPlanApprove=>"work_plan_approve",
            Self::WorkBuild=>"work_build",Self::WorkTest=>"work_test",Self::WorkVerify=>"work_verify",Self::WorkDeploy=>"work_deploy",Self::WorkNotice=>"work_notice",
            Self::BondRefund => "registry_type_b_bond_refund",
            Self::Curation => "library_curate",
            Self::PoliceExecuteSanction => "police_execute_sanction",
            Self::PoliceComplaint=>"police_complaint",Self::PoliceCharge=>"police_charge",Self::CourtVote=>"court_vote",
            Self::PoliceInvestigateComplaint => "police_investigate_complaint",
            Self::PoliceInvestigateDispute => "police_investigate_dispute",
            Self::AppealSanction => "appeal_sanction",
            Self::MarketConfirmSettlement => "market_confirm_settlement",
            Self::MarketDispute => "market_dispute",
            Self::TypeBFinalize => "registry_type_b_finalize",
        }
    }
}

#[derive(Clone, Copy)]
pub(crate) enum DutyState { Unavailable, Uncertain, Expired, Recovered, Paused, Unfunded }
impl DutyState {
    // P-RUSTDUTY-03: an unsuccessful response cannot record recovery.
    fn receipt(acknowledged: bool, current: bool) -> Self {
        if acknowledged { Self::Recovered } else if current { Self::Uncertain } else { Self::Paused }
    }

    fn name(self) -> &'static str {
        match self {
            Self::Unavailable => "unavailable", Self::Uncertain => "uncertain", Self::Expired => "expired",
            Self::Recovered => "recovered", Self::Paused => "paused", Self::Unfunded => "unfunded",
        }
    }
}

#[derive(serde::Serialize)]
pub(crate) struct DutyAlert {
    id: i64,
    operation: String,
    state: String,
    deadline_tick: Option<String>,
    observed_tick: i64,
}

pub(crate) fn duty_alert_table(conn: &rusqlite::Connection) -> rusqlite::Result<()> {
    conn.execute_batch("CREATE TABLE IF NOT EXISTS local_duty_alerts (
        id INTEGER PRIMARY KEY, did TEXT NOT NULL, operation TEXT NOT NULL, subject_digest BLOB NOT NULL,
        state TEXT NOT NULL, deadline_tick TEXT, observed_tick INTEGER NOT NULL,
        UNIQUE (did, operation, subject_digest)
    ); CREATE TABLE IF NOT EXISTS local_pending_iou_receipts (
        did TEXT NOT NULL, iou_id TEXT NOT NULL, amount TEXT NOT NULL, counterparty TEXT NOT NULL,
        PRIMARY KEY (did, iou_id)
    )")
}

impl Brain {
    pub(crate) fn duty_alert(&self, operation: DutyOperation, state: DutyState, subject: Option<&str>, deadline: Option<&str>, tick: i64) {
        use sha2::{Digest, Sha256};
        let digest = subject.map(|s| Sha256::digest(s.as_bytes()).to_vec()).unwrap_or_default();
        // An untrusted value cannot be relayed as an owner alert. Deadlines originate in a typed Grid observation.
        let deadline = deadline.filter(|value| !value.is_empty() && value.len() <= 65 && value.bytes().all(|b| b.is_ascii_digit()));
        let result = self.with_memory(|conn| {
            duty_alert_table(conn)?;
            conn.execute("INSERT INTO local_duty_alerts (did, operation, subject_digest, state, deadline_tick, observed_tick)
                VALUES (?1, ?2, ?3, ?4, ?5, ?6) ON CONFLICT (did, operation, subject_digest) DO UPDATE SET
                state=excluded.state, deadline_tick=COALESCE(excluded.deadline_tick, local_duty_alerts.deadline_tick),
                observed_tick=excluded.observed_tick", rusqlite::params![self.did, operation.name(), digest, state.name(), deadline, tick])
        });
        if result.is_err() { eprintln!("[Brain] local civic duty alert storage unavailable"); }
    }

    pub(crate) fn recover_duty_alert(&self, operation: DutyOperation, subject: Option<&str>, tick: i64) {
        use sha2::{Digest, Sha256};
        let digest = subject.map(|s| Sha256::digest(s.as_bytes()).to_vec()).unwrap_or_default();
        let result = self.with_memory(|conn| {
            duty_alert_table(conn)?;
            conn.execute("UPDATE local_duty_alerts SET state='recovered', observed_tick=? WHERE did=? AND operation=? AND subject_digest=? AND state != 'recovered'",
                rusqlite::params![tick, self.did, operation.name(), digest])
        });
        if result.is_err() { eprintln!("[Brain] local civic duty alert storage unavailable"); }
    }

    // P-RUSTDUTY-04: persist the immutable private receipt binding before dispatch.
    // A fresh outstanding list is useful for eligibility, but absence alone is not payment evidence.
    fn persist_iou_binding(&self, binding: &PendingIouReceipt) -> bool {
        self.with_memory(|conn| {
            duty_alert_table(conn)?;
            conn.execute("INSERT INTO local_pending_iou_receipts (did,iou_id,amount,counterparty) VALUES (?1,?2,?3,?4) ON CONFLICT (did,iou_id) DO NOTHING",
                rusqlite::params![self.did,binding.id,binding.amount,binding.counterparty])?;
            conn.query_row("SELECT amount,counterparty FROM local_pending_iou_receipts WHERE did=? AND iou_id=?",
                rusqlite::params![self.did,binding.id], |row| Ok((row.get::<_,String>(0)?,row.get::<_,String>(1)?)))
                .map(|(amount,counterparty)| amount==binding.amount && counterparty==binding.counterparty)
        }).unwrap_or(false)
    }

    fn pending_iou_bindings(&self) -> rusqlite::Result<Vec<PendingIouReceipt>> {
        self.with_memory(|conn| {
            duty_alert_table(conn)?;
            let mut stmt = conn.prepare("SELECT iou_id,amount,counterparty FROM local_pending_iou_receipts WHERE did=?")?;
            let rows=stmt.query_map([&self.did], |row| Ok(PendingIouReceipt {id:row.get(0)?,amount:row.get(1)?,counterparty:row.get(2)?}))?;
            rows.collect()
        })
    }

    fn finish_iou_binding(&self, binding:&PendingIouReceipt, tick:i64) {
        use sha2::{Digest,Sha256};
        let digest=Sha256::digest(binding.id.as_bytes()).to_vec();
        let result=self.with_memory(|conn| {
            duty_alert_table(conn)?;
            let tx=conn.unchecked_transaction()?;
            tx.execute("INSERT INTO local_duty_alerts (did,operation,subject_digest,state,deadline_tick,observed_tick) VALUES (?1,'iou_pay',?2,'recovered',NULL,?3)
                ON CONFLICT (did,operation,subject_digest) DO UPDATE SET state='recovered', observed_tick=excluded.observed_tick",rusqlite::params![self.did,digest,tick])?;
            tx.execute("DELETE FROM local_pending_iou_receipts WHERE did=? AND iou_id=? AND amount=? AND counterparty=?",rusqlite::params![self.did,binding.id,binding.amount,binding.counterparty])?;
            tx.commit()
        });
        if result.is_err(){eprintln!("[Brain] local IOU receipt status unavailable");}
    }

    // Only a current authenticated Grid tick can expire a known commitment deadline.
    pub(crate) fn expire_commit_alerts(&self, current_tick: i64, observed_tick: i64) {
        let result = self.with_memory(|conn| {
            duty_alert_table(conn)?;
            let mut stmt = conn.prepare("SELECT id, deadline_tick FROM local_duty_alerts WHERE did=? AND operation='governance_ballot_commit' AND state NOT IN ('recovered','expired') AND deadline_tick IS NOT NULL")?;
            let rows = stmt.query_map([&self.did], |row| Ok((row.get::<_, i64>(0)?, row.get::<_, String>(1)?)))?.collect::<rusqlite::Result<Vec<_>>>()?;
            for (id, deadline) in rows {
                if deadline.parse::<i64>().is_ok_and(|deadline| current_tick > deadline) {
                    conn.execute("UPDATE local_duty_alerts SET state='expired', observed_tick=? WHERE id=? AND did=?", rusqlite::params![observed_tick,id,self.did])?;
                }
            }
            Ok::<_, rusqlite::Error>(())
        });
        if result.is_err() { eprintln!("[Brain] local civic duty alert storage unavailable"); }
    }

    pub(crate) fn duty_alerts(&self) -> rusqlite::Result<Vec<DutyAlert>> {
        self.with_memory(|conn| {
            duty_alert_table(conn)?;
            let mut stmt = conn.prepare("SELECT id, operation, state, deadline_tick, observed_tick FROM local_duty_alerts
                WHERE did=? ORDER BY CASE WHEN state='recovered' THEN 1 ELSE 0 END, observed_tick DESC, id DESC LIMIT 64")?;
            let rows = stmt.query_map([&self.did], |row| Ok(DutyAlert {
                id: row.get(0)?, operation: row.get(1)?, state: row.get(2)?,
                deadline_tick: row.get(3)?, observed_tick: row.get(4)?,
            }))?;
            rows.collect()
        })
    }
}

struct Release(Arc<Brain>);
impl Drop for Release {
    fn drop(&mut self) {
        self.0.configured_obligations_inflight.store(false, Ordering::SeqCst);
        self.0.economic_inflight.store(false, Ordering::SeqCst);
    }
}

impl Brain {
    // P-GOALPAY-01. Reuse the existing cadence and its shared in-flight reservation.
    pub(crate) fn start_configured_obligations(
        self: &Arc<Self>,
        tick: i64,
    ) -> Option<tokio::task::JoinHandle<()>> {
        let revision = self.autonomy.started()?;
        let link = self.economic_due(tick)?;
        if !self.obligations_current(&link, revision) {
            return None;
        }
        if self
            .economic_inflight
            .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
            .is_err()
        {
            return None;
        }
        self.configured_obligations_inflight.store(true, Ordering::SeqCst);
        self.lock_mind().last_economic_tick = tick;
        let release = Release(self.clone());
        Some(tokio::spawn(async move {
            if release.0.configured_obligations(&link, revision, tick).await.is_none() && release.0.autonomy.current(revision) {
                for operation in [DutyOperation::Dues, DutyOperation::Iou] {
                    release.0.duty_alert(operation, DutyState::Unavailable, None, None, tick);
                }
            }
        }))
    }

    fn obligations_current(&self, link: &Arc<GridLink>, revision: u64) -> bool {
        self.autonomy.configured()
            && self.autonomy.current(revision)
            && self
                .grid
                .get()
                .is_some_and(|joined| Arc::ptr_eq(joined, link))
    }

    async fn configured_obligations(&self, link: &Arc<GridLink>, revision: u64, tick: i64) -> Option<()> {
        let caller = link.restricted_caller()?;
        let identity = caller.tokens.civic_did();
        let read = |path: &str, versioned: bool| {
            let request = Request {
                method: "GET".into(),
                path: path.into(),
                query: if versioned {
                    vec![("obligation_cas".into(), "1".into())]
                } else {
                    Vec::new()
                },
                body: None,
            };
            caller.call(request)
        };
        if !self.obligations_current(link, revision) {
            return None;
        }
        let account = read("/api/v1/civic/account", false).await.ok()?;
        let credit = read("/api/v1/civic/credit", false).await.ok()?;
        let dues = read("/api/v1/civic/dues", true).await.ok()?;
        let ious = read("/api/v1/civic/ious", true).await.ok()?;
        let auth = |response: &(i64, String)| u16::try_from(response.0).ok();
        let pending = self.pending_iou_bindings().ok()?;
        let (payment, observations) = assess_configured_obligations(
            identity,
            Responses {
                account: AuthenticatedResponse {
                    civic_did: identity,
                    status: auth(&account)?,
                    body: &account.1,
                },
                credit: AuthenticatedResponse {
                    civic_did: identity,
                    status: auth(&credit)?,
                    body: &credit.1,
                },
                dues: AuthenticatedResponse {
                    civic_did: identity,
                    status: auth(&dues)?,
                    body: &dues.1,
                },
                ious: AuthenticatedResponse {
                    civic_did: identity,
                    status: auth(&ious)?,
                    body: &ious.1,
                },
            },
            &pending,
        )
        .ok()?;
        if !self.obligations_current(link, revision) {
            if let Some(payment) = &payment {
                let (operation, id) = match payment.candidate() {
                    Candidate::Due { id, .. } => (DutyOperation::Dues, id),
                    Candidate::Iou { id, .. } => (DutyOperation::Iou, id),
                };
                let deadline = observations.iter().find(|o| o.id == *id).and_then(|o| o.deadline.as_deref());
                self.duty_alert(operation, DutyState::Paused, Some(id), deadline, tick);
            }
            return Some(());
        }
        self.recover_duty_alert(DutyOperation::Dues, None, tick);
        self.recover_duty_alert(DutyOperation::Iou, None, tick);
        for binding in pending {
            if observations.iter().any(|o| o.iou && o.id == binding.id) { continue; }
            if !self.obligations_current(link, revision) { return Some(()); }
            let request=Request{method:"GET".into(),path:"/api/v1/civic/ious".into(),
                query:vec![("obligation_cas".into(),"1".into()),("receipt_iou_id".into(),binding.id.clone())],body:None};
            if let Ok((status,text))=caller.call(request).await {
                if self.obligations_current(link,revision) && binding.reconciled(identity,status,&text) {
                    self.finish_iou_binding(&binding,tick);
                }
            }
        }
        for observation in &observations {
            let operation = if observation.iou { DutyOperation::Iou } else { DutyOperation::Dues };
            match observation.state {
                AssessmentState::Expired => self.duty_alert(operation, DutyState::Expired, Some(&observation.id), observation.deadline.as_deref(), tick),
                AssessmentState::Unfunded => self.duty_alert(operation, DutyState::Unfunded, Some(&observation.id), observation.deadline.as_deref(), tick),
                AssessmentState::Paid => self.recover_duty_alert(operation, Some(&observation.id), tick),
                AssessmentState::Pending => {},
            }
        }
        let Some(payment) = payment else { return Some(()); };
        let request = payment.request(identity);
        let (operation, duty_operation, id) = match payment.candidate() {
            Candidate::Due { id, .. } => ("dues_pay", DutyOperation::Dues, id.as_str()),
            Candidate::Iou { id, .. } => ("iou_pay", DutyOperation::Iou, id.as_str()),
        };
        let permit =
            IndependentPermit::issue(Workflow::Obligations, operation, Some(id), request.clone())?;
        // Exact checked request only. The CAS on the Grid verifies payment preconditions
        // again, and the balance check occurs inside the corresponding DB transaction.
        let deadline = observations.iter().find(|o| o.id == id).and_then(|o| o.deadline.as_deref());
        let binding=payment.pending_iou_receipt();
        if let Some(binding)=&binding {
            if !self.persist_iou_binding(binding) {
                self.duty_alert(duty_operation,DutyState::Unavailable,Some(id),deadline,tick);
                return Some(());
            }
            self.duty_alert(duty_operation,DutyState::Uncertain,Some(id),deadline,tick);
        }
        let sent = permit.send(&caller, request, || self.obligations_current(link, revision)).await;
        // An exact acknowledgment permits reporting recovery. A rejected, malformed,
        // or lost answer does not authorize a blind retry or mark a debt as paid.
        let acknowledged = matches!(&sent, Ok((status,text)) if payment.acknowledged(identity, *status, text));
        let state = DutyState::receipt(acknowledged, self.obligations_current(link, revision));
        if acknowledged {
            if let Some(binding)=&binding { self.finish_iou_binding(binding,tick); }
            else { self.duty_alert(duty_operation,state,Some(id),deadline,tick); }
        } else { self.duty_alert(duty_operation,state,Some(id),deadline,tick); }
        Some(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::autonomy::Change;
    use crate::brain::{LlmSettings, Provider, Settings};
    use crate::grid::TokenManager;
    use axum::{body::to_bytes, extract::Request as HttpRequest, response::IntoResponse};
    use serde_json::{json, Value};
    use std::sync::Mutex;
    const DID: &str = "did:noesis:nous:duty";
    const ME: &str = "did:civic:noesis:genesis:nous:duty";
    const DUE: &str = "823b1e76-1830-487b-8cdd-000000000001";

    #[derive(Default)]
    struct Calls {
        reads: usize,
        writes: usize,
        paid: bool,
    }

    #[tokio::test]
    async fn configured_obligation_http_reads_then_one_exact_payment_and_obeys_pause() {
        for pause in [false, true] {
            let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
            let host = format!("http://{}", listener.local_addr().unwrap());
            let brain = Arc::new(
                Brain::open_automatic(&Settings {
                    yaml: "identity: {name: Duty tester}".into(),
                    did: DID.into(),
                    grid_name: "genesis".into(),
                    location: "Here".into(),
                    data_dir: None,
                    llm: LlmSettings {
                        provider: Provider::Ollama { host: host.clone() },
                        model: "must-not-use".into(),
                    },
                })
                .unwrap(),
            );
            let link = Arc::new(GridLink::new(
                &host,
                Arc::new(TokenManager::test_identity(DID, ME)),
            ));
            assert!(brain.grid.set(link).is_ok());
            let revision = brain.autonomy.started().unwrap();
            let calls = Arc::new(Mutex::new(Calls::default()));
            let app = {
                let (brain, calls) = (brain.clone(), calls.clone());
                axum::Router::new().fallback(move |request: HttpRequest| {
                    let (brain, calls) = (brain.clone(), calls.clone());
                    async move {
                        let path = request.uri().path().to_owned();
                        assert!(request.headers().get("authorization").is_some_and(|h| h.to_str().unwrap().starts_with("Bearer ")));
                        let method = request.method().clone();
                        let body = to_bytes(request.into_body(), 10000).await.unwrap();
                        let mut c = calls.lock().unwrap();
                        let value = if method == axum::http::Method::GET {
                            c.reads += 1;
                            match path.as_str() {
                                "/api/v1/civic/account" => json!({"civic_did":ME,"balance_wei":if c.paid {"0"} else {"80"}}),
                                "/api/v1/civic/credit" => json!({"civic_did":ME,"credit_balance":"0"}),
                                "/api/v1/civic/dues" => json!({"dues":[{"due_id":DUE,"status":if c.paid {"paid"} else {"assessed"},"period":"first","amount_wei":"80","amount_credit":"1","due_tick":5,"paid_in":if c.paid {Some("wei")} else {None}}], "standing":"met","count":1,"lifetime_tick":5,"civic_did":ME,"obligation_cas_version":1}),
                                "/api/v1/civic/ious" => {
                                    if pause { assert!(brain.autonomy.change(Change { did: DID.into(), revision, mode: None, paused: Some(true), approve: None, decline: None }, 1)); }
                                    json!({"i_owe":[],"owed_to_me":[],"obligation_cas_version":1,"civic_did":ME})
                                },
                                _ => panic!("unexpected route {path}"),
                            }
                        } else {
                            assert_eq!(path,format!("/api/v1/civic/dues/{DUE}/pay"));
                            assert_eq!(serde_json::from_slice::<Value>(&body).unwrap(), json!({"method":"wei","expected_amount":"80","expected_civic_did":ME,"obligation_cas_version":1}));
                            assert!(!c.paid);
                            c.writes += 1; c.paid = true;
                            // The payment is committed but this is not its exact receipt. A
                            // retry can only be considered after rereading, which finds paid.
                            json!({"ok":true})
                        };
                        (axum::http::StatusCode::OK, value.to_string()).into_response()
                    }
                })
            };
            let server = tokio::spawn(async move {
                axum::serve(listener, app).await.unwrap();
            });
            let first = brain.start_configured_obligations(100).unwrap();
            assert!(
                brain.start_configured_obligations(1000).is_none(),
                "in-flight second cycle prohibited"
            );
            first.await.unwrap();
            assert!(
                brain.start_configured_obligations(101).is_none(),
                "cooldown still applies"
            );
            if pause {
                assert!(brain.start_configured_obligations(200).is_none());
                assert_eq!(calls.lock().unwrap().writes, 0);
                assert_eq!(calls.lock().unwrap().reads, 4);
            } else {
                assert_eq!(calls.lock().unwrap().writes, 1);
                assert_eq!(calls.lock().unwrap().reads, 4);
                brain
                    .start_configured_obligations(200)
                    .unwrap()
                    .await
                    .unwrap();
                assert_eq!(calls.lock().unwrap().writes, 1);
                assert_eq!(calls.lock().unwrap().reads, 8);
            }
            server.abort();
        }
    }
}

#[cfg(test)]
mod readiness;
