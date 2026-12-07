//! On a Grid the Rust Brain runs the models the Python Brain runs (port piece P3a): every case of
//! `brain/parity/fixtures/grid_models.json` — the Grid's choice (`models_for_provider`) and the
//! tiers built from it and the Nous's `llm.models` (`create_brain_app`'s overrides).

use noesis_brain::enroll::models_for_provider;
use noesis_brain::json::{self, Object, Value};
use noesis_brain_server::brain::{grid_tier_models, LlmSettings, Provider};

fn fixture() -> Value {
    let path = format!("{}/../../brain/parity/fixtures/grid_models.json", env!("CARGO_MANIFEST_DIR"));
    json::parse(&std::fs::read_to_string(&path).expect("fixture")).expect("JSON")
}

fn get<'a>(v: &'a Value, k: &str) -> &'a Value {
    let Value::Object(o) = v else { panic!("object") };
    json::get(o, k).unwrap_or_else(|| panic!("missing {k}"))
}

#[test]
fn grid_models_are_python_s() {
    let doc = fixture();
    let Value::List(cases) = get(&doc, "cases") else { panic!("cases") };
    assert!(cases.len() >= 96);
    for (n, c) in cases.iter().enumerate() {
        let claude = *get(c, "provider") == Value::Str("claude".into());
        let Value::Object(local_ai) = get(c, "local_ai") else { panic!("local_ai") };
        let env = match get(c, "env_model") {
            Value::Str(s) => Some(s.as_str()),
            _ => None,
        };
        let grid = models_for_provider(claude, local_ai, env);
        assert_eq!(Value::List(grid.to_vec()), *get(c, "grid"), "case {n} grid");
        let Value::Str(yaml) = get(c, "yaml") else { panic!("yaml") };
        let config = noesis_brain::config::parse_yaml(yaml).expect("yaml");
        let empty = Object::new();
        let section = match json::get(&config, "llm") {
            Some(Value::Object(s)) => s,
            _ => &empty,
        };
        let llm = LlmSettings {
            provider: if claude { Provider::Claude { key: "k".into(), base_url: None } } else { Provider::Ollama { host: "http://127.0.0.1:9".into() } },
            model: env.unwrap_or("qwen3:4b").into(),
        };
        let tiers = grid_tier_models(&llm, section, &grid).expect("tiers");
        assert_eq!(Value::List(tiers.to_vec()), *get(c, "tiers"), "case {n} tiers {:?}", get(c, "grid"));
    }
}

/// P-GRIDJOIN-02 over generated inputs: a Claude Brain on a Grid never runs one of the Grid's local
/// models (only the owner's own `claude-` choice, else its config or Claude defaults); an Ollama
/// Brain runs the Grid's local model for a tier when one is named, else its config or the default.
#[test]
fn p_gridjoin_02_whose_models_run() {
    use proptest::prelude::*;
    use proptest::test_runner::{Config, RngAlgorithm, TestRng, TestRunner};
    let seed: u64 = std::env::var("PBT_SEED").ok().and_then(|s| s.parse().ok()).unwrap_or(20261204);
    let cases: u32 = std::env::var("PBT_CASES").ok().and_then(|s| s.parse().ok()).unwrap_or(1000);
    eprintln!("[P-GRIDJOIN-02] PBT_SEED={seed} PBT_CASES={cases}");
    let mut bytes = [0u8; 32];
    bytes[..8].copy_from_slice(&seed.to_le_bytes());
    let mut runner = TestRunner::new_with_rng(Config { cases, failure_persistence: None, ..Config::default() }, TestRng::from_seed(RngAlgorithm::ChaCha, &bytes));
    let model = prop::sample::select(vec!["llama3:8b", "qwen3:14b", "qwen3:4b", "", "claude-sonnet-4-6", "gemma3:4b"]);
    let opt = |m| prop::option::of(m);
    let strat = (any::<bool>(), opt(model.clone()), opt(model.clone()), opt(model.clone()), opt(model.clone()), opt(model.clone()), opt(model.clone()));
    runner
        .run(&strat, |(claude, s, p, l, env, ys, yl)| {
            let mut local_ai = Object::new();
            for (k, v) in [("small_model", s), ("primary_model", p), ("large_model", l)] {
                if let Some(v) = v {
                    local_ai.push((k.into(), Value::Str(v.into())));
                }
            }
            let mut ym = Object::new();
            if let Some(v) = ys { ym.push(("small".into(), Value::Str(v.into()))); }
            if let Some(v) = yl { ym.push(("large".into(), Value::Str(v.into()))); }
            let section: Object = vec![("models".into(), Value::Object(ym.clone()))];
            let grid = models_for_provider(claude, &local_ai, env);
            let llm = LlmSettings {
                provider: if claude { Provider::Claude { key: "k".into(), base_url: None } } else { Provider::Ollama { host: "http://127.0.0.1:9".into() } },
                model: env.unwrap_or("qwen3:4b").into(),
            };
            let tiers = grid_tier_models(&llm, &section, &grid).unwrap();
            for (i, (tier, key)) in [("small", "small_model"), ("primary", "primary_model"), ("large", "large_model")].iter().enumerate() {
                let from_yaml = json::get(&ym, tier).cloned();
                let default = if claude { ["claude-haiku-4-5-20251001", "claude-sonnet-4-6", "claude-opus-4-8"][i] } else { "qwen3:4b" };
                let fallback = from_yaml.unwrap_or_else(|| Value::Str(default.into()));
                let want = if claude {
                    match env { Some(m) if m.starts_with("claude-") => Value::Str(m.into()), _ => fallback }
                } else {
                    match json::get(&local_ai, key) { Some(Value::Str(m)) if !m.is_empty() => Value::Str(m.clone()), Some(_) => fallback, None => Value::Str("qwen3:4b".into()) }
                };
                prop_assert_eq!(&tiers[i], &want, "tier {} claude={} local_ai={:?} env={:?} yaml={:?}", tier, claude, local_ai, env, ym);
            }
            Ok(())
        })
        .unwrap();
}
