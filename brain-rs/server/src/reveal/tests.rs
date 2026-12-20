use super::*;
use proptest::prelude::*;
use proptest::test_runner::{Config, RngAlgorithm, TestRng, TestRunner};

const PROPOSAL: &str = "proposal";

fn ballot(i: u8) -> Ballot {
    Ballot {
        choice: if i.is_multiple_of(2) { "yes" } else { "no" }.to_string(),
        nonce: format!("{i:032x}"),
    }
}

fn phase(i: u8) -> Option<Value> {
    match i {
        0 => Some(Value::Str("reveal".to_string())),
        1 => Some(Value::Str("open".to_string())),
        2 => Some(Value::Int(0)),
        _ => None,
    }
}

fn runner(name: &str) -> TestRunner {
    let seed = std::env::var("PBT_SEED").ok().and_then(|s| s.parse::<u64>().ok()).unwrap_or(1429);
    let cases = std::env::var("PBT_CASES").ok().and_then(|s| s.parse::<u32>().ok()).unwrap_or(10_000);
    eprintln!("[{name}] PBT_SEED={seed} PBT_CASES={cases}");
    let mut bytes = [0; 32];
    bytes[..8].copy_from_slice(&seed.to_le_bytes());
    TestRunner::new_with_rng(Config { cases, failure_persistence: None, ..Config::default() },
        TestRng::from_seed(RngAlgorithm::ChaCha, &bytes))
}

#[derive(Debug, Clone)]
enum Op {
    Save(u8),
    Reserve(u8, u8),
    Acknowledge(usize),
    Release(usize),
    Absent(u8),
}

fn operations() -> impl Strategy<Value = Vec<Op>> {
    prop::collection::vec(prop_oneof![
        (0u8..4).prop_map(Op::Save),
        (0u8..4, 0u8..4).prop_map(|(b, p)| Op::Reserve(b, p)),
        (0usize..100).prop_map(Op::Acknowledge),
        (0usize..100).prop_map(Op::Release),
        (0u8..4).prop_map(Op::Absent),
    ], 1..30)
}

#[test]
fn p_goalreveal_01_02_reservation_and_cleanup_sequences() {
    // Model one proposal as a held commitment identity, at most one active reservation,
    // and saved handles including stale handles. Exercise actual Ballots operations.
    runner("P-GOALREVEAL-01 P-GOALREVEAL-02").run(&operations(), |ops| {
        let mut ballots = Ballots::open(None);
        let mut expected_held: Option<u8> = None;
        let mut owner: Option<usize> = None;
        let mut history: Vec<(u8, RevealReservation)> = Vec::new();

        for op in ops {
            match op {
                Op::Save(b) => {
                    ballots.remember(PROPOSAL, ballot(b));
                    expected_held = Some(b);
                }
                Op::Reserve(b, p) => {
                    let expected = p == 0 && expected_held == Some(b) && owner.is_none();
                    let actual = ballots.reserve_reveal(PROPOSAL, &ballot(b), phase(p).as_ref());
                    prop_assert_eq!(actual.is_some(), expected);
                    if let Some(receipt) = actual {
                        prop_assert_eq!(&receipt.proposal_id, PROPOSAL);
                        prop_assert_eq!(&receipt.ballot, &ballot(b));
                        owner = Some(history.len());
                        history.push((b, receipt));
                    }
                }
                Op::Acknowledge(i) if !history.is_empty() => {
                    let i = i % history.len();
                    let (b, receipt) = &history[i];
                    let expected = owner == Some(i) && expected_held == Some(*b);
                    prop_assert_eq!(ballots.acknowledge_reveal(receipt, decode_reveal_ack(201, "").unwrap()), expected);
                    if expected { expected_held = None; }
                }
                Op::Release(i) if !history.is_empty() => {
                    let i = i % history.len();
                    ballots.release_reveal(&history[i].1);
                    if owner == Some(i) { owner = None; }
                }
                Op::Absent(b) => {
                    ballots.forget_absent(PROPOSAL, &ballot(b));
                    if expected_held == Some(b) && owner.is_none() { expected_held = None; }
                }
                _ => {}
            }
            let expected = expected_held.map(|b| (PROPOSAL.to_string(), ballot(b))).into_iter().collect::<Vec<_>>();
            prop_assert_eq!(ballots.all(), expected);
            prop_assert_eq!(ballots.in_flight.len(), usize::from(owner.is_some()));
            for (i, (_, receipt)) in history.iter().enumerate() {
                prop_assert_eq!(ballots.owns_reservation(receipt), owner == Some(i));
            }
        }
        Ok(())
    }).unwrap();
}

#[test]
fn p_goalreveal_02_stale_receipts_cannot_remove_replacement_or_successor() {
    runner("P-GOALREVEAL-02-stale-receipts").run(&(0u8..4, 1u8..4), |(old, offset)| {
        let new = (old + offset) % 4;
        let mut ballots = Ballots::open(None);
        ballots.remember(PROPOSAL, ballot(old));
        let prior = ballots.reserve_reveal(PROPOSAL, &ballot(old), phase(0).as_ref()).unwrap();
        ballots.remember(PROPOSAL, ballot(new));
        prop_assert!(!ballots.acknowledge_reveal(&prior, decode_reveal_ack(201, "").unwrap()));
        prop_assert_eq!(ballots.all(), vec![(PROPOSAL.to_string(), ballot(new))]);
        ballots.release_reveal(&prior);
        let successor = ballots.reserve_reveal(PROPOSAL, &ballot(new), phase(0).as_ref()).unwrap();
        ballots.release_reveal(&prior);
        prop_assert!(ballots.owns_reservation(&successor));
        prop_assert!(!ballots.acknowledge_reveal(&prior, decode_reveal_ack(201, "").unwrap()));
        prop_assert!(ballots.acknowledge_reveal(&successor, decode_reveal_ack(201, "").unwrap()));
        prop_assert!(ballots.all().is_empty());
        Ok(())
    }).unwrap();
}

#[test]
fn p_goalreveal_01_disk_must_match_at_reservation() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("ballots.json");
    runner("P-GOALREVEAL-01-disk").run(&(0u8..4, 0u8..4, 0u8..4), |(held, candidate, disk)| {
        let mut ballots = Ballots::open(None);
        // Independently control the persisted store and the in-memory copy.
        let (persisted, in_memory) = (ballot(disk), ballot(held));
        ballots.remember(PROPOSAL, persisted);
        ballots.path = Some(path.clone());
        ballots.save();
        ballots.held = vec![(PROPOSAL.to_string(), in_memory)];
        let actual = ballots.reserve_reveal(PROPOSAL, &ballot(candidate), phase(0).as_ref());
        prop_assert_eq!(actual.is_some(), held == candidate && disk == candidate);
        Ok(())
    }).unwrap();
}

#[test]
fn p_goalreveal_01_missing_disk_and_distinct_proposals() {
    let dir = tempfile::tempdir().unwrap();
    let mut ballots = Ballots::open(Some(dir.path()));
    ballots.remember(PROPOSAL, ballot(1));
    std::fs::remove_file(dir.path().join("ballots.json")).unwrap();
    assert!(ballots.reserve_reveal(PROPOSAL, &ballot(1), phase(0).as_ref()).is_none());
    ballots.remember("other", ballot(2));
    let first = ballots.reserve_reveal(PROPOSAL, &ballot(1), phase(0).as_ref()).unwrap();
    let second = ballots.reserve_reveal("other", &ballot(2), phase(0).as_ref()).unwrap();
    ballots.release_reveal(&first);
    assert!(ballots.owns_reservation(&second));
}

#[tokio::test]
async fn scheduler_uses_current_receipt_and_cancellation_releases_it() {
    use crate::brain::{LlmSettings, Provider, Settings};
    use crate::grid::TokenManager;
    use axum::{routing::{get, post}, Router};
    use noesis_brain::enroll;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use tokio::sync::Notify;

    let dir = tempfile::tempdir().unwrap();
    let brain = Arc::new(Brain::open(&Settings {
        yaml: "identity: {name: Kai}\ntelos:\n  earn_money: false\n".into(),
        did: "did:noesis:nous:kai".into(), grid_name: "genesis".into(), location: "Agora Central".into(),
        data_dir: Some(dir.path().to_path_buf()),
        llm: LlmSettings { provider: Provider::Ollama { host: "http://127.0.0.1:9".into() }, model: "qwen3:4b".into() },
    }).unwrap());

    let get_seen = Arc::new(Notify::new());
    let get_release = Arc::new(Notify::new());
    let post_seen = Arc::new(Notify::new());
    let post_release = Arc::new(Notify::new());
    let posts = Arc::new(AtomicUsize::new(0));
    let app = Router::new().route(PROPOSALS, get({
        let (seen, release) = (get_seen.clone(), get_release.clone());
        move || {
            let (seen, release) = (seen.clone(), release.clone());
            async move {
                seen.notify_one();
                release.notified().await;
                r#"{"proposals":[{"proposal_id":"proposal","status":"reveal"}]}"#
            }
        }
    })).route("/api/v1/governance/proposals/proposal/ballots/reveal", post({
        let (seen, release, posts) = (post_seen.clone(), post_release.clone(), posts.clone());
        move || {
            let (seen, release, posts) = (seen.clone(), release.clone(), posts.clone());
            async move {
                posts.fetch_add(1, Ordering::SeqCst);
                seen.notify_one();
                release.notified().await;
                "{}"
            }
        }
    }));
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    let server = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    let tokens = Arc::new(TokenManager::new(&brain.did, "did:civic:genesis:0001", enroll::key_from_seed(&[7; 32])));
    let link = Arc::new(GridLink::new(&url, tokens));
    assert!(brain.grid.set(link.clone()).is_ok());

    let cycle = || {
        let (brain, link) = (brain.clone(), link.clone());
        tokio::spawn(async move { brain.reveal_cycle(0, link, None).await })
    };
    let wait = |notice: Arc<Notify>| async move {
        tokio::time::timeout(std::time::Duration::from_secs(3), notice.notified()).await.unwrap();
    };

    // A replacement after the scheduler's snapshot but before the Grid reply must not be posted.
    brain.lock_ballots().remember(PROPOSAL, ballot(1));
    let first = cycle();
    wait(get_seen.clone()).await;
    brain.lock_ballots().remember(PROPOSAL, ballot(2));
    get_release.notify_one();
    first.await.unwrap();
    assert_eq!(posts.load(Ordering::SeqCst), 0);

    // A replacement while the original reveal is in flight must survive its acknowledgement.
    let second = cycle();
    wait(get_seen.clone()).await;
    get_release.notify_one();
    wait(post_seen.clone()).await;
    brain.lock_ballots().remember(PROPOSAL, ballot(3));
    post_release.notify_one();
    second.await.unwrap();
    assert_eq!(brain.ballots(), vec![(PROPOSAL.to_string(), ballot(3))]);
    assert_eq!(load(&dir.path().join("ballots.json")), brain.ballots());

    // A cancelled send releases its private reservation, retaining the durable ballot.
    let third = cycle();
    wait(get_seen).await;
    get_release.notify_one();
    wait(post_seen).await;
    third.abort();
    assert!(third.await.unwrap_err().is_cancelled());
    assert!(brain.lock_ballots().in_flight.is_empty());
    assert_eq!(brain.ballots(), vec![(PROPOSAL.to_string(), ballot(3))]);
    server.abort();
}

fn ack_replies() -> impl Strategy<Value = (i64, String, bool)> {
    let exact = r#"{"error":"already_revealed"}"#;
    let good = prop::sample::select(vec![
        exact.to_string(),
        " \t{ \"error\" : \"already_revealed\" }\r\n".to_string(),
        r#"{"\u0065rror":"already_\u0072evealed"}"#.to_string(),
    ]);
    let bad = prop_oneof![
        prop::sample::select(vec![
            "{}".to_string(),
            String::new(),
            r#"{"error":"civic_did_frozen"}"#.to_string(),
            r#"{"error":"duplicate_ballot"}"#.to_string(),
            r#"{"error":"already"}"#.to_string(),
            r#"{"error":null}"#.to_string(),
            r#"{"error":["already_revealed"]}"#.to_string(),
            r#"["already_revealed"]"#.to_string(),
            r#"[["error","already_revealed"]]"#.to_string(),
            r#"{"details":{"error":"already_revealed"}}"#.to_string(),
            r#"{"error":"already_revealed","error":"already_revealed"}"#.to_string(),
            r#"{"error":"different","error":"already_revealed"}"#.to_string(),
            r#"{"error":"already_revealed","\u0065rror":"different"}"#.to_string(),
            r#"{"error":"already_revealed","details":"extra"}"#.to_string(),
            r#"{"error":"already_revealed"}{}"#.to_string(),
            r#"{"error":"already_revealed""#.to_string(),
            format!("\u{a0}{exact}"),
        ]),
        "[a-z0-9]{1,32}".prop_map(|suffix| format!(r#"{{"error":"other_{suffix}"}}"#)),
        "[a-z0-9]{1,32}".prop_map(|suffix| format!(r#"{{"error":"already_revealed","{suffix}":null}}"#)),
    ];
    prop_oneof![
        3 => (200i64..300, "[a-z0-9{}]{0,40}").prop_map(|(s,b)| (s,b,true)),
        3 => good.clone().prop_map(|b| (409,b,true)),
        5 => bad.prop_map(|b| (409,b,false)),
        3 => ((100i64..600).prop_filter("not success or duplicate", |s| !(200..300).contains(s) && *s != 409), good)
            .prop_map(|(s,b)| (s,b,false)),
    ]
}

#[test]
fn p_goalack_01_only_success_or_exact_duplicate_acknowledges() {
    runner("P-GOALACK-01").run(&ack_replies(), |(status, body, expected)| {
        prop_assert_eq!(decode_reveal_ack(status, &body).is_some(), expected);
        Ok(())
    }).unwrap();
}

#[test]
fn p_goalack_02_non_ack_preserves_the_durable_ballot() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("ballots.json");
    runner("P-GOALACK-02").run(&(0u8..4, ack_replies()), |(held, (status, body, expected))| {
        let mut ballots = Ballots::open(Some(dir.path()));
        ballots.remember(PROPOSAL, ballot(held));
        let receipt = ballots.reserve_reveal(PROPOSAL, &ballot(held), phase(0).as_ref()).unwrap();
        if let Some(ack) = decode_reveal_ack(status, &body) {
            prop_assert!(ballots.acknowledge_reveal(&receipt, ack));
        }
        ballots.release_reveal(&receipt);
        let expect = if expected { Vec::new() } else { vec![(PROPOSAL.to_string(), ballot(held))] };
        prop_assert_eq!(ballots.all(), expect.clone());
        prop_assert_eq!(load(&path), expect);
        Ok(())
    }).unwrap();
}

#[test]
fn p_goalack_03_reveal_segment_matches_safe_python_route_contract() {
    // Exact UTF-8 outputs, including the colon permitted by quote(..., safe=":").
    let tokens = prop::sample::select(vec![
        ("x", "x"), ("-", "-"), (".", "."), ("_", "_"), ("~", "~"), (":", ":"),
        ("별", "%EB%B3%84"), ("é", "%C3%A9"), ("😀", "%F0%9F%98%80"), ("+", "%2B"),
        ("@", "%40"), ("\u{80}", "%C2%80"),
    ]);
    let invalid = prop::sample::select(vec![
        "/", "\\", "?", "#", "%", " ", "\t", "\n", "\r", "\u{0}", "\u{1c}", "\u{1f}",
        "\u{7f}", "\u{85}", "\u{a0}", "\u{1680}", "\u{2003}", "\u{2028}", "\u{2029}",
        "\u{202f}", "\u{205f}", "\u{3000}",
    ]);
    runner("P-GOALACK-03").run(&(prop::collection::vec(tokens, 0..24), invalid, 0usize..24), |(parts, bad, index)| {
        let mut input = String::from("p");
        let mut expected = String::from("p");
        for (raw, encoded) in &parts {
            input.push_str(raw);
            expected.push_str(encoded);
        }
        prop_assert_eq!(encode_reveal_proposal(&input), Some(expected));
        let mut adversarial = input.clone();
        let boundaries: Vec<usize> = input.char_indices().map(|(i, _)| i).chain(std::iter::once(input.len())).collect();
        adversarial.insert_str(boundaries[index % boundaries.len()], bad);
        prop_assert!(encode_reveal_proposal(&adversarial).is_none());

        // Exercise the real reservation boundary, not just the encoder.
        let mut ballots = Ballots::open(None);
        for proposal in [&adversarial[..], "", ".", ".."] {
            ballots.remember(proposal, ballot(1));
            prop_assert!(ballots.reserve_reveal(proposal, &ballot(1), phase(0).as_ref()).is_none());
            prop_assert!(ballots.matches_held(proposal, &ballot(1)));
        }
        ballots.remember(&input, ballot(2));
        let reservation = ballots.reserve_reveal(&input, &ballot(2), phase(0).as_ref()).unwrap();
        prop_assert_eq!(reservation.encoded_proposal, encode_reveal_proposal(&input).unwrap());
        Ok(())
    }).unwrap();
}

#[test]
fn p_goallist_01_malformed_or_ambiguous_proposal_list_never_qualifies() {
    use serde_json::json;
    runner("P-GOALLIST-01 list validation").run(
        &prop::collection::vec((0u8..7, 0u8..5, 0u8..5), 0..12),
        |rows| {
            let mut expected = HashMap::new();
            let mut valid = true;
            let mut wire = Vec::new();
            for (id, phase, shape) in rows {
                let name = format!("p-{id}");
                let status = if phase == 0 { "open" } else { "reveal" };
                let row = match shape {
                    0 | 1 => json!({"proposal_id": name, "status": if phase < 2 { status } else { "unknown" }}),
                    2 => json!({"proposal_id": id, "status": status}),
                    3 => json!({"status": status}),
                    _ => json!([name, status]),
                };
                if shape < 2 && phase < 2 {
                    if expected.insert(name, Value::Str(status.into())).is_some() { valid = false; }
                } else { valid = false; }
                wire.push(row);
            }
            let raw = json!({"proposals":wire}).to_string();
            prop_assert_eq!(proposal_statuses(&raw), valid.then_some(expected));
            Ok(())
        },
    ).unwrap();
}

#[test]
fn p_goallist_01_rejects_duplicate_authority_fields_and_nonobjects() {
    for raw in [
        r#"{"proposals":[],"proposals":[]}"#,
        r#"{"proposals":[{"proposal_id":"p-5","status":"open"},{"proposal_id":"p-5","status":"open"}]}"#,
        r#"{"proposals":[{"proposal_id":"p","status":"open","status":"reveal"}]}"#,
        r#"{"proposals":[{"proposal_id":"p","proposal_id":"q","status":"reveal"}]}"#,
        r#"[[{"proposal_id":"p","status":"reveal"}]]"#,
        r#"{"proposals":[["p","reveal"]]}"#,
        r#"{"proposals":[{"proposal_id":"","status":"open"}]}"#,
        r#"{"proposals":[{"proposal_id":"별:proposal","status":"reveal"},{"proposal_id":"...%2E","status":"tallied"}]}"#,
    ] {
        assert!(proposal_statuses(raw).is_none(), "{raw}");
    }
}

#[test]
fn p_rustduty_01_configured_reveal_revision_and_link_gate() {
    runner("P-RUSTDUTY-01").run(&(any::<bool>(),any::<bool>(), proptest::option::of(0u64..10),proptest::option::of(0u64..10)),|(joined,configured,current,expected)| {
        let result=reveal_authorized(joined,configured,current,expected);
        prop_assert_eq!(result,joined && if configured {expected.is_some() && expected==current}else{expected.is_none()});
        Ok(())
    }).unwrap();
}
