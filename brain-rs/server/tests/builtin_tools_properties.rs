//! Property tests for the built-in tools' connector (P-TOOLCONN-02): `NOUS_TOOLS` read as Python's
//! launch rules would have it, and the connector's tools offered to the tool loop under their plain
//! names, each call reaching the connector and its answer or error coming back, a connector that dies
//! failing only that call. The connector is the tests' echo server (Python, standard library).
//! Seed `PBT_SEED` (printed), cases `PBT_CASES` (default 1000; 100 for the process tests).

use noesis_brain::json::Value;
use noesis_brain_server::builtin_tools::{server_from_env, BuiltinTools, SERVER};
use noesis_brain_server::tool_loop::ToolSet;
use proptest::prelude::*;
use proptest::test_runner::{Config, RngAlgorithm, TestRng, TestRunner};
use serde_json::json;

fn runner(name: &str, cases: u32) -> TestRunner {
    let seed: u64 = std::env::var("PBT_SEED").ok().and_then(|s| s.parse().ok()).unwrap_or_else(rand_seed);
    let cases: u32 = std::env::var("PBT_CASES").ok().and_then(|s| s.parse().ok()).map_or(cases, |c: u32| c.min(cases));
    eprintln!("[{name}] PBT_SEED={seed} PBT_CASES={cases}");
    let mut bytes = [0u8; 32];
    bytes[..8].copy_from_slice(&seed.to_le_bytes());
    TestRunner::new_with_rng(Config { cases, failure_persistence: None, ..Config::default() }, TestRng::from_seed(RngAlgorithm::ChaCha, &bytes))
}

fn rand_seed() -> u64 {
    use std::hash::{BuildHasher, Hasher};
    let mut h = std::collections::hash_map::RandomState::new().build_hasher();
    h.write_u64(std::process::id() as u64);
    h.finish()
}

fn echo() -> String {
    format!("{}/tests/mcp/echo_server.py", env!("CARGO_MANIFEST_DIR"))
}

/// P-TOOLCONN-02 (reading the launch): `NOUS_TOOLS` names the connector only as `{"command": <non-empty
/// text>, "args": [<text>…]}`; anything else means no built-in tools.
#[test]
fn p_toolconn_02_the_launch_names_the_connector() {
    let arg = prop_oneof![Just(json!("a")), Just(json!("-m")), Just(json!(3)), Just(json!(null))];
    let doc = prop_oneof![
        (prop_oneof![Just(json!("python3")), Just(json!("")), Just(json!(5))], prop::option::of(prop::collection::vec(arg, 0..3)))
            .prop_map(|(c, a)| { let mut o = json!({"command": c}); if let Some(a) = a { o["args"] = json!(a); } o.to_string() }),
        Just("not json".to_string()), Just("[]".to_string()), Just("{}".to_string()),
        Just(r#"{"command": "x", "args": "y"}"#.to_string()),
    ];
    runner("P-TOOLCONN-02 launch", 1000)
        .run(&prop::option::of(doc), |text| {
            let got = server_from_env(text.as_deref());
            let want = text.as_deref().and_then(|t| serde_json::from_str::<serde_json::Value>(t).ok()).and_then(|v| {
                let c = v.get("command")?.as_str().filter(|c| !c.is_empty())?.to_string();
                let args = match v.get("args") {
                    None => vec![],
                    Some(serde_json::Value::Array(a)) => a.iter().map(|x| x.as_str().map(str::to_string)).collect::<Option<Vec<_>>>()?,
                    Some(_) => return None,
                };
                Some((c, args))
            });
            prop_assert_eq!(got.as_ref().map(|s| (s.command.clone(), s.args.clone())), want);
            if let Some(s) = got {
                prop_assert_eq!(s.name.as_str(), SERVER);
                prop_assert!(s.env.is_empty() && s.allow.is_empty());
            }
            Ok(())
        })
        .unwrap();
}

/// P-TOOLCONN-02 (using it): the connector's tools under their plain names, each call answered by the
/// connector (an `isError` answer as an error), a connector that exits failing that call only.
#[test]
fn p_toolconn_02_the_tools_reach_the_connector() {
    let rt = tokio::runtime::Builder::new_multi_thread().worker_threads(2).enable_all().build().unwrap();
    let mode = prop::sample::select(vec!["", "--error-on-call", "--exit-on-call"]);
    runner("P-TOOLCONN-02 calls", 100)
        .run(&(mode, "[a-z ]{0,12}"), |(mode, text)| {
            rt.block_on(async {
                let tmp = tempfile::tempdir().unwrap();
                let mut args = vec![echo()];
                if !mode.is_empty() {
                    args.push(mode.to_string());
                }
                let server = server_from_env(Some(&json!({"command": "python3", "args": args}).to_string())).unwrap();
                let tools = BuiltinTools::start(server, tmp.path(), Some(tmp.path()), None).await.expect("the echo connector starts");
                let names: Vec<String> = tools.specs().into_iter().map(|s| s.name).collect();
                prop_assert_eq!(&names, &vec!["echo".to_string(), "add".to_string(), "env".to_string()]);
                let got = tools.execute("echo".into(), Value::Object(vec![("text".into(), Value::Str(text.clone()))])).await;
                match mode {
                    "" => prop_assert_eq!(got, Ok(text.clone())),
                    "--error-on-call" => prop_assert_eq!(got, Err(text.clone())),
                    _ => prop_assert!(matches!(&got, Err(e) if e.starts_with("the connector failed")), "{:?}", got),
                }
                // its journal has the call, with digests only
                let journal = std::fs::read_to_string(tmp.path().join("mcp-journal.jsonl")).unwrap();
                prop_assert_eq!(journal.lines().count(), 2);
                prop_assert!(!journal.contains("\"text\":"), "raw input in the journal");
                tools.close().await;
                Ok(())
            })
        })
        .unwrap();
}
