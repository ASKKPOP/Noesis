//! The property cycle of a Brain on a Grid (port piece P4 PR 8c), on the real code against a scripted
//! Grid and a model that answers only when told to (`verification/PROPERTIES.md`; parity with Python
//! is `grid_property_parity.rs`). Python twin: brain/test/test_property_cycle_properties.py.
//!
//! - P-PROPERTY-04 one cycle at a time, a hundred ticks apart; a cycle sends at most one write, and
//!   only one it was offered.
//! - P-PROPERTY-05 what the Nous remembers of a write is what the Grid said: done when it took it, a
//!   lesson when it refused, "no answer" when none came — never refused for a lost answer.
//! - P-PROPERTY-06 with the cycle switched off nothing starts and the model is never asked.
//!
//! What may be sent is worked out here, apart from the Brain, from what the Grid listed when the
//! cycle started. Same rules as verification/tla/PropertyCycle.tla and
//! verification/lean/Verification/PropertyCycle.lean.
//! Seed `PBT_SEED` (printed). Cases `PBT_CASES` (default 1000).

use std::collections::VecDeque;
use std::path::Path;
use std::sync::atomic::Ordering;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use axum::extract::{Request, State};
use axum::response::Response;
use http_body_util::BodyExt;
use noesis_brain::enroll;
use noesis_brain::property::civic_did_hash;
use noesis_brain_server::brain::{Brain, LlmSettings, Provider, Settings};
use noesis_brain_server::grid::{GridLink, TokenManager};
use proptest::prelude::*;
use proptest::test_runner::{Config, RngAlgorithm, TestRng, TestRunner};
use rusqlite::Connection;
use serde_json::{json, Value as J};
use tokio::sync::oneshot;

/// A hundred ticks between cycles, as written in the rule (not read back from the code).
const PROPERTY_EVERY: i64 = 100;
const DID: &str = "did:noesis:nous:kai";
const CIVIC: &str = "did:civic:genesis:0001";
const PROPERTY: [&str; 3] = ["You own no land in this Grid", "Nothing is built on it yet", "You may place one object"];
/// id → (zone, price): what is for sale. Price plus a tenth of it must fit the balance.
const FOR_SALE: [(&str, &str, u128); 4] =
    [("p0", "residential", 400), ("p1", "business", 900), ("p2", "shopping", 1_000_000_000_000_000_000_000_000), ("p3", "civic", 10)];
const BALANCES: [u128; 7] = [0, 439, 440, 989, 990, 5000, 10_000_000_000_000_000_000_000_000];
const KINDS_HOME: [&str; 13] = [
    "bed", "closet", "shelf", "kitchen", "bathroom", "decor", "work_desk", "sim_board", "meeting_table", "game_table", "task_board",
    "skill_terminal", "shop_counter",
];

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

#[derive(Debug, Clone, Copy, PartialEq)]
enum Land {
    Market,
    Bare,
    BuiltHome,
    BuiltShop,
    Full,
    Nothing,
}

#[derive(Debug, Clone, Copy, PartialEq)]
enum Outcome {
    Taken,
    Refused,
    Lost,
}

struct World {
    balance: u128,
    land: Land,
    outcome: Outcome,
    /// How many times the account was read: one a cycle (nothing else reads it here; the parcels are
    /// read by the world's sight too).
    cycles: u64,
    posts: Vec<(String, J)>,
    /// The property questions not yet answered; `None` sent back: the model is down.
    held: VecDeque<oneshot::Sender<Option<String>>>,
    asked: u64,
}

impl World {
    fn new() -> World {
        World { balance: 5000, land: Land::Market, outcome: Outcome::Taken, cycles: 0, posts: Vec::new(), held: VecDeque::new(), asked: 0 }
    }
}

fn mine() -> serde_json::Map<String, J> {
    json!({"id": "m0", "status": "owned", "owner_civic_did_hash": civic_did_hash(CIVIC)}).as_object().unwrap().clone()
}

fn parcels(w: &World) -> Vec<J> {
    let owned = |zone: &str, structure: Option<&str>| {
        let mut p = mine();
        p.insert("zone".into(), json!(zone));
        if let Some(t) = structure {
            p.insert("structure".into(), json!({"type": t}));
        }
        vec![J::Object(p)]
    };
    match w.land {
        Land::Market => FOR_SALE
            .iter()
            .map(|(id, zone, price)| json!({"id": id, "zone": zone, "status": "available", "price_wei": price.to_string()}))
            .collect(),
        Land::Nothing => vec![],
        Land::Bare => owned("business", None),
        Land::BuiltHome | Land::Full => owned("residential", Some("home")),
        Land::BuiltShop => owned("business", Some("shop")),
    }
}

async fn serve(State(world): State<Arc<Mutex<World>>>, request: Request) -> Response {
    let (parts, body) = request.into_parts();
    let body = body.collect().await.unwrap().to_bytes();
    let path = parts.uri.path().to_string();
    let mut status = 200;
    let text = match (parts.method.as_str(), path.as_str()) {
        ("GET", "/api/v1/civic/parcels") => json!({"parcels": parcels(&world.lock().unwrap())}).to_string(),
        ("GET", "/api/v1/civic/account") => {
            let mut w = world.lock().unwrap();
            w.cycles += 1;
            json!({"balance_wei": w.balance.to_string()}).to_string()
        }
        ("GET", "/api/v1/civic/ious") => json!({"i_owe": []}).to_string(),
        ("GET", p) if p.ends_with("/interior") => {
            let n = if world.lock().unwrap().land == Land::Full { 12 } else { 1 };
            json!({"interior": {"areas": [{"name": "main", "objects": vec![json!({"kind": "bed"}); n]}]}}).to_string()
        }
        ("GET", "/api/tags") => json!({"models": [{"name": "qwen3:4b"}]}).to_string(),
        ("POST", p) if p.starts_with("/api/v1/civic/parcels/") => {
            let mut w = world.lock().unwrap();
            let sent: J = serde_json::from_slice(&body).unwrap_or_default();
            w.posts.push((path.clone(), sent));
            match w.outcome {
                Outcome::Taken => {}
                Outcome::Refused => status = 409,
                Outcome::Lost => {
                    drop(w);
                    std::panic::resume_unwind(Box::new("hang up")); // the connection's task ends: no answer
                }
            }
            if status == 409 { r#"{"error": "zone_mismatch"}"#.into() } else { "{}".into() }
        }
        ("POST", "/api/chat") => {
            let sent: J = serde_json::from_slice(&body).unwrap();
            let prompt = sent["messages"].as_array().unwrap().iter().rev().find(|m| m["role"] == "user").unwrap()["content"].as_str().unwrap().to_string();
            let said = if PROPERTY.iter().any(|m| prompt.contains(m)) {
                let (send, receive) = oneshot::channel();
                {
                    let mut w = world.lock().unwrap();
                    w.asked += 1;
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

/// A Nous with no goal: no planner, decision or tool cycle. The cycle starts switched on.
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
    brain.property_enabled.store(true, Ordering::SeqCst);
    Arc::new(brain)
}

#[derive(Debug, Clone, Copy)]
enum Said {
    Buy(&'static str),
    Build(&'static str, &'static str, &'static str),
    Furnish(&'static str, &'static str),
    Nothing,
    Garbage,
    ModelDown,
}

#[derive(Debug, Clone, Copy)]
enum Op {
    Tick(i64),
    Answers(Said, Outcome),
    /// The land is as given, a tick, then its answer.
    Cycle(i64, Said, Outcome, Land),
    Balance(u128),
    SetLand(Land),
    Switch(bool),
    GridRestart,
    BrainRestart,
}

/// What a cycle may offer, from what the Grid listed when it started.
enum Snapshot {
    Land(Vec<&'static str>),
    Build,
    Furnish(bool),
}

fn look(w: &World) -> Option<Snapshot> {
    match w.land {
        Land::Market => {
            let offered: Vec<&str> =
                FOR_SALE.iter().filter(|(_, z, p)| *z != "civic" && p + p * 1000 / 10000 <= w.balance).map(|(i, ..)| *i).collect();
            (!offered.is_empty()).then_some(Snapshot::Land(offered))
        }
        Land::Nothing | Land::Full => None,
        Land::Bare => Some(Snapshot::Build),
        Land::BuiltHome => Some(Snapshot::Furnish(true)),
        Land::BuiltShop => Some(Snapshot::Furnish(false)),
    }
}

fn is_area(a: &str) -> bool {
    (1..=24).contains(&a.len()) && a.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_')
}

/// The one thing the Brain may send for this answer: (path, body).
fn expected(said: Said, snap: &Snapshot) -> Option<(String, J)> {
    match (said, snap) {
        (Said::Buy(id), Snapshot::Land(offered)) if offered.contains(&id) => Some((format!("/api/v1/civic/parcels/{id}/purchase"), json!({}))),
        (Said::Build(kind, name, visibility), Snapshot::Build) => {
            let (name, ok) = (name.trim(), ["shop", "workshop", "venue"].contains(&kind));
            (ok && ["open", "private"].contains(&visibility) && (1..=40).contains(&name.chars().count()))
                .then(|| ("/api/v1/civic/parcels/m0/build".to_string(), json!({"type": kind, "name": name, "visibility": visibility})))
        }
        (Said::Furnish(area, kind), Snapshot::Furnish(home)) => {
            let kinds = if *home { &KINDS_HOME[..] } else { &KINDS_HOME[6..] };
            (kinds.contains(&kind) && is_area(area)).then(|| ("/api/v1/civic/parcels/m0/interior/extend".to_string(), json!({"area": area, "kind": kind})))
        }
        _ => None,
    }
}

fn text(said: Said) -> Option<String> {
    Some(match said {
        Said::Buy(id) => json!({"action": "buy_parcel", "parcel": id}).to_string(),
        Said::Build(kind, name, visibility) => json!({"action": "build", "type": kind, "name": name, "visibility": visibility}).to_string(),
        Said::Furnish(area, kind) => json!({"action": "furnish", "area": area, "kind": kind}).to_string(),
        Said::Nothing => r#"{"action": "none"}"#.to_string(),
        Said::Garbage => "no idea".to_string(),
        Said::ModelDown => return None,
    })
}

/// The Nous's event memories, oldest first: what a property cycle writes (`remember`). A reflection
/// (its own cycle, every 20 ticks, here answered `{}` by the stand-in model) can land while a
/// property cycle runs; it is not that cycle's note, so it is not counted.
fn memories(dir: &Path) -> Vec<String> {
    let conn = Connection::open(dir.join("nous.db")).unwrap();
    let mut stmt = conn.prepare("SELECT content FROM memories WHERE memory_type = 'event' ORDER BY rowid").unwrap();
    stmt.query_map([], |r| r.get::<_, String>(0)).unwrap().map(Result::unwrap).collect()
}

#[derive(Default, Debug)]
struct Seen {
    taken: u64,
    refused: u64,
    lost: u64,
    builds: u64,
    furnishes: u64,
    buys: u64,
    held_ticks: u64,
    quiet_cycles: u64,
    switched_off_ticks: u64,
    grid_restarts: u64,
    nothing_sent: u64,
}

/// Let the cycle in flight, if any, take `said` and end; check what it sent and what it remembered.
async fn answer(
    brain: &Arc<Brain>,
    world: &Arc<Mutex<World>>,
    dir: &Path,
    snapshot: &Option<Snapshot>,
    said: Said,
    outcome: Outcome,
    seen: &mut Seen,
) -> Result<(), String> {
    let Some(send) = world.lock().unwrap().held.pop_front() else { return Ok(()) };
    let snap = snapshot.as_ref().ok_or("asked with no snapshot")?;
    let (count, before) = {
        let mut w = world.lock().unwrap();
        w.outcome = outcome;
        (w.posts.len(), memories(dir).len())
    };
    let _ = send.send(text(said));
    let started = Instant::now();
    while brain.property_inflight.load(Ordering::SeqCst) {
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
        return Err(format!("{said:?}: {} writes in one cycle", new.len()));
    }
    let want = expected(said, snap);
    let got = new.first();
    if got != want.as_ref() {
        return Err(format!("{said:?}: sent {got:?}, may send {want:?}"));
    }
    let told: Vec<String> = memories(dir)[before..].to_vec();
    let Some((path, _)) = want else {
        seen.nothing_sent += 1;
        return if told.len() <= 1 { Ok(()) } else { Err(format!("{said:?}: {told:?}")) };
    };
    if told.len() != 1 {
        return Err(format!("a write must be remembered once: {told:?}"));
    }
    let note = &told[0];
    match outcome {
        Outcome::Taken => {
            if !(note.starts_with("Bought parcel ") || note.starts_with("Built a ") || note.starts_with("Placed a ")) || note.contains("refused") {
                return Err(format!("taken, but remembered as {note}"));
            }
            seen.taken += 1;
        }
        Outcome::Refused => {
            if !note.starts_with("Lesson: my ") || !note.contains("was refused by the Grid (zone_mismatch)") {
                return Err(format!("refused, but remembered as {note}"));
            }
            seen.refused += 1;
        }
        Outcome::Lost => {
            if !note.contains("got no answer from the Grid — it may or may not have happened") || note.contains("refused") {
                return Err(format!("no answer, but remembered as {note}"));
            }
            seen.lost += 1;
        }
    }
    seen.buys += u64::from(path.ends_with("/purchase"));
    seen.builds += u64::from(path.ends_with("/build"));
    seen.furnishes += u64::from(path.ends_with("/interior/extend"));
    Ok(())
}

fn said() -> impl Strategy<Value = Said> {
    prop_oneof![
        // answers that usually name something offered, so writes really happen
        4 => prop::sample::select(vec!["p0", "p1"]).prop_map(Said::Buy),
        3 => prop::sample::select(vec!["shop", "venue", "home"]).prop_map(|k| Said::Build(k, "Nest", "open")),
        3 => (Just("main"), prop::sample::select(vec!["bed", "work_desk"])).prop_map(|(a, k)| Said::Furnish(a, k)),
        1 => prop::sample::select(vec!["p0", "p1", "p2", "p3", "zz"]).prop_map(Said::Buy),
        1 => (prop::sample::select(vec!["home", "shop", "castle"]), prop::sample::select(vec![" Stall ", "", "xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"]),
              prop::sample::select(vec!["open", "private", "public"])).prop_map(|(k, n, v)| Said::Build(k, n, v)),
        1 => (prop::sample::select(vec!["main", "Main", "aaaaaaaaaaaaaaaaaaaaaaaaa", "back_1"]), prop::sample::select(vec!["bed", "teleporter", "shop_counter"]))
            .prop_map(|(a, k)| Said::Furnish(a, k)),
        1 => Just(Said::Nothing),
        1 => Just(Said::Garbage),
        1 => Just(Said::ModelDown),
    ]
}

fn outcome() -> impl Strategy<Value = Outcome> {
    prop_oneof![3 => Just(Outcome::Taken), 2 => Just(Outcome::Refused), 2 => Just(Outcome::Lost)]
}

fn land() -> impl Strategy<Value = Land> {
    prop::sample::select(vec![Land::Market, Land::Market, Land::Bare, Land::BuiltHome, Land::BuiltShop, Land::Full, Land::Nothing])
}

#[test]
fn p_property_04_to_06_one_cycle_that_sends_only_what_was_offered() {
    noesis_brain_server::stage0_policy::hold_open_for_tests();
    let rt = tokio::runtime::Builder::new_multi_thread().worker_threads(2).enable_all().build().unwrap();
    let total = Mutex::new(Seen::default());
    let op = prop_oneof![
        14 => (prop::sample::select(vec![100i64, 100, 101, 250]), said(), outcome(), land()).prop_map(|(t, s, o, l)| Op::Cycle(t, s, o, l)),
        4 => prop::sample::select(vec![1i64, 99, 100, 101, 300]).prop_map(Op::Tick),
        4 => (said(), outcome()).prop_map(|(s, o)| Op::Answers(s, o)),
        1 => prop::sample::select(BALANCES.to_vec()).prop_map(Op::Balance),
        1 => land().prop_map(Op::SetLand),
        1 => prop::sample::select(vec![true, true, true, false]).prop_map(Op::Switch),
        1 => Just(Op::GridRestart),
        1 => Just(Op::BrainRestart),
    ];
    runner("P-PROPERTY-04..06")
        .run(&prop::collection::vec(op, 8..24), |ops| {
            let tmp = tempfile::tempdir().unwrap();
            let outcome: Result<Seen, String> = rt.block_on(async {
                let world = Arc::new(Mutex::new(World::new()));
                let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
                let url = format!("http://{}", listener.local_addr().unwrap());
                let app = axum::Router::new().fallback(serve).with_state(world.clone());
                let server = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
                let mut brain = open(tmp.path(), &url);
                let mut seen = Seen::default();
                let mut snapshot = None;
                let mut tick = 1000i64;
                let mut started = -10_000i64; // the tick of the last cycle that started, worked out here
                let steps = ops.iter().copied().flat_map(|op| match op {
                    Op::Cycle(by, said, outcome, land) => vec![Op::SetLand(land), Op::Tick(by), Op::Answers(said, outcome)],
                    other => vec![other],
                });
                for op in steps {
                    match op {
                        Op::Cycle(..) => unreachable!("split into a land, a tick and an answer"),
                        Op::Tick(by) => {
                            tick += by;
                            let busy = brain.property_inflight.load(Ordering::SeqCst);
                            let on = brain.property_enabled.load(Ordering::SeqCst);
                            let due = on && !busy && (tick < started || tick - started >= PROPERTY_EVERY);
                            let (cycles, asked) = {
                                let w = world.lock().unwrap();
                                (w.cycles, w.asked)
                            };
                            let snap = if due { look(&world.lock().unwrap()) } else { None };
                            brain.tick(tick).await;
                            if busy {
                                seen.held_ticks += u64::from(on && tick - started >= PROPERTY_EVERY);
                                // time for a second cycle to show itself
                                tokio::time::sleep(Duration::from_millis(5)).await;
                            } else {
                                let waited = Instant::now();
                                while brain.property_inflight.load(Ordering::SeqCst) && world.lock().unwrap().held.is_empty() {
                                    if waited.elapsed() > Duration::from_secs(10) {
                                        return Err("the cycle neither ends nor asks".into());
                                    }
                                    tokio::time::sleep(Duration::from_micros(200)).await;
                                }
                            }
                            let (ran, now_asked, held) = {
                                let w = world.lock().unwrap();
                                (w.cycles - cycles, w.asked - asked, w.held.len())
                            };
                            if ran != u64::from(due) {
                                return Err(format!("tick {tick}: {ran} cycles started (busy {busy}, due {due})"));
                            }
                            if held > 1 {
                                return Err(format!("{held} property questions at once"));
                            }
                            if now_asked != u64::from(snap.is_some()) {
                                return Err(format!("tick {tick}: asked {now_asked}, something to decide: {}", snap.is_some()));
                            }
                            if due {
                                started = tick;
                                if brain.lock_mind().last_property_tick != tick {
                                    return Err("the marker is not the tick".into());
                                }
                            }
                            seen.quiet_cycles += u64::from(due && snap.is_none());
                            seen.switched_off_ticks += u64::from(!on);
                            if snap.is_some() {
                                snapshot = snap;
                            }
                        }
                        Op::Answers(said, outcome) => answer(&brain, &world, tmp.path(), &snapshot, said, outcome, &mut seen).await?,
                        Op::Balance(balance) => world.lock().unwrap().balance = balance,
                        Op::SetLand(land) => world.lock().unwrap().land = land,
                        Op::Switch(on) => brain.property_enabled.store(on, Ordering::SeqCst),
                        Op::GridRestart => {
                            seen.grid_restarts += 1;
                            tick = 0;
                            started = -10_000;
                            brain.reset_tick_markers();
                        }
                        Op::BrainRestart => {
                            answer(&brain, &world, tmp.path(), &snapshot, Said::Garbage, Outcome::Taken, &mut seen).await?;
                            brain.settle().await;
                            brain = open(tmp.path(), &url);
                            started = -10_000;
                        }
                    }
                }
                answer(&brain, &world, tmp.path(), &snapshot, Said::Garbage, Outcome::Taken, &mut seen).await?;
                brain.settle().await;
                server.abort();
                Ok(seen)
            });
            if let Err(why) = &outcome {
                eprintln!("[P-PROPERTY] {why}");
            }
            let seen = outcome.map_err(TestCaseError::fail)?;
            let mut n = total.lock().unwrap();
            n.taken += seen.taken;
            n.refused += seen.refused;
            n.lost += seen.lost;
            n.builds += seen.builds;
            n.furnishes += seen.furnishes;
            n.buys += seen.buys;
            n.held_ticks += seen.held_ticks;
            n.quiet_cycles += seen.quiet_cycles;
            n.switched_off_ticks += seen.switched_off_ticks;
            n.grid_restarts += seen.grid_restarts;
            n.nothing_sent += seen.nothing_sent;
            Ok(())
        })
        .unwrap();
    let n = total.lock().unwrap();
    eprintln!("{n:?}");
    assert!(
        n.taken > 0 && n.refused > 0 && n.lost > 0 && n.builds > 0 && n.furnishes > 0 && n.buys > 0 && n.held_ticks > 0
            && n.quiet_cycles > 0 && n.switched_off_ticks > 0 && n.grid_restarts > 0 && n.nothing_sent > 0
    );
}
