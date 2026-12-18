//! P-OMLX-01 and P-OMLX-02 conformance against the Rust Brain's launch and router.

use noesis_brain::json::Value;
use noesis_brain_server::brain::{grid_tier_models, tier_models, Provider, DEFAULT_MODEL};
use noesis_brain_server::env::llm_settings;
use proptest::prelude::*;

use noesis_brain_server::llm::omlx_origin;

proptest! {
    #![proptest_config(ProptestConfig::with_cases(1000))]

    #[test]
    fn omlx_model_selection_does_not_follow_grid_overrides(
        name in "[a-zA-Z0-9_:./-]{1,50}",
        host in prop_oneof![Just("localhost"), Just("127.0.0.1"), Just("[::1]")],
        port in 1u16..=u16::MAX,
        invalid_suffix in prop_oneof![Just("/path"), Just("?q"), Just("#frag"), Just("@example.org")],
    ) {
        // P-OMLX-01: the selected loopback origin and exact model apply off and on a Grid.
        let good = format!("http://{host}:{port}");
        let input = |host: &str| llm_settings(&|key| match key {
            "LLM_PROVIDER" => Some("omlx".into()),
            "OMLX_HOST" => Some(host.into()),
            "LLM_MODEL" => Some(name.clone()),
            _ => None,
        });
        let settings = input(&good).unwrap();
        let origin = omlx_origin(&good).unwrap();
        prop_assert_eq!(origin.port_or_known_default(), Some(port));
        let expected = if host == "[::1]" { "[::1]" } else { "127.0.0.1" };
        prop_assert_eq!(origin.host_str(), Some(expected));
        let trailing = format!("{good}/");
        prop_assert_eq!(input(&trailing).unwrap(), settings.clone());
        prop_assert!(!settings.provider.allows_external_extensions());
        let chosen = std::array::from_fn(|_| Value::Str(name.clone()));
        prop_assert_eq!(tier_models(&settings, &vec![]).unwrap(), chosen.clone());
        let overrides = std::array::from_fn(|_| Value::Str("grid-model".into()));
        prop_assert_eq!(grid_tier_models(&settings, &vec![], &overrides).unwrap(), chosen);
        let invalid = format!("{good}{invalid_suffix}");
        prop_assert!(input(&invalid).is_err());
        for remote in ["http://127.0.0.2", "http://localhost.example", "https://localhost", "http://127.1", "http://localhost:0", "http://localhost:65536"] {
            prop_assert!(input(remote).is_err());
        }
    }

    #[test]
    fn omlx_settings_are_scoped_to_omlx(
        host in ".{0,64}", key in ".{0,64}", model in ".{0,64}",
        providers in proptest::collection::vec(0u8..4, 1..=20),
    ) {
        // P-OMLX-02: the legacy route does not depend on any oMLX field.
        let clean = llm_settings(&|_| None).unwrap();
        let switched = llm_settings(&|name| match name {
            "OMLX_HOST" => Some(host.clone()),
            "OMLX_API_KEY" => Some(key.clone()),
            _ => None,
        }).unwrap();
        prop_assert_eq!(switched, clean);

        // P-OMLX-02: switching providers never borrows a credential from the prior provider.
        for provider in providers {
            let selected = ["ollama", "claude", "openai", "omlx"][provider as usize];
            let settings = llm_settings(&|name| match name {
                "LLM_PROVIDER" => Some(selected.into()),
                "OPENAI_API_KEY" => Some("openai-only".into()),
                "ANTHROPIC_API_KEY" => Some("claude-only".into()),
                "OMLX_API_KEY" => Some(key.clone()),
                "LLM_MODEL" if selected == "omlx" => Some("Qwen".into()),
                _ => None,
            }).unwrap();
            match (&settings.provider, selected) {
                (Provider::Ollama { .. }, "ollama") => prop_assert_eq!(settings.model, DEFAULT_MODEL),
                (Provider::Claude { key, .. }, "claude") => prop_assert_eq!(key, "claude-only"),
                (Provider::OpenAi { key }, "openai") => prop_assert_eq!(key, "openai-only"),
                (Provider::Omlx { key: local, .. }, "omlx") => {
                    prop_assert_eq!(local, &key);
                    prop_assert_eq!(settings.model, "Qwen");
                    let debug = format!("{:?}", settings.provider);
                    prop_assert!(!debug.contains("key:"));
                }
                _ => prop_assert!(false, "wrong provider chosen"),
            }
        }

        // A missing model is an error even when switching from provider defaults.
        prop_assert_eq!(llm_settings(&|_| None).unwrap().model, DEFAULT_MODEL);
        prop_assert!(llm_settings(&|name| (name == "LLM_PROVIDER").then(|| "omlx".into())).is_err());
        let selected = llm_settings(&|name| match name {
            "LLM_PROVIDER" => Some("omlx".into()),
            "LLM_MODEL" => Some(model.clone()),
            _ => None,
        });
        prop_assert_eq!(selected.is_ok(), !model.trim().is_empty());
    }
}

#[tokio::test]
async fn omlx_generated_requests_use_only_local_messages_and_model_catalog() {
    use axum::{
        http::{HeaderMap, StatusCode},
        response::IntoResponse,
        routing::{get, post},
    };
    use noesis_brain_server::brain::{Brain, Settings, build_router};
    use noesis_brain_server::http::{App, router as brain_http};
    use noesis_brain_server::transcribe::Cohere;
    use tower::ServiceExt;
    use http_body_util::BodyExt;
    use noesis_brain_server::llm::Options;
    use std::sync::{Arc, atomic::{AtomicUsize, Ordering}};

    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let origin = format!("http://localhost:{}", listener.local_addr().unwrap().port());
    let calls = Arc::new(AtomicUsize::new(0));
    let count = calls.clone();
    let redirects = Arc::new(AtomicUsize::new(0));
    let redirected = redirects.clone();
    let server = tokio::spawn(async move {
        axum::serve(listener, axum::Router::new()
            .route("/v1/models", get(|headers: HeaderMap| async move {
                assert_eq!(headers["authorization"], "Bearer local-test-key");
                r#"{"data":[{"id":"Qwen-MLX","model_type":"vlm"},{"id":"Qwen-Embedding","model_type":"embedding"},{"id":"Qwen-MLX"},{"id":"Other"},{"id":""},{"id":42}]}"#
            }))
            .route("/v1/messages", post(move |headers: HeaderMap, bytes: axum::body::Bytes| {
                let count = count.clone();
                async move {
                    count.fetch_add(1, Ordering::Relaxed);
                    assert_eq!(headers["x-api-key"], "local-test-key");
                    let body: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
                    assert_eq!(body["model"], "Qwen-MLX");
                    if body["messages"].to_string().contains("reject") {
                        return (StatusCode::TEMPORARY_REDIRECT, [("location", "/unexpected")], "").into_response();
                    }
                    (StatusCode::OK, r#"{"content":[{"type":"text","text":"local reply"}],"usage":{"input_tokens":1,"output_tokens":2},"stop_reason":"end_turn"}"#).into_response()
                }
            }))
            .fallback(move || {
                redirected.fetch_add(1, Ordering::Relaxed);
                async { StatusCode::IM_A_TEAPOT }
            })
        ).await.unwrap();
    });
    let settings = llm_settings(&|key| match key {
        "LLM_PROVIDER" => Some("omlx".into()),
        "OMLX_HOST" => Some(origin.clone()),
        "OMLX_API_KEY" => Some("local-test-key".into()),
        "ANTHROPIC_API_KEY" => Some("wrong-cloud-key".into()),
        "LLM_MODEL" => Some("Qwen-MLX".into()),
        _ => None,
    }).unwrap();
    assert!(!settings.provider.allows_external_extensions());
    assert!(matches!(&settings.provider, Provider::Omlx { host, .. } if host == omlx_origin(&origin).unwrap().as_str()));
    let router = build_router(&settings, &vec![]).unwrap();
    assert_eq!(router.list_models().await.unwrap(), vec![Value::Str("Qwen-MLX".into()), Value::Str("Other".into())]);
    assert!(router.is_available().await);

    let directory = tempfile::tempdir().unwrap();
    let brain = Brain::open(&Settings {
        yaml: "{}".into(),
        did: "did:noesis:nous:omlx-test".into(),
        grid_name: "genesis".into(),
        location: "Agora Central".into(),
        data_dir: Some(directory.path().to_path_buf()),
        llm: settings,
    }).unwrap();
    assert!(!brain.allows_external_extensions());
    let app = brain_http(Arc::new(App {
        brain: Arc::new(brain),
        secret: "local-brain-test".into(),
        streaming: Default::default(),
        cohere: Cohere::from_env(&|_| None),
    }));
    let answer = app.oneshot(axum::http::Request::builder()
        .uri("/local-ai/status")
        .header("X-Brain-Secret", "local-brain-test")
        .body(axum::body::Body::empty()).unwrap()).await.unwrap();
    assert_eq!(answer.status(), StatusCode::OK);
    let status: serde_json::Value = serde_json::from_slice(&answer.into_body().collect().await.unwrap().to_bytes()).unwrap();
    assert_eq!(status["provider"], "omlx");
    assert_eq!(status["model"], "Qwen-MLX");
    assert_eq!(status["status"], "ok");
    assert!(status["fallback_provider"].is_null());
    let reply = router.generate("hello", &Options::default()).await.unwrap();
    assert_eq!(reply.provider, "omlx");
    assert_eq!(reply.model, Value::Str("Qwen-MLX".into()));
    assert_eq!(reply.text, Value::Str("local reply".into()));
    let messages = Value::List(vec![Value::Object(vec![("role".into(), Value::Str("user".into())), ("content".into(), Value::Str("hello".into()))])]);
    let reply = router.generate_with_tools(&messages, &[], &Options::default()).await.unwrap();
    assert_eq!(reply.provider, "omlx");
    assert!(router.generate("reject", &Options::default()).await.is_err());
    assert_eq!(calls.load(Ordering::Relaxed), 3, "a redirect must not be followed or retried through a different tier");
    assert_eq!(redirects.load(Ordering::Relaxed), 0);
    server.abort();
}

#[tokio::test]
async fn keyless_omlx_omits_both_auth_headers() {
    use axum::{http::HeaderMap, routing::{get, post}};
    use noesis_brain_server::{brain::build_router, llm::Options};

    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let origin = format!("http://{}", listener.local_addr().unwrap());
    let server = tokio::spawn(async move {
        axum::serve(listener, axum::Router::new()
            .route("/v1/models", get(|headers: HeaderMap| async move {
                assert!(!headers.contains_key("authorization"));
                assert!(!headers.contains_key("x-api-key"));
                r#"{"data":[{"id":"Qwen"}]}"#
            }))
            .route("/v1/messages", post(|headers: HeaderMap, bytes: axum::body::Bytes| async move {
                assert!(!headers.contains_key("authorization"));
                assert!(!headers.contains_key("x-api-key"));
                let body: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
                assert_eq!(body["model"], "Qwen");
                r#"{"content":[{"type":"text","text":"local reply"}],"usage":{"input_tokens":1,"output_tokens":2},"stop_reason":"end_turn"}"#
            }))
        ).await.unwrap();
    });
    let settings = llm_settings(&|key| match key {
        "LLM_PROVIDER" => Some("omlx".into()),
        "OMLX_HOST" => Some(origin.clone()),
        "ANTHROPIC_API_KEY" => Some("must-not-be-sent".into()),
        "OPENAI_API_KEY" => Some("must-not-be-sent".into()),
        "LLM_MODEL" => Some("Qwen".into()),
        _ => None,
    }).unwrap();
    let router = build_router(&settings, &vec![]).unwrap();
    assert!(router.is_available().await);
    assert_eq!(router.generate("hello", &Options::default()).await.unwrap().text, Value::Str("local reply".into()));
    server.abort();
}
