//! Chat voice input (D-APP-14): the owner's recording turned into text by Cohere Transcribe 2.0's
//! hosted API, with the owner's own Cohere key. The contract is
//! `docs/superpowers/specs/2026-12-07-chat-voice-design.md`; the route is `POST /local/transcribe`
//! (`http.rs`). The key is used for one request and kept nowhere: it is in no answer and no log line.

use std::time::Duration;

use noesis_brain::json::{self, Value};
use reqwest::header::{HeaderValue, ACCEPT, AUTHORIZATION, CONTENT_TYPE};

/// The languages Cohere Transcribe 2.0 knows (ISO 639-1).
pub const LANGUAGES: [&str; 14] = ["ar", "de", "el", "en", "es", "fr", "it", "ja", "ko", "nl", "pl", "pt", "vi", "zh"];
pub const MODEL: &str = "cohere-transcribe-2.0";
/// The largest recording the route takes: Cohere's file limit.
pub const TRANSCRIBE_MAX: usize = 25 * 1024 * 1024;
pub const DEFAULT_BASE: &str = "https://api.cohere.com";

pub const WAV_REFUSED: &str = "body must be a 16 kHz mono 16-bit PCM WAV";
pub const NO_AUDIO: &str = "no audio";

/// The `language` parameter: one of [`LANGUAGES`], exactly. `Err` is the 400 text.
pub fn pick_language(raw: Option<&str>) -> Result<&'static str, String> {
    let raw = match raw {
        Some(raw) if !raw.trim().is_empty() => raw,
        _ => return Err("language is required".into()),
    };
    LANGUAGES.iter().find(|code| **code == raw).copied().ok_or_else(|| format!("unsupported language: {raw}"))
}

/// A RIFF/WAVE file holding 16 kHz mono 16-bit PCM: `RIFF`, a size (not checked: players do not),
/// `WAVE`, then chunks (id, u32 LE size, data, a pad byte after an odd size). A `fmt ` chunk of at
/// least 16 bytes must come before the `data` chunk; other chunks are skipped. Nothing past the body
/// is read: a chunk that runs past it is a refusal. `Ok` is the audio's length in bytes; `Err` the
/// 400 text.
pub fn check_wav(body: &[u8]) -> Result<usize, &'static str> {
    if body.len() < 12 || &body[0..4] != b"RIFF" || &body[8..12] != b"WAVE" {
        return Err(WAV_REFUSED);
    }
    let u16_at = |at: usize| u16::from_le_bytes([body[at], body[at + 1]]);
    let u32_at = |at: usize| u32::from_le_bytes([body[at], body[at + 1], body[at + 2], body[at + 3]]);
    let mut at = 12;
    let mut format_seen = false;
    while body.len().saturating_sub(at) >= 8 {
        let id = &body[at..at + 4];
        let size = u32_at(at + 4) as usize;
        let start = at + 8;
        let end = start.checked_add(size).filter(|end| *end <= body.len()).ok_or(WAV_REFUSED)?;
        if id == b"fmt " {
            let pcm_mono_16k_16bit = size >= 16
                && u16_at(start) == 1
                && u16_at(start + 2) == 1
                && u32_at(start + 4) == 16_000
                && u16_at(start + 14) == 16;
            if !pcm_mono_16k_16bit {
                return Err(WAV_REFUSED);
            }
            format_seen = true;
        } else if id == b"data" {
            return match (format_seen, size) {
                (false, _) => Err(WAV_REFUSED),
                (true, 0) => Err(NO_AUDIO),
                (true, n) => Ok(n),
            };
        }
        at = end + size % 2;
    }
    Err(WAV_REFUSED)
}

/// What Cohere made of one recording.
#[derive(Debug, Clone, PartialEq)]
pub enum Outcome {
    /// A 2xx with a JSON object holding a string `text`.
    Text(String),
    /// Any other answer: `"<status> <reason>"`.
    Failed(String),
    /// No answer at all (connect, TLS, timeout): why.
    Unreachable(String),
}

/// Cohere's transcription API.
pub struct Cohere {
    base: String,
    http: reqwest::Client,
}

impl Cohere {
    /// `COHERE_BASE_URL` (stripped, without a trailing `/`), else [`DEFAULT_BASE`].
    pub fn from_env(get: &dyn Fn(&str) -> Option<String>) -> Cohere {
        let base = get("COHERE_BASE_URL").map(|b| b.trim().trim_end_matches('/').to_string()).filter(|b| !b.is_empty());
        let http = crate::tls::client_builder()
            .redirect(reqwest::redirect::Policy::none())
            .connect_timeout(Duration::from_secs(10))
            .read_timeout(Duration::from_secs(120))
            .build()
            .expect("a client with only timeouts and a TLS config always builds");
        Cohere { base: base.unwrap_or_else(|| DEFAULT_BASE.to_string()), http }
    }

    /// `POST {base}/v2/audio/transcriptions` with `model`, `language` and the WAV as `file`.
    pub async fn transcribe(&self, key: &str, language: &str, wav: &[u8]) -> Outcome {
        let Ok(mut bearer) = HeaderValue::from_str(&format!("Bearer {key}")) else {
            return Outcome::Unreachable("the Cohere key is not a valid header value".into());
        };
        bearer.set_sensitive(true);
        let (boundary, body) = multipart(language, wav);
        let sent = self
            .http
            .post(format!("{}/v2/audio/transcriptions", self.base))
            .header(AUTHORIZATION, bearer)
            .header(ACCEPT, "application/json")
            .header(CONTENT_TYPE, format!("multipart/form-data; boundary={boundary}"))
            .body(body)
            .send()
            .await;
        let response = match sent {
            Ok(response) => response,
            Err(e) => return Outcome::Unreachable(e.to_string()),
        };
        let status = response.status();
        let body = match response.bytes().await {
            Ok(body) => body,
            Err(e) => return Outcome::Unreachable(e.to_string()),
        };
        let parsed = std::str::from_utf8(&body).ok().and_then(json::parse);
        let object = match parsed {
            Some(Value::Object(object)) => Some(object),
            _ => None,
        };
        if status.is_success() {
            if let Some(Value::Str(text)) = object.as_ref().and_then(|o| json::get(o, "text")) {
                return Outcome::Text(text.clone());
            }
        }
        let reason = match object.as_ref().and_then(|o| json::get(o, "message")) {
            Some(Value::Str(message)) => message.clone(),
            _ => String::from_utf8_lossy(&body).chars().take(200).collect(),
        };
        Outcome::Failed(format!("{} {reason}", status.as_u16()))
    }
}

/// The form: `model`, `language`, `file` (`audio.wav`, `audio/wav`), CRLF line ends, and a boundary
/// found in none of the parts.
fn multipart(language: &str, wav: &[u8]) -> (String, Vec<u8>) {
    let boundary = loop {
        let candidate = format!("noesis-{}", random_hex());
        let found_in = |part: &[u8]| part.windows(candidate.len()).any(|w| w == candidate.as_bytes());
        if !found_in(wav) && !found_in(language.as_bytes()) && !found_in(MODEL.as_bytes()) {
            break candidate;
        }
    };
    let mut body = Vec::with_capacity(wav.len() + 512);
    for (name, value) in [("model", MODEL), ("language", language)] {
        body.extend_from_slice(format!("--{boundary}\r\nContent-Disposition: form-data; name=\"{name}\"\r\n\r\n{value}\r\n").as_bytes());
    }
    body.extend_from_slice(
        format!("--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"audio.wav\"\r\nContent-Type: audio/wav\r\n\r\n").as_bytes(),
    );
    body.extend_from_slice(wav);
    body.extend_from_slice(format!("\r\n--{boundary}--\r\n").as_bytes());
    (boundary, body)
}

/// 32 hex digits from the process's randomly keyed hasher, the clock and a counter.
fn random_hex() -> String {
    use std::hash::{BuildHasher, Hasher};
    use std::sync::atomic::{AtomicU64, Ordering};
    static COUNTER: AtomicU64 = AtomicU64::new(0);
    let nanos = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_nanos());
    let count = COUNTER.fetch_add(1, Ordering::Relaxed);
    let word = |salt: u64| {
        let mut h = std::collections::hash_map::RandomState::new().build_hasher();
        h.write_u128(nanos);
        h.write_u64(count);
        h.write_u64(salt);
        h.write_u32(std::process::id());
        h.finish()
    };
    format!("{:016x}{:016x}", word(1), word(2))
}
