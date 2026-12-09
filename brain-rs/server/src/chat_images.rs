//! Images in the chat (D-APP-17, 2026-12-09): the owner attaches up to four images to a message and
//! the model that answers sees them. Rust Brain only; the Python Brain ignores the field.
//!
//! The pure part (P-CHATIMG-01, -02, -03): what a request's `images` may hold, how the images ride
//! on the first user message of a Claude or Ollama request, and how a local model's answer to
//! `/api/show` is read. A request without images is sent exactly as before.

use noesis_brain::json::{self, Value};

/// One attached image: its media type and its bytes as standard base64.
#[derive(Debug, Clone, PartialEq)]
pub struct Image {
    pub media_type: String,
    pub data: String,
}

/// The most images one message may carry.
pub const IMAGES_MAX: usize = 4;
/// The largest image, in bytes once decoded (Anthropic's limit per image).
pub const IMAGE_MAX_BYTES: usize = 5 * 1024 * 1024;
/// The media types both model servers read.
pub const MEDIA_TYPES: [&str; 4] = ["image/jpeg", "image/png", "image/gif", "image/webp"];
/// The body limit of a chat request sent with `?images=1`: four largest images as base64, and room for the text.
pub const BODY_MAX_WITH_IMAGES: usize = 28 * 1024 * 1024 + 1024 * 1024;

pub const IMAGES_NOT_LIST: &str = "images must be a list";
pub const IMAGE_ITEM: &str = "each image needs media_type (image/jpeg, image/png, image/gif or image/webp) and base64 data";
pub const IMAGE_TOO_LARGE: &str = "an image is larger than 5 MiB";

pub fn too_many() -> String {
    format!("at most {IMAGES_MAX} images")
}

/// How many bytes standard base64 `data` decodes to, or `None` when it is not standard base64 with
/// padding (`A-Z a-z 0-9 + /`, length a multiple of four, `=` only as the last one or two characters,
/// and the bits under the padding zero).
pub fn decoded_len(data: &str) -> Option<usize> {
    let b = data.as_bytes();
    if b.is_empty() || !b.len().is_multiple_of(4) {
        return None;
    }
    let pad = b.iter().rev().take_while(|c| **c == b'=').count();
    if pad > 2 {
        return None;
    }
    let body = &b[..b.len() - pad];
    let sextet = |c: u8| match c {
        b'A'..=b'Z' => Some(c - b'A'),
        b'a'..=b'z' => Some(c - b'a' + 26),
        b'0'..=b'9' => Some(c - b'0' + 52),
        b'+' => Some(62),
        b'/' => Some(63),
        _ => None,
    };
    let mut last = 0u8;
    for c in body {
        last = sextet(*c)?;
    }
    // the unused low bits of the last sextet must be zero: 4 of them under `==`, 2 under `=`
    let spare = match pad {
        2 => last & 0x0F,
        1 => last & 0x03,
        _ => 0,
    };
    (spare == 0).then_some(b.len() / 4 * 3 - pad)
}

/// A request's `images`: absent, `null` or an empty list is no images. `Err` is the text of the 400 answer.
pub fn read_images(raw: Option<&Value>) -> Result<Vec<Image>, String> {
    let items = match raw {
        None | Some(Value::Null) => return Ok(Vec::new()),
        Some(Value::List(items)) => items,
        Some(_) => return Err(IMAGES_NOT_LIST.into()),
    };
    if items.len() > IMAGES_MAX {
        return Err(too_many());
    }
    let mut images = Vec::with_capacity(items.len());
    for item in items {
        let Value::Object(item) = item else { return Err(IMAGE_ITEM.into()) };
        let (Some(Value::Str(media_type)), Some(Value::Str(data))) = (json::get(item, "media_type"), json::get(item, "data")) else {
            return Err(IMAGE_ITEM.into());
        };
        if !MEDIA_TYPES.contains(&media_type.as_str()) {
            return Err(IMAGE_ITEM.into());
        }
        match decoded_len(data) {
            None => return Err(IMAGE_ITEM.into()),
            Some(n) if n > IMAGE_MAX_BYTES => return Err(IMAGE_TOO_LARGE.into()),
            Some(_) => images.push(Image { media_type: media_type.clone(), data: data.clone() }),
        }
    }
    Ok(images)
}

fn obj(entries: Vec<(&str, Value)>) -> Value {
    Value::Object(entries.into_iter().map(|(k, v)| (k.to_string(), v)).collect())
}

fn s(text: &str) -> Value {
    Value::Str(text.into())
}

fn is_user(message: &Value) -> bool {
    matches!(message, Value::Object(m) if json::get(m, "role") == Some(&s("user")))
}

/// Anthropic's image block.
pub fn claude_block(image: &Image) -> Value {
    obj(vec![("type", s("image")), ("source", obj(vec![("type", s("base64")), ("media_type", s(&image.media_type)), ("data", s(&image.data))]))])
}

/// Anthropic-style `messages` with the images on the first user message, before its text: a text
/// content becomes the image blocks and one text block; a block list gets the image blocks in front.
/// With no images, or no user message, the messages are returned as they are.
pub fn claude_with_images(messages: &Value, images: &[Image]) -> Value {
    let Value::List(list) = messages else { return messages.clone() };
    let Some(at) = list.iter().position(is_user) else { return messages.clone() };
    if images.is_empty() {
        return messages.clone();
    }
    let mut out = list.clone();
    let Value::Object(message) = &mut out[at] else { return messages.clone() };
    let mut blocks: Vec<Value> = images.iter().map(claude_block).collect();
    match json::get(message, "content").cloned() {
        Some(Value::Str(text)) => blocks.push(obj(vec![("type", s("text")), ("text", Value::Str(text))])),
        Some(Value::List(rest)) => blocks.extend(rest),
        _ => return messages.clone(),
    }
    for (key, value) in message.iter_mut() {
        if key == "content" {
            *value = Value::List(std::mem::take(&mut blocks));
        }
    }
    Value::List(out)
}

/// Ollama `messages` with `images` (the base64 texts, in order) added to the first user message.
/// With no images, or no user message, the messages are returned as they are.
pub fn ollama_with_images(mut messages: Vec<Value>, images: &[Image]) -> Vec<Value> {
    if images.is_empty() {
        return messages;
    }
    if let Some(Value::Object(message)) = messages.iter_mut().find(|m| is_user(m)) {
        message.push(("images".to_string(), Value::List(images.iter().map(|i| s(&i.data)).collect())));
    }
    messages
}

/// What a local model server's `/api/show` answer says about images: `Some(true)` when its
/// `capabilities` list holds `"vision"`, `Some(false)` when it has a list without it, `None` when
/// the answer has no such list (an older server): then the model is asked anyway.
pub fn sees_images(show: Option<&Value>) -> Option<bool> {
    let Some(Value::Object(show)) = show else { return None };
    let Some(Value::List(capabilities)) = json::get(show, "capabilities") else { return None };
    Some(capabilities.contains(&s("vision")))
}

/// What the owner is told when the local model cannot read images.
pub fn blind_note(model: &str) -> String {
    format!("the local model {model} cannot read images. Choose a vision model on the Local AI screen, or Claude, or send the message without the image.")
}
