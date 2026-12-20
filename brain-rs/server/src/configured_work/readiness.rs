//! Actual configured scheduler and local owner route against a loopback versioned Grid.
//! P-RUSTWORK-01/02/03: exact role, public evidence, durable receipt reconciliation.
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
use std::sync::{Arc, Mutex};
use tower::ServiceExt;
pub(super) const DID: &str = "did:noesis:nous:work-fixture";
pub(super) const ME: &str = "did:civic:noesis:genesis:nous:work-fixture";
pub(super) const OTHER: &str = "did:civic:noesis:genesis:nous:other";
const PERSON: &str = "did:civic:noesis:genesis:person:owner";
pub(super) const ID: &str = "11111111-1111-4111-8111-111111111111";
pub(super) const KEY: &str = "22222222-2222-4222-8222-222222222222";
const CLOCK_NOTE: &str = "Read the Grid clock at its authenticated endpoint.";
const CLOCK_VERIFY: &str = "Independently read the Grid clock at or beyond the recorded tick.";
const CHECK: &str = "Record the observed Grid tick";
fn goal(owner: &str) -> String {
    format!(
        "Check the Grid clock (epoch 3, invitation {})",
        &hash(format!("genesis\0{owner}\x003"))[..24]
    )
}
fn base(owner: &str, builder: &str, stage: &str) -> J {
    json!({"work_id":ID,"grid":"genesis","stage":stage,"version":7,"goal":"Publish a public report","for_whom":"Grid members","owner":owner,"owner_kind":"nous","builder":builder,"answer":null,"for_what":"","how":"","which":[],"checks":[],"plan":[],"plan_approved":false,"results":[],"refusals":0,"last_refusal":null,"verified":null,"result":null,"notice":null,"created_tick":80,"updated_tick":90})
}
pub(super) fn card(a: Action) -> J {
    let (owner, builder) = match a {
        Action::Answer => (OTHER, ME),
        Action::Verify => (OTHER, OTHER),
        _ => (ME, ME),
    };
    let mut c = base(
        owner,
        builder,
        match a {
            Action::Answer => "goal",
            Action::PlanApprove => "plan",
            Action::Create => "define",
            _ => a.name(),
        },
    );
    if matches!(
        a,
        Action::Build | Action::Test | Action::Verify | Action::Deploy
    ) {
        c["goal"] = json!(goal(owner));
        c["for_what"] = json!("Check that the simulated Grid clock is running.");
        c["how"] = json!("Read the Grid clock endpoint and record its observed tick.");
        c["which"] = json!([CLOCK]);
        c["checks"] = json!([CHECK]);
        c["plan_approved"] = json!(true);
        let done = a != Action::Build;
        c["plan"] = json!([{"step":1,"do":CHECK,"by_tick":100,"done":done,"done_tick":if done{json!(95)}else{J::Null},"note":if done{CLOCK_NOTE}else{""}}]);
        c["results"] = if matches!(a, Action::Verify | Action::Deploy) {
            json!([{"passed":true,"evidence":format!("{CLOCK} reached at least tick 95."),"tick":96}])
        } else {
            json!([null])
        };
        if a == Action::Deploy {
            c["verified"] = json!({"by":OTHER,"reason":CLOCK_VERIFY,"tick":97});
        }
    } else if matches!(a, Action::Plan | Action::PlanApprove | Action::Notice) {
        c["for_what"] = json!("Public report");
        c["how"] = json!("Read published records");
        c["checks"] = json!(["check"]);
        c["results"] = json!([null]);
        if a != Action::Plan {
            c["plan"] = json!([{"step":1,"do":"Read records","by_tick":100,"done":a==Action::Notice,"done_tick":if a==Action::Notice{json!(90)}else{J::Null},"note":if a==Action::Notice{"Public read"}else{""}}]);
        }
        if a == Action::Notice {
            c["plan_approved"] = json!(true);
            c["results"] = json!([{"passed":true,"evidence":"Public test","tick":91}]);
            c["verified"] = json!({"by":OTHER,"reason":"Independent evidence","tick":92});
            c["result"] = json!({"where":"Work card","changed":"Report","built_by":ME,"verified_by":OTHER,"built_from":[],"tick":93});
        }
    }
    c
}
pub(super) fn public(a: Action) -> J {
    match a {
        Action::Create => {
            json!({"goal":"Publish a public report","for_whom":"Grid members","builder":ME})
        }
        Action::Answer => json!({"accept":true,"reason":"Approved public work"}),
        Action::Define => {
            json!({"for_what":"Public report","how":"Read published records","which":[],"checks":["check"]})
        }
        Action::Plan => json!({"steps":[{"do":"Read records","by_tick":100}]}),
        Action::PlanApprove => json!({}),
        Action::Build => json!({"step":1,"note":CLOCK_NOTE}),
        Action::Test => {
            json!({"check":1,"passed":true,"evidence":format!("{CLOCK} reached at least tick 95.")})
        }
        Action::Verify => json!({"confirm":true,"reason":CLOCK_VERIFY}),
        Action::Deploy => deploy_body(),
        Action::Notice => {
            json!({"goal_info":"Public goal","guide":"Public guide","presentation":"Public presentation"})
        }
    }
}
pub(super) fn card_hash(c: &J) -> String {
    hash(c.to_string())
}
pub(super) fn grant(a: Action, c: &J, revision: u64) -> Grant {
    Grant {
        did: DID.into(),
        revision,
        operation_key: KEY.into(),
        action: a,
        work_id: (a != Action::Create).then(|| ID.into()),
        version: (a != Action::Create).then_some(7),
        expected_work_sha256: (a != Action::Create).then(|| card_hash(c)),
        public_fields: public(a),
    }
}
pub(super) fn transition(a: Action, b: &J, c: &J, now: u64) -> J {
    let mut n = c.clone();
    if a == Action::Create {
        n = base(ME, ME, "define");
        n["version"] = json!(1);
        n["created_tick"] = json!(now);
    } else {
        n["version"] = json!(c["version"].as_u64().unwrap() + 1);
    }
    n["updated_tick"] = json!(now);
    match a {
        Action::Create => {}
        Action::Answer => {
            n["stage"] = json!("define");
            n["answer"] = json!({"accepted":true,"reason":b["reason"],"tick":now});
        }
        Action::Define => {
            n["stage"] = json!("plan");
            for k in ["for_what", "how", "which", "checks"] {
                n[k] = b[k].clone();
            }
            n["results"] = json!([null]);
        }
        Action::Plan => {
            n["plan"] = json!([{"step":1,"do":"Read records","by_tick":100,"done":false,"done_tick":null,"note":""}]);
        }
        Action::PlanApprove => {
            n["stage"] = json!("build");
            n["plan_approved"] = json!(true);
        }
        Action::Build => {
            n["plan"][0]["done"] = json!(true);
            n["plan"][0]["done_tick"] = json!(now);
            n["plan"][0]["note"] = b["note"].clone();
            n["stage"] = json!("test");
        }
        Action::Test => {
            n["results"] = json!([{"passed":true,"evidence":b["evidence"],"tick":now}]);
            n["stage"] = json!("verify");
        }
        Action::Verify => {
            n["verified"] = json!({"by":ME,"reason":b["reason"],"tick":now});
            n["stage"] = json!("deploy");
        }
        Action::Deploy => {
            n["result"] = json!({"where":b["where"],"changed":b["changed"],"built_by":ME,"verified_by":c["verified"]["by"],"built_from":c["which"],"tick":now});
            n["stage"] = json!("notice");
        }
        Action::Notice => {
            n["notice"] = json!({"goal_info":b["goal_info"],"guide":b["guide"],"presentation":b["presentation"],"by":ME,"tick":now});
            n["stage"] = json!("done");
        }
    }
    n
}
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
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
    Conflict,
    Retrograde,
}
impl Case {
    fn label(self, a: Action) -> &'static str {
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
            Self::Deadline if a == Action::Build => "near-deadline",
            Self::Deadline => "no-applicable-deadline",
            Self::Conflict => "conflict-regression",
            Self::Retrograde => "retrograde-regression",
        }
    }
}
struct State {
    action: Action,
    case: Case,
    card: J,
    receipt: Option<J>,
    posts: usize,
    reads: usize,
    fail: bool,
    receipt_fail: bool,
    lose: bool,
    ambiguous: bool,
    corrupt: bool,
    expired: bool,
    key: Option<String>,
    finished: bool,
    conflict: bool,
    retrograde: bool,
}
impl State {
    fn response(&mut self, method: &str, path: &str, query: &str, body: J) -> (u16, J) {
        if method == "GET" {
            self.reads += 1;
            if path == CLOCK {
                return (
                    200,
                    json!({"epoch":3,"startedAt":if self.expired&&self.action!=Action::Build{123457}else{123456},"tick":if self.expired{101}else if self.case==Case::Deadline{100}else{99}}),
                );
            }
            assert!(query.contains("work_cas=1"));
            if query.contains("receipt_operation_key=") {
                if self.receipt_fail {
                    return (503, json!({"error":"unavailable"}));
                }
                if let Some(mut receipt) = self.receipt.clone() {
                    assert!(query.ends_with(receipt["operation_key"].as_str().unwrap()));
                    if self.corrupt {
                        receipt["result_version"] = json!(999);
                    }
                    return (
                        200,
                        json!({"work_cas_version":1,"civic_did":ME,"receipt":receipt}),
                    );
                }
                return (404, json!({"error":"work_receipt_not_found"}));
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
            if path == WORKS {
                let list = if self.action == Action::Create || self.finished {
                    vec![]
                } else {
                    vec![self.card.clone()]
                };
                return (
                    200,
                    json!({"work_cas_version":1,"civic_did":ME,"kind":"nous","lifetime_tick":199,"works":list,"count":list.len()}),
                );
            }
            assert_eq!(path, format!("{WORKS}/{ID}"));
            let op = match self.action {
                Action::Plan => "set_plan",
                Action::PlanApprove => "approve_plan",
                Action::Build => "complete_step",
                Action::Test => "record_check",
                Action::Notice => "announce",
                _ => self.action.name(),
            };
            let mut d = json!({"work_cas_version":1,"civic_did":ME,"kind":"nous","lifetime_tick":199,"work":self.card,"work_sha256":card_hash(&self.card),"may":if matches!(self.action,Action::Plan|Action::PlanApprove){json!(["set_plan","approve_plan"])}else{json!([op])}});
            if self.card["goal"]
                .as_str()
                .unwrap()
                .starts_with("Check the Grid clock")
            {
                d["clock_binding"] = json!({"epoch":3,"started_at":123456,"lifetime_origin":100});
                d["clock_tick"] = json!(99);
            }
            return (200, d);
        }
        assert_eq!(method, "POST");
        self.posts += 1;
        assert_eq!(body["work_cas_version"], 1);
        let operation_key = body["operation_key"].as_str().unwrap().to_owned();
        assert!(key(&operation_key));
        if let Some(old) = &self.key {
            assert_eq!(old, &operation_key);
        } else {
            self.key = Some(operation_key.clone());
        }
        let expected_path = if self.action == Action::Create {
            WORKS.into()
        } else {
            format!(
                "{WORKS}/{ID}/{}",
                if self.action == Action::PlanApprove {
                    "plan/approve"
                } else {
                    self.action.name()
                }
            )
        };
        assert_eq!(path, expected_path);
        if self.action != Action::Create {
            assert_eq!(body["version"], 7);
            assert_eq!(body["expected_work_sha256"], card_hash(&self.card));
        }
        let fields = public(self.action);
        for (k, v) in fields.as_object().unwrap() {
            assert_eq!(&body[k], v);
        }
        if self.ambiguous {
            self.ambiguous = false;
            return (0, J::Null);
        }
        if self.conflict {
            return (409, json!({"error":"work_version_conflict"}));
        }
        let now = if self.retrograde {
            98
        } else if self.case == Case::Deadline {
            100
        } else {
            99
        };
        let after = transition(self.action, &fields, &self.card, now);
        let receipt = json!({"operation_key":operation_key,"action":self.action.operation(),"work_id":ID,"civic_did":ME,"base_version":if self.action==Action::Create{J::Null}else{json!(7)},"base_work_sha256":if self.action==Action::Create{J::Null}else{json!(card_hash(&self.card))},"request":fields,"result_version":after["version"],"result_work_sha256":card_hash(&after),"work":after});
        self.receipt = Some(receipt.clone());
        self.finished = true;
        if self.lose {
            return (503, json!({"error":"lost"}));
        }
        (
            if self.action == Action::Create {
                201
            } else {
                200
            },
            json!({"ok":true,"work_cas_version":1,"civic_did":ME,"receipt":receipt}),
        )
    }
}
fn open(path: &std::path::Path, host: &str) -> Arc<Brain> {
    let b = Arc::new(
        Brain::open_automatic(&Settings {
            yaml: "identity: {name: Work fixture}".into(),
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
    assert!(b
        .grid
        .set(Arc::new(GridLink::new(
            host,
            Arc::new(TokenManager::test_identity(DID, ME))
        )))
        .is_ok());
    b
}
fn pause(b: &Brain, value: bool, revision: u64) {
    assert!(b.autonomy.change(
        Change {
            did: DID.into(),
            revision,
            mode: None,
            paused: Some(value),
            approve: None,
            decline: None
        },
        1
    ));
}
async fn local(b: Arc<Brain>, secret: &str, payload: Option<J>) -> (u16, J) {
    let app = crate::http::router(Arc::new(crate::http::App {
        brain: b,
        secret: "fixture-owner-secret".into(),
        streaming: Default::default(),
        cohere: crate::transcribe::Cohere::from_env(&|_| None),
    }));
    let req = HttpRequest::builder()
        .method(if payload.is_some() { "POST" } else { "GET" })
        .uri(if payload.is_some() {
            "/local/autonomy/work"
        } else {
            "/local/autonomy"
        })
        .header("X-Brain-Secret", secret)
        .body(Body::from(
            payload.map(|v| v.to_string()).unwrap_or_default(),
        ))
        .unwrap();
    let r = app.oneshot(req).await.unwrap();
    let status = r.status().as_u16();
    let text = to_bytes(r.into_body(), 300000).await.unwrap();
    (status, serde_json::from_slice(&text).unwrap_or(J::Null))
}
async fn poll(b: &Arc<Brain>, tick: i64) {
    if let Some(j) = b.start_configured_peer_work(tick) {
        j.await.unwrap();
    } else if let Some(revision) = b.autonomy.started() {
        if let Some(link) = b.configured_peer_due(tick) {
            b.poll_configured_peer(&link, tick, revision).await;
        }
    }
}
async fn alert(b: Arc<Brain>, a: Action, state: &str) {
    let (status, v) = local(b, "fixture-owner-secret", None).await;
    assert_eq!(status, 200);
    assert!(
        v["duty_alerts"]
            .as_array()
            .unwrap()
            .iter()
            .any(|r| r["operation"] == a.operation() && r["state"] == state),
        "missing {:?}/{state}: {v}",
        a
    );
}
async fn run(a: Action, case: Case) {
    let dir = tempfile::tempdir().unwrap();
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let host = format!("http://{}", listener.local_addr().unwrap());
    let mut b = open(dir.path(), &host);
    let state = Arc::new(Mutex::new(State {
        action: a,
        case,
        card: card(a),
        receipt: None,
        posts: 0,
        reads: 0,
        fail: false,
        receipt_fail: false,
        lose: false,
        ambiguous: false,
        corrupt: false,
        expired: false,
        key: None,
        finished: false,
        conflict: case == Case::Conflict,
        retrograde: case == Case::Retrograde,
    }));
    let app = {
        let state = state.clone();
        axum::Router::new().fallback(move |r: HttpRequest| {
            let state = state.clone();
            async move {
                assert!(r
                    .headers()
                    .get("authorization")
                    .is_some_and(|x| x.to_str().unwrap().starts_with("Bearer ")));
                let method = r.method().as_str().to_owned();
                let path = r.uri().path().to_owned();
                let query = r.uri().query().unwrap_or("").to_owned();
                let body = to_bytes(r.into_body(), 200000).await.unwrap();
                let body = serde_json::from_slice(&body).unwrap_or(J::Null);
                let (status, response) =
                    state.lock().unwrap().response(&method, &path, &query, body);
                if status == 0 {
                    panic!("fixture transport closed before status");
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
    let revision = b.autonomy.started().unwrap();
    if !a.automatic() {
        let payload =
            serde_json::to_value(grant(a, &state.lock().unwrap().card, revision)).unwrap();
        assert_eq!(local(b.clone(), "bad", Some(payload.clone())).await.0, 401);
        let mut wrong = payload.clone();
        wrong["revision"] = json!(revision + 1);
        assert_eq!(
            local(b.clone(), "fixture-owner-secret", Some(wrong))
                .await
                .0,
            409
        );
        assert_eq!(
            local(b.clone(), "fixture-owner-secret", Some(payload))
                .await
                .0,
            200
        );
    }
    if a.automatic()
        && matches!(
            case,
            Case::Pause | Case::WrongRole | Case::Unavailable | Case::Alert
        )
    {
        state.lock().unwrap().receipt_fail = true;
        poll(&b, 20).await;
        assert_eq!(state.lock().unwrap().posts, 0);
        state.lock().unwrap().receipt_fail = false;
    }
    {
        let mut s = state.lock().unwrap();
        s.fail = matches!(
            case,
            Case::WrongRole | Case::Unavailable | Case::Alert | Case::Retry
        );
        s.lose = matches!(case, Case::Restart | Case::Rollback | Case::Reconcile);
        s.expired = case == Case::Expiry && (a.automatic() || a == Action::Verify);
    }
    if case == Case::Pause {
        pause(&b, true, revision);
    }
    if case == Case::Expiry && !a.automatic() && a != Action::Verify {
        pause(&b, true, revision);
        pause(&b, false, revision + 1);
    }
    poll(&b, 40).await;
    match case {
        Case::Eligible | Case::Deadline => {
            assert_eq!(state.lock().unwrap().posts, 1);
            alert(b.clone(), a, "recovered").await;
        }
        Case::WrongRole | Case::Unavailable | Case::Alert => {
            assert_eq!(state.lock().unwrap().posts, 0);
            alert(b.clone(), a, "unavailable").await;
        }
        Case::Pause => {
            assert_eq!(state.lock().unwrap().posts, 0);
            alert(b.clone(), a, "paused").await;
        }
        Case::Expiry => {
            assert_eq!(state.lock().unwrap().posts, 0);
            if !a.automatic() && a != Action::Verify {
                alert(b.clone(), a, "paused").await;
            } else if a == Action::Build {
                alert(b.clone(), a, "expired").await;
            } else {
                alert(b.clone(), a, "unavailable").await;
            }
        }
        Case::Retry => {
            assert_eq!(state.lock().unwrap().posts, 0);
            {
                let mut s = state.lock().unwrap();
                s.fail = false;
                s.ambiguous = true;
            }
            poll(&b, 60).await;
            assert_eq!(state.lock().unwrap().posts, 1);
            alert(b.clone(), a, "uncertain").await;
            let reads = state.lock().unwrap().reads;
            poll(&b, 80).await;
            assert_eq!(state.lock().unwrap().posts, 2);
            assert!(state.lock().unwrap().reads > reads + 1);
            alert(b.clone(), a, "recovered").await;
        }
        Case::Restart | Case::Rollback | Case::Reconcile => {
            assert_eq!(state.lock().unwrap().posts, 1);
            alert(b.clone(), a, "uncertain").await;
            if case == Case::Restart {
                drop(b);
                b = open(dir.path(), &host);
            }
            if case == Case::Rollback {
                let r = b.autonomy.started().unwrap();
                pause(&b, true, r);
                pause(&b, false, r + 1);
            }
            if case == Case::Reconcile {
                state.lock().unwrap().corrupt = true;
                poll(&b, 60).await;
                alert(b.clone(), a, "uncertain").await;
                state.lock().unwrap().corrupt = false;
            }
            poll(&b, 80).await;
            assert_eq!(state.lock().unwrap().posts, 1);
            alert(b.clone(), a, "recovered").await;
        }
        Case::Conflict | Case::Retrograde => {
            assert_eq!(state.lock().unwrap().posts, 1);
            alert(b.clone(), a, "uncertain").await;
            poll(&b, 60).await;
            assert_eq!(state.lock().unwrap().posts, 1);
            alert(b.clone(), a, "uncertain").await;
        }
    }
    server.abort();
    if !matches!(case, Case::Conflict | Case::Retrograde) {
        println!(
            "NOESIS_STAGE0_FIXTURE_PASS {} {}",
            a.operation(),
            case.label(a)
        );
    }
}
macro_rules! fixtures{($a:ident,$($n:ident:$case:ident),*)=>{$(#[tokio::test]async fn $n(){run(Action::$a,Case::$case).await;})*};}
fixtures!(Create,create_eligible:Eligible,create_wrong_role:WrongRole,create_unavailable:Unavailable,create_pause:Pause,create_restart:Restart,create_retry:Retry,create_rollback:Rollback,create_alert_delivery:Alert,create_expiry:Expiry,create_reconciliation:Reconcile,create_deadline:Deadline);
fixtures!(Answer,answer_eligible:Eligible,answer_wrong_role:WrongRole,answer_unavailable:Unavailable,answer_pause:Pause,answer_restart:Restart,answer_retry:Retry,answer_rollback:Rollback,answer_alert_delivery:Alert,answer_expiry:Expiry,answer_reconciliation:Reconcile,answer_deadline:Deadline);
fixtures!(Define,define_eligible:Eligible,define_wrong_role:WrongRole,define_unavailable:Unavailable,define_pause:Pause,define_restart:Restart,define_retry:Retry,define_rollback:Rollback,define_alert_delivery:Alert,define_expiry:Expiry,define_reconciliation:Reconcile,define_deadline:Deadline);
fixtures!(Plan,plan_eligible:Eligible,plan_wrong_role:WrongRole,plan_unavailable:Unavailable,plan_pause:Pause,plan_restart:Restart,plan_retry:Retry,plan_rollback:Rollback,plan_alert_delivery:Alert,plan_expiry:Expiry,plan_reconciliation:Reconcile,plan_deadline:Deadline);
fixtures!(PlanApprove,plan_approve_eligible:Eligible,plan_approve_wrong_role:WrongRole,plan_approve_unavailable:Unavailable,plan_approve_pause:Pause,plan_approve_restart:Restart,plan_approve_retry:Retry,plan_approve_rollback:Rollback,plan_approve_alert_delivery:Alert,plan_approve_expiry:Expiry,plan_approve_reconciliation:Reconcile,plan_approve_deadline:Deadline);
fixtures!(Build,build_eligible:Eligible,build_wrong_role:WrongRole,build_unavailable:Unavailable,build_pause:Pause,build_restart:Restart,build_retry:Retry,build_rollback:Rollback,build_alert_delivery:Alert,build_expiry:Expiry,build_reconciliation:Reconcile,build_deadline:Deadline);
fixtures!(Test,test_eligible:Eligible,test_wrong_role:WrongRole,test_unavailable:Unavailable,test_pause:Pause,test_restart:Restart,test_retry:Retry,test_rollback:Rollback,test_alert_delivery:Alert,test_expiry:Expiry,test_reconciliation:Reconcile,test_deadline:Deadline);
fixtures!(Verify,verify_eligible:Eligible,verify_wrong_role:WrongRole,verify_unavailable:Unavailable,verify_pause:Pause,verify_restart:Restart,verify_retry:Retry,verify_rollback:Rollback,verify_alert_delivery:Alert,verify_expiry:Expiry,verify_reconciliation:Reconcile,verify_deadline:Deadline);
fixtures!(Deploy,deploy_eligible:Eligible,deploy_wrong_role:WrongRole,deploy_unavailable:Unavailable,deploy_pause:Pause,deploy_restart:Restart,deploy_retry:Retry,deploy_rollback:Rollback,deploy_alert_delivery:Alert,deploy_expiry:Expiry,deploy_reconciliation:Reconcile,deploy_deadline:Deadline);
fixtures!(Notice,notice_eligible:Eligible,notice_wrong_role:WrongRole,notice_unavailable:Unavailable,notice_pause:Pause,notice_restart:Restart,notice_retry:Retry,notice_rollback:Rollback,notice_alert_delivery:Alert,notice_expiry:Expiry,notice_reconciliation:Reconcile,notice_deadline:Deadline);

#[tokio::test]
async fn explicit_conflict_never_replays() {
    run(Action::Create, Case::Conflict).await;
}
#[tokio::test]
async fn contradictory_bound_clock_receipt_never_recovers() {
    run(Action::Build, Case::Retrograde).await;
}

// P-RUSTWORK-02: actual new configured transport preserves the existing exact
// deterministic public Battery/Space evidence, and generic verified Deploy.
const PACKET_PATH: &str = "/api/v1/library/entries/genesis-battery-sources-2026-12-13";
fn public_card(space: bool, deploy: bool) -> J {
    let mut c = base(PERSON, ME, if deploy { "deploy" } else { "build" });
    c["owner_kind"] = json!("person");
    c["answer"] = json!({"accepted":true,"reason":"Accepted public work","tick":80});
    c["for_what"] = json!("Public evidence");
    c["how"] = json!("Read actual Grid records");
    c["plan_approved"] = json!(true);
    let steps: &[&str] = if space {
        &[
        "Inspect the owned interior and identify existing study furniture. Reuse any work desk already present.",
        "Check the study area for a usable desk and record the confirmed furniture inventory without duplicate placement.",
        "Link the research reading list to the workspace and check access to the published Library records.",
        "Check for an acknowledged exchange of a public reference with a consenting friend. Record any missing confirmation.",
    ]
    } else if deploy {
        &["Read the public source"]
    } else {
        &[
        "Open the published Genesis Library packet genesis-battery-sources-2026-12-13 and identify primary studies, comparators and unresolved questions.",
        "Compare solid-state and alternative cells with lithium-ion baselines at matched scale. Separate cost, safety, charge rate, lifetime and energy density.",
        "Evaluate electrode and separator evidence and distinguish measured safety outcomes from design claims.",
        "Check whether AI discovery candidates were validated experimentally and list missing evidence.",
        "Deliver a cited comparison with units, conditions, scale, limitations and open questions for each technology.",
    ]
    };
    let evidence="Observed source\nJoined Grid references:\n/api/v1/library/entries/field-study (SHA-256 prefix 1234567890abcdef)";
    c["plan"]=json!(steps.iter().enumerate().map(|(i,task)|json!({"step":i+1,"do":task,"by_tick":80,"done":deploy,"done_tick":if deploy{json!(81)}else{J::Null},"note":if deploy{evidence}else{""}})).collect::<Vec<_>>());
    c["checks"] = if space {
        json!(["verification by Nous brain"])
    } else if deploy {
        json!(["recorded source"])
    } else {
        json!([
      "The report identifies solid-state batteries as a key technology for improved safety and energy density.",
      "The report compares alternative chemistries to traditional lithium-ion batteries for cost and performance metrics.",
      "The report highlights AI-driven discovery methods for optimizing electrode and separator materials.",
    ])
    };
    c["results"] = if deploy {
        json!([{"passed":true,"evidence":evidence,"tick":82}])
    } else {
        json!(vec![J::Null; c["checks"].as_array().unwrap().len()])
    };
    if deploy {
        c["verified"] =
            json!({"by":OTHER,"reason":"Independent verifier read actual public source","tick":83});
    }
    c
}
#[derive(Default)]
struct PublicCalls {
    posts: Vec<(String, J)>,
    receipts: std::collections::HashMap<String, J>,
    public_interior: usize,
    packet_reads: usize,
}
async fn run_public(space: bool, deploy: bool) {
    let dir = tempfile::tempdir().unwrap();
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let host = format!("http://{}", listener.local_addr().unwrap());
    let brain = open(dir.path(), &host);
    let current = Arc::new(Mutex::new(public_card(space, deploy)));
    let calls = Arc::new(Mutex::new(PublicCalls::default()));
    let packet = include_str!("../../../../grid/src/library/battery-sources.ts")
        .split('`')
        .nth(1)
        .unwrap();
    assert_eq!(
        hash(packet),
        "7b26f7f22a573bdfa873548eed9223634fbb588226dbdf1bc0837203facf34dd"
    );
    let app = {
        let (current, calls) = (current.clone(), calls.clone());
        axum::Router::new().fallback(move|r:HttpRequest|{let(current,calls)=(current.clone(),calls.clone());async move{
        let path=r.uri().path().to_owned();let query=r.uri().query().unwrap_or("").to_owned();let authorized=r.headers().contains_key("authorization");
        if r.method()==axum::http::Method::GET{
            let raw=match path.as_str(){
                WORKS=>{assert!(authorized&&query.contains("work_cas=1"));if let Some((_,key))=query.split_once("receipt_operation_key="){let c=calls.lock().unwrap();if let Some(receipt)=c.receipts.get(key){json!({"work_cas_version":1,"civic_did":ME,"receipt":receipt})}else{return(axum::http::StatusCode::NOT_FOUND,json!({"error":"work_receipt_not_found"}).to_string()).into_response();}}else{json!({"work_cas_version":1,"civic_did":ME,"kind":"nous","lifetime_tick":200,"works":[current.lock().unwrap().clone()],"count":1})}},
                PACKET_PATH=>{calls.lock().unwrap().packet_reads+=1;json!({"entry":{"entry_id":"genesis-battery-sources-2026-12-13","status":"published","body":packet}})},
                "/api/v1/civic/parcels"=>{assert!(authorized);json!({"parcels":[{"id":"genesis:business:0001","owner_civic_did_hash":noesis_brain::property::civic_did_hash(ME),"structure":{"visibility":"open"},"condition":"maintained"}]})},
                "/api/v1/civic/parcels/genesis:business:0001"=>{assert!(!authorized);json!({"id":"genesis:business:0001","owner_civic_did_hash":noesis_brain::property::civic_did_hash(ME),"structure":{"visibility":"open"},"condition":"maintained"})},
                "/api/v1/civic/parcels/genesis:business:0001/interior"=>{if !authorized{calls.lock().unwrap().public_interior+=1;}json!({"parcel_id":"genesis:business:0001","condition":"maintained","interior":{"areas":[{"name":"PRIVATE_STUDY_ROOM_FIXTURE","objects":[{"kind":"work_desk"}]}]}})},
                _ if path==format!("{WORKS}/{ID}")=>{assert!(authorized&&query.contains("work_cas=1"));let c=current.lock().unwrap();let may=match c["stage"].as_str(){Some("build")=>"complete_step",Some("test")=>"record_check",Some("deploy")=>"deploy",_=>"announce"};json!({"work_cas_version":1,"civic_did":ME,"kind":"nous","lifetime_tick":200,"work":*c,"work_sha256":card_hash(&c),"may":[may]})},
                _=>panic!("unexpected route: {path}"),
            };return(axum::http::StatusCode::OK,raw.to_string()).into_response();
        }
        assert!(authorized);let raw=to_bytes(r.into_body(),200000).await.unwrap();let payload:J=serde_json::from_slice(&raw).unwrap();let key=payload["operation_key"].as_str().unwrap().to_owned();let mut c=current.lock().unwrap();let base=c.clone();assert_eq!(payload["work_cas_version"],1);assert_eq!(payload["version"],base["version"]);assert_eq!(payload["expected_work_sha256"],card_hash(&base));
        let a=match c["stage"].as_str().unwrap(){"build"=>Action::Build,"test"=>Action::Test,"deploy"=>Action::Deploy,_=>panic!("unexpected write")};assert!(path.ends_with(a.name()));
        let mut fields=payload.clone();for k in ["work_cas_version","operation_key","version","expected_work_sha256"]{fields.as_object_mut().unwrap().remove(k);}
        assert!(!fields.to_string().contains("PRIVATE_STUDY_ROOM_FIXTURE"));
        match a{
            Action::Build=>{let step=fields["step"].as_u64().unwrap() as usize;let note=fields["note"].as_str().unwrap();assert!(note.contains(if space{"work desk"}else{PACKET_PATH}));assert_eq!(c["plan"][step-1]["done"],false);c["plan"][step-1]["done"]=json!(true);c["plan"][step-1]["done_tick"]=json!(90);c["plan"][step-1]["note"]=json!(note);if c["plan"].as_array().unwrap().iter().all(|s|s["done"]==true){c["stage"]=json!("test");}},
            Action::Test=>{let check=fields["check"].as_u64().unwrap() as usize;assert_eq!(fields["passed"],check==1);assert!(fields["evidence"].as_str().unwrap().contains(PACKET_PATH));c["results"][check-1]=json!({"passed":fields["passed"],"evidence":fields["evidence"],"tick":90});},
            Action::Deploy=>{assert_eq!(fields,deploy_body());c["stage"]=json!("notice");c["result"]=json!({"where":fields["where"],"changed":fields["changed"],"built_by":ME,"verified_by":OTHER,"built_from":[],"tick":90});},_=>unreachable!()
        }
        c["version"]=json!(base["version"].as_u64().unwrap()+1);c["updated_tick"]=json!(90);
        let receipt=json!({"operation_key":key,"action":a.operation(),"work_id":ID,"civic_did":ME,"base_version":base["version"],"base_work_sha256":card_hash(&base),"request":fields,"result_version":c["version"],"result_work_sha256":card_hash(&c),"work":*c});let mut calls=calls.lock().unwrap();calls.posts.push((path,fields));calls.receipts.insert(key,receipt.clone());(axum::http::StatusCode::OK,json!({"ok":true,"work_cas_version":1,"civic_did":ME,"receipt":receipt}).to_string()).into_response()
    }})
    };
    let server = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    let expected = if deploy {
        1
    } else if space {
        3
    } else {
        8
    };
    for i in 1..=expected + 2 {
        poll(&brain, 20 * i as i64).await;
    }
    let observed = calls.lock().unwrap();
    assert_eq!(observed.posts.len(), expected);
    if space {
        assert!(observed.public_interior >= 3);
        assert!(observed.packet_reads >= 1);
    } else if !deploy {
        assert!(observed.packet_reads >= 8);
        assert_eq!(
            current.lock().unwrap()["results"]
                .as_array()
                .unwrap()
                .iter()
                .map(|v| v["passed"].as_bool().unwrap())
                .collect::<Vec<_>>(),
            vec![true, false, false]
        );
    }
    server.abort();
}
#[tokio::test]
async fn battery_five_builds_and_three_honest_tests_versioned() {
    run_public(false, false).await;
}
#[tokio::test]
async fn space_three_public_builds_and_private_exchange_hold_versioned() {
    run_public(true, false).await;
}
#[tokio::test]
async fn independently_verified_generic_deploy_uses_fixed_receipt() {
    run_public(false, true).await;
}
