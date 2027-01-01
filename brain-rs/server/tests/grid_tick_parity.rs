//! Ticks on a Grid against what the Python Brain recorded (`brain/parity/fixtures/ticks_grid_body.json`,
//! P-GRIDTICK-04): the same clock answers, look by look, give the same wait, the same batches posted
//! to `/api/v1/brain/actions` byte for byte, the same cycle markers, and after the recorded looks the
//! same state, hashes, drives, reminders and table rows. The model is unreachable.
//!
//! The `world_*` scenarios are aisthesis (PR 2, P-SIGHT-03): the same parcel and object feeds are
//! read on the same looks, and what the Nous notices, remembers and feels is the same.

mod stub;

use std::sync::Arc;

use ed25519_dalek::SigningKey;
use noesis_brain::identity::nous_did;
use noesis_brain::json::dumps_python;
use noesis_brain_server::brain::{Brain, LlmSettings, Provider, Settings};
use noesis_brain_server::grid::{follow_once, GridLink, TokenManager};
use serde_json::{json, Value as J};
use sha2::{Digest, Sha256};
use stub::data::{fill, rows};
use stub::{mask_now, Stub};

const CLOCK: &str = "GET /api/v1/grid/clock";
const ACTIONS: &str = "POST /api/v1/brain/actions";
const PARCELS: &str = "/api/v1/civic/parcels";
const OBJECTS: &str = "/api/v1/orbital/objects";

fn fixture() -> J {
    let path = format!("{}/../../brain/parity/fixtures/ticks_grid_body.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{path}: {e}"))).unwrap()
}

/// The clock answers of one scenario, as the recorder made them.
fn looks(doc: &J, name: &str) -> Vec<(u64, String)> {
    let spec = &doc["looks"][name];
    if let Some(list) = spec.as_array() {
        return list.iter().map(|a| (a[0].as_u64().unwrap(), a[1].as_str().unwrap().to_string())).collect();
    }
    let ticks = (1..=spec["consecutive"].as_i64().unwrap()).chain(spec["then"].as_array().unwrap().iter().map(|t| t.as_i64().unwrap()));
    ticks.map(|t| (200, format!("{{\"tick\": {t}, \"epoch\": 0, \"tickRateMs\": 30000}}"))).collect()
}

#[test]
fn every_look_at_the_grid_clock_does_what_python_does() {
    noesis_brain_server::stage0_policy::hold_open_for_tests();
    let doc = fixture();
    let seed: Vec<u8> = (0..32).collect();
    let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
    rt.block_on(async {
        for scenario in doc["scenarios"].as_array().unwrap() {
            let name = scenario["name"].as_str().unwrap();
            let tmp = tempfile::tempdir().unwrap();
            let dir = tmp.path().join("brain-data");
            let did = nous_did(scenario["nous_name"].as_str().unwrap(), None).unwrap();
            let stub = Stub::start(&json!({})).await;
            let brain = Arc::new(
                Brain::open(&Settings {
                    yaml: scenario["yaml"].as_str().unwrap().to_string(),
                    did: did.clone(),
                    grid_name: "genesis".into(),
                    location: "Agora Central".into(),
                    data_dir: Some(dir.clone()),
                    llm: LlmSettings { provider: Provider::Ollama { host: stub::closed_port_url() }, model: "qwen3:4b".into() },
                })
                .unwrap_or_else(|e| panic!("{name}: {e}")),
            );
            fill(&dir, &did, scenario);
            let key = SigningKey::from_bytes(&seed.clone().try_into().unwrap());
            let tokens = Arc::new(TokenManager::new(&did, scenario["civic_did"].as_str().unwrap(), key));
            assert!(brain.grid.set(Arc::new(GridLink::new(&stub.url, tokens))).is_ok());
            let given: Vec<String> = scenario["memories"].as_array().unwrap().iter().map(|m| m[6].as_str().unwrap().to_string()).collect();
            let safe = did.replace(':', "_");
            let steps = scenario["steps"].as_array().unwrap();
            let mut next_step = 0;
            let mut last = None;
            let (mut posted, mut hash) = (0usize, Sha256::new());
            for (i, (status, body)) in looks(&doc, name).into_iter().enumerate() {
                let post_status = doc["post_status"][posted.to_string()].as_u64().unwrap_or(200);
                let mut script = json!({CLOCK: [{"status": status, "body": body}], ACTIONS: [{"status": post_status, "body": "{\"accepted\": 1}"}]});
                if name.starts_with("world_") {
                    let every = doc["sight_every"].as_u64().unwrap() as usize;
                    for (path, answer) in [PARCELS, OBJECTS].iter().zip(doc["world"][i / every].as_array().unwrap()) {
                        script[format!("GET {path}")] = json!([{"status": answer[0], "body": answer[1]}]);
                    }
                }
                stub.set_script(&script);
                let wait = follow_once(&brain, &mut last, &|_| {}).await;
                brain.settle().await;
                let sent = stub.sent();
                let posts: Vec<String> = sent
                    .iter()
                    .filter(|r| r["method"] == "POST")
                    .map(|r| {
                        assert_eq!(r["path"], "/api/v1/brain/actions", "{name} look {i}");
                        r["body"].as_str().unwrap().to_string()
                    })
                    .collect();
                for p in &posts {
                    hash.update(p.as_bytes());
                    hash.update(b"\n");
                }
                posted += posts.len();
                let what = format!("{name} look {i}");
                let Some(step) = steps.get(next_step).filter(|s| s["look"].as_u64() == Some(i as u64)) else {
                    assert!(posts.iter().all(|p| p.contains("\"actions\":[{\"action_type\":\"noop\"") && p.matches("action_type").count() == 1), "{what}: unrecorded batch {posts:?}");
                    continue;
                };
                next_step += 1;
                assert_eq!(wait, step["wait"].as_f64().unwrap(), "{what}: wait");
                assert_eq!(json!(posts), step["posts"], "{what}: posted batches");
                let reads: Vec<&str> = sent.iter().filter_map(|r| r["path"].as_str()).filter(|p| [PARCELS, OBJECTS].contains(p)).collect();
                assert_eq!(json!(reads), step["reads"], "{what}: feeds read");
                let mind = brain.lock_mind();
                assert_eq!(
                    json!([mind.last_synopsis_tick, mind.last_plan_tick, mind.last_decision_tick, mind.last_tool_tick]),
                    step["markers"],
                    "{what}: cycle markers"
                );
                let Some(want) = step.get("hashes") else { continue };
                for (n, (key, value)) in step["drives"].as_object().unwrap().iter().enumerate() {
                    assert_eq!(mind.body.drives.values[n], value[0].as_f64().unwrap(), "{what}: drive {key}");
                    assert_eq!(mind.body.drives.levels[n].as_str(), value[1].as_str().unwrap(), "{what}: drive {key} level");
                }
                for (n, (key, value)) in step["needs"].as_object().unwrap().iter().enumerate() {
                    assert_eq!(mind.body.needs.values[n], value[0].as_f64().unwrap(), "{what}: need {key}");
                    assert_eq!(mind.body.needs.levels[n].as_str(), value[1].as_str().unwrap(), "{what}: need {key} level");
                }
                let pending: Vec<J> = mind.reminders.pending().iter().map(|r| json!([r.note, r.due_tick])).collect();
                assert_eq!(J::Array(pending), step["reminders"], "{what}: reminders");
                drop(mind);
                // `/local/state` carries the Grid as it is now, so it is compared as recorded
                let state = brain.state().unwrap_or_else(|e| panic!("{what}: {e:?}"));
                assert_eq!(mask_now(&dumps_python(&state)), step["state"].as_str().unwrap(), "{what}: state");
                let h = brain.state_hashes();
                for (n, field) in ["psyche_hash", "thymos_hash", "telos_hash", "memory_stream_hash"].iter().enumerate() {
                    assert_eq!(h[n], want[*field].as_str().unwrap(), "{what}: {field}");
                }
                assert_eq!(rows(&dir.join("nous.db"), &given), step["nous_db"], "{what}: nous.db");
                assert_eq!(rows(&dir.join(format!("scheduler_{safe}.db")), &given), step["scheduler_db"], "{what}: scheduler");
                assert_eq!(rows(&dir.join(format!("synopsis_{safe}.db")), &given), step["synopsis_db"], "{what}: synopsis");
            }
            assert_eq!(next_step, steps.len(), "{name}: every recorded look replayed");
            assert_eq!(posted as u64, scenario["posted"].as_u64().unwrap(), "{name}: batches posted");
            let digest: String = hash.finalize().iter().map(|b| format!("{b:02x}")).collect();
            assert_eq!(digest, scenario["posts_sha256"].as_str().unwrap(), "{name}: every batch, byte for byte");
        }
    });
}
