//! P-RUSTPROC-01/02/03: configured scheduler, private owner authorization and actual
//! loopback Grid transport; the planner and model are never run.
use super::*;
use crate::{
    autonomy::Change,
    brain::{LlmSettings, Provider, Settings},
    grid::TokenManager,
};
use axum::{
    body::{to_bytes, Body},
    extract::Request as HttpRequest,
    response::IntoResponse,
};
use std::sync::Mutex;
use tower::ServiceExt;

const DID: &str = "did:noesis:nous:procurement-readiness";
const CIVIC: &str = "did:civic:noesis:genesis:nous:procurement";
const OTHER: &str = "did:civic:noesis:genesis:nous:other";
const NOTICE: &str = "11111111-1111-4111-8111-111111111111";
const CONTRACT: &str = "22222222-2222-4222-8222-222222222222";
const KEY: &str = "33333333-3333-4333-8333-333333333333";
const BID: &str = "44444444-4444-4444-8444-444444444444";
const FINGERPRINT: &str = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const OLD: &str = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
fn items() -> Vec<DesignItem> {
    serde_json::from_value(
        json!([{"kind":"door","pos":[-19.85,1.1,0],"size":[0.3,2.2,1.0],"label":"Public door"}]),
    )
    .unwrap()
}
fn design_sha() -> String {
    design_hash(&items()).unwrap()
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Kind {
    Bid,
    Take,
    Design,
    Built,
}
impl Kind {
    fn name(self) -> &'static str {
        match self {
            Self::Bid => "bid",
            Self::Take => "take",
            Self::Design => "design",
            Self::Built => "built",
        }
    }
}
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Case {
    Eligible,
    WrongRole,
    Unavailable,
    Pause,
    Restart,
    Retry,
    Rollback,
    Alert,
    Expiry,
    Reconcile,
    Deadline,
}
impl Case {
    fn name(self, kind: Kind) -> &'static str {
        match self {
            Self::Eligible => "eligible",
            Self::WrongRole => "wrong-role",
            Self::Unavailable => "unavailable",
            Self::Pause => "pause",
            Self::Restart => "restart",
            Self::Retry => "retry",
            Self::Rollback => "rollback",
            Self::Alert => "alert-delivery",
            Self::Expiry => "expiry",
            Self::Reconcile => "reconciliation",
            Self::Deadline => {
                if matches!(kind, Kind::Bid | Kind::Take) {
                    "near-deadline"
                } else {
                    "no-applicable-deadline"
                }
            }
        }
    }
}

struct GridState {
    kind: Kind,
    case: Case,
    fail: bool,
    lose: bool,
    corrupt_receipt: bool,
    expired: bool,
    receipts: std::collections::HashMap<String, Json>,
    posts: usize,
    reads: usize,
    submitted: Option<Json>,
    design: Option<String>,
    taken: bool,
    ambiguous_retry: bool,
}
impl GridState {
    fn response(&mut self, method: &str, path: &str, query: &str, body: Json) -> (u16, Json) {
        if method == "GET" {
            self.reads += 1;
            assert!(query.contains("procurement_cas=1"));
            if query.contains("receipt_operation_key=") {
                let key = query.split_once("receipt_operation_key=").unwrap().1;
                let Some(mut r) = self.receipts.get(key).cloned() else {
                    return (404, json!({"error":"procurement_receipt_not_found"}));
                };
                assert!(query.ends_with(r["operation_key"].as_str().unwrap()));
                if self.corrupt_receipt {
                    r["civic_did"] = json!(OTHER);
                }
                return (
                    200,
                    json!({"procurement_cas_version":1,"civic_did":CIVIC,"receipt":r}),
                );
            }
            if self.fail {
                return (
                    if self.case == Case::WrongRole {
                        403
                    } else {
                        503
                    },
                    json!({"error":"unavailable"}),
                );
            }
            if path.contains("notices/") {
                assert!(path.ends_with(NOTICE));
                let tick = if self.expired {
                    101
                } else if self.case == Case::Deadline {
                    100
                } else {
                    90
                };
                return (
                    200,
                    json!({"procurement_cas_version":1,"civic_did":CIVIC,"lifetime_tick":tick,"notice_sha256":FINGERPRINT,"notice":{"notice_id":NOTICE,"status":"open","budget_wei":"100","deadline_tick":100,"parcel_id":if self.kind==Kind::Take{json!("parcel")}else{Json::Null}}}),
                );
            }
            assert_eq!(path, MINE);
            let cards = if self.kind == Kind::Take && !self.taken {
                json!([])
            } else {
                json!([{"contract_id":CONTRACT,"notice_id":NOTICE,"parcel_id":"parcel","status":if self.expired{"fired"}else{"active"},"design_sha256":self.design.clone().or_else(||if self.kind==Kind::Take{None}else{Some(OLD.into())}),"returned_count":if self.kind==Kind::Take{0}else{2}}])
            };
            return (
                200,
                json!({"procurement_cas_version":1,"civic_did":CIVIC,"lifetime_tick":90,"contracts":cards}),
            );
        }
        assert_eq!(method, "POST");
        self.posts += 1;
        assert_eq!(body["procurement_cas_version"], 1);
        let key = body["operation_key"].as_str().unwrap().to_owned();
        assert!(operation_key(&key));
        let kind = if path.ends_with("/design") {
            Kind::Design
        } else if path.ends_with("/built") {
            Kind::Built
        } else if path.ends_with("/take") {
            Kind::Take
        } else if path.ends_with("/bids") {
            Kind::Bid
        } else {
            panic!("unknown fixture write")
        };
        if self.ambiguous_retry {
            self.ambiguous_retry = false;
            self.submitted = Some(body);
            self.receipts.remove(&key);
            return (0, Json::Null); // caller closes before delivering an HTTP status
        }
        let mut receipt = json!({"action":format!("procurement_{}",kind.name()),"target_id":if matches!(kind,Kind::Bid|Kind::Take){NOTICE}else{CONTRACT},"operation_key":key,"civic_did":CIVIC});
        match kind {
            Kind::Bid => {
                assert_eq!(body["expected_notice_sha256"], FINGERPRINT);
                assert_eq!(body["price_wei"], "40");
                assert_eq!(body["artifact_spec"], "Public report");
                receipt["notice_sha256"] = json!(FINGERPRINT);
                receipt["bid_id"] = json!(BID);
                receipt["price_wei"] = json!("40");
                receipt["artifact_sha256"] = json!(hash("Public report"));
            }
            Kind::Take => {
                self.taken = true;
                assert_eq!(body["expected_notice_sha256"], FINGERPRINT);
                receipt["notice_sha256"] = json!(FINGERPRINT);
                receipt["contract_id"] = json!(CONTRACT);
                receipt["wage_wei"] = json!("100");
            }
            Kind::Design => {
                assert_eq!(
                    body["expected_design_sha256"],
                    if self.kind == Kind::Take {
                        Json::Null
                    } else {
                        json!(OLD)
                    }
                );
                assert_eq!(
                    body["expected_returned_count"],
                    if self.kind == Kind::Take { 0 } else { 2 }
                );
                assert_eq!(
                    design_hash(
                        &serde_json::from_value::<Vec<DesignItem>>(body["items"].clone()).unwrap()
                    )
                    .unwrap(),
                    design_sha()
                );
                self.design = Some(design_sha());
                receipt["design_sha256"] = json!(design_sha());
                receipt["returned_count"] = json!(if self.kind == Kind::Take { 0 } else { 2 });
            }
            Kind::Built => {
                assert_eq!(body["expected_design_sha256"], design_sha());
                assert_eq!(
                    body["expected_returned_count"],
                    if self.kind == Kind::Take { 0 } else { 2 }
                );
                receipt["design_sha256"] = json!(design_sha());
                receipt["returned_count"] = json!(if self.kind == Kind::Take { 0 } else { 2 });
            }
        }
        self.submitted = Some(body);
        self.receipts.insert(key.to_owned(), receipt.clone());
        if self.lose {
            return (503, json!({"error":"response_lost"}));
        }
        (
            if matches!(kind, Kind::Bid | Kind::Take) {
                201
            } else {
                200
            },
            json!({"ok":true,"procurement_cas_version":1,"civic_did":CIVIC,"receipt":receipt}),
        )
    }
}
fn open_brain(path: &std::path::Path, host: &str) -> Arc<Brain> {
    let brain = Arc::new(
        Brain::open_automatic(&Settings {
            yaml: "identity: {name: Procurement fixture}".into(),
            did: DID.into(),
            grid_name: "genesis".into(),
            location: "Here".into(),
            data_dir: Some(path.into()),
            llm: LlmSettings {
                provider: Provider::Ollama { host: host.into() },
                model: "never-call-model".into(),
            },
        })
        .unwrap(),
    );
    assert!(brain
        .grid
        .set(Arc::new(GridLink::new(
            host,
            Arc::new(TokenManager::test_identity(DID, CIVIC))
        )))
        .is_ok());
    brain
}
fn set_paused(brain: &Brain, paused: bool, revision: u64) {
    assert!(brain.autonomy.change(
        Change {
            did: DID.into(),
            revision,
            mode: None,
            paused: Some(paused),
            approve: None,
            decline: None
        },
        1
    ));
}
async fn local(brain: Arc<Brain>, secret: &str, body: Option<Json>) -> (u16, Json) {
    let app = crate::http::router(Arc::new(crate::http::App {
        brain,
        secret: "fixture-owner-secret".into(),
        streaming: Default::default(),
        cohere: crate::transcribe::Cohere::from_env(&|_| None),
    }));
    let request = HttpRequest::builder()
        .method(if body.is_some() { "POST" } else { "GET" })
        .uri(if body.is_some() {
            "/local/autonomy/procurement"
        } else {
            "/local/autonomy"
        })
        .header("X-Brain-Secret", secret)
        .body(Body::from(body.map(|v| v.to_string()).unwrap_or_default()))
        .unwrap();
    let response = app.oneshot(request).await.unwrap();
    let status = response.status().as_u16();
    let body = to_bytes(response.into_body(), 300000).await.unwrap();
    (status, serde_json::from_slice(&body).unwrap_or(Json::Null))
}
async fn grant(brain: Arc<Brain>, kind: Kind) {
    let action = match kind {
        Kind::Bid => Action::Bid {
            target_id: NOTICE.into(),
            expected_notice_sha256: FINGERPRINT.into(),
            price_wei: "40".into(),
            artifact_spec: "Public report".into(),
        },
        Kind::Take => Action::Take {
            target_id: NOTICE.into(),
            expected_notice_sha256: FINGERPRINT.into(),
            wage_wei: "100".into(),
            design_items: items(),
        },
        _ => Action::Design {
            target_id: CONTRACT.into(),
            expected_design_sha256: Some(OLD.into()),
            expected_returned_count: 2,
            design_items: items(),
        },
    };
    let payload = serde_json::to_value(Approval {
        did: DID.into(),
        revision: brain.autonomy.started().unwrap(),
        operation_key: KEY.into(),
        action,
    })
    .unwrap();
    assert_eq!(
        local(brain.clone(), "invalid", Some(payload.clone()))
            .await
            .0,
        401
    );
    let mut wrong = payload.clone();
    wrong["did"] = json!(OTHER);
    assert_eq!(
        local(brain.clone(), "fixture-owner-secret", Some(wrong))
            .await
            .0,
        409
    );
    let built = json!({"did":DID,"revision":brain.autonomy.started().unwrap(),"operation_key":KEY,"action":"built","target_id":CONTRACT,"expected_design_sha256":OLD,"expected_returned_count":2});
    assert_eq!(
        local(brain.clone(), "fixture-owner-secret", Some(built))
            .await
            .0,
        409
    );
    let mut stale = payload.clone();
    stale["revision"] = json!(brain.autonomy.started().unwrap() + 1);
    assert_eq!(
        local(brain.clone(), "fixture-owner-secret", Some(stale))
            .await
            .0,
        409
    );
    assert_eq!(
        local(brain, "fixture-owner-secret", Some(payload)).await.0,
        200
    );
}
async fn poll(brain: &Arc<Brain>, tick: i64) {
    if let Some(h) = brain.start_configured_procurement(tick) {
        h.await.unwrap();
    }
}
async fn assert_alert(brain: Arc<Brain>, kind: Kind, state: &str) {
    let (_, v) = local(brain, "fixture-owner-secret", None).await;
    assert!(
        v["duty_alerts"]
            .as_array()
            .unwrap()
            .iter()
            .any(
                |r| r["operation"] == format!("procurement_{}", kind.name()) && r["state"] == state
            ),
        "missing {kind:?}/{state}: {v}"
    );
}
async fn run(kind: Kind, case: Case) {
    let dir = tempfile::tempdir().unwrap();
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let host = format!("http://{}", listener.local_addr().unwrap());
    let mut brain = open_brain(dir.path(), &host);
    let state = Arc::new(Mutex::new(GridState {
        kind,
        case,
        fail: false,
        lose: false,
        corrupt_receipt: false,
        expired: false,
        receipts: Default::default(),
        posts: 0,
        reads: 0,
        submitted: None,
        design: None,
        taken: false,
        ambiguous_retry: false,
    }));
    let app = {
        let state = state.clone();
        axum::Router::new().fallback(move |r: HttpRequest| {
            let state = state.clone();
            async move {
                assert!(r
                    .headers()
                    .get("authorization")
                    .is_some_and(|h| h.to_str().unwrap().starts_with("Bearer ")));
                let method = r.method().as_str().to_owned();
                let path = r.uri().path().to_owned();
                let query = r.uri().query().unwrap_or("").to_owned();
                let body = to_bytes(r.into_body(), 300000).await.unwrap();
                let body = serde_json::from_slice(&body).unwrap_or(Json::Null);
                let (status, response) =
                    state.lock().unwrap().response(&method, &path, &query, body);
                if status == 0 {
                    panic!("fixture closes connection before an HTTP response");
                }
                (
                    axum::http::StatusCode::from_u16(status).unwrap(),
                    response.to_string(),
                )
                    .into_response()
            }
        })
    };
    let server = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    grant(brain.clone(), kind).await;
    let baseline = if kind == Kind::Built {
        poll(&brain, 10).await;
        assert_eq!(state.lock().unwrap().posts, 1);
        assert_alert(brain.clone(), Kind::Design, "recovered").await;
        1
    } else {
        0
    };
    {
        let mut s = state.lock().unwrap();
        s.fail = matches!(
            case,
            Case::WrongRole | Case::Unavailable | Case::Alert | Case::Retry
        );
        s.lose = matches!(case, Case::Restart | Case::Rollback | Case::Reconcile);
        s.expired = case == Case::Expiry;
    }
    if case == Case::Pause {
        set_paused(&brain, true, brain.autonomy.started().unwrap());
    }
    poll(&brain, 20).await;
    match case {
        Case::Eligible | Case::Deadline => {
            assert_eq!(state.lock().unwrap().posts, baseline + 1);
            assert_alert(brain.clone(), kind, "recovered").await;
            if kind == Kind::Take {
                poll(&brain, 30).await;
                assert_alert(brain.clone(), Kind::Design, "recovered").await;
                poll(&brain, 40).await;
                assert_alert(brain.clone(), Kind::Built, "recovered").await;
                assert_eq!(state.lock().unwrap().posts, baseline + 3);
            }
        }
        Case::WrongRole | Case::Unavailable | Case::Alert => {
            assert_eq!(state.lock().unwrap().posts, baseline);
            assert_alert(brain.clone(), kind, "unavailable").await;
        }
        Case::Pause => {
            assert_eq!(state.lock().unwrap().posts, baseline);
            assert_alert(brain.clone(), kind, "paused").await;
        }
        Case::Expiry => {
            assert_eq!(state.lock().unwrap().posts, baseline);
            assert_alert(
                brain.clone(),
                kind,
                if matches!(kind, Kind::Bid | Kind::Take) {
                    "expired"
                } else {
                    "unavailable"
                },
            )
            .await;
        }
        Case::Retry => {
            assert_eq!(state.lock().unwrap().posts, baseline);
            let reads = state.lock().unwrap().reads;
            {
                let mut s = state.lock().unwrap();
                s.fail = false;
                s.ambiguous_retry = true;
            }
            poll(&brain, 30).await;
            assert!(state.lock().unwrap().reads > reads);
            assert_eq!(state.lock().unwrap().posts, baseline + 1);
            assert_alert(brain.clone(), kind, "uncertain").await;
            let key = state.lock().unwrap().submitted.as_ref().unwrap()["operation_key"].clone();
            let reads = state.lock().unwrap().reads;
            poll(&brain, 40).await;
            assert!(state.lock().unwrap().reads > reads + 1);
            assert_eq!(state.lock().unwrap().posts, baseline + 2);
            assert_eq!(
                state.lock().unwrap().submitted.as_ref().unwrap()["operation_key"],
                key
            );
            assert_alert(brain.clone(), kind, "recovered").await;
        }
        Case::Restart | Case::Rollback | Case::Reconcile => {
            assert_eq!(state.lock().unwrap().posts, baseline + 1);
            assert_alert(brain.clone(), kind, "uncertain").await;
            if case == Case::Restart {
                drop(brain);
                brain = open_brain(dir.path(), &host);
            }
            if case == Case::Rollback {
                let revision = brain.autonomy.started().unwrap();
                set_paused(&brain, true, revision);
                set_paused(&brain, false, revision + 1);
            }
            if case == Case::Reconcile {
                state.lock().unwrap().corrupt_receipt = true;
                poll(&brain, 30).await;
                assert_eq!(state.lock().unwrap().posts, baseline + 1);
                assert_alert(brain.clone(), kind, "uncertain").await;
                state.lock().unwrap().corrupt_receipt = false;
            }
            poll(&brain, 40).await;
            assert_eq!(state.lock().unwrap().posts, baseline + 1);
            assert_alert(brain.clone(), kind, "recovered").await;
            if case == Case::Rollback && matches!(kind, Kind::Take | Kind::Design) {
                state.lock().unwrap().lose = false;
                poll(&brain, 50).await;
                let child = if kind == Kind::Take {
                    Kind::Design
                } else {
                    Kind::Built
                };
                assert_alert(brain.clone(), child, "recovered").await;
                assert_eq!(state.lock().unwrap().posts, baseline + 2);
            }
        }
    }
    // There is no model endpoint; all network activity was authenticated Grid protocol.
    server.abort();
    println!(
        "NOESIS_STAGE0_FIXTURE_PASS procurement_{} {}",
        kind.name(),
        case.name(kind)
    );
}
macro_rules! fixtures{($kind:ident,$($name:ident:$case:ident),*$(,)?)=>{$(#[tokio::test]async fn $name(){run(Kind::$kind,Case::$case).await;})*};}
fixtures!(Bid,bid_eligible:Eligible,bid_wrong_role:WrongRole,bid_unavailable:Unavailable,bid_pause:Pause,bid_restart:Restart,bid_retry:Retry,bid_rollback:Rollback,bid_alert_delivery:Alert,bid_expiry:Expiry,bid_reconciliation:Reconcile,bid_deadline:Deadline);
fixtures!(Take,take_eligible:Eligible,take_wrong_role:WrongRole,take_unavailable:Unavailable,take_pause:Pause,take_restart:Restart,take_retry:Retry,take_rollback:Rollback,take_alert_delivery:Alert,take_expiry:Expiry,take_reconciliation:Reconcile,take_deadline:Deadline);
fixtures!(Design,design_eligible:Eligible,design_wrong_role:WrongRole,design_unavailable:Unavailable,design_pause:Pause,design_restart:Restart,design_retry:Retry,design_rollback:Rollback,design_alert_delivery:Alert,design_expiry:Expiry,design_reconciliation:Reconcile,design_deadline:Deadline);
fixtures!(Built,built_eligible:Eligible,built_wrong_role:WrongRole,built_unavailable:Unavailable,built_pause:Pause,built_restart:Restart,built_retry:Retry,built_rollback:Rollback,built_alert_delivery:Alert,built_expiry:Expiry,built_reconciliation:Reconcile,built_deadline:Deadline);
