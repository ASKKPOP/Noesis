//! P-ENROLL-02 on the Rust Brain's enrolment (port piece P2, D-V3-39), against a scripted Grid, over
//! generated answer sequences. Enrolling never ends on what time can fix: a pending approval or a
//! busy Grid (429, 5xx, an HTML error page) makes the Brain ask again; only a refusal ends it, with
//! nothing cached; an issued Civic-DID is cached only once the token key is registered. Every request
//! carries the same Brain key. Correctness-critical (Civic-DID path, D-V3-33): run with 10 seeds.
//!
//! Seed: `PBT_SEED` (printed). Cases: `PBT_CASES` (default 1000).

mod stub;

use std::sync::{Arc, Mutex};
use std::time::Duration;

use noesis_brain::enroll;
use noesis_brain_server::grid::{self, Refused, TokenManager};
use proptest::prelude::*;
use proptest::test_runner::{Config, RngAlgorithm, TestRng, TestRunner};
use serde_json::{json, Value as J};
use stub::Stub;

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

/// One Grid answer to the Civic-DID request, and what it means.
#[derive(Debug, Clone, Copy, PartialEq)]
enum Ask { Pending, Busy429, Busy503, Html502, Issued201, Issued409, Refused400, Refused403 }

fn ask_reply(a: Ask) -> J {
    match a {
        Ask::Pending => json!({"status": 403, "body": "{\"error\":\"portal_approval_required\"}"}),
        Ask::Busy429 => json!({"status": 429, "body": "{}"}),
        Ask::Busy503 => json!({"status": 503, "body": "{\"error\":\"down\"}"}),
        Ask::Html502 => json!({"status": 502, "body": "<html>502 Bad Gateway</html>"}),
        Ask::Issued201 => json!({"status": 201, "body": "{\"civic_did\":\"did:civic:genesis:0001\"}"}),
        Ask::Issued409 => json!({"status": 409, "body": "{\"error\":\"already_registered\",\"civic_did\":\"did:civic:genesis:0001\"}"}),
        Ask::Refused400 => json!({"status": 400, "body": "{\"error\":\"bad_oath\"}"}),
        Ask::Refused403 => json!({"status": 403, "body": "{\"error\":\"key_mismatch\"}"}),
    }
}

fn ends(a: Ask) -> bool {
    matches!(a, Ask::Issued201 | Ask::Issued409 | Ask::Refused400 | Ask::Refused403)
}

#[derive(Debug, Clone, Copy, PartialEq)]
enum Reg { Ok, Busy, Refused }

fn reg_reply(r: Reg) -> J {
    match r {
        Reg::Ok => json!({"status": 200, "body": "{\"ok\":true}"}),
        Reg::Busy => json!({"status": 500, "body": "oops"}),
        Reg::Refused => json!({"status": 401, "body": "{\"error\":\"bad_signature\"}"}),
    }
}

fn asks() -> impl Strategy<Value = Vec<Ask>> {
    let waiting = prop::sample::select(vec![Ask::Pending, Ask::Busy429, Ask::Busy503, Ask::Html502]);
    let last = prop::sample::select(vec![Ask::Issued201, Ask::Issued409, Ask::Refused400, Ask::Refused403]);
    (prop::collection::vec(waiting, 0..5), last).prop_map(|(mut w, l)| {
        w.push(l);
        w
    })
}

fn regs() -> impl Strategy<Value = Vec<Reg>> {
    (prop::collection::vec(Just(Reg::Busy), 0..4), prop::sample::select(vec![Reg::Ok, Reg::Refused])).prop_map(|(mut w, l)| {
        w.push(l);
        w
    })
}

#[test]
fn p_enroll_02_only_a_refusal_ends_it_and_nothing_is_cached_unless_registered() {
    let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
    runner("P-ENROLL-02 rust").run(&(asks(), regs(), any::<bool>()), |(asks, regs, cached)| {
        let dir = tempfile::tempdir().unwrap();
        if cached {
            std::fs::write(dir.path().join(enroll::CIVIC_DID_FILENAME), "did:civic:genesis:cached\n").unwrap();
        }
        let key = grid::load_or_create_key(dir.path()).unwrap();
        let (out, sent, said) = rt.block_on(async {
            let stub = Stub::start(&json!({
                "POST /api/v1/registry/civic-did/request": asks.iter().map(|a| ask_reply(*a)).collect::<Vec<_>>(),
                "POST /api/v1/brain/token/register": regs.iter().map(|r| reg_reply(*r)).collect::<Vec<_>>(),
            }))
            .await;
            let said = Arc::new(Mutex::new(Vec::new()));
            let s2 = said.clone();
            let say = move |line: String| s2.lock().unwrap().push(line);
            let out = grid::enroll_with(&reqwest::Client::new(), &stub.url, "did:noesis:nous:june", dir.path(), &key, None, Duration::ZERO, &say).await;
            let lines = said.lock().unwrap().clone();
            (out, stub.sent(), lines)
        });
        let civic_requests: Vec<&J> = sent.iter().filter(|r| r["path"] == "/api/v1/registry/civic-did/request").collect();
        let registrations: Vec<&J> = sent.iter().filter(|r| r["path"] == "/api/v1/brain/token/register").collect();
        let cached_now = grid::load_cached_civic_did(dir.path());

        // Phase 1: the Civic-DID, asked until an answer ends it (skipped when one is cached).
        let issued = if cached {
            prop_assert!(civic_requests.is_empty());
            true
        } else {
            let decided = asks.iter().position(|a| ends(*a)).unwrap();
            prop_assert_eq!(civic_requests.len(), decided + 1, "asked again exactly while the answer was waitable");
            matches!(asks[decided], Ask::Issued201 | Ask::Issued409)
        };
        if !issued {
            prop_assert!(matches!(out, Err(Refused(_))));
            prop_assert!(registrations.is_empty());
            prop_assert_eq!(cached_now, None, "nothing cached after a refusal");
        } else {
            // Phase 2: the token key, registered until done or refused.
            let decided = regs.iter().position(|r| *r != Reg::Busy).unwrap();
            prop_assert_eq!(registrations.len(), decided + 1);
            let want = if cached { "did:civic:genesis:cached" } else { "did:civic:genesis:0001" };
            if regs[decided] == Reg::Ok {
                prop_assert_eq!(out.as_deref(), Ok(want));
                prop_assert_eq!(cached_now.as_deref(), Some(want));
            } else {
                prop_assert!(matches!(out, Err(Refused(_))));
                if !cached {
                    prop_assert_eq!(cached_now, None, "an issued DID is cached only once the key is registered");
                }
            }
            for r in &registrations {
                let body = noesis_brain::json::parse(r["body"].as_str().unwrap()).unwrap();
                let noesis_brain::json::Value::Object(o) = body else { panic!("object") };
                prop_assert_eq!(noesis_brain::json::get(&o, "civic_did"), Some(&noesis_brain::json::Value::Str(want.into())));
            }
        }
        // The same Brain key in every request.
        let x = enroll::public_key_x(&key);
        for r in civic_requests.iter().chain(registrations.iter()) {
            prop_assert!(r["body"].as_str().unwrap().contains(&x));
        }
        // The pending approval names the key to file, once.
        let pending = asks.iter().take_while(|a| !ends(**a)).any(|a| *a == Ask::Pending) && !cached;
        prop_assert_eq!(said.iter().filter(|l| l.contains(&x)).count(), usize::from(pending));
        Ok(())
    })
    .unwrap();
}

#[test]
fn the_key_file_is_made_once_private_and_kept() {
    use std::os::unix::fs::PermissionsExt;
    let dir = tempfile::tempdir().unwrap();
    let a = grid::load_or_create_key(dir.path()).unwrap();
    let mode = std::fs::metadata(grid::key_path(dir.path())).unwrap().permissions().mode() & 0o777;
    assert_eq!(mode, 0o600);
    let b = grid::load_or_create_key(dir.path()).unwrap();
    assert_eq!(enroll::public_key_x(&a), enroll::public_key_x(&b));
    std::fs::write(grid::key_path(dir.path()), b"short").unwrap();
    assert!(grid::load_or_create_key(dir.path()).is_err(), "a damaged key is refused, never replaced");
}

#[test]
fn tokens_rotate_an_hour_before_they_end() {
    let now = Arc::new(Mutex::new(1_790_000_000_i64));
    let n2 = now.clone();
    let tm = TokenManager::with_clock("did:noesis:nous:june", "did:civic:genesis:0001", enroll::key_from_seed(&[7; 32]), Arc::new(move || *n2.lock().unwrap()));
    let first = tm.token();
    *now.lock().unwrap() += enroll::TOKEN_TTL_SECONDS - enroll::ROTATE_BEFORE_EXPIRY_SECONDS - 1;
    assert_eq!(tm.token(), first, "kept until the rotation window");
    *now.lock().unwrap() += 1;
    assert_ne!(tm.token(), first, "replaced in the rotation window");
}
