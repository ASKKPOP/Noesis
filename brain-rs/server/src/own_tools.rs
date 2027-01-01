//! The Nous's own-resource chat tools (D-MIND-16 step 04), as the Python Brain's
//! `noesis_brain.tools.own.build_own_tools` builds them: its state, recent memories, goals and
//! reminders, read and changed on the owner's machine only. Outputs are Python's canonical JSON
//! (`json.dumps(sort_keys=True, separators=(",", ":"), ensure_ascii=False)`); a refusal is Python's
//! ValueError text. Port piece P3b; fixture `brain/parity/fixtures/grid_chat.json`.
//!
//! On a Grid the chat also offers the Grid's tools ([`ChatTools`]): own tools first, then the
//! catalog's, a catalog name that an own tool already has left out (`ToolSets`). Off a Grid it
//! offers the own tools only. With connectors (`connectors.rs`), `ToolSearch` and what it found come last.

mod acquisition;
pub(crate) use acquisition::acquire;
mod revisions;

use std::sync::Arc;

use noesis_brain::json::{self, dumps_canonical, float_repr, Value};
use noesis_brain::telos::{GoalDomain, GoalStatus, GoalType};

use crate::brain::Brain;
use crate::hooks::BoxFuture;
use crate::llm::ToolSpec;
use crate::tool_loop::ToolSet;

pub const TEXT_MAX: usize = 500;
pub const MEMORY_MAX: i64 = 20;
/// `SEARCH_SCAN`: how many of the newest memories a search reads.
pub const SEARCH_SCAN: i64 = 2000;
/// The settings a chat may ask to change (the app applies them, after the owner's yes) and how each
/// is said; the answer that confirms, and the other one.
pub const SETTINGS: [(&str, &str); 5] =
    [("provider", "what I think with"), ("model", "my model"), ("join_grid", "joining the Grid"), ("connector_on", "a connector"), ("connector_off", "a connector")];
pub const SETTING_YES: &str = "Yes, change it";
pub const SETTING_NO: &str = "No";
/// A connector a chat may ask to add: its secret variable names and its field lengths and counts
/// (`CONNECTOR_NAME` is `noesis_brain::mcp::valid_name`).
pub const CONNECTOR_PACKAGE_MAX: usize = 100;
pub const CONNECTOR_COMMAND_MAX: usize = 200;
pub const CONNECTOR_ARGS_MAX: usize = 20;
pub const CONNECTOR_SECRETS_MAX: usize = 10;
pub const CONNECTOR_ALLOW_MAX: usize = 20;
pub const CONNECTOR_PATTERN_MAX: usize = 64;
const SEARCH_TRIM: [char; 12] = ['.', ',', ';', ':', '!', '?', '"', '\'', '(', ')', '[', ']'];
/// The skill library: its size, how many a list shows, and a skill's field lengths.
pub const SKILLS_MAX: i64 = 100;
pub const SKILL_LIST_MAX: i64 = 20;
pub const SKILL_NAME_MAX: usize = 64;
pub const SKILL_DESCRIPTION_MAX: usize = 200;
pub const SKILL_INSTRUCTIONS_MAX: usize = 1000;
/// `QUESTION_MAX`, `CHOICE_MAX`: the question to the owner and each of its answers.
pub const QUESTION_MAX: usize = 300;
pub const CHOICE_MAX: usize = 40;
/// `PLAN_MAX`, `STEP_MAX`, `STEP_STATES`: the step list.
pub const PLAN_MAX: usize = 10;
pub const STEP_MAX: usize = 80;
pub const STEP_STATES: [&str; 3] = ["todo", "doing", "done"];

/// `ask(question, choices)`: shows the question (a stream turn only).
pub type Ask = Arc<dyn Fn(String, Vec<String>) + Send + Sync>;
/// A change a chat asks the owner about; the app applies it after their yes.
#[derive(Debug, Clone, PartialEq)]
pub enum Change {
    /// `my_settings_set`: the setting and its value.
    Setting(String, String),
    /// `my_connector_add` / `my_connector_remove`: the `connector` event without its `"type"`, in its
    /// key order (`action, name, package, command, args, secrets, allow`, or `action, name`).
    Connector(json::Object),
}
/// `propose(change, question)`: asks the owner about a change (a stream turn only).
pub type Propose = Arc<dyn Fn(Change, String) + Send + Sync>;
/// `plan(steps)`: shows the step list, `[{"text", "state"}]` (a stream turn only).
pub type Plan = Arc<dyn Fn(Value) + Send + Sync>;

fn out(v: &Value) -> String {
    dumps_canonical(v, false)
}

fn obj(entries: Vec<(&str, Value)>) -> Value {
    Value::Object(entries.into_iter().map(|(k, v)| (k.to_string(), v)).collect())
}

fn schema(props: Vec<(&str, Value)>, required: &[&str]) -> Value {
    obj(vec![
        ("type", Value::Str("object".into())),
        ("properties", obj(props)),
        ("required", Value::List(required.iter().map(|r| Value::Str((*r).into())).collect())),
        ("additionalProperties", Value::Bool(false)),
    ])
}

/// `round(x, 3)` as Python writes it: the correctly rounded decimal, read back as a float.
fn round3(x: f64) -> Value {
    Value::Float(format!("{x:.3}").parse::<f64>().unwrap_or(x))
}

/// `_text`: a non-blank string of at most 500 characters, stripped.
fn text(raw: Option<&Value>) -> Result<String, String> {
    match raw {
        Some(Value::Str(s)) if !noesis_brain::pytext::strip(s).is_empty() => {
            if s.chars().count() > TEXT_MAX {
                Err(format!("text is longer than {TEXT_MAX} characters"))
            } else {
                Ok(noesis_brain::pytext::strip(s).to_string())
            }
        }
        _ => Err("text is required".into()),
    }
}

fn limit_of(raw: Option<&Value>) -> i64 {
    match raw {
        Some(Value::Int(n)) => (*n).clamp(1, MEMORY_MAX),
        _ => 10,
    }
}

/// `configured_connectors`: the names in `NOUS_HOME/mcp.json` that have a command, sorted, each with
/// whether the owner switched it off.
pub fn configured_connectors(home: Option<&std::path::Path>) -> Vec<(String, bool)> {
    let Some(text) = home.and_then(|h| std::fs::read_to_string(h.join("mcp.json")).ok()) else { return Vec::new() };
    let Some(Value::Object(top)) = json::parse(&text) else { return Vec::new() };
    let Some(Value::Object(servers)) = json::get(&top, "mcpServers") else { return Vec::new() };
    let mut names: Vec<(String, bool)> = servers
        .iter()
        .filter_map(|(name, s)| match s {
            Value::Object(o) if noesis_brain::mcp::valid_name(name)
                && matches!(json::get(o, "command"), Some(Value::Str(c)) if !noesis_brain::pytext::strip(c).is_empty()) =>
            {
                Some((name.clone(), !noesis_brain::mcp::switched_on(o)))
            }
            _ => None,
        })
        .collect();
    names.sort();
    names
}

/// `connector_names`: every key of `mcpServers` in `NOUS_HOME/mcp.json`, valid or not, sorted; none
/// without the file, without `mcpServers` being an object, or on any read error.
pub fn connector_names(home: Option<&std::path::Path>) -> Vec<String> {
    let Some(text) = home.and_then(|h| std::fs::read_to_string(h.join("mcp.json")).ok()) else { return Vec::new() };
    let Some(Value::Object(top)) = json::parse(&text) else { return Vec::new() };
    let Some(Value::Object(servers)) = json::get(&top, "mcpServers") else { return Vec::new() };
    let mut names: Vec<String> = servers.iter().map(|(name, _)| name.clone()).collect();
    names.sort();
    // a JSON object read twice keeps one key, as Python's dict does
    names.dedup();
    names
}

/// `SECRET_VARIABLE`: `[A-Z_][A-Z0-9_]{0,63}`.
fn secret_variable(v: &str) -> bool {
    let b = v.as_bytes();
    (1..=64).contains(&b.len()) && (b[0].is_ascii_uppercase() || b[0] == b'_') && b.iter().all(|c| c.is_ascii_uppercase() || c.is_ascii_digit() || *c == b'_')
}

/// Given: present and not `null`.
fn given(raw: Option<&Value>) -> Option<&Value> {
    raw.filter(|v| !matches!(v, Value::Null))
}

/// A list of at most `max` fields of at most `len` characters each, stripped, or `None`.
fn fields(raw: &Value, max: usize, len: usize) -> Option<Vec<String>> {
    match raw {
        Value::List(items) if items.len() <= max => items.iter().map(|i| field(Some(i), len)).collect(),
        _ => None,
    }
}

/// `my_connector_add`'s checks, in the spec's order: the change (the event's fields) and the question.
fn connector_add<'a>(get: impl Fn(&str) -> Option<&'a Value>, home: Option<&std::path::Path>) -> Result<(json::Object, String), String> {
    let name = match get("name") {
        Some(Value::Str(n)) if noesis_brain::mcp::valid_name(n) => n.clone(),
        _ => return Err("name must be 1-32 lowercase letters, digits or dashes, starting with a letter or digit".into()),
    };
    if connector_names(home).contains(&name) {
        return Err(format!("you already have a connector named {name}"));
    }
    let (package, command) = match (given(get("package")), given(get("command"))) {
        (Some(p), None) => (Some(field(Some(p), CONNECTOR_PACKAGE_MAX).ok_or_else(|| format!("package must be a non-blank text of at most {CONNECTOR_PACKAGE_MAX} characters"))?), None),
        (None, Some(c)) => (None, Some(field(Some(c), CONNECTOR_COMMAND_MAX).ok_or_else(|| format!("command must be a non-blank text of at most {CONNECTOR_COMMAND_MAX} characters"))?)),
        _ => return Err("give a Python package or a command, not both".into()),
    };
    let args = match given(get("args")) {
        None => Vec::new(),
        Some(_) if package.is_some() => return Err("args go with a command".into()),
        Some(a) => fields(a, CONNECTOR_ARGS_MAX, CONNECTOR_COMMAND_MAX).ok_or_else(|| format!("args must be at most {CONNECTOR_ARGS_MAX} texts of at most {CONNECTOR_COMMAND_MAX} characters"))?,
    };
    let secrets = match given(get("secrets")) {
        None => Vec::new(),
        Some(s) => {
            let bad = || format!("secrets must be at most {CONNECTOR_SECRETS_MAX} different variable names: capitals, digits and _ only, starting with a capital or _");
            let Value::List(items) = s else { return Err(bad()) };
            if items.len() > CONNECTOR_SECRETS_MAX {
                return Err(bad());
            }
            let mut names: Vec<String> = Vec::new();
            for i in items {
                match i {
                    Value::Str(v) if secret_variable(v) && !names.contains(v) => names.push(v.clone()),
                    _ => return Err(bad()),
                }
            }
            names
        }
    };
    let allow = match given(get("allow")) {
        None => Vec::new(),
        Some(a) => {
            let bad = || format!("allow must be at most {CONNECTOR_ALLOW_MAX} different tool-name patterns of at most {CONNECTOR_PATTERN_MAX} characters");
            let patterns = fields(a, CONNECTOR_ALLOW_MAX, CONNECTOR_PATTERN_MAX).ok_or_else(bad)?;
            let mut unique = patterns.clone();
            unique.sort();
            unique.dedup();
            if unique.len() != patterns.len() {
                return Err(bad());
            }
            patterns
        }
    };
    let run_said = match (&package, &command) {
        (Some(p), _) => format!("Python package {p}"),
        (None, c) => std::iter::once(format!("command {}", c.as_deref().unwrap_or_default())).chain(args.iter().cloned()).collect::<Vec<_>>().join(" "),
    };
    let secrets_said = match secrets.len() {
        0 => String::new(),
        1 => format!(" You type its secret in the app: {}.", secrets[0]),
        _ => format!(" You type its secrets in the app: {}.", secrets.join(", ")),
    };
    let allow_said = if allow.is_empty() { String::new() } else { format!(" It may use only these tools: {}.", allow.join(", ")) };
    let question = format!("Add the connector {name} ({run_said}) for me?{secrets_said}{allow_said} Your Brain restarts to apply it.");
    let texts = |v: Vec<String>| Value::List(v.into_iter().map(Value::Str).collect());
    let change = vec![
        ("action".into(), Value::Str("add".into())),
        ("name".into(), Value::Str(name)),
        ("package".into(), package.map_or(Value::Null, Value::Str)),
        ("command".into(), command.map_or(Value::Null, Value::Str)),
        ("args".into(), texts(args)),
        ("secrets".into(), texts(secrets)),
        ("allow".into(), texts(allow)),
    ];
    Ok((change, question))
}

/// A non-blank string of at most `max` characters, stripped.
fn field(raw: Option<&Value>, max: usize) -> Option<String> {
    match raw {
        Some(Value::Str(s)) if !noesis_brain::pytext::strip(s).is_empty() && s.chars().count() <= max => Some(noesis_brain::pytext::strip(s).to_string()),
        _ => None,
    }
}

/// `MODEL_NAME`: `[A-Za-z0-9][A-Za-z0-9._:/-]{0,99}`.
fn model_name(v: &str) -> bool {
    let b = v.as_bytes();
    (1..=100).contains(&b.len()) && b[0].is_ascii_alphanumeric() && b.iter().all(|c| c.is_ascii_alphanumeric() || b"._:/-".contains(c))
}

pub struct OwnTools {
    pub brain: Arc<Brain>,
    /// The tick the chat turn uses (`max(_last_tick_seen, 0)`): the Grid's tick on a Grid.
    pub tick: Arc<dyn Fn() -> i64 + Send + Sync>,
    /// With a chat stream, `ask_owner` is offered and shows its question through this.
    pub ask: Option<Ask>,
    /// With a chat stream, `plan_set` is offered and shows the step list through this.
    pub plan: Option<Plan>,
    /// With a chat stream, `my_settings_set` is offered and asks through this.
    pub propose: Option<Propose>,
}

impl OwnTools {
    fn factual(&self, content: &Value) -> bool {
        !(self.brain.desktop_model && self.brain.data_dir.is_some()
            && matches!(content, Value::Str(s) if crate::mind::is_draft(s)))
    }

    pub fn names() -> [&'static str; 11] {
        ["my_state", "memory_recent", "goals_list", "goal_add", "goal_drop", "reminder_set", "reminders_list", "memory_search", "my_skills", "my_skill_learn", "my_connectors"]
    }

    fn permits(&self, name: &str) -> bool {
        self.brain.allows_external_extensions() || !matches!(name, "my_connectors" | "my_connector_add" | "my_connector_remove")
    }

    /// Whether `name` is one of these tools (`ask_owner` and `plan_set` only on a stream).
    pub fn has(&self, name: &str) -> bool {
        self.permits(name) && (Self::names().contains(&name)
            || (self.ask.is_some() && name == "ask_owner")
            || (self.plan.is_some() && name == "plan_set")
            || (self.propose.is_some() && ["my_settings_set", "my_connector_add", "my_connector_remove"].contains(&name)))
    }

    fn run(&self, name: &str, input: &Value) -> Result<String, String> {
        if !self.permits(name) {
            return Err("External connectors are unavailable for this provider.".into());
        }
        let get = |k: &str| match input {
            Value::Object(o) => json::get(o, k),
            _ => None,
        };
        match name {
            "my_state" => {
                let state = self.brain.state().map_err(|e| e.0)?;
                let Value::Object(s) = state else { return Err("state".into()) };
                let keys = ["name", "archetype", "mood", "emotions", "active_goals", "location", "grid_name", "did"];
                Ok(out(&Value::Object(keys.iter().map(|k| (k.to_string(), json::get(&s, k).cloned().unwrap_or(Value::Null))).collect())))
            }
            "memory_recent" => {
                let limit = limit_of(get("limit"));
                let rows = self.brain.with_memory(|conn| crate::store::recent_memories(conn, limit)).map_err(|e| e.0)?;
                Ok(out(&Value::List(rows.iter().filter(|m| self.factual(&m.content)).map(|m| obj(vec![("tick", m.tick.clone()), ("content", m.content.clone())])).collect())))
            }
            "goals_list" => {
                let telos = self.brain.lock_telos();
                let rows = Value::List(
                    telos
                        .goals
                        .iter()
                        .enumerate()
                        .map(|(i, g)| {
                            obj(vec![
                                ("index", Value::Int(i as i64)),
                                ("id", Value::Str(g.id.clone())),
                                ("revision", Value::Int(g.revision as i64)),
                                ("description", Value::Str(g.description.clone())),
                                ("horizon", Value::Str(g.goal_type.as_str().into())),
                                ("status", Value::Str(g.status.as_str().into())),
                                ("priority", round3(g.priority)),
                                ("progress", round3(g.progress)),
                            ])
                        })
                        .collect(),
                );
                Ok(out(&if self.brain.data_dir.is_some() { obj(vec![("profile_revision",Value::Int(telos.revision as i64)),("goals",rows)]) } else { rows }))
            }
            "goal_add" => {
                let description = text(get("description"))?;
                let horizon = match get("horizon") {
                    None => GoalType::ShortTerm,
                    Some(Value::Str(h)) => GoalType::parse(h).ok_or("horizon must be short_term, medium_term or long_term")?,
                    Some(_) => return Err("horizon must be short_term, medium_term or long_term".into()),
                };
                let priority = match get("priority") {
                    None => 0.5,
                    Some(Value::Int(n)) if (0..=1).contains(n) => *n as f64,
                    Some(Value::Float(x)) if (0.0..=1.0).contains(x) => *x,
                    Some(_) => return Err("priority must be a number from 0 to 1".into()),
                };
                if self.brain.data_dir.is_some() {
                    let Some(Value::Str(request_id)) = get("request_id") else {return Err("invalid request ID".into());};
                    let Some(Value::Int(revision)) = get("expected_revision") else {return Err("invalid profile revision".into());};
                    let command=serde_json::json!({"did":self.brain.did,"request_id":request_id,"expected_revision":revision,"action":"add","description":description,"goal_type":horizon.as_str(),"priority":priority});
                    let mut telos=self.brain.lock_telos();
                    let value=crate::durable_telos::request_as(&self.brain.lock_ledger(),&self.brain.did,&mut telos,&command,"nous")?;
                    return json::parse(&value.to_string()).map(|receipt| out(&receipt)).ok_or("invalid Telos receipt".into());
                }
                let tick = (self.tick)().max(0);
                let goal = self.brain.change_telos(|telos| telos.add_goal(&description, horizon, priority, GoalDomain::General, tick).clone())?;
                Ok(out(&obj(vec![("added", Value::Str(goal.description.clone())), ("horizon", Value::Str(goal.goal_type.as_str().into()))])))
            }
            "goal_drop" => {
                if self.brain.data_dir.is_some() {
                    let Some(Value::Str(request_id))=get("request_id") else {return Err("invalid request ID".into());};
                    let Some(Value::Int(revision))=get("expected_revision") else {return Err("invalid profile revision".into());};
                    let Some(Value::Int(goal_revision))=get("expected_goal_revision") else {return Err("invalid goal revision".into());};
                    let Some(Value::Str(goal_id))=get("goal_id") else {return Err("invalid goal revision".into());};
                    let command=serde_json::json!({"did":self.brain.did,"request_id":request_id,"expected_revision":revision,"action":"dismiss","goal_id":goal_id,"expected_goal_revision":goal_revision});
                    let mut telos=self.brain.lock_telos();
                    let value=crate::durable_telos::request_as(&self.brain.lock_ledger(),&self.brain.did,&mut telos,&command,"nous")?;
                    return json::parse(&value.to_string()).map(|receipt| out(&receipt)).ok_or("invalid Telos receipt".into());
                }
                let index = match get("index") {
                    Some(Value::Int(n)) if *n >= 0 => *n as usize,
                    _ => return Err("index must be one shown by goals_list".into()),
                };
                let dropped = self.brain.change_telos(|telos| telos.goals.get_mut(index).map(|goal| {
                    goal.status = GoalStatus::Abandoned;
                    goal.description.clone()
                }))?.ok_or("index must be one shown by goals_list")?;
                Ok(out(&obj(vec![("dropped", Value::Str(dropped))])))
            }
            "reminder_set" => {
                let note = text(get("note"))?;
                let due = match get("due_tick") {
                    None | Some(Value::Null) => None,
                    Some(Value::Int(n)) => Some(*n),
                    Some(Value::Bool(b)) => Some(i64::from(*b)),
                    Some(Value::Float(x)) if x.is_finite() => Some(x.trunc() as i64),
                    Some(Value::Str(s)) => Some(noesis_brain::pyint::parse_int(s).ok_or_else(|| format!("invalid literal for int() with base 10: {}", noesis_brain::pytext::str_repr(s)))?),
                    Some(other) => return Err(format!("int() argument must be a string, a bytes-like object or a real number, not '{}'", py_type(other))),
                };
                // `schedule_reminder`: the note is stripped again; a reminder needs a tick (no condition here).
                let Some(due) = due else { return Ok(out(&obj(vec![("ok", Value::Bool(false)), ("error", Value::Str("no_trigger".into()))]))) };
                let mut mind = self.brain.lock_mind();
                mind.reminders.schedule(&note, Some(due));
                let id = mind.reminders.reminders.last().map(|r| r.id.clone()).unwrap_or_default();
                Ok(out(&obj(vec![("ok", Value::Bool(true)), ("id", Value::Str(id)), ("due_tick", Value::Int(due))])))
            }
            "reminders_list" => {
                let mind = self.brain.lock_mind();
                Ok(out(&Value::List(
                    mind.reminders
                        .pending()
                        .iter()
                        .map(|r| obj(vec![("id", Value::Str(r.id.clone())), ("note", Value::Str(r.note.clone())), ("due_tick", r.due_tick.map_or(Value::Null, Value::Int))]))
                        .collect(),
                )))
            }
            "memory_search" => {
                let query = text(get("query"))?;
                let limit = limit_of(get("limit")) as usize;
                let rows = self.brain.with_memory(|conn| crate::store::recent_memories(conn, SEARCH_SCAN)).map_err(|e| e.0)?;
                let query = query.to_lowercase();
                let words: std::collections::BTreeSet<&str> = noesis_brain::pytext::split_words(&query).map(|w| w.trim_matches(SEARCH_TRIM)).filter(|w| !w.is_empty()).collect();
                // how many of the query's words the memory holds, ignoring case
                let mut found: Vec<(usize, &crate::store::Memory)> = rows
                    .iter()
                    .filter(|m| self.factual(&m.content))
                    .filter_map(|m| {
                        let Value::Str(content) = &m.content else { return None };
                        let content = content.to_lowercase();
                        let score = words.iter().filter(|w| content.contains(**w)).count();
                        (score > 0).then_some((score, m))
                    })
                    .collect();
                // a stable sort: among equal scores the newer memory stays first
                found.sort_by_key(|f| std::cmp::Reverse(f.0));
                Ok(out(&Value::List(found.iter().take(limit).map(|(_, m)| obj(vec![("tick", m.tick.clone()), ("content", m.content.clone())])).collect())))
            }
            "my_skills" if get("history").is_some() || get("version").is_some() => {
                let Some(Value::Str(name)) = get("name") else { return Err("expected a skill name".into()) };
                let requested = match get("version") {
                    Some(Value::Int(v)) => Some(*v),
                    None if get("history") == Some(&Value::Bool(true)) => None,
                    _ => return Err("expected history=true or an integer version".into()),
                };
                self.brain.with_memory(|conn| revisions::read(conn, name, requested)).map_err(|e| e.to_string())
            }
            "my_skills" => match get("name") {
                None | Some(Value::Null) => {
                    let rows = self.brain.with_memory(|conn| crate::store::skills_list(conn, SKILL_LIST_MAX)).map_err(|e| e.0)?;
                    Ok(out(&Value::List(rows.into_iter().map(|(n, d, u)| obj(vec![("name", n), ("description", d), ("uses", u)])).collect())))
                }
                Some(name) => {
                    let found = match name {
                        Value::Str(n) => self.brain.with_memory(|conn| crate::store::skill_get(conn, n)).map_err(|e| e.0)?,
                        _ => None,
                    };
                    let (n, d, i) = found.ok_or("you have no skill with that name")?;
                    Ok(out(&obj(vec![("name", n), ("description", d), ("instructions", i)])))
                }
            },
            "my_skill_learn" => {
                let name = match get("name") {
                    Some(Value::Str(n))
                        if (1..=SKILL_NAME_MAX).contains(&n.len())
                            && n.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'_' || c == b'-')
                            && n.bytes().any(|c| c.is_ascii_alphanumeric()) => n.clone(),
                    _ => return Err("name must be 1-64 letters, digits, _ or -".into()),
                };
                match get("action") {
                    None => {}
                    Some(Value::Str(a)) if a == "create" => {}
                    Some(Value::Str(a)) if matches!(a.as_str(), "revise" | "restore" | "outcome") => {
                        if self.ask.is_none() {
                            return Err("skill updates require interactive chat".into());
                        }
                        return revisions::change(&self.brain, &name, input);
                    }
                    _ => return Err("use action create, revise, restore or outcome".into()),
                }
                let description = field(get("description"), SKILL_DESCRIPTION_MAX).ok_or_else(|| format!("description is required, at most {SKILL_DESCRIPTION_MAX} characters"))?;
                let instructions = field(get("instructions"), SKILL_INSTRUCTIONS_MAX).ok_or_else(|| format!("instructions are required, at most {SKILL_INSTRUCTIONS_MAX} characters"))?;
                revisions::check_text(&[&description, &instructions])?;
                // one lock: the checks and the insert see the same library
                self.brain.with_memory(|conn| {
                    if crate::store::skill_get(conn, &name).map_err(|e| e.0)?.is_some() {
                        return Err("you already have a skill with that name".to_string());
                    }
                    if crate::store::skill_count(conn).map_err(|e| e.0)? >= SKILLS_MAX {
                        return Err(format!("your skill library is full ({SKILLS_MAX})"));
                    }
                    crate::store::skill_add(conn, &name, &description, &instructions, &crate::brain::now_isoformat()).map_err(|e| e.0)
                })?;
                Ok(out(&obj(vec![("learned", Value::Str(name))])))
            }
            "my_connectors" => Ok(out(&self.brain.connector_status())),
            "ask_owner" if self.ask.is_some() => {
                let question = match get("question") {
                    Some(Value::Str(q)) if !noesis_brain::pytext::strip(q).is_empty() && q.chars().count() <= QUESTION_MAX => noesis_brain::pytext::strip(q).to_string(),
                    _ => return Err(format!("question is required, at most {QUESTION_MAX} characters")),
                };
                let bad = || format!("choices must be 2-4 different texts of at most {CHOICE_MAX} characters");
                let Some(Value::List(raw)) = get("choices") else { return Err(bad()) };
                if !(2..=4).contains(&raw.len()) {
                    return Err(bad());
                }
                let mut choices = Vec::new();
                for c in raw {
                    match c {
                        Value::Str(c) if !noesis_brain::pytext::strip(c).is_empty() && c.chars().count() <= CHOICE_MAX => choices.push(noesis_brain::pytext::strip(c).to_string()),
                        _ => return Err(bad()),
                    }
                }
                let mut unique = choices.clone();
                unique.sort();
                unique.dedup();
                if unique.len() != choices.len() {
                    return Err(bad());
                }
                (self.ask.as_ref().expect("checked"))(question, choices);
                Ok("Asked. Your human's answer comes in their next message; stop here.".into())
            }
            "plan_set" if self.plan.is_some() => {
                let bad = || format!("steps must be 1-{PLAN_MAX} items, each a text of at most {STEP_MAX} characters and a state: todo, doing or done");
                let Some(Value::List(raw)) = get("steps") else { return Err(bad()) };
                if !(1..=PLAN_MAX).contains(&raw.len()) {
                    return Err(bad());
                }
                let mut steps = Vec::new();
                for step in raw {
                    let Value::Object(s) = step else { return Err(bad()) };
                    let (Some(Value::Str(text)), Some(Value::Str(state))) = (json::get(s, "text"), json::get(s, "state")) else { return Err(bad()) };
                    let stripped = noesis_brain::pytext::strip(text);
                    if stripped.is_empty() || text.chars().count() > STEP_MAX || !STEP_STATES.contains(&state.as_str()) {
                        return Err(bad());
                    }
                    steps.push(obj(vec![("text", Value::Str(stripped.into())), ("state", Value::Str(state.clone()))]));
                }
                (self.plan.as_ref().expect("checked"))(Value::List(steps));
                Ok("Your step list is shown.".into())
            }
            "my_settings_set" if self.propose.is_some() => {
                let Some((setting, said)) = get("setting").and_then(|v| match v {
                    Value::Str(s) => SETTINGS.iter().find(|(n, _)| n == s).copied(),
                    _ => None,
                }) else { return Err("setting must be provider, model, join_grid, connector_on or connector_off".into()) };
                if let "connector_on" | "connector_off" = setting {
                    if !self.brain.allows_external_extensions() {
                        return Err("External connectors are unavailable for this provider.".into());
                    }
                    // P-CONNSET-01: only a connector the owner set up, and only to the other state. The
                    // Brain never writes mcp.json: the app does, after the owner's yes.
                    let on = setting == "connector_on";
                    let found = match get("value") {
                        Some(Value::Str(v)) => self.brain.connectors_configured().into_iter().find(|(n, off)| n == v && *off == on),
                        _ => None,
                    };
                    let Some((name, _)) = found else {
                        return Err(format!("value must be a connector that is {} now (see my_connectors)", if on { "off" } else { "on" }));
                    };
                    let question = format!("Turn {} the connector {name}? Your Brain restarts to apply it.", if on { "on" } else { "off" });
                    (self.propose.as_ref().expect("checked"))(Change::Setting(setting.into(), name), question);
                    return Ok("Asked. Your human's answer comes in their next message; stop here.".into());
                }
                if setting == "model" && !self.brain.allows_external_extensions() {
                    return Err("This provider uses its preset model.".into());
                }
                let allowed = match setting {
                    "provider" => Some(["ollama", "claude"]),
                    "join_grid" => Some(["on", "off"]),
                    _ => None,
                };
                let value = match (allowed, get("value")) {
                    (Some(a), Some(Value::Str(v))) if a.contains(&v.as_str()) => v.clone(),
                    (Some(a), _) => return Err(format!("value for {setting} must be {} or {}", a[0], a[1])),
                    (None, Some(Value::Str(v))) if model_name(v) => v.clone(),
                    (None, _) => return Err("value must be a model name of at most 100 characters".into()),
                };
                let question = format!("Change {said} to {value}? Your Brain restarts to apply it.");
                (self.propose.as_ref().expect("checked"))(Change::Setting(setting.into(), value), question);
                Ok("Asked. Your human's answer comes in their next message; stop here.".into())
            }
            "my_connector_add" if self.propose.is_some() => {
                let (change, question) = connector_add(get, self.brain.nous_home.get().map(|p| p.as_path()))?;
                (self.propose.as_ref().expect("checked"))(Change::Connector(change), question);
                Ok("Asked. Your human's answer comes in their next message; stop here.".into())
            }
            "my_connector_remove" if self.propose.is_some() => {
                let name = match get("name") {
                    Some(Value::Str(n)) if connector_names(self.brain.nous_home.get().map(|p| p.as_path())).contains(n) => n.clone(),
                    _ => return Err("you have no connector with that name".into()),
                };
                let question = format!("Remove my connector {name}? Its secrets go with it. Your Brain restarts to apply it.");
                (self.propose.as_ref().expect("checked"))(Change::Connector(vec![("action".into(), Value::Str("remove".into())), ("name".into(), Value::Str(name))]), question);
                Ok("Asked. Your human's answer comes in their next message; stop here.".into())
            }
            other => Err(format!("unknown tool: {other}")),
        }
    }
}

fn py_type(v: &Value) -> &'static str {
    match v {
        Value::List(_) => "list",
        Value::Object(_) => "dict",
        _ => "object",
    }
}

impl ToolSet for OwnTools {
    fn specs(&self) -> Vec<ToolSpec> {
        let none = || schema(vec![], &[]);
        let s = |t: &str| obj(vec![("type", Value::Str(t.into()))]);
        // Offer revision controls to interactive chats once a procedure exists.
        let revisions = self.ask.is_some() && self.brain.with_memory(|conn| crate::store::skill_count(conn).is_ok_and(|n| n > 0));
        vec![
            ToolSpec { name: "my_state".into(), description: "Your own state: name, mood, emotions, active goals, where you are and which Grid you live in.".into(), input_schema: none() },
            ToolSpec {
                name: "memory_recent".into(),
                description: "Your most recent memories, newest first.".into(),
                input_schema: schema(vec![("limit", obj(vec![("type", Value::Str("integer".into())), ("minimum", Value::Int(1)), ("maximum", Value::Int(MEMORY_MAX))]))], &[]),
            },
            ToolSpec { name: "goals_list".into(), description: "Your goals with stable IDs, revisions, horizon, status, priority and progress.".into(), input_schema: none() },
            ToolSpec {
                name: "goal_add".into(),
                description: "Add a goal agreed with your human. For durable goals use a unique request_id and expected_revision from goals_list.".into(),
                input_schema: schema(
                    vec![
                        ("description", obj(vec![("type", Value::Str("string".into())), ("maxLength", Value::Int(TEXT_MAX as i64))])),
                        ("horizon", obj(vec![("type", Value::Str("string".into())), ("enum", Value::List(["short_term", "medium_term", "long_term"].iter().map(|h| Value::Str((*h).into())).collect()))])),
                        ("priority", obj(vec![("type", Value::Str("number".into())), ("minimum", Value::Int(0)), ("maximum", Value::Int(1))])),
                        ("request_id", s("string")), ("expected_revision", obj(vec![("type",Value::Str("integer".into())),("minimum",Value::Int(0))])),
                    ],
                    &["description"],
                ),
            },
            ToolSpec { name: "goal_drop".into(), description: "Dismiss your goal using goal_id, expected_goal_revision and expected_revision from goals_list, plus a unique request_id. Index is for ephemeral profiles.".into(), input_schema: schema(vec![("index", obj(vec![("type", Value::Str("integer".into())), ("minimum", Value::Int(0))])), ("goal_id",s("string")), ("expected_goal_revision",obj(vec![("type",Value::Str("integer".into())),("minimum",Value::Int(1))])), ("expected_revision",obj(vec![("type",Value::Str("integer".into())),("minimum",Value::Int(0))])), ("request_id",s("string"))], &[]) },
            ToolSpec {
                name: "reminder_set".into(),
                description: "Set yourself a reminder; it fires at due_tick (a Grid tick) if given.".into(),
                input_schema: schema(
                    vec![
                        ("note", obj(vec![("type", Value::Str("string".into())), ("maxLength", Value::Int(TEXT_MAX as i64))])),
                        ("due_tick", obj(vec![("type", Value::Str("integer".into())), ("minimum", Value::Int(0))])),
                    ],
                    &["note"],
                ),
            },
            ToolSpec { name: "reminders_list".into(), description: "Your reminders that have not fired yet.".into(), input_schema: { let _ = s; none() } },
            ToolSpec {
                name: "memory_search".into(),
                description: "Find memories holding words of your query, best match first.".into(),
                input_schema: schema(
                    vec![
                        ("query", obj(vec![("type", Value::Str("string".into())), ("maxLength", Value::Int(TEXT_MAX as i64))])),
                        ("limit", obj(vec![("type", Value::Str("integer".into())), ("minimum", Value::Int(1)), ("maximum", Value::Int(MEMORY_MAX))])),
                    ],
                    &["query"],
                ),
            },
            if revisions {
                revisions::read_spec()
            } else {
                ToolSpec { name: "my_skills".into(), description: "The skills you have written down. With a name, that skill's instructions.".into(), input_schema: schema(vec![("name", s("string"))], &[]) }
            },
            if revisions {
                revisions::write_spec()
            } else {
                ToolSpec {
                    name: "my_skill_learn".into(),
                    description: "Write down a procedure of your own as a skill, to use again.".into(),
                    input_schema: schema(
                        vec![
                            ("name", obj(vec![("type", Value::Str("string".into())), ("maxLength", Value::Int(SKILL_NAME_MAX as i64))])),
                            ("description", obj(vec![("type", Value::Str("string".into())), ("maxLength", Value::Int(SKILL_DESCRIPTION_MAX as i64))])),
                            ("instructions", obj(vec![("type", Value::Str("string".into())), ("maxLength", Value::Int(SKILL_INSTRUCTIONS_MAX as i64))])),
                        ],
                        &["name", "description", "instructions"],
                    ),
                }
            },
            ToolSpec { name: "my_connectors".into(), description: "The connectors your human set up for you, and whether each is running.".into(), input_schema: none() },
        ]
        .into_iter()
        .chain(self.ask.is_some().then(|| ToolSpec {
            name: "ask_owner".into(),
            description: "Ask your human one short question when the choice is theirs to make, with 2-4 answers (your pick first). It ends your turn; their answer comes in their next message.".into(),
            input_schema: schema(
                vec![
                    ("question", obj(vec![("type", Value::Str("string".into())), ("maxLength", Value::Int(QUESTION_MAX as i64))])),
                    ("choices", obj(vec![("type", Value::Str("array".into())), ("minItems", Value::Int(2)), ("maxItems", Value::Int(4)), ("items", obj(vec![("type", Value::Str("string".into())), ("maxLength", Value::Int(CHOICE_MAX as i64))]))])),
                ],
                &["question", "choices"],
            ),
        }))
        .chain(self.plan.is_some().then(|| ToolSpec {
            name: "plan_set".into(),
            description: "Show your human the steps of a longer job and where you are. Send the whole list each time.".into(),
            input_schema: schema(
                vec![(
                    "steps",
                    obj(vec![
                        ("type", Value::Str("array".into())),
                        ("minItems", Value::Int(1)),
                        ("maxItems", Value::Int(PLAN_MAX as i64)),
                        (
                            "items",
                            schema(
                                vec![
                                    ("text", obj(vec![("type", Value::Str("string".into())), ("maxLength", Value::Int(STEP_MAX as i64))])),
                                    ("state", obj(vec![("type", Value::Str("string".into())), ("enum", Value::List(STEP_STATES.iter().map(|s| Value::Str((*s).into())).collect()))])),
                                ],
                                &["text", "state"],
                            ),
                        ),
                    ]),
                )],
                &["steps"],
            ),
        }))
        .chain(self.propose.is_some().then(|| ToolSpec {
            name: "my_settings_set".into(),
            description: if self.brain.allows_external_extensions() {
                "Ask your human to change one of your settings: provider (ollama or claude), model, join_grid (on or off), or connector_on / connector_off with the name of a connector my_connectors shows (to add or remove one, use my_connector_add / my_connector_remove). Nothing changes unless they say yes."
            } else {
                "Ask your human to switch to Ollama or Claude or change whether you join the Grid. Nothing changes unless they say yes."
            }.into(),
            input_schema: schema(
                vec![
                    ("setting", obj(vec![("type", Value::Str("string".into())), ("enum", Value::List(SETTINGS.iter().filter(|(n, _)| self.brain.allows_external_extensions() || matches!(*n, "provider" | "join_grid")).map(|(n, _)| Value::Str((*n).into())).collect()))])),
                    ("value", obj(vec![("type", Value::Str("string".into())), ("maxLength", Value::Int(100))])),
                ],
                &["setting", "value"],
            ),
        }))
        .chain(self.propose.is_some().then(|| {
            let text = |max: usize| obj(vec![("type", Value::Str("string".into())), ("maxLength", Value::Int(max as i64))]);
            let texts = |items: usize, max: usize| obj(vec![("type", Value::Str("array".into())), ("maxItems", Value::Int(items as i64)), ("items", text(max))]);
            [
                ToolSpec {
                    name: "my_connector_add".into(),
                    description: "Ask your human to add a connector to an outside service for you: a Python package run with the app's uv, or a command. Name the secrets it needs as variable names only; your human types their values in the app. Nothing changes unless they say yes.".into(),
                    input_schema: schema(
                        vec![
                            ("name", text(32)),
                            ("package", text(CONNECTOR_PACKAGE_MAX)),
                            ("command", text(CONNECTOR_COMMAND_MAX)),
                            ("args", texts(CONNECTOR_ARGS_MAX, CONNECTOR_COMMAND_MAX)),
                            ("secrets", texts(CONNECTOR_SECRETS_MAX, CONNECTOR_PATTERN_MAX)),
                            ("allow", texts(CONNECTOR_ALLOW_MAX, CONNECTOR_PATTERN_MAX)),
                        ],
                        &["name"],
                    ),
                },
                ToolSpec {
                    name: "my_connector_remove".into(),
                    description: "Ask your human to remove one of your connectors (by its name from my_connectors). Its secrets go with it. Nothing changes unless they say yes.".into(),
                    input_schema: schema(vec![("name", text(32))], &["name"]),
                },
            ]
        }).into_iter().flatten())
        .filter(|spec| self.permits(&spec.name))
        .collect()
    }

    fn execute(&self, name: String, input: Value) -> BoxFuture<Result<String, String>> {
        let result = self.run(&name, &input);
        Box::pin(async move { result })
    }
}

/// `ToolSets(own + research, grid)`: own tools first, then the built-in research tools (web search,
/// fetch, run code; owner 2026-12-06), then the Grid's, then the owner's connectors. A name is
/// offered once: own before connector before research before Grid. Off a Grid, or when its catalog
/// cannot be read, `grid` is `None` (owner 2026-12-04); without the research tools, `research` is.
pub struct ChatTools {
    pub own: OwnTools,
    /// The built-in research tools (`NOUS_TOOLS`), or none.
    pub research: Option<std::sync::Arc<dyn ToolSet>>,
    pub grid: Option<crate::grid_tools::GridTools>,
    /// The owner's connectors in this turn, or none.
    pub connectors: Option<crate::connectors::Session>,
}

/// The kind `/local/tools` and a chat turn's actions give a built-in research tool.
pub const RESEARCH_KIND: &str = "research";

impl ChatTools {
    fn connector_has(&self, name: &str) -> bool {
        self.connectors.is_some() && crate::connectors::Session::has(name)
    }

    fn research_has(&self, name: &str) -> bool {
        self.research.as_ref().is_some_and(|r| r.specs().iter().any(|s| s.name == name))
    }

    /// `own`, `connector`, `research`, or the Grid catalog's kind, in that order of precedence. An own
    /// tool shadows any other of its name, and the home's `Skill` tool (an own tool, D-MIND-12) shadows
    /// every other.
    pub fn kind(&self, name: &str) -> String {
        if self.own.brain.is_home_skill(name) || self.own.has(name) {
            "own".into()
        } else if self.connector_has(name) {
            "connector".into()
        } else if self.research_has(name) {
            RESEARCH_KIND.into()
        } else {
            self.grid.as_ref().and_then(|g| g.kind(name)).unwrap_or_default()
        }
    }
}

impl ToolSet for ChatTools {
    fn specs(&self) -> Vec<ToolSpec> {
        let own = self.own.specs();
        let mut taken: Vec<String> = own.iter().map(|s| s.name.clone()).collect();
        let research: Vec<ToolSpec> = self
            .research
            .as_ref()
            .map(|r| r.specs())
            .unwrap_or_default()
            .into_iter()
            .filter(|s| !taken.contains(&s.name) && !self.connector_has(&s.name))
            .collect();
        taken.extend(research.iter().map(|s| s.name.clone()));
        // A Grid tool by the name of an own, research or connector tool is not offered.
        let grid = self.grid.as_ref().map(|g| g.specs()).unwrap_or_default();
        let grid: Vec<ToolSpec> = grid.into_iter().filter(|s| !taken.contains(&s.name) && !self.connector_has(&s.name)).collect();
        // What a search finds comes last.
        let connectors = self.connectors.as_ref().map(|c| c.specs()).unwrap_or_default();
        own.into_iter().chain(research).chain(grid).chain(connectors).collect()
    }

    fn execute(&self, name: String, input: Value) -> BoxFuture<Result<String, String>> {
        if self.own.has(&name) {
            return self.own.execute(name, input);
        }
        if let Some(c) = &self.connectors {
            if crate::connectors::Session::has(&name) {
                return c.execute(name, input);
            }
        }
        if let Some(r) = &self.research {
            if self.research_has(&name) {
                return r.execute(name, input);
            }
        }
        match &self.grid {
            Some(grid) => grid.execute(name, input),
            // The tool loop offers only `specs()`, so an unknown name never gets here.
            None => Box::pin(async move { Err(format!("unknown tool: '{name}'")) }),
        }
    }
}

#[allow(dead_code)]
fn _float(x: f64) -> String {
    float_repr(x)
}
