//! Compaction of long context (D-MIND-15), the pure half: when a conversation nears the model's window, the older
//! turns are replaced by one summary turn and the newest are kept whole — Claude Code's autocompact, for a Nous.
//! Asking the model for the summary is the server's (`server/src/compact.rs`).
//!
//! Spec: docs/superpowers/specs/2026-12-02-nous-compaction-design.md. Properties P-COMPACT-01…04.

pub const TRIGGER_PERCENT: usize = 80;
pub const KEEP_PERCENT: usize = 40;
pub const KEEP_MIN: usize = 2;
pub const SUMMARY_MAX: usize = 8000;
pub const SUMMARY_HEADING: &str = "[Summary of the earlier conversation]";
pub const SUMMARY_PROMPT: &str = "Summarise this conversation so far for yourself, to continue it. Keep: the task \
and its goal, what was decided, what was found (with sources), what failed and why, and what is left to do. \
Plain prose, at most 2,000 tokens.";

#[derive(Debug, Clone, PartialEq)]
pub struct Turn {
    /// "user" or "assistant".
    pub role: String,
    pub text: String,
    /// Tool calls this turn opens (assistant) …
    pub tool_uses: Vec<String>,
    /// … and the calls it answers (user).
    pub tool_results: Vec<String>,
}

impl Turn {
    pub fn text(role: &str, text: &str) -> Turn {
        Turn { role: role.into(), text: text.into(), tool_uses: vec![], tool_results: vec![] }
    }
}

/// Estimated tokens: characters ÷ 4, rounded up.
pub fn tokens(turns: &[Turn]) -> usize {
    turns.iter().map(|t| t.text.chars().count().div_ceil(4) + 4).sum()
}

/// P-COMPACT-01: compaction is due only above 80 % of the window.
pub fn due(turns: &[Turn], window: usize) -> bool {
    tokens(turns) * 100 > window * TRIGGER_PERCENT
}

/// Is cutting before turn `i` safe? Every tool call opened before `i` must already be answered before `i` — so no
/// answer, now or still to come, is ever cut off from its call (P-COMPACT-03).
pub fn safe_cut(turns: &[Turn], i: usize) -> bool {
    let answered: Vec<&String> = turns[..i].iter().flat_map(|t| t.tool_results.iter()).collect();
    turns[..i].iter().flat_map(|t| t.tool_uses.iter()).all(|u| answered.contains(&u))
}

/// Where the kept part starts: as many newest turns as fit in 40 % of the window (at least 2); if that point splits
/// a tool call, the nearest safe point later (keeping fewer, still at least 2), else the nearest earlier one.
/// None when there is no safe point that leaves something older to compact.
pub fn cut(turns: &[Turn], window: usize) -> Option<usize> {
    if turns.len() <= KEEP_MIN {
        return None;
    }
    let budget = window * KEEP_PERCENT / 100;
    let last = turns.len() - KEEP_MIN;
    let mut start = last;
    while start > 1 && tokens(&turns[start - 1..]) <= budget {
        start -= 1;
    }
    (start..=last).find(|&i| safe_cut(turns, i)).or_else(|| (1..start).rev().find(|&i| safe_cut(turns, i)))
}

/// The prompt that asks for the summary of `older`.
pub fn summary_request(older: &[Turn]) -> String {
    let body: Vec<String> = older.iter().map(|t| format!("{}: {}", t.role, t.text)).collect();
    format!("{SUMMARY_PROMPT}\n\nThe conversation so far:\n\n{}", body.join("\n\n"))
}

/// The compacted conversation: one summary turn (or the drop marker when `summary` is None or blank), then the
/// kept turns unchanged (P-COMPACT-02/04).
pub fn apply(turns: &[Turn], start: usize, summary: Option<&str>) -> Vec<Turn> {
    let first = match summary.map(str::trim).filter(|s| !s.is_empty()) {
        Some(s) => format!("{SUMMARY_HEADING}\n{}", s.chars().take(SUMMARY_MAX).collect::<String>()),
        None => format!("[Earlier conversation dropped: {start} turns]"),
    };
    let mut out = vec![Turn::text("user", &first)];
    out.extend(turns[start..].iter().cloned());
    out
}
