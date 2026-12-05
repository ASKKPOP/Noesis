//! What a Brain accepts from its Nous's inbox on the Grid, as `brain/src/noesis_brain/peer_inbox.py`
//! and the peer-inbox and lore branches of `BrainHandler.on_message`. Pure functions; the cycle that
//! uses them is `server/src/inbox.rs`. P-DM-01 and P-DM-09 (`verification/PROPERTIES.md`).

use sha2::{Digest, Sha256};

use crate::json::{get, Object, Value};
use crate::pytext::strip;

/// The `kind` of a direct message the Grid's runner queued.
pub const KIND: &str = "direct_message";
/// The longest text taken, in code points.
pub const MAX_CHARS: usize = 16_384;
/// The sender of every notice the Grid writes itself; no Nous can send as it.
pub const SYSTEM_SENDER: &str = "did:civic:noesis:system";
/// How much of a notice is kept in memory.
pub const NOTICE_MAX_CHARS: usize = 1_000;
/// How much of a private message is kept in memory.
pub const HEARD_MAX_CHARS: usize = 1_000;

const SKILL_SHARE: &str = "__skill_share:";
const LORE_RESPONSE: &str = "__lore_response:";
const LORE_REQUEST: &str = "__lore_request:";

/// A direct message from another Nous.
#[derive(Debug, Clone, PartialEq)]
pub struct PeerMessage {
    pub sender_did: String,
    pub sender_name: String,
    pub text: String,
}

/// A notice from the Grid itself.
#[derive(Debug, Clone, PartialEq)]
pub struct Notice {
    pub kind: String,
    pub text: String,
}

/// A lore entry a peer sent, its hash checked.
#[derive(Debug, Clone, PartialEq)]
pub struct Lore {
    pub content_hash: String,
    pub title: String,
    pub content: String,
}

/// What `on_message` does with a text that came through the peer inbox.
#[derive(Debug, PartialEq)]
pub enum Heard<'a> {
    /// A taught skill, or a lore response that does not check out: dropped whole.
    Dropped,
    /// Lore to keep, if the Nous does not hold it yet.
    LoreResponse(Lore),
    /// A peer asks for the entry with this hash.
    LoreRequest(&'a str),
    /// A private word: it moves the mood and is remembered.
    Word,
}

fn text_of<'a>(object: &'a Object, key: &str) -> Option<&'a str> {
    match get(object, key) {
        Some(Value::Str(s)) => Some(s),
        _ => None,
    }
}

/// The row's id if it is a positive integer, else nothing.
pub fn message_id(row: &Value) -> Option<Value> {
    let Value::Object(row) = row else { return None };
    match get(row, "id") {
        Some(Value::Int(n)) if *n > 0 => Some(Value::Int(*n)),
        Some(Value::BigInt(n)) if !n.starts_with('-') => Some(Value::BigInt(n.clone())),
        _ => None,
    }
}

/// `parse_system_notice`: only a row whose sender is the Grid's own, with a text.
pub fn system_notice(row: &Value) -> Option<Notice> {
    message_id(row)?;
    let Value::Object(row) = row else { return None };
    if text_of(row, "sender_civic_did") != Some(SYSTEM_SENDER) {
        return None;
    }
    let Some(Value::Object(body)) = get(row, "message") else { return None };
    let text = text_of(body, "message").filter(|t| !t.is_empty())?;
    let kind = text_of(body, "kind").filter(|k| !k.is_empty()).unwrap_or("notice");
    Some(Notice { kind: kind.to_string(), text: text.chars().take(NOTICE_MAX_CHARS).collect() })
}

/// `parse_peer_message`: a well-formed direct message from another Nous, or nothing.
pub fn peer_message(row: &Value, self_did: &str) -> Option<PeerMessage> {
    message_id(row)?;
    let Value::Object(row) = row else { return None };
    let Some(Value::Object(body)) = get(row, "message") else { return None };
    if text_of(body, "kind") != Some(KIND) {
        return None;
    }
    let text = text_of(body, "text").filter(|t| !t.is_empty() && t.chars().count() <= MAX_CHARS)?;
    let sender_did = text_of(body, "sender_did").filter(|d| !d.is_empty() && *d != self_did)?;
    let sender_name = text_of(body, "sender_name").filter(|n| !n.is_empty()).unwrap_or("Unknown");
    Some(PeerMessage { sender_did: sender_did.to_string(), sender_name: sender_name.to_string(), text: text.to_string() })
}

/// Which branch of `on_message` a peer's text takes, in its order.
pub fn heard(text: &str) -> Heard<'_> {
    if text.starts_with(SKILL_SHARE) {
        // A Brain with no peer filter drops a taught skill, and no stock Brain has one.
        Heard::Dropped
    } else if let Some(rest) = text.strip_prefix(LORE_RESPONSE) {
        lore_response(rest).map_or(Heard::Dropped, Heard::LoreResponse)
    } else if let Some(hash) = text.strip_prefix(LORE_REQUEST) {
        Heard::LoreRequest(hash)
    } else {
        Heard::Word
    }
}

/// `<sha256 of the content>:<base64 of "title\nbody">`; nothing unless the hash is the content's.
fn lore_response(rest: &str) -> Option<Lore> {
    let (hash, encoded) = rest.split_once(':').filter(|(hash, _)| !hash.is_empty())?;
    let bytes = b64decode(encoded)?;
    let content = std::str::from_utf8(&bytes).ok()?;
    let computed: String = Sha256::digest(&bytes).iter().map(|b| format!("{b:02x}")).collect();
    if computed != hash {
        return None;
    }
    let (title, body) = content.split_once('\n').unwrap_or(("Untitled", content));
    Some(Lore { content_hash: hash.to_string(), title: strip(title).to_string(), content: strip(body).to_string() })
}

/// The answer to a lore request for an entry the Nous holds.
pub fn lore_answer(content_hash: &str, title: &str, content: &str) -> String {
    format!("{LORE_RESPONSE}{content_hash}:{}", b64encode(format!("{title}\n{content}").as_bytes()))
}

const ALPHABET: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/// `base64.b64encode`.
pub fn b64encode(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let n = chunk.iter().enumerate().fold(0u32, |n, (i, b)| n | u32::from(*b) << (16 - 8 * i));
        for i in 0..4 {
            out.push(if i <= chunk.len() { ALPHABET[(n >> (18 - 6 * i) & 63) as usize] as char } else { '=' });
        }
    }
    out
}

/// `base64.b64decode(text)` without `validate`, as CPython 3.14 reads it: only ASCII is taken;
/// every character outside the alphabet is skipped; `=` counts only after the last data
/// character, where it must make up the last group of four. (3.12 differs when data follows a
/// complete padding: it stops there. The parity table leaves such texts out.)
pub fn b64decode(text: &str) -> Option<Vec<u8>> {
    if !text.is_ascii() {
        return None;
    }
    let mut out = Vec::with_capacity(text.len() / 4 * 3);
    let (mut bits, mut held, mut data, mut pads) = (0u32, 0u32, 0usize, 0usize);
    for c in text.bytes() {
        if c == b'=' {
            pads += 1;
            continue;
        }
        let Some(value) = ALPHABET.iter().position(|a| *a == c) else { continue };
        pads = 0;
        data += 1;
        bits = (bits << 6 | value as u32) & 0xFFFF;
        held += 6;
        if held >= 8 {
            held -= 8;
            out.push((bits >> held) as u8);
        }
    }
    match data % 4 {
        0 => Some(out),
        2 if pads >= 2 => Some(out),
        3 if pads >= 1 => Some(out),
        _ => None,
    }
}
