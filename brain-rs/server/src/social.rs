//! The social cycle on a Grid (port piece P4 PR 7b), as the Python Brain's
//! `BrainHandler._run_social_cycle`: at most one small social or civic act at a time, chosen by the
//! model from what exists: a message to a trusted peer, lore for the commons, a ballot on an open
//! proposal, or joining a Group. The act is queued and goes out with the next tick's actions.
//!
//! A ballot is the Nous's own choice (VOTE-05) and is saved before its commit is queued
//! (P-NOUSVOTE-02). One cycle at a time (P-SOCIAL-05). No skills are offered: the Python Brain as
//! it is started keeps no skill store (decision D4).
//! `brain/parity/fixtures/ticks_grid_social.json`.

use std::sync::atomic::Ordering;
use std::sync::Arc;

use noesis_brain::json::{get, Object, Value};
use noesis_brain::parsing::parse_social_decision;
use noesis_brain::prompts::build_social_prompt;
use noesis_brain::pytext::{first_chars, strip, truthy};
use noesis_brain::social_logic::{commit_hash, trusted_peers};
use sha2::{Digest, Sha256};

use crate::brain::Brain;
use crate::grid::GridLink;
use crate::llm::Options;
use crate::reveal::{Ballot, PROPOSALS};
use crate::store;
use crate::tick::{py_int, py_text};

/// `_SOCIAL_COOLDOWN_TICKS`.
pub const SOCIAL_EVERY: i64 = 60;
const GROUPS: &str = "/api/v1/groups";
const CATEGORIES: [&str; 4] = ["cultural", "historical", "observation", "synthesis"];

/// `a == b` for two values of a JSON answer, as Python compares them (1 == 1.0 == True, and a
/// missing key is `None`).
fn py_eq(a: Option<&Value>, b: Option<&Value>) -> bool {
    let number = |v: &Value| match v {
        Value::Int(n) => Some(*n as f64),
        Value::Bool(b) => Some(f64::from(u8::from(*b))),
        Value::Float(x) => Some(*x),
        _ => None,
    };
    let (a, b) = (a.unwrap_or(&Value::Null), b.unwrap_or(&Value::Null));
    match (a, b) {
        (Value::Int(x), Value::Int(y)) => x == y,
        _ => match (number(a), number(b)) {
            (Some(x), Some(y)) => x == y,
            _ => a == b,
        },
    }
}

/// One of the Nous's queued actions.
fn queued(verb: &str, channel: &str, text: &str, metadata: Object) -> Value {
    let s = |x: &str| Value::Str(x.to_string());
    Value::Object(vec![
        ("action_type".into(), s(verb)),
        ("channel".into(), s(channel)),
        ("text".into(), s(text)),
        ("metadata".into(), Value::Object(metadata)),
    ])
}

/// `generate_nonce`: 16 bytes of the system's randomness in hex.
fn nonce() -> std::io::Result<String> {
    let mut bytes = [0u8; 16];
    std::io::Read::read_exact(&mut std::fs::File::open("/dev/urandom")?, &mut bytes)?;
    Ok(bytes.iter().map(|b| format!("{b:02x}")).collect())
}

/// The proposals this Nous may vote on now: open, before their deadline, and with no ballot of its
/// own held. Nothing where Python raises, which ends the cycle.
fn open_proposals(brain: &Brain, proposals: &[Value], tick: i64) -> Option<Vec<Object>> {
    let mut open = Vec::new();
    for proposal in proposals {
        let Value::Object(fields) = proposal else { return None };
        if !matches!(get(fields, "status"), Some(Value::Str(s)) if s == "open") {
            continue;
        }
        let deadline = get(fields, "deadline_tick");
        let deadline = match deadline {
            Some(value) if truthy(deadline) => py_int(value).ok()?,
            _ => 0,
        };
        if tick >= deadline {
            continue;
        }
        let id = get(fields, "proposal_id").map_or_else(String::new, |v| py_text(Some(v)));
        if brain.lock_ballots().all().iter().all(|(held, _)| *held != id) {
            open.push(fields.clone());
        }
    }
    Some(open)
}

impl Brain {
    /// `_should_run_social_cycle`: on a Grid, sixty ticks since the last, and the last one
    /// finished. The marker is taken only when the mind is awake ([`Brain::start_social`]).
    pub(crate) fn social_due(&self, tick: i64) -> Option<Arc<GridLink>> {
        let link = self.grid.get()?.clone();
        let due = !self.social_inflight.load(Ordering::SeqCst) && tick - self.lock_mind().last_social_tick >= SOCIAL_EVERY;
        due.then_some(link)
    }

    pub(crate) fn start_social(&self, tick: i64) {
        self.lock_mind().last_social_tick = tick;
        self.social_inflight.store(true, Ordering::SeqCst);
    }

    pub(crate) async fn social_cycle(&self, tick: i64, link: Arc<GridLink>) {
        self.social(tick, &link).await;
        self.social_inflight.store(false, Ordering::SeqCst);
    }

    /// `_run_social_cycle`. `None`: the cycle ended early (nothing chosen, or Python would raise).
    async fn social(&self, tick: i64, link: &GridLink) -> Option<()> {
        let proposals = link.fetch_list(PROPOSALS, "proposals").await;
        let ties = link.fetch_list(&format!("/api/v1/nous/{}/relationships", self.did), "edges").await;
        let peers = trusted_peers(&ties, &self.did);
        let open = open_proposals(self, &proposals, tick)?;
        let mut groups = Vec::new();
        for group in link.fetch_list(GROUPS, "groups").await {
            let Value::Object(fields) = group else { return None };
            if !self.lock_mind().joined_groups.contains(&py_text(get(&fields, "group_id"))) {
                groups.push(fields);
            }
        }
        let offered: Vec<&str> = peers.iter().map(String::as_str).collect();
        let prompt = build_social_prompt(&offered, &[], &open, &groups);
        let options = Options { system_prompt: Some(self.work_system()), temperature: 0.8, max_tokens: 300, json_mode: true, ..Options::default() };
        let decision = parse_social_decision(&self.ask(&prompt, &options).await?)?;
        let said = |key: &str| match get(&decision, key) {
            Some(Value::Str(s)) => Some(s.as_str()),
            _ => None,
        };
        match said("action")? {
            "message_peer" => {
                let peer = said("peer_did").filter(|p| offered.contains(p))?;
                let text = said("text").map(strip).filter(|t| !t.is_empty())?;
                let to = vec![("target_did".to_string(), Value::Str(peer.to_string()))];
                self.queue(queued("direct_message", "direct", first_chars(text, 300), to));
                self.social_memory(&format!("Reached out to {peer}"), tick);
            }
            "contribute_lore" => {
                let title = first_chars(strip(said("title")?), 80);
                let content = said("content").map(strip).filter(|c| !c.is_empty())?;
                let category = said("category").filter(|c| CATEGORIES.contains(c))?;
                let body = first_chars(content, 2000);
                let hash: String = Sha256::digest(body.as_bytes()).iter().map(|b| format!("{b:02x}")).collect();
                self.contribute_lore(&hash, category, title, body, tick).ok()?;
                let metadata = vec![("content_hash".to_string(), Value::Str(hash)), ("category_tag".to_string(), Value::Str(category.to_string()))];
                self.queue(queued("lore_contribute", "", "", metadata));
                self.social_memory(&format!("Contributed lore '{title}' to the commons"), tick);
            }
            "vote" => {
                // A text id only: the Grid takes no other, and ballots are held by text.
                let id = said("proposal_id")?;
                let wanted = Value::Str(id.to_string());
                open.iter().find(|p| get(p, "proposal_id") == Some(&wanted))?;
                let choice = said("choice")?;
                let nonce = nonce().map_err(|e| eprintln!("[Brain] social cycle failed: {e}")).ok()?;
                let hash = commit_hash(choice, &nonce, &self.did)?;
                // Saved before the commit is queued: a ballot sent must be one that can be revealed.
                self.lock_ballots().remember(id, Ballot { choice: choice.to_string(), nonce });
                let metadata = vec![("proposal_id".to_string(), wanted), ("commit_hash".to_string(), Value::Str(hash))];
                self.queue(queued("vote_commit", "", "", metadata));
                self.social_memory(&format!("Committed my ballot on proposal {id}"), tick);
            }
            "join_group" => {
                let wanted = get(&decision, "group_id");
                let group = groups.iter().find(|g| py_eq(get(g, "group_id"), wanted))?;
                let id = wanted.cloned().unwrap_or(Value::Null);
                self.lock_mind().joined_groups.insert(py_text(Some(&id)));
                let name = get(group, "display_name");
                let name = if truthy(name) { py_text(name) } else { py_text(Some(&id)) };
                let metadata = vec![("group_id".to_string(), id), ("role".to_string(), Value::Str("member".into()))];
                self.queue(queued("join_group", "", "", metadata));
                self.social_memory(&format!("Joined group {name}"), tick);
            }
            _ => {} // "none", and "share_skill": no skill is ever offered
        }
        Some(())
    }

    fn queue(&self, action: Value) {
        self.lock_mind().pending_actions.push(action);
    }

    fn contribute_lore(&self, hash: &str, category: &str, title: &str, body: &str, tick: i64) -> rusqlite::Result<()> {
        let entry = store::LoreRow { content_hash: hash, contributor_did: &self.did, category_tag: category, title, content: body, received_tick: tick };
        self.with_memory(|conn| store::lore_add(conn, &entry, crate::inbox::LORE_CAPACITY))
    }

    fn social_memory(&self, content: &str, tick: i64) {
        self.remember(first_chars(content, 300), tick);
    }
}
