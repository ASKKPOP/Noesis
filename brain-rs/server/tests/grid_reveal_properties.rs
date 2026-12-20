//! The reveal cycle of a Brain on a Grid (port piece P4 PR 7a), on the real code against a scripted
//! Grid (`verification/PROPERTIES.md`; parity with Python is `grid_reveal_parity.rs`).
//!
//! - P-VOTE-05 only a held ballot is revealed, as it was saved, and only while its proposal is
//!   listed `reveal`, with a valid nonce (P-GOALNONCE-01); it is kept until the Grid has it or a list that was read no longer holds its
//!   proposal; it survives a Brain restart and a Grid restart; the file is its owner's alone.
//!
//! Same rules as verification/tla/Vote.tla and verification/lean/Verification/Vote.lean.
//! Seed `PBT_SEED` (printed). Cases `PBT_CASES` (default 1000).

mod stub;

use std::collections::BTreeMap;
use std::os::unix::fs::PermissionsExt;
use std::path::Path;
use std::sync::{Arc, Mutex};

use axum::extract::{Request, State};
use axum::response::Response;
use http_body_util::BodyExt;
use noesis_brain::enroll;
use noesis_brain_server::brain::{Brain, LlmSettings, Provider, Settings};
use noesis_brain_server::grid::{GridLink, TokenManager};
use noesis_brain_server::reveal::{Ballot, REVEAL_EVERY};
use proptest::prelude::*;
use proptest::test_runner::{Config, RngAlgorithm, TestRng, TestRunner};
use serde_json::{json, Value as J};

const DID: &str = "did:noesis:nous:kai";
const PROPOSALS: &str = "/api/v1/governance/proposals";
/// Two valid route segments, including Unicode and a colon, and two unsafe ids that must stay
/// in the local ballot store while listed as reveal without reaching the authenticated endpoint.
const IDS: [&str; 4] = ["p1", "별:proposal", "a b/c?d=1&e#%2F", "...%2E"];
const SAFE_IDS: usize = 2;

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

#[derive(Default)]
struct World {
    /// What the proposals read answers.
    listed: (u16, String),
    /// What a reveal of each proposal answers.
    answer: [(u16, String, bool); 4],
    reads: u32,
    /// The reveals received: the raw path and the body.
    posts: Vec<(String, J)>,
    unsigned: u32,
}

async fn serve(State(world): State<Arc<Mutex<World>>>, request: Request) -> Response {
    let (parts, body) = request.into_parts();
    let body = body.collect().await.unwrap().to_bytes();
    let mut w = world.lock().unwrap();
    let signed = parts.headers.get("authorization").is_some_and(|v| v.to_str().unwrap_or("").starts_with("Bearer "));
    let (status, text) = match (parts.method.as_str(), parts.uri.path()) {
        ("GET", PROPOSALS) => {
            w.reads += 1;
            w.unsigned += u32::from(!signed);
            w.listed.clone()
        }
        ("POST", p) if p.starts_with(PROPOSALS) => {
            w.unsigned += u32::from(!signed);
            let (status, reply, _) = (0..IDS.len()).find(|i| p == raw_path(IDS[*i]))
                .map_or((599, "{}".to_string(), false), |i| w.answer[i].clone());
            w.posts.push((p.to_string(), serde_json::from_slice(&body).unwrap_or(J::Null)));
            (status, reply)
        }
        _ => (404, "{}".into()),
    };
    let mut response = Response::new(axum::body::Body::from(text));
    *response.status_mut() = axum::http::StatusCode::from_u16(status).unwrap();
    response
}

/// Python validates the segment first, then percent-encodes with colon allowed.
fn raw_path(id: &str) -> String {
    let quoted: String = id
        .bytes()
        .map(|b| if b.is_ascii_alphanumeric() || b"_.-~:".contains(&b) { (b as char).to_string() } else { format!("%{b:02X}") })
        .collect();
    format!("{PROPOSALS}/{quoted}/ballots/reveal")
}

#[derive(Debug, Clone, Copy, PartialEq)]
enum Listed {
    Absent,
    Open,
    Reveal,
    Tallied,
}

#[derive(Debug, Clone)]
enum Op {
    /// The clock moves on this many ticks; the Grid lists these and answers reveals so. `broken`
    /// is a list that cannot be read.
    Tick { by: i64, listed: [Listed; 4], answer: [(u16, String, bool); 4], broken: Option<u8> },
    GridRestart,
    BrainRestart,
}

fn ops() -> impl Strategy<Value = Vec<Op>> {
    let listed = prop::sample::select(vec![Listed::Absent, Listed::Open, Listed::Reveal, Listed::Reveal, Listed::Tallied]);
    let answer = prop::sample::select(vec![
        (200u16, "{}", true), (201, "{}", true), (204, "", true),
        (409, r#"{"error":"already_revealed"}"#, true),
        (409, r#"{"error":"civic_did_frozen"}"#, false), (409, "{}", false),
        (409, "not JSON", false),
        (409, r#"{"error":"already_revealed","error":"already_revealed"}"#, false),
        (302, "{}", false), (400, "{}", false), (404, "{}", false), (500, "{}", false),
    ]).prop_map(|(status, body, accepted)| (status, body.to_string(), accepted));
    let tick = (
        prop::sample::select(vec![1i64, 9, 10, 10, 25]),
        prop::array::uniform4(listed),
        prop::array::uniform4(answer),
        prop::option::weighted(0.25, 0u8..4),
    )
        .prop_map(|(by, listed, answer, broken)| Op::Tick { by, listed, answer, broken });
    let op = prop_oneof![8 => tick, 1 => Just(Op::GridRestart), 1 => Just(Op::BrainRestart)];
    prop::collection::vec(op, 1..12)
}

fn held() -> impl Strategy<Value = BTreeMap<usize, (String, String)>> {
    let nonce = prop_oneof![
        3 => "[0-9a-f]{32}",
        1 => Just(String::new()),
        2 => "[0-9a-fA-F\"\\\\ 별]{0,40}",
    ];
    let ballot = (prop::sample::select(vec!["yes", "no", "abstain"]).prop_map(String::from), nonce);
    prop::collection::btree_map(0..IDS.len(), ballot, 0..=IDS.len())
}

/// One link, so one HTTP client, for every case: a client a case would use up the machine's
/// ephemeral ports and fail the run for want of a connection.
fn link(url: &str) -> Arc<GridLink> {
    let tokens = Arc::new(TokenManager::new(DID, "did:civic:genesis:0001", enroll::key_from_seed(&[7; 32])));
    Arc::new(GridLink::new(url, tokens))
}

/// The model is a closed port: revealing needs none.
fn open(dir: &Path, link: &Arc<GridLink>) -> Arc<Brain> {
    let brain = Brain::open(&Settings {
        yaml: "identity: {name: Kai}\ntelos:\n  earn_money: false\n".into(),
        did: DID.into(),
        grid_name: "genesis".into(),
        location: "Agora Central".into(),
        data_dir: Some(dir.to_path_buf()),
        llm: LlmSettings { provider: Provider::Ollama { host: "http://127.0.0.1:9".into() }, model: "qwen3:4b".into() },
    })
    .unwrap();
    assert!(brain.grid.set(link.clone()).is_ok());
    Arc::new(brain)
}

fn saved(dir: &Path) -> BTreeMap<String, (String, String)> {
    let text = std::fs::read_to_string(dir.join("ballots.json")).unwrap_or_else(|_| "{}".into());
    let J::Object(entries) = serde_json::from_str(&text).unwrap() else { panic!("not an object: {text}") };
    entries
        .into_iter()
        .map(|(id, b)| (id, (b["choice"].as_str().unwrap().into(), b["nonce"].as_str().unwrap().into())))
        .collect()
}

#[derive(Default, Debug)]
struct Seen {
    revealed: u32,
    refused: u32,
    duplicate_ack: u32,
    other_conflict: u32,
    unsafe_ids: u32,
    invalid_nonces: u32,
    gone: u32,
    unreadable: u32,
    not_due: u32,
    grid_restarts: u32,
    brain_restarts: u32,
}

#[test]
fn p_vote_05_a_ballot_is_revealed_as_saved_and_kept_until_the_grid_has_it() {
    let rt = tokio::runtime::Builder::new_multi_thread().worker_threads(2).enable_all().build().unwrap();
    let world = Arc::new(Mutex::new(World::default()));
    let url = rt.block_on(async {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let app = axum::Router::new().fallback(serve).with_state(world.clone());
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        url
    });
    let link = link(&url);
    let total = Mutex::new(Seen::default());
    let exercise =
        |(start, ops): (BTreeMap<usize, (String, String)>, Vec<Op>)| {
            let tmp = tempfile::tempdir().unwrap();
            let dir = tmp.path();
            // the ballots the Nous committed, as the Python Brain wrote them
            let mut expect: BTreeMap<String, (String, String)> = start.iter().map(|(i, b)| (IDS[*i].to_string(), b.clone())).collect();
            let file: serde_json::Map<String, J> =
                expect.iter().map(|(id, (c, n))| (id.clone(), json!({"choice": c, "nonce": n}))).collect();
            std::fs::write(dir.join("ballots.json"), J::Object(file).to_string()).unwrap();
            std::fs::set_permissions(dir.join("ballots.json"), std::fs::Permissions::from_mode(0o644)).unwrap();
            // a scratch file left behind by a stopped save
            std::fs::write(dir.join("ballots.json.tmp"), "half").unwrap();
            std::fs::set_permissions(dir.join("ballots.json.tmp"), std::fs::Permissions::from_mode(0o644)).unwrap();
            let outcome: Result<Seen, String> = rt.block_on(async {
                let mut seen = Seen::default();
                let mut brain = open(dir, &link);
                let mut tick = 0i64;
                let mut marker = -10_000i64;
                let mut written = false;
                for op in ops {
                    match op {
                        Op::GridRestart => {
                            seen.grid_restarts += 1;
                            tick = 0;
                            marker = -10_000;
                            brain.reset_tick_markers();
                        }
                        Op::BrainRestart => {
                            seen.brain_restarts += 1;
                            marker = -10_000;
                            brain = open(dir, &link);
                        }
                        Op::Tick { by, listed, answer, broken } => {
                            tick += by;
                            let rows: Vec<J> = (0..IDS.len())
                                .filter(|i| listed[*i] != Listed::Absent)
                                .map(|i| json!({"proposal_id": IDS[i], "status": match listed[i] {
                                    Listed::Open => "open", Listed::Reveal => "reveal", _ => "tallied" }}))
                                .collect();
                            let good = json!({"proposals": rows}).to_string();
                            let reads = {
                                let mut w = world.lock().unwrap();
                                w.listed = match broken {
                                    None => (200, good),
                                    Some(0) => (503, good),
                                    Some(1) => (200, "<html>".into()),
                                    Some(2) => (200, "{\"proposals\": null}".into()),
                                    Some(_) => (200, "[]".into()),
                                };
                                w.answer = answer.clone();
                                w.posts.clear();
                                w.reads
                            };
                            let due = !expect.is_empty() && tick - marker >= REVEAL_EVERY;
                            brain.tick(tick).await;
                            brain.settle().await;
                            let mut want_posts = Vec::new();
                            if due {
                                marker = tick;
                                // The complete Grid feed only contains open/reveal proposals.
                                // A tallied row is a malformed observation, even if another row is due.
                                if broken.is_some() || listed.contains(&Listed::Tallied) {
                                    seen.unreadable += 1;
                                } else {
                                    for i in 0..IDS.len() {
                                        let Some((choice, nonce)) = expect.get(IDS[i]).cloned() else { continue };
                                        let taken = answer[i].2;
                                        match listed[i] {
                                            Listed::Absent => {
                                                seen.gone += 1;
                                                expect.remove(IDS[i]);
                                                written = true;
                                            }
                                            Listed::Reveal if i >= SAFE_IDS => {
                                                seen.unsafe_ids += 1;
                                            }
                                            Listed::Reveal if nonce.len() != 32 || !nonce.bytes().all(|b| b"0123456789abcdef".contains(&b)) => {
                                                seen.invalid_nonces += 1;
                                            }
                                            Listed::Reveal => {
                                                want_posts.push((raw_path(IDS[i]), json!({"choice": choice, "nonce": nonce})));
                                                if answer[i].0 == 409 {
                                                    if taken { seen.duplicate_ack += 1; }
                                                    else { seen.other_conflict += 1; }
                                                }
                                                if taken {
                                                    seen.revealed += 1;
                                                    expect.remove(IDS[i]);
                                                    written = true;
                                                } else {
                                                    seen.refused += 1;
                                                }
                                            }
                                            _ => {}
                                        }
                                    }
                                }
                            } else {
                                seen.not_due += 1;
                            }
                            let w = world.lock().unwrap();
                            let mut posts = w.posts.clone();
                            posts.sort_by(|a, b| a.0.cmp(&b.0));
                            want_posts.sort_by(|a, b| a.0.cmp(&b.0));
                            if posts != want_posts {
                                return Err(format!("tick {tick}: posted {posts:?}, wanted {want_posts:?}"));
                            }
                            if w.reads - reads != u32::from(due) {
                                return Err(format!("tick {tick}: {} reads, due {due}", w.reads - reads));
                            }
                            if w.unsigned > 0 {
                                return Err("a request without the Nous's token".into());
                            }
                        }
                    }
                    let kept: BTreeMap<String, (String, String)> =
                        brain.ballots().into_iter().map(|(id, Ballot { choice, nonce })| (id, (choice, nonce))).collect();
                    if kept != expect {
                        return Err(format!("tick {tick}: holds {kept:?}, wanted {expect:?}"));
                    }
                    if saved(dir) != expect {
                        return Err(format!("tick {tick}: the file holds {:?}, wanted {expect:?}", saved(dir)));
                    }
                    let mode = std::fs::metadata(dir.join("ballots.json")).unwrap().permissions().mode() & 0o7777;
                    if written && mode != 0o600 {
                        return Err(format!("the ballot file has mode {mode:o}"));
                    }
                }
                Ok(seen)
            });
            let seen = outcome.map_err(TestCaseError::fail)?;
            let mut n = total.lock().unwrap();
            n.revealed += seen.revealed;
            n.refused += seen.refused;
            n.duplicate_ack += seen.duplicate_ack;
            n.other_conflict += seen.other_conflict;
            n.unsafe_ids += seen.unsafe_ids;
            n.invalid_nonces += seen.invalid_nonces;
            n.gone += seen.gone;
            n.unreadable += seen.unreadable;
            n.not_due += seen.not_due;
            n.grid_restarts += seen.grid_restarts;
            n.brain_restarts += seen.brain_restarts;
            Ok(())
        };
    // CI seed 1797756948084673019 shrank to an empty saved nonce in a live reveal window.
    // It must stay held without posting, even when the endpoint would acknowledge it.
    exercise((BTreeMap::from([(0, ("yes".into(), String::new()))]), vec![Op::Tick {
        by: 1,
        listed: [Listed::Reveal, Listed::Absent, Listed::Absent, Listed::Absent],
        answer: std::array::from_fn(|_| (200, "{}".into(), true)),
        broken: None,
    }])).unwrap();
    runner("P-VOTE-05 / P-GOALNONCE-01").run(&(held(), ops()), exercise).unwrap();
    let n = total.lock().unwrap();
    eprintln!("{n:?}");
    assert!(n.duplicate_ack > 0 && n.other_conflict > 0 && n.unsafe_ids > 0 && n.invalid_nonces > 0);
    assert!(n.revealed > 0 && n.refused > 0 && n.gone > 0 && n.unreadable > 0 && n.not_due > 0 && n.grid_restarts > 0 && n.brain_restarts > 0);
}
