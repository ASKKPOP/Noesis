//! A Nous's team on disk (D-MIND-14): its helpers from `NOUS_HOME/agents/*.md`, its board kept in
//! `<BRAIN_DATA_DIR>/board.jsonl` (one entry per line, written and synced before an operation answers), and the
//! board's tools for a tool loop. The rules are `noesis_brain::board` and `noesis_brain::agents` (pure).
//!
//! The running Brain opens the team at start when `NOUS_HOME/agents/` has a valid helper (`main.rs`,
//! `Team::open_with_helpers`) and the owner's chat turn uses it (`helpers.rs`): `Team::tools_for(member)`,
//! `Team::call(member, tool, input)`, `Team::view()`, `Team::helpers()`.

use std::io::Write;
use std::path::{Path, PathBuf};

use noesis_brain::agents::{self, Agent};
use noesis_brain::board::{Board, Entry, Kind, Member};
use noesis_brain::json::{self, dumps_compact, Value};

/// The board's tools: (name, description, JSON input schema, lead only).
pub const TOOLS: [(&str, &str, &str, bool); 7] = [
    ("team_board_read", "Read your team's board.", r#"{"type":"object","properties":{}}"#, false),
    ("team_board_post", "Post on your team's board: area 'announce' or 'notes'.",
     r#"{"type":"object","properties":{"area":{"type":"string"},"text":{"type":"string"}},"required":["area","text"]}"#, false),
    ("subtask_add", "Add a subtask to the shared to-do list.",
     r#"{"type":"object","properties":{"text":{"type":"string"}},"required":["text"]}"#, false),
    ("subtask_take", "Take a subtask (the first helper to take it owns it).",
     r#"{"type":"object","properties":{"id":{"type":"integer"}},"required":["id"]}"#, false),
    ("subtask_finish", "Finish a subtask you took, saying what you did.",
     r#"{"type":"object","properties":{"id":{"type":"integer"},"result":{"type":"string"}},"required":["id","result"]}"#, false),
    ("land", "Record finished work and whether it passed its checks.",
     r#"{"type":"object","properties":{"id":{"type":"integer"},"passed":{"type":"boolean"},"checks":{"type":"string"}},"required":["id","passed","checks"]}"#, false),
    ("assign", "Assign work to a helper (the lead only).",
     r#"{"type":"object","properties":{"helper":{"type":"string"},"what":{"type":"string"}},"required":["helper","what"]}"#, true),
];

/// Whether `name` is one of the board's tools.
pub fn is_tool(name: &str) -> bool {
    TOOLS.iter().any(|t| t.0 == name)
}

/// A board tool as a tool loop offers it.
pub fn spec(name: &str) -> Option<crate::llm::ToolSpec> {
    let (name, description, schema, _) = TOOLS.iter().find(|t| t.0 == name)?;
    Some(crate::llm::ToolSpec { name: (*name).into(), description: (*description).into(), input_schema: json::parse(schema)? })
}

fn entry_json(e: &Entry) -> String {
    let mut o = vec![
        ("seq".to_string(), Value::Int(e.seq as i64)),
        ("by".to_string(), Value::Str(e.by.label())),
        ("text".to_string(), Value::Str(e.text.clone())),
    ];
    let kind = match &e.kind {
        Kind::Announce => "announce",
        Kind::Assign { helper } => { o.push(("helper".into(), Value::Str(helper.clone()))); "assign" }
        Kind::Note => "note",
        Kind::Subtask => "subtask",
        Kind::Take { subtask } => { o.push(("subtask".into(), Value::Int(*subtask as i64))); "take" }
        Kind::Finish { subtask } => { o.push(("subtask".into(), Value::Int(*subtask as i64))); "finish" }
        Kind::Land { subtask, passed } => {
            o.push(("subtask".into(), Value::Int(*subtask as i64)));
            o.push(("passed".into(), Value::Bool(*passed)));
            "land"
        }
    };
    o.push(("kind".into(), Value::Str(kind.into())));
    dumps_compact(&Value::Object(o)).unwrap_or_default()
}

fn entry_from(line: &str) -> Option<Entry> {
    let Value::Object(o) = json::parse(line)? else { return None };
    let s = |k: &str| match json::get(&o, k) { Some(Value::Str(s)) => Some(s.clone()), _ => None };
    let n = |k: &str| match json::get(&o, k) { Some(Value::Int(i)) if *i >= 0 => Some(*i as u64), _ => None };
    let kind = match s("kind")?.as_str() {
        "announce" => Kind::Announce,
        "assign" => Kind::Assign { helper: s("helper")? },
        "note" => Kind::Note,
        "subtask" => Kind::Subtask,
        "take" => Kind::Take { subtask: n("subtask")? },
        "finish" => Kind::Finish { subtask: n("subtask")? },
        "land" => Kind::Land { subtask: n("subtask")?, passed: matches!(json::get(&o, "passed"), Some(Value::Bool(true))) },
        _ => return None,
    };
    Some(Entry { seq: n("seq")?, by: Member::parse(&s("by")?)?, kind, text: s("text")? })
}

/// The helpers in `NOUS_HOME/agents/` (valid ones, at most 4; P-AGENTS-01).
pub fn load_agents(home: &Path) -> Vec<Agent> {
    let Ok(entries) = std::fs::read_dir(home.join("agents")) else { return Vec::new() };
    let mut found = Vec::new();
    let mut files: Vec<PathBuf> = entries.filter_map(|e| e.ok().map(|e| e.path())).collect();
    files.sort();
    for f in files {
        if f.extension().and_then(|e| e.to_str()) != Some("md") || !f.is_file() {
            continue;
        }
        let (Some(stem), Ok(text)) = (f.file_stem().and_then(|s| s.to_str()), std::fs::read_to_string(&f)) else { continue };
        if let Some(a) = agents::parse_agent(&text, stem) {
            found.push(a);
        }
    }
    agents::choose(found)
}

pub struct Team {
    agents: Vec<Agent>,
    board: Board,
    path: Option<PathBuf>,
}

impl Team {
    /// The team: helpers from `home`, the board from `<data_dir>/board.jsonl`. A saved board that breaks the
    /// rules is set aside as `board.jsonl.bad` and the team starts with an empty one. A helper the owner removed or
    /// renamed keeps its entries (`Board::reload`, P-HELPERS-07).
    pub fn open(home: Option<&Path>, data_dir: Option<&Path>) -> Team {
        let agents = home.map(load_agents).unwrap_or_default();
        let names: Vec<String> = agents.iter().map(|a| a.name.clone()).collect();
        let path = data_dir.map(|d| d.join("board.jsonl"));
        let board = match path.as_ref().and_then(|p| std::fs::read_to_string(p).ok()) {
            None => Board::new(names.clone()),
            Some(text) => {
                let entries: Option<Vec<Entry>> = text.lines().filter(|l| !l.trim().is_empty()).map(entry_from).collect();
                match entries.and_then(|es| Board::reload(names.clone(), &es).ok()) {
                    Some(b) => b,
                    None => {
                        if let Some(p) = &path {
                            let _ = std::fs::rename(p, p.with_extension("jsonl.bad"));
                        }
                        Board::new(names.clone())
                    }
                }
            }
        };
        Team { agents, board, path }
    }

    /// The team when `home` has at least one valid helper; otherwise None, and nothing in `data_dir` is read or
    /// touched (P-HELPERS-04).
    pub fn open_with_helpers(home: &Path, data_dir: Option<&Path>) -> Option<Team> {
        if load_agents(home).is_empty() {
            return None;
        }
        Some(Team::open(Some(home), data_dir))
    }

    pub fn helpers(&self) -> &[Agent] {
        &self.agents
    }

    pub fn board(&self) -> &Board {
        &self.board
    }

    pub fn view(&self) -> String {
        self.board.render()
    }

    /// The board tools this member may use.
    pub fn tools_for(&self, member: &Member) -> Vec<&'static str> {
        TOOLS.iter().filter(|(name, _, _, lead_only)| match member {
            Member::Lead => true,
            Member::Helper(h) => !lead_only && self.agents.iter().find(|a| &a.name == h).is_some_and(|a| agents::may_use(a, name)),
        }).map(|t| t.0).collect()
    }

    fn write(&mut self, by: Member, kind: Kind, text: &str) -> Result<String, String> {
        let entry = self.board.write(by, kind, text).map_err(|r| r.to_string())?.clone();
        if let Some(p) = &self.path {
            let line = entry_json(&entry);
            let mut f = std::fs::OpenOptions::new().create(true).append(true).open(p).map_err(|e| format!("board not saved: {e}"))?;
            writeln!(f, "{line}").and_then(|_| f.sync_all()).map_err(|e| format!("board not saved: {e}"))?;
        }
        Ok(format!("ok #{}", entry.seq))
    }

    /// Answer one board tool call for `member` (each refusal names the rule).
    pub fn call(&mut self, member: &Member, tool: &str, input: &Value) -> Result<String, String> {
        if !self.tools_for(member).contains(&tool) {
            return Err(format!("{tool} is not one of your tools"));
        }
        let o = match input { Value::Object(o) => o.clone(), _ => Vec::new() };
        let s = |k: &str| match json::get(&o, k) { Some(Value::Str(s)) => Ok(s.clone()), _ => Err(format!("'{k}' must be text")) };
        let id = || match json::get(&o, "id") { Some(Value::Int(i)) if *i > 0 => Ok(*i as u64), _ => Err("'id' must be a subtask number".to_string()) };
        let by = member.clone();
        match tool {
            "team_board_read" => Ok(self.view()),
            "team_board_post" => match s("area")?.as_str() {
                "announce" => self.write(by, Kind::Announce, &s("text")?),
                "notes" => self.write(by, Kind::Note, &s("text")?),
                other => Err(format!("post on 'announce' or 'notes', not {other:?}")),
            },
            "subtask_add" => self.write(by, Kind::Subtask, &s("text")?),
            "subtask_take" => self.write(by, Kind::Take { subtask: id()? }, ""),
            "subtask_finish" => self.write(by, Kind::Finish { subtask: id()? }, &s("result")?),
            "land" => {
                let passed = match json::get(&o, "passed") { Some(Value::Bool(b)) => *b, _ => return Err("'passed' must be true or false".into()) };
                self.write(by, Kind::Land { subtask: id()?, passed }, &s("checks")?)
            }
            "assign" => self.write(by, Kind::Assign { helper: s("helper")? }, &s("what")?),
            _ => Err(format!("no board tool {tool:?}")),
        }
    }
}
