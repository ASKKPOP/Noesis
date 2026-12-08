//! The chat tool-call journal, as the Python Brain writes it (`noesis_brain/tools/journal.py`):
//! `chat-journal.jsonl` in the data folder, one line for each tool a chat turn runs, written before
//! the next tool starts. The digest of the output, never the output. A line that cannot be written is
//! logged and dropped. Fixed by `brain/parity/fixtures/grid_chat.json`.

use std::io::Write;
use std::path::Path;

use noesis_brain::json::{dumps_python, Value};

pub const JOURNAL_FILE: &str = "chat-journal.jsonl";

/// Append one line for a call that has just ended. Never fails the turn. `who` is `chat` for the Nous in the chat,
/// `helper:<name>` for one of its helpers (D-MIND-14).
pub fn record(data_dir: &Path, tick: i64, who: &str, tool: &Value, input: &Value, output_sha256: &str, is_error: bool) {
    let entry = Value::Object(vec![
        ("time".into(), Value::Str(crate::brain::now_isoformat())),
        ("tick".into(), Value::Int(tick)),
        ("who".into(), Value::Str(who.into())),
        ("tool".into(), tool.clone()),
        ("input".into(), input.clone()),
        ("output_sha256".into(), Value::Str(output_sha256.into())),
        ("is_error".into(), Value::Bool(is_error)),
    ]);
    let line = format!("{}\n", dumps_python(&entry));
    let written = std::fs::OpenOptions::new()
        .append(true)
        .create(true)
        .open(data_dir.join(JOURNAL_FILE))
        .and_then(|mut f| f.write_all(line.as_bytes()));
    if let Err(e) = written {
        eprintln!("[Brain] chat journal: a line was not written: {e}");
    }
}
