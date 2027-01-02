//! The tool loop and the tool cycle (port piece P4L step 5b), as the Python Brain's `ToolRunner`
//! (`tools/runner.py`) and `BrainHandler._run_tool_cycle` run them.
//!
//! The loop: up to `max_iterations` model turns; each turn offers the tools; when the model asks for
//! tools, each call passes the PreToolUse hooks (a reason blocks it), runs, fires PostToolUse, and its
//! output goes back to the model; any other stop ends the loop with the model's text. The cycle: when
//! the Nous is curious (curiosity ≥ 0.6), every 50 ticks at most, it researches its top goal for up to
//! 6 turns and keeps what it learned as a memory. Off the Grid nothing is posted. On a Grid what ran
//! is mirrored to its audit chain as digests only (P-GRIDMIND-03); the cycle has the built-in tools
//! and then the Grid's own tools when its catalog offers some (P-CYCLEGRID-03; the owner's
//! connectors are not offered there). The decision step's `use_grid` runs the same loop over the
//! Grid's tools alone (P-CYCLEGRID-04). Fixed by `ticks_grid_tools.json`.
//!
//! The tools are a [`ToolSet`]: the Nous's built-in tools served by a connector (step 5c), or a
//! stand-in in tests. A Brain with no tools has no tool cycle. Fixed by `ticks_tools.json`.
//!
//! A private loop goes through [`run_tools_with`], which adds the owner's home (D-MIND-12): the home layer
//! after the loop's system prompt, once, last (P-NOUSMD-03), and, when the home has a skill, the
//! `Skill` tool first among the tools ([`WithSkill`], P-SKILLFILE-04). Without a home both are as before.
//! Configured public Work uses `run_public_tools_with`, with neither the home layer nor the home Skill.
//! With a context window (D-MIND-15, `NOUS_CONTEXT_TOKENS`), the messages are compacted before each model turn
//! against what the window leaves (P-COMPACT-07/08); without one they are as before.

use std::sync::{Arc, Mutex};

use noesis_brain::json::{Object, Value};
use noesis_brain::pytext::{py_repr, truthy};
use sha2::{Digest, Sha256};

use crate::brain::Brain;
use crate::hooks::BoxFuture;
use crate::llm::{Failure, Options, Router, ToolSpec};

/// `_TOOL_COOLDOWN_TICKS`, `_TOOL_CURIOSITY_THRESHOLD`, the cycle's `max_iterations`.
pub const TOOL_EVERY: i64 = 50;
pub const TOOL_CURIOSITY: f64 = 0.6;
pub const TOOL_TURNS: usize = 6;
pub const TOOL_SYSTEM: &str = "You are an autonomous Nous. Research and compute concisely using your tools.";

/// The tools a Nous may call: their specs, and running one. `Err` holds what Python's `str(e)` of the
/// tool's exception reads.
pub trait ToolSet: Send + Sync {
    fn specs(&self) -> Vec<ToolSpec>;
    fn execute(&self, name: String, input: Value) -> BoxFuture<Result<String, String>>;
    /// Whether a loop over these tools gets the home's `Skill` tool when the home has a skill (a helper whose
    /// file does not list it does not, D-MIND-14).
    fn skill(&self) -> bool {
        true
    }
}

/// `RunResult`, less the trace (it only feeds the Grid's audit, and a local Nous posts nothing).
#[derive(Debug, Clone, PartialEq)]
pub struct RunResult {
    pub final_text: Value,
    pub truncated: bool,
    /// The calls made, in order: (name, is_error).
    pub calls: Vec<(String, bool)>,
    /// Ended early because `should_stop` said so (D-MIND-16: Stop, or a question to the owner).
    pub stopped: bool,
}

/// `EVENT_OUTPUT_MAX`: how much of a tool's output a `tool_end` event shows, in characters.
pub const EVENT_OUTPUT_MAX: usize = 300;

/// A call as it ended, as `ToolTrace` holds it: the name as the model gave it, its input, the
/// SHA-256 of its output (never the output) and whether it failed.
pub struct Call<'a> {
    pub tool: &'a Value,
    pub input: &'a Value,
    pub output_sha256: &'a str,
    pub is_error: bool,
}

/// `ToolRunner`'s `on_event` and `should_stop` (D-MIND-16 working messages) and `on_call` (the
/// chat's journal); none by default.
#[derive(Default)]
pub struct RunHooks<'a> {
    pub on_event: Option<&'a (dyn Fn(Value) + Send + Sync)>,
    pub should_stop: Option<&'a (dyn Fn() -> bool + Send + Sync)>,
    /// Each call as it ends, before anything else runs.
    pub on_call: Option<&'a (dyn Fn(Call<'_>) + Send + Sync)>,
    /// Images for the first user message (chat, D-APP-17); none by default.
    pub images: &'a [crate::chat_images::Image],
}

impl RunHooks<'_> {
    fn emit(&self, event: Value) {
        if let Some(f) = self.on_event {
            f(event);
        }
    }

    fn stopping(&self) -> bool {
        self.should_stop.is_some_and(|f| f())
    }
}

fn o(entries: Vec<(&str, Value)>) -> Value {
    Value::Object(entries.into_iter().map(|(k, v)| (k.to_string(), v)).collect())
}

/// `str(name)` of a tool name as the model gave it.
pub(crate) fn name_text(v: &Value) -> String {
    match v {
        Value::Str(s) => s.clone(),
        other => py_repr(other),
    }
}

/// `ToolRunner.run(system=…, user=…)`.
pub async fn run_tools(brain: &Brain, router: &Router, tools: &dyn ToolSet, system: &str, user: &str, max_iterations: usize, tick: i64) -> Result<RunResult, Failure> {
    run_tools_with(brain, router, tools, system, user, max_iterations, tick, &RunHooks::default()).await
}

/// `ToolRunner.run` with its `on_event` / `should_stop` / `on_call` hooks, in the Python runner's order: a stop
/// check after the model answers, a `say` line, then for each call a stop check, `tool_start`, the
/// call, `tool_end`, and a stop check after it.
#[allow(clippy::too_many_arguments)]
pub async fn run_tools_with(brain: &Brain, router: &Router, tools: &dyn ToolSet, system: &str, user: &str, max_iterations: usize, tick: i64, hooks: &RunHooks<'_>) -> Result<RunResult, Failure> {
    run_tools_scoped(brain, router, tools, system, user, max_iterations, tick, hooks, Scope::Private).await
}

/// A public-evidence loop uses its supplied prompt and tools without private home context.
/// The owner's pre-tool denial still applies, but its free-text reason stays local.
#[allow(clippy::too_many_arguments)]
pub(crate) async fn run_public_tools_with(brain: &Brain, router: &Router, tools: &dyn ToolSet, system: &str, user: &str, max_iterations: usize, tick: i64, hooks: &RunHooks<'_>) -> Result<RunResult, Failure> {
    run_tools_scoped(brain, router, tools, system, user, max_iterations, tick, hooks, Scope::Public).await
}

#[allow(clippy::too_many_arguments)]
pub(crate) async fn run_chat_tools(brain: &Brain, router: &Router, tools: &dyn ToolSet, system: &str, user: &str, tick: i64, hooks: &RunHooks<'_>, qwen: Option<(i64, bool)>, direct: Option<Value>) -> Result<RunResult, Failure> {
    let scope = qwen.map_or(Scope::Private, |(tokens, skill_write)| Scope::QwenChat { tokens, skill_write });
    let scope = direct.map_or(scope, Scope::Direct);
    run_tools_scoped(brain, router, tools, system, user, crate::chat::CHAT_TOOL_TURNS, tick, hooks, scope).await
}

pub(crate) mod direct;

enum Scope {
    Direct(Value),
    Private,
    Public,
    QwenChat { tokens: i64, skill_write: bool },
}

#[allow(clippy::too_many_arguments)]
async fn run_tools_scoped(brain: &Brain, router: &Router, tools: &dyn ToolSet, system: &str, user: &str, max_iterations: usize, tick: i64, hooks: &RunHooks<'_>, scope: Scope) -> Result<RunResult, Failure> {
    let public_evidence = matches!(scope, Scope::Public);
    let mut messages = vec![o(vec![("role", Value::Str("user".into())), ("content", Value::Str(user.into()))])];
    let system = if public_evidence { system.to_string() } else { brain.with_home(system) };
    let mut options = Options { system_prompt: Some(system), images: hooks.images.to_vec(), ..Options::default() };
    if let Scope::QwenChat { tokens, .. } = scope {
        options.max_tokens = tokens;
    }
    let tools = if public_evidence { WithSkill { home: None, tools } } else { WithSkill::new(brain, tools) };
    let mut calls = Vec::new();
    let window = router.window().filter(|_| !matches!(scope, Scope::Direct(_)));
    for turn in 0..max_iterations {
        // Read each turn: a connector's tool is offered once a `ToolSearch` returned it.
        let specs = tools.specs();
        let known: Vec<String> = specs.iter().map(|s| s.name.clone()).collect();
        if let Some(window) = window {
            let system = options.system_prompt.as_deref().unwrap_or_default();
            let budget = noesis_brain::compact::budget(window, &[system, &crate::compact::specs_text(&specs), user], options.max_tokens.max(0) as usize);
            let summarise = |prompt: String| crate::compact::summarise(router, prompt);
            let room = noesis_brain::compact::summary_room(window);
            messages = crate::compact::compact_messages(messages, budget, room, crate::compact::SUMMARY_TIMEOUT, summarise).await;
        }
        let prompt = Value::List(messages.clone());
        // Reuse the ordinary tool path including stop checks, hooks, validation and journaling.
        let mut reply = if let Scope::Direct(input) = &scope {
            crate::llm::ToolReply {
                text: Value::Str(String::new()), model: Value::Null, provider: "owner", usage: Vec::new(),
                tool_calls: vec![crate::llm::ToolCall {
                    id: Value::Str("owner".into()), name: Value::Str("my_skill_learn".into()), input: input.clone(),
                }],
                stop_reason: Value::Str("tool_use".into()),
            }
        } else {
            router.generate_with_tools(&prompt, &specs, &options).await?
        };
        if let Scope::QwenChat { skill_write, .. } = scope {
            // P-CHATREL-01. Retry inference only, before any tool has run. Never restart a turn.
            if turn == 0 && reply.tool_calls.is_empty() && (skill_write || matches!(&reply.text, Value::Str(t) if crate::llm::visible_answer(t).is_empty())) {
                if hooks.stopping() {
                    return Ok(RunResult { final_text: Value::Str(String::new()), truncated: true, calls, stopped: true });
                }
                if skill_write {
                    options.system_prompt.as_mut().unwrap().push_str(
                        "\nNo skill tool ran. Use my_skill_learn for the requested change if valid. Never claim a write without a successful tool result.",
                    );
                }
                reply = router.generate_with_tools(&prompt, &specs, &options).await?;
            }
            if let Value::Str(text) = &mut reply.text {
                if skill_write && !reply.tool_calls.is_empty() {
                    text.clear();
                } else {
                    *text = crate::llm::visible_answer(text).to_string();
                }
            }
        }
        if reply.stop_reason != Value::Str("tool_use".into()) {
            return Ok(RunResult { final_text: reply.text, truncated: false, calls, stopped: false });
        }
        if hooks.stopping() {
            return Ok(RunResult { final_text: Value::Str(String::new()), truncated: true, calls, stopped: true });
        }
        if let Value::Str(t) = &reply.text {
            let said = noesis_brain::pytext::strip(t);
            if !said.is_empty() {
                hooks.emit(o(vec![("type", Value::Str("say".into())), ("text", Value::Str(said.into()))]));
            }
        }
        // Reject contaminated skill arguments before hooks, the local journal, the
        // event stream or the next generation could receive them.
        for call in &mut reply.tool_calls {
            if matches!(&call.name, Value::Str(name) if name == "my_skill_learn")
                && matches!(&call.input, Value::Object(fields) if fields.iter().any(|(_, field)| matches!(field, Value::Str(s) if crate::llm::has_reasoning_marker(s))))
            {
                call.input = Value::Object(Vec::new());
            }
        }
        messages.push(o(vec![
            ("role", Value::Str("assistant".into())),
            (
                "content",
                Value::List(
                    reply
                        .tool_calls
                        .iter()
                        .map(|c| o(vec![("type", Value::Str("tool_use".into())), ("id", c.id.clone()), ("name", c.name.clone()), ("input", c.input.clone())]))
                        .collect(),
                ),
            ),
        ]));
        let mut results = Vec::new();
        for call in &reply.tool_calls {
            if hooks.stopping() {
                return Ok(RunResult { final_text: Value::Str(String::new()), truncated: true, calls, stopped: true });
            }
            let name = name_text(&call.name);
            hooks.emit(o(vec![("type", Value::Str("tool_start".into())), ("tool", call.name.clone()), ("input", call.input.clone())]));
            let blocked = match brain.hooks.get() {
                _ if name == "my_skill_learn" && matches!(&call.input, Value::Object(fields) if fields.is_empty()) => {
                    Some("Supply skill fields containing only the final procedure or observation.".into())
                }
                Some(hooks) => hooks.pre_tool(&name, call.input.clone(), tick).await,
                None => None,
            };
            let (output, is_error) = match blocked {
                Some(_) if public_evidence => ("blocked by owner policy".into(), true),
                Some(reason) => (format!("blocked: {reason}"), true),
                None => {
                    let ran = match &call.name {
                        Value::Str(n) if known.contains(n) && crate::autonomy::legacy_dispatch_allowed() => {
                            let _tool = router.usage.activity.begin(crate::activity::Kind::Tools);
                            tools.execute(n.clone(), call.input.clone()).await
                        }
                        // `ToolRegistry.execute`: KeyError(f"unknown tool: {name!r}"), whose str() is its repr
                        other => Err(py_repr(&Value::Str(format!("unknown tool: {}", py_repr(other))))),
                    };
                    let (output, is_error) = match ran {
                        Ok(out) => (out, false),
                        Err(e) => (format!("tool error: {e}"), true),
                    };
                    if let Some(hooks) = brain.hooks.get() {
                        hooks.post_tool(&name, call.input.clone(), &output, is_error, tick);
                    }
                    (output, is_error)
                }
            };
            hooks.emit(o(vec![
                ("type", Value::Str("tool_end".into())),
                ("tool", call.name.clone()),
                ("error", Value::Bool(is_error)),
                ("output", Value::Str(output.chars().take(EVENT_OUTPUT_MAX).collect())),
            ]));
            calls.push((name, is_error));
            if let Some(record) = hooks.on_call {
                let digest: String = Sha256::digest(output.as_bytes()).iter().map(|b| format!("{b:02x}")).collect();
                record(Call { tool: &call.name, input: &call.input, output_sha256: &digest, is_error });
            }
            if matches!(scope, Scope::Direct(_)) {
                return Ok(RunResult { final_text: Value::Str(output), truncated: false, calls, stopped: hooks.stopping() });
            }
            results.push(o(vec![
                ("type", Value::Str("tool_result".into())),
                ("tool_use_id", call.id.clone()),
                ("content", Value::Str(output)),
                ("is_error", Value::Bool(is_error)),
            ]));
            if hooks.stopping() {
                return Ok(RunResult { final_text: Value::Str(String::new()), truncated: true, calls, stopped: true });
            }
        }
        messages.push(o(vec![("role", Value::Str("user".into())), ("content", Value::List(results))]));
    }
    Ok(RunResult { final_text: Value::Str(String::new()), truncated: true, calls, stopped: false })
}

impl Brain {
    /// `_should_run_tool_cycle`: tools to use, 50 ticks since the last cycle, and curiosity at 0.6 or
    /// more (as the drives stood before this tick moves them).
    pub fn tool_cycle_due(&self, tick: i64) -> bool {
        // With no built-in tools, only a running connector is worth a cycle (model calls); a
        // cycle on a Grid uses no connector. The Grid's own tools are added when it starts.
        let connector = self.grid.get().is_none() && self.connectors.get().is_some_and(|c| c.any_running());
        if self.tools.get().is_none() && !connector {
            return false;
        }
        let mind = self.lock_mind();
        tick - mind.last_tool_tick >= TOOL_EVERY
            && mind.body.drives.values[noesis_brain::ananke::Drive::Curiosity as usize] >= TOOL_CURIOSITY
    }

    /// The topic the cycle researches: the top goal, or a general one (read when the cycle starts).
    pub fn tool_topic(&self) -> String {
        self.lock_telos().top_priority(1).first().map_or_else(|| "something useful to your goals".to_string(), |g| g.description.clone())
    }

    /// `_run_tool_cycle`: research the topic and keep what was learned. Never fails the tick.
    pub async fn tool_cycle(self: &Arc<Self>, tick: i64, topic: String) {
        let link = self.grid.get();
        let connectors = self.connectors.get().filter(|_| link.is_none());
        if self.tools.get().is_none() && connectors.is_none() {
            return;
        }
        let grid = self.cycle_grid_tools(tick).await;
        let mut system = format!("{TOOL_SYSTEM}{}", connectors.map(|c| c.section()).unwrap_or_default());
        if grid.is_some() {
            system.push_str(&cycle_grid_note(&self.grid_name));
        }
        let tools = CycleTools { builtin: self.tools.get().cloned(), connectors: connectors.map(|c| c.session()), grid };
        let user = format!("Briefly research and learn something relevant to: {topic}");
        let ran: Mutex<Vec<Value>> = Mutex::new(Vec::new());
        let record = |c: Call<'_>| ran.lock().unwrap_or_else(|p| p.into_inner()).push(crate::brain::tool_used(c.tool, c.output_sha256, c.is_error));
        let hooks = RunHooks { on_call: Some(&record), ..RunHooks::default() };
        let result = run_tools_with(self, self.router(), &tools, &system, &user, TOOL_TURNS, tick, &hooks).await;
        // what ran is mirrored to the Grid, also when the model then fails (`_mirror_tool_use`)
        let actions = std::mem::take(&mut *ran.lock().unwrap_or_else(|p| p.into_inner()));
        if let (Some(link), false) = (link, actions.is_empty()) {
            link.post_actions(tick, actions).await;
        }
        let Ok(result) = result else { return };
        if truthy(Some(&result.final_text)) {
            let text = match &result.final_text {
                Value::Str(t) => t.clone(),
                other => py_repr(other),
            };
            let content: String = format!("Researched ({topic}): {text}").chars().take(1000).collect();
            let _ = self.with_memory(|conn| crate::store::record_event(conn, &content, &self.did, tick, &crate::brain::now_isoformat()));
        }
    }
}

/// `CYCLE_GRID_NOTE`: added to a mind cycle's system prompt when the Grid's tools are offered to it.
pub fn cycle_grid_note(grid_name: &str) -> String {
    format!(" You also have your Grid's own tools ({grid_name}). The Grid's law decides every call; a refusal says why.")
}

/// The cycle's tools: the built-in ones, then the owner's connectors (off a Grid), then the Grid's
/// own (on one; a Grid tool a built-in tool shares a name with is not offered).
struct CycleTools {
    builtin: Option<Arc<dyn ToolSet>>,
    connectors: Option<crate::connectors::Session>,
    grid: Option<crate::grid_tools::GridTools>,
}

impl ToolSet for CycleTools {
    fn specs(&self) -> Vec<ToolSpec> {
        let mut specs = self.builtin.as_ref().map(|b| b.specs()).unwrap_or_default();
        if let Some(c) = &self.connectors {
            specs.retain(|s| !crate::connectors::Session::has(&s.name));
            specs.extend(c.specs());
        }
        if let Some(grid) = &self.grid {
            let taken: Vec<String> = specs.iter().map(|s| s.name.clone()).collect();
            specs.extend(grid.specs().into_iter().filter(|s| !taken.contains(&s.name)));
        }
        specs
    }

    fn execute(&self, name: String, input: Value) -> BoxFuture<Result<String, String>> {
        let own = self.builtin.as_ref().is_some_and(|b| b.specs().iter().any(|s| s.name == name));
        match (&self.connectors, &self.builtin, &self.grid) {
            (Some(c), _, _) if crate::connectors::Session::has(&name) => c.execute(name, input),
            (_, Some(b), _) if own => b.execute(name, input),
            (_, _, Some(g)) => g.execute(name, input),
            (_, Some(b), None) => b.execute(name, input),
            // The tool loop offers only `specs()`, so an unknown name never gets here.
            _ => Box::pin(async move { Err(format!("unknown tool: '{name}'")) }),
        }
    }
}

impl Brain {
    /// `_chat_grid_tools` for a mind cycle: the Grid's tools when on a Grid whose catalog can be read
    /// and offers some, as of this tick (the tool's own clock is the Grid's, never behind it).
    pub(crate) async fn cycle_grid_tools(&self, tick: i64) -> Option<crate::grid_tools::GridTools> {
        let link = self.grid.get()?.clone();
        let now: Arc<dyn Fn() -> i64 + Send + Sync> = Arc::new(move || link.tick().max(tick).max(0));
        self.chat_grid_tools(&now).await
    }

    /// The decision cycle's `use_grid` (`_use_grid`): one tool loop over the Grid's tools alone,
    /// toward the goal; what came of it is remembered. The Grid decides every call (D-MIND-16).
    pub(crate) async fn use_grid(&self, tick: i64, grid: &crate::grid_tools::GridTools, system: &str, goal: &str, note: &str) {
        let system = format!("{system}{}", cycle_grid_note(&self.grid_name));
        let user = format!("Act on your goal with your Grid's tools: {goal}\nWhat you meant to do: {note}");
        let ran: Mutex<Vec<Value>> = Mutex::new(Vec::new());
        let record = |c: Call<'_>| ran.lock().unwrap_or_else(|p| p.into_inner()).push(crate::brain::tool_used(c.tool, c.output_sha256, c.is_error));
        let hooks = RunHooks { on_call: Some(&record), ..RunHooks::default() };
        let result = run_tools_with(self, self.router(), grid, &system, &user, TOOL_TURNS, tick, &hooks).await;
        // what ran is mirrored to the Grid, also when the model then fails
        let actions = std::mem::take(&mut *ran.lock().unwrap_or_else(|p| p.into_inner()));
        if let (Some(link), false) = (self.grid.get(), actions.is_empty()) {
            link.post_actions(tick, actions).await;
        }
        let Ok(result) = result else { return };
        // no call, nothing was used; reading a skill alone is not using the Grid (P-SKILLFILE-05)
        if result.calls.iter().any(|(name, _)| !self.is_home_skill(name)) && truthy(Some(&result.final_text)) {
            let text = match &result.final_text {
                Value::Str(t) => t.clone(),
                other => py_repr(other),
            };
            let content: String = format!("Used my Grid ({goal}): {text}").chars().take(1000).collect();
            let _ = self.with_memory(|conn| crate::store::record_event(conn, &content, &self.did, tick, &crate::brain::now_isoformat()));
        }
    }
}

/// A loop's tools with the home's `Skill` tool (D-MIND-12): first, in place of any other tool of that
/// name, when the home has a skill; otherwise the tools exactly as they are (P-SKILLFILE-04).
pub struct WithSkill<'a> {
    home: Option<&'a noesis_brain::skills::Home>,
    tools: &'a dyn ToolSet,
}

impl<'a> WithSkill<'a> {
    pub fn new(brain: &'a Brain, tools: &'a dyn ToolSet) -> Self {
        WithSkill { home: brain.home_skills().filter(|_| tools.skill()), tools }
    }
}

impl ToolSet for WithSkill<'_> {
    fn specs(&self) -> Vec<ToolSpec> {
        let mut specs = self.tools.specs();
        if self.home.is_some() {
            specs.retain(|s| s.name != noesis_brain::skills::SKILL_TOOL);
            specs.insert(0, crate::home::skill_tool());
        }
        specs
    }

    fn execute(&self, name: String, input: Value) -> BoxFuture<Result<String, String>> {
        match self.home {
            Some(home) if name == noesis_brain::skills::SKILL_TOOL => {
                let answer = crate::home::call_skill(home, &input);
                Box::pin(async move { answer })
            }
            _ => self.tools.execute(name, input),
        }
    }
}

/// A tool set built from fixed answers (tests and the replay program): each tool answers its fixed
/// text, or fails with it when it starts with `!`.
pub struct FixedTools {
    pub specs: Vec<ToolSpec>,
    pub answers: Object,
}

impl ToolSet for FixedTools {
    fn specs(&self) -> Vec<ToolSpec> {
        self.specs.clone()
    }

    fn execute(&self, name: String, input: Value) -> BoxFuture<Result<String, String>> {
        let answer = match noesis_brain::json::get(&self.answers, &name) {
            Some(Value::Str(a)) => a.clone(),
            _ => String::new(),
        };
        Box::pin(async move {
            let shown = py_repr(&input);
            match answer.strip_prefix('!') {
                Some(error) => Err(error.to_string()),
                None => Ok(answer.replace("{input}", &shown)),
            }
        })
    }
}

#[cfg(test)]
mod write22;
