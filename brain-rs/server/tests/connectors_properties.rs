//! The owner's connectors in the running Rust Brain (D-MIND-13), with real processes: the program
//! itself, and `Connectors` with the Brain's real chat turn and a scripted model server. The connector
//! is the tests' echo server (Python, standard library).
//!
//! - P-CONNRUN-01 the valid servers of `NOUS_HOME/mcp.json` start in the background; serving waits for
//!   none; with none, nothing changes.
//! - P-CONNRUN-02 a loop is offered `ToolSearch`, and a connector tool only after a search of that
//!   loop returned it.
//! - P-CONNRUN-03 `my_connectors` and `/local/tools` say "running" exactly for the servers that are up.
//! - P-CONNRUN-04 whatever a connector lists, what the model is offered it can take.
//! - P-CONNRUN-05 stopping stops every server process, one still starting included.
//!
//! Same rules as verification/tla/ConnectorRun.tla and verification/lean/Verification/ConnectorRun.lean.
//! Seed `PBT_SEED` (printed). Cases `PBT_CASES` (default 1000; a twentieth, at least 12, where each case
//! starts processes).

mod stub;

use std::path::Path;
use std::sync::Arc;
use std::time::{Duration, Instant};

use noesis_brain::json::{self, Value};
use noesis_brain::mcp::{offered, Tool, DESCRIPTION_MAX, NAME_MAX};
use noesis_brain_server::brain::{Brain, LlmSettings, Provider, Settings};
use noesis_brain_server::chat::ChatRequest;
use noesis_brain_server::connectors::Connectors;
use noesis_brain_server::mcp::Timeouts;
use proptest::prelude::*;
use proptest::test_runner::{Config, RngAlgorithm, TestRng, TestRunner};
use serde_json::{json, Value as J};
use stub::{to_json, Stub};

fn runner(name: &str, processes: bool) -> TestRunner {
    let seed: u64 = std::env::var("PBT_SEED").ok().and_then(|s| s.parse().ok()).unwrap_or(20261205);
    let mut cases: u32 = std::env::var("PBT_CASES").ok().and_then(|s| s.parse().ok()).unwrap_or(1000);
    if processes {
        cases = (cases / 20).max(12);
    }
    eprintln!("[{name}] PBT_SEED={seed} PBT_CASES={cases}");
    let mut bytes = [0u8; 32];
    bytes[..8].copy_from_slice(&seed.to_le_bytes());
    let config = Config { cases, failure_persistence: None, max_shrink_iters: if processes { 30 } else { 1000 }, ..Config::default() };
    TestRunner::new_with_rng(config, TestRng::from_seed(RngAlgorithm::ChaCha, &bytes))
}

fn rt() -> tokio::runtime::Runtime {
    tokio::runtime::Builder::new_multi_thread().worker_threads(2).enable_all().build().unwrap()
}

fn echo() -> String {
    format!("{}/tests/mcp/echo_server.py", env!("CARGO_MANIFEST_DIR"))
}

const FAST: Timeouts = Timeouts { start: Duration::from_secs(5), call: Duration::from_secs(3) };

#[derive(Debug, Clone, Copy, PartialEq)]
enum Kind {
    Good,
    Slow,
    Exits,
    NoCommand,
}

fn kind() -> impl Strategy<Value = Kind> {
    prop::sample::select(vec![Kind::Good, Kind::Good, Kind::Slow, Kind::Exits, Kind::NoCommand])
}

/// A marker on the server's command line, so its process can be looked for.
fn tag(home: &Path, i: usize) -> String {
    format!("--tag={}-{i}", home.file_name().unwrap().to_string_lossy())
}

fn write_config(home: &Path, kinds: &[Kind]) {
    let servers: serde_json::Map<String, J> = kinds
        .iter()
        .enumerate()
        .map(|(i, k)| {
            let mut args = vec![echo(), tag(home, i)];
            match k {
                Kind::Slow => args.push("--slow-start".into()),
                Kind::Exits => args.push("--exit-at-start".into()),
                _ => {}
            }
            let server = if *k == Kind::NoCommand { json!({"args": args}) } else { json!({"command": "python3", "args": args}) };
            (format!("c{i}"), server)
        })
        .collect();
    std::fs::write(home.join("mcp.json"), json!({"mcpServers": servers}).to_string()).unwrap();
}

fn pids(pattern: &str) -> Vec<String> {
    let out = std::process::Command::new("pgrep").args(["-f", "--", pattern]).output().expect("pgrep");
    String::from_utf8_lossy(&out.stdout).split_whitespace().map(str::to_string).collect()
}

async fn until(what: &str, mut ready: impl FnMut() -> bool) {
    let start = Instant::now();
    while !ready() {
        assert!(start.elapsed() < Duration::from_secs(20), "never: {what}");
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
}

fn brain(model_url: &str, home: &Path) -> Arc<Brain> {
    let brain = Brain::open(&Settings {
        yaml: "identity: {name: June}\ntelos:\n  short_term: [\"learn\"]\n".into(),
        did: "did:noesis:nous:june".into(),
        grid_name: "genesis".into(),
        location: "Agora Central".into(),
        data_dir: None,
        llm: LlmSettings { provider: Provider::Ollama { host: model_url.to_string() }, model: "qwen3:4b".into() },
    })
    .unwrap();
    brain.nous_home.set(home.to_path_buf()).unwrap();
    Arc::new(brain)
}

fn say(text: &str) -> J {
    json!({"model": "qwen3:4b", "message": {"role": "assistant", "content": text}, "done": true})
}

fn call(name: &str, arguments: J) -> J {
    json!({"model": "qwen3:4b", "done": true, "message": {"role": "assistant", "content": "",
        "tool_calls": [{"function": {"name": name, "arguments": arguments}}]}})
}

fn script(rounds: &[J]) -> J {
    json!({
        "GET /api/tags": [{"status": 200, "body": "{\"models\": [{\"name\": \"qwen3:4b\"}]}"}],
        "POST /api/chat": rounds.iter().map(|r| json!({"status": 200, "body": r.to_string()})).collect::<Vec<_>>(),
    })
}

/// The model requests' bodies, in order.
fn asked(stub: &Stub) -> Vec<J> {
    stub.sent().iter().filter(|r| r["path"] == "/api/chat").map(|r| serde_json::from_str(r["body"].as_str().unwrap()).unwrap()).collect()
}

fn names(body: &J) -> Vec<String> {
    body["tools"].as_array().map(|t| t.iter().map(|t| t["function"]["name"].as_str().unwrap().to_string()).collect()).unwrap_or_default()
}

fn connector_names(body: &J) -> Vec<String> {
    names(body).into_iter().filter(|n| n == "ToolSearch" || n.starts_with("mcp__")).collect()
}

/// P-CONNRUN-04: only a name the model server takes; a capped description; always an object schema.
#[test]
fn p_connrun_04_what_a_search_may_add() {
    let name = prop_oneof![
        "mcp__[a-z0-9-]{1,10}__[A-Za-z0-9_-]{1,20}",
        "mcp__c__[ .é/]{0,5}x",
        "mcp__c__[a-z]{50,90}",
        Just(String::new()),
    ];
    let schema = prop_oneof![
        Just(r#"{"type":"object","properties":{"a":{"type":"string"}}}"#.to_string()),
        Just(r#"{"type":"string"}"#.to_string()),
        Just("[1]".to_string()),
        Just("not json".to_string()),
        (7900usize..8200).prop_map(|n| format!(r#"{{"type":"object","d":"{}"}}"#, "x".repeat(n))),
    ];
    let description = prop_oneof![".{0,40}", (1990usize..2020).prop_map(|n| "é".repeat(n))];
    runner("P-CONNRUN-04", false)
        .run(&(name, description, schema), |(name, description, schema)| {
            let fine = !name.is_empty() && name.len() <= NAME_MAX && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-');
            let got = offered(&Tool { name: name.clone(), description: description.clone(), schema: schema.clone() });
            prop_assert_eq!(got.is_some(), fine, "{}", name);
            if let Some((n, d, s)) = got {
                prop_assert_eq!(n, name);
                prop_assert_eq!(d, description.chars().take(DESCRIPTION_MAX).collect::<String>());
                let s = to_json(&s);
                prop_assert_eq!(&s["type"], &json!("object"));
                let kept = schema.len() <= 8000 && serde_json::from_str::<J>(&schema).is_ok_and(|v| v["type"] == "object");
                let want = if kept { serde_json::from_str(&schema).unwrap() } else { json!({"type": "object"}) };
                prop_assert_eq!(s, want);
            }
            Ok(())
        })
        .unwrap();
}

/// P-CONNRUN-01, -03, -05: starting returns at once and the status reads while servers are starting;
/// then exactly the good ones are "running"; one killed is not; stopping leaves no process.
#[test]
fn p_connrun_01_03_05_start_report_stop() {
    let rt = rt();
    runner("P-CONNRUN-01/03/05", true)
        .run(&(prop::collection::vec(kind(), 0..4), any::<bool>(), any::<prop::sample::Index>()), |(kinds, stop_early, victim)| {
            rt.block_on(async {
                let home = tempfile::tempdir().unwrap();
                write_config(home.path(), &kinds);
                let brain = brain("http://127.0.0.1:9", home.path());
                let valid: Vec<String> = kinds.iter().enumerate().filter(|(_, k)| **k != Kind::NoCommand).map(|(i, _)| format!("c{i}")).collect();
                let began = Instant::now();
                let started = Connectors::start(home.path(), None, None, &|_| None, FAST);
                if let Some(c) = &started {
                    brain.connectors.set(c.clone()).ok().unwrap();
                }
                prop_assert_eq!(started.as_ref().map(|c| c.names().to_vec()).unwrap_or_default(), valid.clone());
                // nothing waits for a server, a slow one included (it answers after 30 s)
                let listed = to_json(&brain.local_tools().await);
                prop_assert!(began.elapsed() < Duration::from_secs(2), "waited {:?}", began.elapsed());
                prop_assert_eq!(listed.get("connectors").is_some(), !valid.is_empty());
                let status = || to_json(&brain.connector_status());
                let up = || -> Vec<String> {
                    status().as_array().unwrap().iter().filter(|c| c["running"] == true).map(|c| c["name"].as_str().unwrap().to_string()).collect()
                };
                let good: Vec<String> = kinds.iter().enumerate().filter(|(_, k)| **k == Kind::Good).map(|(i, _)| format!("c{i}")).collect();
                if stop_early {
                    tokio::time::sleep(Duration::from_millis(80)).await;
                } else {
                    until("the good servers run", || up() == good).await;
                    // what is listed as offered: ToolSearch alone, a connector's
                    let listed = to_json(&brain.local_tools().await);
                    let connector: Vec<(&J, &J)> = listed["tools"].as_array().unwrap().iter().filter(|t| t["kind"] == "connector").map(|t| (&t["name"], &t["kind"])).collect();
                    prop_assert_eq!(connector.len(), usize::from(!valid.is_empty()));
                    if !valid.is_empty() {
                        prop_assert_eq!(&listed["connectors"], &status());
                    }
                    if !good.is_empty() {
                        // kill one: it is no longer said to be running; it is started again later
                        let i: usize = good[victim.index(good.len())][1..].parse().unwrap();
                        let pid = pids(&tag(home.path(), i));
                        prop_assert_eq!(pid.len(), 1);
                        std::process::Command::new("kill").args(["-9", &pid[0]]).status().unwrap();
                        tokio::time::sleep(Duration::from_millis(100)).await;
                        prop_assert!(!up().contains(&format!("c{i}")), "a killed server is still said to run");
                        until("it is started again", || up() == good).await;
                    }
                }
                if let Some(c) = &started {
                    c.close().await;
                }
                until("no server process is left", || pids(home.path().file_name().unwrap().to_str().unwrap()).is_empty()).await;
                prop_assert!(up().is_empty());
                // and none is started after
                tokio::time::sleep(Duration::from_millis(30)).await;
                prop_assert!(pids(home.path().file_name().unwrap().to_str().unwrap()).is_empty());
                Ok(())
            })
        })
        .unwrap();
}

#[derive(Debug, Clone, Copy)]
enum Act {
    Search(&'static str),
    Call(&'static str),
    Status,
}

fn act() -> impl Strategy<Value = Act> {
    prop_oneof![
        3 => prop::sample::select(vec!["echo", "add", "environment", "zzz"]).prop_map(Act::Search),
        3 => prop::sample::select(vec!["mcp__c0__echo", "mcp__c0__add", "mcp__c0__env", "mcp__c9__echo"]).prop_map(Act::Call),
        1 => Just(Act::Status),
    ]
}

/// P-CONNRUN-02 over generated chat turns: each model turn offers `ToolSearch` and exactly what the
/// searches of this chat turn returned; a call before that is refused and reaches no server.
#[test]
fn p_connrun_02_a_tool_only_after_its_search() {
    let rt = rt();
    let home = tempfile::tempdir().unwrap();
    write_config(home.path(), &[Kind::Good]);
    let data = tempfile::tempdir().unwrap();
    let (stub, brain, connectors) = rt.block_on(async {
        let stub = Stub::start(&script(&[say("ok")])).await;
        let brain = brain(&stub.url, home.path());
        let connectors = Connectors::start(home.path(), Some(data.path()), None, &|_| None, FAST).unwrap();
        brain.connectors.set(connectors.clone()).ok().unwrap();
        until("the server runs", || connectors.running("c0")).await;
        (stub, brain, connectors)
    });
    let found_by = |q: &str| match q {
        "echo" => Some("mcp__c0__echo"),
        "add" => Some("mcp__c0__add"),
        "environment" => Some("mcp__c0__env"),
        _ => None,
    };
    runner("P-CONNRUN-02", true)
        .run(&prop::collection::vec(prop::collection::vec(act(), 0..5), 1..3), |turns| {
            rt.block_on(async {
                for acts in &turns {
                    let mut rounds: Vec<J> = acts
                        .iter()
                        .map(|a| match a {
                            Act::Search(q) => call("ToolSearch", json!({"query": q})),
                            Act::Call(n) => call(n, json!({"text": "hi"})),
                            Act::Status => call("my_connectors", json!({})),
                        })
                        .collect();
                    rounds.push(say("done"));
                    stub.set_script(&script(&rounds));
                    let before = std::fs::read_to_string(data.path().join("mcp-journal.jsonl")).unwrap_or_default().lines().count();
                    let (_, actions) = brain.chat_turn_with(&ChatRequest { text: "hi".into(), history: vec![], images: vec![] }, None).await;
                    let sent = asked(&stub);
                    prop_assert_eq!(sent.len(), acts.len() + 1);
                    let mut found: Vec<&str> = Vec::new();
                    let mut reached = 0;
                    for (i, body) in sent.iter().enumerate() {
                        let mut want = vec!["ToolSearch"];
                        want.extend(found.iter().copied());
                        prop_assert_eq!(connector_names(body), want, "turn {} of {:?}", i, acts);
                        let all = names(body);
                        let mut unique = all.clone();
                        unique.sort();
                        unique.dedup();
                        prop_assert_eq!(unique.len(), all.len(), "a name twice: {:?}", all);
                        prop_assert!(body["messages"][0]["content"].as_str().unwrap().contains("connectors to outside services"));
                        let Some(act) = acts.get(i) else { break };
                        // what the model is told came of its call
                        let answer = asked(&stub)[i + 1]["messages"].as_array().unwrap().last().unwrap()["content"].as_str().unwrap().to_string();
                        match act {
                            Act::Search(q) => {
                                if let Some(name) = found_by(q) {
                                    prop_assert!(answer.contains(name), "{}", answer);
                                    if !found.contains(&name) {
                                        found.push(name);
                                    }
                                }
                            }
                            Act::Call(n) => {
                                let ran = found.contains(n);
                                prop_assert_eq!(to_json(&actions[i])["refused"].as_bool(), Some(!ran), "{} {}", n, answer);
                                if ran {
                                    reached += 1;
                                    prop_assert_eq!(&to_json(&actions[i])["kind"], &json!("connector"));
                                }
                            }
                            Act::Status => prop_assert!(answer.contains(r#"{"name":"c0","running":true}"#), "{}", answer),
                        }
                    }
                    let after = std::fs::read_to_string(data.path().join("mcp-journal.jsonl")).unwrap_or_default().lines().count();
                    prop_assert_eq!(after - before, 2 * reached, "only a found tool's call reaches the server");
                }
                Ok(())
            })
        })
        .unwrap();
    rt.block_on(connectors.close());
}

/// The tool cycle of a Nous with connectors and no built-in tools: due only while one runs, offered
/// `ToolSearch`, and what it finds. With neither, no cycle and no model call (P-CONNRUN-01, -02).
#[test]
fn the_tool_cycle_has_the_connectors() {
    rt().block_on(async {
        for kinds in [vec![], vec![Kind::Exits], vec![Kind::Good]] {
            let home = tempfile::tempdir().unwrap();
            write_config(home.path(), &kinds);
            let rounds = [call("ToolSearch", json!({"query": "echo"})), call("mcp__c0__echo", json!({"text": "from the connector"})), say("learned")];
            let stub = Stub::start(&script(&rounds)).await;
            let brain = brain(&stub.url, home.path());
            brain.lock_mind().body.drives.values[noesis_brain::ananke::Drive::Curiosity as usize] = 0.9;
            let connectors = Connectors::start(home.path(), None, None, &|_| None, FAST);
            if let Some(c) = &connectors {
                brain.connectors.set(c.clone()).ok().unwrap();
            }
            let good = kinds == vec![Kind::Good];
            if good {
                until("the server runs", || brain.tool_cycle_due(100)).await;
            } else {
                tokio::time::sleep(Duration::from_millis(500)).await;
                assert!(!brain.tool_cycle_due(100), "{kinds:?}: no tools, no cycle");
            }
            if kinds.is_empty() {
                brain.tool_cycle(100, "x".into()).await;
                assert!(asked(&stub).is_empty());
            }
            if good {
                brain.tool_cycle(100, "x".into()).await;
                let sent = asked(&stub);
                assert_eq!(connector_names(&sent[0]), vec!["ToolSearch"]);
                assert_eq!(connector_names(&sent[1]), vec!["ToolSearch", "mcp__c0__echo"]);
                assert!(sent[2]["messages"].to_string().contains("from the connector"));
            }
            if let Some(c) = &connectors {
                c.close().await;
            }
        }
    });
}

/// The program itself (P-CONNRUN-01, -03, -05): it serves while a connector is still starting, runs
/// the good one (whose `env` names a secret the program was given), and stops them all when stopped.
#[test]
fn the_program_starts_and_stops_its_connectors() {
    let home = tempfile::tempdir().unwrap();
    let data = tempfile::tempdir().unwrap();
    write_config(home.path(), &[Kind::Good, Kind::Slow]);
    // The good one asks for a secret: it is a valid entry only if the program looks its secrets up.
    let mcp = home.path().join("mcp.json");
    let mut entries: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(&mcp).unwrap()).unwrap();
    entries["mcpServers"]["c0"]["env"] = json!({"X": "${NOUS_SECRET_A}"});
    std::fs::write(&mcp, entries.to_string()).unwrap();
    let config = data.path().join("nous.yaml");
    std::fs::write(&config, "identity: {name: June}\n").unwrap();
    let port = std::net::TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
    let mut child = std::process::Command::new(env!("CARGO_BIN_EXE_noesis-brain"))
        .env_clear()
        .env("PATH", std::env::var("PATH").unwrap())
        .env("BRAIN_HTTP_SECRET", "s")
        .env("BRAIN_HTTP_PORT", port.to_string())
        .env("NOUS_CONFIG", &config)
        .env("NOUS_NAME", "June")
        .env("BRAIN_DATA_DIR", data.path())
        .env("NOUS_HOME", home.path())
        .env("NOUS_SECRET_A", "test-value")
        .env("OLLAMA_HOST", "http://127.0.0.1:9")
        .spawn()
        .unwrap();
    let marker = home.path().file_name().unwrap().to_string_lossy().to_string();
    let result = rt().block_on(async {
        let client = reqwest::Client::new();
        let url = format!("http://127.0.0.1:{port}/local/tools");
        let began = Instant::now();
        loop {
            let answer = client.get(&url).header("X-Brain-Secret", "s").timeout(Duration::from_secs(2)).send().await;
            if let Ok(answer) = answer {
                let body = answer.text().await.map_err(|e| e.to_string())?;
                let Some(Value::Object(o)) = json::parse(&body) else { return Err(body) };
                let connectors = to_json(json::get(&o, "connectors").ok_or("no connectors in /local/tools")?);
                if connectors == json!([{"name": "c0", "running": true}, {"name": "c1", "running": false}]) {
                    return Ok::<(), String>(());
                }
            }
            if began.elapsed() > Duration::from_secs(10) {
                return Err("the good connector never ran while the slow one was starting".to_string());
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
    });
    let running = pids(&marker).len();
    std::process::Command::new("kill").args(["-TERM", &child.id().to_string()]).status().unwrap();
    let status = child.wait().unwrap();
    result.unwrap();
    assert_eq!(running, 2, "both server processes were started");
    assert!(status.success(), "{status:?}");
    rt().block_on(until("no connector outlives the Brain", || pids(&marker).is_empty()));
}
