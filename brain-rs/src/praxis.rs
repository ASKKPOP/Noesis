//! Praxis (`praxis/tracker.py`): the journal of the deeds a Nous takes in the world. Pure
//! observation of each tick's actions; only outward verbs count.

use std::collections::VecDeque;

use crate::json::Value;

/// `OUTWARD_VERBS`: the acts that address the world.
pub const OUTWARD_VERBS: [&str; 31] = [
    "speak", "direct_message", "set_visibility", "move", "visit", "leave", "trade_request", "buy_parcel", "bind_shop",
    "post_task", "claim_task", "complete_task", "propose", "vote_commit", "vote_reveal", "join_group", "leave_group",
    "invite", "grant_role", "revoke_role", "set_entry_policy", "build", "extend_interior", "name_place",
    "build_from_blueprint", "co_build", "learn_blueprint", "teach_here", "lore_contribute", "lore_cited", "tool_used",
];

/// `REQUIRED_KEYS`: the metadata a well-known verb must carry.
fn required_keys(verb: &str) -> &'static [&'static str] {
    match verb {
        "vote_commit" => &["proposal_id", "commit_hash"],
        "vote_reveal" => &["proposal_id", "choice", "nonce"],
        "propose" => &["body_text"],
        "join_group" | "leave_group" => &["group_id"],
        "buy_parcel" => &["zone"],
        "build" => &["parcel", "type"],
        "grant_role" => &["parcel", "nous", "role"],
        "revoke_role" => &["parcel", "nous"],
        "post_task" => &["parcel", "task"],
        "bind_shop" => &["parcel", "shop"],
        "name_place" => &["parcel", "name"],
        "lore_contribute" => &["content_hash", "category_tag"],
        "lore_cited" => &["content_hash"],
        _ => &[],
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct Deed {
    pub verb: String,
    pub tick: i64,
    pub valid: bool,
    pub reason: String,
}

/// One action of a tick: its type and the keys of its metadata.
#[derive(Debug, Clone, PartialEq)]
pub struct ActionSeen {
    pub verb: String,
    pub metadata_keys: Vec<String>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct PraxisTracker {
    pub journal: VecDeque<Deed>,
    pub max_journal: usize,
    /// In first-seen order, as a Python dict keeps them.
    pub verb_counts: Vec<(String, i64)>,
    pub total_deeds: i64,
}

impl Default for PraxisTracker {
    fn default() -> Self {
        PraxisTracker { journal: VecDeque::new(), max_journal: 20, verb_counts: Vec::new(), total_deeds: 0 }
    }
}

impl PraxisTracker {
    pub fn observe(&mut self, actions: &[ActionSeen], tick: i64) {
        for action in actions {
            if !OUTWARD_VERBS.contains(&action.verb.as_str()) {
                continue;
            }
            let mut missing: Vec<&str> =
                required_keys(&action.verb).iter().copied().filter(|k| !action.metadata_keys.iter().any(|m| m == k)).collect();
            missing.sort_unstable();
            let reason = if missing.is_empty() { String::new() } else { format!("missing_keys:{}", missing.join(",")) };
            if self.journal.len() == self.max_journal {
                self.journal.pop_front();
            }
            self.journal.push_back(Deed { verb: action.verb.clone(), tick, valid: missing.is_empty(), reason });
            match self.verb_counts.iter_mut().find(|(v, _)| *v == action.verb) {
                Some(entry) => entry.1 += 1,
                None => self.verb_counts.push((action.verb.clone(), 1)),
            }
            self.total_deeds += 1;
        }
    }

    /// `snapshot()`, as `/local/state` writes it.
    pub fn snapshot(&self) -> Value {
        let recent = self
            .journal
            .iter()
            .map(|d| {
                Value::Object(vec![
                    ("verb".into(), Value::Str(d.verb.clone())),
                    ("tick".into(), Value::Int(d.tick)),
                    ("valid".into(), Value::Bool(d.valid)),
                    ("reason".into(), Value::Str(d.reason.clone())),
                ])
            })
            .collect();
        Value::Object(vec![
            ("total_deeds".into(), Value::Int(self.total_deeds)),
            ("verb_counts".into(), Value::Object(self.verb_counts.iter().map(|(v, n)| (v.clone(), Value::Int(*n))).collect())),
            ("recent".into(), Value::List(recent)),
            ("repertoire_size".into(), Value::Int(OUTWARD_VERBS.len() as i64)),
        ])
    }
}
