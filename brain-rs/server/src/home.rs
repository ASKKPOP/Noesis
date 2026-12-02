//! A Nous's home folder (`NOUS_HOME`) read from disk: NOUS.md and `skills/<name>/SKILL.md` (D-MIND-12).
//! The rules are `noesis_brain::skills` (pure). Read once at Brain start; never raises.
//!
//! Nothing is read from outside the home: a NOUS.md, a skill folder, a SKILL.md or a skill's other file whose
//! real path (symlinks resolved) leaves the home is skipped (P-SKILLFILE-03).
//!
//! Entry points for the Rust tick loop and chat turn (port piece P4): `load_home` at start;
//! `noesis_brain::skills::compose(prompt, &home)` on every system prompt; `skill_tool()` to register the
//! `Skill` tool in a tool loop and `call_skill(&home, &input)` to answer it.

use std::path::{Path, PathBuf};

use noesis_brain::json::{self, Value};
use noesis_brain::skills::{self, Home, Skill, SKILLS_MAX, SKILL_TOOL};

fn inside(path: &Path, root: &Path) -> bool {
    match (path.canonicalize(), root.canonicalize()) {
        (Ok(p), Ok(r)) => p.starts_with(r),
        _ => false,
    }
}

fn other_files(folder: &Path, root: &Path, out: &mut Vec<String>, depth: usize) {
    if depth > 4 || out.len() >= 50 {
        return;
    }
    let Ok(entries) = std::fs::read_dir(folder) else { return };
    let mut entries: Vec<PathBuf> = entries.filter_map(|e| e.ok().map(|e| e.path())).collect();
    entries.sort();
    for p in entries {
        if !inside(&p, root) {
            continue;
        }
        if p.is_dir() {
            other_files(&p, root, out, depth + 1);
        } else if p.is_file() && p.file_name().is_some_and(|n| n != "SKILL.md") {
            if let Ok(rel) = p.strip_prefix(root) {
                out.push(rel.to_string_lossy().into_owned());
            }
        }
        if out.len() >= 50 {
            return;
        }
    }
}

fn load_skills(home: &Path) -> Vec<Skill> {
    let root = home.join("skills");
    if !root.is_dir() || !inside(&root, home) {
        return Vec::new();
    }
    let Ok(entries) = std::fs::read_dir(&root) else { return Vec::new() };
    let mut folders: Vec<PathBuf> = entries.filter_map(|e| e.ok().map(|e| e.path())).filter(|p| p.is_dir()).collect();
    folders.sort();
    let mut found: Vec<Skill> = Vec::new();
    for folder in folders {
        let (Some(name), true) = (folder.file_name().and_then(|n| n.to_str()), inside(&folder, &root)) else { continue };
        let md = folder.join("SKILL.md");
        if !md.is_file() || !inside(&md, &folder) {
            continue;
        }
        let Ok(text) = std::fs::read_to_string(&md) else { continue };
        let Some((name, description, body)) = skills::parse_skill(&text, name) else { continue };
        if found.len() >= SKILLS_MAX {
            break;
        }
        let mut files = Vec::new();
        other_files(&folder, &folder, &mut files, 0);
        files.sort();
        found.push(Skill { name, description, body, files });
    }
    found.sort_by(|a, b| a.name.cmp(&b.name));
    found
}

/// What `NOUS_HOME` holds, or an empty home (no folder: every prompt stays exactly as the frozen builder makes it).
pub fn load_home(home: Option<&Path>) -> Home {
    let Some(home) = home.filter(|h| h.is_dir()) else { return Home::default() };
    let md = home.join("NOUS.md");
    let nous_md = if md.is_file() && inside(&md, home) { std::fs::read_to_string(&md).unwrap_or_default() } else { String::new() };
    Home { nous_md, skills: load_skills(home) }
}

/// The `Skill` tool as a tool loop registers it: (name, description, JSON input schema).
pub fn skill_tool() -> (&'static str, &'static str, &'static str) {
    (
        SKILL_TOOL,
        "Load one of your skills' instructions by its name (see 'Skills you can use').",
        r#"{"type": "object", "properties": {"name": {"type": "string"}}, "required": ["name"]}"#,
    )
}

/// Answer a `Skill` call: the named skill's body, or an error naming the skills there are.
pub fn call_skill(home: &Home, input: &Value) -> Result<String, String> {
    let name = match input {
        Value::Object(o) => match json::get(o, "name") {
            Some(Value::Str(s)) => Some(s.as_str()),
            _ => None,
        },
        _ => None,
    };
    skills::skill_result(home, name)
}
