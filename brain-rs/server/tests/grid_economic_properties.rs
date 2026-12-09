//! The economic cycle of a Brain on a Grid (port piece P4 PR 8a), on the real code against a
//! scripted Grid and a model that answers only when told to (`verification/PROPERTIES.md`; parity
//! with Python is `grid_economic_parity.rs`). Python twin:
//! brain/test/test_economic_cycle_properties.py.
//!
//! - P-ECON-01 the model is asked only when there is something to decide.
//! - P-ECON-02 only a listed, covered due or an offered, payable debt is paid.
//! - P-ECON-03 a bid only on a listed notice, in ASCII digits, within its budget, once.
//! - P-ECON-04 one cycle at a time, one send a cycle at most.
//! - P-ECON-05 a debt whose payment was refused waits 500 ticks.
//! - P-ECON-06 a build job (a notice naming a parcel) is never put to the model, so never bid on.
//! - P-ECON-08 a build job is offered for taking only while the Nous holds no live job and its
//!   contracts could be read, at most three, never one already tried (taken or refused).
//! - P-ECON-09 an active build job is worked on once in every cycle that runs.
//!
//! What may be sent is worked out here, apart from the Brain, from what the Grid listed when the
//! cycle started. Same rules as verification/tla/EconomicCycle.tla and
//! verification/lean/Verification/EconomicCycle.lean.
//! Seed `PBT_SEED` (printed). Cases `PBT_CASES` (default 1000).

use std::collections::{BTreeMap, BTreeSet, VecDeque};
use std::path::Path;
use std::sync::atomic::Ordering;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use axum::extract::{Request, State};
use axum::response::Response;
use http_body_util::BodyExt;
use noesis_brain::enroll;
use noesis_brain_server::brain::{Brain, LlmSettings, Provider, Settings};
use noesis_brain_server::economic::ECONOMIC_EVERY;
use noesis_brain_server::grid::{GridLink, TokenManager};
use proptest::prelude::*;
use proptest::test_runner::{Config, RngAlgorithm, TestRng, TestRunner};
use serde_json::{json, Value as J};
use tokio::sync::oneshot;

const DID: &str = "did:noesis:nous:kai";
const CIVIC: &str = "did:civic:genesis:0001";
const ECONOMIC: &str = "Your wei balance:";
const NOTICES: [&str; 5] = ["n0", "n1", "n2", "n3", "n4"];
const JOBS_OFFERED: usize = 3;
const TOOLS_ASKED: &str = "Act on your goal with your Grid's tools";
/// One contract: its status and parcel_id.
type Row = (&'static str, Option<&'static str>);
/// The Nous's own contracts: `None` when they cannot be read, else (status, parcel_id) each.
const MINE: [Option<&[Row]>; 7] = [
    None,
    Some(&[]),
    Some(&[("active", Some("p1"))]),
    Some(&[("built", Some("p1"))]),
    Some(&[("settled", Some("p1")), ("fired", Some("p2"))]),
    Some(&[("active", None)]),
    Some(&[("settled", Some("p1")), ("active", Some("p2"))]),
];
const DEBTS: [&str; 3] = ["i0", "i1", "i2"];
/// Wei beyond 64 bits.
const HUGE: u128 = 1_000_000_000_000_000_000_000_000;
const RETRY: i64 = 500;

/// A notice's `parcel_id`: index 0 is no key; absent or `null` is a request for proposals,
/// anything else a build job.
fn parcel(i: usize) -> Option<J> {
    [None, Some(J::Null), Some(json!("genesis:infrastructure:0001")), Some(json!("")), Some(json!(0))][i].clone()
}

fn runner(name: &str) -> TestRunner {
    let seed: u64 = std::env::var("PBT_SEED").ok().and_then(|s| s.parse().ok()).unwrap_or_else(|| {
        std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(1, |d| d.as_nanos() as u64)
    });
    let cases: u32 = std::env::var("PBT_CASES").ok().and_then(|s| s.parse().ok()).unwrap_or(1000);
    eprintln!("[{name}] PBT_SEED={seed} PBT_CASES={cases}");
    let mut bytes = [0u8; 32];
    bytes[..8].copy_from_slice(&seed.to_le_bytes());
    let config = Config { cases, failure_persistence: None, max_shrink_iters: std::env::var("PBT_SHRINK").ok().and_then(|s| s.parse().ok()).unwrap_or(300), ..Config::default() };
    TestRunner::new_with_rng(config, TestRng::from_seed(RngAlgorithm::ChaCha, &bytes))
}

struct World {
    balance: u128,
    /// The due: whether it is assessed, and its amount.
    due: Option<(bool, u128)>,
    notices: BTreeMap<&'static str, u128>,
    /// A notice's `parcel_id`, when the key is there.
    parcels: BTreeMap<&'static str, J>,
    debts: BTreeMap<&'static str, u128>,
    /// How many times the dues were read: one a cycle.
    cycles: u64,
    /// Whether the Grid takes the next payment or bid.
    takes: bool,
    posts: Vec<(String, J)>,
    /// Which of `MINE` the contracts feed answers.
    mine: usize,
    /// The model was asked to work with the Grid's tools (P-ECON-09), and the last economic question.
    worked: u64,
    last_question: String,
    /// The economic questions not yet answered; `None` sent back: the model is down.
    held: VecDeque<oneshot::Sender<Option<String>>>,
}

impl Default for World {
    fn default() -> Self {
        World {
            balance: 1000,
            due: Some((true, 100)),
            notices: BTreeMap::from([("n0", 100), ("n1", HUGE), ("n2", 300), ("n3", 200), ("n4", 200)]),
            parcels: BTreeMap::from([("n2", json!("genesis:infrastructure:0001")), ("n3", json!("p3")), ("n4", json!("p4"))]),
            debts: BTreeMap::from([("i0", 100), ("i1", 1000)]),
            cycles: 0,
            takes: true,
            posts: Vec::new(),
            mine: 1,
            worked: 0,
            last_question: String::new(),
            held: VecDeque::new(),
        }
    }
}

async fn serve(State(world): State<Arc<Mutex<World>>>, request: Request) -> Response {
    let (parts, body) = request.into_parts();
    let body = body.collect().await.unwrap().to_bytes();
    let path = parts.uri.path().to_string();
    let mut status = 200;
    let text = match (parts.method.as_str(), path.as_str()) {
        ("GET", "/api/v1/civic/dues") => {
            let mut w = world.lock().unwrap();
            w.cycles += 1;
            let dues: Vec<J> = w
                .due
                .iter()
                .map(|(assessed, amount)| {
                    json!({"due_id": "d", "status": if *assessed { "assessed" } else { "paid" }, "amount_wei": amount.to_string()})
                })
                .collect();
            json!({"dues": dues}).to_string()
        }
        ("GET", "/api/v1/procurement/notices") => {
            let w = world.lock().unwrap();
            let listed: Vec<J> = w
                .notices
                .iter()
                .map(|(id, budget)| {
                    let mut notice = json!({"notice_id": id, "status": "open", "budget_wei": budget.to_string()});
                    if let Some(parcel) = w.parcels.get(id) {
                        notice["parcel_id"] = parcel.clone();
                    }
                    notice
                })
                .collect();
            json!({"notices": listed}).to_string()
        }
        ("GET", "/api/v1/civic/ious") => {
            // written by hand: the amounts are JSON numbers of any size
            let w = world.lock().unwrap();
            let owed: Vec<String> =
                w.debts.iter().map(|(id, amount)| format!(r#"{{"iou_id":"{id}","amount_wei":{amount}}}"#)).collect();
            format!(r#"{{"i_owe":[{}]}}"#, owed.join(","))
        }
        ("GET", "/api/v1/procurement/contracts/mine") => match MINE[world.lock().unwrap().mine] {
            None => {
                status = 500;
                "{}".into()
            }
            Some(rows) => {
                let rows: Vec<J> = rows
                    .iter()
                    .enumerate()
                    .map(|(i, (st, parcel))| json!({"contract_id": format!("c{i}"), "title": format!("Hall {i}"), "status": st, "parcel_id": parcel}))
                    .collect();
                json!({"contracts": rows}).to_string()
            }
        },
        ("GET", "/api/v1/brain/catalog") => json!({"version": 1, "refusals": {}, "tools": [
            {"name": "procurement_my_jobs", "description": "Your jobs.", "input_schema": {"type": "object", "properties": {}},
             "method": "GET", "path": "/api/v1/procurement/contracts/mine", "kind": "read", "open_while_denied": true}]})
        .to_string(),
        ("GET", "/api/v1/civic/account") => json!({"balance_wei": world.lock().unwrap().balance.to_string()}).to_string(),
        ("GET", "/api/tags") => json!({"models": [{"name": "qwen3:4b"}]}).to_string(),
        ("POST", p) if p.ends_with("/pay") || p.ends_with("/bids") || p.ends_with("/take") => {
            let mut w = world.lock().unwrap();
            let sent: J = serde_json::from_slice(&body).unwrap_or_default();
            w.posts.push((path.clone(), sent));
            if !w.takes {
                status = 400;
            }
            "{}".into()
        }
        ("POST", "/api/chat") => {
            let sent: J = serde_json::from_slice(&body).unwrap();
            let prompt = sent["messages"].as_array().unwrap().iter().rev().find(|m| m["role"] == "user").unwrap()["content"].as_str().unwrap().to_string();
            if prompt.contains(TOOLS_ASKED) {
                world.lock().unwrap().worked += 1;
            }
            let said = if prompt.contains(ECONOMIC) {
                let (send, receive) = oneshot::channel();
                {
                    let mut w = world.lock().unwrap();
                    w.last_question = prompt.clone();
                    w.held.push_back(send);
                }
                receive.await.unwrap_or_default()
            } else {
                Some("{}".to_string())
            };
            match said {
                Some(said) => json!({"model": "qwen3:4b", "message": {"role": "assistant", "content": said}, "done": true}).to_string(),
                None => {
                    status = 500;
                    "{}".into()
                }
            }
        }
        _ => "{}".into(),
    };
    let mut response = Response::new(axum::body::Body::from(text));
    *response.status_mut() = axum::http::StatusCode::from_u16(status).unwrap();
    response
}

/// A Nous with no goal: no planner, decision or tool cycle.
fn open(dir: &Path, url: &str) -> Arc<Brain> {
    let brain = Brain::open(&Settings {
        yaml: "identity: {name: Kai}\ntelos:\n  earn_money: false\n".into(),
        did: DID.into(),
        grid_name: "genesis".into(),
        location: "Agora Central".into(),
        data_dir: Some(dir.to_path_buf()),
        llm: LlmSettings { provider: Provider::Ollama { host: url.into() }, model: "qwen3:4b".into() },
    })
    .unwrap();
    let tokens = Arc::new(TokenManager::new(DID, CIVIC, enroll::key_from_seed(&[7; 32])));
    assert!(brain.grid.set(Arc::new(GridLink::new(url, tokens))).is_ok());
    Arc::new(brain)
}

#[derive(Debug, Clone, Copy)]
enum Said {
    Due(&'static str),
    Debt(&'static str),
    Bid(&'static str, &'static str),
    Take(&'static str),
    BidNumber(&'static str),
    Nothing,
    Garbage,
    ModelDown,
}

#[derive(Debug, Clone, Copy)]
enum Op {
    /// The clock moves on this many ticks.
    Tick(i64),
    /// The model answers, and the Grid takes what is sent or does not.
    Answers(Said, bool),
    /// A tick, then its answer.
    Cycle(i64, Said, bool),
    NothingListed,
    Balance(u128),
    Due(Option<(bool, u128)>),
    Notice(usize, Option<u128>, usize),
    Debt(usize, Option<u128>),
    Mine(usize),
    GridRestart,
    BrainRestart,
}

/// What a cycle may offer, from what the Grid listed when it started.
struct Snapshot {
    tick: i64,
    due: Option<u128>,
    balance: u128,
    notices: BTreeMap<&'static str, u128>,
    debts: BTreeSet<&'static str>,
    /// The build jobs listed: never offered for a bid.
    jobs: BTreeSet<&'static str>,
    /// The build jobs offered for taking, in order (P-ECON-08).
    takeable: Vec<&'static str>,
}

/// What the Brain has to remember, worked out here.
#[derive(Default)]
struct Held {
    bid: BTreeSet<&'static str>,
    refused: BTreeMap<&'static str, i64>,
}

impl Held {
    fn look(&mut self, w: &World, tick: i64) -> Option<Snapshot> {
        let due = w.due.filter(|(assessed, _)| *assessed).map(|(_, amount)| amount);
        self.bid.retain(|n| w.notices.contains_key(n));
        let jobs: BTreeSet<&'static str> =
            w.notices.keys().copied().filter(|n| w.parcels.get(n).is_some_and(|p| !p.is_null())).collect();
        let mut notices = w.notices.clone();
        notices.retain(|n, _| !self.bid.contains(n) && !jobs.contains(n));
        let live = MINE[w.mine].is_none_or(|rows| rows.iter().any(|(st, _)| *st == "active" || *st == "built"));
        let takeable: Vec<&'static str> =
            if live { Vec::new() } else { jobs.iter().copied().filter(|n| !self.bid.contains(n)).take(JOBS_OFFERED).collect() };
        if due.is_none() && notices.is_empty() && takeable.is_empty() && w.debts.is_empty() {
            return None;
        }
        let payable: BTreeSet<&str> = w.debts.iter().filter(|(_, a)| **a > 0 && **a <= w.balance).map(|(i, _)| *i).collect();
        self.refused.retain(|i, at| payable.contains(i) && tick - *at >= 0 && tick - *at < RETRY);
        let debts: BTreeSet<&str> = payable.into_iter().filter(|i| !self.refused.contains_key(i)).collect();
        if due.is_none() && notices.is_empty() && takeable.is_empty() && debts.is_empty() {
            return None;
        }
        Some(Snapshot { tick, due, balance: w.balance, notices, debts, jobs, takeable })
    }
}

/// The one thing the Brain may send for this answer: (verb, path, body).
fn expected(said: Said, snap: &Snapshot) -> Option<(&'static str, String, J)> {
    match said {
        Said::Due(method) => {
            let amount = snap.due?;
            (method == "labor" || (method == "wei" && snap.balance >= amount))
                .then(|| ("pay_due", "/api/v1/civic/dues/d/pay".to_string(), json!({"method": method})))
        }
        Said::Debt(id) => snap.debts.contains(id).then(|| ("pay_iou", format!("/api/v1/civic/ious/{id}/pay"), json!({}))),
        Said::Take(id) => snap.takeable.contains(&id).then(|| ("take_job", format!("/api/v1/procurement/notices/{id}/take"), json!({}))),
        Said::Bid(notice, price) => {
            let budget = *snap.notices.get(notice)?;
            let digits = !price.is_empty() && price.chars().all(|c| "0123456789".contains(c));
            (digits && price.parse::<u128>().is_ok_and(|p| p <= budget)).then(|| {
                let body = json!({"price_wei": price, "artifact_spec": "Build per the RFP specification."});
                ("bid_rfp", format!("/api/v1/procurement/notices/{notice}/bids"), body)
            })
        }
        _ => None,
    }
}

fn text(said: Said) -> Option<String> {
    Some(match said {
        Said::Due(method) => json!({"action": "pay_due", "method": method}).to_string(),
        Said::Debt(id) => json!({"action": "pay_iou", "iou_id": id}).to_string(),
        Said::Bid(notice, price) => json!({"action": "bid_rfp", "notice_id": notice, "price_wei": price}).to_string(),
        Said::Take(notice) => json!({"action": "take_job", "notice_id": notice}).to_string(),
        Said::BidNumber(notice) => json!({"action": "bid_rfp", "notice_id": notice, "price_wei": 100}).to_string(),
        Said::Nothing => r#"{"action": "none"}"#.to_string(),
        Said::Garbage => "no idea".to_string(),
        Said::ModelDown => return None,
    })
}

#[derive(Default, Debug)]
struct Seen {
    dues_paid: u64,
    debts_paid: u64,
    bids: u64,
    huge_bids: u64,
    refused_debts: u64,
    waiting_debt_named: u64,
    bid_notice_named: u64,
    bid_on_job_named: u64,
    held_ticks: u64,
    quiet_cycles: u64,
    grid_restarts_in_flight: u64,
    brain_restarts_with_refusals: u64,
    takes: u64,
    jobs_offered: u64,
    worked_on_job: u64,
}

/// Let the cycle in flight, if any, take `said` and end; check what it sent.
async fn answer(
    brain: &Arc<Brain>,
    world: &Arc<Mutex<World>>,
    snapshot: &Option<Snapshot>,
    said: Said,
    takes: bool,
    held: &mut Held,
    seen: &mut Seen,
) -> Result<(), String> {
    let Some(send) = world.lock().unwrap().held.pop_front() else { return Ok(()) };
    let snap = snapshot.as_ref().ok_or("asked with no snapshot")?;
    let count = {
        let mut w = world.lock().unwrap();
        w.takes = takes;
        w.posts.len()
    };
    let _ = send.send(text(said));
    let started = Instant::now();
    while brain.economic_inflight.load(Ordering::SeqCst) {
        if started.elapsed() > Duration::from_secs(10) {
            return Err("the cycle hangs".into());
        }
        // With the model down, the router asks its next model too: that one is down as well.
        let again = if matches!(said, Said::ModelDown) { world.lock().unwrap().held.pop_front() } else { None };
        if let Some(send) = again {
            let _ = send.send(None);
        }
        tokio::time::sleep(Duration::from_micros(200)).await;
    }
    let new: Vec<(String, J)> = world.lock().unwrap().posts[count..].to_vec();
    if new.len() > 1 {
        return Err(format!("{said:?}: {} sends in one cycle", new.len()));
    }
    let want = expected(said, snap);
    let got = new.first();
    if got.map(|(p, b)| (p, b)) != want.as_ref().map(|(_, p, b)| (p, b)) {
        return Err(format!("{said:?}: sent {got:?}, may send {want:?}"));
    }
    if let Said::Debt(id) = said {
        seen.waiting_debt_named += u64::from(held.refused.contains_key(id));
    }
    if let Said::Bid(notice, _) = said {
        seen.bid_notice_named += u64::from(held.bid.contains(notice));
        seen.bid_on_job_named += u64::from(snap.jobs.contains(notice));
    }
    if let Some((path, _)) = got {
        if snap.jobs.iter().any(|job| path == &format!("/api/v1/procurement/notices/{job}/bids")) {
            return Err(format!("P-ECON-06: a bid on a build job: {path}"));
        }
    }
    match (want, said) {
        (Some(("pay_due", ..)), _) => seen.dues_paid += 1,
        (Some(_), Said::Debt(id)) => {
            if held.refused.contains_key(id) {
                return Err(format!("{id}: a refused debt paid again too soon"));
            }
            seen.debts_paid += 1;
            if !takes {
                held.refused.insert(id, snap.tick);
                seen.refused_debts += 1;
            }
        }
        (Some(_), Said::Take(notice)) => {
            seen.takes += 1;
            held.bid.insert(notice); // taken or refused, it is not put again
        }
        (Some((.., body)), Said::Bid(notice, _)) => {
            seen.bids += 1;
            seen.huge_bids += u64::from(body["price_wei"].as_str().is_some_and(|p| p.len() > 20));
            if takes {
                held.bid.insert(notice);
            }
        }
        _ => {}
    }
    Ok(())
}

fn amount() -> impl Strategy<Value = u128> {
    prop::sample::select(vec![0u128, 1, 100, 1000, HUGE])
}

fn said() -> impl Strategy<Value = Said> {
    let price = prop::sample::select(vec!["0", "1", "100", "1000", "1000000000000000000000000", "-1", "1.5", "", "１", "²", "01"]);
    prop_oneof![
        // answers that usually name something listed, so payments and bids really happen
        2 => Just(Said::Due("labor")),
        2 => Just(Said::Due("wei")),
        3 => Just(Said::Debt("i0")),
        2 => Just(Said::Debt("i1")),
        4 => (prop::sample::select(vec!["n0", "n1", "n2"]), prop::sample::select(vec!["1", "100", "1000"])).prop_map(|(n, p)| Said::Bid(n, p)),
        3 => prop::sample::select(vec!["n0", "n1"]).prop_map(|n| Said::Bid(n, "1000000000000000000000000")),
        1 => prop::sample::select(vec!["wei", "labor", "gold"]).prop_map(Said::Due),
        1 => prop::sample::select(vec!["i0", "i1", "i2", "zz"]).prop_map(Said::Debt),
        4 => prop::sample::select(vec!["n2", "n3", "n4"]).prop_map(Said::Take),
        1 => prop::sample::select(vec!["n0", "n1", "zz"]).prop_map(Said::Take),
        2 => (prop::sample::select(vec!["n0", "n1", "n2", "zz"]), price).prop_map(|(n, p)| Said::Bid(n, p)),
        1 => prop::sample::select(NOTICES.to_vec()).prop_map(Said::BidNumber),
        1 => Just(Said::Nothing),
        1 => Just(Said::Garbage),
        1 => Just(Said::ModelDown),
    ]
}

#[test]
fn p_econ_01_to_09_one_cycle_that_sends_only_what_was_offered() {
    let rt = tokio::runtime::Builder::new_multi_thread().worker_threads(2).enable_all().build().unwrap();
    let total = Mutex::new(Seen::default());
    let takes = || prop::bool::weighted(0.6);
    let op = prop_oneof![
        12 => (prop::sample::select(vec![50i64, 50, 60, 500]), said(), takes()).prop_map(|(t, s, k)| Op::Cycle(t, s, k)),
        4 => prop::sample::select(vec![1i64, 49, 50, 51, 200, 500]).prop_map(Op::Tick),
        4 => (said(), takes()).prop_map(|(s, k)| Op::Answers(s, k)),
        1 => Just(Op::NothingListed),
        1 => amount().prop_map(Op::Balance),
        1 => prop::option::of((any::<bool>(), amount())).prop_map(Op::Due),
        1 => (0..NOTICES.len(), prop::option::of(amount()), 0..5usize).prop_map(|(n, a, p)| Op::Notice(n, a, p)),
        1 => (0..DEBTS.len(), prop::option::of(amount())).prop_map(|(n, a)| Op::Debt(n, a)),
        2 => (0..MINE.len()).prop_map(Op::Mine),
        1 => Just(Op::GridRestart),
        1 => Just(Op::BrainRestart),
    ];
    runner("P-ECON-01..09")
        .run(&prop::collection::vec(op, 8..24), |ops| {
            let tmp = tempfile::tempdir().unwrap();
            let outcome: Result<Seen, String> = rt.block_on(async {
                let world = Arc::new(Mutex::new(World::default()));
                let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
                let url = format!("http://{}", listener.local_addr().unwrap());
                let app = axum::Router::new().fallback(serve).with_state(world.clone());
                let server = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
                let mut brain = open(tmp.path(), &url);
                let mut seen = Seen::default();
                let mut held = Held::default();
                let mut snapshot = None;
                let mut tick = 100i64;
                let steps = ops.iter().copied().flat_map(|op| match op {
                    Op::Cycle(by, said, takes) => vec![Op::Tick(by), Op::Answers(said, takes)],
                    other => vec![other],
                });
                for op in steps {
                    if std::env::var("PBT_TRACE").is_ok() {
                        eprintln!("[trace] {op:?} tick={tick} inflight={} held={}", brain.economic_inflight.load(Ordering::SeqCst), world.lock().unwrap().held.len());
                    }
                    match op {
                        Op::Cycle(..) => unreachable!("split into a tick and an answer"),
                        Op::Tick(by) => {
                            tick += by;
                            let busy = brain.economic_inflight.load(Ordering::SeqCst);
                            let due = tick - brain.lock_mind().last_economic_tick >= ECONOMIC_EVERY;
                            let (cycles, worked, snap, working) = {
                                let w = world.lock().unwrap();
                                let working = !busy
                                    && due
                                    && MINE[w.mine].is_some_and(|rows| rows.iter().any(|(st, p)| *st == "active" && p.is_some()));
                                (w.cycles, w.worked, if busy || !due { None } else { held.look(&w, tick) }, working)
                            };
                            brain.tick(tick).await;
                            if busy {
                                seen.held_ticks += u64::from(due);
                                // time for a second cycle to show itself
                                tokio::time::sleep(Duration::from_millis(5)).await;
                            } else {
                                let started = Instant::now();
                                while brain.economic_inflight.load(Ordering::SeqCst) && world.lock().unwrap().held.is_empty() {
                                    if started.elapsed() > Duration::from_secs(10) {
                                        return Err("the cycle neither ends nor asks".into());
                                    }
                                    tokio::time::sleep(Duration::from_micros(200)).await;
                                }
                            }
                            let asked = world.lock().unwrap().held.len();
                            let ran = world.lock().unwrap().cycles - cycles;
                            if ran != u64::from(!busy && due) {
                                return Err(format!("tick {tick}: {ran} cycles started (busy {busy}, due {due})"));
                            }
                            if asked > 1 {
                                return Err(format!("{asked} economic questions at once"));
                            }
                            if !busy && (asked == 1) != snap.is_some() {
                                return Err(format!("tick {tick}: asked {asked}, something to decide: {}", snap.is_some()));
                            }
                            seen.quiet_cycles += u64::from(!busy && due && snap.is_none());
                            let (worked_now, question) = {
                                let w = world.lock().unwrap();
                                (w.worked - worked, w.last_question.clone())
                            };
                            if worked_now != u64::from(working) {
                                return Err(format!("P-ECON-09: tick {tick}: worked {worked_now} times, active job held: {working}"));
                            }
                            seen.worked_on_job += worked_now;
                            if let Some(s) = &snap {
                                let offered: Vec<&str> = question
                                    .lines()
                                    .filter_map(|l| l.strip_prefix("  - job "))
                                    .map(|l| l.split(':').next().unwrap_or(""))
                                    .collect();
                                if offered != s.takeable {
                                    return Err(format!("P-ECON-08: offered {offered:?}, may offer {:?}", s.takeable));
                                }
                                seen.jobs_offered += u64::from(!offered.is_empty());
                            }
                            if snap.is_some() {
                                snapshot = snap;
                            }
                        }
                        Op::Answers(said, takes) => answer(&brain, &world, &snapshot, said, takes, &mut held, &mut seen).await?,
                        Op::NothingListed => {
                            let mut w = world.lock().unwrap();
                            w.due = None;
                            w.notices.clear();
                            w.debts.clear();
                        }
                        Op::Balance(balance) => world.lock().unwrap().balance = balance,
                        Op::Due(due) => world.lock().unwrap().due = due,
                        Op::Notice(n, budget, p) => {
                            let mut w = world.lock().unwrap();
                            match budget {
                                Some(budget) => w.notices.insert(NOTICES[n], budget),
                                None => w.notices.remove(NOTICES[n]),
                            };
                            match parcel(p) {
                                Some(parcel) => w.parcels.insert(NOTICES[n], parcel),
                                None => w.parcels.remove(NOTICES[n]),
                            };
                        }
                        Op::Debt(n, amount) => {
                            let mut w = world.lock().unwrap();
                            match amount {
                                Some(amount) => w.debts.insert(DEBTS[n], amount),
                                None => w.debts.remove(DEBTS[n]),
                            };
                        }
                        Op::Mine(m) => world.lock().unwrap().mine = m,
                        Op::GridRestart => {
                            seen.grid_restarts_in_flight += u64::from(brain.economic_inflight.load(Ordering::SeqCst));
                            tick = 0;
                            brain.reset_tick_markers();
                        }
                        Op::BrainRestart => {
                            answer(&brain, &world, &snapshot, Said::Garbage, true, &mut held, &mut seen).await?;
                            brain.settle().await;
                            seen.brain_restarts_with_refusals += u64::from(!held.refused.is_empty());
                            brain = open(tmp.path(), &url);
                            // a Brain restart forgets what it bid on and what was refused
                            held = Held::default();
                        }
                    }
                }
                answer(&brain, &world, &snapshot, Said::Garbage, true, &mut held, &mut seen).await?;
                brain.settle().await;
                server.abort();
                Ok(seen)
            });
            if let Err(why) = &outcome {
                eprintln!("[P-ECON] {why}");
            }
            let seen = outcome.map_err(TestCaseError::fail)?;
            let mut n = total.lock().unwrap();
            n.dues_paid += seen.dues_paid;
            n.debts_paid += seen.debts_paid;
            n.bids += seen.bids;
            n.huge_bids += seen.huge_bids;
            n.refused_debts += seen.refused_debts;
            n.waiting_debt_named += seen.waiting_debt_named;
            n.bid_notice_named += seen.bid_notice_named;
            n.bid_on_job_named += seen.bid_on_job_named;
            n.held_ticks += seen.held_ticks;
            n.quiet_cycles += seen.quiet_cycles;
            n.grid_restarts_in_flight += seen.grid_restarts_in_flight;
            n.brain_restarts_with_refusals += seen.brain_restarts_with_refusals;
            n.takes += seen.takes;
            n.jobs_offered += seen.jobs_offered;
            n.worked_on_job += seen.worked_on_job;
            Ok(())
        })
        .unwrap();
    let n = total.lock().unwrap();
    eprintln!("{n:?}");
    assert!(
        n.dues_paid > 0 && n.debts_paid > 0 && n.bids > 0 && n.huge_bids > 0 && n.refused_debts > 0 && n.waiting_debt_named > 0
            && n.bid_notice_named > 0 && n.bid_on_job_named > 0 && n.held_ticks > 0 && n.quiet_cycles > 0 && n.grid_restarts_in_flight > 0
            && n.brain_restarts_with_refusals > 0 && n.takes > 0 && n.jobs_offered > 0 && n.worked_on_job > 0
    );
}
