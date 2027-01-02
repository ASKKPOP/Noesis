use crate::brain::{Brain, LlmSettings, Provider, Settings};
use crate::chat::ChatRequest;
use noesis_brain::json::Value;
use proptest::prelude::*;
use std::sync::Arc;

// P-WRITE-22. No reachable model. Creation followed by duplicate attempts
// must emit exactly one receipt per turn including refused writes.
#[test]
fn write22() {
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .unwrap();
    let seed = std::env::var("PBT_SEED")
        .unwrap_or("20270101".into())
        .parse::<u64>()
        .unwrap();
    eprintln!("P-WRITE-22 seed={seed} cases=1000");
    let mut runner = proptest::test_runner::TestRunner::new(ProptestConfig {
        cases: 1000,
        failure_persistence: None,
        rng_seed: proptest::test_runner::RngSeed::Fixed(seed),
        ..Default::default()
    });
    runner.run(&("[a-z]{3,12}",2..5usize), |(name,n)| {
        let brain = Arc::new(Brain::open_automatic(&Settings {
            yaml:"identity: {name: Fixture}".into(),did:"did:noesis:nous:test".into(),
            grid_name:"genesis".into(),location:"Here".into(),data_dir:None,
            llm:LlmSettings{provider:Provider::Ollama{host:"http://127.0.0.1:9".into()},model:"qwen3:4b".into()}
        }).unwrap());
        let args=serde_json::json!({"action":"create","name":name,"instructions":"Read twice","description":"Read"});
        let text=format!("Use my_skill_learn exactly once with these arguments {args}. Return a short confirmation. /no_think");
        for i in 0..n {
            let (_,actions)=runtime.block_on(brain.chat_turn_with(&ChatRequest{text:text.clone(),history:vec![],images:vec![]},Some(Arc::new(|_|{}))));
            prop_assert_eq!(actions.len(),1);
            prop_assert!(matches!(&actions[0],Value::Object(o) if noesis_brain::json::get(o,"refused")==Some(&Value::Bool(i!=0))));
        }
        Ok(())
    }).unwrap();
}

#[test]
fn write22_requires_a_whole_command() {
    let prefix = "Use my_skill_learn exactly once with these arguments ";
    let args =
        r#"{"name":"aaa","action":"create","description":"Read","instructions":"Read twice"}"#;
    for raw in [
        format!("Quoted: {prefix}{args}"),
        format!("{prefix}{args} then revise"),
        format!("{prefix}{args}{args}"),
        format!(
            "{prefix}{}",
            r#"{"action":"create","name":"aaa","name":"bbb"}"#
        ),
        format!(
            "{prefix}{}",
            r#"{"action":"create","name":"aaa","description":{}}"#
        ),
    ] {
        assert!(super::direct::arguments(&raw).is_none());
    }
    assert!(super::direct::arguments(&format!("{prefix}{args}")).is_some());
}
