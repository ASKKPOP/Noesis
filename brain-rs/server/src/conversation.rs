//! The conversation cycle on a Grid (port piece P4 PR 4), as `BrainHandler._run_conversation_cycle`:
//! read the Portal threads waiting on this Nous and answer them in its own voice. The exchange goes
//! to the Grid's conversation thread and into the Nous's own memory, never onto the audit chain.
//!
//! One cycle at a time: the Grid lists a thread until the reply arrives, so a second cycle would
//! answer the same message again (P-CONV-03, `brain/parity/fixtures/ticks_grid_conversation.json`).

use std::sync::atomic::Ordering;
use std::sync::Arc;

use noesis_brain::json::{self, Value};
use noesis_brain::pytext::{strip, truthy};
use noesis_brain::system_prompt::{build_system_prompt, SystemPromptInput};

use crate::brain::Brain;
use crate::grid::GridLink;
use crate::llm::Options;
use crate::tick::py_text;

/// `_CONVERSATION_COOLDOWN_TICKS`: every tick, as the read is one cheap GET.
pub const CONVERSE_EVERY: i64 = 1;
/// `_CONVERSATION_REPLIES_PER_CYCLE`: the threads looked at in one cycle.
pub const THREADS_PER_CYCLE: usize = 2;

/// A thread whose last word is the human's: who, what was last said, and the model's prompt.
#[derive(Debug, PartialEq)]
pub struct Waiting {
    pub human_did: String,
    pub asked: String,
    pub prompt: String,
}

/// A thread or a message that is not what the Grid sends: the cycle ends, where Python raises.
#[derive(Debug, PartialEq)]
pub struct Unreadable;

/// What to do with one thread of the inbox.
pub fn waiting(thread: &Value, name: &str) -> Result<Option<Waiting>, Unreadable> {
    let Value::Object(thread) = thread else { return Err(Unreadable) };
    let human_did = json::get(thread, "human_did").map_or_else(String::new, |v| py_text(Some(v)));
    let given: &[Value] = match json::get(thread, "messages") {
        Some(Value::List(items)) => items,
        other if truthy(other) => return Err(Unreadable),
        _ => &[],
    };
    let mut said = Vec::new(); // (from the human, the text) of each message with text
    for message in given {
        let Value::Object(message) = message else { return Err(Unreadable) };
        if truthy(json::get(message, "text")) {
            let human = matches!(json::get(message, "sender"), Some(Value::Str(s)) if s == "human");
            said.push((human, py_text(json::get(message, "text"))));
        }
    }
    let asked = match said.last() {
        Some((true, text)) if !human_did.is_empty() => text.clone(),
        _ => return Ok(None),
    };
    let transcript = said.iter().map(|(human, text)| format!("{}: {text}", if *human { "Human" } else { name })).collect::<Vec<_>>().join("\n");
    let prompt = format!(
        "A human is talking with you in the Portal. The conversation so far:\n\n{transcript}\n\n\
         Reply to their last message in character as {name}. Plain prose, 1-4 sentences. Give only your reply."
    );
    Ok(Some(Waiting { human_did, asked, prompt }))
}

impl Brain {
    /// `_should_run_conversation_cycle`, taking the marker and the guard when it is due: on a
    /// Grid, a tick since the last look, and the last cycle finished. Not while Stage 0 closes the reply: the
    /// message then waits on the Grid and no model time is spent on it.
    pub(crate) fn conversation_due(&self, tick: i64) -> Option<Arc<GridLink>> {
        // The owner's OpenAI credential serves desktop chat, outside the Portal visitor flow.
        if self.uses_openai() || crate::stage0_policy::refuses("POST", "/api/v1/civic/conversation-inbox/reply", None) {
            return None;
        }
        let link = self.grid.get()?.clone();
        let mut mind = self.lock_mind();
        if self.conversation_inflight.load(Ordering::SeqCst) || tick - mind.last_conversation_tick < CONVERSE_EVERY {
            return None;
        }
        mind.last_conversation_tick = tick;
        self.conversation_inflight.store(true, Ordering::SeqCst);
        Some(link)
    }

    /// `_run_conversation_cycle`. `awake` is this tick's probe of the model, when one was made;
    /// otherwise the model is probed only once somebody is waiting.
    pub(crate) async fn conversation_cycle(&self, tick: i64, link: Arc<GridLink>, awake: Option<bool>, revision: u64) -> bool {
        let attempted = self.converse(tick, &link, awake, revision).await;
        self.conversation_inflight.store(false, Ordering::SeqCst);
        attempted
    }

    async fn converse(&self, tick: i64, link: &GridLink, awake: Option<bool>, revision: u64) -> bool {
        if !self.autonomy.current(revision) || self.uses_openai() {
            return false;
        }
        let threads = link.fetch_list("/api/v1/civic/conversation-inbox", "threads").await;
        if threads.is_empty() || !self.autonomy.current(revision) {
            return false; // nobody waits: the model is left alone (P-CONV-01)
        }
        let awake = match awake {
            Some(known) => known,
            None => self.automatic_router().is_available().await,
        };
        if !awake {
            return true; // the message stays on the Grid for a later tick
        }
        let location = self.place();
        let system = {
            let telos = self.lock_telos().clone();
            let thymos = self.lock_thymos().clone();
            let mut input = SystemPromptInput::new(&self.nous.psyche, &thymos, &telos);
            input.grid_name = &self.grid_name;
            input.location = &location;
            build_system_prompt(&input)
        };
        let mut attempted = false;
        for thread in threads.iter().take(THREADS_PER_CYCLE) {
            if !self.autonomy.current(revision) || self.uses_openai() {
                return attempted;
            }
            let waiting = match waiting(thread, &self.nous.psyche.name) {
                Ok(Some(waiting)) => waiting,
                Ok(None) => continue,
                Err(Unreadable) => return attempted,
            };
            // No home layer here (D-MIND-12, P-NOUSMD-04): the reply goes to another person on the Grid, who must
            // not be able to draw out the owner's NOUS.md or skill list.
            let options =
                Options { system_prompt: Some(system.clone()), temperature: 0.7, max_tokens: 1024, think: Some(true), ..Options::default() };
            // A model that fails ends the cycle, the other thread included.
            if self.autonomy.configured() && self.foreground.try_write().is_err() {
                return true;
            }
            attempted = true;
            let Some(text) = self.ask(&waiting.prompt, &options).await else { return true };
            if !self.autonomy.current(revision) {
                return attempted;
            }
            let reply = strip(&text);
            if reply.is_empty() {
                continue;
            }
            if link.post_reply(&waiting.human_did, reply).await {
                self.remember(&format!("A human told me: \"{}\" \u{2014} I answered: \"{reply}\"", waiting.asked), tick);
            }
        }
        attempted
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::brain::{grid_router, Settings};
    use crate::env::llm_settings;
    use crate::grid::TokenManager;

    #[test]
    fn openai_does_not_schedule_portal_visitor_inference() {
        crate::stage0_policy::hold_open_for_tests();
        for (provider, expected) in [("openai", false), ("ollama", true), ("claude", true)] {
            let llm = llm_settings(&|name| match name {
                "LLM_PROVIDER" => Some(provider.into()),
                "OPENAI_API_KEY" | "ANTHROPIC_API_KEY" => Some("fixture-only".into()),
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
            let brain = Brain::open(&settings).unwrap();
            let link = GridLink::new(
                "http://127.0.0.1:9",
                Arc::new(TokenManager::new(
                    &settings.did,
                    "did:civic:genesis:fixture",
                    noesis_brain::enroll::key_from_seed(&[1; 32]),
                )),
            );
            let model = [Value::Null, Value::Null, Value::Null];
            let router = grid_router(&settings, &model, None).unwrap();
            assert!(brain.attach_grid(Arc::new(link), router));
            assert_eq!(brain.conversation_due(10).is_some(), expected, "{provider}");
        }
    }
}
