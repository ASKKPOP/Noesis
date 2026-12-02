//! Replays `brain/parity/fixtures/hooks.json` — what the Python Brain's hooks decide — against
//! `noesis_brain::hooks` (P-HOOKS-01…06, D-MIND-11).

use noesis_brain::hooks::{self, Config, Kind, Schedule};
use noesis_brain::json::{self, Value};
use serde_json::Value as J;

fn fixture() -> J {
    let path = format!("{}/../brain/parity/fixtures/hooks.json", env!("CARGO_MANIFEST_DIR"));
    let doc: J = serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
    assert_eq!(doc["fixture"], "hooks");
    assert_eq!(doc["version"], 1);
    doc
}

/// A fixture value as the Brain's own JSON reader holds it (integers of any size kept).
fn value(v: &J) -> Value {
    json::parse(&serde_json::to_string(v).unwrap()).unwrap()
}

fn config_json(c: &Config) -> J {
    J::Array(c.groups.iter().map(|(event, groups)| {
        J::Array(vec![J::String(event.clone()), J::Array(groups.iter().map(|g| serde_json::json!({
            "matcher": g.matcher,
            "every": g.every,
            "hooks": g.hooks.iter().map(|h| serde_json::json!({
                "type": h.kind.as_str(), "text": h.text, "timeout": h.timeout,
            })).collect::<Vec<_>>(),
        })).collect())])
    }).collect())
}

/// `every` beyond i64 is kept as "never again" (saturated); compare it that way.
fn normalise(mut expected: J) -> J {
    if let J::Array(events) = &mut expected {
        for e in events {
            for g in e[1].as_array_mut().unwrap() {
                if !g["every"].is_i64() {
                    g["every"] = J::from(i64::MAX);
                }
                for h in g["hooks"].as_array_mut().unwrap() {
                    h["timeout"] = J::from(h["timeout"].as_f64().unwrap());
                }
            }
        }
    }
    expected
}

#[test]
fn constants() {
    let d = fixture();
    assert_eq!(d["constants"]["output_max"], hooks::OUTPUT_MAX);
    assert_eq!(d["constants"]["block_exit"], hooks::BLOCK_EXIT);
    let events: Vec<&str> = d["constants"]["events"].as_array().unwrap().iter().map(|e| e.as_str().unwrap()).collect();
    assert_eq!(events, hooks::EVENTS);
}

#[test]
fn p_hooks_01_parse_matches_python() {
    let d = fixture();
    let cases = d["parse"].as_array().unwrap();
    assert!(cases.len() >= 500);
    for (n, case) in cases.iter().enumerate() {
        let text = case["text"].as_str().unwrap();
        let got = json::parse(text).map(|doc| hooks::parse(&doc));
        let valid = case["valid"].as_bool().unwrap();
        match got {
            Some(Ok(cfg)) => {
                assert!(valid, "case {n}: Rust accepts what Python refuses: {text}");
                assert_eq!(config_json(&cfg), normalise(case["config"].clone()), "case {n}: {text}");
                assert_eq!(hooks::load(text), cfg);
            }
            _ => {
                assert!(!valid, "case {n}: Rust refuses what Python accepts: {text}");
                assert!(hooks::load(text).is_empty());
            }
        }
    }
}

#[test]
fn p_hooks_06_matching_matches_python() {
    for case in fixture()["match"].as_array().unwrap() {
        let matcher = case["matcher"].as_str();
        let mut group = serde_json::json!({"hooks": [{"type": "command", "command": "x"}]});
        if let Some(m) = matcher {
            group["matcher"] = J::from(m);
        }
        let doc = value(&serde_json::json!({"hooks": {"ChatReceived": [group]}}));
        let cfg = hooks::parse(&doc).unwrap();
        let subject = case["subject"].as_str().unwrap();
        assert_eq!(cfg.for_event("ChatReceived")[0].matches(subject), case["result"].as_bool().unwrap(), "{case}");
    }
}

#[test]
fn p_hooks_02_03_schedule_matches_python() {
    for case in fixture()["schedule"].as_array().unwrap() {
        let everies: Vec<i64> = case["every"].as_array().unwrap().iter().map(|e| e.as_i64().unwrap()).collect();
        let doc = value(&serde_json::json!({"hooks": {"Tick": everies.iter().enumerate().map(|(i, e)|
            serde_json::json!({"every": e, "hooks": [{"type": "command", "command": format!("h{i}")}]})).collect::<Vec<_>>()}}));
        let cfg = hooks::parse(&doc).unwrap();
        let mut sched = Schedule::default();
        for step in case["steps"].as_array().unwrap() {
            let busy: Vec<usize> = step["busy"].as_array().unwrap().iter().map(|b| b.as_u64().unwrap() as usize).collect();
            let starts = sched.on_tick(&cfg, step["tick"].as_i64().unwrap(), |(g, _)| busy.contains(&g));
            let got: Vec<u64> = starts.iter().map(|(g, _)| *g as u64).collect();
            let want: Vec<u64> = step["starts"].as_array().unwrap().iter().map(|s| s.as_u64().unwrap()).collect();
            assert_eq!(got, want, "{case}");
        }
    }
}

#[test]
fn p_hooks_04_decisions_match_python() {
    let d = fixture();
    for case in d["decide"]["command"].as_array().unwrap() {
        let code = case["code"].as_i64().map(|c| c as i32);
        assert_eq!(hooks::decide_command(code, case["stderr"].as_str().unwrap()).as_deref(), case["reason"].as_str(), "{case}");
    }
    for case in d["decide"]["prompt"].as_array().unwrap() {
        assert_eq!(hooks::decide_prompt(case["reply"].as_str().unwrap()).as_deref(), case["reason"].as_str(), "{case}");
    }
}

/// The fixture read by the Brain's own JSON reader, which keeps integers of any size.
fn raw_payloads() -> Vec<Value> {
    let path = format!("{}/../brain/parity/fixtures/hooks.json", env!("CARGO_MANIFEST_DIR"));
    let Some(Value::Object(top)) = json::parse(&std::fs::read_to_string(&path).unwrap()) else { panic!() };
    let Some(Value::List(items)) = json::get(&top, "payload").cloned() else { panic!() };
    items
}

#[test]
fn payload_matches_python() {
    let raw = raw_payloads();
    for (n, case) in fixture()["payload"].as_array().unwrap().iter().enumerate() {
        let Value::Object(entry) = &raw[n] else { panic!() };
        let Some(Value::Object(fields)) = json::get(entry, "fields").cloned() else { panic!() };
        let got = hooks::payload(case["event"].as_str().unwrap(), case["nous"].as_str().unwrap(),
                                 case["tick"].as_i64().unwrap(), &fields);
        assert_eq!(got, case["text"].as_str().unwrap());
    }
}

#[test]
fn p_hooks_05_kept_matches_python() {
    for case in fixture()["kept"].as_array().unwrap() {
        let code = case["code"].as_i64().map(|c| c as i32);
        let event = case["event"].as_str().unwrap();
        let got = hooks::command_text(code, case["stdout"].as_str().unwrap()).map(|t| hooks::memory(event, &t));
        assert_eq!(got.as_deref(), case["memory"].as_str(), "{case}");
    }
}

#[test]
fn kinds() {
    assert_eq!(Kind::Command.as_str(), "command");
    assert_eq!(Kind::Prompt.as_str(), "prompt");
}
