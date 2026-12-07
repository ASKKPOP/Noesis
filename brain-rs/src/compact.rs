//! Compaction of long context (D-MIND-15), the pure half: when a conversation nears the model's window, the older
//! turns are replaced by one summary turn and the newest are kept whole — Claude Code's autocompact, for a Nous.
//! Asking the model for the summary is the server's (`server/src/compact.rs`).
//!
//! Spec: docs/superpowers/specs/2026-12-02-nous-compaction-design.md. Properties P-COMPACT-01…04; the wiring's
//! pure parts (the window setting, the budget, a summary request that fits) P-COMPACT-05, 07 and 10.

pub const TRIGGER_PERCENT: usize = 80;
pub const KEEP_PERCENT: usize = 40;
pub const KEEP_MIN: usize = 2;
pub const SUMMARY_MAX: usize = 8000;
pub const SUMMARY_HEADING: &str = "[Summary of the earlier conversation]";
pub const SUMMARY_PROMPT: &str = "Summarise this conversation so far for yourself, to continue it. Keep: the task \
and its goal, what was decided, what was found (with sources), what failed and why, and what is left to do. \
Plain prose, at most 2,000 tokens.";

/// `NOUS_CONTEXT_TOKENS`: the local model's context window when unset, the range a value must be in, and the
/// window of a Claude model (P-COMPACT-05, 07).
pub const DEFAULT_CONTEXT_TOKENS: usize = 16384;
pub const CONTEXT_TOKENS_MIN: usize = 1024;
pub const CONTEXT_TOKENS_MAX: usize = 1_048_576;
pub const CLAUDE_WINDOW: usize = 200_000;
/// The summary's reply: room for the 2,000 tokens [`SUMMARY_PROMPT`] asks for (P-COMPACT-10), at most half the
/// window ([`summary_reply_tokens`]).
pub const SUMMARY_MAX_TOKENS: usize = 3072;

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

/// P-COMPACT-05: `NOUS_CONTEXT_TOKENS` read: the window (None = off) and whether the value was bad. Unset or blank:
/// the default; `0`: off; a whole number from 1,024 to 1,048,576: it; anything else: the default, and bad.
pub fn context_tokens(text: Option<&str>) -> (Option<usize>, bool) {
    let Some(text) = text.map(str::trim).filter(|t| !t.is_empty()) else { return (Some(DEFAULT_CONTEXT_TOKENS), false) };
    match text.parse::<usize>() {
        Ok(0) => (None, false),
        Ok(n) if (CONTEXT_TOKENS_MIN..=CONTEXT_TOKENS_MAX).contains(&n) => (Some(n), false),
        _ => (Some(DEFAULT_CONTEXT_TOKENS), true),
    }
}

/// P-COMPACT-07: what compaction may fill: the window less what it does not see (`fixed`: the system prompt with
/// the home layer, the tool specs, the task message; characters ÷ 4, rounded up) and the reply's `max_tokens`;
/// never below 0.
pub fn budget(window: usize, fixed: &[&str], max_tokens: usize) -> usize {
    let reserved: usize = fixed.iter().map(|t| t.chars().count().div_ceil(4)).sum::<usize>() + max_tokens;
    window.saturating_sub(reserved)
}

/// P-COMPACT-10: the summary's `max_tokens` in a `window`: 3,072, or half the window when that is smaller, so the
/// request always has the other half.
pub fn summary_reply_tokens(window: usize) -> usize {
    SUMMARY_MAX_TOKENS.min(window / 2)
}

/// P-COMPACT-10: the room a summary request may take in a `window`: what the reply leaves.
pub fn summary_room(window: usize) -> usize {
    window - summary_reply_tokens(window)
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

/// P-COMPACT-10: [`summary_request`] within `limit` estimated tokens: when the older turns are longer, their oldest
/// text is left out behind `[…]`, so the instruction and the newest of them stay.
pub fn summary_request_within(older: &[Turn], limit: usize) -> String {
    let full = summary_request(older);
    if full.chars().count().div_ceil(4) <= limit {
        return full;
    }
    let head = format!("{SUMMARY_PROMPT}\n\nThe conversation so far:\n\n[…]");
    let room = limit.saturating_mul(4).saturating_sub(head.chars().count());
    let body: Vec<String> = older.iter().map(|t| format!("{}: {}", t.role, t.text)).collect();
    let body = body.join("\n\n");
    let skip = body.chars().count().saturating_sub(room);
    format!("{head}{}", body.chars().skip(skip).collect::<String>())
}

/// The turn that replaces the older ones: the summary under its heading (cut at 8,000 characters), or the drop
/// marker when `summary` is None or blank (P-COMPACT-02/04).
pub fn first_turn(start: usize, summary: Option<&str>) -> String {
    match summary.map(str::trim).filter(|s| !s.is_empty()) {
        Some(s) => format!("{SUMMARY_HEADING}\n{}", s.chars().take(SUMMARY_MAX).collect::<String>()),
        None => format!("[Earlier conversation dropped: {start} turns]"),
    }
}

/// The compacted conversation: [`first_turn`], then the kept turns unchanged (P-COMPACT-02/04).
pub fn apply(turns: &[Turn], start: usize, summary: Option<&str>) -> Vec<Turn> {
    let mut out = vec![Turn::text("user", &first_turn(start, summary))];
    out.extend(turns[start..].iter().cloned());
    out
}
