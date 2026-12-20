use super::*;
use noesis_brain::telos::TelosManager;
use proptest::prelude::*;
use proptest::test_runner::{Config, RngAlgorithm, TestRng, TestRunner};

const RAW: &[u8] = include_bytes!("../../../../brain/parity/fixtures/h4-delivery.json");
const GRID: &str = "genesis";
const DID: &str = "did:noesis:nous:h4-fixture";
const CIVIC: &str = "did:civic:noesis:h4-fixture";

fn window(expired: bool) -> Window {
    let at = Instant::now();
    Window {
        started: at,
        received: at,
        wall: 1001.0,
        wall_now: if expired {
            || Some(1031.0)
        } else {
            || Some(1001.0)
        },
    }
}
fn keys() -> (String, [u8; 32], KemKey) {
    let ed = ed25519_dalek::SigningKey::from_bytes(&[9; 32]);
    (
        noesis_brain::enroll::public_key_x(&ed),
        hybrid::x25519_secret_of_ed25519(&ed),
        kem::key_from_seed(&[8; 64]),
    )
}
fn db() -> (Connection, TelosManager) {
    let mut conn = Connection::open_in_memory().unwrap();
    conn.execute_batch(crate::schema::LEDGER_SCHEMA).unwrap();
    conn.execute_batch(SCHEMA).unwrap();
    let profile = crate::durable_telos::open(
        &mut conn,
        DID,
        &TelosManager::from_config(&["Original private"], &[], &[]),
        false,
    )
    .unwrap();
    (conn, profile)
}
fn runner() -> TestRunner {
    let seed = std::env::var("PBT_SEED")
        .ok()
        .and_then(|s| s.parse::<u64>().ok())
        .unwrap_or(1729);
    let cases = std::env::var("PBT_CASES")
        .ok()
        .and_then(|s| s.parse::<u32>().ok())
        .unwrap_or(10000);
    eprintln!("P-H4DELIVERY-01 P-H4DELIVERY-02 seed={seed} cases={cases}");
    let mut bytes = [0; 32];
    bytes[..8].copy_from_slice(&seed.to_le_bytes());
    TestRunner::new_with_rng(
        Config {
            cases,
            failure_persistence: None,
            ..Config::default()
        },
        TestRng::from_seed(RngAlgorithm::ChaCha, &bytes),
    )
}

#[test]
fn generated_scope_ciphertext_and_claim() {
    let vector = strict(RAW).unwrap();
    let (ed_x, secret, kem) = keys();
    let recipient = Recipient {
        grid: GRID,
        did: DID,
        civic: CIVIC,
        ed_x: &ed_x,
        secret: &secret,
        kem: &kem,
    };
    let mut keys = vector
        .as_object()
        .unwrap()
        .keys()
        .cloned()
        .collect::<Vec<_>>();
    keys.sort();
    runner()
        .run(&(0usize..=16, "[a-z0-9]{1,40}"), |(mutation, text)| {
            let mut candidate = vector.clone();
            if mutation < keys.len() {
                candidate[&keys[mutation]] = json!(text);
            } else if mutation == keys.len() {
                candidate["unknown"] = json!(text);
            }
            let opened = open_claim(candidate.to_string().as_bytes(), &recipient, &window(false));
            if candidate != vector {
                prop_assert!(opened.is_none());
            } else {
                let (claim, command, issuer) = opened.unwrap();
                prop_assert_eq!(issuer.tier, 4);
                prop_assert_eq!(&claim["request_id"], &vector["request_id"]);
                prop_assert_eq!(
                    &command["new_telos"]["short_term"],
                    &json!(["Private reviewed replacement"])
                );
            }
            Ok(())
        })
        .unwrap();
}

#[test]
fn generated_atomic_receipt_and_retry() {
    let (ed_x, secret, kem) = keys();
    let recipient = Recipient {
        grid: GRID,
        did: DID,
        civic: CIVIC,
        ed_x: &ed_x,
        secret: &secret,
        kem: &kem,
    };
    let (claim, command, issuer) = open_claim(RAW, &recipient, &window(false)).unwrap();
    runner()
        .run(
            &(any::<bool>(), any::<bool>(), 0usize..=12, "[a-f0-9]{1,32}"),
            |(expired, replay, mutation, text)| {
                let (conn, mut profile) = db();
                let bytes = command.to_string();
                let w = window(expired);
                let apply = |p: &mut TelosManager| {
                    crate::h4_force_telos::apply_verified_h4_delivery(
                        &conn,
                        GRID,
                        DID,
                        p,
                        &issuer,
                        bytes.as_bytes(),
                        Some(&|tx, result| persist_receipt(tx, &claim, result, &w)),
                    )
                };
                let result = apply(&mut profile);
                prop_assert_eq!(result.is_err(), expired);
                let count: usize = conn
                    .query_row("SELECT count(*) FROM h4_delivery_receipts", [], |r| {
                        r.get(0)
                    })
                    .unwrap();
                let requests: usize = conn
                    .query_row("SELECT count(*) FROM durable_telos_requests", [], |r| {
                        r.get(0)
                    })
                    .unwrap();
                prop_assert_eq!(count, usize::from(!expired));
                prop_assert_eq!(requests, count);
                prop_assert_eq!(profile.revision, u64::from(!expired));
                if !expired {
                    let encoded: String = conn
                        .query_row("SELECT receipt_json FROM h4_delivery_receipts", [], |r| {
                            r.get(0)
                        })
                        .unwrap();
                    let response: String = conn
                        .query_row(
                            "SELECT response_json FROM durable_telos_requests",
                            [],
                            |r| r.get(0),
                        )
                        .unwrap();
                    let result = strict(response.as_bytes()).unwrap();
                    let mut receipt = strict(encoded.as_bytes()).unwrap();
                    let request = claim["request_id"].as_str().unwrap();
                    prop_assert!(receipt_valid(
                        &receipt,
                        &claim,
                        &result,
                        [GRID, DID, CIVIC, request]
                    ));
                    prop_assert!(!encoded.contains("Private reviewed replacement"));
                    let mut keys = receipt
                        .as_object()
                        .unwrap()
                        .keys()
                        .cloned()
                        .collect::<Vec<_>>();
                    keys.sort();
                    if mutation < keys.len() {
                        receipt[&keys[mutation]] = json!(text);
                        prop_assert!(!receipt_valid(
                            &receipt,
                            &claim,
                            &result,
                            [GRID, DID, CIVIC, request]
                        ));
                    }
                    if replay {
                        prop_assert!(apply(&mut profile).is_err());
                    }
                    prop_assert_eq!(profile.revision, 1);
                }
                Ok(())
            },
        )
        .unwrap();
}

#[test]
fn domain_metadata_and_wrong_recipient_rejected() {
    let vector = strict(RAW).unwrap();
    let (ed_x, secret, kem) = keys();
    let recipient = Recipient {
        grid: GRID,
        did: DID,
        civic: CIVIC,
        ed_x: &ed_x,
        secret: &secret,
        kem: &kem,
    };
    let mut changed = vector.clone();
    changed["authorization_ciphertext"] = vector["command_ciphertext"].clone();
    assert!(open_claim(changed.to_string().as_bytes(), &recipient, &window(false)).is_none());
    changed = vector.clone();
    changed["operator_id"] = json!("op:44444444-4444-4444-8444-444444444444");
    assert!(open_claim(changed.to_string().as_bytes(), &recipient, &window(false)).is_none());
    assert!(open_claim(RAW, &recipient, &window(true)).is_none());
    assert!(
        hybrid::p2p_open(&secret, &kem, &blob(&vector["command_ciphertext"]).unwrap()).is_err()
    );
    let wrong_kem = kem::key_from_seed(&[7; 64]);
    let wrong = Recipient {
        kem: &wrong_kem,
        ..recipient
    };
    assert!(open_claim(RAW, &wrong, &window(false)).is_none());
    let mut auth = blob(&vector["authorization_ciphertext"]).unwrap();
    *auth.last_mut().unwrap() ^= 1;
    changed = vector.clone();
    changed["authorization_ciphertext"] = json!(URL_SAFE_NO_PAD.encode(auth));
    assert!(open_claim(changed.to_string().as_bytes(), &recipient, &window(false)).is_none());
    let duplicate = format!("{},\"tier\":4}}", vector.to_string().trim_end_matches('}'));
    assert!(open_claim(duplicate.as_bytes(), &recipient, &window(false)).is_none());
}
