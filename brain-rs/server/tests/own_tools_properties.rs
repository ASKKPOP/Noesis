//! P-CHATCTL-06 on the Rust Brain's own-resource chat tools (port piece P3b): goal_add adds exactly
//! one non-empty active goal or refuses and changes nothing; goal_drop abandons exactly the goal at
//! that index or refuses and changes nothing. Real `OwnTools` on a real `Brain`, generated inputs.
//!
//! Seed: `PBT_SEED` (printed). Cases: `PBT_CASES` (default 1000).

use std::sync::Arc;

use noesis_brain::json::Value;
use noesis_brain_server::brain::{Brain, LlmSettings, Provider, Settings};
use noesis_brain_server::own_tools::OwnTools;
use noesis_brain_server::tool_loop::ToolSet;
use proptest::prelude::*;
use proptest::test_runner::{Config, RngAlgorithm, TestRng, TestRunner};

fn runner(name: &str) -> TestRunner {
    let seed: u64 = std::env::var("PBT_SEED").ok().and_then(|s| s.parse().ok()).unwrap_or(20261204);
    let cases: u32 = std::env::var("PBT_CASES").ok().and_then(|s| s.parse().ok()).unwrap_or(1000);
    eprintln!("[{name}] PBT_SEED={seed} PBT_CASES={cases}");
    let mut bytes = [0u8; 32];
    bytes[..8].copy_from_slice(&seed.to_le_bytes());
    TestRunner::new_with_rng(Config { cases, failure_persistence: None, ..Config::default() }, TestRng::from_seed(RngAlgorithm::ChaCha, &bytes))
}

fn any_value() -> impl Strategy<Value = Value> {
    prop_oneof![
        Just(Value::Null),
        any::<bool>().prop_map(Value::Bool),
        (-3i64..30).prop_map(Value::Int),
        (-1.0f64..2.0).prop_map(Value::Float),
        "[ a-zé]{0,12}".prop_map(Value::Str),
        prop::sample::select(vec!["short_term", "medium_term", "long_term"]).prop_map(|s| Value::Str(s.into())),
        Just(Value::Str("x".repeat(501))),
    ]
}

fn call() -> impl Strategy<Value = (String, Value)> {
    prop_oneof![
        (prop::option::of(any_value()), prop::option::of(any_value()), prop::option::of(any_value())).prop_map(|(d, h, p)| {
            let mut o = Vec::new();
            if let Some(d) = d { o.push(("description".to_string(), d)); }
            if let Some(h) = h { o.push(("horizon".to_string(), h)); }
            if let Some(p) = p { o.push(("priority".to_string(), p)); }
            ("goal_add".to_string(), Value::Object(o))
        }),
        any_value().prop_map(|i| ("goal_drop".to_string(), Value::Object(vec![("index".to_string(), i)]))),
    ]
}

fn snapshot(b: &Brain) -> Vec<(String, String, String)> {
    b.lock_telos().goals.iter().map(|g| (g.description.clone(), g.goal_type.as_str().to_string(), g.status.as_str().to_string())).collect()
}

#[test]
fn p_chatctl_06_own_tools_change_only_what_they_say() {
    let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
    runner("P-CHATCTL-06 rust").run(&prop::collection::vec(call(), 1..10), |calls| {
        let brain = Arc::new(Brain::open(&Settings {
            yaml: "identity: {name: June}\ntelos:\n  short_term: [\"learn the Grid\"]\n  medium_term: [\"build\"]\n".into(),
            did: "did:noesis:nous:june".into(),
            grid_name: "genesis".into(),
            location: "Agora Central".into(),
            data_dir: None,
            llm: LlmSettings { provider: Provider::Ollama { host: "http://127.0.0.1:9".into() }, model: "qwen3:4b".into() },
        }).unwrap());
        let tools = OwnTools { brain: brain.clone(), tick: Arc::new(|| 3), ask: None, plan: None, propose: None };
        for (name, input) in calls {
            let before = snapshot(&brain);
            let ok = rt.block_on(tools.execute(name.clone(), input.clone())).is_ok();
            let after = snapshot(&brain);
            if !ok {
                prop_assert_eq!(&after, &before);
            } else if name == "goal_add" {
                prop_assert_eq!(&after[..after.len() - 1], &before[..]);
                prop_assert_eq!(after.len(), before.len() + 1);
                let last = after.last().unwrap();
                prop_assert!(!last.0.is_empty() && last.2 == "active");
            } else {
                let Value::Object(o) = &input else { unreachable!() };
                let Some((_, Value::Int(i))) = o.first() else { panic!("an accepted drop has an int index") };
                let i = *i as usize;
                for j in 0..after.len() {
                    if j != i { prop_assert_eq!(&after[j], &before[j]); }
                }
                prop_assert_eq!(&after[i].2, "abandoned");
                prop_assert_eq!(&after[i].0, &before[i].0);
            }
        }
        Ok(())
    })
    .unwrap();
}
