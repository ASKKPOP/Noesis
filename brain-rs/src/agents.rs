//! A Nous's helpers (D-MIND-14), Claude Code's custom agents: `NOUS_HOME/agents/<name>.md` with frontmatter
//! `name` (= the file's stem), `description`, optional `tools`, and a body that is the helper's own system prompt.
//! Pure: parsing and choosing. Reading the folder is `server/src/board.rs`. Property P-AGENTS-01.

use crate::pytext;

pub const HELPERS_MAX: usize = 4;
pub const DESCRIPTION_MAX: usize = 500;
pub const PROMPT_MAX: usize = 20000;

#[derive(Debug, Clone, PartialEq)]
pub struct Agent {
    pub name: String,
    pub description: String,
    /// Tool names or `*` patterns the helper may use; None = the lead's tools minus the lead-only ones.
    pub tools: Option<Vec<String>>,
    /// Its own system prompt.
    pub prompt: String,
}

/// `[a-z0-9][a-z0-9-]{0,31}`.
pub fn valid_name(name: &str) -> bool {
    let b = name.as_bytes();
    !b.is_empty() && b.len() <= 32 && (b[0].is_ascii_lowercase() || b[0].is_ascii_digit())
        && b.iter().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || *c == b'-')
}

/// An `agents/<stem>.md`, or None when it is not a valid helper for that file name.
pub fn parse_agent(text: &str, stem: &str) -> Option<Agent> {
    let rest = text.strip_prefix("---\n")?;
    let end = rest.find("\n---")?;
    let (head, body) = (&rest[..end], &rest[end + 4..]);
    if !body.is_empty() && !body.starts_with('\n') {
        return None;
    }
    let (mut name, mut description, mut tools) = (None, None, None);
    for line in head.split('\n') {
        if pytext::strip(line).is_empty() {
            continue;
        }
        let (k, v) = line.split_once(':')?;
        let v = pytext::strip(v).to_string();
        match pytext::strip(k) {
            "name" => name = Some(v),
            "description" => description = Some(v),
            "tools" => {
                let list: Vec<String> = v.split(',').map(|t| pytext::strip(t).to_string()).filter(|t| !t.is_empty()).collect();
                if list.is_empty() {
                    return None;
                }
                tools = Some(list);
            }
            _ => {}
        }
    }
    let (name, description) = (name?, description?);
    if name != stem || !valid_name(&name) || description.is_empty() || description.chars().count() > DESCRIPTION_MAX {
        return None;
    }
    let prompt = body.strip_prefix('\n').unwrap_or(body);
    if pytext::strip(prompt).is_empty() {
        return None;
    }
    let prompt: String = prompt.chars().take(PROMPT_MAX).collect();
    Some(Agent { name, description, tools, prompt })
}

/// The helpers kept: valid ones, sorted by name, at most 4 (P-AGENTS-01).
pub fn choose(mut found: Vec<Agent>) -> Vec<Agent> {
    found.sort_by(|a, b| a.name.cmp(&b.name));
    found.dedup_by(|a, b| a.name == b.name);
    found.truncate(HELPERS_MAX);
    found
}

/// May this helper use `tool`? `*` and `?` patterns, whole name. Board tools only the lead may use are never
/// given to a helper, whatever its list says. The team board's read and post were `board_read` / `board_post`
/// before they were renamed `team_board_*`; a file still listing the old names keeps them.
pub fn may_use(agent: &Agent, tool: &str) -> bool {
    if tool == "assign" || tool == RUN_TOOL {
        return false;
    }
    match &agent.tools {
        None => true,
        Some(list) => {
            let old = tool.strip_prefix("team_").filter(|old| old.starts_with("board_"));
            list.iter().any(|p| crate::mcp::glob(p, tool) || old.is_some_and(|old| crate::mcp::glob(p, old)))
        }
    }
}

/// The lead's tool that runs a helper (D-MIND-14 wiring). Never a helper's: a helper starts no helper.
pub const RUN_TOOL: &str = "helper_run";

/// What a tool of the lead's chat turn is, for what a helper may be given (P-HELPERS-01).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ToolClass {
    /// A team-board tool any member may use (`team_board_read`, `team_board_post`, `subtask_*`, `land`).
    Board,
    /// `assign`: the lead's alone.
    BoardLead,
    /// `helper_run`: the lead's alone.
    RunHelper,
    /// The home's `Skill` tool (reads the owner's skill files).
    Skill,
    /// One of the Nous's own tools; only those in [`OWN_READS`] are a helper's.
    Own,
    /// A built-in research tool (web search, web fetch, run code in its sandbox).
    Research,
    /// A Grid tool of kind `read`: it changes nothing.
    GridRead,
    /// A Grid tool of kind `act`: it pays, buys, votes, posts, files … in the owner's Nous's name.
    GridAct,
    /// `ToolSearch` or a tool of the owner's connectors: what it does outside cannot be told from here.
    Connector,
    /// Anything else.
    Unknown,
}

/// The own tools that only read: a helper may be given these, never one that changes the owner's goals, reminders,
/// skills or settings, or asks the owner.
pub const OWN_READS: [&str; 7] = ["my_state", "memory_recent", "goals_list", "reminders_list", "memory_search", "my_skills", "my_connectors"];

/// May this helper be offered this tool of its lead's turn? Only tools that change nothing outside the team board
/// (and the research sandbox), and only those its file lists (P-HELPERS-01).
pub fn helper_may(agent: &Agent, class: ToolClass, tool: &str) -> bool {
    let class_ok = match class {
        ToolClass::Board | ToolClass::Skill | ToolClass::Research | ToolClass::GridRead => true,
        ToolClass::Own => OWN_READS.contains(&tool),
        ToolClass::BoardLead | ToolClass::RunHelper | ToolClass::GridAct | ToolClass::Connector | ToolClass::Unknown => false,
    };
    class_ok && may_use(agent, tool)
}
