//! World sight on a Grid (port piece P4 PR 2), over generated feeds, on the real code: the
//! `Aisthesis` tracker alone, and a real Brain ticked against a scripted Grid. The expected
//! answers come from a small model written here from the rules, not from the code under test.
//! P-SIGHT-01 … 04 (`verification/PROPERTIES.md`; parity with Python is `grid_tick_parity.rs`).
//!
//! Seed: `PBT_SEED` (printed). Cases: `PBT_CASES` (default 1000).

use std::collections::BTreeMap;
use std::sync::{Arc, Mutex};

use axum::extract::{Request, State};
use axum::response::Response;
use noesis_brain::aisthesis::Aisthesis;
use noesis_brain::enroll;
use noesis_brain::json::{self, Value};
use noesis_brain::thymos::Emotion;
use noesis_brain_server::brain::{Brain, LlmSettings, Provider, Settings};
use noesis_brain_server::grid::{GridLink, TokenManager};
use noesis_brain_server::store;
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

// ── the model: what a reading holds and what a Nous should notice ────────────

/// Parcels and built objects by number, each with a status.
#[derive(Debug, Clone, Default, PartialEq)]
struct World {
    parcels: BTreeMap<u8, u8>,
    objects: BTreeMap<u8, u8>,
}

impl World {
    fn parcels_body(&self) -> String {
        let items: Vec<String> = self.parcels.iter().map(|(id, st)| format!("{{\"id\": \"p{id}\", \"zone\": \"z{}\", \"status\": \"s{st}\"}}", id % 3)).collect();
        format!("{{\"parcels\": [{}]}}", items.join(", "))
    }

    fn objects_body(&self) -> String {
        let items: Vec<String> =
            self.objects.iter().map(|(id, st)| format!("{{\"object_id\": \"o{id}\", \"kind\": \"k{}\", \"zone\": \"orbit\", \"status\": \"s{st}\"}}", id % 2)).collect();
        format!("{{\"objects\": [{}], \"count\": {}}}", items.join(", "), items.len())
    }

    /// subject -> (signature, "label in zone")
    fn subjects(&self) -> BTreeMap<String, (u8, String)> {
        let parcels = self.parcels.iter().map(|(id, st)| (format!("parcel:p{id}"), (*st, format!("a parcel in z{}", id % 3))));
        let objects = self.objects.iter().map(|(id, st)| (format!("object:o{id}"), (*st, format!("a k{} in orbit", id % 2))));
        parcels.chain(objects).collect()
    }
}

#[derive(Debug, Clone, PartialEq)]
struct Seen {
    subject: String,
    kind: &'static str,
    phrase: String,
}

/// Appeared and vanished first (by subject), then changed (by subject), at most twelve.
fn noticed(before: Option<&World>, now: &World, keep_changes: bool) -> Vec<Seen> {
    let Some(before) = before else { return Vec::new() };
    let (old, new) = (before.subjects(), now.subjects());
    let seen = |s: &String, kind: &'static str, phrase: &str| Seen { subject: s.clone(), kind, phrase: format!("{phrase} {kind}") };
    let mut moved: Vec<Seen> = new.iter().filter(|(k, _)| !old.contains_key(*k)).map(|(k, v)| seen(k, "appeared", &v.1)).collect();
    moved.extend(old.iter().filter(|(k, _)| !new.contains_key(*k)).map(|(k, v)| seen(k, "vanished", &v.1)));
    moved.sort_by(|a, b| a.subject.cmp(&b.subject));
    if keep_changes {
        moved.extend(new.iter().filter(|(k, v)| old.get(*k).is_some_and(|was| was.0 != v.0)).map(|(k, v)| seen(k, "changed", &v.1)));
    }
    moved.truncate(12);
    moved
}

fn memory_text(seen: &[Seen]) -> String {
    let top: Vec<&str> = seen.iter().take(5).map(|s| s.phrase.as_str()).collect();
    format!("I notice: {}.", top.join("; ")).chars().take(300).collect()
}

fn world() -> impl Strategy<Value = World> {
    let some = |ids: u8| prop::collection::btree_map(0..ids, 0u8..3, 0..16);
    prop_oneof![
        3 => (some(4), some(3)).prop_map(|(parcels, objects)| World { parcels, objects }),
        1 => (some(40), some(20)).prop_map(|(parcels, objects)| World { parcels, objects }),
        1 => Just(World::default()),
    ]
}

// ── the tracker alone ────────────────────────────────────────────────────────

/// P-SIGHT-03: the first reading notices nothing; each later one notices exactly what appeared,
/// vanished or changed since the reading before, at most twelve, comings and goings first.
#[test]
fn p_sight_03_the_tracker_notices_exactly_what_changed() {
    let case = (prop::collection::vec(world(), 1..12), prop::sample::select(vec![None, Some(0.0), Some(0.4), Some(0.5), Some(0.7)]));
    runner("P-SIGHT-03 tracker").run(&case, |(worlds, floor)| {
        let config = floor.map(|f| Value::Object(vec![("salience_floor".into(), Value::Float(f))]));
        let mut tracker = Aisthesis::from_config(config.as_ref()).unwrap();
        let mut before: Option<World> = None;
        for now in &worlds {
            let list = |body: String, key: &str| match json::parse(&body) {
                Some(Value::Object(o)) => match json::get(&o, key) { Some(Value::List(l)) => l.clone(), _ => Vec::new() },
                _ => Vec::new(),
            };
            let floor = floor.unwrap_or(0.0);
            let mut want = noticed(before.as_ref(), now, floor <= 0.4);
            if floor > 0.6 {
                want.clear();
            }
            let got: Vec<Seen> = tracker
                .perceive(&list(now.parcels_body(), "parcels"), &list(now.objects_body(), "objects"))
                .iter()
                .map(|p| Seen { subject: p.subject.clone(), kind: p.kind.as_str(), phrase: p.describe() })
                .collect();
            prop_assert_eq!(&got, &want);
            prop_assert_eq!(tracker.salient(), want.iter().filter(|s| s.kind != "changed").count());
            let text = if want.is_empty() { "Nothing new in the surroundings.".to_string() } else { memory_text(&want) };
            prop_assert_eq!(tracker.describe().chars().take(300).collect::<String>(), text);
            let Value::Object(snapshot) = tracker.snapshot() else { return Err(TestCaseError::fail("snapshot")) };
            prop_assert_eq!(json::get(&snapshot, "percept_count"), Some(&Value::Int(want.len() as i64)));
            prop_assert_eq!(json::get(&snapshot, "world_size"), Some(&Value::Int(now.subjects().len() as i64)));
            before = Some(now.clone());
        }
        Ok(())
    })
    .unwrap();
}

/// Any JSON value a feed could hold: strings, numbers, nulls, nested lists and objects.
fn junk() -> impl Strategy<Value = Value> {
    let leaf = prop_oneof![
        Just(Value::Null),
        any::<bool>().prop_map(Value::Bool),
        any::<i64>().prop_map(Value::Int),
        any::<f64>().prop_map(Value::Float),
        "\\PC{0,12}".prop_map(Value::Str),
    ];
    leaf.prop_recursive(3, 24, 6, |inner| {
        let key = prop::sample::select(vec!["id", "object_id", "parcel_id", "kind", "type", "name", "zone", "sector", "status", "owner", "structure", "x"]);
        prop_oneof![
            prop::collection::vec(inner.clone(), 0..5).prop_map(Value::List),
            prop::collection::btree_map(key, inner, 0..6).prop_map(|m| Value::Object(m.into_iter().map(|(k, v)| (k.to_string(), v)).collect())),
        ]
    })
}

/// P-SIGHT-02: whatever the feeds hold, the tracker takes it: no panic, at most twelve percepts,
/// and the same reading twice notices nothing.
#[test]
fn p_sight_02_any_feed_is_taken() {
    let feed = || prop::collection::vec(junk(), 0..30);
    runner("P-SIGHT-02 junk").run(&((feed(), feed()), (feed(), feed())), |(a, b)| {
        let mut tracker = Aisthesis::default();
        for (parcels, objects) in [&a, &b] {
            prop_assert!(tracker.perceive(parcels, objects).len() <= 12);
            let _ = (tracker.describe(), tracker.snapshot());
        }
        prop_assert!(tracker.perceive(&b.0, &b.1).is_empty());
        Ok(())
    })
    .unwrap();
}

// ── a Brain ticked on a Grid ─────────────────────────────────────────────────

/// How one feed answers at one tick.
#[derive(Debug, Clone, Copy, PartialEq)]
enum Answer {
    Good,
    Status(u16),
    Body(&'static str),
}

fn answer() -> impl Strategy<Value = Answer> {
    prop_oneof![
        8 => Just(Answer::Good),
        1 => prop::sample::select(vec![302u16, 401, 404, 500, 503]).prop_map(Answer::Status),
        1 => prop::sample::select(vec!["", "x", "[1]", "{}", "{\"parcels\": 5, \"objects\": \"no\"}"]).prop_map(Answer::Body),
    ]
}

#[derive(Default)]
struct Grid {
    parcels: (u16, String),
    objects: (u16, String),
    reads: Vec<String>,
    posts: usize,
}

async fn serve(State(g): State<Arc<Mutex<Grid>>>, req: Request) -> Response {
    let mut grid = g.lock().unwrap();
    let (status, body) = match req.uri().path() {
        path @ "/api/v1/civic/parcels" => {
            grid.reads.push(path.to_string());
            grid.parcels.clone()
        }
        path @ "/api/v1/orbital/objects" => {
            grid.reads.push(path.to_string());
            grid.objects.clone()
        }
        "/api/v1/brain/actions" => {
            grid.posts += 1;
            (200, "{}".to_string())
        }
        _ => (404, String::new()),
    };
    let mut r = Response::new(axum::body::Body::from(body));
    *r.status_mut() = axum::http::StatusCode::from_u16(status).unwrap();
    r
}

const KAI: &str = "identity: {name: Kai, archetype: The Listener}\npsyche:\n  values: [curiosity]\n";

fn brain_on(url: &str, dir: &std::path::Path) -> Arc<Brain> {
    let brain = Brain::open(&Settings {
        yaml: KAI.into(),
        did: "did:noesis:nous:kai".into(),
        grid_name: "genesis".into(),
        location: "Agora Central".into(),
        data_dir: Some(dir.to_path_buf()),
        llm: LlmSettings { provider: Provider::Ollama { host: "http://127.0.0.1:9".into() }, model: "qwen3:4b".into() },
    })
    .unwrap();
    let tokens = Arc::new(TokenManager::new("did:noesis:nous:kai", "did:civic:genesis:0001", enroll::key_from_seed(&[7; 32])));
    assert!(brain.grid.set(Arc::new(GridLink::new(url, tokens))).is_ok());
    Arc::new(brain)
}

fn noticed_memories(brain: &Brain) -> Vec<(String, i64)> {
    let mut found: Vec<(String, i64)> = brain
        .with_memory(|conn| store::recent_memories(conn, 10_000))
        .unwrap()
        .into_iter()
        .filter_map(|m| match (m.content, m.tick) {
            (Value::Str(content), Value::Int(tick)) if content.starts_with("I notice") => Some((content, tick)),
            _ => None,
        })
        .collect();
    found.sort_by_key(|(_, tick)| *tick);
    found
}

/// P-SIGHT-01 … 04: ticks on a Grid whose feeds change and fail at any moment.
#[test]
fn p_sight_01_to_04_a_brain_on_a_grid() {
    let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
    let grid = Arc::new(Mutex::new(Grid::default()));
    let (url, server) = rt.block_on(async {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let app = axum::Router::new().fallback(serve).with_state(grid.clone());
        (url, tokio::spawn(async move { axum::serve(listener, app).await.unwrap() }))
    });
    // (the world, how each feed answers, a restart of the cycle markers before this tick)
    let step = (world(), answer(), answer(), prop::bool::weighted(0.03));
    let steps = prop::collection::vec(step, 1..70);
    let total = Mutex::new((0u64, 0u64, 0u64, 0u64));
    runner("P-SIGHT-01..04").run(&steps, |steps| {
        let tmp = tempfile::tempdir().unwrap();
        let outcome: Result<(), TestCaseError> = rt.block_on(async {
            let brain = brain_on(&url, tmp.path());
            let (mut cache, mut model): (Option<World>, Option<World>) = (None, None);
            let mut memories: Vec<(String, i64)> = Vec::new();
            for (i, (now, parcels, objects, restart)) in steps.iter().enumerate() {
                let tick = i as i64 + 1;
                let serve_as = |how: Answer, good: String| match how {
                    Answer::Good => (200, good),
                    Answer::Status(s) => (s, good),
                    Answer::Body(b) => (200, b.to_string()),
                };
                {
                    let mut g = grid.lock().unwrap();
                    g.parcels = serve_as(*parcels, now.parcels_body());
                    g.objects = serve_as(*objects, now.objects_body());
                    g.reads.clear();
                    g.posts = 0;
                }
                if *restart {
                    brain.reset_tick_markers();
                }
                let mut mood = brain.lock_thymos().clone();
                prop_assert!(brain.tick(tick).await, "P-SIGHT-02: the tick runs");
                brain.settle().await;
                // P-SIGHT-01: both feeds on calls 1, 21, 41 …; nothing in between
                let call = i + 1;
                let due = call % 20 == 1;
                let reads = grid.lock().unwrap().reads.clone();
                let want_reads: &[&str] = if due { &["/api/v1/civic/parcels", "/api/v1/orbital/objects"] } else { &[] };
                prop_assert_eq!(reads, want_reads, "call {}", call);
                if due {
                    let mut seen = now.clone();
                    if *parcels != Answer::Good {
                        seen.parcels.clear();
                        total.lock().unwrap().3 += 1;
                    }
                    if *objects != Answer::Good {
                        seen.objects.clear();
                    }
                    cache = Some(seen);
                    total.lock().unwrap().1 += 1;
                }
                // P-SIGHT-02: the batch still goes out
                prop_assert_eq!(grid.lock().unwrap().posts, 1);
                // P-SIGHT-03, P-SIGHT-04: what is noticed becomes one memory and stirs curiosity
                let now_seen = cache.clone().unwrap();
                let want = noticed(model.as_ref(), &now_seen, true);
                model = Some(now_seen);
                let salient = want.iter().filter(|s| s.kind != "changed").count();
                mood.decay();
                if salient > 0 {
                    memories.push((memory_text(&want), tick));
                    mood.feel(Emotion::Curiosity, (0.1 * salient as f64).min(0.3), "perceived change");
                    total.lock().unwrap().2 += 1;
                }
                total.lock().unwrap().0 += 1;
                prop_assert_eq!(noticed_memories(&brain), memories.clone(), "tick {}", tick);
                let after = brain.lock_thymos().clone();
                prop_assert_eq!(after.intensities, mood.intensities, "tick {}", tick);
                prop_assert_eq!(&after.last_trigger, &mood.last_trigger);
                let Value::Object(snapshot) = brain.lock_mind().aisthesis.snapshot() else { return Err(TestCaseError::fail("snapshot")) };
                prop_assert_eq!(json::get(&snapshot, "percept_count"), Some(&Value::Int(want.len() as i64)));
            }
            Ok(())
        });
        outcome
    })
    .unwrap();
    let (ticks, reads, noticed, failed) = *total.lock().unwrap();
    eprintln!("ticks={ticks} readings={reads} readings_remembered={noticed} failed_parcel_readings={failed}");
    assert!(reads > 0 && noticed > 0 && failed > 0);
    server.abort();
}

/// P-SIGHT-02: a Grid that cannot be reached at all does not stop the tick either.
#[test]
fn p_sight_02_an_unreachable_grid_does_not_stop_the_tick() {
    let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
    rt.block_on(async {
        let tmp = tempfile::tempdir().unwrap();
        let brain = brain_on("http://127.0.0.1:9", tmp.path());
        for tick in 1..=25 {
            assert!(brain.tick(tick).await);
            brain.settle().await;
        }
        assert_eq!(brain.lock_mind().reflection_counter, 25);
        assert_eq!(brain.lock_mind().sight, Some((Vec::new(), Vec::new())));
        assert!(noticed_memories(&brain).is_empty());
    });
}

/// P-SIGHT-01: a Brain that is not on a Grid reads nothing.
#[test]
fn p_sight_01_off_a_grid_nothing_is_read() {
    let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
    rt.block_on(async {
        let tmp = tempfile::tempdir().unwrap();
        let brain = Arc::new(
            Brain::open(&Settings {
                yaml: KAI.into(),
                did: "did:noesis:nous:kai".into(),
                grid_name: "genesis".into(),
                location: "Agora Central".into(),
                data_dir: Some(tmp.path().to_path_buf()),
                llm: LlmSettings { provider: Provider::Ollama { host: "http://127.0.0.1:9".into() }, model: "qwen3:4b".into() },
            })
            .unwrap(),
        );
        for tick in 1..=25 {
            assert!(brain.tick(tick).await);
            brain.settle().await;
        }
        let mind = brain.lock_mind();
        assert_eq!((mind.sight.clone(), mind.sight_counter), (None, 0));
    });
}
