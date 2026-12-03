//! MCP connectors with real processes (P-MCP-01, P-MCP-02, P-MCP-03, P-MCP-04, P-MCP-05, P-MCP-06): the Rust hub
//! talking to a Python connector (tests/mcp/echo_server.py, standard library only) that behaves or misbehaves.
//!
//! Seed: `PBT_SEED` repeats a run (it is printed either way). Cases: `PBT_CASES` (default 1000; 1/50 here, each
//! case starts processes).

use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use noesis_brain::json::{self, Value};
use noesis_brain_server::mcp::{server_env, Conversation, McpHub, Timeouts};
use proptest::prelude::*;
use proptest::test_runner::{Config, RngAlgorithm, TestRng, TestRunner};

fn runner(name: &str) -> TestRunner {
    let seed: u64 = std::env::var("PBT_SEED").ok().and_then(|s| s.parse().ok()).unwrap_or_else(rand_seed);
    let cases: u32 = std::env::var("PBT_CASES").ok().and_then(|s| s.parse().ok()).unwrap_or(1000) / 50;
    eprintln!("[{name}] PBT_SEED={seed} PBT_CASES={}", cases.max(10));
    let mut bytes = [0u8; 32];
    bytes[..8].copy_from_slice(&seed.to_le_bytes());
    let config = Config { cases: cases.max(10), failure_persistence: None, max_shrink_iters: 50, ..Config::default() };
    TestRunner::new_with_rng(config, TestRng::from_seed(RngAlgorithm::ChaCha, &bytes))
}

fn rand_seed() -> u64 {
    use std::hash::{BuildHasher, Hasher};
    let mut h = std::collections::hash_map::RandomState::new().build_hasher();
    h.write_u64(std::process::id() as u64);
    h.finish()
}

fn rt() -> tokio::runtime::Runtime {
    tokio::runtime::Builder::new_multi_thread().worker_threads(2).enable_all().build().unwrap()
}

fn echo() -> String {
    format!("{}/tests/mcp/echo_server.py", env!("CARGO_MANIFEST_DIR"))
}

const FAST: Timeouts = Timeouts { start: Duration::from_secs(5), call: Duration::from_millis(1500) };

fn write_config(home: &Path, servers: &[(&str, &[&str], &str)]) {
    let body: Vec<String> = servers.iter().map(|(name, mode, extra)| {
        let mut args = vec![format!("{:?}", echo())];
        args.extend(mode.iter().map(|m| format!("{m:?}")));
        format!("{name:?}: {{\"command\": \"python3\", \"args\": [{}]{extra}}}", args.join(", "))
    }).collect();
    std::fs::write(home.join("mcp.json"), format!("{{\"mcpServers\": {{{}}}}}", body.join(", "))).unwrap();
}

fn secrets(name: &str) -> Option<String> {
    match name {
        "NOUS_SECRET_GITHUB" => Some("gh-token-1".into()),
        "NOUS_SECRET_SLACK" => Some("slack-token-2".into()),
        _ => None,
    }
}

fn obj(pairs: &[(&str, Value)]) -> Value {
    Value::Object(pairs.iter().map(|(k, v)| (k.to_string(), v.clone())).collect())
}

fn journal(dir: &Path) -> Vec<(String, String, String)> {
    let Ok(text) = std::fs::read_to_string(dir.join("mcp-journal.jsonl")) else { return vec![] };
    text.lines().map(|l| {
        let Some(Value::Object(o)) = json::parse(l) else { panic!("journal line is JSON: {l}") };
        let s = |k: &str| match json::get(&o, k) { Some(Value::Str(s)) => s.clone(), _ => String::new() };
        (s("tool"), s("phase"), s("outcome"))
    }).collect()
}

#[test]
fn a_python_connector_round_trip() {
    let home = tempfile::tempdir().unwrap();
    let data = tempfile::tempdir().unwrap();
    write_config(home.path(), &[("echo", &[], "")]);
    rt().block_on(async {
        let hub = McpHub::start_with(home.path(), Some(data.path()), None, &secrets, FAST).await.expect("hub");
        assert_eq!(hub.status().await, vec![("echo".to_string(), true, 0)]);
        assert!(hub.prompt_section().await.unwrap().contains("Echo tools for tests."));
        let mut conv = Conversation::default();
        // P-MCP-03: not callable before a search found it
        let input = obj(&[("text", Value::Str("hello ✓".into()))]);
        assert!(hub.call(&conv, "mcp__echo__echo", input.clone()).await.unwrap_err().contains("ToolSearch"));
        let found = hub.search(&mut conv, "echo text").await;
        assert_eq!(found.first().map(|t| t.name.as_str()), Some("mcp__echo__echo"));
        assert_eq!(hub.call(&conv, "mcp__echo__echo", input).await.unwrap(), "hello ✓");
        hub.close().await;
    });
    let j = journal(data.path());
    assert_eq!(j, vec![("echo".into(), "sent".into(), String::new()), ("echo".into(), "ended".into(), "ok".into())]);
    let raw = std::fs::read_to_string(data.path().join("mcp-journal.jsonl")).unwrap();
    assert!(!raw.contains("hello"), "the journal never holds the raw input or output");
}

#[test]
fn p_mcp_05_each_server_sees_only_its_own_secrets() {
    let home = tempfile::tempdir().unwrap();
    write_config(home.path(), &[
        ("gh", &[], r#", "env": {"TOKEN": "${NOUS_SECRET_GITHUB}"}"#),
        ("plain", &[], ""),
    ]);
    std::env::set_var("ANTHROPIC_API_KEY", "sk-ant-should-not-leak");
    std::env::set_var("NOUS_SECRET_SLACK", "slack-token-2");
    rt().block_on(async {
        let hub = McpHub::start_with(home.path(), None, None, &secrets, FAST).await.expect("hub");
        let mut conv = Conversation::default();
        hub.search(&mut conv, "environment variable").await;
        let ask = |name: &str| obj(&[("name", Value::Str(name.into()))]);
        assert_eq!(hub.call(&conv, "mcp__gh__env", ask("TOKEN")).await.unwrap(), "gh-token-1");
        for (server, var) in [("gh", "ANTHROPIC_API_KEY"), ("gh", "NOUS_SECRET_SLACK"), ("plain", "TOKEN"),
                              ("plain", "ANTHROPIC_API_KEY"), ("plain", "NOUS_SECRET_SLACK")] {
            assert_eq!(hub.call(&conv, &format!("mcp__{server}__env"), ask(var)).await.unwrap(), "(unset)", "{server} {var}");
        }
        hub.close().await;
    });
    // and the pure rule behind it
    let servers = noesis_brain::mcp::parse(&std::fs::read_to_string(home.path().join("mcp.json")).unwrap(), &secrets);
    let env = server_env(&servers[0], &|k| (k == "PATH").then(|| "/usr/bin".into()));
    assert_eq!(env, vec![("PATH".into(), "/usr/bin".into()), ("TOKEN".into(), "gh-token-1".into())]);
}

#[test]
fn p_mcp_04_allow_narrows() {
    let home = tempfile::tempdir().unwrap();
    write_config(home.path(), &[("echo", &[], r#", "allow": ["ec?o"]"#)]);
    rt().block_on(async {
        let hub = McpHub::start_with(home.path(), None, None, &secrets, FAST).await.expect("hub");
        let mut conv = Conversation::default();
        hub.search(&mut conv, "echo add numbers").await;
        assert!(hub.call(&conv, "mcp__echo__echo", obj(&[("text", Value::Str("x".into()))])).await.is_ok());
        let refused = hub.call(&conv, "mcp__echo__add", obj(&[("a", Value::Int(1)), ("b", Value::Int(2))])).await;
        assert!(refused.unwrap_err().contains("not allowed"));
        hub.close().await;
    });
}

#[test]
fn p_mcp_01_no_valid_server_no_hub() {
    let home = tempfile::tempdir().unwrap();
    rt().block_on(async {
        assert!(McpHub::start_with(home.path(), None, None, &secrets, FAST).await.is_none());
        std::fs::write(home.path().join("mcp.json"), r#"{"mcpServers": {"Bad Name": {"command": "x"}}}"#).unwrap();
        assert!(McpHub::start_with(home.path(), None, None, &secrets, FAST).await.is_none());
    });
}

static REACHED: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
static FAILED: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);

/// P-MCP-02 / P-MCP-06 over generated mixes of connectors and generated searches and calls.
#[test]
fn p_mcp_02_06_misbehaving_connectors_never_reach_the_mind() {
    let modes = prop::sample::select(vec!["", "--exit-on-call", "--hang-on-call", "--garbage-on-call", "--huge-on-call",
                                          "--error-on-call", "--exit-at-start"]);
    // each step: maybe a search, then a call (sometimes of a tool never searched for)
    let op = (
        prop::option::weighted(0.8, prop::sample::select(vec!["echo", "add numbers", "environment", "nothing"])),
        prop::sample::select(vec!["mcp__s0__echo", "mcp__s1__echo", "mcp__s2__add", "mcp__s0__env", "mcp__nope__x", "bogus"]),
    );
    runner("misbehaving").run(&(prop::collection::vec(modes, 1..4), prop::collection::vec(op, 1..10)), |(modes, ops)| {
        let home = tempfile::tempdir().unwrap();
        let data = tempfile::tempdir().unwrap();
        let names: Vec<String> = (0..modes.len()).map(|i| format!("s{i}")).collect();
        let servers: Vec<(&str, Vec<&str>)> = names.iter().zip(&modes)
            .map(|(n, m)| (n.as_str(), if m.is_empty() { vec![] } else { vec![*m] })).collect();
        let cfg: Vec<(&str, &[&str], &str)> = servers.iter().map(|(n, m)| (*n, m.as_slice(), "")).collect();
        write_config(home.path(), &cfg);
        let mut searched: Vec<String> = Vec::new();
        let result: Result<(), TestCaseError> = rt().block_on(async {
            let hub = McpHub::start_with(home.path(), Some(data.path()), None, &secrets, FAST).await.expect("valid config");
            let mut conv = Conversation::default();
            for (query, call) in &ops {
                let t0 = Instant::now();
                if let Some(q) = query {
                    for t in hub.search(&mut conv, q).await {
                        searched.push(t.name);
                    }
                }
                let r = hub.call(&conv, call, obj(&[("text", Value::Str("t".into()))])).await;
                // P-MCP-03: a tool not found yet is refused before any server is touched
                if !searched.iter().any(|t| t == call) {
                    prop_assert!(r.is_err());
                }
                prop_assert!(t0.elapsed() < Duration::from_secs(5), "each step is bounded by the timeouts");
            }
            hub.close().await;
            Ok(())
        });
        result?;
        // P-MCP-06: sent/ended in pairs, in order, only for searched tools
        let j = journal(data.path());
        REACHED.fetch_add(j.len() / 2, std::sync::atomic::Ordering::Relaxed);
        FAILED.fetch_add(j.iter().filter(|e| e.2 == "failed").count(), std::sync::atomic::Ordering::Relaxed);
        prop_assert_eq!(j.len() % 2, 0);
        for pair in j.chunks(2) {
            prop_assert_eq!(&pair[0].1, "sent");
            prop_assert_eq!(&pair[1].1, "ended");
            prop_assert_eq!(&pair[0].0, &pair[1].0);
            prop_assert!(["ok", "tool_error", "failed"].contains(&pair[1].2.as_str()));
        }
        Ok(())
    }).unwrap();
    let (reached, failed) = (REACHED.load(std::sync::atomic::Ordering::Relaxed), FAILED.load(std::sync::atomic::Ordering::Relaxed));
    eprintln!("[misbehaving] calls that reached a connector: {reached}, of which failed: {failed}");
    assert!(reached >= 5 && failed >= 1, "the generated runs must really call connectors, some of them failing");
}

#[test]
fn p_mcp_02_a_failed_server_comes_back_after_its_wait() {
    let home = tempfile::tempdir().unwrap();
    write_config(home.path(), &[("flaky", &["--exit-on-call"], "")]);
    rt().block_on(async {
        let hub = McpHub::start_with(home.path(), None, None, &secrets, FAST).await.expect("hub");
        let mut conv = Conversation::default();
        hub.search(&mut conv, "echo").await;
        assert!(hub.call(&conv, "mcp__flaky__echo", obj(&[])).await.unwrap_err().contains("failed"));
        assert_eq!(hub.status().await, vec![("flaky".to_string(), false, 1)]);
        assert!(hub.search(&mut conv, "echo").await.is_empty(), "a down server's tools vanish");
        tokio::time::sleep(Duration::from_millis(1100)).await;
        assert_eq!(hub.search(&mut conv, "echo").await.len(), 1, "tried again after its wait");
        assert_eq!(hub.status().await, vec![("flaky".to_string(), true, 0)]);
        hub.close().await;
    });
}

#[test]
fn uvx_runs_through_the_apps_uv() {
    // `command: "uvx"` becomes `<NOUS_UV> tool run …`: a stand-in "uv" that records its arguments.
    let home = tempfile::tempdir().unwrap();
    let fake_uv: PathBuf = home.path().join("uv");
    std::fs::write(&fake_uv, format!("#!/bin/sh\necho \"$@\" > {}/uv-args\nexit 1\n", home.path().display())).unwrap();
    std::fs::set_permissions(&fake_uv, std::os::unix::fs::PermissionsExt::from_mode(0o755)).unwrap();
    std::fs::write(home.path().join("mcp.json"), r#"{"mcpServers": {"py": {"command": "uvx", "args": ["mcp-server-time"]}}}"#).unwrap();
    rt().block_on(async {
        let hub = McpHub::start_with(home.path(), None, Some(fake_uv.display().to_string()), &secrets, FAST).await.expect("hub");
        assert_eq!(hub.status().await, vec![("py".to_string(), false, 1)]);
    });
    assert_eq!(std::fs::read_to_string(home.path().join("uv-args")).unwrap().trim(), "tool run mcp-server-time");
}
