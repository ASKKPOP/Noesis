//! P-CHATCONN-01 and P-CHATCONN-02 on the Rust Brain's real `chat_turn_with`, `my_connector_add` and
//! `my_connector_remove`, over generated conversations with a generated `NOUS_HOME/mcp.json`:
//!
//! - the two tools are offered on a stream turn only, right after `my_settings_set`;
//! - a valid call changes nothing, asks the exact question with "Yes, change it" / "No" and answers
//!   `Asked. …`; an invalid one is refused with the spec's text for its first failing check, and
//!   leaves nothing asked;
//! - a `connector` event is sent only on a stream turn whose message is exactly "Yes, change it" and
//!   whose previous chat turn asked about that change; it carries the change unchanged, in the spec's
//!   key order, once, with no model call, and the turn is remembered as the setting path does;
//! - one pending slot: a setting ask and a connector ask never both wait;
//! - (P-CHATCONN-02) secrets are variable names only: a secret-like value is refused and never
//!   appears in a `connector` or `ask` event.
//!
//! Same rules as verification/tla/ChatConnector.tla, verification/lean/Verification/ChatConnector.lean
//! and brain/test/test_chat_connector_properties.py. Seed `PBT_SEED` (printed), cases `PBT_CASES` (1000).

mod stub;

use std::collections::BTreeSet;
use std::sync::{Arc, Mutex};

use noesis_brain::json::{dumps_python, Value};
use noesis_brain_server::brain::{Brain, ChatAnswer, LlmSettings, Provider, Settings};
use noesis_brain_server::chat::{memory_content, ChatRequest};
use proptest::prelude::*;
use proptest::test_runner::{Config, RngAlgorithm, TestRng, TestRunner};
use serde_json::{json, Value as J};
use stub::Stub;

const YES: &str = "Yes, change it";
const ASKED: &str = "Asked. Your human's answer comes in their next message; stop here.";
/// Secret-like values a model might pass as a secret; none is a variable name (some start like one).
const SECRET_VALUES: [&str; 7] = ["ghp_abc123", "Ghp_abc123", "_token", "my_token", "MY TOKEN", "KEY=abc", "sk-live-9"];
/// Names in the generated mcp.json, and names the calls use: they overlap.
const LISTED: [&str; 6] = ["github", "web-search", "notes", "Bad", "a_b", "x1"];

fn runner(name: &str) -> TestRunner {
    let seed: u64 = std::env::var("PBT_SEED").ok().and_then(|s| s.parse().ok()).unwrap_or(20261206);
    let cases: u32 = std::env::var("PBT_CASES").ok().and_then(|s| s.parse().ok()).unwrap_or(1000);
    eprintln!("[{name}] PBT_SEED={seed} PBT_CASES={cases}");
    let mut bytes = [0u8; 32];
    bytes[..8].copy_from_slice(&seed.to_le_bytes());
    TestRunner::new_with_rng(Config { cases, failure_persistence: None, ..Config::default() }, TestRng::from_seed(RngAlgorithm::ChaCha, &bytes))
}

// ---- generated inputs ----

fn mcp_file() -> impl Strategy<Value = Option<String>> {
    let entry = prop::sample::select(vec![json!({"command": "uvx", "env": {"T": "${NOUS_SECRET_T}"}}), json!({"command": ""}), json!(3), json!([]), json!({"url": "x"})]);
    prop_oneof![
        4 => prop::collection::btree_map(prop::sample::select(LISTED.to_vec()), entry, 0..5).prop_map(|s| Some(json!({"mcpServers": s}).to_string())),
        1 => prop::sample::select(vec![Some(""), Some("{"), Some("[]"), Some("{}"), Some("{\"mcpServers\": []}"), Some("{\"mcpServers\": \"github\"}"), None]).prop_map(|t| t.map(String::from)),
    ]
}

/// `Some(v)` sets the key (`J::Null` is "not given"), `None` leaves it out.
fn key(values: Vec<J>) -> impl Strategy<Value = Option<J>> {
    prop::option::weighted(0.6, prop::sample::select(values))
}

fn input(entries: Vec<(&str, Option<J>)>) -> J {
    J::Object(entries.into_iter().filter_map(|(k, v)| v.map(|v| (k.to_string(), v))).collect())
}

fn texts(pool: &[&str], max: usize) -> impl Strategy<Value = J> {
    prop::sample::subsequence(pool.iter().map(|s| s.to_string()).collect::<Vec<_>>(), 0..=max.min(pool.len())).prop_map(|v| json!(v))
}

/// An add the checks take, unless its name is already listed.
fn good_add() -> impl Strategy<Value = J> {
    let name = prop::sample::select(vec!["github", "web-search", "fresh", "0a", "z-9"]);
    let run = prop_oneof![
        prop::sample::select(vec!["mcp-server-github", " mcp-x ", "pkg"]).prop_map(|p| (Some(json!(p)), None, None)),
        (prop::sample::select(vec!["/usr/local/bin/x", "uvx", " npx "]), prop::option::of(texts(&["--stdio", " -v ", "a b"], 3))).prop_map(|(c, a)| (None, Some(json!(c)), a)),
    ];
    let secrets = prop::option::of(texts(&["GITHUB_TOKEN", "_X", "API_KEY2", "A"], 4));
    let allow = prop::option::of(texts(&["read_*", "list", "a b", " get "], 4));
    (name, run, secrets, allow).prop_map(|(name, (package, command, args), secrets, allow)| {
        input(vec![("name", Some(json!(name))), ("package", package), ("command", command), ("args", args), ("secrets", secrets), ("allow", allow)])
    })
}

/// Any add, each key from a pool with every way to fail.
fn any_add() -> impl Strategy<Value = J> {
    let many = |n: usize| J::Array(vec![json!("a"); n]);
    let distinct = |n: usize, prefix: &str| J::Array((0..n).map(|i| json!(format!("{prefix}{i}"))).collect());
    let name = key(vec![json!("github"), json!("fresh"), json!("Bad"), json!("-a"), json!(""), json!("x".repeat(32)), json!("x".repeat(33)), json!("a_b"), json!(3), J::Null]);
    let package = key(vec![json!("pkg"), json!(" pkg "), json!(""), json!("  "), json!("p".repeat(100)), json!("p".repeat(101)), json!(3), J::Null]);
    let command = key(vec![json!("uvx"), json!(" /bin/x "), json!(""), json!(" "), json!("c".repeat(200)), json!("c".repeat(201)), json!(["uvx"]), J::Null]);
    let args = key(vec![json!([]), json!(["--stdio"]), json!([" -v ", "x"]), json!([""]), json!([3]), json!("--stdio"), many(20), many(21), json!(["a".repeat(201)]), J::Null]);
    let secrets = key(vec![
        json!([]), json!(["GITHUB_TOKEN"]), json!(["_A", "B9"]), json!(["A".repeat(64)]), json!(["A".repeat(65)]), json!(["1A"]), json!(["a"]),
        json!([SECRET_VALUES[0]]), json!([SECRET_VALUES[1]]), json!(["A", SECRET_VALUES[2]]), json!([SECRET_VALUES[4]]), json!([SECRET_VALUES[5]]), json!(["X", "X"]), json!("GITHUB_TOKEN"), json!([3]),
        distinct(10, "S"), distinct(11, "S"), J::Null,
    ]);
    let allow = key(vec![json!([]), json!(["read_*"]), json!([" get ", "list"]), json!([""]), json!(["a", " a"]), json!([3]), json!("read_*"), distinct(20, "t"), distinct(21, "t"), json!(["a".repeat(64)]), json!(["a".repeat(65)]), J::Null]);
    (name, package, command, args, secrets, allow).prop_map(|(name, package, command, args, secrets, allow)| {
        input(vec![("name", name), ("package", package), ("command", command), ("args", args), ("secrets", secrets), ("allow", allow)])
    })
}

fn remove() -> impl Strategy<Value = J> {
    key(vec![json!("github"), json!("web-search"), json!("notes"), json!("Bad"), json!("a_b"), json!("fresh"), json!(""), json!(3), J::Null]).prop_map(|n| input(vec![("name", n)]))
}

fn call() -> impl Strategy<Value = (String, J)> {
    prop_oneof![
        3 => good_add().prop_map(|i| ("my_connector_add".to_string(), i)),
        3 => any_add().prop_map(|i| ("my_connector_add".to_string(), i)),
        2 => remove().prop_map(|i| ("my_connector_remove".to_string(), i)),
        1 => Just(("ask_owner".to_string(), json!({"question": "Which?", "choices": [YES, "b"]}))),
        1 => prop::sample::select(vec![json!({"setting": "provider", "value": "claude"}), json!({"setting": "join_grid", "value": "maybe"})]).prop_map(|i| ("my_settings_set".to_string(), i)),
        1 => Just(("goals_list".to_string(), json!({}))),
    ]
}

/// P-CHATCONN-02's calls: valid adds whose secrets mix variable names and secret-like values.
fn secret_call() -> impl Strategy<Value = (String, J)> {
    let mut pool: Vec<&str> = vec!["GITHUB_TOKEN", "_X", "API_KEY2", "A", "Z_9"];
    pool.extend(SECRET_VALUES);
    let secrets = prop::collection::vec(prop::sample::select(pool), 0..13);
    prop_oneof![
        5 => (prop::sample::select(vec!["sec-a", "sec-b"]), secrets).prop_map(|(n, s)| ("my_connector_add".to_string(), json!({"name": n, "command": "uvx", "secrets": s}))),
        1 => Just(("ask_owner".to_string(), json!({"question": "Which?", "choices": [YES, "b"]}))),
    ]
}

type Turn = (String, bool, Vec<(String, J)>);

fn turns(call: impl Strategy<Value = (String, J)>) -> impl Strategy<Value = Vec<Turn>> {
    let message = prop::sample::select(vec![YES, YES, YES, "yes, change it", " Yes, change it", "Yes, change it.", "No", "hello"]).prop_map(String::from);
    prop::collection::vec((message, any::<bool>(), prop::collection::vec(call, 0..4)), 1..9)
}

// ---- the spec, written out again: the oracle ----

/// The keys of `mcpServers`, sorted; none on any failure.
fn names_in(file: &Option<String>) -> Vec<String> {
    let top: J = file.as_deref().and_then(|t| serde_json::from_str(t).ok()).unwrap_or(J::Null);
    top["mcpServers"].as_object().map(|s| s.keys().cloned().collect()).unwrap_or_default()
}

/// A field: a text, not blank, at most `max` characters; kept stripped (the pools use ASCII spaces only).
fn field(v: &J, max: usize) -> Option<String> {
    v.as_str().filter(|s| !s.trim().is_empty() && s.chars().count() <= max).map(|s| s.trim().to_string())
}

fn fields(v: &J, n: usize, max: usize) -> Option<Vec<String>> {
    v.as_array().filter(|a| a.len() <= n)?.iter().map(|i| field(i, max)).collect()
}

fn connector_name(n: &str) -> bool {
    let b = n.as_bytes();
    (1..=32).contains(&b.len()) && b[0] != b'-' && b.iter().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || *c == b'-')
}

fn secret_name(n: &str) -> bool {
    let b = n.as_bytes();
    (1..=64).contains(&b.len()) && !b[0].is_ascii_digit() && b.iter().all(|c| c.is_ascii_uppercase() || c.is_ascii_digit() || *c == b'_')
}

fn list(v: &[String]) -> Value {
    Value::List(v.iter().cloned().map(Value::Str).collect())
}

/// What a valid add asks: the change (the event's fields without "type") and the question.
fn oracle_add(i: &J, names: &[String]) -> Result<(Value, String), String> {
    let given = |k: &str| i.get(k).filter(|v| !v.is_null());
    let name = i["name"].as_str().filter(|n| connector_name(n)).ok_or("name must be 1-32 lowercase letters, digits or dashes, starting with a letter or digit")?;
    if names.iter().any(|n| n == name) {
        return Err(format!("you already have a connector named {name}"));
    }
    let (package, command) = match (given("package"), given("command")) {
        (Some(p), None) => (Some(field(p, 100).ok_or("package must be a non-blank text of at most 100 characters")?), None),
        (None, Some(c)) => (None, Some(field(c, 200).ok_or("command must be a non-blank text of at most 200 characters")?)),
        _ => return Err("give a Python package or a command, not both".into()),
    };
    let args = match given("args") {
        None => vec![],
        Some(_) if package.is_some() => return Err("args go with a command".into()),
        Some(a) => fields(a, 20, 200).ok_or("args must be at most 20 texts of at most 200 characters")?,
    };
    let secrets: Vec<String> = match given("secrets") {
        None => vec![],
        Some(s) => {
            let names: Option<Vec<String>> = s.as_array().filter(|a| a.len() <= 10).and_then(|a| a.iter().map(|x| x.as_str().filter(|x| secret_name(x)).map(String::from)).collect());
            names.filter(|n| n.iter().collect::<BTreeSet<_>>().len() == n.len()).ok_or("secrets must be at most 10 different variable names: capitals, digits and _ only, starting with a capital or _")?
        }
    };
    let allow = match given("allow") {
        None => vec![],
        Some(a) => fields(a, 20, 64).filter(|p| p.iter().collect::<BTreeSet<_>>().len() == p.len()).ok_or("allow must be at most 20 different tool-name patterns of at most 64 characters")?,
    };
    let run_said = match (&package, &command) {
        (Some(p), _) => format!("Python package {p}"),
        (None, Some(c)) if args.is_empty() => format!("command {c}"),
        (None, Some(c)) => format!("command {c} {}", args.join(" ")),
        _ => unreachable!(),
    };
    let secrets_said = match secrets.as_slice() {
        [] => String::new(),
        [one] => format!(" You type its secret in the app: {one}."),
        many => format!(" You type its secrets in the app: {}.", many.join(", ")),
    };
    let allow_said = if allow.is_empty() { String::new() } else { format!(" It may use only these tools: {}.", allow.join(", ")) };
    let change = Value::Object(vec![
        ("action".into(), Value::Str("add".into())),
        ("name".into(), Value::Str(name.into())),
        ("package".into(), package.map_or(Value::Null, Value::Str)),
        ("command".into(), command.map_or(Value::Null, Value::Str)),
        ("args".into(), list(&args)),
        ("secrets".into(), list(&secrets)),
        ("allow".into(), list(&allow)),
    ]);
    Ok((change, format!("Add the connector {name} ({run_said}) for me?{secrets_said}{allow_said} Your Brain restarts to apply it.")))
}

fn oracle_remove(i: &J, names: &[String]) -> Result<(Value, String), String> {
    let name = i["name"].as_str().filter(|n| names.iter().any(|m| m == n)).ok_or("you have no connector with that name")?;
    let change = Value::Object(vec![("action".into(), Value::Str("remove".into())), ("name".into(), Value::Str(name.into()))]);
    Ok((change, format!("Remove my connector {name}? Its secrets go with it. Your Brain restarts to apply it.")))
}

#[derive(Debug, Clone, PartialEq)]
enum Pending {
    Setting(String, String),
    Connector(Value),
}

/// What one turn should do.
#[derive(Debug, Default)]
struct Want {
    /// The change this turn applies (no model call).
    applies: Option<Pending>,
    /// The connector tools' outputs on a stream turn, in order.
    outputs: Vec<String>,
    /// The question a connector tool asked, if it stopped the turn.
    asked: Option<String>,
    /// Whether a question stopped the turn.
    stops: bool,
    /// What waits after the turn.
    pending: Option<Pending>,
}

fn expected(turns: &[Turn], names: &[String]) -> Vec<Want> {
    let mut pending: Option<Pending> = None;
    turns
        .iter()
        .map(|(message, streamed, calls)| {
            let before = pending.take();
            if *streamed && message == YES && before.is_some() {
                return Want { applies: before, ..Want::default() };
            }
            let mut want = Want::default();
            if *streamed {
                // the turn stops at the first question, its own or ask_owner's
                for (name, input) in calls {
                    let checked = match name.as_str() {
                        "ask_owner" => {
                            want.stops = true;
                            break;
                        }
                        "my_settings_set" => {
                            if input["value"] == "claude" {
                                pending = Some(Pending::Setting("provider".into(), "claude".into()));
                                want.stops = true;
                                break;
                            }
                            continue;
                        }
                        "my_connector_add" => oracle_add(input, names),
                        "my_connector_remove" => oracle_remove(input, names),
                        _ => continue,
                    };
                    match checked {
                        Ok((change, question)) => {
                            want.outputs.push(ASKED.into());
                            want.asked = Some(question);
                            pending = Some(Pending::Connector(change));
                            want.stops = true;
                            break;
                        }
                        Err(why) => want.outputs.push(format!("tool error: {why}")),
                    }
                }
            }
            want.pending = pending.clone();
            want
        })
        .collect()
}

fn reply(content: &str, calls: &[(String, J)]) -> J {
    let calls: Vec<J> = calls.iter().map(|(n, a)| json!({"function": {"name": n, "arguments": a}})).collect();
    let mut message = json!({"role": "assistant", "content": content});
    if !calls.is_empty() {
        message["tool_calls"] = J::Array(calls);
    }
    json!({"status": 200, "body": json!({"model": "qwen3:4b", "message": message, "done": true}).to_string()})
}

fn with_type(change: &Value) -> Value {
    let Value::Object(fields) = change else { panic!("a change is an object") };
    Value::Object(std::iter::once(("type".to_string(), Value::Str("connector".into()))).chain(fields.iter().cloned()).collect())
}

/// The text at `k` of an event or change; "" for anything else.
fn field_of(v: &Value, k: &str) -> String {
    match v {
        Value::Object(o) => match o.iter().find(|(n, _)| n == k) {
            Some((_, Value::Str(s))) => s.clone(),
            _ => String::new(),
        },
        _ => String::new(),
    }
}

/// What the runs saw, to show the generators reach every case.
#[derive(Default)]
struct Seen {
    applied: usize,
    applied_with_secrets: usize,
    refusals: BTreeSet<String>,
}

type Sink = Arc<dyn Fn(Value) + Send + Sync>;

/// One generated conversation on a fresh Brain, checked turn by turn against `expected`.
async fn check(file: &Option<String>, turns: &[Turn], seen: &Mutex<Seen>) -> Result<(), TestCaseError> {
    let names = names_in(file);
    let want = expected(turns, &names);
    // the model's replies, for the turns that reach it: its tools, then a final text unless a question stops it
    let mut script = Vec::new();
    for ((_, _, calls), w) in turns.iter().zip(&want) {
        if w.applies.is_some() {
            continue;
        }
        if !calls.is_empty() {
            script.push(reply("", calls));
        }
        if !w.stops {
            script.push(reply("ok", &[]));
        }
    }
    script.push(reply("spare", &[]));
    let stub = Stub::start(&json!({"GET /api/tags": [{"status": 200, "body": "{\"models\": [{\"name\": \"qwen3:4b\"}]}"}], "POST /api/chat": script})).await;
    let home = tempfile::tempdir().unwrap();
    if let Some(t) = file {
        std::fs::write(home.path().join("mcp.json"), t).unwrap();
    }
    let brain = Arc::new(
        Brain::open(&Settings {
            yaml: "identity: {name: June}\n".into(),
            did: "did:noesis:nous:june".into(),
            grid_name: "genesis".into(),
            location: "Agora Central".into(),
            data_dir: None,
            llm: LlmSettings { provider: Provider::Ollama { host: stub.url.clone() }, model: "qwen3:4b".into() },
        })
        .unwrap(),
    );
    brain.nous_home.set(home.path().to_path_buf()).unwrap();
    let chats = || stub.sent().iter().filter(|r| r["path"] == "/api/chat").count();
    for ((message, streamed, _), w) in turns.iter().zip(&want) {
        let events: Arc<Mutex<Vec<Value>>> = Arc::default();
        let sink: Option<Sink> = streamed.then(|| {
            let events = events.clone();
            Arc::new(move |e: Value| events.lock().unwrap().push(e)) as Sink
        });
        let before = chats();
        let (answer, actions) = brain.chat_turn_with(&ChatRequest { text: message.clone(), history: vec![], images: vec![] }, sink).await;
        let events = events.lock().unwrap().clone();
        let kind = |e: &Value| field_of(e, "type");
        let ChatAnswer::Reply(text) = answer else { return Err(TestCaseError::fail("no reply")) };
        // P-CHATCONN-02: no secret-like value in a connector or ask event
        for e in events.iter().filter(|e| kind(e) == "connector" || kind(e) == "ask") {
            let line = dumps_python(e);
            prop_assert!(SECRET_VALUES.iter().all(|s| !line.contains(s)), "{}", line);
        }
        match &w.applies {
            Some(Pending::Connector(change)) => {
                let mut s = seen.lock().unwrap();
                s.applied += 1;
                s.applied_with_secrets += usize::from(matches!(change, Value::Object(o) if o.iter().any(|(k, v)| k == "secrets" && *v != Value::List(vec![]))));
                drop(s);
                // exactly one event, the change unchanged, "type" first and the spec's key order
                prop_assert_eq!(events.iter().map(dumps_python).collect::<Vec<_>>(), vec![dumps_python(&with_type(change))]);
                prop_assert_eq!(chats(), before, "no model call");
                prop_assert!(actions.is_empty());
                let said = format!("I asked the app to {} the connector {}.", field_of(change, "action"), field_of(change, "name"));
                prop_assert_eq!(&text, &said);
                let last = brain.with_memory(|conn| noesis_brain_server::store::recent_memories(conn, 1)).unwrap();
                prop_assert_eq!(&last[0].content, &Value::Str(memory_content(YES, &said)));
            }
            Some(Pending::Setting(s, v)) => {
                prop_assert_eq!(events.iter().map(dumps_python).collect::<Vec<_>>(), vec![dumps_python(&Value::Object(vec![
                    ("type".into(), Value::Str("setting".into())),
                    ("setting".into(), Value::Str(s.clone())),
                    ("value".into(), Value::Str(v.clone())),
                ]))]);
                prop_assert_eq!(chats(), before, "no model call");
            }
            None => {
                prop_assert!(events.iter().all(|e| kind(e) != "connector" && kind(e) != "setting"));
                prop_assert!(chats() > before);
                // offered on a stream only, right after my_settings_set
                let last = stub.sent().into_iter().rfind(|r| r["path"] == "/api/chat").unwrap();
                let body: J = serde_json::from_str(last["body"].as_str().unwrap()).unwrap();
                let offered: Vec<&str> = body["tools"].as_array().unwrap().iter().map(|t| t["function"]["name"].as_str().unwrap()).collect();
                let at = offered.iter().position(|n| *n == "my_settings_set");
                if *streamed {
                    let at = at.expect("my_settings_set on a stream");
                    prop_assert_eq!(&offered[at + 1..at + 3], &["my_connector_add", "my_connector_remove"]);
                } else {
                    prop_assert!(at.is_none() && !offered.contains(&"my_connector_add") && !offered.contains(&"my_connector_remove"));
                }
                // every connector tool's output, refusals with the spec's text
                let outputs: Vec<String> = events
                    .iter()
                    .filter(|e| kind(e) == "tool_end" && ["my_connector_add", "my_connector_remove"].contains(&field_of(e, "tool").as_str()))
                    .map(|e| field_of(e, "output"))
                    .collect();
                prop_assert_eq!(&outputs, &w.outputs);
                seen.lock().unwrap().refusals.extend(w.outputs.iter().filter(|o| *o != ASKED).map(|o| o.split(" named ").next().unwrap().to_string()));
                if let Some(q) = &w.asked {
                    let ask = events.iter().rfind(|e| kind(e) == "ask").expect("asked");
                    prop_assert_eq!(dumps_python(ask), dumps_python(&Value::Object(vec![
                        ("type".into(), Value::Str("ask".into())),
                        ("question".into(), Value::Str(q.clone())),
                        ("choices".into(), Value::List(vec![Value::Str(YES.into()), Value::Str("No".into())])),
                    ])));
                }
            }
        }
        // one slot, and it holds what the property says
        let setting = brain.pending_setting.lock().unwrap().clone().map(|(s, v)| Pending::Setting(s, v));
        let connector = brain.pending_connector.lock().unwrap().clone().map(|c| Pending::Connector(Value::Object(c)));
        prop_assert!(setting.is_none() || connector.is_none(), "two changes wait");
        prop_assert_eq!(setting.or(connector), w.pending.clone());
    }
    Ok(())
}

fn rt() -> tokio::runtime::Runtime {
    tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap()
}

#[test]
fn p_chatconn_01_only_the_owners_yes_asks_the_app_for_a_connector_change() {
    let rt = rt();
    let seen = Mutex::new(Seen::default());
    runner("P-CHATCONN-01 rust").run(&(mcp_file(), turns(call())), |(file, turns)| rt.block_on(check(&file, &turns, &seen))).unwrap();
    let seen = seen.into_inner().unwrap();
    assert!(seen.applied > 0);
    // every refusal class, in the spec's order, was reached
    let classes = [
        "tool error: name must be 1-32 lowercase letters, digits or dashes, starting with a letter or digit",
        "tool error: you already have a connector",
        "tool error: give a Python package or a command, not both",
        "tool error: package must be a non-blank text of at most 100 characters",
        "tool error: command must be a non-blank text of at most 200 characters",
        "tool error: args go with a command",
        "tool error: args must be at most 20 texts of at most 200 characters",
        "tool error: secrets must be at most 10 different variable names: capitals, digits and _ only, starting with a capital or _",
        "tool error: allow must be at most 20 different tool-name patterns of at most 64 characters",
        "tool error: you have no connector with that name",
    ];
    for c in classes {
        assert!(seen.refusals.contains(c), "never reached: {c}; saw {:?}", seen.refusals);
    }
}

#[test]
fn p_chatconn_02_no_secret_value_passes_through_chat() {
    let rt = rt();
    let seen = Mutex::new(Seen::default());
    let file = prop::sample::select(vec![None, Some(json!({"mcpServers": {"sec-a": {"command": "uvx"}}}).to_string())]);
    runner("P-CHATCONN-02 rust").run(&(file, turns(secret_call())), |(file, turns)| rt.block_on(check(&file, &turns, &seen))).unwrap();
    let seen = seen.into_inner().unwrap();
    assert!(seen.applied_with_secrets > 0);
    assert!(seen.refusals.contains("tool error: secrets must be at most 10 different variable names: capitals, digits and _ only, starting with a capital or _"));
}
