//! Property tests for `noesis_brain::mcp` (P-MCP-01, P-MCP-02, P-MCP-03, P-MCP-04, P-MCP-05), generated inputs only.
//! The same IDs mark verification/tla/McpGate.tla and verification/lean/Verification/Mcp.lean; the real
//! processes are in server/tests/mcp_properties.rs.
//!
//! Seed: `PBT_SEED` repeats a run (it is printed either way). Cases: `PBT_CASES` (default 1000).

use noesis_brain::mcp::{self, Tool};
use proptest::prelude::*;
use proptest::test_runner::{Config, RngAlgorithm, TestRng, TestRunner};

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

/// Like the Brain's environment: answers for ordinary variables too, so only the prefix rule keeps them out.
fn secrets(name: &str) -> Option<String> {
    match name {
        "NOUS_SECRET_A" => Some("alpha".into()),
        "NOUS_SECRET_B_2" => Some("beta".into()),
        "HOME" => Some("/Users/owner".into()),
        "PATH" => Some("/usr/bin".into()),
        "ANTHROPIC_API_KEY" => Some("sk-ant-x".into()),
        _ => None,
    }
}

fn is_secret_name(name: &str) -> bool {
    name.strip_prefix("NOUS_SECRET_").is_some_and(|s| !s.is_empty()
        && s.bytes().all(|c| c.is_ascii_uppercase() || c.is_ascii_digit() || c == b'_'))
}

#[test]
fn p_mcp_05_secret_references() {
    let piece = prop::sample::select(vec![
        "plain", "${NOUS_SECRET_A}", "${NOUS_SECRET_B_2}", "${NOUS_SECRET_MISSING}", "${HOME}", "${PATH}",
        "${ANTHROPIC_API_KEY}",
        "${NOUS_SECRET_}", "${NOUS_SECRET_a}", "${", "}", "-",
    ]);
    runner("p_mcp_05").run(&prop::collection::vec(piece, 0..5), |pieces| {
        let value: String = pieces.concat();
        let got = mcp::fill_secrets(&value, &secrets);
        // reference model: left to right
        let mut want = Some(String::new());
        let mut rest = value.as_str();
        while let (Some(w), Some(i)) = (want.as_mut(), rest.find("${")) {
            w.push_str(&rest[..i]);
            let after = &rest[i + 2..];
            match after.find('}') {
                Some(end) => {
                    let name = &after[..end];
                    match secrets(name).filter(|_| is_secret_name(name)) {
                        Some(v) => w.push_str(&v),
                        None => { want = None; break; }
                    }
                    rest = &after[end + 1..];
                }
                None => { want = None; break; }
            }
        }
        if let Some(w) = want.as_mut() {
            w.push_str(rest);
        }
        prop_assert_eq!(&got, &want);
        if let Some(g) = got {
            prop_assert!(!g.contains("${NOUS_SECRET_"), "no reference left");
        }
        Ok(())
    }).unwrap();
}

#[test]
fn p_mcp_01_parse_skips_bad_entries_alone() {
    let name = prop::sample::select(vec!["github", "slack", "img-gen", "Bad", "x y", "", "a", "drive2"]);
    let entry = prop::sample::select(vec![
        r#"{"command": "uvx", "args": ["mcp-server-x"]}"#,
        r#"{"command": "python3", "args": ["s.py"], "env": {"T": "${NOUS_SECRET_A}"}}"#,
        r#"{"command": "x", "env": {"T": "${HOME}"}}"#,
        r#"{"command": ""}"#,
        r#"{"args": ["no command"]}"#,
        r#"{"command": "x", "args": "not a list"}"#,
        r#"{"command": "x", "allow": ["search_*"], "instructions": false}"#,
        r#"{"command": "x", "instructions": "yes"}"#,
        r#"[1]"#,
    ]);
    runner("p_mcp_01").run(&prop::collection::vec((name, entry), 0..5), |entries| {
        let body: Vec<String> = entries.iter().map(|(n, e)| format!("{n:?}: {e}")).collect();
        let text = format!("{{\"mcpServers\": {{{}}}}}", body.join(", "));
        let got = mcp::parse(&text, &secrets);
        // last entry per name wins (JSON object), then each is valid or skipped alone
        let mut last: Vec<(&str, &str)> = Vec::new();
        for (n, e) in &entries {
            last.retain(|(k, _)| k != n);
            last.push((n, e));
        }
        let mut want: Vec<&str> = last.iter().filter(|(n, e)| {
            mcp::valid_name(n) && !e.contains("${HOME}") && !e.contains("\"command\": \"\"") && e.contains("\"command\"")
                && !e.contains("\"args\": \"not") && !e.contains("\"instructions\": \"yes\"")
        }).map(|(n, _)| *n).collect();
        want.sort();
        let names: Vec<&str> = got.iter().map(|s| s.name.as_str()).collect();
        prop_assert_eq!(names, want);
        for s in &got {
            for (_, v) in &s.env {
                prop_assert!(!v.contains("${"), "no reference left");
            }
        }
        Ok(())
    }).unwrap();
    for bad in ["", "[]", "{}", "{\"mcpServers\": []}", "not json"] {
        assert!(mcp::parse(bad, &secrets).is_empty());
    }
}

#[test]
fn p_mcp_03_04_gate() {
    for up in [false, true] {
        for found in [false, true] {
            for allowed in [false, true] {
                assert_eq!(mcp::gate(up, found, allowed).is_none(), up && found && allowed);
            }
        }
    }
    runner("p_mcp_04_glob").run(&("[a-c*?]{0,5}", "[a-c]{0,6}"), |(p, n)| {
        let re = format!("^{}$", p.replace('?', ".").replace('*', ".*"));
        prop_assert_eq!(mcp::glob(&p, &n), regex::Regex::new(&re).unwrap().is_match(&n));
        Ok(())
    }).unwrap();
}

#[test]
fn p_mcp_03_search_only_returns_matching_tools() {
    let tool = ("[a-z]{1,6}", "[a-z ]{0,20}").prop_map(|(n, d)| Tool { name: mcp::tool_name("s", &n), description: d, schema: "{}".into() });
    runner("p_mcp_03_search").run(&(prop::collection::vec(tool, 0..10), "[a-z ]{0,12}"), |(tools, q)| {
        let got = mcp::search(&tools, &q);
        prop_assert!(got.len() <= mcp::SEARCH_LIMIT);
        let qw: Vec<String> = q.split_whitespace().map(|w| w.to_string()).collect();
        for t in &got {
            let hay = format!("{} {}", t.name, t.description).to_lowercase();
            let hay: Vec<&str> = hay.split(|c: char| !c.is_alphanumeric()).collect();
            prop_assert!(qw.iter().any(|w| hay.contains(&w.as_str())), "a returned tool holds a query word");
        }
        Ok(())
    }).unwrap();
}

#[test]
fn p_mcp_02_backoff_doubles_and_caps() {
    let mut b = 0;
    let mut seen = Vec::new();
    for _ in 0..15 {
        b = mcp::next_backoff(b);
        seen.push(b);
    }
    assert_eq!(&seen[..9], &[1, 2, 4, 8, 16, 32, 64, 128, 256]);
    assert!(seen[9..].iter().all(|x| *x == 300));
}

#[test]
fn tool_names_round_trip() {
    runner("names").run(&("[a-z0-9][a-z0-9-]{0,10}", "[A-Za-z_]{1,10}"), |(s, t)| {
        let n = mcp::tool_name(&s, &t);
        prop_assert_eq!(mcp::split_tool_name(&n), Some((s.as_str(), t.as_str())));
        Ok(())
    }).unwrap();
}

/// P-TOOLNOTE-02: of a connector's stderr, only the built-in tools connector's own note reaches the
/// Brain's log, printable and bounded; every other line of every other connector stays dropped.
#[test]
fn p_toolnote_02_only_the_builtin_note_is_logged() {
    let server = prop::sample::select(vec![
        mcp::BUILTIN_SERVER, mcp::BUILTIN_SERVER, "noesis-tool", "Noesis-tools", "noesis-tools-x", "github", "",
    ]);
    let head = prop::sample::select(vec![
        mcp::NOTE_PREFIX, mcp::NOTE_PREFIX, "", "[noesis-tools]", " [noesis-tools] ", "[Brain] ", "[NOESIS-TOOLS] ",
    ]);
    let body = prop::string::string_regex("(.|\n|\r|\t|\u{1b}|\u{0}|\u{7f}|\u{85}|é|한){0,400}").unwrap();
    let ending = prop::sample::select(vec!["", "\n", "\r\n"]);
    let logged = std::cell::Cell::new(0u32);
    runner("p_toolnote_02").run(&(server, head, body, ending), |(server, head, body, ending)| {
        let line = format!("{head}{body}{ending}");
        let got = mcp::stderr_note(server, &line);
        if server != mcp::BUILTIN_SERVER || !line.starts_with(mcp::NOTE_PREFIX) {
            prop_assert_eq!(got, None);
            return Ok(());
        }
        let Some(note) = got else {
            // nothing printable left: nothing logged
            let kept: String = line[mcp::NOTE_PREFIX.len()..].chars().filter(|c| !c.is_control()).take(mcp::NOTE_MAX).collect();
            prop_assert!(kept.trim().is_empty());
            return Ok(());
        };
        logged.set(logged.get() + 1);
        let text = note.strip_prefix("connector noesis-tools: ").expect("named as the built-in connector");
        prop_assert!(!text.is_empty());
        prop_assert!(text.chars().all(|c| !c.is_control()), "control character in {:?}", text);
        prop_assert!(text.chars().count() <= mcp::NOTE_MAX);
        prop_assert!(!text.starts_with(char::is_whitespace) && !text.ends_with(char::is_whitespace));
        // a plain short note passes through unchanged
        let plain = body.chars().all(|c| c.is_ascii_graphic() || c == ' ') && body.chars().count() <= mcp::NOTE_MAX;
        if plain && body.trim() == body && !body.is_empty() {
            prop_assert_eq!(text, body.as_str());
        }
        Ok(())
    }).unwrap();
    // the generator reaches logged notes, not only refusals
    assert!(logged.get() > 50, "only {} notes logged", logged.get());
    assert_eq!(mcp::stderr_note(mcp::BUILTIN_SERVER, "[noesis-tools] run_code off: docker info took longer than 5 s\n"),
               Some("connector noesis-tools: run_code off: docker info took longer than 5 s".into()));
}
