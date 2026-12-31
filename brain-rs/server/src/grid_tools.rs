//! The Nous API relay (D-MIND-16), as the Python Brain's `noesis_brain.tools.grid_catalog` runs it:
//! the Grid's catalog (`GET /api/v1/brain/catalog`) offered to the model as tools, each call one
//! HTTPS request made with the Nous's own Bearer token. What a tool does, and whether a call is
//! allowed, is the Grid's; a refusal comes back as `{"denied":true,"rule",…,"reason",…}`.
//!
//! `relay_request` and `read_answer` are pure and give what Python gives, byte for byte
//! (`brain/parity/fixtures/grid_relay.json`). [`GridTools`] takes the HTTP call as a
//! [`GridCaller`]; the running Brain builds one from the Grid link it holds once it has joined, for
//! chat turns and for the mind's cycles (`use_grid` and the research cycle).

use std::sync::Arc;

use noesis_brain::json::{self, dumps_canonical, float_repr, Object, Value};

use crate::hooks::BoxFuture;
use crate::llm::ToolSpec;
use crate::tool_loop::ToolSet;

pub const CATALOG_PATH: &str = "/api/v1/brain/catalog";
/// Longest tool output handed to the model, in characters (`OUTPUT_MAX`).
pub const OUTPUT_MAX: usize = 8000;
pub const CUT_NOTE: &str = "\n[cut: the answer was longer]";

/// One HTTP call: method, path, query pairs, JSON body (`None` for GET).
#[derive(Debug, Clone, PartialEq)]
pub struct Request {
    pub method: String,
    pub path: String,
    pub query: Vec<(String, String)>,
    pub body: Option<Value>,
}

fn canonical(v: &Value) -> String {
    dumps_canonical(v, false)
}

/// `_query_value`: a scalar as `str()` writes it, anything else as canonical JSON.
pub fn query_value(v: &Value) -> String {
    match v {
        Value::Bool(b) => (if *b { "true" } else { "false" }).to_string(),
        Value::Int(n) => n.to_string(),
        Value::BigInt(t) => t.clone(),
        Value::Float(x) => float_repr(*x),
        Value::Str(s) => s.clone(),
        other => canonical(other),
    }
}

/// `urllib.parse.quote(text, safe="")`: everything but letters, digits and `_.-~` is %XX (UTF-8).
pub fn quote(text: &str) -> String {
    let mut out = String::new();
    for b in text.bytes() {
        if b.is_ascii_alphanumeric() || b"_.-~".contains(&b) {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

fn str_field<'a>(tool: &'a Object, key: &str) -> Option<&'a str> {
    match json::get(tool, key) {
        Some(Value::Str(s)) => Some(s.as_str()),
        _ => None,
    }
}

/// Take a key out of the input, keeping the rest in order (`dict.pop`).
fn pop(rest: &mut Object, key: &str) -> Option<Value> {
    let at = rest.iter().position(|(k, _)| k == key)?;
    Some(rest.remove(at).1)
}

/// `relay_request(tool, tool_input, tick)`. `Err` is the ValueError's text.
pub fn relay_request(tool: &Object, input: &Value, tick: i64) -> Result<Request, String> {
    let method = str_field(tool, "method").unwrap_or("GET").to_uppercase();
    let mut rest: Object = match input {
        Value::Object(o) => o.clone(),
        _ => Object::new(),
    };
    let template = str_field(tool, "path").unwrap_or("");
    let mut path = String::new();
    let chars: Vec<char> = template.chars().collect();
    let mut i = 0;
    while i < chars.len() {
        let c = chars[i];
        let starts = c == ':' && chars.get(i + 1).is_some_and(|n| n.is_ascii_alphabetic() || *n == '_');
        if !starts {
            path.push(c);
            i += 1;
            continue;
        }
        let mut j = i + 1;
        while j < chars.len() && (chars[j].is_ascii_alphanumeric() || chars[j] == '_') {
            j += 1;
        }
        let name: String = chars[i + 1..j].iter().collect();
        match pop(&mut rest, &name) {
            None | Some(Value::Null) => return Err(format!("missing path parameter {name}")),
            Some(Value::Str(s)) if s.is_empty() => return Err(format!("missing path parameter {name}")),
            Some(v) => path.push_str(&quote(&query_value(&v))),
        }
        i = j;
    }
    let trusted_protocol = rest.iter().any(|(key,_)|matches!(key.as_str(),"comparison_cas"|"comparison_cas_version"|"movement_cas"|"movement_cas_version"|"market_cas"|"market_cas_version"|"finalization_cas"|"finalization_cas_version"|"civic_cas"|"civic_cas_version"|"preview_selection"|"expected_environment_sha256"|"expected_spec_sha256"|"expected_projection_sha256"|"expected_sale_sha256"|"expected_approval_sha256"|"receipt_operation_key"|"operation_key"));
    if let Some(wire) = json::get(tool, "wire_action").filter(|w| noesis_brain::pytext::truthy(Some(w))) {
        if trusted_protocol {return Err("trusted civic or weighted protocol fields are not catalog inputs".into());}
        let text_of = |v: Option<Value>| match v {
            None => String::new(),
            Some(Value::Str(s)) => s,
            Some(other) => query_value(&other),
        };
        let channel = text_of(pop(&mut rest, "channel"));
        let text = text_of(pop(&mut rest, "text"));
        let action = Value::Object(vec![
            ("action_type".into(), Value::Str(query_value(wire))),
            ("channel".into(), Value::Str(channel)),
            ("text".into(), Value::Str(text)),
            ("metadata".into(), Value::Object(rest)),
        ]);
        let body = Value::Object(vec![("tick".into(), Value::Int(tick.max(0))), ("actions".into(), Value::List(vec![action]))]);
        return Ok(Request { method, path, query: Vec::new(), body: Some(body) });
    }
    if path.starts_with("/api/v1/procurement/") && rest.iter().any(|(key, _)| matches!(key.as_str(),
        "procurement_cas" | "receipt_operation_key" | "procurement_cas_version" | "operation_key" | "expected_notice_sha256" | "expected_design_sha256" | "expected_returned_count")) {
        return Err("independent procurement projection is not a catalog tool input".into());
    }
    if (path == "/api/v1/works" || path.starts_with("/api/v1/works/")) && rest.iter().any(|(key, _)| matches!(key.as_str(),
        "work_cas" | "receipt_operation_key" | "work_cas_version" | "operation_key" | "expected_work_sha256")) {
        return Err("independent Work projection is not a catalog tool input".into());
    }
    if path.starts_with("/api/v1/library/") && rest.iter().any(|(key, _)| matches!(key.as_str(),
        "curation_cas" | "receipt_operation_key" | "curation_cas_version" | "operation_key" | "term_key" | "expected_entry_sha256" | "expected_related_sha256")) {
        return Err("independent library projection is not a catalog tool input".into());
    }
    if (path.starts_with("/api/v1/gov/session/") || path == "/api/v1/governance/proposals") && rest.iter().any(|(key,_)|matches!(key.as_str(),"hearing_cas"|"hearing_cas_version"|"operation_key"|"expected_hearing_sha256"|"session_id")) {
        return Err("independent hearing projection is not a catalog tool input".into());
    }
    if (path.starts_with("/api/v1/polis/bills") || path.starts_with("/api/v1/gov/bill/")) && rest.iter().any(|(key, _)| matches!(key.as_str(), "hearing_cas" | "polis_cas" | "polis_cas_version" | "receipt_operation_key" | "operation_key" | "expected_bill_sha256" | "draft_cas" | "draft_cas_version" | "expected_candidate_sha256")) {
        return Err("independent Polis projection is not a catalog tool input".into());
    }
    if path.starts_with("/api/v1/police/") && rest.iter().any(|(key, _)| matches!(key.as_str(),
        "police_cas" | "receipt_operation_key" | "police_cas_version" | "operation_key" | "expected_officer_law_id" | "expected_source_sha256")) {
        return Err("independent Police projection is not a catalog tool input".into());
    }
    if path == "/api/v1/gov/appeal" && rest.iter().any(|(key, _)| matches!(key.as_str(), "appeal_cas" | "appeal_cas_version" | "receipt_operation_key" | "operation_key" | "expected_sanction_sha256")) {
        return Err("independent appeal projection is not a catalog tool input".into());
    }
    if trusted_protocol {return Err("trusted civic or weighted protocol fields are not catalog inputs".into());}
    if method == "GET" {
        if path == "/api/v1/governance/proposals" && rest.iter().any(|(key, _)| key == "commit_self") {
            return Err("independent ballot view is not a catalog tool input".into());
        }
        let mut pairs: Vec<(String, String)> =
            rest.iter().filter(|(_, v)| !matches!(v, Value::Null)).map(|(k, v)| (k.clone(), query_value(v))).collect();
        pairs.sort_by(|a, b| a.0.cmp(&b.0));
        return Ok(Request { method, path, query: pairs, body: None });
    }
    Ok(Request { method, path, query: Vec::new(), body: Some(Value::Object(rest)) })
}

/// `read_answer(status, text, refusals)`: (output, is_error).
pub fn read_answer(status: i64, text: &str, refusals: &Value) -> (String, bool) {
    if (200..300).contains(&status) {
        if text.chars().count() > OUTPUT_MAX {
            let cut: String = text.chars().take(OUTPUT_MAX).collect();
            return (format!("{cut}{CUT_NOTE}"), false);
        }
        return (text.to_string(), false);
    }
    let body = if text.is_empty() { None } else { json::parse(text) };
    let body_obj = match &body {
        Some(Value::Object(o)) => Some(o),
        _ => None,
    };
    let code = body_obj.and_then(|o| match json::get(o, "error") {
        Some(Value::Str(s)) => Some(s.clone()),
        _ => None,
    });
    let known = match (&code, refusals) {
        (Some(c), Value::Object(r)) => json::get(r, c),
        _ => None,
    };
    let (rule, reason) = if let Some(Value::Object(k)) = known {
        (json::get(k, "rule").cloned().unwrap_or(Value::Null), json::get(k, "text").cloned().unwrap_or(Value::Null))
    } else {
        // `(body.get("reason") or body.get("message")) if isinstance(body, dict) else None`
        let detail = body_obj.and_then(|o| {
            let r = json::get(o, "reason");
            if noesis_brain::pytext::truthy(r) { r.cloned() } else { json::get(o, "message").cloned() }
        });
        let reason = match detail {
            Some(Value::Str(s)) if !s.is_empty() => s,
            _ => match &code {
                Some(c) if !c.is_empty() => c.clone(),
                _ => {
                    let head: String = text.chars().take(500).collect();
                    if head.is_empty() { format!("HTTP {status}") } else { head }
                }
            },
        };
        (Value::Null, Value::Str(reason))
    };
    let out = Value::Object(vec![
        ("denied".into(), Value::Bool(true)),
        ("status".into(), Value::Int(status)),
        ("error".into(), code.map_or(Value::Null, Value::Str)),
        ("rule".into(), rule),
        ("reason".into(), reason),
    ]);
    (canonical(&out), true)
}

/// Makes one HTTP call to the Grid with the Nous's own token: (status, body text). `Err` is a
/// transport failure.
pub trait GridCaller: Send + Sync {
    fn call(&self, request: Request) -> BoxFuture<Result<(i64, String), String>>;
}

/// The catalog's tools for one Nous.
pub struct GridTools {
    caller: Arc<dyn GridCaller>,
    tools: Vec<Object>,
    refusals: Value,
    tick: Arc<dyn Fn() -> i64 + Send + Sync>,
    /// Requests sent to the Grid through these tools.
    pub sent: Arc<std::sync::atomic::AtomicUsize>,
}

impl GridTools {
    /// From the catalog's JSON (what `GET /api/v1/brain/catalog` answers), without the acts Stage 0 closes.
    pub fn from_catalog(catalog: &Value, caller: Arc<dyn GridCaller>, tick: Arc<dyn Fn() -> i64 + Send + Sync>) -> GridTools {
        let (mut tools, mut refusals) = (Vec::new(), Value::Object(Object::new()));
        if let Value::Object(c) = catalog {
            if let Some(Value::List(list)) = json::get(c, "tools") {
                for t in list {
                    if let Value::Object(o) = t {
                        let field = |key: &str| str_field(o, key).unwrap_or_default();
                        let closed = crate::stage0_policy::refuses_tool(field("name"), str_field(o, "wire_action"), field("method"), field("path"));
                        if matches!(json::get(o, "name"), Some(Value::Str(_))) && !closed {
                            tools.push(o.clone());
                        }
                    }
                }
            }
            if let Some(r @ Value::Object(_)) = json::get(c, "refusals") {
                refusals = r.clone();
            }
        }
        GridTools { caller, tools, refusals, tick, sent: Arc::default() }
    }

    fn find(&self, name: &str) -> Option<&Object> {
        self.tools.iter().find(|t| str_field(t, "name") == Some(name))
    }

    pub fn kind(&self, name: &str) -> Option<String> {
        self.find(name).and_then(|t| str_field(t, "kind")).map(str::to_string)
    }
}

impl ToolSet for GridTools {
    fn specs(&self) -> Vec<ToolSpec> {
        self.tools
            .iter()
            .map(|t| ToolSpec {
                name: str_field(t, "name").unwrap_or("").to_string(),
                description: str_field(t, "description").unwrap_or("").to_string(),
                input_schema: json::get(t, "input_schema").cloned().unwrap_or_else(|| Value::Object(vec![("type".into(), Value::Str("object".into())), ("properties".into(), Value::Object(Object::new()))])),
            })
            .collect()
    }

    fn execute(&self, name: String, input: Value) -> BoxFuture<Result<String, String>> {
        let tool = self.find(&name).cloned();
        let (caller, refusals, tick) = (self.caller.clone(), self.refusals.clone(), (self.tick)());
        let sent = self.sent.clone();
        Box::pin(async move {
            let tool = tool.ok_or_else(|| format!("unknown tool: '{name}'"))?;
            let request = relay_request(&tool, &input, tick)?;
            sent.fetch_add(1, std::sync::atomic::Ordering::SeqCst); // from here on a request goes to the Grid
            let (status, text) = caller.call(request).await?;
            let (output, is_error) = read_answer(status, &text, &refusals);
            if is_error { Err(output) } else { Ok(output) }
        })
    }
}

/// A host-approved, exact goal-planner projection. Only the trusted planner constructs
/// these from authorized Grid records. The model receives only the ToolSet interface.
pub struct PlannerGrant {
    tool: Object,
    approved: Request,
}

impl PlannerGrant {
    pub fn from_approved(tool: Object, approved: Request) -> Option<Self> {
        let identity = serde_json::from_str(&canonical(&Value::Object(tool.clone()))).ok()?;
        let read = crate::stage0_policy::reviewed_read(&identity)
            && approved.method == "GET" && approved.body.is_none();
        let action = crate::stage0_policy::classify_catalog_action(&identity)
            == crate::stage0_policy::CatalogDisposition::AllowedCandidate;
        ((read || action) && crate::stage0_dispatch::valid_projection(&approved))
            .then_some(Self { tool, approved })
    }
    /// Bind the trusted CAS protocol extension to the already approved catalog route.
    pub(crate) fn with_protocol(self, request: Request) -> Option<Self> {
        (self.approved.method == request.method && self.approved.path == request.path
          && self.approved.query == request.query && crate::stage0_dispatch::valid_projection(&request))
            .then_some(Self { tool:self.tool, approved:request })
    }
    pub(crate) async fn send_exact(self, caller:&dyn GridCaller, current:impl FnOnce()->bool) -> Result<(i64,String),String> {
        if !current() {return Err("Goal planner request refused".into());}
        caller.call(self.approved).await
    }
}

/// The restricted goal-planner relay. No generic HTTP tool, independent workflow token,
/// origin label or implicit permission is accepted. Each approved projection can be used
/// once. Interactive/legacy callers use GridTools, without the acts `stage0_policy` closes, until the paired activation.
pub struct GoalGridTools {
    caller: Arc<dyn GridCaller>,
    grants: Arc<std::sync::Mutex<Vec<PlannerGrant>>>,
    current: Arc<dyn Fn() -> bool + Send + Sync>,
    tick: Arc<dyn Fn() -> i64 + Send + Sync>,
}

impl GoalGridTools {
    pub fn new(caller: Arc<dyn GridCaller>, grants: Vec<PlannerGrant>,
        current: Arc<dyn Fn() -> bool + Send + Sync>, tick: Arc<dyn Fn() -> i64 + Send + Sync>) -> Self {
        Self { caller, grants: Arc::new(std::sync::Mutex::new(grants)), current, tick }
    }
}

impl ToolSet for GoalGridTools {
    fn specs(&self) -> Vec<ToolSpec> {
        if !(self.current)() { return Vec::new(); }
        let Ok(grants) = self.grants.lock() else { return Vec::new(); };
        grants.iter().map(|grant| ToolSpec {
            name: str_field(&grant.tool, "name").unwrap_or("").to_owned(),
            description: str_field(&grant.tool, "description").unwrap_or("").to_owned(),
            input_schema: json::get(&grant.tool, "input_schema").cloned().unwrap_or(Value::Null),
        }).collect()
    }

    fn execute(&self, name: String, input: Value) -> BoxFuture<Result<String, String>> {
        let caller = self.caller.clone();
        let grants = self.grants.clone();
        let current = self.current.clone();
        let tick = self.tick.clone();
        Box::pin(async move {
            let request = {
                let mut list = grants.lock().map_err(|_| "Goal planner request refused")?;
                let mut matches = list.iter().enumerate()
                    .filter(|(_, grant)| str_field(&grant.tool, "name") == Some(name.as_str()));
                let (index, grant) = matches.next().ok_or("Goal planner request refused")?;
                if matches.next().is_some() || !current() { return Err("Goal planner request refused".into()); }
                let request = relay_request(&grant.tool, &input, tick())
                    .map_err(|_| "Goal planner request refused")?;
                if !crate::stage0_dispatch::same_projection(&grant.approved, &request) {
                    return Err("Goal planner request refused".into());
                }
                list.remove(index);
                request
            };
            if !current() { return Err("Goal planner request refused".into()); }
            let (status, text) = caller.call(request).await?;
            let (answer, denied) = read_answer(status, &text, &Value::Object(Vec::new()));
            if denied { Err(answer) } else { Ok(answer) }
        })
    }
}
