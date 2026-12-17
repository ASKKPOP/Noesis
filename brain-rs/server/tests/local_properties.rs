//! Property tests for the Rust Brain's read routes, on the real code (port piece P1).
//! P-LOCALRS-01 … P-LOCALRS-05; P-LOCALRS-06 (same answers as the Python Brain) is the
//! differential test `brain/test/test_local_http_properties.py`.
//!
//! Seed: `PBT_SEED` repeats a run (it is printed either way). Cases: `PBT_CASES` (default 1000).

use std::path::Path;
use std::sync::Arc;

use axum::body::Body;
use axum::http::Request;
use http_body_util::BodyExt;
use noesis_brain::isotime::read_back;
use noesis_brain::pyint::{decimal_digit, parse_int};
use noesis_brain_server::brain::{Brain, Settings};
use noesis_brain_server::http::{memory_limit, router, App};
use noesis_brain_server::transcribe::Cohere;
use noesis_brain_server::store::paths;
use proptest::prelude::*;
use proptest::test_runner::{Config, RngAlgorithm, TestRng, TestRunner};
use rusqlite::Connection;
use serde_json::Value as J;
use tower::ServiceExt;

const SECRET: &str = "prop-secret-0f3a";

fn runner(name: &str) -> TestRunner {
    let seed: u64 = std::env::var("PBT_SEED").ok().and_then(|s| s.parse().ok()).unwrap_or_else(rand_seed);
    let cases: u32 = std::env::var("PBT_CASES").ok().and_then(|s| s.parse().ok()).unwrap_or(1000);
    eprintln!("[{name}] PBT_SEED={seed} PBT_CASES={cases}");
    let mut bytes = [0u8; 32];
    bytes[..8].copy_from_slice(&seed.to_le_bytes());
    let config = Config { cases, failure_persistence: None, max_shrink_iters: 2000, ..Config::default() };
    TestRunner::new_with_rng(config, TestRng::from_seed(RngAlgorithm::ChaCha, &bytes))
}

fn rand_seed() -> u64 {
    use std::hash::{BuildHasher, Hasher};
    let mut h = std::collections::hash_map::RandomState::new().build_hasher();
    h.write_u64(std::process::id() as u64);
    h.finish()
}

fn rt() -> tokio::runtime::Runtime {
    tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap()
}

fn open(dir: &Path, yaml: &str) -> Brain {
    Brain::open(&Settings {
        yaml: yaml.to_string(),
        did: "did:noesis:nous:prop".into(),
        grid_name: "genesis".into(),
        location: "Agora Central".into(),
        data_dir: Some(dir.to_path_buf()),
        llm: Default::default(),
    })
    .unwrap()
}

async fn ask(app: &axum::Router, method: &str, uri: &str, secret: Option<&str>) -> (u16, String) {
    let mut b = Request::builder().method(method).uri(uri);
    if let Some(s) = secret {
        b = b.header("X-Brain-Secret", s);
    }
    let res = app.clone().oneshot(b.body(Body::empty()).unwrap()).await.unwrap();
    let status = res.status().as_u16();
    let body = String::from_utf8(res.into_body().collect().await.unwrap().to_bytes().to_vec()).unwrap();
    (status, body)
}

fn writer(dir: &Path) -> Connection {
    Connection::open(dir.join("nous.db")).unwrap()
}

fn header_text() -> impl Strategy<Value = String> {
    prop_oneof![
        Just(SECRET.to_string()),
        Just(format!("{SECRET} ")),
        Just(format!("\t{SECRET}\t ")),
        Just(format!("{SECRET} x")),
        Just(SECRET[..SECRET.len() - 1].to_string()),
        Just(format!("{SECRET}x")),
        Just(SECRET.to_uppercase()),
        Just(String::new()),
        "[ -~]{0,24}",
    ]
}

/// P-LOCALRS-01: 200 only with the exact secret on a read route with GET or HEAD; routing
/// (404, 405) is decided before the secret; a wrong secret gets 401 and no Nous data.
#[test]
fn p_localrs_01_secret_gate_and_routing() {
    let tmp = tempfile::tempdir().unwrap();
    let app = router(Arc::new(App { brain: Arc::new(open(tmp.path(), "identity: {name: Gate}\n")), secret: SECRET.into(), streaming: Default::default(), cohere: Cohere::from_env(&|_| None) }));
    let rt = rt();
    let paths = prop_oneof![
        Just("/local/state"), Just("/local/memory/recent"), Just("/local/wiki/pages"),
        Just("/local/state/"), Just("/local/%73tate"), Just("/LOCAL/state"), Just("/local"), Just("/"),
        Just("/local/memory%2Frecent"), Just("/local/chat"), Just("/local/nothing"),
    ];
    let methods = prop_oneof![Just("GET"), Just("HEAD"), Just("POST"), Just("PUT"), Just("DELETE"), Just("PATCH")];
    runner("P-LOCALRS-01")
        .run(&(paths, methods, proptest::option::of(header_text())), |(path, method, secret)| {
            let (status, body) = rt.block_on(ask(&app, method, path, secret.as_deref()));
            let decoded = path.replace("%73", "s");
            let route = ["/local/state", "/local/memory/recent", "/local/wiki/pages"].contains(&decoded.as_str());
            let read = method == "GET" || method == "HEAD";
            // spaces and tabs around a header value are not part of it (RFC 9110)
            let right_secret = secret.as_deref().is_some_and(|s| s.trim_matches([' ', '\t']) == SECRET);
            if status == 200 {
                prop_assert!(route && read && right_secret, "200 for {method} {path} {secret:?}");
            }
            if !route && path != "/local/chat" {
                prop_assert_eq!(status, 404, "{} {}", method, path);
            }
            if route && !read {
                prop_assert_eq!(status, 405);
            }
            if route && read && !right_secret {
                prop_assert_eq!(status, 401);
                // a HEAD answer carries no body
                prop_assert_eq!(body, if method == "HEAD" { "" } else { "401: Unauthorized" });
            }
            Ok(())
        })
        .unwrap();
}

/// A timestamp in one of the forms the Brain stores, and the text Python writes back for it.
fn timestamp() -> impl Strategy<Value = (String, String)> {
    (
        1u32..=9999, 1u32..=12, 1u32..=31, 0u32..24, 0u32..60, 0u32..60,
        prop_oneof![Just(None), (1usize..=6, 0u32..1_000_000).prop_map(Some)],
        prop_oneof![Just(0u8), Just(1), Just(2), Just(3)], // none, Z, ±HH:MM, ±HH:MM:SS(.f)
        (any::<bool>(), 0u32..86_400, 0u32..1_000_000),
        any::<bool>(),
    )
        .prop_filter_map("a real date", |(y, mo, d, h, mi, s, frac, tz, (neg, off, off_us), space)| {
            let leap = y % 4 == 0 && (y % 100 != 0 || y % 400 == 0);
            let days = [31, if leap { 29 } else { 28 }, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][mo as usize - 1];
            if d > days {
                return None;
            }
            let mut text = format!("{y:04}-{mo:02}-{d:02}{}{h:02}:{mi:02}:{s:02}", if space { ' ' } else { 'T' });
            let mut want = format!("{y:04}-{mo:02}-{d:02}T{h:02}:{mi:02}:{s:02}");
            if let Some((digits, value)) = frac {
                let shown = format!("{value:06}")[..digits].to_string();
                text.push('.');
                text.push_str(&shown);
                let micro: u32 = format!("{shown:0<6}").parse().unwrap();
                if micro != 0 {
                    want.push_str(&format!(".{micro:06}"));
                }
            }
            let sign = if neg { '-' } else { '+' };
            match tz {
                1 => {
                    text.push('Z');
                    want.push_str("+00:00");
                }
                2 => {
                    let off = off / 60 * 60;
                    text.push_str(&format!("{sign}{:02}:{:02}", off / 3600, off / 60 % 60));
                    want.push_str(&if off == 0 { "+00:00".to_string() } else { format!("{sign}{:02}:{:02}", off / 3600, off / 60 % 60) });
                }
                3 => {
                    text.push_str(&format!("{sign}{:02}:{:02}:{:02}.{off_us:06}", off / 3600, off / 60 % 60, off % 60));
                    if off == 0 {
                        want.push_str("+00:00");
                    } else {
                        want.push_str(&format!("{sign}{:02}:{:02}", off / 3600, off / 60 % 60));
                        if off % 60 != 0 || off_us != 0 {
                            want.push_str(&format!(":{:02}", off % 60));
                        }
                        if off_us != 0 {
                            want.push_str(&format!(".{off_us:06}"));
                        }
                    }
                }
                _ => {}
            }
            Some((text, want))
        })
}

/// P-LOCALRS-04: every stored form reads back as Python writes it, reading back twice
/// changes nothing, and any other text is refused without a panic.
#[test]
fn p_localrs_04_timestamps_read_back() {
    runner("P-LOCALRS-04 timestamps")
        .run(&timestamp(), |(text, want)| {
            let got = read_back(&text);
            prop_assert_eq!(got.as_deref(), Some(want.as_str()), "read_back({:?})", text);
            prop_assert_eq!(read_back(&want), Some(want.clone()));
            Ok(())
        })
        .unwrap();
    runner("P-LOCALRS-04 any text")
        .run(&"\\PC{0,40}", |text| {
            if let Some(out) = read_back(&text) {
                prop_assert_eq!(read_back(&out), Some(out.clone()), "not stable for {:?}", text);
            }
            Ok(())
        })
        .unwrap();
}

/// One character of a limit, with the value Python's int() gives it (digit) or none.
fn limit_text() -> impl Strategy<Value = (String, Option<i64>)> {
    let digit_blocks = prop_oneof![Just(0x30u32), Just(0x660), Just(0x966), Just(0xff10), Just(0x1d7ce)];
    let digit = (digit_blocks, 0u32..10).prop_map(|(zero, d)| (char::from_u32(zero + d).unwrap(), d as i64));
    let space = prop_oneof![Just(' '), Just('\t'), Just('\u{a0}'), Just('\u{2003}'), Just('\u{3000}'), Just('\u{1c}')];
    (
        proptest::collection::vec(space.clone(), 0..3),
        prop_oneof![Just(""), Just("+"), Just("-")],
        proptest::collection::vec((digit, proptest::bool::weighted(0.2)), 1..8),
        proptest::collection::vec(space, 0..3),
        prop_oneof![8 => Just(None), 1 => Just(Some('_')), 1 => Just(Some('x')), 1 => Just(Some('.'))],
    )
        .prop_map(|(lead, sign, digits, trail, spoil)| {
            let mut text: String = lead.into_iter().collect();
            text.push_str(sign);
            let mut value: i64 = 0;
            for (i, ((c, d), underscore)) in digits.iter().enumerate() {
                if *underscore && i > 0 {
                    text.push('_');
                }
                text.push(*c);
                value = value * 10 + d;
            }
            if let Some(bad) = spoil {
                text.push(bad); // a trailing `_`, letter or dot: int() refuses
            }
            text.extend(trail);
            let expected = if spoil.is_some() { None } else { Some(if sign == "-" { -value } else { value }) };
            (text, expected)
        })
}

/// P-LOCALRS-04 (the limit): Python's int() of the text, and the page size it gives.
#[test]
fn p_localrs_04_limit_reads_as_python_int() {
    runner("P-LOCALRS-04 limit")
        .run(&limit_text(), |(text, expected)| {
            prop_assert_eq!(parse_int(&text), expected, "int({:?})", text);
            let size = memory_limit(Some(&text));
            prop_assert!((1..=200).contains(&size));
            prop_assert_eq!(size, expected.unwrap_or(50).clamp(1, 200));
            Ok(())
        })
        .unwrap();
    // every Unicode digit block, each digit
    for code in 0..=0x10FFFFu32 {
        if let Some(c) = char::from_u32(code) {
            if let Some(d) = decimal_digit(c) {
                assert_eq!(parse_int(&c.to_string()), Some(d as i64));
            }
        }
    }
}

#[derive(Debug, Clone)]
enum Step {
    Write { at: String, kind: usize, content: String, importance: f64, tick: i64 },
    Read { limit: Option<String> },
    Wiki { category: String },
    AddPage { category: usize, title: String, at: String },
    Restart,
}

fn step() -> impl Strategy<Value = Step> {
    let at = || timestamp().prop_map(|(text, _)| text);
    prop_oneof![
        4 => (at(), 0usize..4, "\\PC{0,12}", -1e3f64..1e3, any::<i64>())
            .prop_map(|(at, kind, content, importance, tick)| Step::Write { at, kind, content, importance, tick }),
        3 => proptest::option::of(prop_oneof![limit_text().prop_map(|(t, _)| t), "[0-9]{1,4}", Just("abc".to_string())])
            .prop_map(|limit| Step::Read { limit }),
        2 => prop_oneof![
            Just(String::new()), Just("concept".to_string()), Just("place".to_string()),
            Just("research".to_string()), Just("Concept".to_string()), "[a-z_]{1,10}",
        ].prop_map(|category| Step::Wiki { category }),
        2 => (0usize..CATEGORIES.len(), "[a-zA-Z0-9 가-힣]{1,8}", at()).prop_map(|(category, title, at)| Step::AddPage { category, title, at }),
        1 => Just(Step::Restart),
    ]
}

fn table_dump(dir: &Path) -> Vec<String> {
    paths(dir, "did:noesis:nous:prop")
        .iter()
        .flat_map(|p| {
            let conn = Connection::open(p).unwrap();
            let tables: Vec<String> = conn
                .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
                .unwrap()
                .query_map([], |r| r.get(0))
                .unwrap()
                .map(Result::unwrap)
                .collect();
            let mut out = Vec::new();
            for t in tables {
                let mut stmt = conn.prepare(&format!("SELECT * FROM \"{t}\"")).unwrap();
                let n = stmt.column_count();
                let mut rows: Vec<String> = stmt
                    .query_map([], |r| Ok((0..n).map(|i| format!("{:?}", r.get_ref(i).unwrap())).collect::<Vec<_>>().join("|")))
                    .unwrap()
                    .map(Result::unwrap)
                    .collect();
                rows.sort();
                out.push(format!("{t}: {}", rows.join(";")));
            }
            out
        })
        .collect()
}

const KINDS: [&str; 4] = ["observation", "conversation", "reflection", "event"];
const CATEGORIES: [&str; 8] = ["nous", "concept", "place", "skill", "belief", "self_model", "learned", "research"];

/// P-LOCALRS-02, P-LOCALRS-03, P-LOCALRS-05, stateful: memories and pages written by another program at any
/// time, reads of every kind, restarts. After every read: the page is the newest min(L, n)
/// newest first and nests inside every larger page; a wiki answer is exactly its category,
/// by title; a restart changes no row.
#[test]
fn p_localrs_02_03_05_stateful_reads() {
    let rt = rt();
    runner("P-LOCALRS-02/03/05 stateful")
        .run(&proptest::collection::vec(step(), 1..25), |steps| {
            let tmp = tempfile::tempdir().unwrap();
            let dir = tmp.path().join("data");
            let mut app = router(Arc::new(App { brain: Arc::new(open(&dir, "{}\n")), secret: SECRET.into(), streaming: Default::default(), cohere: Cohere::from_env(&|_| None) }));
            let w = writer(&dir);
            let mut stored: Vec<String> = Vec::new(); // created_at text of every memory
            let mut pages: Vec<(String, String)> = Vec::new(); // (category, title)
            for step in steps {
                match step {
                    Step::Write { at, kind, content, importance, tick } => {
                        w.execute(
                            "INSERT INTO memories (memory_type, content, importance, source_did, location, tick, created_at) VALUES (?, ?, ?, '', '', ?, ?)",
                            rusqlite::params![KINDS[kind], content, importance, tick, at],
                        ).unwrap();
                        stored.push(at);
                    }
                    Step::AddPage { category, title, at } => {
                        if pages.iter().any(|(_, t)| *t == title) {
                            continue; // titles are unique in the schema
                        }
                        w.execute(
                            "INSERT INTO wiki_pages (title, category, content, updated_at, created_at) VALUES (?, ?, 'x', ?, ?)",
                            rusqlite::params![title, CATEGORIES[category], at, at],
                        ).unwrap();
                        pages.push((CATEGORIES[category].to_string(), title));
                    }
                    Step::Read { limit } => {
                        let uri = match &limit {
                            None => "/local/memory/recent".to_string(),
                            Some(l) => format!("/local/memory/recent?limit={}", pct(l)),
                        };
                        let (status, body) = rt.block_on(ask(&app, "GET", &uri, Some(SECRET)));
                        prop_assert_eq!(status, 200);
                        let doc: J = serde_json::from_str(&body).unwrap();
                        let got: Vec<String> = doc["memories"].as_array().unwrap().iter().map(|m| m["created_at"].as_str().unwrap().to_string()).collect();
                        let size = memory_limit(limit.as_deref()) as usize;
                        prop_assert_eq!(got.len(), size.min(stored.len()));
                        prop_assert_eq!(doc["count"].as_u64().unwrap() as usize, got.len());
                        // newest first by stored text; the page is the newest ones
                        let mut sorted = stored.clone();
                        sorted.sort_by(|a, b| b.cmp(a));
                        let shown: Vec<String> = sorted[..got.len()].iter().map(|t| read_back(t).unwrap()).collect();
                        prop_assert_eq!(&got, &shown);
                        // a page of one is the start of this page
                        let (_, one) = rt.block_on(ask(&app, "GET", "/local/memory/recent?limit=1", Some(SECRET)));
                        let one: J = serde_json::from_str(&one).unwrap();
                        if let Some(first) = one["memories"].as_array().unwrap().first() {
                            prop_assert_eq!(first, &doc["memories"][0]);
                        }
                    }
                    Step::Wiki { category } => {
                        let uri = if category.is_empty() { "/local/wiki/pages".to_string() } else { format!("/local/wiki/pages?category={category}") };
                        let (status, body) = rt.block_on(ask(&app, "GET", &uri, Some(SECRET)));
                        if !category.is_empty() && !CATEGORIES.contains(&category.as_str()) {
                            prop_assert_eq!(status, 400);
                            prop_assert_eq!(body, format!("unknown category: {category}"));
                            continue;
                        }
                        prop_assert_eq!(status, 200);
                        let doc: J = serde_json::from_str(&body).unwrap();
                        let got: Vec<(String, String)> = doc["pages"].as_array().unwrap().iter()
                            .map(|p| (p["category"].as_str().unwrap().to_string(), p["title"].as_str().unwrap().to_string()))
                            .collect();
                        let mut want: Vec<(String, String)> = pages.iter().filter(|(c, _)| category.is_empty() || *c == category).cloned().collect();
                        let mut got_sorted = got.clone();
                        want.sort();
                        got_sorted.sort();
                        prop_assert_eq!(&got_sorted, &want, "the category's pages, all of them");
                        if !category.is_empty() {
                            let titles: Vec<&String> = got.iter().map(|(_, t)| t).collect();
                            prop_assert!(titles.windows(2).all(|w| w[0].as_bytes() <= w[1].as_bytes()), "by title");
                        }
                    }
                    Step::Restart => {
                        let before = table_dump(&dir);
                        drop(app);
                        app = router(Arc::new(App { brain: Arc::new(open(&dir, "{}\n")), secret: SECRET.into(), streaming: Default::default(), cohere: Cohere::from_env(&|_| None) }));
                        prop_assert_eq!(table_dump(&dir), before, "a restart changed a row");
                    }
                }
            }
            Ok(())
        })
        .unwrap();
}

/// Percent-encode every byte that is not an unreserved ASCII character.
fn pct(s: &str) -> String {
    s.bytes()
        .map(|b| if b.is_ascii_alphanumeric() || b"-._~".contains(&b) { (b as char).to_string() } else { format!("%{b:02X}") })
        .collect()
}

/// P-DISCAPPLY-02: only authenticated batches of fresh, valid pages extend the wiki.
/// A collision at the end of a batch must leave every earlier title free for reuse.
#[test]
fn p_discapply_02_create_wiki_pages() {
    use serde_json::json;
    use std::collections::BTreeMap;
    let tmp = tempfile::tempdir().unwrap();
    let app = router(Arc::new(App {
        brain: Arc::new(open(tmp.path(), "identity: {name: Writer}\n")), secret: SECRET.into(),
        streaming: Default::default(), cohere: Cohere::from_env(&|_| None),
    }));
    let db = writer(tmp.path());
    let rt = rt();
    let batch = (0..12u8, prop::collection::vec(0..24u8, 1..=10), "[a-z가-힣]{1,16}");
    runner("P-DISCAPPLY-02").run(&prop::collection::vec(batch, 2..=5), |steps| {
        db.execute("DELETE FROM wiki_pages", []).unwrap();
        let mut known = BTreeMap::new();
        for (mode, ids, word) in steps {
            let mut pages: Vec<_> = ids.iter().map(|id| json!({"title":format!("Page {id}"), "content":word})).collect();
            let mut next = known.clone();
            let fresh = ids.iter().all(|id| next.insert(format!("Page {id}"), word.clone()).is_none());
            let expected = match mode {
                0 => 401,
                1 => 405,
                2 => { pages.clear(); 400 }
                3 => { pages.resize(11, pages[0].clone()); 400 }
                4 => { pages.last_mut().unwrap()["content"] = json!(" \n"); 400 }
                5 => { pages.last_mut().unwrap()["title"] = json!("가".repeat(101)); 400 }
                6 => { pages.last_mut().unwrap()["content"] = json!("x".repeat(4001)); 400 }
                _ if !fresh => 409,
                _ => 200,
            };
            let req = Request::builder().uri("/local/wiki/create")
                .method(if mode == 1 { "GET" } else { "POST" })
                .header("X-Brain-Secret", if mode == 0 { "wrong" } else { SECRET })
                .body(Body::from(json!({"pages":pages}).to_string())).unwrap();
            let response = rt.block_on(app.clone().oneshot(req)).unwrap();
            prop_assert_eq!(response.status().as_u16(), expected);
            if expected == 200 {
                let body = rt.block_on(response.into_body().collect()).unwrap().to_bytes();
                prop_assert_eq!(serde_json::from_slice::<J>(&body).unwrap(), json!({"created":ids.len()}));
                known = next;
            }
            let (status, body) = rt.block_on(ask(&app, "GET", "/local/wiki/pages", Some(SECRET)));
            prop_assert_eq!(status, 200);
            let result = serde_json::from_str::<J>(&body).unwrap();
            let actual: BTreeMap<_, _> = result["pages"].as_array().unwrap().iter().map(|p| {
                (p["title"].as_str().unwrap().to_owned(), p["content"].as_str().unwrap().to_owned())
            }).collect();
            prop_assert_eq!(&actual, &known);
        }
        Ok(())
    }).unwrap();
}

/// P-DISCAPPLY-02, seed 121301. A forced commit on conflict leaked Page 7 after [7,7].
#[tokio::test]
async fn duplicate_wiki_page_rolls_back_and_leaves_titles_available() {
    use serde_json::json;
    let tmp = tempfile::tempdir().unwrap();
    let app = router(Arc::new(App {
        brain: Arc::new(open(tmp.path(), "identity: {name: Writer}\n")), secret: SECRET.into(),
        streaming: Default::default(), cohere: Cohere::from_env(&|_| None),
    }));
    let page = json!({"title":"Page 7","content":"a"});
    let max_page = json!({"title":"가".repeat(100),"content":"🌍".repeat(4000)});
    for (key, pages, status) in [
        ("wrong", json!([{"title":"Page 0","content":"가"}]), 401),
        (SECRET, json!([page, page]), 409),
        (SECRET, json!([page, max_page]), 200),
        (SECRET, json!([{"title":"Page 8","content":"b"}, page]), 409),
    ] {
        let request = Request::builder().method("POST").uri("/local/wiki/create")
            .header("X-Brain-Secret", key).body(Body::from(json!({"pages":pages}).to_string())).unwrap();
        assert_eq!(app.clone().oneshot(request).await.unwrap().status().as_u16(), status);
    }
    let (status, body) = ask(&app, "GET", "/local/wiki/pages", Some(SECRET)).await;
    assert_eq!(status, 200);
    assert_eq!(serde_json::from_str::<J>(&body).unwrap()["count"], 2);
}
