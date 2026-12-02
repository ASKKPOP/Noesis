//! NOUS.md and skill files (D-MIND-12), the pure half: Claude Code's `CLAUDE.md` and `skills/<name>/SKILL.md`,
//! for a Nous. Reading the files is the server's (`server/src/home.rs`).
//!
//! - `compose`: the frozen system prompt, unchanged when the Nous has no home (P-NOUSMD-01), else followed by
//!   the home layer — NOUS.md (cut at 8,000 characters), then the skills' names and descriptions, never a body
//!   (P-NOUSMD-02).
//! - `parse_skill`: a SKILL.md is valid whole or skipped (P-SKILLFILE-01); its name must equal its folder.
//! - `skill_result`: a body reaches the model only as the answer to a `Skill` call naming it (P-SKILLFILE-02).
//!
//! Spec: docs/superpowers/specs/2026-12-02-nous-md-and-skills-design.md (the contract; there is no Python version).

use crate::pytext;

pub const NOUS_MD_MAX: usize = 8000;
pub const SKILLS_MAX: usize = 100;
pub const BODY_MAX: usize = 20000;
pub const DESCRIPTION_MAX: usize = 500;
pub const SKILL_TOOL: &str = "Skill";
pub const NOUS_MD_HEADING: &str = "## Your NOUS.md (notes your owner keeps for you)";
pub const SKILLS_HEADING: &str = "## Skills you can use";
pub const SKILLS_HOW: &str =
    "Use one by calling the Skill tool with its name when you have tools; its instructions load then.";

#[derive(Debug, Clone, PartialEq)]
pub struct Skill {
    pub name: String,
    pub description: String,
    pub body: String,
    /// Other files in the skill's folder, relative, sorted (at most 50).
    pub files: Vec<String>,
}

/// What a Nous's home holds for its prompts.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Home {
    pub nous_md: String,
    /// Sorted by name, names unique.
    pub skills: Vec<Skill>,
}

impl Home {
    pub fn is_empty(&self) -> bool {
        pytext::strip(&self.nous_md).is_empty() && self.skills.is_empty()
    }
}

/// A skill name: `[a-z0-9][a-z0-9-]{0,63}`.
pub fn valid_name(name: &str) -> bool {
    let b = name.as_bytes();
    !b.is_empty()
        && b.len() <= 64
        && (b[0].is_ascii_lowercase() || b[0].is_ascii_digit())
        && b.iter().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || *c == b'-')
}

fn first(s: &str, n: usize) -> &str {
    s.char_indices().nth(n).map_or(s, |(i, _)| &s[..i])
}

/// `(name, description, body)` of a SKILL.md in the folder `folder`, or None when it is not a valid skill
/// there: a `---` frontmatter block holding `name` (equal to the folder) and a one-line `description`
/// (1–500 characters). The body is everything after the block, cut at 20,000 characters.
pub fn parse_skill(text: &str, folder: &str) -> Option<(String, String, String)> {
    let head_and_rest = text.strip_prefix("---\n")?;
    let end = head_and_rest.find("\n---")?;
    let (head, rest) = (&head_and_rest[..end], &head_and_rest[end + 4..]);
    if !rest.is_empty() && !rest.starts_with('\n') {
        return None;
    }
    let (mut name, mut description) = (None, None);
    for line in head.split('\n') {
        if pytext::strip(line).is_empty() {
            continue;
        }
        let (key, value) = line.split_once(':')?;
        match pytext::strip(key) {
            "name" => name = Some(pytext::strip(value).to_string()),
            "description" => description = Some(pytext::strip(value).to_string()),
            _ => {}
        }
    }
    let (name, description) = (name.unwrap_or_default(), description.unwrap_or_default());
    if name != folder || !valid_name(&name) {
        return None;
    }
    if description.is_empty() || description.chars().count() > DESCRIPTION_MAX {
        return None;
    }
    let body = rest.strip_prefix('\n').unwrap_or(rest);
    let body = if body.chars().count() > BODY_MAX {
        format!("{}\n[… skill cut at 20,000 characters]", first(body, BODY_MAX))
    } else {
        body.to_string()
    };
    Some((name, description, body))
}

/// The system prompt the Brain sends: the frozen prompt, then the home layer (P-NOUSMD-01/02).
pub fn compose(prompt: &str, home: &Home) -> String {
    if home.is_empty() {
        return prompt.to_string();
    }
    let mut sections = Vec::new();
    let md = pytext::strip(&home.nous_md);
    if !md.is_empty() {
        let text = if md.chars().count() > NOUS_MD_MAX {
            format!("{}\n[… NOUS.md cut at 8,000 characters]", first(md, NOUS_MD_MAX))
        } else {
            md.to_string()
        };
        sections.push(format!("{NOUS_MD_HEADING}\n{text}"));
    }
    if !home.skills.is_empty() {
        let lines: Vec<String> = home.skills.iter().map(|s| format!("- {}: {}", s.name, s.description)).collect();
        sections.push(format!("{SKILLS_HEADING}\n{}\n{SKILLS_HOW}", lines.join("\n")));
    }
    format!("{prompt}\n\n{}", sections.join("\n\n"))
}

/// The `Skill` tool's answer: `Ok(text)` with the named skill's body, or `Err(message)` naming the skills there
/// are. Only skills already found are answered, never a path (P-SKILLFILE-02/03).
pub fn skill_result(home: &Home, name: Option<&str>) -> Result<String, String> {
    match name.and_then(|n| home.skills.iter().find(|s| s.name == n)) {
        Some(s) => {
            let mut text = format!("# Skill: {}\n\n{}", s.name, s.body);
            if !s.files.is_empty() {
                text += &format!("\n\nOther files in this skill: {}", s.files.join(", "));
            }
            Ok(text)
        }
        None => {
            let names: Vec<&str> = home.skills.iter().map(|s| s.name.as_str()).collect();
            Err(format!(
                "no skill named {:?}; you have: {}",
                name.unwrap_or(""),
                if names.is_empty() { "none".to_string() } else { names.join(", ") }
            ))
        }
    }
}
