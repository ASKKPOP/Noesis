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

enum Search {
    Literal,
    Conversational,
}

fn conversational_subject(text: &str) -> Option<&str> {
    let text = text
        .trim_end_matches("/no_think")
        .trim_end()
        .trim_end_matches(['?', '.']);
    let lower = text.to_ascii_lowercase();
    let prefix = [
        "what do you remember about ",
        "what did you observe about ",
        "do you remember ",
        "can you recall ",
        "what can you recall about ",
        "what was the count for ",
        "what is the count for ",
    ]
    .into_iter()
    .find(|p| lower.starts_with(p))
    .or_else(|| {
        let body = lower.strip_prefix("how many ")?;
        [" were in ", " were on ", " were at ", " did we count in "]
            .iter()
            .any(|link| body.contains(link))
            .then_some("how many ")
    })?;
    let topic = text[prefix.len()..].trim();
    (topic.len() <= 160
        && !topic.contains(['?', '\n'])
        && !crate::llm::has_reasoning_marker(topic)
        && !terms(&topic.to_lowercase()).is_empty())
    .then_some(topic)
}

fn terms(text: &str) -> Vec<&str> {
    text.split(" did we count in ")
        .flat_map(str::split_whitespace)
        .map(|word| word.trim_matches(['"', '\'', '`', ',', '.']))
        .filter(|word| {
            word.chars().any(char::is_alphanumeric)
                && !matches!(*word, "a" | "an" | "the" | "in" | "at" | "on" | "were")
        })
        .collect()
}

fn lookup(db: &Connection, did: &str, topic: &str, mode: Search) -> store::Result<(String, Value)> {
    let key = topic.to_lowercase();
    let words = match mode {
        Search::Literal => vec![key.as_str()],
        Search::Conversational => terms(&key),
    };
    let mut found: Option<(String, Value)> = None;
    let unknown = || ("Unknown.".into(), Value::List(Vec::new()));
    let boundary =
        |c: char| !c.is_alphanumeric() && c != '_' && (matches!(mode, Search::Literal) || c != '-');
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
        if !words.iter().all(|word| {
            lower.match_indices(*word).any(|(i, _)| {
                lower[..i].chars().next_back().is_none_or(boundary)
                    && lower[i + word.len()..].chars().next().is_none_or(boundary)
            })
        }) {
            continue;
        }
        // P-GROUND-23. A second distinct observation makes a loose match ambiguous.
        if let Some((previous, _)) = &found {
            if previous != &text {
                return Ok(unknown());
            }
        } else {
            found = Some((text, row.tick));
            if matches!(mode, Search::Literal) {
                break;
            }
        }
    }
    let Some((text, tick)) = found else {
        return Ok(unknown());
    };
    let reply = format!("Memory excerpt (unverified): {text}");
    let result = Value::Object(vec![
        ("tick".into(), tick),
        ("content".into(), Value::Str(text)),
    ]);
    Ok((reply, Value::List(vec![result])))
}

pub(crate) fn answer(
    brain: &Brain,
    text: &str,
    events: Option<&Arc<dyn Fn(Value) + Send + Sync>>,
) -> store::Result<Option<String>> {
    let Some(dir) = brain.data_dir.as_deref().filter(|_| brain.desktop_model) else {
        return Ok(None);
    };
    let Some((topic, mode)) = subject(text)
        .map(|s| (s, Search::Literal))
        .or_else(|| conversational_subject(text).map(|s| (s, Search::Conversational)))
    else {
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
    let result = brain.with_memory(|db| lookup(db, &brain.did, topic, mode));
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
        assert!(conversational_subject("Remind me about the garden in six ticks.").is_none());
        assert_eq!(
            terms("baskets did we count in the orchard"),
            ["baskets", "orchard"]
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
                assert_eq!(
                    lookup(db, &brain.did, "MAPLE", Search::Literal).unwrap().0,
                    "Unknown."
                );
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
        for query in [
            "What do you remember about Maple?",
            "How many seeds were in Maple?",
        ] {
            assert_eq!(
                super::answer(&brain, query, None).unwrap().as_deref(),
                Some("Memory excerpt (unverified): Maple has 0 seeds.")
            );
        }
        assert_eq!(
            super::answer(&brain, "What was the count for the South garden?", None)
                .unwrap()
                .as_deref(),
            Some("Unknown.")
        );
        assert_eq!(
            super::answer(&brain, "How many sides are in a square?", None).unwrap(),
            None
        );
        brain
            .with_memory(|db| {
                store::record_event(
                    db,
                    "Maple has 1 seed.",
                    &brain.did,
                    11,
                    "2027-01-02T00:00:00Z",
                )
            })
            .unwrap();
        assert_eq!(
            super::answer(&brain, "What do you remember about Maple?", None)
                .unwrap()
                .as_deref(),
            Some("Unknown.")
        );
    }

    #[test]
    fn identical_observations_are_unambiguous() {
        // Seed 20270101 shrank the inverted ambiguity check to AAA0, [(0,0), (0,0)].
        let db = store::memory_only().unwrap();
        for tick in [0, 1] {
            store::record_event(
                &db,
                "AAA0 garden has 0 seeds.",
                "me",
                tick,
                &format!("2027-01-01T00:00:0{tick}Z"),
            )
            .unwrap();
        }
        let (answer, _) = lookup(
            &db,
            "me",
            "seeds were in the AAA0 garden",
            Search::Conversational,
        )
        .unwrap();
        assert_eq!(
            answer,
            "Memory excerpt (unverified): AAA0 garden has 0 seeds."
        );
    }

    // P-GROUND-23. Repeated observations agree only when their full content agrees.
    #[test]
    fn conversation_sequence() {
        for seed in [20270101u64, 20270102] {
            eprintln!("P-GROUND-23 seed {seed} cases=1000");
            let mut runner = TestRunner::new_with_rng(
                Config {
                    cases: 1000,
                    failure_persistence: None,
                    ..Config::default()
                },
                TestRng::from_seed(RngAlgorithm::ChaCha, &seed.to_le_bytes().repeat(4)),
            );
            let cases = (
                "[A-Z]{3,6}[0-9]",
                prop::collection::vec((0..9u8, 0..3u8), 1..10),
            );
            runner
                .run(&cases, |(label, steps)| {
                    let db = store::memory_only().unwrap();
                    let query = format!("How many seeds were in the {label} garden? /no_think");
                    let topic = conversational_subject(&query).unwrap();
                    let mut hits = std::collections::HashSet::new();
                    for (i, (kind, n)) in steps.into_iter().enumerate() {
                        let event = format!("{label} garden has {n} seeds.");
                        let owner = if kind == 2 { "other" } else { "me" };
                        let text = match kind {
                            0 | 1 => {
                                hits.insert(event.clone());
                                event
                            }
                            2 => event,
                            3 => format!("Goal notebook draft · {event}"),
                            4 => crate::chat::memory_content(&event, "rumor"),
                            5 => format!("Red-{event}"),
                            6 => format!("{label} has {n} seeds."),
                            7 => format!("{label} garden is green."),
                            _ => format!("Garden has {n} seeds."),
                        };
                        store::record_event(
                            &db,
                            &text,
                            owner,
                            i as i64,
                            &format!("2027-01-01T00:00:0{i}Z"),
                        )
                        .unwrap();
                        let expected = if hits.len() == 1 {
                            format!(
                                "Memory excerpt (unverified): {}",
                                hits.iter().next().unwrap()
                            )
                        } else {
                            "Unknown.".to_owned()
                        };
                        let (answer, events) =
                            lookup(&db, "me", topic, Search::Conversational).unwrap();
                        prop_assert_eq!(answer, expected);
                        prop_assert!(
                            matches!(events,Value::List(e) if e.len()==usize::from(hits.len()==1))
                        );
                    }
                    Ok(())
                })
                .unwrap();
        }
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
                            prop_assert_eq!(
                                lookup(&db, "me", "MAPLE", Search::Literal).unwrap().0,
                                &*expected
                            );
                        }
                        Ok(())
                    },
                )
                .unwrap();
        }
    }
}
