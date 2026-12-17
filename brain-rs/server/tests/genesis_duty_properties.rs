//! P-GOPS-03. Read work, advance time and complete checks against the Brain's real priority policy.
use std::sync::Arc;
use std::time::{Duration, Instant};

use axum::extract::Request;
use axum::http::StatusCode;
use http_body_util::BodyExt;
use noesis_brain::enroll;
use noesis_brain_server::brain::{Brain, LlmSettings, Provider, Settings};
use noesis_brain_server::grid::genesis_duty::{Check, Priority};
use noesis_brain_server::grid::{spawn_loops, GridLink, TokenManager};
use proptest::prelude::*;
use proptest::test_runner::{Config, RngSeed, TestRunner};
use serde_json::{json, Value};

#[test]
fn p_gops_03_only_present_labels_or_abstention() {
    let seed = std::env::var("PBT_SEED").ok().and_then(|s| s.parse().ok()).unwrap_or(20261213);
    let cases = 10_000;
    eprintln!("[P-GOPS-03] PBT_SEED={seed} PBT_CASES={cases}");
    let mut runner = TestRunner::new(Config {
        rng_seed: RngSeed::Fixed(seed), cases, failure_persistence: None, ..Config::default()
    });
    let count = prop_oneof![3 => Just(0_u64), 1 => Just(1), 1 => Just(u64::MAX), 1 => any::<u64>()];
    let reply = prop_oneof![
        6 => prop::sample::select(vec!["registrations", "inspections", "support", "clock", "idle", "hold",
            "approve", "support\nrevoke", "restart", "", "지원", " support "]).prop_map(|s| Some(s.to_string())),
        1 => ".{0,24}".prop_map(Some),
        1 => Just(None),
    ];
    let step = (prop::sample::select(vec![0_u64, 1, 14, 15, 16]), prop::array::uniform3(count), any::<bool>(), reply);
    let runtime = tokio::runtime::Builder::new_current_thread().build().unwrap();
    runner.run(&prop::collection::vec(step, 1..13), |steps| {
        let mut priority = Priority::default();
        let start = Instant::now();
        let mut minute = 0;
        let mut last = None;
        for (advance, counts, paused, reply) in steps {
            minute += advance;
            let check: Check = serde_json::from_value(json!({
                "check_id": "opaque", "open_registrations": counts[0], "open_inspections": counts[1],
                "open_tickets": counts[2], "paused": paused
            })).unwrap();
            let mut open = Vec::new();
            if counts[0] > 0 { open.push("registrations"); }
            if counts[1] > 0 { open.push("inspections"); }
            if counts[2] > 0 { open.push("support"); }
            if paused { open.push("clock"); }
            let mut asked = None;
            let now = start + Duration::from_secs(minute * 60);
            let actual = runtime.block_on(priority.focus(&check, now, |labels| {
                asked = Some(labels);
                std::future::ready(reply.clone())
            }));
            let expected = match open.as_slice() {
                [] => "idle",
                [only] => only,
                _ => match &last {
                    Some((at, previous, focus)) if minute < at + 15 => if previous == &open { *focus } else { "hold" },
                    _ => {
                        prop_assert_eq!(asked.take(), Some(open.join(", ")));
                        let label = reply.as_deref().unwrap_or_default().trim();
                        let accepted = open.iter().copied().find(|candidate| *candidate == label).unwrap_or("hold");
                        last = Some((minute, open, accepted));
                        accepted
                    }
                }
            };
            prop_assert!(asked.is_none());
            prop_assert_eq!(actual, expected);
        }
        Ok(())
    }).unwrap();
}

#[tokio::test]
async fn joined_founders_report_once_and_keep_the_grid_token_out_of_the_model() {
    for (founder, role) in [("sophia", "assessment"), ("hermes", "coordination"), ("themis", "review")] {
        let did = format!("did:noesis:{founder}");
        let tokens = Arc::new(TokenManager::new(&did, &format!("did:civic:noesis:{founder}"), enroll::key_from_seed(&[7; 32])));
        let expected = format!("Bearer {}", tokens.token());
        let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();
        let reads = Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let app = axum::Router::new().fallback(move |request: Request| {
            let tx = tx.clone();
            let expected = expected.clone();
            let reads = reads.clone();
            async move {
                let (parts, body) = request.into_parts();
                let auth = parts.headers.get("authorization").map(|v| v.to_str().unwrap());
                let body = body.collect().await.unwrap().to_bytes();
                let path = parts.uri.path();
                match (parts.method.as_str(), path) {
                    ("GET", "/api/v1/civic/operations") => {
                        assert_eq!(auth, Some(expected.as_str()));
                        tx.send(json!("read")).unwrap();
                        if reads.fetch_add(1, std::sync::atomic::Ordering::Relaxed) == 0 { return (StatusCode::SERVICE_UNAVAILABLE, String::new()); }
                        (StatusCode::OK, json!({"check_id":"opaque_값","open_registrations":1234567,"open_inspections":0,
                            "open_tickets":7654321,"paused":false}).to_string())
                    }
                    ("POST", "/api/chat") => {
                        assert!(auth.is_none());
                        let payload: Value = serde_json::from_slice(&body).unwrap();
                        let text = payload["messages"].to_string();
                        assert_eq!(payload["model"], "joined-model");
                        assert!(payload.get("tools").is_none());
                        assert!(text.contains(role) && text.contains("registrations") && text.contains("support"));
                        for forbidden in ["1234567", "7654321", "opaque", "did:", "inspections"] {
                            assert!(!text.contains(forbidden));
                        }
                        tx.send(json!("model")).unwrap();
                        (StatusCode::OK, json!({"message":{"content":"support"}}).to_string())
                    }
                    ("POST", "/api/v1/civic/operations") => {
                        assert_eq!(auth, Some(expected.as_str()));
                        tx.send(serde_json::from_slice(&body).unwrap()).unwrap();
                        (StatusCode::OK, r#"{"ok":true}"#.into())
                    }
                    ("POST", "/api/v1/civic/presence") | ("GET", "/api/v1/grid/clock") => (StatusCode::OK, "{}".into()),
                    _ => panic!("unexpected request {path}"),
                }
            }
        });
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let server = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        let settings = Settings {
            yaml: "identity: {name: Founder}\ntelos: {earn_money: false}\n".into(),
            did, grid_name: "Genesis".into(), location: "Agora".into(), data_dir: None,
            llm: LlmSettings { provider: Provider::Ollama { host: url.clone() }, model: "joined-model".into() },
        };
        let brain = Arc::new(Brain::open_automatic(&settings).unwrap());
        let tiers = std::array::from_fn(|_| noesis_brain::json::Value::Str("grid-override".into()));
        let router = noesis_brain_server::brain::grid_router(&settings, &tiers, None).unwrap();
        assert!(brain.attach_grid(Arc::new(GridLink::new(&url, tokens)), router));
        spawn_loops(brain, true, Arc::new(|_| {}));
        for event in [json!("read"), json!("read"), json!("model"), json!({"check_id":"opaque_값","focus":"support"})] {
            assert_eq!(tokio::time::timeout(Duration::from_secs(3), rx.recv()).await.unwrap(), Some(event));
        }
        server.abort();
    }
}

// P-GOPS-03 mutation at seed 20261213. Neither queued service permits an idle or approval response.
#[tokio::test]
async fn idle_when_support_and_clock_need_attention_is_an_abstention() {
    let check = serde_json::from_value(json!({
        "check_id":"x", "open_registrations":0, "open_inspections":0, "open_tickets":1, "paused":true
    })).unwrap();
    assert_eq!(Priority::default().focus(&check, Instant::now(), |_| async { Some("idle".into()) }).await, "hold");
}
