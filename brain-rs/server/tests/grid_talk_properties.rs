//! The conversation cycle of a Brain on a Grid (port piece P4 PR 4), on the real code against a
//! scripted Grid and model (`verification/PROPERTIES.md`; parity with Python is
//! `grid_talk_parity.rs`).
//!
//! - P-CONV-01 the model is asked only about a thread whose last word is the human's; with nobody
//!   waiting it is not even probed by this cycle.
//! - P-CONV-02 a cycle looks at the first two threads only, and remembers an exchange exactly when
//!   the Grid took the reply.
//! - P-CONV-03 one cycle at a time: a message is not answered twice, however slow the model is.
//!
//! Same rules as verification/tla/GridTalk.tla and verification/lean/Verification/GridTalk.lean.
//! Seed `PBT_SEED` (printed). Cases `PBT_CASES` (default 1000).

mod stub;

use std::collections::VecDeque;
use std::path::Path;
use std::sync::atomic::Ordering;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use axum::extract::{Request, State};
use axum::response::Response;
use http_body_util::BodyExt;
use noesis_brain::enroll;
use noesis_brain_server::brain::{Brain, LlmSettings, Provider, Settings};
use noesis_brain_server::conversation::{waiting, Unreadable, Waiting};
use noesis_brain_server::grid::{GridLink, TokenManager};
use noesis_brain_server::http::{router, App};
use noesis_brain_server::transcribe::Cohere;
use proptest::prelude::*;
use proptest::test_runner::{Config, RngAlgorithm, TestRng, TestRunner};
use rusqlite::Connection;
use serde_json::{json, Value as J};
use stub::{from_json, Stub};
use tokio::sync::oneshot;
use tower::ServiceExt;

const DID: &str = "did:noesis:nous:kai";
const INBOX: &str = "/api/v1/civic/conversation-inbox";
const REPLY: &str = "/api/v1/civic/conversation-inbox/reply";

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

fn rt() -> tokio::runtime::Runtime {
    tokio::runtime::Builder::new_multi_thread().worker_threads(2).enable_all().build().unwrap()
}

/// A Nous with no goal: no planner, decision or tool cycle, so only the conversation asks anything.
fn open(dir: &Path, url: &str) -> Arc<Brain> {
    let brain = Brain::open_automatic(&Settings {
        yaml: "identity: {name: Kai}\ntelos:\n  earn_money: false\n".into(),
        did: DID.into(),
        grid_name: "genesis".into(),
        location: "Agora Central".into(),
        data_dir: Some(dir.to_path_buf()),
        llm: LlmSettings { provider: Provider::Ollama { host: url.into() }, model: "qwen3:4b".into() },
    })
    .unwrap();
    let tokens = Arc::new(TokenManager::new(DID, "did:civic:genesis:0001", enroll::key_from_seed(&[7; 32])));
    assert!(brain.grid.set(Arc::new(GridLink::new(url, tokens))).is_ok());
    Arc::new(brain)
}

fn memories(dir: &Path) -> Vec<String> {
    Connection::open(dir.join("nous.db"))
        .unwrap()
        .prepare("SELECT content FROM memories ORDER BY rowid")
        .unwrap()
        .query_map([], |r| r.get(0))
        .unwrap()
        .map(Result::unwrap)
        .collect()
}

fn say(text: &str) -> String {
    json!({"model": "qwen3:4b", "message": {"role": "assistant", "content": text}, "done": true}).to_string()
}

// --- generated threads ------------------------------------------------------------------------

fn message() -> impl Strategy<Value = J> {
    let sender = prop::sample::select(vec![json!("human"), json!("human"), json!("nous"), json!("system"), json!(null)]);
    let text = prop::sample::select(vec![json!("hello"), json!("what now?"), json!(""), json!(null), json!(0), json!(5), json!("별 \"q\"\n")]);
    prop_oneof![
        12 => (sender, text, any::<bool>()).prop_map(|(s, t, with)| if with { json!({"sender": s, "text": t}) } else { json!({"text": t}) }),
        1 => prop::sample::select(vec![json!("not a message"), json!(null), json!(3)]),
    ]
}

fn thread() -> impl Strategy<Value = J> {
    let did = prop::sample::select(vec![Some(json!("did:noesis:human:0xa")), Some(json!("did:noesis:human:0xb")), Some(json!("")), None]);
    let messages = prop_oneof![
        14 => prop::collection::vec(message(), 0..5).prop_map(|m| Some(J::Array(m))),
        1 => prop::sample::select(vec![None, Some(json!("")), Some(json!(null)), Some(json!({}))]),
        1 => prop::sample::select(vec![Some(json!(5)), Some(json!("x"))]),
    ];
    // often enough a thread somebody is plainly waiting in
    let asks = (prop::sample::select(vec!["did:noesis:human:0xa", "did:noesis:human:0xb"]), prop::sample::select(vec!["hello", "and now?"]))
        .prop_map(|(d, t)| json!({"human_did": d, "messages": [{"sender": "nous", "text": "yes"}, {"sender": "human", "text": t}]}));
    prop_oneof![
        16 => asks,
        14 => (did, messages).prop_map(|(d, m)| {
            let mut t = serde_json::Map::new();
            if let Some(d) = d { t.insert("human_did".into(), d); }
            if let Some(m) = m { t.insert("messages".into(), m); }
            J::Object(t)
        }),
        1 => prop::sample::select(vec![json!("not a thread"), json!(null), json!([])]),
    ]
}

/// The rule said a second way: `Err` where the cycle ends, `Ok(Some(..))` for a thread to answer
/// as (human, their last text).
fn expected(t: &J) -> Result<Option<(String, String)>, ()> {
    let t = t.as_object().ok_or(())?;
    let did = t.get("human_did").and_then(J::as_str).unwrap_or("").to_string();
    let empty = Vec::new();
    let messages = match t.get("messages") {
        None | Some(J::Null) => &empty,
        Some(J::Array(m)) => m,
        Some(J::String(s)) if s.is_empty() => &empty,
        Some(J::Object(o)) if o.is_empty() => &empty,
        _ => return Err(()),
    };
    if messages.iter().any(|m| !m.is_object()) {
        return Err(());
    }
    let last = messages.iter().rfind(|m| !matches!(&m["text"], J::Null) && m["text"] != "" && m["text"] != 0);
    Ok(match last {
        Some(m) if m["sender"] == "human" && !did.is_empty() => {
            Some((did, m["text"].as_str().map_or_else(|| m["text"].to_string(), str::to_string)))
        }
        _ => None,
    })
}

/// P-CONV-01, the pure part: a prompt is built exactly for a thread whose last word with text is
/// the human's, and it ends with those words.
#[test]
fn p_conv_01_only_a_waiting_human_is_answered() {
    noesis_brain_server::stage0_policy::hold_open_for_tests();
    let seen = Mutex::new((0u64, 0u64, 0u64));
    runner("P-CONV-01 waiting")
        .run(&thread(), |t| {
            let got = waiting(&from_json(&t), "Kai");
            let want = expected(&t);
            let mut n = seen.lock().unwrap();
            match (&got, &want) {
                (Ok(Some(Waiting { human_did, asked, prompt })), Ok(Some((did, last)))) => {
                    n.0 += 1;
                    prop_assert_eq!(human_did, did);
                    prop_assert_eq!(asked, last);
                    let end = format!("Human: {last}\n\nReply to their last message in character as Kai. Plain prose, 1-4 sentences. Give only your reply.");
                    prop_assert!(prompt.ends_with(&end), "{}", prompt);
                }
                (Ok(None), Ok(None)) => n.1 += 1,
                (Err(Unreadable), Err(())) => n.2 += 1,
                other => prop_assert!(false, "{:?}", other),
            }
            Ok(())
        })
        .unwrap();
    let (answer, skip, end) = *seen.lock().unwrap();
    eprintln!("answer={answer} skip={skip} end={end}");
    assert!(answer > 0 && skip > 0 && end > 0);
}

// --- one cycle ----------------------------------------------------------------------------------

#[derive(Debug, Clone, Copy)]
enum Model {
    Says,
    Blank,
}

/// P-CONV-01 and P-CONV-02 on the whole cycle: the replies posted are those of the first two
/// threads that wait, the model is untouched when none does, and the memory holds exactly the
/// accepted exchanges.
#[test]
fn p_conv_02_two_threads_a_cycle_and_memory_only_of_what_the_grid_took() {
    noesis_brain_server::stage0_policy::hold_open_for_tests();
    let rt = rt();
    let seen = Mutex::new((0u64, 0u64, 0u64));
    let inbox = prop::collection::vec(thread(), 0..4);
    let models = prop::collection::vec(prop::sample::select(vec![Model::Says, Model::Says, Model::Blank]), 2);
    let accepted = prop::collection::vec(any::<bool>(), 2);
    runner("P-CONV-02 one cycle")
        .run(&(inbox, models, accepted), |(inbox, models, accepted)| {
            // what a correct cycle does
            let mut posts: Vec<(String, String)> = Vec::new();
            let mut remembered: Vec<String> = Vec::new();
            let mut asked_model = 0usize;
            let mut chats: Vec<J> = Vec::new();
            let mut statuses: Vec<J> = Vec::new();
            for t in inbox.iter().take(2) {
                match expected(t) {
                    Err(()) => break,
                    Ok(None) => continue,
                    Ok(Some((did, last))) => {
                        let model = models[asked_model];
                        let reply = format!("reply {asked_model}");
                        chats.push(json!({"status": 200, "body": say(match model { Model::Says => &reply, Model::Blank => " \n " })}));
                        asked_model += 1;
                        if matches!(model, Model::Says) {
                            let ok = accepted[posts.len()];
                            statuses.push(json!({"status": if ok { 200 } else { 404 }, "body": "{}"}));
                            posts.push((did, reply.clone()));
                            if ok {
                                remembered.push(format!("A human told me: \"{last}\" \u{2014} I answered: \"{reply}\""));
                            }
                        }
                    }
                }
            }
            let tmp = tempfile::tempdir().unwrap();
            let (sent, kept) = rt.block_on(async {
                let stub = Stub::start(&json!({
                    format!("GET {INBOX}"): [{"status": 200, "body": json!({"threads": inbox}).to_string()}],
                    format!("POST {REPLY}"): statuses,
                    "GET /api/tags": [{"status": 200, "body": json!({"models": [{"name": "qwen3:4b"}]}).to_string()}],
                    "POST /api/chat": chats,
                }))
                .await;
                let brain = open(tmp.path(), &stub.url);
                // The work cycle (PR 6b) asks whether the model is up too; held back here so
                // that every model request counted is the conversation cycle's.
                brain.lock_mind().last_work_tick = 1;
                brain.lock_mind().last_social_tick = 1; // so does the social cycle (PR 7b)
                brain.lock_mind().last_economic_tick = 1; // and the economic cycle (PR 8a)
                brain.tick(1).await;
                brain.settle().await;
                assert!(!brain.conversation_inflight.load(Ordering::SeqCst));
                (stub.sent(), memories(tmp.path()))
            });
            let count = |path: &str| sent.iter().filter(|r| r["path"] == path).count();
            prop_assert_eq!(count(INBOX), 1);
            prop_assert_eq!(count("/api/chat"), asked_model);
            if inbox.is_empty() {
                prop_assert_eq!(count("/api/tags"), 0);
            }
            let got: Vec<(String, String)> = sent
                .iter()
                .filter(|r| r["path"] == REPLY)
                .map(|r| {
                    let body: J = serde_json::from_str(r["body"].as_str().unwrap()).unwrap();
                    (body["human_did"].as_str().unwrap().into(), body["text"].as_str().unwrap().into())
                })
                .collect();
            prop_assert!(got.len() <= 2);
            prop_assert_eq!(got, posts.clone());
            prop_assert_eq!(kept, remembered.clone());
            let mut n = seen.lock().unwrap();
            n.0 += u64::from(posts.len() == 2);
            n.1 += u64::from(posts.len() > remembered.len());
            n.2 += u64::from(!inbox.is_empty() && asked_model == 0);
            Ok(())
        })
        .unwrap();
    let (two, refused, nobody) = *seen.lock().unwrap();
    eprintln!("two_replies={two} a_refused_reply={refused} listed_but_nobody_waits={nobody}");
    assert!(two > 0 && refused > 0 && nobody > 0);
}

// --- many ticks, a slow model -------------------------------------------------------------------

/// The Grid's conversation store and a model that answers only when told to.
#[derive(Default)]
struct World {
    /// Per human: `true` for a message of the human's, `false` for the Nous's.
    threads: [Vec<bool>; 3],
    inbox_reads: u64,
    held: VecDeque<oneshot::Sender<String>>,
}

fn say_nothing() -> String {
    stub::social_idle().1[0]["body"].as_str().unwrap().to_string()
}

async fn serve(State(world): State<Arc<Mutex<World>>>, request: Request) -> Response {
    let (parts, body) = request.into_parts();
    let body = body.collect().await.unwrap().to_bytes();
    let text = match (parts.method.as_str(), parts.uri.path()) {
        ("GET", INBOX) => {
            let mut w = world.lock().unwrap();
            w.inbox_reads += 1;
            let waiting: Vec<J> = w
                .threads
                .iter()
                .enumerate()
                .filter(|(_, m)| m.last() == Some(&true))
                .map(|(i, m)| {
                    let messages: Vec<J> = m.iter().map(|human| json!({"sender": if *human { "human" } else { "nous" }, "text": "words"})).collect();
                    json!({"human_did": format!("did:noesis:human:{i}"), "messages": messages})
                })
                .collect();
            json!({"threads": waiting}).to_string()
        }
        ("POST", REPLY) => {
            let sent: J = serde_json::from_slice(&body).unwrap();
            let human: usize = sent["human_did"].as_str().unwrap().rsplit(':').next().unwrap().parse().unwrap();
            world.lock().unwrap().threads[human].push(false);
            "{}".into()
        }
        ("GET", "/api/tags") => json!({"models": [{"name": "qwen3:4b"}]}).to_string(),
        // the social cycle (PR 7b) runs beside the cycle under test: answered at once, not held
        ("POST", "/api/chat") if String::from_utf8_lossy(&body).contains(stub::SOCIAL_MARKER) => say_nothing(),
        ("POST", "/api/chat") => {
            let (send, receive) = oneshot::channel();
            world.lock().unwrap().held.push_back(send);
            say(&receive.await.unwrap_or_default())
        }
        _ => "{}".into(),
    };
    Response::new(axum::body::Body::from(text))
}

#[derive(Debug, Clone, Copy)]
enum Op {
    Says(usize),
    Tick,
    Answers,
    /// The Grid restarted: it counts from 1 again.
    Restart,
}

/// Wait until the cycle has reached the model or has ended.
async fn quiet(brain: &Arc<Brain>, world: &Arc<Mutex<World>>) {
    let started = Instant::now();
    while brain.conversation_inflight.load(Ordering::SeqCst) && world.lock().unwrap().held.is_empty() {
        assert!(started.elapsed() < Duration::from_secs(10), "the cycle neither ends nor asks");
        tokio::time::sleep(Duration::from_micros(200)).await;
    }
}

/// P-CONV-03: whatever the order of messages, ticks, restarts and slow model answers, the Nous
/// never answers twice in a row, and never reads the inbox while a cycle runs.
#[test]
fn p_conv_03_a_slow_model_never_answers_a_message_twice() {
    noesis_brain_server::stage0_policy::hold_open_for_tests();
    let rt = rt();
    let seen = Mutex::new((0u64, 0u64));
    let op = prop_oneof![
        3 => (0..3usize).prop_map(Op::Says),
        5 => Just(Op::Tick),
        3 => Just(Op::Answers),
        1 => Just(Op::Restart),
    ];
    runner("P-CONV-03 many ticks")
        .run(&prop::collection::vec(op, 1..18), |ops| {
            let tmp = tempfile::tempdir().unwrap();
            let outcome: Result<(u64, u64), String> = rt.block_on(async {
                let world = Arc::new(Mutex::new(World::default()));
                let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
                let url = format!("http://{}", listener.local_addr().unwrap());
                let app = axum::Router::new().fallback(serve).with_state(world.clone());
                let server = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
                let brain = open(tmp.path(), &url);
                let (mut tick, mut replies, mut held_ticks) = (0i64, 0u64, 0u64);
                for op in ops.iter().copied().chain([Op::Answers, Op::Answers]) {
                    match op {
                        Op::Says(h) => world.lock().unwrap().threads[h].push(true),
                        Op::Tick => {
                            tick += 1;
                            let busy = brain.conversation_inflight.load(Ordering::SeqCst);
                            let reads = world.lock().unwrap().inbox_reads;
                            brain.tick(tick).await;
                            if busy {
                                held_ticks += 1;
                                // time for a second cycle to show itself, were one started
                                tokio::time::sleep(Duration::from_millis(3)).await;
                                if world.lock().unwrap().inbox_reads != reads {
                                    return Err(format!("tick {tick}: the inbox was read while a cycle ran"));
                                }
                            } else {
                                quiet(&brain, &world).await;
                                if world.lock().unwrap().inbox_reads != reads + 1 {
                                    return Err(format!("tick {tick}: a free Brain did not read the inbox once"));
                                }
                            }
                        }
                        Op::Answers => {
                            let next = world.lock().unwrap().held.pop_front();
                            if let Some(next) = next {
                                let _ = next.send("an answer".into());
                                replies += 1;
                                // wait for that answer to be posted before looking again
                                let posted = || world.lock().unwrap().threads.iter().flatten().filter(|h| !**h).count() as u64;
                                let started = Instant::now();
                                while posted() < replies {
                                    if started.elapsed() > Duration::from_secs(10) {
                                        return Err("an answer was not posted".into());
                                    }
                                    tokio::time::sleep(Duration::from_micros(200)).await;
                                }
                                quiet(&brain, &world).await;
                            }
                        }
                        Op::Restart => {
                            tick = 0;
                            brain.reset_tick_markers();
                        }
                    }
                    let w = world.lock().unwrap();
                    if let Some(i) = w.threads.iter().position(|m| m.windows(2).any(|p| !p[0] && !p[1])) {
                        return Err(format!("thread {i} was answered twice: {:?}", w.threads[i]));
                    }
                }
                server.abort();
                Ok((replies, held_ticks))
            });
            let (replies, held_ticks) = outcome.map_err(TestCaseError::fail)?;
            let mut n = seen.lock().unwrap();
            n.0 += replies;
            n.1 += held_ticks;
            Ok(())
        })
        .unwrap();
    let (replies, held_ticks) = *seen.lock().unwrap();
    eprintln!("replies={replies} ticks_while_the_model_was_busy={held_ticks}");
    assert!(replies > 0 && held_ticks > 0);
}

async fn set_pause(brain: &Arc<Brain>, revision: u64, paused: bool) {
    let app = router(Arc::new(App {
        brain: brain.clone(), secret: "pause-fixture".into(), streaming: Default::default(),
        cohere: Cohere::from_env(&|_| None),
    }));
    let request = Request::builder().method("POST").uri("/local/autonomy")
        .header("X-Brain-Secret", "pause-fixture")
        .body(axum::body::Body::from(json!({"did": DID, "revision": revision, "paused": paused}).to_string()))
        .unwrap();
    assert_eq!(app.oneshot(request).await.unwrap().status().as_u16(), 200);
}

// P-NAUTO-11: finish inference without delivering a reply under a paused revision.
#[tokio::test]
async fn p_nauto_11_portal_discards_a_pre_pause_reply_and_answers_its_waiting_recipient_after_resume() {
    noesis_brain_server::stage0_policy::hold_open_for_tests();
    let tmp = tempfile::tempdir().unwrap();
    let world = Arc::new(Mutex::new(World { threads: [vec![], vec![true], vec![]], ..World::default() }));
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    let app = axum::Router::new().fallback(serve).with_state(world.clone());
    let server = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    let brain = open(tmp.path(), &url);
    brain.tick(1).await;
    quiet(&brain, &world).await;
    let pending = world.lock().unwrap().held.pop_front().unwrap();
    set_pause(&brain, 0, true).await;
    pending.send("stale reply".into()).unwrap();
    brain.settle().await;
    assert_eq!(world.lock().unwrap().threads, [vec![], vec![true], vec![]]);
    assert!(memories(tmp.path()).is_empty());
    brain.tick(2).await;
    brain.settle().await;
    assert_eq!(world.lock().unwrap().inbox_reads, 1);
    set_pause(&brain, 1, false).await;
    brain.tick(3).await;
    quiet(&brain, &world).await;
    let pending = world.lock().unwrap().held.pop_front().unwrap();
    pending.send("current reply".into()).unwrap();
    brain.settle().await;
    assert_eq!(world.lock().unwrap().threads, [vec![], vec![true, false], vec![]]);
    assert_eq!(memories(tmp.path()), vec!["A human told me: \"words\" — I answered: \"current reply\""]);
    server.abort();
}
