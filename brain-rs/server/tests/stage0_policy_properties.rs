use noesis_brain_server::stage0_policy::{classify_catalog_action, CatalogDisposition};
use proptest::prelude::*;
use proptest::test_runner::{Config, RngAlgorithm, TestRng, TestRunner};
use serde_json::{json, Value};

fn rows() -> Vec<Value> {
    serde_json::from_str(include_str!("../src/stage0_policy.generated.json")).unwrap()
}

// The TypeScript cross-runtime test matches the snapshot against the actual Grid catalog.
fn tool(row: &Value) -> Value {
    let route = row["route"].as_str().unwrap();
    let (method, path) = route.split_once(' ').unwrap();
    let mut action = json!({
        "name": row["name"],
        "kind": "act",
        "method": method,
        "path": path,
        "input_schema": row["inputSchema"],
    });
    if let Some(wire) = row["wireAction"].as_str() {
        action["wire_action"] = json!(wire);
    }
    action
}

fn expected(row: &Value) -> CatalogDisposition {
    match row["classification"].as_str().unwrap() {
        "allowed" => CatalogDisposition::AllowedCandidate,
        "blocked" => CatalogDisposition::Blocked,
        "outside" => CatalogDisposition::OutsidePending,
        _ => panic!("Invalid reviewed disposition"),
    }
}

// P-GOALRUST-01: all 75 reviewed action identities classify exactly.
#[test]
fn reviewed_identities_match() {
    let rows = rows();
    assert_eq!(rows.len(), 75);
    let mut counts = [0; 3];
    for row in &rows {
        let classification = classify_catalog_action(&tool(row));
        assert_eq!(classification, expected(row));
        counts[match classification {
            CatalogDisposition::AllowedCandidate => 0,
            CatalogDisposition::Blocked => 1,
            CatalogDisposition::OutsidePending => 2,
            CatalogDisposition::Unclassified => panic!("reviewed identity was unclassified"),
        }] += 1;
    }
    assert_eq!(counts, [4, 37, 34]);
}

// P-GOALRUST-02: a changed name, method, template, wire, or schema is never an allowed candidate.
#[test]
fn changed_or_unknown_identity_is_unclassified() {
    let seed = std::env::var("PBT_SEED").ok().and_then(|x| x.parse::<u64>().ok()).unwrap_or(1429);
    let cases = std::env::var("PBT_RUNS").ok().and_then(|x| x.parse::<u32>().ok()).unwrap_or(1000);
    println!("[P-GOALRUST-02] seed={seed} runs={cases}");
    let mut seed_bytes = [0_u8; 32];
    seed_bytes[..8].copy_from_slice(&seed.to_le_bytes());
    let mut runner = TestRunner::new_with_rng(
        Config { cases, failure_persistence: None, ..Config::default() },
        TestRng::from_seed(RngAlgorithm::ChaCha, &seed_bytes),
    );
    let rows = rows();
    runner.run(&(0..rows.len(), 0..8_usize, "[a-z0-9]{1,30}"), |(i, change, suffix)| {
        let mut action = tool(&rows[i]);
        prop_assert_eq!(classify_catalog_action(&action), expected(&rows[i]));
        match change {
            0 => action["name"] = json!(format!("unknown_{suffix}")),
            1 => action["method"] = json!("PUT"),
            2 => action["path"] = json!(format!("/unknown/{suffix}")),
            3 => action["wire_action"] = json!(format!("unknown_{suffix}")),
            4 => action["input_schema"]["properties"]["privacy_probe"] = json!({"type":"string"}),
            5 => action["kind"] = json!("read"),
            6 => { action.as_object_mut().unwrap().remove("input_schema"); }
            7 => action["input_schema"] = json!(null),
            _ => unreachable!(),
        }
        prop_assert_eq!(classify_catalog_action(&action), CatalogDisposition::Unclassified);
        Ok(())
    }).unwrap();
}

#[test]
fn untrusted_executor_claim_cannot_change_disposition() {
    let rows = rows();
    for row in &rows {
        let mut action = tool(row);
        action["executor"] = json!({"id": row["name"], "readiness":"ready"});
        assert_eq!(classify_catalog_action(&action), expected(row));
    }
    for value in [json!({}), json!(null), json!("parcel_leave")] {
        assert_eq!(classify_catalog_action(&value), CatalogDisposition::Unclassified);
    }
}
