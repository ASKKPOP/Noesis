//! Property tests for `noesis_brain::work_logic` (P-NOUSWORK-01, P-NOUSWORK-02), generated inputs
//! only. The same IDs mark the theorems in verification/lean/Verification/NousWork.lean.
//!
//! Seed: `PBT_SEED` repeats a run (it is printed either way). Cases: `PBT_CASES` (default 1000).

use noesis_brain::json::{Object, Value};
use noesis_brain::work_logic::{self as work, Step, FIELD_MAX, NOTICE_MAX};
use proptest::prelude::*;
use proptest::test_runner::{Config, RngAlgorithm, TestRng, TestRunner};
use serde_json::{json, Map, Value as J};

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

const ME: &str = "did:civic:noesis:sophia";
const OTHER: &str = "did:civic:noesis:hermes";
const STAGES: [&str; 10] = ["goal", "define", "plan", "build", "test", "verify", "deploy", "notice", "done", "declined"];

fn value(v: &J) -> Value {
    noesis_brain::json::parse(&v.to_string()).unwrap()
}

// ── The oracle: written apart from work_logic ────────────────────────────────

fn expected_step(stage: &str, builder: &str, me: &str) -> Option<&'static str> {
    if stage == "verify" {
        return (builder != me).then_some("verify");
    }
    let mine = [("goal", "answer"), ("build", "build"), ("test", "test"), ("deploy", "deploy"), ("notice", "notice")];
    mine.into_iter().find(|(s, _)| *s == stage && builder == me).map(|(_, step)| step)
}

/// A card field that is usually what the Grid keeps there, and sometimes anything at all.
fn field(sound: impl Strategy<Value = J> + 'static) -> impl Strategy<Value = Option<J>> {
    prop_oneof![
        8 => sound.prop_map(Some),
        1 => Just(None),
        1 => prop::sample::select(vec![json!(null), json!(true), json!(0), json!(-1), json!(2.5), json!(""), json!([]), json!({})])
            .prop_map(Some),
    ]
}

fn card() -> impl Strategy<Value = J> {
    let did = || prop::sample::select(vec![ME, OTHER]).prop_map(|d| json!(d));
    (
        field(Just(json!("w-1"))),
        field(prop::sample::select(STAGES.to_vec()).prop_map(|s| json!(s))),
        field(did()),
        field((1i64..9).prop_map(|n| json!(n))),
    )
        .prop_map(|(id, stage, builder, version)| {
            let mut out = Map::new();
            for (key, v) in [("work_id", id), ("stage", stage), ("builder", builder), ("version", version)] {
                if let Some(v) = v {
                    out.insert(key.into(), v);
                }
            }
            J::Object(out)
        })
}

#[test]
fn p_nouswork_01_the_step_is_the_nouss_own_and_only_on_a_sound_card() {
    runner("p_nouswork_01").run(&(card(), prop::sample::select(vec![ME, OTHER, ""])), |(card, me)| {
        let sound = !me.is_empty()
            && card["work_id"].is_string()
            && card["builder"].as_str().is_some_and(|b| !b.is_empty())
            && card["version"].as_i64().is_some_and(|v| v >= 1)
            && card["stage"].is_string();
        let want = if sound {
            expected_step(card["stage"].as_str().unwrap(), card["builder"].as_str().unwrap(), me)
        } else {
            None
        };
        prop_assert_eq!(work::my_step(&value(&card), me).map(Step::as_str), want);
        Ok(())
    }).unwrap();
}

// ── P-NOUSWORK-02 ────────────────────────────────────────────────────────────

fn words() -> impl Strategy<Value = String> {
    prop_oneof![
        8 => "[ -~읽\u{1f30d}ß\n\t]{0,30}",
        1 => Just("x".repeat(FIELD_MAX + 7)),
        1 => Just("y ".repeat(NOTICE_MAX)),
        2 => prop::sample::select(vec!["", "   ", "CANNOT do this", "  cannot: no land", "Cannot", "I cannot yet"])
            .prop_map(str::to_string),
    ]
}

fn anything() -> impl Strategy<Value = J> {
    prop_oneof![
        6 => words().prop_map(J::String),
        3 => any::<bool>().prop_map(J::Bool),
        1 => prop::sample::select(vec![json!(null), json!(1), json!([1]), json!({"a": 1})]),
    ]
}

/// What a model might say: JSON with some of a step's fields, bare, inside words, or junk.
fn said() -> impl Strategy<Value = J> {
    let keys = ["accept", "confirm", "passed", "reason", "evidence", "where", "changed", "goal_info", "guide", "presentation"];
    let object = prop::collection::vec(prop::option::weighted(0.8, anything()), keys.len()).prop_map(move |values| {
        let mut out = Map::new();
        for (key, v) in keys.iter().zip(values) {
            if let Some(v) = v {
                out.insert((*key).into(), v);
            }
        }
        J::Object(out).to_string()
    })
    .boxed();
    prop_oneof![
        6 => object.clone().prop_map(J::String),
        3 => ("[^{}]{0,12}", object, "[^{}]{0,12}").prop_map(|(a, o, b)| J::String(format!("{a}{o}{b}"))),
        1 => anything(),
    ]
}

fn text_ok(v: Option<&Value>, limit: usize) -> bool {
    matches!(v, Some(Value::Str(s)) if !s.is_empty() && s.chars().count() <= limit && noesis_brain::pytext::strip(s) == s)
}

/// Would the Grid find this body well-formed for its route? Types, fields and limits only.
fn body_ok(step: Step, body: &Object) -> bool {
    let keys: Vec<&str> = body.iter().map(|(k, _)| k.as_str()).collect();
    let at = |key: &str| noesis_brain::json::get(body, key);
    let flag = |key: &str| matches!(at(key), Some(Value::Bool(_)));
    let number = |key: &str| matches!(at(key), Some(Value::Int(n)) if *n >= 1);
    match step {
        Step::Answer => {
            keys == ["accept", "reason"] && flag("accept")
                && (text_ok(at("reason"), FIELD_MAX)
                    || (at("accept") == Some(&Value::Bool(true)) && at("reason") == Some(&Value::Str(String::new()))))
        }
        Step::Build => keys == ["step", "note"] && number("step") && text_ok(at("note"), FIELD_MAX),
        Step::Test => keys == ["check", "passed", "evidence"] && number("check") && flag("passed") && text_ok(at("evidence"), FIELD_MAX),
        Step::Verify => keys == ["confirm", "reason"] && flag("confirm") && text_ok(at("reason"), FIELD_MAX),
        Step::Deploy => keys == ["where", "changed"] && keys.iter().all(|k| text_ok(at(k), FIELD_MAX)),
        Step::Notice => keys == ["goal_info", "guide", "presentation"] && keys.iter().all(|k| text_ok(at(k), NOTICE_MAX)),
    }
}

#[test]
fn p_nouswork_02_the_body_is_well_formed_or_absent() {
    runner("p_nouswork_02").run(&(said(), anything(), -3i64..9), |(said, outcome, number)| {
        let said = value(&said);
        let outcome = value(&outcome);
        for (step, body) in [
            (Step::Answer, work::parse_answer(&said)),
            (Step::Verify, work::parse_verify(&said)),
            (Step::Test, work::parse_test(&said, number)),
            (Step::Deploy, work::parse_deploy(&said)),
            (Step::Notice, work::parse_notice(&said)),
            (Step::Build, work::build_body(number, &outcome)),
        ] {
            if let Some(body) = body {
                prop_assert!(body_ok(step, &body), "{:?} {:?}", step, body);
            }
        }
        // A step the Nous says it could not do is never marked done.
        if let Some(body) = work::build_body(number, &outcome) {
            let Some(Value::Str(note)) = noesis_brain::json::get(&body, "note") else { unreachable!() };
            prop_assert!(!note.to_uppercase().starts_with("CANNOT"));
        }
        Ok(())
    }).unwrap();
}

#[test]
fn p_nouswork_02_a_clear_answer_is_read_as_given() {
    let word = || "[a-zA-Z읽][a-zA-Z 읽.]{0,30}";
    runner("p_nouswork_02_clear").run(
        &(any::<bool>(), word(), word(), word(), 1i64..50, "[^{}]{0,15}"),
        |(flag, a, b, c, n, lead)| {
            let (a, b, c) = (a.trim_end(), b.trim_end(), c.trim_end());
            let say = |v: J| Value::Str(format!("{lead}{v}"));
            let want = |v: J| match value(&v) {
                Value::Object(o) => Some(o),
                _ => unreachable!(),
            };
            prop_assert_eq!(work::parse_answer(&say(json!({"accept": flag, "reason": a}))), want(json!({"accept": flag, "reason": a})));
            prop_assert_eq!(work::parse_verify(&say(json!({"confirm": flag, "reason": a}))), want(json!({"confirm": flag, "reason": a})));
            prop_assert_eq!(work::parse_test(&say(json!({"passed": flag, "evidence": a})), n),
                            want(json!({"check": n, "passed": flag, "evidence": a})));
            prop_assert_eq!(work::parse_deploy(&say(json!({"where": a, "changed": b}))), want(json!({"where": a, "changed": b})));
            prop_assert_eq!(work::parse_notice(&say(json!({"goal_info": a, "guide": b, "presentation": c}))),
                            want(json!({"goal_info": a, "guide": b, "presentation": c})));
            prop_assert_eq!(work::build_body(n, &Value::Str(a.to_string())).is_some(), !a.to_uppercase().starts_with("CANNOT"));
            Ok(())
        },
    ).unwrap();
}
