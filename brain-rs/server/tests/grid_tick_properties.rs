//! Ticks on a Grid (port piece P4 PR 1), over generated runs of the Grid's clock, on the real code:
//! `follow_step`, and `follow_once` driving a real Brain against a scripted Grid that is also the
//! model server. P-GRIDTICK-01 … 04 (`verification/PROPERTIES.md`; parity with Python is
//! `grid_tick_parity.rs`; what the mind steps do there is `grid_mind_properties.rs`). A fifth property
//! (no model step on a Grid) was retired when the mind started on a Grid (P4 PR 3).
//!
//! Seed: `PBT_SEED` (printed). Cases: `PBT_CASES` (default 1000).

use std::sync::{Arc, Mutex};

use axum::extract::{Request, State};
use axum::response::Response;
use http_body_util::BodyExt;
use noesis_brain::clock::{follow_step, grid_clock};
use noesis_brain::enroll;
use noesis_brain::json::{self, Value};
use noesis_brain_server::brain::{Brain, LlmSettings, Provider, Settings};
use noesis_brain_server::grid::{follow_once, spawn_loops, GridLink, TokenManager};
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

/// One answer of the Grid's clock, and what the Grid would answer a batch posted after it.
#[derive(Debug, Clone)]
struct Look {
    clock: (u16, String),
    /// The tick the answer states, when it states one.
    tick: Option<i64>,
    post_status: u16,
}

fn clock_answer() -> impl Strategy<Value = ((u16, String), Option<i64>)> {
    let tick = prop_oneof![6 => 0i64..30, 2 => 100i64..400, 1 => prop::sample::select(vec![0i64, 9_999, 10_000, i64::from(u32::MAX), 1 << 53])];
    let rate = prop::sample::select(vec!["30000", "100", "0", "-1", "1e12", "\"x\"", "true", "null", "2500.5"]);
    prop_oneof![
        7 => (tick.clone(), rate).prop_map(|(t, r)| ((200, format!("{{\"tick\": {t}, \"tickRateMs\": {r}}}")), Some(t))),
        1 => tick.clone().prop_map(|t| ((201, format!("{{\"tick\": {t}}}")), Some(t))),
        1 => (prop::sample::select(vec![302u16, 401, 404, 500, 503]), tick).prop_map(|(s, t)| ((s, format!("{{\"tick\": {t}}}")), None)),
        1 => prop::sample::select(vec!["", "x", "[1]", "{}", "{\"tick\": -1}", "{\"tick\": \"5\"}", "{\"tick\": 1.5}", "{\"tick\": true}", "{\"tick\": null}"])
            .prop_map(|b| ((200, b.to_string()), None)),
    ]
}

fn looks() -> impl Strategy<Value = Vec<Look>> {
    let one = (clock_answer(), prop::sample::select(vec![200u16, 200, 200, 202, 400, 401, 403, 500, 503]))
        .prop_map(|((clock, tick), post_status)| Look { clock, tick, post_status });
    // repeats of an answer: the paused clock a quarter-tick look sees most of the time
    prop::collection::vec((one, 1usize..3), 1..32).prop_map(|v| v.into_iter().flat_map(|(l, n)| std::iter::repeat_n(l, n)).collect())
}

#[derive(Default)]
struct Grid {
    clock: (u16, String),
    post_status: u16,
    /// Batches posted: (authorization, body).
    posts: Vec<(Option<String>, String)>,
    /// Requests that were neither the clock, a batch, a heartbeat nor the catalog: the model.
    model: Vec<String>,
}

const SOCIAL: &[u8] = b"You have a moment for social and civic life";

async fn serve(State(g): State<Arc<Mutex<Grid>>>, req: Request) -> Response {
    let (parts, body) = req.into_parts();
    let body = body.collect().await.unwrap().to_bytes();
    let auth = parts.headers.get("authorization").map(|v| v.to_str().unwrap().to_string());
    let mut grid = g.lock().unwrap();
    let (status, answer) = match (parts.method.as_str(), parts.uri.path()) {
        ("GET", "/api/v1/grid/clock") => grid.clock.clone(),
        ("POST", "/api/v1/brain/actions") => {
            grid.posts.push((auth, String::from_utf8(body.to_vec()).unwrap()));
            (grid.post_status, "{}".to_string())
        }
        ("POST", "/api/v1/civic/presence") => (200, "{}".to_string()),
        // a model that is up: any step a tick started would reach it
        (_, path) => {
            // the social cycle (PR 7b) runs beside the steps counted here: its call is not one
            let social = body.windows(SOCIAL.len()).any(|w| w == SOCIAL);
            if path.starts_with("/api/") && !path.starts_with("/api/v1/") && !social {
                grid.model.push(path.to_string());
            }
            (200, "{\"models\": [{\"name\": \"qwen3:4b\"}], \"message\": {\"role\": \"assistant\", \"content\": \"ok\"}, \"done\": true}".to_string())
        }
    };
    let mut r = Response::new(axum::body::Body::from(answer));
    *r.status_mut() = axum::http::StatusCode::from_u16(status).unwrap();
    r
}

const KAI: &str = "identity: {name: Kai, archetype: The Listener}\npsyche:\n  values: [curiosity]\ntelos:\n  short_term: [\"learn the names of the stars\"]\n";

struct World {
    grid: Arc<Mutex<Grid>>,
    url: String,
    server: tokio::task::JoinHandle<()>,
}

async fn world() -> World {
    let grid = Arc::new(Mutex::new(Grid { clock: (200, "{}".into()), post_status: 200, ..Grid::default() }));
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    let app = axum::Router::new().fallback(serve).with_state(grid.clone());
    let server = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    World { grid, url, server }
}

/// A Brain on the scripted Grid, its model server the same address, with its token's header.
fn brain_on(url: &str, dir: &std::path::Path) -> (Arc<Brain>, String) {
    let brain = Brain::open(&Settings {
        yaml: KAI.into(),
        did: "did:noesis:nous:kai".into(),
        grid_name: "genesis".into(),
        location: "Agora Central".into(),
        data_dir: Some(dir.to_path_buf()),
        llm: LlmSettings { provider: Provider::Ollama { host: url.to_string() }, model: "qwen3:4b".into() },
    })
    .unwrap();
    let tokens = Arc::new(TokenManager::new("did:noesis:nous:kai", "did:civic:genesis:0001", enroll::key_from_seed(&[7; 32])));
    let own = format!("Bearer {}", tokens.token());
    assert!(brain.grid.set(Arc::new(GridLink::new(url, tokens))).is_ok());
    (Arc::new(brain), own)
}

/// P-GRIDTICK-01 / 02, the pure step: only a seen number, never the last one again, one per look.
#[test]
fn p_gridtick_01_02_follow_step_delivers_only_what_the_clock_says() {
    let answers = prop::collection::vec(prop::option::weighted(0.8, 0i64..12), 0..40);
    runner("P-GRIDTICK-01/02 follow_step").run(&answers, |answers| {
        let mut last = None;
        // the delivered ticks of the count the Grid is in now
        let mut count: Vec<i64> = Vec::new();
        for a in &answers {
            let before = last;
            let step = follow_step(&mut last, a.map(|t| (t, 5.0)));
            match (a, step.deliver) {
                (None, d) => {
                    prop_assert_eq!(d, None);
                    prop_assert_eq!(last, before);
                    prop_assert_eq!(step.wait, 10.0);
                }
                (Some(t), None) => prop_assert_eq!(Some(*t), before),
                (Some(t), Some(d)) => {
                    prop_assert_eq!(d, *t, "only the reported number");
                    prop_assert_ne!(Some(d), before);
                    prop_assert_eq!(step.restarted, before.is_some_and(|b| d < b));
                    if step.restarted {
                        count.clear();
                    }
                    prop_assert!(count.last().is_none_or(|l| *l < d), "within a count the ticks increase: {:?} {d}", count);
                    count.push(d);
                }
            }
            if a.is_some() {
                prop_assert_eq!(last, *a, "a readable look reaches the clock");
            }
        }
        Ok(())
    })
    .unwrap();
}

/// The clock answer read: a tick is a whole number ≥ 0, the wait 1–15 s or the 7.5 s default.
#[test]
fn p_gridtick_01_the_clock_answer_is_read_whole() {
    let text = prop_oneof![
        clock_answer().prop_map(|((_, body), _)| body),
        (any::<i64>(), any::<f64>()).prop_map(|(t, r)| format!("{{\"tick\": {t}, \"tickRateMs\": {r}}}")),
        "\\PC{0,40}",
    ];
    runner("P-GRIDTICK-01 clock answer").run(&text, |body| {
        let read = grid_clock(&enroll::read_body(&body));
        if let Some((tick, wait)) = read {
            prop_assert!(tick >= 0);
            prop_assert!((1.0..=15.0).contains(&wait), "{wait}");
            let object = enroll::read_body(&body);
            prop_assert_eq!(json::get(&object, "tick"), Some(&Value::Int(tick)));
        }
        Ok(())
    })
    .unwrap();
}

/// The sequence test: looks at a clock that moves, pauses, restarts and fails, on a real Brain.
#[test]
fn p_gridtick_01_to_04_a_brain_on_a_grid() {
    let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
    let world = rt.block_on(world());
    let total = Mutex::new((0u64, 0u64, 0u64));
    // planner steps, decision steps and reflections due over all runs
    let steps = Mutex::new((0u64, 0u64, 0u64));
    runner("P-GRIDTICK-01..04").run(&looks(), |looks| {
        let tmp = tempfile::tempdir().unwrap();
        {
            let mut g = world.grid.lock().unwrap();
            g.posts.clear();
            g.model.clear();
        }
        let outcome: Result<(), TestCaseError> = rt.block_on(async {
            let (brain, own) = brain_on(&world.url, tmp.path());
            let mut last = None;
            let (mut seen_last, mut synopsis) = (None::<i64>, -10_000i64);
            // when the planner and a decision last started, and the reflection counter
            let (mut planned, mut decided, mut counter) = (-10_000i64, -10_000i64, 0i64);
            // ends with a readable tick not seen yet: the Brain must reach it (liveness)
            let last_look = Look { clock: (200, "{\"tick\": 77777}".into()), tick: Some(77_777), post_status: 200 };
            for look in looks.iter().chain([&last_look]) {
                {
                    let mut g = world.grid.lock().unwrap();
                    g.clock = look.clock.clone();
                    g.post_status = look.post_status;
                    g.posts.clear();
                    g.model.clear();
                }
                // the model-server requests a delivered tick may make: the steps it starts
                let mut chats = 0..=0;
                let wait = follow_once(&brain, &mut last, &|_| {}).await;
                brain.settle().await;
                prop_assert!((1.0..=15.0).contains(&wait));
                // P-GRIDTICK-02: one look delivers at most one tick, the one reported now; none is replayed
                let new = look.tick.filter(|t| Some(*t) != seen_last);
                let posts = world.grid.lock().unwrap().posts.clone();
                prop_assert_eq!(posts.len(), usize::from(new.is_some()), "one batch for a delivered tick, none otherwise, none sent again: {:?}", posts);
                let mind = brain.lock_mind();
                if let Some(tick) = new {
                    let restarted = seen_last.is_some_and(|l| tick < l);
                    total.lock().unwrap().0 += 1;
                    total.lock().unwrap().1 += u64::from(restarted);
                    seen_last = Some(tick);
                    // P-GRIDTICK-04: the tick's one batch, never empty, with the Nous's own token
                    let (auth, body) = &posts[0];
                    prop_assert_eq!(auth.as_deref(), Some(own.as_str()), "the Nous's own token");
                    let Some(Value::Object(batch)) = json::parse(body) else { return Err(TestCaseError::fail(body.clone())) };
                    prop_assert_eq!(batch.iter().map(|(k, _)| k.as_str()).collect::<Vec<_>>(), vec!["tick", "actions"]);
                    prop_assert_eq!(json::get(&batch, "tick"), Some(&Value::Int(tick)));
                    prop_assert!(matches!(json::get(&batch, "actions"), Some(Value::List(a)) if !a.is_empty()));
                    // P-GRIDTICK-03: the synopsis cycle's marker (the one cycle running before PR 3)
                    if restarted {
                        (synopsis, planned, decided) = (-10_000, -10_000, -10_000);
                    }
                    if tick - synopsis >= 120 {
                        synopsis = tick;
                    }
                    // the mind runs on a Grid on the same schedule as off it: the planner every 200
                    // while the ledger is dry (it stays dry: the reply is no task list), else a
                    // decision every 20; a reflection every 20 counted ticks, which a restart keeps
                    counter += 1;
                    let plan = tick - planned >= 200;
                    let decide = !plan && tick - decided >= 20;
                    let reflect = counter >= 20;
                    if plan {
                        planned = tick;
                    } else if decide {
                        decided = tick;
                    }
                    if reflect {
                        counter = 0;
                    }
                    let must = usize::from(plan || decide);
                    // a reflection asks the model only from three memories on
                    chats = must..=must + usize::from(reflect);
                    let mut steps = steps.lock().unwrap();
                    steps.0 += u64::from(plan);
                    steps.1 += u64::from(decide);
                    steps.2 += u64::from(reflect);
                    for marker in [mind.last_synopsis_tick, mind.last_plan_tick, mind.last_decision_tick, mind.last_tool_tick] {
                        prop_assert!(marker <= tick, "no marker is later than the delivered tick: {marker} > {tick}");
                    }
                } else {
                    total.lock().unwrap().2 += 1;
                }
                prop_assert_eq!(mind.last_synopsis_tick, synopsis);
                prop_assert_eq!(mind.reflection_counter, counter);
                // no built-in tools here, so no tool cycle
                prop_assert_eq!((mind.last_plan_tick, mind.last_decision_tick, mind.last_tool_tick), (planned, decided, -10_000));
                drop(mind);
                let asked = world.grid.lock().unwrap().model.iter().filter(|p| *p == "/api/chat").count();
                prop_assert!(chats.contains(&asked), "model asked {asked} times, expected {chats:?}");
            }
            prop_assert_eq!(seen_last, Some(77_777));
            Ok(())
        });
        outcome
    })
    .unwrap();
    let (delivered, restarts, quiet) = *total.lock().unwrap();
    eprintln!("delivered={delivered} restarts={restarts} looks_without_a_tick={quiet}");
    let (plans, decisions, reflections) = *steps.lock().unwrap();
    eprintln!("plans={plans} decisions={decisions} reflections={reflections}");
    assert!(delivered > 0 && restarts > 0 && quiet > 0);
    assert!(plans > 0 && decisions > 0);
    world.server.abort();
}

/// P-GRIDTICK-03: every marker returns to a fresh Brain's value, whatever it held.
#[test]
fn p_gridtick_03_every_marker_starts_over() {
    let tmp = tempfile::tempdir().unwrap();
    let (brain, _) = brain_on("http://127.0.0.1:9", tmp.path());
    runner("P-GRIDTICK-03 markers").run(&any::<(i64, i64, i64, i64, i64, i64)>(), |(a, b, c, d, reflect, failed)| {
        {
            let mut mind = brain.lock_mind();
            (mind.last_synopsis_tick, mind.last_plan_tick, mind.last_decision_tick, mind.last_tool_tick) = (a, b, c, d);
            (mind.reflection_counter, mind.failed_since_reflection, mind.last_tick_seen) = (reflect, failed, Some(a));
        }
        brain.reset_tick_markers();
        let mind = brain.lock_mind();
        prop_assert_eq!((mind.last_synopsis_tick, mind.last_plan_tick, mind.last_decision_tick, mind.last_tool_tick), (-10_000, -10_000, -10_000, -10_000));
        prop_assert_eq!((mind.reflection_counter, mind.failed_since_reflection, mind.last_tick_seen), (reflect, failed, None));
        Ok(())
    })
    .unwrap();
}

/// The loops as the program starts them: with delivery on, the first clock read delivers a tick
/// and posts it; with `BRAIN_CLOCK_FOLLOW=off` the clock is still read and nothing is delivered.
#[test]
fn the_loops_deliver_only_when_following() {
    let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
    for deliver in [true, false] {
        rt.block_on(async {
            let world = world().await;
            world.grid.lock().unwrap().clock = (200, "{\"tick\": 12, \"tickRateMs\": 30000}".into());
            let tmp = tempfile::tempdir().unwrap();
            let (brain, _) = brain_on(&world.url, tmp.path());
            spawn_loops(brain.clone(), deliver, Arc::new(|_| {}));
            tokio::time::sleep(std::time::Duration::from_millis(1500)).await;
            assert_eq!(brain.grid.get().unwrap().tick(), 12, "chat has the Grid's tick either way");
            assert_eq!(world.grid.lock().unwrap().posts.len(), usize::from(deliver), "deliver={deliver}");
            world.server.abort();
        });
    }
}

/// `BRAIN_CLOCK_FOLLOW`, read as the Python Brain reads it: off only when it says `off`.
#[test]
fn clock_follow_is_off_only_when_it_says_off() {
    for (value, follows) in [(None, true), (Some(""), true), (Some("on"), true), (Some("off"), false), (Some("  OFF "), false), (Some("no"), true)] {
        let launch = noesis_brain_server::env::launch(|name| match name {
            "BRAIN_HTTP_SECRET" => Some("s".into()),
            "NOUS_CONFIG" => Some(format!("{}/../../brain/data/nous/hermes.yaml", env!("CARGO_MANIFEST_DIR"))),
            "BRAIN_CLOCK_FOLLOW" => value.map(str::to_string),
            _ => None,
        })
        .unwrap();
        assert_eq!(launch.follow_clock, follows, "{value:?}");
    }
}
