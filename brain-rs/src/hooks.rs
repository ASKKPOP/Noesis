//! A Nous's hooks (D-MIND-11), the pure half: what the Python Brain's `noesis_brain/hooks/` decides.
//!
//! Reading `hooks.json` (valid whole, or nothing — P-HOOKS-01), matching (P-HOOKS-06), the Tick schedule
//! (P-HOOKS-02/03), the PreToolUse decision (P-HOOKS-04), the JSON a command reads on stdin, and the memory a
//! hook leaves (P-HOOKS-05). Running commands and asking the model is I/O and lives in the server crate
//! (`server/src/hooks.rs`). Replayed against `brain/parity/fixtures/hooks.json`.
//!
//! Known difference: matchers are Rust `regex` patterns. A pattern only Python accepts (look-around,
//! back-references) makes the whole file invalid here, as any other bad matcher does.

use crate::json::{self, float_repr, write_string, Object, Value};
use crate::pytext;

pub const EVENTS: [&str; 7] =
    ["BrainStart", "Tick", "ChatReceived", "PreToolUse", "PostToolUse", "ReminderFired", "TaskCompleted"];
pub const DEFAULT_TIMEOUT: f64 = 30.0;
pub const MAX_TIMEOUT: f64 = 300.0;
pub const OUTPUT_MAX: usize = 4000;
pub const BLOCK_EXIT: i32 = 2;
pub const BLOCKED: &str = "blocked by a PreToolUse hook";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    Command,
    Prompt,
}

impl Kind {
    pub fn as_str(self) -> &'static str {
        match self {
            Kind::Command => "command",
            Kind::Prompt => "prompt",
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct Hook {
    pub kind: Kind,
    pub text: String,
    pub timeout: f64,
}

#[derive(Debug, Clone)]
pub struct Group {
    /// `None` matches everything (absent, `""` or `"*"`).
    pub matcher: Option<String>,
    regex: Option<regex::Regex>,
    /// Tick groups only; 1 elsewhere. A huge `every` from JSON saturates.
    pub every: i64,
    pub hooks: Vec<Hook>,
}

impl PartialEq for Group {
    fn eq(&self, other: &Self) -> bool {
        self.matcher == other.matcher && self.every == other.every && self.hooks == other.hooks
    }
}

impl Group {
    /// P-HOOKS-06: no matcher matches everything; otherwise the pattern is searched in the subject.
    pub fn matches(&self, subject: &str) -> bool {
        self.regex.as_ref().map_or(true, |r| r.is_match(subject))
    }
}

/// The hooks, by event, in the file's order.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Config {
    pub groups: Vec<(String, Vec<Group>)>,
}

impl Config {
    pub fn for_event(&self, event: &str) -> &[Group] {
        self.groups.iter().find(|(e, _)| e == event).map_or(&[], |(_, g)| g.as_slice())
    }

    pub fn is_empty(&self) -> bool {
        self.groups.iter().all(|(_, g)| g.is_empty())
    }
}

fn number(v: &Value) -> Option<f64> {
    match v {
        Value::Int(n) => Some(*n as f64),
        Value::BigInt(t) => t.parse::<f64>().ok(),
        Value::Float(x) => Some(*x),
        _ => None,
    }
}

fn hook(raw: &Value) -> Result<Hook, String> {
    let Value::Object(o) = raw else { return Err("a hook must be an object".into()) };
    let (kind, key) = match json::get(o, "type") {
        Some(Value::Str(s)) if s == "command" => (Kind::Command, "command"),
        Some(Value::Str(s)) if s == "prompt" => (Kind::Prompt, "prompt"),
        _ => return Err("unknown hook type".into()),
    };
    let text = match json::get(o, key) {
        Some(Value::Str(s)) if !pytext::strip(s).is_empty() => s.clone(),
        _ => return Err(format!("a {key} hook needs a non-empty {key}")),
    };
    let timeout = match json::get(o, "timeout") {
        None => DEFAULT_TIMEOUT,
        Some(v) => match number(v) {
            Some(t) if t > 0.0 && t <= MAX_TIMEOUT => t,
            _ => return Err("timeout must be a number of seconds in (0, 300]".into()),
        },
    };
    Ok(Hook { kind, text, timeout })
}

fn group(event: &str, raw: &Value) -> Result<Group, String> {
    let Value::Object(o) = raw else { return Err("a matcher group must be an object".into()) };
    let hooks = match json::get(o, "hooks") {
        Some(Value::List(items)) if !items.is_empty() => items.iter().map(hook).collect::<Result<Vec<_>, _>>()?,
        _ => return Err("a matcher group needs a non-empty 'hooks' list".into()),
    };
    let matcher = match json::get(o, "matcher") {
        None | Some(Value::Null) => None,
        Some(Value::Str(s)) if s.is_empty() || s == "*" => None,
        Some(Value::Str(s)) => Some(s.clone()),
        Some(_) => return Err("'matcher' must be text".into()),
    };
    let regex = match &matcher {
        Some(m) => Some(regex::Regex::new(m).map_err(|e| format!("bad matcher {m:?}: {e}"))?),
        None => None,
    };
    let every = match json::get(o, "every") {
        None => 1,
        Some(Value::Int(n)) if *n >= 1 => *n,
        Some(Value::BigInt(t)) if !t.starts_with('-') => i64::MAX,
        Some(_) => return Err("'every' must be a whole number of ticks, at least 1".into()),
    };
    if event != "Tick" && json::get(o, "every").is_some() {
        return Err("'every' is for Tick hooks only".into());
    }
    Ok(Group { matcher, regex, every, hooks })
}

/// `parse_hooks`: a whole hooks document, or why it is not one.
pub fn parse(doc: &Value) -> Result<Config, String> {
    let Value::Object(top) = doc else { return Err("hooks.json must be an object".into()) };
    let Some(Value::Object(events)) = json::get(top, "hooks") else {
        return Err("hooks.json must have a 'hooks' object".into());
    };
    let mut groups = Vec::new();
    for (event, raw_groups) in events {
        if !EVENTS.contains(&event.as_str()) {
            return Err(format!("unknown event {event:?}"));
        }
        let Value::List(items) = raw_groups else { return Err(format!("{event} must be a list")) };
        let parsed = items.iter().map(|g| group(event, g)).collect::<Result<Vec<_>, _>>()?;
        groups.push((event.clone(), parsed));
    }
    Ok(Config { groups })
}

/// `load_hooks` on a file's text: the hooks, or none at all (P-HOOKS-01).
pub fn load(text: &str) -> Config {
    json::parse(text).and_then(|doc| parse(&doc).ok()).unwrap_or_default()
}

/// `on_tick`'s rule for one Tick hook: due on its first tick, then once `every` ticks have passed.
pub fn due(last: Option<i64>, tick: i64, every: i64) -> bool {
    match last {
        None => true,
        Some(l) => tick.saturating_sub(l) >= every,
    }
}

/// The Tick schedule: the last tick each Tick hook started at, by (group, hook).
#[derive(Debug, Clone, Default)]
pub struct Schedule {
    last: Vec<((usize, usize), i64)>,
}

impl Schedule {
    pub fn last(&self, key: (usize, usize)) -> Option<i64> {
        self.last.iter().find(|(k, _)| *k == key).map(|(_, t)| *t)
    }

    /// `on_tick`: the hooks that start now. `busy` says which are still running (P-HOOKS-03: they are
    /// skipped and not counted as run).
    pub fn on_tick(&mut self, config: &Config, tick: i64, busy: impl Fn((usize, usize)) -> bool) -> Vec<(usize, usize)> {
        let mut starts = Vec::new();
        for (gi, g) in config.for_event("Tick").iter().enumerate() {
            for hi in 0..g.hooks.len() {
                let key = (gi, hi);
                if !due(self.last(key), tick, g.every) || busy(key) {
                    continue;
                }
                match self.last.iter_mut().find(|(k, _)| *k == key) {
                    Some(entry) => entry.1 = tick,
                    None => self.last.push((key, tick)),
                }
                starts.push(key);
            }
        }
        starts
    }
}

/// P-HOOKS-04, command hook: exit 2 blocks, with stderr (stripped) or the default as the reason.
pub fn decide_command(code: Option<i32>, stderr: &str) -> Option<String> {
    if code != Some(BLOCK_EXIT) {
        return None;
    }
    let reason = pytext::strip(stderr);
    Some(if reason.is_empty() { BLOCKED.to_string() } else { reason.to_string() })
}

/// P-HOOKS-04, prompt hook: blocks only on a JSON object (first `{` to last `}`) whose `ok` is `false`;
/// the reason is its text `reason`, or the default.
pub fn decide_prompt(reply: &str) -> Option<String> {
    let (start, end) = (reply.find('{')?, reply.rfind('}')?);
    if end < start {
        return None;
    }
    let Some(Value::Object(o)) = json::parse(&reply[start..=end]) else { return None };
    if json::get(&o, "ok") != Some(&Value::Bool(false)) {
        return None;
    }
    Some(match json::get(&o, "reason") {
        Some(Value::Str(s)) if !s.is_empty() => s.clone(),
        _ => BLOCKED.to_string(),
    })
}

fn write_unicode(value: &Value, out: &mut String) {
    match value {
        Value::Null => out.push_str("null"),
        Value::Bool(b) => out.push_str(if *b { "true" } else { "false" }),
        Value::Int(n) => out.push_str(&n.to_string()),
        Value::BigInt(t) => out.push_str(t),
        Value::Float(x) if x.is_nan() => out.push_str("NaN"),
        Value::Float(x) if x.is_infinite() => out.push_str(if *x > 0.0 { "Infinity" } else { "-Infinity" }),
        Value::Float(x) => out.push_str(&float_repr(*x)),
        Value::Str(s) => write_string(s, false, out),
        Value::List(items) => {
            out.push('[');
            for (n, item) in items.iter().enumerate() {
                if n > 0 {
                    out.push_str(", ");
                }
                write_unicode(item, out);
            }
            out.push(']');
        }
        Value::Object(o) => {
            out.push('{');
            for (n, (k, item)) in o.iter().enumerate() {
                if n > 0 {
                    out.push_str(", ");
                }
                write_string(k, false, out);
                out.push_str(": ");
                write_unicode(item, out);
            }
            out.push('}');
        }
    }
}

/// What a command hook reads on stdin: `json.dumps({"event", "nous", "tick", **fields}, ensure_ascii=False)`.
pub fn payload(event: &str, nous: &str, tick: i64, fields: &Object) -> String {
    let mut o: Object = vec![
        ("event".into(), Value::Str(event.into())),
        ("nous".into(), Value::Str(nous.into())),
        ("tick".into(), Value::Int(tick)),
    ];
    for (k, v) in fields {
        match o.iter_mut().find(|(key, _)| key == k) {
            Some(entry) => entry.1 = v.clone(),
            None => o.push((k.clone(), v.clone())),
        }
    }
    let mut out = String::new();
    write_unicode(&Value::Object(o), &mut out);
    out
}

/// The first `n` characters (code points), as Python slices a `str`.
fn first(s: &str, n: usize) -> &str {
    s.char_indices().nth(n).map_or(s, |(i, _)| &s[..i])
}

/// A command's output as the engine reads it: the first 4,000 characters.
pub fn cut_output(text: &str) -> &str {
    first(text, OUTPUT_MAX)
}

/// What a finished command hook leaves: its stdout, stripped, if it exited 0 and printed something.
pub fn command_text(code: Option<i32>, stdout: &str) -> Option<String> {
    if code != Some(0) {
        return None;
    }
    let text = pytext::strip(cut_output(stdout));
    (!text.is_empty()).then(|| text.to_string())
}

/// What a prompt hook leaves: the model's reply, stripped, first 4,000 characters.
pub fn prompt_text(reply: &str) -> Option<String> {
    let text = first(pytext::strip(reply), OUTPUT_MAX);
    (!text.is_empty()).then(|| text.to_string())
}

/// The memory a hook writes: `f"Hook {event}: {text}"[:4064]`.
pub fn memory(event: &str, text: &str) -> String {
    first(&format!("Hook {event}: {text}"), OUTPUT_MAX + 64).to_string()
}
