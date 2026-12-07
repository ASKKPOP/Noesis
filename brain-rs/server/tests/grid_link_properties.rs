//! P-GRIDJOIN-01 (port piece P3a) on the real `GridLink`, against a scripted Grid, over generated
//! clock answers: the Brain's tick is always the last valid tick the Grid's clock reported (never
//! one it made up; a paused Grid leaves it, a restarted Grid takes it back to the new count; an
//! error or an unreadable clock leaves it unchanged); a read answers a tick exactly when the clock was
//! readable (which new tick is delivered is `grid_tick_properties.rs`);
//! and every request the Brain sends the Grid (clock, heartbeat, settings, the Nous API relay —
//! P-CHATCTL-01) carries its own token.
//!
//! Seed: `PBT_SEED` (printed). Cases: `PBT_CASES` (default 1000).

use std::sync::{Arc, Mutex};

use axum::extract::{Request, State};
use axum::response::Response;
use noesis_brain::enroll;
use noesis_brain_server::grid::{GridLink, TokenManager};
use proptest::prelude::*;
use proptest::test_runner::{Config, RngAlgorithm, TestRng, TestRunner};

fn runner(name: &str) -> TestRunner {
    let seed: u64 = std::env::var("PBT_SEED").ok().and_then(|s| s.parse().ok()).unwrap_or_else(|| {
        std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(1, |d| d.as_nanos() as u64)
    });
    let cases: u32 = std::env::var("PBT_CASES").ok().and_then(|s| s.parse().ok()).unwrap_or(1000);
    eprintln!("[{name}] PBT_SEED={seed} PBT_CASES={cases}");
    let mut bytes = [0u8; 32];
    bytes[..8].copy_from_slice(&seed.to_le_bytes());
    TestRunner::new_with_rng(Config { cases, failure_persistence: None, ..Config::default() }, TestRng::from_seed(RngAlgorithm::ChaCha, &bytes))
}

/// One answer of the Grid's clock.
#[derive(Debug, Clone)]
enum Clock {
    Tick(i64),
    Status(u16),
    Body(&'static str),
}

#[derive(Default)]
struct Grid {
    clock: Vec<Clock>,
    next: usize,
    seen: Vec<(String, Option<String>)>,
}

async fn serve(State(g): State<Arc<Mutex<Grid>>>, req: Request) -> Response {
    let auth = req.headers().get("authorization").map(|v| v.to_str().unwrap().to_string());
    let path = req.uri().path().to_string();
    let mut grid = g.lock().unwrap();
    grid.seen.push((path.clone(), auth));
    let (status, body) = match path.as_str() {
        "/api/v1/grid/clock" => {
            let i = grid.next.min(grid.clock.len() - 1);
            grid.next += 1;
            match grid.clock[i].clone() {
                Clock::Tick(t) => (200, format!("{{\"tick\": {t}, \"epoch\": 0, \"tickRateMs\": 30000}}")),
                Clock::Status(s) => (s, "{\"error\":\"down\"}".to_string()),
                Clock::Body(b) => (200, b.to_string()),
            }
        }
        "/api/v1/civic/presence" => (200, "{\"last_seen_tick\": 3}".to_string()),
        "/api/v1/operator/me/brain-settings" => (200, "{\"local_ai\": {\"primary_model\": \"qwen3:14b\"}}".to_string()),
        _ => (404, String::new()),
    };
    let mut r = Response::new(axum::body::Body::from(body));
    *r.status_mut() = axum::http::StatusCode::from_u16(status).unwrap();
    r
}

fn clocks() -> impl Strategy<Value = Vec<Clock>> {
    prop::collection::vec(
        prop_oneof![
            4 => (0i64..40).prop_map(Clock::Tick),
            1 => prop::sample::select(vec![500u16, 503, 401, 404]).prop_map(Clock::Status),
            1 => prop::sample::select(vec!["", "not json", "{}", "{\"tick\": -1}", "{\"tick\": \"5\"}", "{\"tick\": 1.5}", "[1]"]).prop_map(Clock::Body),
        ],
        1..15,
    )
}

#[test]
fn p_gridjoin_01_the_tick_is_the_grid_s() {
    let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
    runner("P-GRIDJOIN-01").run(&clocks(), |answers| {
        let state = Arc::new(Mutex::new(Grid { clock: answers.clone(), ..Grid::default() }));
        let (said, seen) = rt.block_on(async {
            let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
            let url = format!("http://{}", listener.local_addr().unwrap());
            let app = axum::Router::new().fallback(serve).with_state(state.clone());
            let server = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
            let tokens = Arc::new(TokenManager::new("did:noesis:nous:june", "did:civic:genesis:0001", enroll::key_from_seed(&[9; 32])));
            let link = GridLink::new(&url, tokens.clone());
            let mut said = Vec::new();
            for _ in &answers {
                let before = link.tick();
                let new = link.read_clock().await;
                said.push((before, new, link.tick()));
            }
            let quiet = |_line: String| {};
            link.heartbeat(&quiet).await;
            // The Nous API relay's caller (P-CHATCTL-01): the Nous's own token too.
            use noesis_brain_server::grid_tools::GridCaller;
            let _ = link.caller().call(noesis_brain_server::grid_tools::Request { method: "GET".into(), path: "/api/v1/civic/account".into(), query: vec![], body: None }).await;
            let settings = link.operator_settings().await.unwrap();
            assert!(noesis_brain::json::get(&settings, "local_ai").is_some());
            server.abort();
            let own = format!("Bearer {}", tokens.token());
            (said, state.lock().unwrap().seen.iter().map(|(p, a)| (p.clone(), a.clone() == Some(own.clone()))).collect::<Vec<_>>())
        });
        let mut expected = -1i64;
        for (i, a) in answers.iter().enumerate() {
            let (before, new, after) = said[i];
            prop_assert_eq!(before, expected);
            if let Clock::Tick(t) = a {
                expected = *t;
            }
            prop_assert_eq!(after, expected, "the tick is the last valid tick the Grid reported");
            prop_assert_eq!(new.map(|c| c.0), matches!(a, Clock::Tick(_)).then_some(after), "a read answers a tick exactly when the clock was readable");
        }
        prop_assert!(seen.iter().all(|(_, own)| *own), "every request carries the Nous's own token: {:?}", seen);
        prop_assert_eq!(seen.len(), answers.len() + 3);
        Ok(())
    })
    .unwrap();
}
