//! Desktop factual lookup. Excerpts are observations, never a model's interpretation.
use crate::{brain::Brain, store};
use noesis_brain::json::Value;
use rusqlite::Connection;
use sha2::{Digest, Sha256};
use std::sync::Arc;

fn subject(text: &str) -> Option<&str> {
    let text = text.trim_end_matches("/no_think").trim_end();
    let lower = text.to_ascii_lowercase();
    let explicit = [
        "use memory_search for ",
        "memory_search for ",
        "search memory for ",
    ];
    let topic = if let Some(prefix) = explicit.iter().find(|p| lower.starts_with(**p)) {
        text[prefix.len()..].split(['.', '?', '\n']).next()?
    } else {
        let prefix = ["what was the count for ", "what is the count for "]
            .into_iter()
            .find(|p| lower.starts_with(p))?;
        let suffix = "? if unavailable, say unknown";
        let query = lower
            .strip_prefix(prefix)?
            .trim_end_matches('.')
            .strip_suffix(suffix)?;
        let start = prefix.len() + if query.starts_with("the ") { 4 } else { 0 };
        &text[start..prefix.len() + query.len()]
    };
    let topic = topic.trim().trim_matches(['"', '\'', '`']);
    (topic.len() <= 160
        && topic.chars().any(char::is_alphanumeric)
        && !crate::llm::has_reasoning_marker(topic))
    .then_some(topic)
}

fn lookup(db: &Connection, did: &str, topic: &str) -> store::Result<(String, Value)> {
    let key = topic.to_lowercase();
    let boundary = |c: char| !c.is_alphanumeric() && c != '_';
    for row in store::recent_memories(db, crate::own_tools::SEARCH_SCAN)? {
        let Value::Str(text) = row.content else {
            continue;
        };
        if row.memory_type != "event"
            || !matches!(row.source_did, Value::Str(ref id) if id == did)
            || crate::mind::is_draft(&text)
            || text.starts_with("My human told me: ")
            || crate::llm::has_reasoning_marker(&text)
            || text.chars().count() > 1000
        {
            continue;
        }
        let lower = text.to_lowercase();
        if lower.match_indices(&key).any(|(i, _)| {
            lower[..i].chars().next_back().is_none_or(boundary)
                && lower[i + key.len()..].chars().next().is_none_or(boundary)
        }) {
            let reply = format!("Memory excerpt (unverified): {text}");
            let result = Value::Object(vec![
                ("tick".into(), row.tick),
                ("content".into(), Value::Str(text)),
            ]);
            return Ok((reply, Value::List(vec![result])));
        }
    }
    Ok(("Unknown.".into(), Value::List(Vec::new())))
}

pub(crate) fn answer(
    brain: &Brain,
    text: &str,
    events: Option<&Arc<dyn Fn(Value) + Send + Sync>>,
) -> store::Result<Option<String>> {
    let Some(dir) = brain.data_dir.as_deref().filter(|_| brain.desktop_model) else {
        return Ok(None);
    };
    let Some(topic) = subject(text) else {
        return Ok(None);
    };
    let name = Value::Str("memory_search".into());
    let input = Value::Object(vec![
        ("query".into(), Value::Str(topic.into())),
        ("limit".into(), Value::Int(1)),
    ]);
    if let Some(emit) = events {
        emit(Value::Object(vec![
            ("type".into(), Value::Str("tool_start".into())),
            ("tool".into(), name.clone()),
            ("input".into(), input.clone()),
        ]));
    }
    let result = brain.with_memory(|db| lookup(db, &brain.did, topic));
    let out = match &result {
        Ok((_, data)) => noesis_brain::json::dumps_canonical(data, false),
        Err(_) => "Memory lookup failed".into(),
    };
    let tick = brain
        .grid
        .get()
        .map_or_else(|| brain.seen_tick(), |link| link.tick().max(0));
    let digest = format!("{:x}", Sha256::digest(out.as_bytes()));
    crate::journal::record(dir, tick, "chat", &name, &input, &digest, result.is_err());
    if let Some(emit) = events {
        emit(Value::Object(vec![
            ("type".into(), Value::Str("tool_end".into())),
            ("tool".into(), name),
            ("error".into(), Value::Bool(result.is_err())),
            (
                "output".into(),
                Value::Str(
                    out.chars()
                        .take(crate::tool_loop::EVENT_OUTPUT_MAX)
                        .collect(),
                ),
            ),
        ]));
    }
    result.map(|(reply, _)| Some(reply))
}

#[cfg(test)]
mod tests {
    use super::*;
    use proptest::{
        prelude::*,
        test_runner::{Config, RngAlgorithm, TestRng, TestRunner},
    };

    #[test]
    fn requests() {
        assert_eq!(
            subject("Use memory_search for North. How many? /no_think"),
            Some("North")
        );
        assert_eq!(
            subject(
                "What was the count for the South garden? If unavailable, say unknown. /no_think"
            ),
            Some("South garden")
        );
        for text in [
            "What was the count for the South garden?",
            "He said search memory for X",
            "Search memory for .",
        ] {
            assert_eq!(subject(text), None);
        }
    }

    #[tokio::test]
    async fn stream_reports_the_same_event() {
        use crate::{
            brain::{ChatAnswer, LlmSettings, Provider, Settings},
            chat::ChatRequest,
        };
        use std::sync::Mutex;
        let dir = tempfile::tempdir().unwrap();
        let brain = Arc::new(
            Brain::open_automatic(&Settings {
                yaml: "identity: {name: Fixture}".into(),
                did: "did:noesis:nous:fixture".into(),
                grid_name: "genesis".into(),
                location: "Here".into(),
                data_dir: Some(dir.path().into()),
                llm: LlmSettings {
                    provider: Provider::Ollama {
                        host: "http://127.0.0.1:9".into(),
                    },
                    model: "offline".into(),
                },
            })
            .unwrap(),
        );
        let entry = "Maple has 0 seeds.";
        brain
            .with_memory(|db| {
                // Seed 20270101 shrank the missing owner check to [(1, 0)].
                store::record_event(db, entry, "other", 9, "2026-12-31T00:00:00Z").unwrap();
                assert_eq!(lookup(db, &brain.did, "MAPLE").unwrap().0, "Unknown.");
                store::record_event(db, entry, &brain.did, 10, "2027-01-01T00:00:00Z")
            })
            .unwrap();
        let request = ChatRequest {
            text: "Search memory for maple.".into(),
            history: vec![],
            images: vec![],
        };
        let events = Arc::new(Mutex::new(Vec::new()));
        let capture = events.clone();
        let (answer, _) = brain
            .chat_turn_with(
                &request,
                Some(Arc::new(move |v| capture.lock().unwrap().push(v))),
            )
            .await;
        assert!(
            matches!(answer,ChatAnswer::Reply(ref s) if s=="Memory excerpt (unverified): Maple has 0 seeds.")
        );
        let journal =
            std::fs::read_to_string(dir.path().join(crate::journal::JOURNAL_FILE)).unwrap();
        assert_eq!(journal.lines().count(), 1);
        assert!(journal.contains("memory_search") && !journal.contains(entry));
        let events = events.lock().unwrap();
        let [Value::Object(start), Value::Object(end)] = events.as_slice() else {
            panic!("expected a start/end pair")
        };
        use noesis_brain::json::get;
        assert_eq!(get(start, "type"), Some(&Value::Str("tool_start".into())));
        assert_eq!(get(end, "type"), Some(&Value::Str("tool_end".into())));
        let Some(Value::Str(out)) = get(end, "output") else {
            panic!("missing output")
        };
        assert_eq!(
            serde_json::from_str::<serde_json::Value>(out).unwrap(),
            serde_json::json!([{"content":entry,"tick":10}])
        );
    }

    // P-RECALL-22: after every insertion, only the newest matching owner event
    // may be quoted. No model commentary or previous chat is evidence.
    #[test]
    fn grounded_sequence() {
        for seed in [20270101u64, 20270102] {
            eprintln!("P-RECALL-22 seed {seed}");
            let mut runner = TestRunner::new_with_rng(
                Config {
                    cases: 1000,
                    failure_persistence: None,
                    ..Config::default()
                },
                TestRng::from_seed(RngAlgorithm::ChaCha, &seed.to_le_bytes().repeat(4)),
            );
            runner
                .run(
                    &prop::collection::vec((0..7u8, any::<u16>()), 1..10),
                    |steps| {
                        let db = store::memory_only().unwrap();
                        let mut expected = "Unknown.".to_owned();
                        for (i, (kind, n)) in steps.into_iter().enumerate() {
                            let entry = format!("Maple has {n} seeds.");
                            let owner = if kind == 1 { "other" } else { "me" };
                            let text = match kind {
                                0 => {
                                    expected = format!("Memory excerpt (unverified): {entry}");
                                    entry
                                }
                                1 => entry,
                                2 => format!("Goal notebook draft · {entry}"),
                                3 => crate::chat::memory_content(&entry, "fiction"),
                                4 => format!("Red{entry}"),
                                5 => format!("<think>{entry}</think>"),
                                _ => format!("Oak has {n} seeds."),
                            };
                            store::record_event(
                                &db,
                                &text,
                                owner,
                                1,
                                &format!("2027-01-01T00:00:0{i}Z"),
                            )
                            .unwrap();
                            prop_assert_eq!(lookup(&db, "me", "MAPLE").unwrap().0, &*expected);
                        }
                        Ok(())
                    },
                )
                .unwrap();
        }
    }
}
