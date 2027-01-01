//! The social cycle of a Brain on a Grid (port piece P4 PR 7b), on the real code against a
//! scripted Grid and a model that answers only when told to (`verification/PROPERTIES.md`; parity
//! with Python is `grid_social_parity.rs`).
//!
//! - P-SOCIAL-01..03 the list of trusted peers: only hot or warm ties of another Nous, at most
//!   three, none twice, every hot one before a warm one.
//! - P-SOCIAL-04 a message is queued only to a peer offered in that same cycle.
//! - P-SOCIAL-05 one cycle at a time, one act a cycle at most, a Group asked once while the Brain
//!   runs.
//! - P-SOCIAL-06 a commit is queued only for a proposal offered in that cycle, with its ballot
//!   already saved; a proposal with a ballot held is not offered, and none gets a second commit.
//!
//! Same rules as verification/tla/SocialCycle.tla and verification/lean/Verification/SocialCycle.lean.
//! Seed `PBT_SEED` (printed). Cases `PBT_CASES` (default 1000).

use std::collections::{HashSet, VecDeque};
use std::path::Path;
use std::sync::atomic::Ordering;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use axum::extract::{Request, State};
use axum::response::Response;
use http_body_util::BodyExt;
use noesis_brain::enroll;
use noesis_brain::json::{self, dumps_python, Value};
use noesis_brain::social_logic::{commit_hash, trusted_peers, MAX_PEERS};
use noesis_brain_server::brain::{Brain, LlmSettings, Provider, Settings};
use noesis_brain_server::grid::{GridLink, TokenManager};
use noesis_brain_server::social::SOCIAL_EVERY;
use proptest::prelude::*;
use proptest::test_runner::{Config, RngAlgorithm, TestRng, TestRunner};
use serde_json::{json, Value as J};
use tokio::sync::oneshot;

const DID: &str = "did:noesis:nous:kai";
const CIVIC: &str = "did:civic:genesis:0001";
const SOCIAL: &str = "You have a moment for social and civic life";
const PROPOSALS: usize = 3;
const GROUPS: usize = 3;
/// The Nous that may appear in a tie; the first is this one.
const NOUS: [&str; 6] = [DID, "did:noesis:nous:ada", "did:noesis:nous:bo", "did:noesis:nous:cy", "did:noesis:nous:dee", "did:noesis:nous:eve"];

fn runner(name: &str) -> TestRunner {
    let seed: u64 = std::env::var("PBT_SEED").ok().and_then(|s| s.parse().ok()).unwrap_or_else(|| {
        std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(1, |d| d.as_nanos() as u64)
    });
    let cases: u32 = std::env::var("PBT_CASES").ok().and_then(|s| s.parse().ok()).unwrap_or(1000);
    eprintln!("[{name}] PBT_SEED={seed} PBT_CASES={cases}");
    let mut bytes = [0u8; 32];
    bytes[..8].copy_from_slice(&seed.to_le_bytes());
    let config = Config { cases, failure_persistence: None, max_shrink_iters: 300, ..Config::default() };
    TestRunner::new_with_rng(config, TestRng::from_seed(RngAlgorithm::ChaCha, &bytes))
}

#[test]
fn p_social_01_02_03_only_hot_then_warm_ties_of_others_three_at_most() {
    noesis_brain_server::stage0_policy::hold_open_for_tests();
    let did = prop_oneof![8 => prop::sample::select(NOUS.to_vec()).prop_map(J::from), 1 => any::<i64>().prop_map(J::from), 1 => "[a-z:]{0,12}".prop_map(J::from)];
    let bucket = prop_oneof![8 => prop::sample::select(vec!["hot", "warm", "cold"]).prop_map(J::from), 1 => "[A-Za-z]{0,5}".prop_map(J::from), 1 => Just(J::Null)];
    let tie = prop_oneof![
        10 => (did.clone(), bucket.clone()).prop_map(|(d, b)| json!({"counterparty_did": d, "warmth_bucket": b})),
        1 => did.clone().prop_map(|d| json!({"counterparty_did": d})),
        1 => bucket.prop_map(|b| json!({"warmth_bucket": b})),
        1 => did,
    ];
    let seen = Mutex::new((0u64, 0u64));
    runner("P-SOCIAL-01..03")
        .run(&prop::collection::vec(tie, 0..12), |ties| {
            let values: Vec<Value> = ties.iter().map(|t| json::parse(&t.to_string()).unwrap()).collect();
            let peers = trusted_peers(&values, DID);
            let of = |bucket: &str| -> Vec<String> {
                let mut out: Vec<String> = Vec::new();
                for t in &ties {
                    let (Some(d), Some(b)) = (t.get("counterparty_did").and_then(J::as_str), t.get("warmth_bucket").and_then(J::as_str)) else { continue };
                    if b == bucket && d != DID && !out.iter().any(|o| o == d) {
                        out.push(d.to_string());
                    }
                }
                out
            };
            let mut want = of("hot");
            for w in of("warm") {
                if !want.contains(&w) {
                    want.push(w);
                }
            }
            let all = want.len();
            want.truncate(MAX_PEERS);
            let mut n = seen.lock().unwrap();
            n.0 += u64::from(all > MAX_PEERS);
            n.1 += u64::from(!peers.is_empty());
            prop_assert_eq!(peers, want);
            Ok(())
        })
        .unwrap();
    let n = seen.lock().unwrap();
    assert!(n.0 > 0 && n.1 > 0, "{n:?}");
}

struct World {
    /// Per proposal: 0 open, 1 in its reveal window, 2 gone. It never goes back.
    proposals: [u8; PROPOSALS],
    /// Per Nous in `NOUS`: 0 hot, 1 warm, 2 cold, 3 no tie.
    ties: [u8; NOUS.len()],
    cycles: u64,
    /// The social requests not yet answered: the prompt, and where the answer goes.
    held: VecDeque<(String, oneshot::Sender<String>)>,
}

impl Default for World {
    fn default() -> Self {
        World { proposals: [0; PROPOSALS], ties: [3, 0, 1, 2, 3, 3], cycles: 0, held: VecDeque::new() }
    }
}

async fn serve(State(world): State<Arc<Mutex<World>>>, request: Request) -> Response {
    let (parts, body) = request.into_parts();
    let body = body.collect().await.unwrap().to_bytes();
    let path = parts.uri.path().to_string();
    let text = match (parts.method.as_str(), path.as_str()) {
        ("GET", "/api/v1/governance/proposals") => {
            let w = world.lock().unwrap();
            let listed: Vec<J> = (0..PROPOSALS)
                .filter(|i| w.proposals[*i] < 2)
                .map(|i| json!({"proposal_id": format!("p{i}"), "status": if w.proposals[i] == 0 { "open" } else { "reveal" }, "deadline_tick": 1_000_000}))
                .collect();
            json!({"proposals": listed}).to_string()
        }
        ("GET", "/api/v1/groups") => {
            let listed: Vec<J> = (0..GROUPS).map(|i| json!({"group_id": format!("g{i}"), "display_name": "G", "domain": "d"})).collect();
            json!({"groups": listed}).to_string()
        }
        ("GET", p) if p.ends_with("/relationships") => {
            let mut w = world.lock().unwrap();
            w.cycles += 1;
            let edges: Vec<J> = (0..NOUS.len())
                .filter(|i| w.ties[*i] < 3)
                .map(|i| {
                    let bucket = ["hot", "warm", "cold"][w.ties[i] as usize];
                    json!({"counterparty_did": NOUS[i], "warmth_bucket": bucket})
                })
                .collect();
            json!({"edges": edges}).to_string()
        }
        ("GET", "/api/tags") => json!({"models": [{"name": "qwen3:4b"}]}).to_string(),
        ("POST", "/api/chat") => {
            let sent: J = serde_json::from_slice(&body).unwrap();
            let prompt = sent["messages"].as_array().unwrap().iter().rev().find(|m| m["role"] == "user").unwrap()["content"].as_str().unwrap().to_string();
            let said = if prompt.contains(SOCIAL) {
                let (send, receive) = oneshot::channel();
                world.lock().unwrap().held.push_back((prompt, send));
                receive.await.unwrap_or_default()
            } else {
                "{}".to_string()
            };
            json!({"model": "qwen3:4b", "message": {"role": "assistant", "content": said}, "done": true}).to_string()
        }
        _ => "{}".into(),
    };
    Response::new(axum::body::Body::from(text))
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
    Vote(usize, bool),
    Join(usize),
    Message(usize),
    Lore(u8),
    Nothing,
    Garbage,
}

#[derive(Debug, Clone, Copy)]
enum Op {
    /// The clock moves on this many ticks.
    Tick(i64),
    Answers(Said),
    /// A proposal moves on: to its reveal window, or off the list.
    Closes(usize),
    Tie(usize, u8),
    GridRestart,
    BrainRestart,
}

/// What a prompt offers: the lines of the section under `title`, each up to `until`.
fn offered(prompt: &str, title: &str, until: &str) -> Vec<String> {
    let mut lines = prompt.lines().skip_while(|l| !l.starts_with(title));
    if lines.next().is_none() {
        return Vec::new();
    }
    lines.take_while(|l| l.starts_with("- ")).map(|l| l[2..].split(until).next().unwrap().to_string()).collect()
}

/// Wait until the cycle has reached the model or has ended.
async fn quiet(brain: &Arc<Brain>, world: &Arc<Mutex<World>>) -> Result<(), String> {
    let started = Instant::now();
    while brain.social_inflight.load(Ordering::SeqCst) && world.lock().unwrap().held.is_empty() {
        if started.elapsed() > Duration::from_secs(10) {
            return Err("the cycle neither ends nor asks".into());
        }
        tokio::time::sleep(Duration::from_micros(200)).await;
    }
    Ok(())
}

fn pending(brain: &Arc<Brain>) -> Vec<J> {
    brain.lock_mind().pending_actions.iter().map(|a| serde_json::from_str(&dumps_python(a)).unwrap()).collect()
}

#[derive(Default, Debug)]
struct Seen {
    commits: u64,
    votes_not_offered: u64,
    joins: u64,
    joins_not_offered: u64,
    messages: u64,
    messages_not_offered: u64,
    lore: u64,
    held_ticks: u64,
    grid_restarts_in_flight: u64,
    brain_restarts_with_ballots: u64,
    revealed: u64,
}

/// Let the cycle in flight, if any, take `said` and end; check what it queued.
#[allow(clippy::too_many_arguments)]
async fn answer(
    brain: &Arc<Brain>,
    world: &Arc<Mutex<World>>,
    dir: &Path,
    said: Said,
    asked: &mut HashSet<String>,
    commits: &mut HashSet<String>,
    seen: &mut Seen,
) -> Result<(), String> {
    let next = world.lock().unwrap().held.pop_front();
    let Some((prompt, send)) = next else { return Ok(()) };
    let proposals = offered(&prompt, "Open proposals", " (");
    let groups = offered(&prompt, "Groups you could join", " — ");
    let peers = offered(&prompt, "Peers you trust", "\n");
    let before = brain.ballots();
    let queued = pending(brain).len();
    let (text, expected): (String, Option<(&str, String)>) = match said {
        Said::Vote(p, good) => {
            let id = format!("p{p}");
            let choice = if good { "yes" } else { "maybe" };
            let expected = (good && proposals.contains(&id)).then(|| ("vote_commit", id.clone()));
            seen.votes_not_offered += u64::from(!proposals.contains(&id));
            (json!({"action": "vote", "proposal_id": id, "choice": choice}).to_string(), expected)
        }
        Said::Join(g) => {
            let id = format!("g{g}");
            seen.joins_not_offered += u64::from(!groups.contains(&id));
            let expected = groups.contains(&id).then(|| ("join_group", id.clone()));
            (json!({"action": "join_group", "group_id": id}).to_string(), expected)
        }
        Said::Message(n) => {
            let peer = NOUS[n].to_string();
            seen.messages_not_offered += u64::from(!peers.contains(&peer));
            let expected = peers.contains(&peer).then(|| ("direct_message", peer.clone()));
            (json!({"action": "message_peer", "peer_did": peer, "text": "hello"}).to_string(), expected)
        }
        Said::Lore(n) => (
            json!({"action": "contribute_lore", "title": "t", "content": format!("fact {n}"), "category": "observation"}).to_string(),
            Some(("lore_contribute", "observation".to_string())),
        ),
        Said::Nothing => (r#"{"action": "none"}"#.to_string(), None),
        Said::Garbage => ("no idea".to_string(), None),
    };
    let _ = send.send(text);
    let started = Instant::now();
    while brain.social_inflight.load(Ordering::SeqCst) {
        if started.elapsed() > Duration::from_secs(10) {
            return Err("the cycle hangs".into());
        }
        tokio::time::sleep(Duration::from_micros(200)).await;
    }
    let new: Vec<J> = pending(brain).split_off(queued);
    let after = brain.ballots();
    match expected {
        None => {
            if !new.is_empty() {
                return Err(format!("{said:?}: queued {new:?} though nothing of the kind was offered"));
            }
        }
        Some((verb, target)) => {
            if new.len() != 1 || new[0]["action_type"] != verb {
                return Err(format!("{said:?}: expected one {verb}, queued {new:?}"));
            }
            let meta = &new[0]["metadata"];
            let named = match verb {
                "vote_commit" => &meta["proposal_id"],
                "join_group" => &meta["group_id"],
                "direct_message" => &meta["target_did"],
                _ => &meta["category_tag"],
            };
            if named != &J::from(target.as_str()) {
                return Err(format!("{said:?}: {verb} names {named}"));
            }
            match verb {
                "vote_commit" => {
                    if before.iter().any(|(id, _)| *id == target) {
                        return Err(format!("{target}: a second commit while its ballot is held"));
                    }
                    if !commits.insert(target.clone()) {
                        return Err(format!("{target}: committed twice"));
                    }
                    let Some((_, ballot)) = after.iter().find(|(id, _)| *id == target) else {
                        return Err(format!("{target}: a commit without its ballot"));
                    };
                    let hash = commit_hash(&ballot.choice, &ballot.nonce, DID).ok_or("a ballot that cannot be hashed")?;
                    if meta["commit_hash"] != hash {
                        return Err(format!("{target}: the commit is not of the saved ballot"));
                    }
                    let file: J = std::fs::read_to_string(dir.join("ballots.json")).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default();
                    if file[&target]["nonce"] != ballot.nonce.as_str() {
                        return Err(format!("{target}: queued before its ballot was on disk"));
                    }
                    seen.commits += 1;
                }
                "join_group" => {
                    if !asked.insert(target) {
                        return Err("a Group asked twice".into());
                    }
                    seen.joins += 1;
                }
                "direct_message" => seen.messages += 1,
                _ => seen.lore += 1,
            }
        }
    }
    if let Some((id, _)) = after.iter().find(|(id, b)| !before.iter().any(|(i, old)| i == id && old == b) && !(matches!(said, Said::Vote(p, _) if *id == format!("p{p}")))) {
        return Err(format!("{id}: a ballot appeared or changed without a vote for it"));
    }
    Ok(())
}

#[test]
fn p_social_04_05_06_one_cycle_one_act_and_one_commit_a_ballot() {
    noesis_brain_server::stage0_policy::hold_open_for_tests();
    let rt = tokio::runtime::Builder::new_multi_thread().worker_threads(2).enable_all().build().unwrap();
    let total = Mutex::new(Seen::default());
    let said = prop_oneof![
        6 => (0..PROPOSALS, prop::bool::weighted(0.85)).prop_map(|(p, good)| Said::Vote(p, good)),
        4 => (0..GROUPS + 1).prop_map(Said::Join),
        3 => (0..NOUS.len()).prop_map(Said::Message),
        1 => (0u8..3).prop_map(Said::Lore),
        1 => Just(Said::Nothing),
        1 => Just(Said::Garbage),
    ];
    let op = prop_oneof![
        8 => prop::sample::select(vec![1i64, 10, 60, 60, 60, 130]).prop_map(Op::Tick),
        8 => said.prop_map(Op::Answers),
        1 => (0..PROPOSALS).prop_map(Op::Closes),
        1 => (0..NOUS.len(), 0u8..4).prop_map(|(n, b)| Op::Tie(n, b)),
        1 => Just(Op::GridRestart),
        1 => Just(Op::BrainRestart),
    ];
    runner("P-SOCIAL-04/05/06")
        .run(&prop::collection::vec(op, 1..28), |ops| {
            let tmp = tempfile::tempdir().unwrap();
            let outcome: Result<Seen, String> = rt.block_on(async {
                let world = Arc::new(Mutex::new(World::default()));
                let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
                let url = format!("http://{}", listener.local_addr().unwrap());
                let app = axum::Router::new().fallback(serve).with_state(world.clone());
                let server = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
                let mut brain = open(tmp.path(), &url);
                let mut seen = Seen::default();
                let (mut asked, mut commits) = (HashSet::new(), HashSet::new());
                let mut tick = 0i64;
                for op in ops.iter().copied() {
                    match op {
                        Op::Tick(by) => {
                            tick += by;
                            let busy = brain.social_inflight.load(Ordering::SeqCst);
                            let due = tick - brain.lock_mind().last_social_tick >= SOCIAL_EVERY;
                            let cycles = world.lock().unwrap().cycles;
                            let held = brain.ballots().len();
                            brain.tick(tick).await;
                            if busy {
                                seen.held_ticks += 1;
                                // time for a second cycle, or a reveal, to show itself
                                tokio::time::sleep(Duration::from_millis(5)).await;
                            } else {
                                quiet(&brain, &world).await?;
                                if world.lock().unwrap().held.is_empty() {
                                    brain.settle().await;
                                } else {
                                    tokio::time::sleep(Duration::from_millis(5)).await;
                                }
                            }
                            seen.revealed += u64::from(brain.ballots().len() < held);
                            let started = world.lock().unwrap().cycles - cycles;
                            if started != u64::from(!busy && due) {
                                return Err(format!("tick {tick}: {started} cycles started (busy {busy}, due {due})"));
                            }
                            // what this cycle offers, judged while it waits for the model
                            let w = world.lock().unwrap();
                            if let Some((prompt, _)) = w.held.front().filter(|_| started == 1) {
                                let held = brain.ballots();
                                for id in offered(prompt, "Open proposals", " (") {
                                    if held.iter().any(|(h, _)| *h == id) {
                                        return Err(format!("{id} offered though its ballot is held"));
                                    }
                                }
                                if let Some(again) = offered(prompt, "Groups you could join", " — ").iter().find(|g| asked.contains(*g)) {
                                    return Err(format!("{again} offered again"));
                                }
                                for peer in offered(prompt, "Peers you trust", "\n") {
                                    let n = NOUS.iter().position(|d| *d == peer).ok_or("a stranger offered")?;
                                    if n == 0 || w.ties[n] > 1 {
                                        return Err(format!("{peer} offered with no hot or warm tie"));
                                    }
                                }
                            }
                        }
                        Op::Answers(said) => answer(&brain, &world, tmp.path(), said, &mut asked, &mut commits, &mut seen).await?,
                        Op::Closes(p) => {
                            let mut w = world.lock().unwrap();
                            w.proposals[p] = (w.proposals[p] + 1).min(2);
                        }
                        Op::Tie(n, bucket) => world.lock().unwrap().ties[n] = bucket,
                        Op::GridRestart => {
                            seen.grid_restarts_in_flight += u64::from(brain.social_inflight.load(Ordering::SeqCst));
                            tick = 0;
                            brain.reset_tick_markers();
                        }
                        Op::BrainRestart => {
                            answer(&brain, &world, tmp.path(), Said::Garbage, &mut asked, &mut commits, &mut seen).await?;
                            brain.settle().await;
                            let held = brain.ballots();
                            brain = open(tmp.path(), &url);
                            if brain.ballots() != held {
                                return Err("a restart changed the ballots".into());
                            }
                            seen.brain_restarts_with_ballots += u64::from(!held.is_empty());
                            asked.clear();
                            tick = 0;
                        }
                    }
                }
                answer(&brain, &world, tmp.path(), Said::Garbage, &mut asked, &mut commits, &mut seen).await?;
                brain.settle().await;
                server.abort();
                Ok(seen)
            });
            let seen = outcome.map_err(TestCaseError::fail)?;
            let mut n = total.lock().unwrap();
            n.commits += seen.commits;
            n.votes_not_offered += seen.votes_not_offered;
            n.joins += seen.joins;
            n.joins_not_offered += seen.joins_not_offered;
            n.messages += seen.messages;
            n.messages_not_offered += seen.messages_not_offered;
            n.lore += seen.lore;
            n.held_ticks += seen.held_ticks;
            n.grid_restarts_in_flight += seen.grid_restarts_in_flight;
            n.brain_restarts_with_ballots += seen.brain_restarts_with_ballots;
            n.revealed += seen.revealed;
            Ok(())
        })
        .unwrap();
    let n = total.lock().unwrap();
    eprintln!("{n:?}");
    assert!(
        n.commits > 0 && n.votes_not_offered > 0 && n.joins > 0 && n.joins_not_offered > 0 && n.messages > 0
            && n.messages_not_offered > 0 && n.lore > 0 && n.held_ticks > 0 && n.grid_restarts_in_flight > 0
            && n.brain_restarts_with_ballots > 0 && n.revealed > 0
    );
}
