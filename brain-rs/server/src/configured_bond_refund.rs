//! P-BONDDUTY-01/02/03: configured statutory sponsor refund, with no model authority.
use crate::{
    brain::Brain,
    configured_obligations::{DutyOperation, DutyState},
    grid::GridLink,
    grid_tools::{GridCaller, Request},
    stage0_dispatch::{IndependentPermit, Workflow},
};
use rusqlite::{params, Connection};
use serde::Deserialize;
use serde_json::json;
use std::sync::{atomic::Ordering, Arc};

const MINE: &str = "/api/v1/registry/type-b/sponsor/mine";
const MATURITY: u64 = 1_051_200;
const LIMIT: u64 = 9_007_199_254_740_991;
const COOLDOWN: u64 = 50;

#[derive(Clone, Debug, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
struct Bond {
    request_id: String,
    type_b_did: String,
    amount_wei: String,
    issued_lifetime_tick: u64,
}
fn hex(s: &str, n: usize) -> bool {
    s.len() == n
        && s.bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}
impl Bond {
    fn valid(&self) -> bool {
        hex(&self.request_id, 32)
            && self
                .type_b_did
                .strip_prefix("did:noesis:nous:typeb:")
                .is_some_and(|s| hex(s, 16))
            && self
                .amount_wei
                .parse::<u64>()
                .is_ok_and(|n| n > 0 && n <= LIMIT && n.to_string() == self.amount_wei)
            && self.issued_lifetime_tick <= LIMIT
    }
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Snapshot {
    bond_receipt_version: u32,
    sponsor_civic_did: String,
    lifetime_tick: u64,
    bonds: Vec<Bond>,
    count: usize,
}
fn sponsor_valid(me: &str) -> bool {
    let lower = me.to_ascii_lowercase();
    lower
        .strip_prefix("did:civic:noesis:")
        .is_some_and(|suffix| {
            !suffix.is_empty()
                && !suffix.starts_with("human:")
                && me.len() <= 255
                && suffix
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || matches!(b, b':' | b'_' | b'-'))
        })
}
fn snapshot(raw: &str, me: &str) -> Option<Snapshot> {
    let s: Snapshot = serde_json::from_str(raw).ok()?;
    let mut ids = std::collections::HashSet::new();
    (sponsor_valid(me)
        && s.bond_receipt_version == 1
        && s.sponsor_civic_did == me
        && s.lifetime_tick <= LIMIT
        && s.count == s.bonds.len()
        && s.count <= 200
        && s.bonds.iter().all(|b| {
            b.valid()
                && s.lifetime_tick
                    .checked_sub(b.issued_lifetime_tick)
                    .is_some_and(|n| n >= MATURITY)
                && ids.insert(b.request_id.as_str())
        }))
    .then_some(s)
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Receipt {
    bond_receipt_version: u32,
    request_id: String,
    sponsor_civic_did: String,
    type_b_did: String,
    amount_wei: String,
    refund_lifetime_tick: u64,
    status: String,
}
fn receipt(raw: &str, me: &str, b: &Bond, floor: u64) -> bool {
    serde_json::from_str::<Receipt>(raw).is_ok_and(|r| {
        r.bond_receipt_version == 1
            && r.request_id == b.request_id
            && r.sponsor_civic_did == me
            && r.type_b_did == b.type_b_did
            && r.amount_wei == b.amount_wei
            && r.status == "bond_refunded"
            && r.refund_lifetime_tick <= LIMIT
            && r.refund_lifetime_tick >= floor
            && r.refund_lifetime_tick
                .checked_sub(b.issued_lifetime_tick)
                .is_some_and(|n| n >= MATURITY)
    })
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Missing {
    error: String,
}
fn table(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch("CREATE TABLE IF NOT EXISTS local_pending_bond_refunds (
      did TEXT,grid TEXT,sponsor TEXT,id TEXT,type_b TEXT,amount TEXT,issued INTEGER,floor INTEGER,checked INTEGER,
      PRIMARY KEY(did,grid,sponsor,id))")
}
type Entry = (Bond, u64, Option<u64>);
fn choose(now: u64, entries: impl IntoIterator<Item = Entry>) -> Option<Entry> {
    entries
        .into_iter()
        .filter(|(_, _, checked)| {
            checked.is_none_or(|t| now.checked_sub(t).is_some_and(|n| n >= COOLDOWN))
        })
        .min_by_key(|(b, _, checked)| (*checked, b.request_id.clone()))
}
fn select(
    conn: &Connection,
    did: &str,
    grid: &str,
    me: &str,
    s: &Snapshot,
) -> rusqlite::Result<Option<(Bond, u64)>> {
    table(conn)?;
    let tx = rusqlite::Transaction::new_unchecked(conn, rusqlite::TransactionBehavior::Immediate)?;
    let mut stmt=tx.prepare("SELECT id,type_b,amount,issued,floor,checked FROM local_pending_bond_refunds WHERE did=? AND grid=? AND sponsor=?")?;
    let rows = stmt.query_map(params![did, grid, me], |r| {
        Ok((
            Bond {
                request_id: r.get(0)?,
                type_b_did: r.get(1)?,
                amount_wei: r.get(2)?,
                issued_lifetime_tick: r.get(3)?,
            },
            r.get::<_, u64>(4)?,
            r.get::<_, u64>(5)?,
        ))
    })?;
    let mut all = std::collections::BTreeMap::new();
    for row in rows {
        let (bond, floor, checked) = row?;
        if !bond.valid() || floor > LIMIT || checked > LIMIT || checked < floor {
            return Err(rusqlite::Error::InvalidQuery);
        }
        all.insert(bond.request_id.clone(), (bond, floor, Some(checked)));
    }
    drop(stmt);
    for bond in &s.bonds {
        all.entry(bond.request_id.clone())
            .or_insert_with(|| (bond.clone(), s.lifetime_tick, None));
    }
    let Some((bond, floor, _)) = choose(s.lifetime_tick, all.into_values()) else {
        return Ok(None);
    };
    tx.execute("INSERT INTO local_pending_bond_refunds VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(did,grid,sponsor,id) DO UPDATE SET checked=excluded.checked",
      params![did,grid,me,bond.request_id,bond.type_b_did,bond.amount_wei,bond.issued_lifetime_tick,floor,s.lifetime_tick])?;
    tx.commit()?;
    Ok(Some((bond, floor)))
}
fn complete(conn: &Connection, did: &str, grid: &str, me: &str, b: &Bond) -> rusqlite::Result<()> {
    conn.execute("DELETE FROM local_pending_bond_refunds WHERE did=? AND grid=? AND sponsor=? AND id=? AND type_b=? AND amount=? AND issued=?",
      params![did,grid,me,b.request_id,b.type_b_did,b.amount_wei,b.issued_lifetime_tick])?;
    Ok(())
}
impl Brain {
    pub(crate) fn start_configured_bond_refund(
        self: &Arc<Self>,
        tick: i64,
    ) -> Option<tokio::task::JoinHandle<()>> {
        if tick % 10 != 0 || !self.autonomy.configured() {
            return None;
        }
        let revision = self.autonomy.started()?;
        let link = self.grid.get()?.clone();
        if self
            .configured_bond_inflight
            .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
            .is_err()
        {
            return None;
        }
        let brain = self.clone();
        Some(tokio::spawn(async move {
            struct Release(Arc<Brain>);
            impl Drop for Release {
                fn drop(&mut self) {
                    self.0
                        .configured_bond_inflight
                        .store(false, Ordering::SeqCst);
                }
            }
            let _release = Release(brain.clone());
            if brain
                .configured_bond_refund(&link, revision, tick)
                .await
                .is_none()
                && brain.autonomy.current(revision)
            {
                brain.duty_alert(
                    DutyOperation::BondRefund,
                    DutyState::Unavailable,
                    None,
                    None,
                    tick,
                );
            }
        }))
    }
    async fn configured_bond_refund(
        &self,
        link: &Arc<GridLink>,
        revision: u64,
        tick: i64,
    ) -> Option<()> {
        let caller = link.restricted_caller()?;
        let me = caller.tokens.civic_did();
        let current = || {
            self.autonomy.configured()
                && self.autonomy.current(revision)
                && self.grid.get().is_some_and(|g| Arc::ptr_eq(g, link))
                && caller.tokens.civic_did() == me
        };
        let read = |id: Option<&str>| {
            let mut query = vec![("bond_cas".into(), "1".into())];
            if let Some(id) = id {
                query.push(("receipt_request_id".into(), id.into()));
            }
            caller.call(Request {
                method: "GET".into(),
                path: MINE.into(),
                query,
                body: None,
            })
        };
        let (200, raw) = read(None).await.ok()? else {
            return None;
        };
        let view = snapshot(&raw, me)?;
        if !current() {
            return Some(());
        }
        let Some((bond, floor)) = self
            .with_memory(|c| select(c, &self.did, &self.grid_name, me, &view))
            .ok()?
        else {
            return Some(());
        };
        let (status, raw) = read(Some(&bond.request_id)).await.ok()?;
        if !current() {
            return Some(());
        }
        if status == 200 && receipt(&raw, me, &bond, floor) {
            self.with_memory(|c| complete(c, &self.did, &self.grid_name, me, &bond))
                .ok()?;
            self.duty_alert(
                DutyOperation::BondRefund,
                DutyState::Recovered,
                Some(&bond.request_id),
                None,
                tick,
            );
            return Some(());
        }
        if status != 404
            || !serde_json::from_str::<Missing>(&raw)
                .is_ok_and(|r| r.error == "bond_receipt_not_found")
        {
            return None;
        }
        let (200, raw) = read(None).await.ok()? else {
            return None;
        };
        let fresh = snapshot(&raw, me)?;
        if fresh.lifetime_tick < view.lifetime_tick || !fresh.bonds.contains(&bond) || !current() {
            return None;
        }
        let request=Request{method:"POST".into(),path:format!("/api/v1/registry/type-b/{}/bond-refund",bond.request_id),query:vec![],
          body:noesis_brain::json::parse(&json!({"bond_cas_version":1,"expected_amount_wei":bond.amount_wei,"expected_type_b_did":bond.type_b_did}).to_string())};
        let permit = IndependentPermit::issue(
            Workflow::Registry,
            "registry_type_b_bond_refund",
            Some(&bond.request_id),
            request.clone(),
        )?;
        if !current() {
            return Some(());
        }
        let ok = permit
            .send(&caller, request, current)
            .await
            .is_ok_and(|(s, r)| s == 201 && receipt(&r, me, &bond, floor));
        if ok {
            self.with_memory(|c| complete(c, &self.did, &self.grid_name, me, &bond))
                .ok()?;
        }
        self.duty_alert(
            DutyOperation::BondRefund,
            if ok {
                DutyState::Recovered
            } else {
                DutyState::Uncertain
            },
            Some(&bond.request_id),
            None,
            tick,
        );
        Some(())
    }
}

#[cfg(test)]
mod readiness {
    use super::*;
    use crate::{
        autonomy::Change,
        brain::{LlmSettings, Provider, Settings},
        grid::TokenManager,
    };
    use axum::{
        body::{to_bytes, Body},
        extract::Request as HttpRequest,
        http::StatusCode,
        response::IntoResponse,
    };
    use std::sync::Mutex;
    use tower::ServiceExt;
    const DID: &str = "did:noesis:nous:bond-fixture";
    const ME: &str = "did:civic:noesis:genesis:nous:sponsor";
    const ID: &str = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    const TYPE_B: &str = "did:noesis:nous:typeb:bbbbbbbbbbbbbbbb";
    fn bond() -> serde_json::Value {
        json!({"request_id":ID,"type_b_did":TYPE_B,"amount_wei":"50","issued_lifetime_tick":1})
    }
    fn evidence(now: u64) -> serde_json::Value {
        json!({"bond_receipt_version":1,"request_id":ID,"sponsor_civic_did":ME,"type_b_did":TYPE_B,"amount_wei":"50","refund_lifetime_tick":now,"status":"bond_refunded"})
    }
    fn open(path: &std::path::Path, host: &str) -> Arc<Brain> {
        let b = Arc::new(
            Brain::open_automatic(&Settings {
                yaml: "identity: {name: Fixture bond}".into(),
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
    fn pause(b: &Brain, paused: bool, revision: u64) {
        assert!(b.autonomy.change(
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
    async fn status(b: Arc<Brain>) -> serde_json::Value {
        let router = crate::http::router(Arc::new(crate::http::App {
            brain: b,
            secret: "fixture-secret".into(),
            streaming: Default::default(),
            cohere: crate::transcribe::Cohere::from_env(&|_| None),
        }));
        let req = |secret: &str| {
            HttpRequest::builder()
                .uri("/local/autonomy")
                .header("X-Brain-Secret", secret)
                .body(Body::empty())
                .unwrap()
        };
        assert_eq!(
            router.clone().oneshot(req("bad")).await.unwrap().status(),
            401
        );
        let r = router.oneshot(req("fixture-secret")).await.unwrap();
        assert_eq!(r.status(), 200);
        serde_json::from_slice(&to_bytes(r.into_body(), 200000).await.unwrap()).unwrap()
    }
    #[derive(Default)]
    struct State {
        posts: usize,
        settled: Option<u64>,
        now: u64,
    }
    async fn run(case: &str) {
        let path = tempfile::tempdir().unwrap();
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let host = format!("http://{}", listener.local_addr().unwrap());
        let mut brain = open(path.path(), &host);
        let state = Arc::new(Mutex::new(State {
            now: if case == "expiry" {
                MATURITY
            } else if case == "no-applicable-deadline" {
                1_000_000_000_000
            } else {
                MATURITY + 1
            },
            ..Default::default()
        }));
        let calls = state.clone();
        let mode = case.to_owned();
        let app=axum::Router::new().fallback(move|request:HttpRequest|{let calls=calls.clone();let mode=mode.clone();async move{
            assert!(request.headers().contains_key("authorization"));
            let path=request.uri().path().to_owned();let query=request.uri().query().unwrap_or("").to_owned();
            let method=request.method().clone();let bytes=to_bytes(request.into_body(),10000).await.unwrap();
            let mut c=calls.lock().unwrap();
            if method==axum::http::Method::GET{
                assert_eq!(path,MINE);assert!(query.contains("bond_cas=1"));
                if mode=="wrong-role" || mode=="unavailable" || mode=="alert-delivery" {return (if mode=="wrong-role"{StatusCode::FORBIDDEN}else{StatusCode::SERVICE_UNAVAILABLE},"{}".to_owned()).into_response();}
                if query.contains("receipt_request_id="){
                    assert!(query.contains(ID));
                    return match c.settled {Some(n)=>(StatusCode::OK,evidence(n).to_string()),None=>(StatusCode::NOT_FOUND,r#"{"error":"bond_receipt_not_found"}"#.into())}.into_response()
                }
                let bonds=if c.settled.is_some(){vec![]}else{vec![bond()]};
                return (StatusCode::OK,json!({"bond_receipt_version":1,"sponsor_civic_did":ME,"lifetime_tick":c.now,"count":bonds.len(),"bonds":bonds}).to_string()).into_response();
            }
            assert_eq!(path,format!("/api/v1/registry/type-b/{ID}/bond-refund"));
            assert_eq!(serde_json::from_slice::<serde_json::Value>(&bytes).unwrap(),json!({"bond_cas_version":1,"expected_amount_wei":"50","expected_type_b_did":TYPE_B}));
            assert!(c.settled.is_none());c.posts+=1;
            if (mode=="retry" || mode=="rollback") && c.posts==1{return (StatusCode::SERVICE_UNAVAILABLE,"{}".to_owned()).into_response()}
            c.settled=Some(c.now);
            if mode=="restart" || mode=="reconciliation"{return (StatusCode::CREATED,"{}".to_owned()).into_response()}
            (StatusCode::CREATED,evidence(c.now).to_string()).into_response()
        }});
        let server = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        brain.economic_inflight.store(true, Ordering::SeqCst);
        if case == "pause" {
            pause(&brain, true, brain.autonomy.started().unwrap());
            assert!(brain.start_configured_bond_refund(100).is_none());
            assert_eq!(state.lock().unwrap().posts, 0);
            assert!(status(brain.clone()).await["paused"]
                .as_bool()
                .unwrap_or(false));
        } else {
            brain
                .start_configured_bond_refund(100)
                .unwrap()
                .await
                .unwrap();
            let blocked = ["wrong-role", "unavailable", "alert-delivery", "expiry"].contains(&case);
            assert_eq!(state.lock().unwrap().posts, usize::from(!blocked));
            if blocked {
                assert!(status(brain.clone())
                    .await
                    .to_string()
                    .contains("registry_type_b_bond_refund"));
            } else {
                if ["restart", "retry", "rollback", "reconciliation"].contains(&case) {
                    if case == "rollback" {
                        pause(&brain, true, brain.autonomy.started().unwrap());
                        assert!(brain.start_configured_bond_refund(110).is_none());
                    }
                    if case == "restart" || case == "rollback" {
                        drop(brain);
                        brain = open(path.path(), &host);
                    }
                    if case == "rollback" {
                        let revision = status(brain.clone()).await["revision"].as_u64().unwrap();
                        pause(&brain, false, revision);
                    }
                    state.lock().unwrap().now += COOLDOWN;
                    brain
                        .start_configured_bond_refund(160)
                        .unwrap()
                        .await
                        .unwrap();
                    assert_eq!(
                        state.lock().unwrap().posts,
                        if case == "retry" || case == "rollback" {
                            2
                        } else {
                            1
                        }
                    );
                }
                let alerts = serde_json::to_string(&brain.duty_alerts().unwrap()).unwrap();
                assert!(
                    alerts.contains("registry_type_b_bond_refund") && alerts.contains("recovered")
                );
            }
        }
        server.abort();
        println!("NOESIS_STAGE0_FIXTURE_PASS registry_type_b_bond_refund {case}");
    }
    macro_rules! fixture {
        ($name:ident,$case:literal) => {
            #[tokio::test]
            async fn $name() {
                run($case).await;
            }
        };
    }
    fixture!(eligible, "eligible");
    fixture!(wrong_role, "wrong-role");
    fixture!(unavailable, "unavailable");
    fixture!(pause_case, "pause");
    fixture!(restart, "restart");
    fixture!(retry, "retry");
    fixture!(rollback, "rollback");
    fixture!(alert, "alert-delivery");
    fixture!(expiry, "expiry");
    fixture!(reconciliation, "reconciliation");
    fixture!(deadline, "no-applicable-deadline");

    #[test]
    fn p_bondduty_properties() {
        use proptest::{
            prelude::*,
            test_runner::{Config, RngAlgorithm, TestRng, TestRunner},
        };
        let seed = std::env::var("PBT_SEED")
            .ok()
            .and_then(|s| s.parse::<u64>().ok())
            .unwrap_or(1729);
        let cases = std::env::var("PBT_CASES")
            .ok()
            .and_then(|s| s.parse::<u32>().ok())
            .unwrap_or(10000);
        eprintln!("P-BONDDUTY seed={seed} cases={cases}");
        let mut bytes = [0; 32];
        bytes[..8].copy_from_slice(&seed.to_le_bytes());
        let mut runner = TestRunner::new_with_rng(
            Config {
                cases,
                failure_persistence: None,
                ..Config::default()
            },
            TestRng::from_seed(RngAlgorithm::ChaCha, &bytes),
        );
        runner.run(&(0u64..MATURITY*2,1u64..LIMIT,any::<bool>(),any::<bool>()),|(now,amount,owner,exact)|{
            let mut b=bond(); b["amount_wei"]=json!(if exact{amount.to_string()}else{format!("0{amount}")});
            let s=json!({"bond_receipt_version":1,"sponsor_civic_did":if owner{ME}else{"did:civic:noesis:other"},"lifetime_tick":now,"count":1,"bonds":[b]});
            prop_assert_eq!(snapshot(&s.to_string(),ME).is_some(),now>MATURITY&&owner&&exact);
            let mut b=bond();b["amount_wei"]=json!(amount.to_string());let parsed:Bond=serde_json::from_value(b).unwrap();
            let mut r=evidence(now);r["amount_wei"]=json!((if exact{amount}else{amount+1}).to_string());if !owner{r["sponsor_civic_did"]=json!("did:civic:noesis:other")}
            prop_assert_eq!(receipt(&r.to_string(),ME,&parsed,MATURITY+1),now>MATURITY&&owner&&exact);
            Ok(())
        }).unwrap();
        runner
            .run(
                &(0u64..10000, proptest::collection::vec(0u64..10000, 2..20)),
                |(now, checks)| {
                    let entries: Vec<_> = checks
                        .iter()
                        .enumerate()
                        .map(|(i, t)| {
                            let mut b: Bond = serde_json::from_value(bond()).unwrap();
                            b.request_id = format!("{i:032x}");
                            (b, 0, Some(*t))
                        })
                        .collect();
                    let expected = entries
                        .iter()
                        .filter(|(_, _, t)| {
                            now.checked_sub(t.unwrap()).is_some_and(|d| d >= COOLDOWN)
                        })
                        .map(|(b, _, t)| (t.unwrap(), b.request_id.clone()))
                        .min();
                    let actual = choose(now, entries).map(|(b, _, t)| (t.unwrap(), b.request_id));
                    prop_assert_eq!(actual, expected);
                    Ok(())
                },
            )
            .unwrap();
    }
    #[test]
    fn fair_pending() {
        let conn = Connection::open_in_memory().unwrap();
        let mut first: Bond = serde_json::from_value(bond()).unwrap();
        let mut other = first.clone();
        other.request_id = "c".repeat(32);
        let s = Snapshot {
            bond_receipt_version: 1,
            sponsor_civic_did: ME.into(),
            lifetime_tick: MATURITY + 1,
            count: 2,
            bonds: vec![first.clone(), other.clone()],
        };
        assert_eq!(
            select(&conn, DID, "genesis", ME, &s).unwrap().unwrap().0,
            first
        );
        assert_eq!(
            select(&conn, DID, "genesis", ME, &s).unwrap().unwrap().0,
            other
        );
        first.amount_wei = "51".into();
        let later = Snapshot {
            lifetime_tick: s.lifetime_tick + COOLDOWN,
            bonds: vec![first],
            ..s
        };
        assert_eq!(
            select(&conn, DID, "genesis", ME, &later)
                .unwrap()
                .unwrap()
                .0
                .amount_wei,
            "50"
        );
    }
}
