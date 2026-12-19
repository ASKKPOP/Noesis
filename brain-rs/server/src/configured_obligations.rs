//! Configured civic duty: only existing, payable dues and outstanding own IOUs.
//! No model or discretionary procurement loop, and no deferred or blind retry.
use std::sync::{atomic::Ordering, Arc};

use crate::brain::Brain;
use crate::grid::{GridLink, HttpGrid};
use crate::grid_tools::{GridCaller, Request};
use crate::obligations::{
    select_configured_obligation, AuthenticatedResponse, Candidate, Responses,
};
use crate::stage0_dispatch::{IndependentPermit, Workflow};

struct Release(Arc<Brain>);
impl Drop for Release {
    fn drop(&mut self) {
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
        self.lock_mind().last_economic_tick = tick;
        let release = Release(self.clone());
        Some(tokio::spawn(async move {
            release.0.configured_obligations(&link, revision).await;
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

    async fn configured_obligations(&self, link: &Arc<GridLink>, revision: u64) -> Option<()> {
        let caller = HttpGrid {
            activity: link.activity.clone(),
            base_url: link.base_url.clone(),
            tokens: link.tokens.clone(),
            client: crate::tls::client_builder()
                .redirect(reqwest::redirect::Policy::none())
                .build()
                .ok()?,
        };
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
        let payment = select_configured_obligation(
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
        )
        .ok()??;
        let request = payment.request(identity);
        let (operation, id) = match payment.candidate() {
            Candidate::Due { id, .. } => ("dues_pay", id.as_str()),
            Candidate::Iou { id, .. } => ("iou_pay", id.as_str()),
        };
        let permit =
            IndependentPermit::issue(Workflow::Obligations, operation, Some(id), request.clone())?;
        // Exact checked request only. The CAS on the Grid verifies payment preconditions
        // again, and the balance check occurs inside the corresponding DB transaction.
        if let Ok((status, text)) = permit
            .send(&caller, request, || {
                self.obligations_current(link, revision)
            })
            .await
        {
            if payment.acknowledged(identity, status, &text) {
                // The Grid's recorded payment is the only success source. No local ledger
                // is decremented or marked paid, and no retry is queued.
                eprintln!("[Brain] configured civic obligation payment acknowledged");
            }
        }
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
