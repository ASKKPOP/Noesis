//! P-NOUSCLOUD-03 / P-NOUSCLOUD-05: the launch's model and extension policy survive Grid enrollment.

use noesis_brain::json::{Object, Value};
use noesis_brain_server::brain::{
    grid_router, grid_tier_models, tier_models, Brain, Provider, Settings,
};
use noesis_brain_server::env::{launch, llm_settings};
use noesis_brain_server::grid::{GridLink, TokenManager};
use noesis_brain_server::http::{router, App};
use noesis_brain_server::own_tools::OwnTools;
use noesis_brain_server::tool_loop::ToolSet;
use noesis_brain_server::transcribe::Cohere;
use proptest::prelude::*;
use proptest::test_runner::{Config, RngAlgorithm, TestRng, TestRunner};
use std::sync::Arc;
use tower::ServiceExt;

const DEFAULT_MODEL: &str = "gpt-5.4-mini";

fn checks() -> TestRunner {
    let seed = std::env::var("PBT_SEED")
        .ok()
        .and_then(|s| s.parse::<u64>().ok())
        .unwrap_or_else(|| {
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos() as u64
        });
    let cases = std::env::var("PBT_CASES")
        .ok()
        .and_then(|s| s.parse().ok())
        .unwrap_or(1000);
    eprintln!("[P-NOUSCLOUD-03] PBT_SEED={seed} PBT_CASES={cases}");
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
fn cloud_launch_and_grid_tiers_use_only_the_selected_model() {
    let config = tempfile::NamedTempFile::new().unwrap();
    let config_path = config.path().to_string_lossy().into_owned();
    let overrides = prop::collection::vec(prop::collection::vec("[a-z0-9:-]{0,40}", 3), 1..8);
    checks()
        .run(
            &(
                "[a-zA-Z0-9_-]{12,55}",
                "[a-z0-9:-]{0,40}",
                overrides,
                prop::sample::select(vec![None, Some(""), Some(DEFAULT_MODEL), Some("gpt-5.4"), Some("gpt-5.5")]),
            ),
            |(key, yaml_model, replies, configured)| {
                let get = |name: &str| match name {
                    "LLM_PROVIDER" => Some("openai".into()),
                    "LLM_MODEL" => configured.map(str::to_owned),
                    "BRAIN_HTTP_SECRET" => Some("fixture-secret".into()),
                    "NOUS_CONFIG" => Some(config_path.clone()),
                    "NOUS_HOME" => Some("/tmp/nous-cloud-fixture-home".into()),
                    "NOUS_TOOLS" => {
                        Some(r#"{"command":"external-fixture","args":["research"]}"#.into())
                    }
                    "NOUS_UV" => Some("external-uv".into()),
                    "OPENAI_API_KEY" => Some(key.clone()),
                    "ANTHROPIC_API_KEY" => Some("wrong-provider-key".into()),
                    _ => None,
                };
                let launch = launch(get).map_err(proptest::test_runner::TestCaseError::fail)?;
                if let Provider::OpenAi { key: selected } = &launch.settings.llm.provider {
                    prop_assert_eq!(selected, &key);
                } else {
                    prop_assert!(false, "launched the wrong provider");
                }
                let diagnostic = format!("{:?}", launch.settings.llm);
                prop_assert!(!diagnostic.contains(&key));
                prop_assert!(!launch.settings.llm.provider.allows_external_extensions());
                let section: Object = vec![(
                    "models".into(),
                    Value::Object(vec![("primary".into(), Value::Str(yaml_model))]),
                )];
                let model = configured.filter(|id| !id.is_empty()).unwrap_or(DEFAULT_MODEL);
                prop_assert_eq!(launch.settings.llm.model.as_str(), model);
                let chosen: [Value; 3] = std::array::from_fn(|_| Value::Str(model.into()));
                prop_assert_eq!(
                    tier_models(&launch.settings.llm, &section).unwrap(),
                    chosen.clone()
                );
                for reply in replies {
                    let grid = std::array::from_fn(|i| Value::Str(reply[i].clone()));
                    prop_assert_eq!(
                        grid_tier_models(&launch.settings.llm, &section, &grid).unwrap(),
                        chosen.clone()
                    );
                }
                prop_assert!(launch.tools.is_none());
                prop_assert!(launch.uv.is_none());
                let no_key = llm_settings(&|name| {
                    if name == "OPENAI_API_KEY" {
                        None
                    } else {
                        get(name)
                    }
                });
                prop_assert!(no_key.is_err());
                let foreign_model = llm_settings(&|name| {
                    if name == "LLM_MODEL" {
                        Some("foreign-model".into())
                    } else {
                        get(name)
                    }
                });
                prop_assert!(foreign_model.is_err());
                Ok(())
            },
        )
        .unwrap();
}

#[tokio::test]
async fn cloud_attachment_keeps_the_router_and_refuses_external_controls() {
    let home = tempfile::tempdir().unwrap();
    std::fs::write(
        home.path().join("hooks.json"),
        r#"{"hooks":{"BrainStart":[{"hooks":[{"type":"command","command":"true"}]}]}}"#,
    )
    .unwrap();
    let llm = llm_settings(&|name| match name {
        "LLM_PROVIDER" => Some("openai".into()),
        "OPENAI_API_KEY" => Some("fixture-credential".into()),
        "LLM_MODEL" => Some("gpt-5.5".into()),
        _ => None,
    })
    .unwrap();
    let settings = Settings {
        yaml: "identity: {name: June}\ntelos:\n  earn_money: false\n".into(),
        did: "did:noesis:nous:june".into(),
        grid_name: "genesis".into(),
        location: "Agora Central".into(),
        data_dir: None,
        llm,
    };
    let brain = Arc::new(Brain::open(&settings).unwrap());
    let chosen = vec![Value::Str("gpt-5.5".into())];
    assert_eq!(brain.router().primary.list_models().await.unwrap(), chosen);
    // The hook is valid and available in the same home, but must never start for OpenAI.
    assert!(!brain.start_hooks(home.path()));
    assert!(brain.hooks.get().is_none());

    let grid = std::array::from_fn(|_| Value::Str("untrusted-grid-model".into()));
    let joined_router = grid_router(&settings, &grid, None).unwrap();
    let tokens = TokenManager::new(
        &settings.did,
        "did:civic:genesis:fixture",
        noesis_brain::enroll::key_from_seed(&[1; 32]),
    );
    let link = Arc::new(GridLink::new("http://127.0.0.1:9", Arc::new(tokens)));
    assert!(brain.attach_grid(link, joined_router));
    assert_eq!(brain.router().primary.list_models().await.unwrap(), chosen);
    assert!(!brain.start_hooks(home.path()));

    let app = Arc::new(App {
        brain: brain.clone(),
        secret: "fixture".into(),
        streaming: Default::default(),
        cohere: Cohere::from_env(&|_| None),
    });
    let req = axum::http::Request::get("/local-ai/models")
        .header("X-Brain-Secret", "fixture")
        .body(axum::body::Body::empty())
        .unwrap();
    let response = router(app).oneshot(req).await.unwrap();
    assert_eq!(response.status(), axum::http::StatusCode::OK);
    let body = axum::body::to_bytes(response.into_body(), 4096)
        .await
        .unwrap();
    assert_eq!(
        serde_json::from_slice::<serde_json::Value>(&body).unwrap(),
        serde_json::json!({"models": ["gpt-5.5"], "ollama_available": false})
    );

    let tools = OwnTools {
        brain,
        tick: Arc::new(|| 0),
        ask: None,
        plan: None,
        propose: Some(Arc::new(|_, _| {
            panic!("an external connector proposal escaped the gate")
        })),
    };
    assert!(tools.has("memory_recent"));
    let specs = tools.specs();
    for name in ["my_connectors", "my_connector_add", "my_connector_remove"] {
        assert!(!tools.has(name));
        assert!(specs.iter().all(|spec| spec.name != name));
        assert!(tools.execute(name.into(), Value::Null).await.is_err());
    }
    let connector_on = Value::Object(vec![
        ("setting".into(), Value::Str("connector_on".into())),
        ("value".into(), Value::Str("outside".into())),
    ]);
    assert!(tools
        .execute("my_settings_set".into(), connector_on)
        .await
        .is_err());
}
