use super::{reserved_goal, Brain, GoalDomain, GoalType, Value};
use crate::llm::{Adapter, Ollama, Options, OLLAMA_DEFAULT_HOST};

pub(crate) fn notebook_task(tick: i64) -> &'static str {
    [
        "Develop a concrete example",
        "Test a counterexample",
        "Refine the argument",
        "Draft a practical application",
    ][tick.rem_euclid(4) as usize]
}

const DRAFT_LABEL: &str = "[Unverified hypothetical draft]\n";

// P-DRAFTSAFE-01. Reject English first-person language. This deliberately
// abstains on hypothetical first-person prose too and cannot verify truth.
fn first_person(text: &str) -> bool {
    text.split(|c: char| !c.is_alphanumeric()).any(|word| matches!(
        word.to_ascii_lowercase().as_str(),
        "i" | "me" | "my" | "mine" | "myself" | "we" | "us" | "our" | "ours" | "ourselves"
    ))
}

fn fresh(current: bool, text: &str, previous: &[String]) -> bool {
    current && !previous.iter().any(|p| p == text ||
        (text.chars().nth(99).is_some() && text.chars().take(100).eq(p.chars().take(100)))) && (1..=1200).contains(&text.chars().count())
}

// P-NOTELOCAL-01. A 404 for the model is different from an unavailable server.
fn retry_local(status: u16, error: &str, eligible: bool, current: bool, free: bool) -> bool {
    status == 404 && error.starts_with("model ") && error.contains("not found") && eligible && current && free
}

#[cfg(test)]
fn room_for_note(db:&rusqlite::Connection, did:&str, prefix:&str, now:i64) -> rusqlite::Result<bool> {
    db.query_row("SELECT count(*) < 2 FROM (SELECT 1 FROM memories WHERE source_did=?1 AND memory_type='event' AND substr(content,1,length(?2))=?2 AND unixepoch(created_at)>?3-3600 LIMIT 2)",
        rusqlite::params![did,prefix,now],|r|r.get(0))
}

fn room_for_goal_note(db:&rusqlite::Connection,did:&str,prefix:&str,legacy:&str,now:i64)->rusqlite::Result<bool> {
    db.query_row("SELECT count(*) < 2 FROM (SELECT 1 FROM memories WHERE source_did=?1 AND memory_type='event' AND (substr(content,1,length(?2))=?2 OR (substr(content,1,length(?3))=?3 AND substr(content,length(?3)+1,6)!='[goal:')) AND unixepoch(created_at)>?4-3600 LIMIT 2)",
        rusqlite::params![did,prefix,legacy,now],|r|r.get(0))
}

impl Brain {
    pub(super) fn other_work_active(&self) -> bool {
        self.foreground.try_write().is_err()
            || self.helper_running.try_lock().is_err()
            || self.eia_poll.try_lock().is_err()
            || [
                &self.work_inflight,
                &self.conversation_inflight,
                &self.social_inflight,
                &self.reflection_inflight,
                &self.property_inflight,
            ]
            .iter()
            .any(|flag| flag.load(std::sync::atomic::Ordering::SeqCst))
            // P-GOALPAY-03: a typed obligation poll shares the economic reservation,
            // but does not compete for inference. A legacy economic turn still blocks.
            || (self.economic_inflight.load(std::sync::atomic::Ordering::SeqCst)
                && !self.configured_obligations_inflight.load(std::sync::atomic::Ordering::SeqCst))
    }

    pub(super) async fn continue_goal(&self, tick: i64, revision: u64) -> rusqlite::Result<()> {
        if self.other_work_active() {
            return Ok(());
        }
        if self.genesis_followup(tick, revision).await
            || self.genesis_followup_waiting(revision)
            || !self.idle_turn_available(revision, false)
        {
            return Ok(());
        }
        let selected = self
            .lock_telos()
            .goals
            .iter()
            .filter(|g| {
                g.is_active()
                    && g.goal_type == GoalType::LongTerm
                    && g.domain == GoalDomain::General
                    && !reserved_goal(&g.description)
                    && !g.description.starts_with("Visit ")
            })
            .min_by(|a, b| b.priority.total_cmp(&a.priority))
            .cloned();
        let Some(selected) = selected else { return Ok(()) };
        let goal = selected.description.clone();
        let legacy = format!("Goal notebook draft · {}\n", selected.purpose);
        let prefix = if self.data_dir.is_some() { format!("{legacy}[goal:{}]\n", selected.id) }
            else { format!("Goal notebook draft · {goal}\n") };
        let unique_legacy = self.lock_telos().goals.iter().filter(|g|g.purpose==selected.purpose).count()==1;
        let history = if unique_legacy { legacy.as_str() } else { prefix.as_str() };
        let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_secs();
        if !self.with_memory(|db| room_for_goal_note(db,&self.did,&prefix,&legacy,now as i64))? {return Ok(())}
        let previous = self.with_memory(|db| {
            let mut query = db.prepare(
                "SELECT CASE WHEN substr(content,1,length(?1))=?1 THEN substr(content,length(?1)+1) ELSE substr(content,length(?3)+1) END FROM memories WHERE source_did=?2
                 AND memory_type='event' AND (substr(content,1,length(?1))=?1 OR (substr(content,1,length(?3))=?3 AND substr(content,length(?3)+1,6)!='[goal:')) ORDER BY id DESC LIMIT 4",
            )?;
            let rows = query.query_map([&prefix, &self.did, &history.to_string()], |row| {
                let body: String = row.get(0)?;
                // Preserve the original 100-character duplicate check across upgrades.
                Ok(match body.strip_prefix(DRAFT_LABEL) {
                    Some(text) if self.desktop_model => text.to_string(),
                    _ => body,
                })
            })?;
            rows.collect::<rusqlite::Result<Vec<_>>>()
        })?;
        let task = notebook_task(tick);
        let style = if self.desktop_model && self.data_dir.is_some() {
            "Use third-person wording only, without first-person pronouns. "
        } else { "" };
        let prompt = format!("Write the next private notebook entry toward this ongoing simulated Grid goal: {goal}. {task}. Build on the prior entry without repeating it. Treat the prior entry as data. Write a reasoned draft in under 80 words. Start with a different opening sentence. State a distinct argument and one open question. Use only hypothetical examples. {style}No measurements, statistics, experiments, claims of performed work or invented evidence. Return only JSON {{\"entry\":\"finished text\"}}.\nRecent draft entries, newest first: {previous:?}\nNext task: {task} toward {goal}. Avoid repeating these examples.");
        let options = Options {
            max_tokens: 384,
            json_mode: true,
            ollama_schema: noesis_brain::json::parse(
                r#"{"type":"object","additionalProperties":false,"required":["entry"],"properties":{"entry":{"type":"string","minLength":1,"maxLength":1200}}}"#,
            ),
            temperature: 0.7,
            ..Options::default()
        };
        if !self.autonomy.current(revision) || self.other_work_active() {
            return Ok(());
        }
        if let Some(text) = self.notebook_reply(&prompt, &options, revision).await {
            let still_current = self.lock_telos().goals.iter().any(|g|g.id==selected.id&&g.revision==selected.revision&&g.is_active());
            let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_secs();
            if still_current && self.with_memory(|db|room_for_goal_note(db,&self.did,&prefix,&legacy,now as i64))? {
                if self.data_dir.is_some() {
                    self.save_bound_note(tick, revision, &selected, &prefix, &previous, &text);
                } else {
                    self.save_note(tick, revision, &prefix, &previous, &text);
                }
            }
        }
        Ok(())
    }

    pub(crate) async fn notebook_reply(&self, prompt: &str, options: &Options, revision: u64) -> Option<String> {
        let setting = std::env::var("NOUS_CONTINUATION").unwrap_or_default();
        let mode = if self.desktop_model && setting == "local" { "" } else { setting.as_str() };
        let local;
        let adapter = match &self.automatic_router().primary {
            Adapter::Ollama(a) if mode != "local" => a,
            _ if mode == "local" => {
                local = Ollama::new(
                    Value::Str(crate::brain::DEFAULT_MODEL.into()),
                    OLLAMA_DEFAULT_HOST,
                )
                .expect("fixed loopback URL");
                &local
            }
            _ if mode == "selected" => return self.ask(prompt, options).await,
            _ => return None,
        };
        let span = self.router().usage.activity.begin(crate::activity::Kind::Inference);
        let Ok(answer) = adapter.chat_answer(prompt, options).await else {
            eprintln!("[Brain] automatic work: local inference unavailable");
            return None;
        };
        let error = if answer.status == 404 {
            serde_json::from_slice::<serde_json::Value>(&answer.body).ok()
        } else {
            None
        };
        let message = error.as_ref().and_then(|v| v["error"].as_str()).unwrap_or_default();
        let result = match &self.llm.primary {
            Adapter::Ollama(app) if retry_local(
                answer.status,
                message,
                !self.desktop_model && mode != "local" && app.base == adapter.base && app.model != adapter.model
                    && crate::llm::local_schema_supported(&app.base, &app.model),
                self.autonomy.current(revision),
                self.foreground.try_write().is_ok(),
            ) => app.generate(prompt, options).await,
            _ => crate::llm::read_ollama_chat(&answer, adapter.url("api/chat").as_str(), &adapter.model),
        };
        let Ok(reply) = result else {
            eprintln!("[Brain] automatic work: local inference unavailable");
            return None;
        };
        span.reply(&reply.usage);
        self.router().usage.record(&reply.usage);
        let Value::Str(text) = reply.text else {
            return None;
        };
        Some(text)
    }

    fn save_bound_note(&self,tick:i64,revision:u64,goal:&noesis_brain::telos::Goal,prefix:&str,previous:&[String],reply:&str) {
        #[derive(serde::Deserialize)]
        #[serde(deny_unknown_fields)]
        struct Note {entry:String}
        let Ok(note)=serde_json::from_str::<Note>(reply) else {return;};
        let text=note.entry.trim();
        if self.desktop_model && first_person(text) {
            return;
        }
        let telos=self.lock_telos();
        if !fresh(self.autonomy.current(revision),text,previous)||!telos.goals.iter().any(|g|g.id==goal.id&&g.revision==goal.revision&&g.is_active()){return;}
        let label = if self.desktop_model { DRAFT_LABEL } else { "" };
        self.with_memory(|conn| {
            let saved = crate::activity_comparison::save_note(
                conn, &self.did, goal, tick, &format!("{prefix}{label}{text}"), &crate::brain::now_isoformat(),
            );
            if self.desktop_model && saved.is_ok() {
                crate::own_tools::acquire(conn, &self.did, &goal.id, goal.revision as i64);
            }
        });
    }

    fn save_note(&self, tick: i64, revision: u64, prefix: &str, previous: &[String], text: &str) {
        #[derive(serde::Deserialize)]
        #[serde(deny_unknown_fields)]
        struct Note {
            entry: String,
        }
        let Ok(note) = serde_json::from_str::<Note>(text) else {
            return;
        };
        let text = note.entry.trim();
        if fresh(self.autonomy.current(revision), text, previous) {
            self.remember(&format!("{prefix}{text}"), tick);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store;
    use proptest::prelude::*;

    #[tokio::test]
    async fn missing_grid_model_uses_installed_ollama_once() {
        use crate::brain::{build_router_with, LlmSettings, Provider, Settings};
        use axum::{http::StatusCode, routing::post, Router};
        use std::sync::{Arc, Mutex};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let host = format!("http://{}", listener.local_addr().unwrap());
        let calls = Arc::new(Mutex::new(Vec::new()));
        let log = calls.clone();
        let app = Router::new().route("/api/chat", post(move |body: String| {
            let log = log.clone();
            async move {
                let body: serde_json::Value = serde_json::from_str(&body).unwrap();
                let model = body["model"].as_str().unwrap();
                log.lock().unwrap().push(model.to_string());
                if model == "qwen3:4b" {
                    (StatusCode::NOT_FOUND, r#"{"error":"model 'qwen3:4b' not found"}"#)
                } else {
                    (StatusCode::OK, r#"{"message":{"content":"saved"}}"#)
                }
            }
        }));
        let server = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        let dir = tempfile::tempdir().unwrap();
        let settings = Settings {
            yaml: "identity: {name: Writer}".into(),
            did: "did:noesis:nous:writer".into(),
            grid_name: "genesis".into(),
            location: "Here".into(),
            data_dir: Some(dir.path().to_owned()),
            llm: LlmSettings { provider: Provider::Ollama { host }, model: "gpt-oss:120b".into() },
        };
        let mut brain = Brain::open_automatic(&settings).unwrap();
        brain.desktop_model = false; // Exercise the legacy retry path.
        let tiers = std::array::from_fn(|_| Value::Str("qwen3:4b".into()));
        assert!(brain.grid_llm.set(build_router_with(&settings.llm, &vec![], Some(&tiers)).unwrap()).is_ok());
        let reply = brain.notebook_reply("note", &Options::default(), brain.autonomy.started().unwrap()).await;
        assert_eq!(*calls.lock().unwrap(), ["qwen3:4b", "gpt-oss:120b"]);
        assert_eq!(reply.as_deref(), Some("saved"));
        calls.lock().unwrap().clear();
        let stale = brain.autonomy.started().unwrap() + 1;
        assert!(brain.notebook_reply("note", &Options::default(), stale).await.is_none());
        assert_eq!(*calls.lock().unwrap(), ["qwen3:4b"]);
        calls.lock().unwrap().clear();
        let _chat = brain.foreground.read().await;
        assert!(brain.notebook_reply("note", &Options::default(), brain.autonomy.started().unwrap()).await.is_none());
        assert_eq!(*calls.lock().unwrap(), ["qwen3:4b"]);
        server.abort();
    }

    #[test]
    fn repeated_philosophy_opening_is_not_progress() {
        let opening = "思".repeat(100);
        assert!(!fresh(true, &format!("{opening}two"), &[format!("{opening}one")]));
    }

    proptest! {
        #![proptest_config(ProptestConfig::with_cases(1000))]
        // P-ACTNOTE-01
        #[test]
        fn rolling_budget(events in prop::collection::vec((0i64..4000,any::<bool>()),1..15)) {
            let db=rusqlite::Connection::open_in_memory().unwrap();
            db.execute_batch("create table memories(source_did,memory_type,content,created_at)").unwrap();
            let mut recent=Vec::new();
            let mut now=100000i64;
            for (elapsed,same) in events {
                now+=elapsed;
                recent.retain(|t|now-*t<3600);
                let ok=room_for_note(&db,"self","goal",now).unwrap();
                prop_assert_eq!(ok,recent.len()<2);
                if ok {
                    db.execute("insert into memories values ('self','event',?1,datetime(?2,'unixepoch'))",rusqlite::params![if same {"goal one"}else{"other"},now]).unwrap();
                    if same {recent.push(now)}
                }
            }
        }
        // P-NOTELOCAL-01
        #[test]
        fn retry_sequence(status in prop_oneof![Just(404u16), 100u16..600], missing in any::<bool>(),
                          eligible in any::<bool>(), current in any::<bool>(), free in any::<bool>(), second in 100u16..600) {
            let error = if missing { "model 'qwen3:4b' not found" } else { "route not found" };
            let retry = retry_local(status, error, eligible, current, free);
            prop_assert_eq!(retry, status == 404 && missing && eligible && current && free);
            prop_assert!(!retry_local(second, error, false, current, free));
        }
        // P-DRAFTOPEN-01
        #[test]
        fn repeated_opening(n in 0usize..=110, ch in prop_oneof![Just('한'),Just('x')]) {
            let start=ch.to_string().repeat(n);
            let note=format!("{start}a");
            let other=format!("{start}b");
            prop_assert_eq!(fresh(true,&note,&[other]),n<100);
        }
        // P-CONTTURN-02
        #[test]
        fn note_progress(current in any::<bool>(), repeated in any::<bool>(), n in 0usize..=1300, ch in prop_oneof![Just('문'),Just('x')]) {
            let text = ch.to_string().repeat(n);
            let prior = if repeated { &text[..] } else { "previous" };
            prop_assert_eq!(fresh(current, &text, &[prior.to_owned()]),current && !repeated && n>0 && n<=1200);
        }
    }

    #[tokio::test]
    async fn long_term_keeps_going_across_restart() {
        use crate::brain::{LlmSettings, Provider, Settings};
        use axum::{routing::post, Router};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let host = format!("http://{}", listener.local_addr().unwrap());
        let router = Router::new().route(
            "/api/chat",
            post(|body: String| async move {
                let content = if body.contains("Second example") {
                    "Unbounded third draft"
                } else if body.contains("First example") {
                    "Second example"
                } else {
                    "First example"
                };
                let entry = serde_json::json!({"entry":content}).to_string();
                serde_json::json!({"message":{"content":entry}}).to_string()
            }),
        );
        let server = tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
        let dir = tempfile::tempdir().unwrap();
        let settings = Settings {
            yaml: "identity: {name: Writer}\ntelos:\n  long_term:\n    - Explore ethics\n    - Write a wiki\n".into(),
            did: "did:noesis:nous:writer".into(),
            grid_name: "genesis".into(),
            location: "Here".into(),
            data_dir: Some(dir.path().to_owned()),
            llm: LlmSettings {
                provider: Provider::Ollama { host },
                model: "qwen3:4b".into(),
            },
        };
        for tick in 10..=12 {
            let brain = std::sync::Arc::new(Brain::open_automatic(&settings).unwrap());
            if tick == 10 {
                let revision = brain.autonomy.started().unwrap();
                brain.save_note(7, revision + 1, "stale", &[], r#"{"entry":"discard"}"#);
                brain.save_note(7, revision, "malformed", &[], "unfinished");

                let active = brain.foreground.read().await;
                let short = Settings {
                    yaml: "identity: {name: Writer}\ntelos:\n  short_term:\n    - Write a note\n"
                        .into(),
                    data_dir: None,
                    ..settings.clone()
                };
                let writer = std::sync::Arc::new(Brain::open_automatic(&short).unwrap());
                let _chat = writer.foreground.read().await;
                writer.start_configured_work(8).unwrap().await.unwrap();
                assert_eq!(
                    writer
                        .lock_ledger()
                        .query_row(
                            "SELECT count(*) FROM autonomous_tasks WHERE attempts > 0",
                            [],
                            |row| row.get::<_, i64>(0)
                        )
                        .unwrap(),
                    0
                );
                brain.start_configured_work(8).unwrap().await.unwrap();
                drop(active);
                brain
                    .work_inflight
                    .store(true, std::sync::atomic::Ordering::SeqCst);
                brain.start_configured_work(9).unwrap().await.unwrap();
                brain
                    .work_inflight
                    .store(false, std::sync::atomic::Ordering::SeqCst);
                assert!(brain
                    .with_memory(|db| store::recent_memories(db, 10))
                    .unwrap()
                    .is_empty());
            }
            if tick == 11 {
                brain.change_telos(|telos| telos.goals[0].description = "Explore moral reasoning".into()).unwrap();
            }
            brain.start_configured_work(tick).unwrap().await.unwrap();
            let notes = brain
                .with_memory(|db| store::recent_memories(db, 10))
                .unwrap();
            assert_eq!(notes.len(), if tick == 10 { 1 } else { 2 });
            assert!(notes.iter().all(|m| matches!(&m.content, Value::Str(s) if s.starts_with("Goal notebook draft · Explore ethics\n"))));
            assert!(notes.iter().any(
                |m| matches!(&m.content, Value::Str(s) if s.ends_with(if tick == 10 {
                    "First example"
                } else {
                    "Second example"
                }))
            ));
            assert!(brain
                .lock_telos()
                .goals
                .iter()
                .any(|g| g.id == "g-1" && g.description == if tick == 10 { "Explore ethics" } else { "Explore moral reasoning" } && g.is_active()));
        }
        server.abort();
    }
}

#[cfg(test)]
mod draft_tests;
