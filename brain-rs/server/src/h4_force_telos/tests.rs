use super::*;
use proptest::prelude::*;
use proptest::test_runner::{Config, RngAlgorithm, TestRng, TestRunner};

const DID: &str = "did:noesis:nous:h4-fixture";
const GRID: &str = "genesis";
const KEY: &str = "11111111-1111-4111-8111-111111111111";
fn issuer() -> VerifiedH4Scope {
    VerifiedH4Scope {
        grid_name: GRID.into(),
        target_did: DID.into(),
        operator_id: "op:22222222-2222-4222-8222-222222222222".into(),
        tier: 4,
    }
}
fn command(text: &str) -> Value {
    json!({"force_telos_version":1,"target_did":DID,"grid_name":GRID,"request_id":KEY,"expected_revision":0,
           "new_telos":{"short_term":[text],"medium_term":[],"long_term":["Long replacement"]}})
}
fn apply(
    c: &Connection,
    p: &mut TelosManager,
    i: &VerifiedH4Scope,
    v: &Value,
) -> Result<Value, String> {
    apply_verified_h4(c, GRID, DID, p, i, v.to_string().as_bytes())
}
fn db() -> (Connection, TelosManager) {
    let mut c = Connection::open_in_memory().unwrap();
    c.execute_batch(crate::schema::LEDGER_SCHEMA).unwrap();
    let p = crate::durable_telos::open(
        &mut c,
        DID,
        &TelosManager::from_config(&["Original private goal"], &[], &[]),
        false,
    )
    .unwrap();
    (c, p)
}

// P-H4TELOS-01 and P-H4TELOS-02: actual journal, scoped command, exact idempotent hash-only receipt.
#[test]
fn generated_authority_replay_and_receipt() {
    let seed = std::env::var("PBT_SEED")
        .ok()
        .and_then(|s| s.parse::<u64>().ok())
        .unwrap_or(1729);
    let cases = std::env::var("PBT_CASES")
        .ok()
        .and_then(|s| s.parse::<u32>().ok())
        .unwrap_or(10000);
    eprintln!("P-H4TELOS-01 P-H4TELOS-02 seed={seed} cases={cases}");
    let mut bytes = [0; 32];
    bytes[..8].copy_from_slice(&seed.to_le_bytes());
    let mut runner = TestRunner::new_with_rng(
        Config {
            cases,
            failure_persistence: None,
            ..Config::default()
        },
        TestRng::from_seed(RngAlgorithm::ChaCha, &bytes),
    );
    runner
        .run(
            &(
                1u8..=5,
                any::<bool>(),
                any::<bool>(),
                any::<bool>(),
                any::<bool>(),
                "[A-Za-z0-9]{1,24}",
            ),
            |(tier, grid, target, revision, shape, text)| {
                let (c, mut p) = db();
                let mut i = issuer();
                i.tier = tier;
                if !grid {
                    i.grid_name = "other".into();
                }
                if !target {
                    i.target_did = "other".into();
                }
                let mut v = command(&text);
                if !revision {
                    v["expected_revision"] = json!(1);
                }
                if !shape {
                    v["new_telos"]["unknown"] = json!(["private"]);
                }
                let before = noesis_brain::hashing::active_telos_hash(&p.goals);
                let receipt = apply(&c, &mut p, &i, &v);
                let valid = tier >= 4 && grid && target && revision && shape;
                prop_assert_eq!(receipt.is_ok(), valid);
                if let Ok(r) = receipt {
                    prop_assert_eq!(r.as_object().unwrap().len(), 7);
                    prop_assert_eq!(r["telos_hash_before"].as_str(), Some(before.as_str()));
                    let after = noesis_brain::hashing::active_telos_hash(&p.goals);
                    prop_assert_eq!(r["telos_hash_after"].as_str(), Some(after.as_str()));
                    prop_assert_eq!(p.revision, 1);
                    prop_assert_eq!(apply(&c, &mut p, &i, &v).unwrap(), r);
                    let mut other = i.clone();
                    other.operator_id = "op:33333333-3333-4333-8333-333333333333".into();
                    prop_assert!(apply(&c, &mut p, &other, &v).is_err());
                    v["new_telos"]["short_term"] = json!(["changed command"]);
                    prop_assert!(apply(&c, &mut p, &i, &v).is_err());
                    prop_assert_eq!(p.revision, 1);
                    prop_assert_eq!(p.active_goals().len(), 2);
                    prop_assert_eq!(p.goals[0].status.as_str(), "abandoned");
                } else {
                    prop_assert_eq!(p.revision, 0);
                    prop_assert_eq!(noesis_brain::hashing::active_telos_hash(&p.goals), before);
                }
                Ok(())
            },
        )
        .unwrap();
}

#[test]
fn exact_restart_receipt_and_owner_cannot_claim_h4_binding() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("h4.db");
    let initial = TelosManager::from_config(&["original"], &[], &[]);
    let v = command("Private reviewed replacement");
    let first = {
        let mut c = Connection::open(&path).unwrap();
        c.execute_batch(crate::schema::LEDGER_SCHEMA).unwrap();
        let mut p = crate::durable_telos::open(&mut c, DID, &initial, false).unwrap();
        apply(&c, &mut p, &issuer(), &v).unwrap()
    };
    assert_eq!(
        issuer().binding(GRID, DID).unwrap(),
        "cbf0b8fa9960c7246c776b262430143414d944569c825716d8e8fd4714d22441"
    );
    assert_eq!(
        first["telos_hash_before"],
        "2ea3653c187aaf3579862ff8248ada01f867def54bd8d470ebe2b771117570f5"
    );
    assert_eq!(
        first["telos_hash_after"],
        "5e8e1cc2cf4392510441b5425566a3afdfe592583d12db9e50cd28cc3c592d56"
    );
    let mut c = Connection::open(&path).unwrap();
    let mut p = crate::durable_telos::open(&mut c, DID, &initial, false).unwrap();
    assert_eq!(apply(&c, &mut p, &issuer(), &v).unwrap(), first);
    let local = json!({"did":DID,"request_id":KEY,"expected_revision":0,"action":"replace",
                     "goals":[{"description":"Private reviewed replacement","goal_type":"short_term","priority":0.8},
                              {"description":"Long replacement","goal_type":"long_term","priority":0.3}]});
    assert!(crate::durable_telos::request(&c, DID, &mut p, &local).is_err());
    assert_eq!(p.revision, 1);
    assert_eq!(p.goals[1].author, "operator");
}

#[test]
fn explicit_empty_replacement_is_receipted_once_without_revision_churn() {
    let mut c = Connection::open_in_memory().unwrap();
    c.execute_batch(crate::schema::LEDGER_SCHEMA).unwrap();
    let mut p = crate::durable_telos::open(&mut c, DID, &TelosManager::default(), false).unwrap();
    let mut v = command("unused");
    v["new_telos"] = json!({"short_term":[],"medium_term":[],"long_term":[]});
    let r = apply(&c, &mut p, &issuer(), &v).unwrap();
    assert_eq!(r["telos_hash_before"], r["telos_hash_after"]);
    assert_eq!(apply(&c, &mut p, &issuer(), &v).unwrap(), r);
    assert_eq!(p.revision, 0);
}

#[test]
fn internal_brain_boundary_refreshes_live_profile() {
    use crate::brain::{LlmSettings, Provider, Settings};
    let dir = tempfile::tempdir().unwrap();
    let brain = Brain::open(&Settings {
        yaml: "identity: {name: H4 fixture}\n".into(),
        did: DID.into(),
        grid_name: GRID.into(),
        location: "Here".into(),
        data_dir: Some(dir.path().into()),
        llm: LlmSettings {
            provider: Provider::Ollama {
                host: "http://127.0.0.1:9".into(),
            },
            model: "unused".into(),
        },
    })
    .unwrap();
    let mut v = command("Exact live replacement");
    v["expected_revision"] = json!(brain.lock_telos().revision);
    let mut wrong = issuer();
    wrong.grid_name = "other".into();
    assert!(brain
        .apply_verified_h4(&wrong, v.to_string().as_bytes())
        .is_err());
    let r = brain
        .apply_verified_h4(&issuer(), v.to_string().as_bytes())
        .unwrap();
    assert_eq!(
        brain
            .apply_verified_h4(&issuer(), v.to_string().as_bytes())
            .unwrap(),
        r
    );
    assert_eq!(
        brain.lock_telos().active_goals()[0].description,
        "Exact live replacement"
    );
}
