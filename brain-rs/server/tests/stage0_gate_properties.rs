//! P-STAGE0GATE-05: this Brain never sends an act Stage 0 closes to a Nous, whatever menu its Grid offers, and
//! sends everything else unchanged. The gate stays closed in this file (`hold_open_for_tests` is never called).
//! `PBT_SEED` replays a run; `PBT_CASES` sets the cases per property.

use std::collections::BTreeSet;
use std::sync::atomic::Ordering;
use std::sync::atomic::AtomicI64;
use std::sync::{Arc, Mutex};

use axum::extract::{Request as Http, State};
use axum::response::Response;
use http_body_util::BodyExt;
use noesis_brain::enroll;
use noesis_brain::json::{self, Value};
use noesis_brain_server::brain::{Brain, LlmSettings, Provider, Settings};
use noesis_brain_server::grid::{GridLink, TokenManager};
use noesis_brain_server::grid_tools::{GridCaller, GridTools, Request};
use noesis_brain_server::hooks::BoxFuture;
use noesis_brain_server::queue::{post_actions, Outbox, WireQueue};
use noesis_brain_server::stage0_policy::{permitted, refuses, refuses_tool, refuses_verb};
use noesis_brain_server::tool_loop::ToolSet;
use proptest::prelude::*;
use proptest::test_runner::{Config, RngAlgorithm, TestRng, TestRunner};
use serde_json::{json, Value as J};

/// Written out from the approved report, not read from the table under test.
const BLOCKED: &str = "parcel_purchase parcel_build parcel_build_from_blueprint parcel_interior_extend parcel_entry_policy parcel_name \
parcel_bind_shop parcel_unbind_shop parcel_give_to_polis parcel_invite parcel_role_grant parcel_role_revoke board_post board_claim \
board_complete conversation_inbox_reply conversation_post approval_request act_speak act_direct_message act_set_visibility \
act_join_group act_leave_group community_found community_post community_decide community_dissolve library_contribute library_cite \
market_create_listing market_bid market_accept_bid market_reject_bid registry_register_business registry_type_b_sponsor \
treasury_donate portal_request_grid";
const CLOSED_VERBS: [&str; 12] = ["speak", "direct_message", "set_visibility", "join_group", "leave_group", "trade_request",
    "whisper_send", "skill_taught", "lore_contribute", "lore_cited", "lore_request", "lore_response"];
const OPEN_VERBS: [&str; 6] = ["move", "vote_commit", "vote_reveal", "propose", "tool_used", "noop"];

fn runner(name: &str, default: u32) -> TestRunner {
    let number = |key: &str| std::env::var(key).ok().and_then(|v| v.parse::<u64>().ok());
    let seed = number("PBT_SEED").unwrap_or(20_261_231);
    let cases = number("PBT_CASES").map_or(default, |n| (n as u32).min(default));
    eprintln!("[{name}] seed={seed} cases={cases}");
    let mut bytes = [0u8; 32];
    bytes[..8].copy_from_slice(&seed.to_le_bytes());
    TestRunner::new_with_rng(Config { cases, failure_persistence: None, ..Config::default() }, TestRng::from_seed(RngAlgorithm::ChaCha, &bytes))
}

fn policy() -> Vec<J> {
    serde_json::from_str(include_str!("../src/stage0_policy.generated.json")).unwrap()
}

fn value(j: &J) -> Value {
    json::parse(&j.to_string()).unwrap()
}

/// Records every request; answers as told.
struct Wire {
    seen: Mutex<Vec<(i64, Request)>>,
    status: AtomicI64,
}

impl Wire {
    fn new(status: i64) -> Arc<Wire> {
        Arc::new(Wire { seen: Mutex::default(), status: AtomicI64::new(status) })
    }
    fn answer(&self, status: i64) {
        self.status.store(status, std::sync::atomic::Ordering::SeqCst);
    }
    /// Every action that left the Brain, live or replayed: the Grid's answer, its verb and its number.
    fn actions(&self) -> Vec<(i64, String, u64)> {
        let mut out = Vec::new();
        for (status, r) in self.seen.lock().unwrap().iter() {
            let body: J = serde_json::from_str(&json::dumps_compact(r.body.as_ref().unwrap()).unwrap()).unwrap();
            let live = body["actions"].as_array().into_iter().flatten();
            for a in live.chain(body["events"].as_array().into_iter().flatten().map(|e| &e["payload"])) {
                out.push((*status, a["action_type"].as_str().unwrap().to_string(), a["metadata"]["n"].as_u64().unwrap()));
            }
        }
        out
    }
}

impl GridCaller for Wire {
    fn call(&self, request: Request) -> BoxFuture<Result<(i64, String), String>> {
        let status = self.status.load(std::sync::atomic::Ordering::SeqCst);
        self.seen.lock().unwrap().push((status, request));
        Box::pin(async move { if status == 0 { Err("down".into()) } else { Ok((status, "{}".into())) } })
    }
}

fn verb() -> impl Strategy<Value = &'static str> {
    prop::sample::select([CLOSED_VERBS.as_slice(), OPEN_VERBS.as_slice()].concat())
}

#[test]
fn the_table_is_the_reports() {
    let named: BTreeSet<&str> = BLOCKED.split_whitespace().collect();
    assert_eq!(named.len(), 37);
    let rows = policy();
    let closed: BTreeSet<&str> = rows.iter().filter(|r| r["classification"] == "blocked").map(|r| r["name"].as_str().unwrap()).collect();
    assert_eq!(closed, named);
    assert!(CLOSED_VERBS.iter().all(|v| refuses_verb(v)) && !OPEN_VERBS.iter().any(|v| refuses_verb(v)));
}

#[test]
fn p_stage0gate_05_any_menu_offers_and_sends_only_what_is_open() {
    let rows = policy();
    let rt = tokio::runtime::Builder::new_current_thread().build().unwrap();
    // A Grid older than the rule offers everything; a renamed tool still points at its route or verb.
    let pick = prop::collection::vec((0..rows.len(), any::<bool>()), 1..12);
    runner("P-STAGE0GATE-05 menu", 10_000)
        .run(&pick, |picks| {
            let mut tools = Vec::new();
            let mut open = Vec::new();
            for (n, (i, renamed)) in picks.iter().enumerate() {
                let row = &rows[*i];
                let (method, path) = row["route"].as_str().unwrap().split_once(' ').unwrap();
                let name = if *renamed { format!("tool_{n}") } else { row["name"].as_str().unwrap().to_string() };
                let mut tool = json!({"name": name, "kind": "act", "method": method, "path": path, "description": "d", "input_schema": row["inputSchema"]});
                if row["wireAction"].is_string() {
                    tool["wire_action"] = row["wireAction"].clone();
                }
                prop_assert_eq!(refuses_tool(&name, row["wireAction"].as_str(), method, path), row["classification"] == "blocked");
                if row["classification"] != "blocked" {
                    open.push(name.clone());
                }
                tools.push(tool);
            }
            let wire = Wire::new(200);
            let grid = GridTools::from_catalog(&value(&json!({"tools": tools, "refusals": {}})), wire.clone(), Arc::new(|| 1));
            prop_assert_eq!(grid.specs().into_iter().map(|s| s.name).collect::<Vec<_>>(), open.clone());
            for tool in &tools {
                let name = tool["name"].as_str().unwrap().to_string();
                if !open.contains(&name) {
                    prop_assert!(rt.block_on(grid.execute(name, Value::Object(vec![]))).is_err());
                }
            }
            prop_assert!(wire.seen.lock().unwrap().is_empty());
            Ok(())
        })
        .unwrap();
}

#[test]
fn p_stage0gate_05_a_request_is_refused_exactly_when_its_route_is_blocked() {
    let rows = policy();
    runner("P-STAGE0GATE-05 route", 10_000)
        .run(&(0..rows.len(), "[A-Za-z0-9:_-]{1,20}", prop::option::of("[a-z]{1,5}=[a-z]{1,5}")), |(i, id, query)| {
            let row = &rows[i];
            if row["wireAction"].is_string() {
                return Ok(());
            }
            let (method, route) = row["route"].as_str().unwrap().split_once(' ').unwrap();
            let mut path = route.split('/').map(|s| if s.starts_with(':') { id.as_str() } else { s }).collect::<Vec<_>>().join("/");
            if let Some(q) = query {
                path = format!("{path}?{q}");
            }
            prop_assert_eq!(refuses(method, &path, None), row["classification"] == "blocked", "{} {}", method, path);
            prop_assert!(!refuses("GET", &path, None));
            Ok(())
        })
        .unwrap();
    for path in ["/api/v1/civic/community-publisher/send", "/api/v1/portal/community-publisher", "/api/v1/civic/presence"] {
        assert!(!refuses("POST", path, None));
    }
}

#[test]
fn p_stage0gate_05_no_closed_act_leaves_live_or_from_an_old_queue() {
    let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
    let batches = prop::collection::vec((prop::collection::vec(verb(), 1..6), prop::sample::select(vec![200i64, 0, 503, 403])), 1..6);
    let old = prop::collection::vec(verb(), 0..8);
    runner("P-STAGE0GATE-05 wire", 10_000)
        .run(&(old, batches), |(old, batches)| {
            let dir = tempfile::tempdir().unwrap();
            let queue = WireQueue::open(&dir.path().join("queue.db")).unwrap();
            let action = |verb: &str, n: usize| value(&json!({"action_type": verb, "channel": "", "text": format!("PRIVATE {n}"), "metadata": {"n": n}}));
            let mut expected = BTreeSet::new(); // the open acts asked for, by number: each must reach the Grid
            for (n, v) in old.iter().enumerate() {
                queue.enqueue("did:noesis:nous:a", 0, v, &action(v, n)).unwrap(); // kept before the rule
                expected.extend(OPEN_VERBS.contains(v).then_some(n as u64));
            }
            let outbox = Outbox::new(queue, "did:noesis:nous:a");
            let wire = Wire::new(200);
            for (t, (verbs, status)) in batches.iter().enumerate() {
                wire.answer(*status);
                let actions: Vec<Value> = verbs.iter().enumerate().map(|(n, v)| action(v, 100 * (t + 1) + n)).collect();
                let open: Vec<u64> = (0u64..).zip(verbs).filter(|(_, v)| OPEN_VERBS.contains(v)).map(|(n, _)| 100 * (t as u64 + 1) + n).collect();
                prop_assert_eq!(permitted(actions.clone()).len(), open.len());
                rt.block_on(post_actions(&*wire, Some(&outbox), t as i64 + 1, actions));
                if *status != 403 {
                    expected.extend(open); // a 403 is final: said and dropped, as before
                }
            }
            // The Grid is back: everything still waiting goes, and nothing closed ever did.
            wire.answer(200);
            rt.block_on(post_actions(&*wire, Some(&outbox), 99, vec![action("noop", 9_999)]));
            expected.insert(9_999);
            let sent = wire.actions();
            prop_assert!(sent.iter().all(|(_, v, _)| OPEN_VERBS.contains(&v.as_str())), "{:?}", sent);
            let delivered: BTreeSet<u64> = sent.iter().filter(|(status, ..)| *status == 200).map(|(.., n)| *n).collect();
            prop_assert_eq!(delivered, expected);
            let before = wire.seen.lock().unwrap().len();
            rt.block_on(outbox.replay(&*wire));
            prop_assert_eq!(wire.seen.lock().unwrap().len(), before, "the queue is empty");
            Ok(())
        })
        .unwrap();
}

// --- a whole Brain on a Grid that offers every closed thing ---

const KAI: &str = "did:noesis:nous:kai";
const PEER: &str = "did:noesis:nous:ada";

#[derive(Default)]
struct Grid {
    vote_open: bool,
    said: String,
    /// "METHOD /path" of every write but the action wire, and every verb on the wire.
    writes: Vec<String>,
    verbs: Vec<String>,
    prompts: Vec<String>,
}

async fn serve(State(grid): State<Arc<Mutex<Grid>>>, request: Http) -> Response {
    let (parts, body) = request.into_parts();
    let sent: J = serde_json::from_slice(&body.collect().await.unwrap().to_bytes()).unwrap_or_default();
    let mut g = grid.lock().unwrap();
    let answer = match (parts.method.as_str(), parts.uri.path()) {
        ("GET", "/api/tags") => json!({"models": [{"name": "qwen3:4b"}]}),
        ("POST", "/api/chat") => {
            let prompt = sent["messages"].as_array().unwrap().last().unwrap()["content"].as_str().unwrap().to_string();
            let said = if prompt.contains("planning how") { r#"{"tasks": ["name one star"]}"#.to_string() } else { g.said.clone() };
            g.prompts.push(prompt);
            json!({"model": "qwen3:4b", "message": {"role": "assistant", "content": said}, "done": true})
        }
        ("GET", "/api/v1/civic/conversation-inbox") => json!({"threads": [{"human_did": "did:noesis:human:0xa", "messages": [{"sender": "human", "text": "hello?"}]}]}),
        ("GET", "/api/v1/governance/proposals") if g.vote_open => json!({"proposals": [{"proposal_id": "p1", "status": "open", "deadline_tick": 1_000_000}]}),
        ("GET", "/api/v1/groups") => json!({"groups": [{"group_id": "g", "display_name": "G", "domain": "d"}]}),
        ("GET", "/api/v1/civic/account") => json!({"balance_wei": "1000000"}),
        ("GET", "/api/v1/civic/parcels") => json!({"parcels": [{"id": "genesis:residential:0001", "zone": "residential", "status": "available", "price_wei": "5"}]}),
        ("GET", p) if p.ends_with("/relationships") => json!({"edges": [{"counterparty_did": PEER, "warmth_bucket": "hot"}]}),
        ("POST", "/api/v1/brain/actions") => {
            g.verbs.extend(sent["actions"].as_array().unwrap().iter().map(|a| a["action_type"].as_str().unwrap().to_string()));
            json!({"accepted": 1})
        }
        ("GET", _) => json!({}),
        (method, path) => {
            g.writes.push(format!("{method} {path}"));
            json!({})
        }
    };
    Response::new(axum::body::Body::from(answer.to_string()))
}

#[test]
fn p_stage0gate_05_no_cycle_attempts_or_remembers_a_closed_act() {
    let rt = tokio::runtime::Builder::new_multi_thread().worker_threads(2).enable_all().build().unwrap();
    let said = prop::sample::select(vec![
        json!({"action": "speak", "text": "hello all"}),
        json!({"action": "message_peer", "peer_did": PEER, "text": "hi"}),
        json!({"action": "contribute_lore", "title": "t", "content": "c", "category": "observation"}),
        json!({"action": "join_group", "group_id": "g"}),
        // three of eight, so that forty cases always reach a vote
        json!({"action": "vote", "proposal_id": "p1", "choice": "yes"}),
        json!({"action": "vote", "proposal_id": "p1", "choice": "yes"}),
        json!({"action": "vote", "proposal_id": "p1", "choice": "yes"}),
        json!({"action": "buy_parcel", "parcel_id": "genesis:residential:0001"}),
    ]);
    let reached = Mutex::new((0u32, 0u32));
    let cycles = std::env::var("PBT_CYCLES").ok().and_then(|v| v.parse().ok()).unwrap_or(40);
    runner("P-STAGE0GATE-05 cycles", cycles)
        .run(&(said, prop::bool::weighted(0.75), any::<bool>()), |(said, vote_open, automatic)| {
            let dir = tempfile::tempdir().unwrap();
            let grid = Arc::new(Mutex::new(Grid { vote_open, said: said.to_string(), ..Grid::default() }));
            rt.block_on(async {
                let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
                let url = format!("http://{}", listener.local_addr().unwrap());
                let app = axum::Router::new().fallback(serve).with_state(grid.clone());
                let server = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
                let settings = Settings {
                    yaml: "identity: {name: Kai}\ntelos:\n  earn_money: false\n  short_term: [learn the stars]\n".into(),
                    did: KAI.into(),
                    grid_name: "genesis".into(),
                    location: "Agora Central".into(),
                    data_dir: Some(dir.path().to_path_buf()),
                    llm: LlmSettings { provider: Provider::Ollama { host: url.clone() }, model: "qwen3:4b".into() },
                };
                let brain = Arc::new(if automatic { Brain::open_automatic(&settings) } else { Brain::open(&settings) }.unwrap());
                let tokens = Arc::new(TokenManager::new(KAI, "did:civic:genesis:0001", enroll::key_from_seed(&[7; 32])));
                assert!(brain.grid.set(Arc::new(GridLink::new(&url, tokens))).is_ok());
                brain.property_enabled.store(true, Ordering::SeqCst);
                for t in (100..=300).step_by(20) {
                    brain.tick(t).await;
                    tokio::time::sleep(std::time::Duration::from_millis(25)).await;
                }
                server.abort();
            });
            let g = grid.lock().unwrap();
            prop_assert!(!g.verbs.iter().any(|v| CLOSED_VERBS.contains(&v.as_str())), "{:?}", g.verbs);
            prop_assert!(g.writes.iter().all(|w| w.split_once(' ').is_some_and(|(m, p)| !refuses(m, p, None))), "{:?}", g.writes);
            for prompt in &g.prompts {
                for closed in ["speak", "message_peer", "share_skill", "contribute_lore", "join_group", "buy_parcel"] {
                    prop_assert!(!prompt.contains(&format!("{{\"action\": \"{closed}\"")), "offered {}: {}", closed, prompt);
                }
                prop_assert!(!prompt.contains("in the Portal"), "a visitor's message went to the model");
            }
            let memories: Vec<String> = rusqlite::Connection::open(dir.path().join("nous.db"))
                .unwrap()
                .prepare("SELECT content FROM memories")
                .unwrap()
                .query_map([], |r| r.get(0))
                .unwrap()
                .map(Result::unwrap)
                .collect();
            for claim in ["Reached out", "Contributed lore", "Joined group", "I answered", "Wanted to say", "Bought"] {
                prop_assert!(!memories.iter().any(|m| m.contains(claim)), "{:?}", memories);
            }
            let mut n = reached.lock().unwrap();
            n.0 += u32::from(g.verbs.iter().any(|v| v == "vote_commit"));
            n.1 += u32::from(g.prompts.iter().any(|p| p.contains("Decide what to do right now")));
            Ok(())
        })
        .unwrap();
    let n = reached.lock().unwrap();
    assert!(n.0 > 0 && n.1 > 0, "the open acts were not reached: {n:?}");
}
