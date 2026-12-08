//! Compaction of long context (D-MIND-15), the asking half: the Nous's own model writes the summary. The rules
//! are `noesis_brain::compact` (pure). Wired into the running Brain: the tool loop compacts its messages before
//! each model turn ([`compact_messages`], `tool_loop.rs`) and a chat compacts its history before its prompt is
//! built ([`compact_history`], `brain.rs`), whenever the router has a window (`NOUS_CONTEXT_TOKENS`, P-COMPACT-05…10).

use std::future::Future;
use std::time::Duration;

use noesis_brain::compact::{self, Turn};
use noesis_brain::json::{self, dumps_compact, Value};

use crate::chat::Role;
use crate::hooks::HookModel;
use crate::llm::{Options, Router, ToolSpec};

pub const SUMMARY_TIMEOUT: Duration = Duration::from_secs(120);
/// The summary call's temperature (as a hook's prompt).
pub const SUMMARY_TEMPERATURE: f64 = 0.3;

/// Where a conversation is cut, and the turn that replaces everything before `start`: the summary under its
/// heading, or the drop marker.
#[derive(Debug, Clone, PartialEq)]
pub struct Cut {
    pub start: usize,
    pub first: String,
}

/// The cut of `turns` when it is over 80 % of `budget` and a safe cut exists (P-COMPACT-01…03), asking `ask` for
/// the summary with a request of at most `room` estimated tokens (P-COMPACT-10). Never fails: a summary that errs,
/// is blank or does not come back within `timeout` gives the drop marker (P-COMPACT-04).
pub async fn cut_with<F, Fut>(turns: &[Turn], budget: usize, room: usize, timeout: Duration, ask: F) -> Option<Cut>
where
    F: FnOnce(String) -> Fut,
    Fut: Future<Output = Result<String, String>>,
{
    if !compact::due(turns, budget) {
        return None;
    }
    let start = compact::cut(turns, budget)?;
    let summary = match tokio::time::timeout(timeout, ask(compact::summary_request_within(&turns[..start], room))).await {
        Ok(Ok(s)) => Some(s),
        _ => None,
    };
    Some(Cut { start, first: compact::first_turn(start, summary.as_deref()) })
}

/// The conversation, compacted if it is over 80 % of `window` (P-COMPACT-01…04). Never fails: a summary that does
/// not come back in time, or comes back empty, drops the older turns instead.
pub async fn compact(model: Option<&dyn HookModel>, turns: Vec<Turn>, window: usize, timeout: Duration) -> Vec<Turn> {
    let ask = |prompt: String| async move {
        match model {
            Some(m) => m.ask(prompt).await,
            None => Err("no model".to_string()),
        }
    };
    match cut_with(&turns, window, usize::MAX, timeout, ask).await {
        Some(cut) => {
            let mut out = vec![Turn::text("user", &cut.first)];
            out.extend(turns[cut.start..].iter().cloned());
            out
        }
        None => turns,
    }
}

/// The summary, asked of the Nous's own model (P-COMPACT-10): `max_tokens` with room for the 2,000 tokens the
/// prompt asks for, at most half the window. The model's window is sent as on every request (P-COMPACT-06).
pub async fn summarise(router: &Router, prompt: String) -> Result<String, String> {
    let reply = compact::summary_reply_tokens(router.window().unwrap_or(usize::MAX));
    let options = Options { temperature: SUMMARY_TEMPERATURE, max_tokens: reply as i64, ..Options::default() };
    match router.generate(&prompt, &options).await {
        Ok(reply) => match reply.text {
            Value::Str(text) => Ok(text),
            _ => Err("the summary is not text".into()),
        },
        Err(_) => Err("the model failed".into()),
    }
}

/// The tool specs as the model reads them, for the budget (P-COMPACT-07): each name, description and schema.
pub fn specs_text(specs: &[ToolSpec]) -> String {
    specs.iter().map(|s| format!("{} {} {}", s.name, s.description, dumps_compact(&s.input_schema).unwrap_or_default())).collect::<Vec<_>>().join("\n")
}

fn text_of(v: &Value) -> String {
    match v {
        Value::Str(t) => t.clone(),
        other => dumps_compact(other).unwrap_or_default(),
    }
}

/// A tool loop's messages as turns, for the estimate and the cut: each message's text (its text blocks, each
/// call's name and input, each result's content) and the calls it opens and answers. A model numbers the calls of
/// each reply from `call_1` again (Ollama), so each id is made unique by its occurrence: the k-th use of an id
/// pairs with its k-th result (P-COMPACT-08).
pub fn turns_of(messages: &[Value]) -> Vec<Turn> {
    let mut used: Vec<(String, usize)> = Vec::new();
    let mut answered: Vec<(String, usize)> = Vec::new();
    let nth = |seen: &mut Vec<(String, usize)>, id: String| -> String {
        let n = match seen.iter_mut().find(|(i, _)| *i == id) {
            Some((_, n)) => {
                *n += 1;
                *n
            }
            None => {
                seen.push((id.clone(), 1));
                1
            }
        };
        format!("{id}#{n}")
    };
    messages
        .iter()
        .map(|m| {
            let Value::Object(m) = m else { return Turn::text("user", &text_of(m)) };
            let role = match json::get(m, "role") {
                Some(Value::Str(r)) => r.clone(),
                _ => "user".to_string(),
            };
            let mut turn = Turn::text(&role, "");
            let mut parts = Vec::new();
            match json::get(m, "content") {
                Some(Value::List(blocks)) => {
                    for b in blocks {
                        let Value::Object(b) = b else {
                            parts.push(text_of(b));
                            continue;
                        };
                        let field = |k: &str| json::get(b, k).map(text_of).unwrap_or_default();
                        match json::get(b, "type") {
                            Some(Value::Str(t)) if t == "tool_use" => {
                                parts.push(format!("{} {}", field("name"), field("input")));
                                turn.tool_uses.push(nth(&mut used, field("id")));
                            }
                            Some(Value::Str(t)) if t == "tool_result" => {
                                parts.push(field("content"));
                                turn.tool_results.push(nth(&mut answered, field("tool_use_id")));
                            }
                            _ => parts.push(field("text")),
                        }
                    }
                }
                Some(other) => parts.push(text_of(other)),
                None => {}
            }
            turn.text = parts.join("\n");
            turn
        })
        .collect()
}

/// P-COMPACT-08: a tool loop's messages before a model turn: the first (the task) kept as it is, the rest
/// compacted against `budget`; the messages kept are the same values, untouched; the summary (or drop marker) is
/// one user message after the task.
pub async fn compact_messages<F, Fut>(messages: Vec<Value>, budget: usize, room: usize, timeout: Duration, ask: F) -> Vec<Value>
where
    F: FnOnce(String) -> Fut,
    Fut: Future<Output = Result<String, String>>,
{
    let Some((task, rest)) = messages.split_first() else { return messages };
    let Some(cut) = cut_with(&turns_of(rest), budget, room, timeout, ask).await else { return messages };
    let summary = Value::Object(vec![("role".into(), Value::Str("user".into())), ("content".into(), Value::Str(cut.first))]);
    let mut out = vec![task.clone(), summary];
    out.extend(rest[cut.start..].iter().cloned());
    out
}

/// P-COMPACT-09: a chat's history, compacted against `budget`: the kept items are the newest, unchanged; the
/// older ones become one [`Role::Earlier`] line (the summary or the drop marker), which has no speaker.
pub async fn compact_history<F, Fut>(history: &[(Role, String)], budget: usize, room: usize, timeout: Duration, ask: F) -> Vec<(Role, String)>
where
    F: FnOnce(String) -> Fut,
    Fut: Future<Output = Result<String, String>>,
{
    let turns: Vec<Turn> = history.iter().map(|(role, said)| Turn::text(if *role == Role::Nous { "assistant" } else { "user" }, said)).collect();
    match cut_with(&turns, budget, room, timeout, ask).await {
        Some(cut) => std::iter::once((Role::Earlier, cut.first)).chain(history[cut.start..].iter().cloned()).collect(),
        None => history.to_vec(),
    }
}
