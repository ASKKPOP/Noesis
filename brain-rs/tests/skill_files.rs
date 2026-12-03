//! P-SKILLAPP-01: the SKILL.md cases in `tests/fixtures/skill-files.json`, as `skills::parse_skill` answers them.
//! The Nous app (`apps/nous-mac` `NousHome.parseSkill`) is tested against the same recorded answers, so a skill the
//! app shows as valid is exactly one this Brain loads.
//!
//! `RECORD_SKILL_FILES=1 cargo test --test skill_files` rewrites the answers from this code.

use noesis_brain::skills;
use serde_json::{json, Value};

const PATH: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/tests/fixtures/skill-files.json");

fn answer(folder: &str, text: &str) -> Value {
    match skills::parse_skill(text, folder) {
        Some((name, description, _)) => json!({"ok": true, "name": name, "description": description}),
        None => json!({"ok": false}),
    }
}

#[test]
fn skill_files_fixture() {
    let mut doc: Value = serde_json::from_str(&std::fs::read_to_string(PATH).unwrap()).unwrap();
    let record = std::env::var("RECORD_SKILL_FILES").is_ok();
    let cases = doc["cases"].as_array_mut().unwrap();
    assert!(cases.len() >= 2030);
    for case in cases.iter_mut() {
        let got = answer(case["folder"].as_str().unwrap(), case["text"].as_str().unwrap());
        if record {
            case["expect"] = got;
        } else {
            assert_eq!(case["expect"], got, "case {}", case);
        }
    }
    if record {
        std::fs::write(PATH, serde_json::to_string_pretty(&doc).unwrap() + "\n").unwrap();
    }
}
