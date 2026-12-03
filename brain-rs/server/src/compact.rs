//! Compaction of long context (D-MIND-15), the asking half: the Nous's own model writes the summary. The rules
//! are `noesis_brain::compact` (pure). Entry point for the Rust tool loop and chat (port piece P4): `compact`.

use std::time::Duration;

use noesis_brain::compact::{self, Turn};

use crate::hooks::HookModel;

pub const SUMMARY_TIMEOUT: Duration = Duration::from_secs(120);

/// The conversation, compacted if it is over 80 % of `window` (P-COMPACT-01…04). Never fails: a summary that does
/// not come back in time, or comes back empty, drops the older turns instead.
pub async fn compact(model: Option<&dyn HookModel>, turns: Vec<Turn>, window: usize, timeout: Duration) -> Vec<Turn> {
    if !compact::due(&turns, window) {
        return turns;
    }
    let Some(start) = compact::cut(&turns, window) else { return turns };
    let summary = match model {
        Some(m) => match tokio::time::timeout(timeout, m.ask(compact::summary_request(&turns[..start]))).await {
            Ok(Ok(s)) => Some(s),
            _ => None,
        },
        None => None,
    };
    compact::apply(&turns, start, summary.as_deref())
}
