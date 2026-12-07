//! MCP connectors (D-MIND-13), the pure half: `NOUS_HOME/mcp.json`, secrets, the gate, `ToolSearch`, the
//! JSON-RPC messages and reading a tool result. Running the server processes is `server/src/mcp.rs`.
//!
//! Spec: docs/superpowers/specs/2026-12-02-nous-mcp-design.md. Properties P-MCP-01…06.

use crate::json::{self, dumps_compact, Object, Value};

pub const PROTOCOL_VERSION: &str = "2025-06-18";
pub const SEARCH_LIMIT: usize = 5;
pub const RESULT_MAX: usize = 20000;
pub const INSTRUCTIONS_MAX: usize = 2000;
pub const BACKOFF_MAX: u64 = 300;
pub const SECRET_PREFIX: &str = "NOUS_SECRET_";
pub const TOOL_SEARCH: &str = "ToolSearch";
/// What a model server takes as a tool (P-CONNRUN-04).
pub const NAME_MAX: usize = 64;
pub const DESCRIPTION_MAX: usize = 2000;
pub const SCHEMA_MAX: usize = 8000;

#[derive(Debug, Clone, PartialEq)]
pub struct Server {
    pub name: String,
    pub command: String,
    pub args: Vec<String>,
    /// The server's environment, secrets already filled in. Only what its own `env` names.
    pub env: Vec<(String, String)>,
    /// Glob patterns of tools it may call; empty = all.
    pub allow: Vec<String>,
    pub instructions: bool,
}

/// A server name: `[a-z0-9][a-z0-9-]{0,31}`.
pub fn valid_name(name: &str) -> bool {
    let b = name.as_bytes();
    !b.is_empty() && b.len() <= 32 && (b[0].is_ascii_lowercase() || b[0].is_ascii_digit())
        && b.iter().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || *c == b'-')
}

/// Fill `${NOUS_SECRET_<NAME>}` references (P-MCP-05). Any other `${…}`, or a secret that is not set, makes the
/// value invalid (None). Text without `${` is kept as written.
pub fn fill_secrets(value: &str, secret: &dyn Fn(&str) -> Option<String>) -> Option<String> {
    let mut out = String::new();
    let mut rest = value;
    while let Some(i) = rest.find("${") {
        out.push_str(&rest[..i]);
        let after = &rest[i + 2..];
        let end = after.find('}')?;
        let name = &after[..end];
        let suffix = name.strip_prefix(SECRET_PREFIX)?;
        if suffix.is_empty() || !suffix.bytes().all(|c| c.is_ascii_uppercase() || c.is_ascii_digit() || c == b'_') {
            return None;
        }
        out.push_str(&secret(name)?);
        rest = &after[end + 1..];
    }
    out.push_str(rest);
    Some(out)
}

fn strings(v: Option<&Value>) -> Option<Vec<String>> {
    match v {
        None => Some(Vec::new()),
        Some(Value::List(items)) => items.iter().map(|i| match i {
            Value::Str(s) => Some(s.clone()),
            _ => None,
        }).collect(),
        _ => None,
    }
}

/// An `mcp.json` entry is on unless it has a `disabled` other than `false`.
pub fn switched_on(entry: &json::Object) -> bool {
    matches!(json::get(entry, "disabled"), None | Some(Value::Bool(false)))
}

fn server(name: &str, raw: &Value, secret: &dyn Fn(&str) -> Option<String>) -> Option<Server> {
    if !valid_name(name) {
        return None;
    }
    let Value::Object(o) = raw else { return None };
    // P-CONNSET-02: a connector the owner switched off never starts (only `false` or no key is on).
    if !switched_on(o) {
        return None;
    }
    let command = match json::get(o, "command") {
        Some(Value::Str(s)) if !s.trim().is_empty() => s.clone(),
        _ => return None,
    };
    let args = strings(json::get(o, "args"))?;
    let env = match json::get(o, "env") {
        None => Vec::new(),
        Some(Value::Object(e)) => e.iter().map(|(k, v)| match v {
            Value::Str(s) => fill_secrets(s, secret).map(|f| (k.clone(), f)),
            _ => None,
        }).collect::<Option<Vec<_>>>()?,
        _ => return None,
    };
    let allow = strings(json::get(o, "allow"))?;
    let instructions = match json::get(o, "instructions") {
        None => true,
        Some(Value::Bool(b)) => *b,
        _ => return None,
    };
    Some(Server { name: name.to_string(), command, args, env, allow, instructions })
}

/// `mcp.json`: the valid servers, by name. An invalid entry is skipped alone; a file that is not
/// `{"mcpServers": {…}}` gives none (P-MCP-01).
pub fn parse(text: &str, secret: &dyn Fn(&str) -> Option<String>) -> Vec<Server> {
    let Some(Value::Object(top)) = json::parse(text) else { return Vec::new() };
    let Some(Value::Object(servers)) = json::get(&top, "mcpServers") else { return Vec::new() };
    let mut out: Vec<Server> = servers.iter().filter_map(|(n, raw)| server(n, raw, secret)).collect();
    out.sort_by(|a, b| a.name.cmp(&b.name));
    out
}

/// `*` and `?` globs, whole name.
pub fn glob(pattern: &str, name: &str) -> bool {
    fn go(p: &[char], n: &[char]) -> bool {
        match (p.first(), n.first()) {
            (None, None) => true,
            (Some('*'), _) => go(&p[1..], n) || (!n.is_empty() && go(p, &n[1..])),
            (Some('?'), Some(_)) => go(&p[1..], &n[1..]),
            (Some(a), Some(b)) if a == b => go(&p[1..], &n[1..]),
            _ => false,
        }
    }
    let (p, n): (Vec<char>, Vec<char>) = (pattern.chars().collect(), name.chars().collect());
    go(&p, &n)
}

pub fn allowed(server: &Server, tool: &str) -> bool {
    server.allow.is_empty() || server.allow.iter().any(|p| glob(p, tool))
}

/// `mcp__<server>__<tool>`.
pub fn tool_name(server: &str, tool: &str) -> String {
    format!("mcp__{server}__{tool}")
}

pub fn split_tool_name(name: &str) -> Option<(&str, &str)> {
    let rest = name.strip_prefix("mcp__")?;
    let i = rest.find("__")?;
    let (s, t) = (&rest[..i], &rest[i + 2..]);
    (valid_name(s) && !t.is_empty()).then_some((s, t))
}

/// A tool a server offers.
#[derive(Debug, Clone, PartialEq)]
pub struct Tool {
    /// `mcp__<server>__<tool>`
    pub name: String,
    pub description: String,
    /// The input schema as JSON text.
    pub schema: String,
}

fn words(s: &str) -> Vec<String> {
    s.split(|c: char| !c.is_alphanumeric()).filter(|w| !w.is_empty()).map(|w| w.to_lowercase()).collect()
}

/// A found tool as the model may be offered it (P-CONNRUN-04), so that one connector cannot make the
/// model server refuse a whole turn: None when its name is not `[A-Za-z0-9_-]{1,64}`; the description
/// is capped; a schema that is not an object schema, or is over 8,000 bytes, becomes `{"type":"object"}`.
pub fn offered(tool: &Tool) -> Option<(String, String, Value)> {
    let name = &tool.name;
    if name.is_empty() || name.len() > NAME_MAX || !name.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'_' || c == b'-') {
        return None;
    }
    let any = || Value::Object(vec![("type".into(), Value::Str("object".into()))]);
    let schema = match (tool.schema.len() <= SCHEMA_MAX).then(|| json::parse(&tool.schema)).flatten() {
        Some(Value::Object(o)) if json::get(&o, "type") == Some(&Value::Str("object".into())) => Value::Object(o),
        _ => any(),
    };
    Some((name.clone(), first(&tool.description, DESCRIPTION_MAX).to_string(), schema))
}

/// `ToolSearch`: up to 5 tools, most query words found in name + description first, then by name; a tool
/// with no query word in it is never returned.
pub fn search<'a>(tools: &'a [Tool], query: &str) -> Vec<&'a Tool> {
    let mut q = words(query);
    q.sort();
    q.dedup();
    let mut scored: Vec<(usize, &Tool)> = tools.iter().map(|t| {
        let hay = words(&format!("{} {}", t.name, t.description));
        (q.iter().filter(|w| hay.contains(w)).count(), t)
    }).filter(|(s, _)| *s > 0).collect();
    scored.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| a.1.name.cmp(&b.1.name)));
    scored.into_iter().take(SEARCH_LIMIT).map(|(_, t)| t).collect()
}

/// Why a call is refused, or None to send it (P-MCP-03, P-MCP-04).
pub fn gate(server_up: bool, found_by_search: bool, allowed: bool) -> Option<&'static str> {
    if !found_by_search {
        Some("find this tool with ToolSearch first")
    } else if !allowed {
        Some("your owner has not allowed this tool")
    } else if !server_up {
        Some("this connector is not running right now")
    } else {
        None
    }
}

/// The Brain package's own tools connector (`noesis_brain.connectors.tools_server`).
pub const BUILTIN_SERVER: &str = "noesis-tools";
/// How a line of its stderr starts when it is meant for the Brain's log.
pub const NOTE_PREFIX: &str = "[noesis-tools] ";
pub const NOTE_MAX: usize = 300;

/// What of a connector's stderr line the Brain writes into its log (P-TOOLNOTE-02): only a line of the
/// built-in tools connector that starts with `NOTE_PREFIX`, without control characters, at most
/// `NOTE_MAX` of them. Everything else a connector says stays unread (P-MCP-05).
pub fn stderr_note(server: &str, line: &str) -> Option<String> {
    if server != BUILTIN_SERVER {
        return None;
    }
    let rest = line.strip_prefix(NOTE_PREFIX)?;
    let clean: String = rest.chars().filter(|c| !c.is_control()).take(NOTE_MAX).collect();
    let clean = clean.trim();
    if clean.is_empty() { None } else { Some(format!("connector {BUILTIN_SERVER}: {clean}")) }
}

/// Seconds to wait before trying a down server again: 1, 2, 4 … capped at 300.
pub fn next_backoff(previous: u64) -> u64 {
    if previous == 0 { 1 } else { previous.saturating_mul(2).min(BACKOFF_MAX) }
}

fn request(id: i64, method: &str, params: Value) -> String {
    let msg = Value::Object(vec![
        ("jsonrpc".into(), Value::Str("2.0".into())),
        ("id".into(), Value::Int(id)),
        ("method".into(), Value::Str(method.into())),
        ("params".into(), params),
    ]);
    dumps_compact(&msg).unwrap_or_default()
}

pub fn initialize(id: i64) -> String {
    request(id, "initialize", Value::Object(vec![
        ("protocolVersion".into(), Value::Str(PROTOCOL_VERSION.into())),
        ("capabilities".into(), Value::Object(vec![])),
        ("clientInfo".into(), Value::Object(vec![
            ("name".into(), Value::Str("noesis-brain".into())),
            ("version".into(), Value::Str(env!("CARGO_PKG_VERSION").into())),
        ])),
    ]))
}

pub fn initialized() -> String {
    dumps_compact(&Value::Object(vec![
        ("jsonrpc".into(), Value::Str("2.0".into())),
        ("method".into(), Value::Str("notifications/initialized".into())),
    ])).unwrap_or_default()
}

pub fn list_tools(id: i64) -> String {
    request(id, "tools/list", Value::Object(vec![]))
}

pub fn call_tool(id: i64, tool: &str, arguments: Value) -> String {
    request(id, "tools/call", Value::Object(vec![
        ("name".into(), Value::Str(tool.into())),
        ("arguments".into(), arguments),
    ]))
}

/// The `result` of the reply to request `id`, or the error text. None: not that reply (keep reading).
pub fn reply_for(line: &str, id: i64) -> Option<Result<Value, String>> {
    let Value::Object(o) = json::parse(line)? else { return None };
    if json::get(&o, "id") != Some(&Value::Int(id)) {
        return None;
    }
    if let Some(Value::Object(e)) = json::get(&o, "error") {
        let msg = match json::get(e, "message") { Some(Value::Str(s)) => s.clone(), _ => "error".into() };
        return Some(Err(msg));
    }
    Some(json::get(&o, "result").cloned().ok_or_else(|| "no result".to_string()))
}

fn first(s: &str, n: usize) -> &str {
    s.char_indices().nth(n).map_or(s, |(i, _)| &s[..i])
}

/// The server's `instructions` from `initialize`, capped.
pub fn instructions(result: &Value) -> Option<String> {
    let Value::Object(o) = result else { return None };
    match json::get(o, "instructions") {
        Some(Value::Str(s)) if !s.trim().is_empty() => Some(first(s.trim(), INSTRUCTIONS_MAX).to_string()),
        _ => None,
    }
}

/// `tools/list` → the tools, named `mcp__<server>__<tool>`. Malformed entries are skipped.
pub fn tools(server: &str, result: &Value) -> Vec<Tool> {
    let Value::Object(o) = result else { return Vec::new() };
    let Some(Value::List(items)) = json::get(o, "tools") else { return Vec::new() };
    items.iter().filter_map(|t| {
        let Value::Object(t) = t else { return None };
        let Some(Value::Str(name)) = json::get(t, "name") else { return None };
        if name.is_empty() {
            return None;
        }
        let description = match json::get(t, "description") { Some(Value::Str(s)) => s.clone(), _ => String::new() };
        let schema = json::get(t, "inputSchema").and_then(dumps_compact).unwrap_or_else(|| "{\"type\":\"object\"}".into());
        Some(Tool { name: tool_name(server, name), description, schema })
    }).collect()
}

/// `tools/call` → the text the model sees: text blocks joined, other blocks noted, capped at 20,000 characters;
/// `Err` when the server marked it an error.
pub fn call_result(result: &Value) -> Result<String, String> {
    let Value::Object(o) = result else { return Err("the connector sent no result".into()) };
    let mut parts: Vec<String> = Vec::new();
    if let Some(Value::List(blocks)) = json::get(o, "content") {
        for b in blocks {
            let Value::Object(b) = b else { continue };
            match (json::get(b, "type"), json::get(b, "text")) {
                (Some(Value::Str(t)), Some(Value::Str(text))) if t == "text" => parts.push(text.clone()),
                (Some(Value::Str(t)), _) => parts.push(format!("[{t} omitted]")),
                _ => {}
            }
        }
    }
    let text = parts.join("\n");
    let text = if text.chars().count() > RESULT_MAX { format!("{}\n[… cut at 20,000 characters]", first(&text, RESULT_MAX)) } else { text };
    if json::get(o, "isError") == Some(&Value::Bool(true)) { Err(text) } else { Ok(text) }
}

/// What the prompt layer adds for the connectors: their instructions (P-MCP: after NOUS.md and skills).
pub fn prompt_section(instructions: &[(String, String)]) -> Option<String> {
    if instructions.is_empty() {
        return None;
    }
    let body: Vec<String> = instructions.iter().map(|(s, i)| format!("### {s}\n{i}")).collect();
    Some(format!("## Your connectors\nFind their tools with ToolSearch.\n\n{}", body.join("\n\n")))
}

/// The JSON object a journal line holds (no secrets, no raw input or output; P-MCP-05/06).
pub fn journal_line(at: f64, server: &str, tool: &str, phase: &str, input_sha: &str, outcome: Option<&str>,
                    output_sha: Option<&str>) -> String {
    let mut o: Object = vec![
        ("at".into(), Value::Float(at)),
        ("server".into(), Value::Str(server.into())),
        ("tool".into(), Value::Str(tool.into())),
        ("phase".into(), Value::Str(phase.into())),
        ("input_sha256".into(), Value::Str(input_sha.into())),
    ];
    if let Some(x) = outcome {
        o.push(("outcome".into(), Value::Str(x.into())));
    }
    if let Some(x) = output_sha {
        o.push(("output_sha256".into(), Value::Str(x.into())));
    }
    dumps_compact(&Value::Object(o)).unwrap_or_default()
}
