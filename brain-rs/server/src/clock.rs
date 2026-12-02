//! The own clock's loop (`own_clock.run_own_clock`): look, deliver at most one tick, save its
//! number first, wait a quarter period, again. Runs when `BRAIN_OWN_CLOCK=on`; a Rust Brain is
//! never on a Grid, so it is the only clock.

use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use noesis_brain::clock::{load_state, look_wait, next_due, save_text, ClockState};

use crate::http::App;

pub const CLOCK_FILE: &str = "clock.json";

fn now() -> f64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0.0, |d| d.as_secs_f64())
}

/// Read `clock.json` (none when there is no data folder or no file).
pub fn read(path: Option<&Path>, now: f64) -> Option<ClockState> {
    let path = path?;
    let file = match std::fs::read(path) {
        Ok(bytes) => Some(Ok(bytes)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => None,
        Err(_) => Some(Err(())),
    };
    load_state(file, now)
}

/// Write `clock.json` atomically (a temporary file in the same folder, then a rename).
pub fn write(path: Option<&Path>, state: &ClockState) -> std::io::Result<()> {
    let Some(path) = path else { return Ok(()) };
    let dir = path.parent().unwrap_or(Path::new("."));
    std::fs::create_dir_all(dir)?;
    let tmp = dir.join(format!(".clock-{}.json", std::process::id()));
    std::fs::write(&tmp, save_text(state))?;
    std::fs::rename(&tmp, path).inspect_err(|_| {
        let _ = std::fs::remove_file(&tmp);
    })
}

/// Tick until the program stops. A tick that fails is logged and not retried.
pub async fn run(app: Arc<App>, data_dir: Option<PathBuf>, period: f64) {
    let path = data_dir.map(|d| d.join(CLOCK_FILE));
    let mut state = read(path.as_deref(), now());
    loop {
        let t = now();
        if let Some(due) = next_due(state.as_ref(), t, period) {
            let next = ClockState { tick: due, at: t };
            state = Some(next);
            match write(path.as_deref(), &next) {
                Err(e) => eprintln!("[Brain] own clock tick failed: {e}"),
                Ok(()) => {
                    let app = app.clone();
                    if let Err(e) = tokio::task::spawn_blocking(move || app.brain.tick(due)).await {
                        eprintln!("[Brain] own clock tick failed: {e}");
                    }
                }
            }
        }
        tokio::time::sleep(Duration::from_secs_f64(look_wait(period))).await;
    }
}
