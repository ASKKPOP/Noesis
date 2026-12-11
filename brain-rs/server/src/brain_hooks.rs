//! The Nous's hooks wired into the Rust Brain (P4L step 4, D-MIND-11), as `__main__._start_hooks` and
//! `BrainHandler` wire them in the Python Brain: the engine starts from `NOUS_HOME/hooks.json`, fires
//! BrainStart once, Tick at the head of every tick, ReminderFired after a reminder's memory,
//! TaskCompleted after a finished task's memory, ChatReceived when a chat message has stirred the
//! mood. A hook's memory is written as an event of the Nous; a prompt hook asks the Nous's own model.

use std::path::Path;
use std::sync::{Arc, Weak};

use noesis_brain::json::Object;
use noesis_brain::pytext::truthy;

use crate::brain::{now_isoformat, Brain};
use crate::hooks::{BoxFuture, HookEngine, HookModel, Remember};
use crate::llm::Options;
use crate::store;
use crate::tick::py_text;

/// A hook the tick body fired, started once the body is done.
#[derive(Debug, Clone)]
pub enum HookCall {
    Tick(i64),
    Fire(&'static str, String, i64, Object),
}

/// The Nous's model for prompt hooks: `model.generate(prompt, GenerateOptions(temperature=0.3,
/// max_tokens=512))`, the reply as `str(text or "")`.
struct BrainModel(Weak<Brain>);

impl HookModel for BrainModel {
    fn ask(&self, prompt: String) -> BoxFuture<Result<String, String>> {
        let brain = self.0.clone();
        Box::pin(async move {
            let brain = brain.upgrade().ok_or("the Brain stopped")?;
            let options = Options { temperature: 0.3, max_tokens: 512, ..Options::default() };
            match brain.router().generate(&prompt, &options).await {
                Ok(reply) => Ok(if truthy(Some(&reply.text)) { py_text(Some(&reply.text)) } else { String::new() }),
                Err(_) => Err("the model failed".into()),
            }
        })
    }
}

impl Brain {
    /// Start the hooks from `home` (none without a valid `hooks.json`, P-HOOKS-01) and fire BrainStart.
    /// Returns whether hooks were loaded.
    pub fn start_hooks(self: &Arc<Self>, home: &Path) -> bool {
        if !self.allows_external_extensions() {
            return false;
        }
        let weak = Arc::downgrade(self);
        let remember: Remember = Arc::new(move |text: String, tick: i64| {
            if let Some(brain) = weak.upgrade() {
                let _ = brain.with_memory(|conn| store::record_event(conn, &text, &brain.did, tick, &now_isoformat()));
            }
        });
        let model: Arc<dyn HookModel> = Arc::new(BrainModel(Arc::downgrade(self)));
        let Some(engine) = HookEngine::from_home(home, self.did.clone(), Some(model), remember) else { return false };
        if self.hooks.set(engine).is_err() {
            return false;
        }
        let seen = self.lock_mind().last_tick_seen.unwrap_or(0).max(0);
        self.fire_hook("BrainStart", "", seen, Vec::new());
        true
    }

    /// Fire an event at the hooks, if there are any (never waits, never fails the caller).
    pub(crate) fn fire_hook(&self, event: &str, subject: &str, tick: i64, fields: Object) {
        if let Some(hooks) = self.hooks.get() {
            hooks.fire(event, subject, tick, fields);
        }
    }

    /// Start the hooks the tick body fired, in the order it fired them.
    pub(crate) fn start_hook_calls(&self) {
        let calls = std::mem::take(&mut self.lock_mind().hook_calls);
        let Some(hooks) = self.hooks.get() else { return };
        for call in calls {
            match call {
                HookCall::Tick(tick) => hooks.on_tick(tick),
                HookCall::Fire(event, subject, tick, fields) => hooks.fire(event, &subject, tick, fields),
            }
        }
    }

    /// Wait for every running hook (tests and tools).
    pub async fn drain_hooks(&self) {
        if let Some(hooks) = self.hooks.get() {
            hooks.drain().await;
        }
    }

    /// The Brain is stopping: every hook still running is stopped with it.
    pub async fn close_hooks(&self) {
        if let Some(hooks) = self.hooks.get() {
            hooks.close().await;
        }
    }
}

