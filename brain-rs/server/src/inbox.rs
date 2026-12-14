//! The peer inbox cycle on a Grid (port piece P4 PR 5), as `BrainHandler._run_peer_inbox_cycle`:
//! read the messages other Nous (and the Grid) left for this one. No model is asked and nothing is
//! said in public.
//!
//! Each message is claimed on the Grid first, one id at a time, and handled only when the Grid says
//! the claim took (P-DM-01), so no guard is needed against two cycles at once. A message claimed
//! just before a crash is lost. A notice from the Grid is written to memory (P-DM-09).
//! `brain/parity/fixtures/ticks_grid_inbox.json`.

use std::sync::Arc;

use noesis_brain::json::{self, Value};
use noesis_brain::peer_inbox::{self, Heard, Lore, PeerMessage};

use crate::brain::{now_isoformat, Brain};
use crate::grid::GridLink;
use crate::grid_tools::{GridCaller, Request};
use crate::store;
use crate::tick::action;

/// `_PEER_INBOX_COOLDOWN_TICKS`: every tick, as the read is one cheap GET.
pub const INBOX_EVERY: i64 = 1;
/// `_PEER_INBOX_PER_CYCLE`.
pub const PER_CYCLE: usize = 10;
/// `LoreStore.LORE_CAPACITY`.
pub const LORE_CAPACITY: i64 = 50;
/// `ThymosTracker.apply_triggers`' default intensity.
const TRIGGER_INTENSITY: f64 = 0.4;

impl GridLink {
    /// `claim_peer_message`: true only when the Grid says exactly one row changed, so the message
    /// was waiting, is this Nous's, and is now ours. An unconfirmed claim is not a claim.
    pub async fn claim_message(&self, id: Value) -> bool {
        let body = Value::Object(vec![("message_ids".into(), Value::List(vec![id]))]);
        let request = Request { method: "PATCH".into(), path: "/api/v1/civic/inbox/ack".into(), query: Vec::new(), body: Some(body) };
        match GridCaller::call(&self.caller(), request).await {
            Ok((status, text)) if (200..300).contains(&status) => match json::parse(&text) {
                Some(Value::Object(body)) => match json::get(&body, "delivered_count") {
                    // Python's `== 1`, which `1.0` and `true` pass too.
                    Some(Value::Int(1)) | Some(Value::Bool(true)) => true,
                    Some(Value::Float(n)) => *n == 1.0,
                    _ => false,
                },
                _ => false,
            },
            Ok((status, _)) => {
                eprintln!("[Brain] peer inbox ack non-2xx: status={status}");
                false
            }
            Err(e) => {
                eprintln!("[Brain] peer inbox ack error: {e}");
                false
            }
        }
    }
}

impl Brain {
    /// `_should_run_peer_inbox_cycle`, taking the marker when it is due: on a Grid, a tick since
    /// the last look. Awake or resting.
    pub(crate) fn inbox_due(&self, tick: i64) -> Option<Arc<GridLink>> {
        let link = self.grid.get()?.clone();
        let mut mind = self.lock_mind();
        if tick - mind.last_inbox_tick < INBOX_EVERY {
            return None;
        }
        mind.last_inbox_tick = tick;
        Some(link)
    }

    /// `_run_peer_inbox_cycle`. A read that fails finds nothing; a row that cannot be handled does
    /// not stop the rest.
    pub(crate) async fn inbox_cycle(&self, tick: i64, link: Arc<GridLink>, revision: u64) {
        if !self.autonomy.current(revision) {
            return;
        }
        let rows = link.fetch_list(&format!("/api/v1/civic/inbox?limit={PER_CYCLE}"), "messages").await;
        for row in rows.iter().take(PER_CYCLE) {
            if !self.autonomy.current(revision) {
                return;
            }
            let Some(id) = peer_inbox::message_id(row) else { continue };
            let notice = peer_inbox::system_notice(row);
            if !link.claim_message(id).await {
                continue;
            }
            if let Some(notice) = notice {
                self.note(&format!("The Grid sent me a notice ({}): \"{}\"", notice.kind, notice.text), "", tick);
            } else if let Some(message) = peer_inbox::peer_message(row, &self.did) {
                if let Some(reply) = self.hear(&message, tick) {
                    let configured = self.autonomy.configured();
                    if !self.autonomy.current(revision) {
                        return;
                    }
                    if configured {
                        crate::queue::post_actions(&link.caller(), None, tick, vec![reply]).await;
                    } else {
                        self.lock_mind().pending_actions.push(reply);
                    }
                }
            }
            // Anything else was claimed and is dropped (P-DM-04).
        }
    }

    /// The peer-inbox path of `on_message`.
    fn hear(&self, message: &PeerMessage, tick: i64) -> Option<Value> {
        match peer_inbox::heard(&message.text) {
            Heard::Dropped => {}
            Heard::LoreResponse(lore) => self.keep_lore(&lore, &message.sender_did),
            Heard::LoreRequest(hash) => {
                let held = self.with_memory(|conn| store::lore_by_hash(conn, hash).ok().flatten());
                if let Some((title, content)) = held {
                    let payload = peer_inbox::lore_answer(hash, &title, &content);
                    return Some(action("lore_response", &[("recipient_did", &message.sender_did), ("payload", &payload)]));
                }
            }
            Heard::Word => {
                self.lock_thymos().apply_triggers(&message.text, TRIGGER_INTENSITY);
                let said: String = message.text.chars().take(peer_inbox::HEARD_MAX_CHARS).collect();
                self.note(&format!("{} wrote to me privately: \"{said}\"", message.sender_name), &message.sender_did, tick);
            }
        }
        None
    }

    fn keep_lore(&self, lore: &Lore, contributor: &str) {
        let kept = self.with_memory(|conn| store::lore_keep(conn, lore, contributor, LORE_CAPACITY));
        if let Err(e) = kept {
            eprintln!("[Brain] peer inbox: a lore entry could not be kept: {e:?}");
        }
    }

    fn note(&self, content: &str, source_did: &str, tick: i64) {
        let kept = self.with_memory(|conn| store::record_event(conn, content, source_did, tick, &now_isoformat()));
        if let Err(e) = kept {
            eprintln!("[Brain] peer inbox: a message could not be remembered: {e:?}");
        }
    }
}
