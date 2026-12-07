//! A Nous's clocks, the pure part: its own clock (`own_clock.py`, D-MIND-10) and, further down,
//! following a Grid's clock (`wire/clock_follower.py`). For its own: when a tick is due, how
//! `clock.json` is read and written, how long to wait between looks. The loop that sleeps and
//! delivers is in the server (`brain-rs/server/src/main.rs`).
//!
//! Tick numbers are periods of wall time. They strictly increase, also across restarts and when
//! the wall clock is set back; ticks missed while the machine slept are skipped, never replayed
//! (one look delivers at most one tick); a tick that fails is not retried (its number is saved
//! before it is delivered).

use crate::json::{self, float_repr, Value};
use crate::pyint::parse_float;
use crate::pytext::strip;

pub const DEFAULT_PERIOD: f64 = 30.0;
pub const MIN_PERIOD: f64 = 5.0;
pub const MAX_PERIOD: f64 = 3600.0;
const LOOKS_PER_TICK: f64 = 4.0;
const MIN_WAIT: f64 = 1.0;
const MAX_WAIT: f64 = 15.0;

/// The last tick delivered and the wall time (unix seconds) it was delivered at.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct ClockState {
    pub tick: i64,
    pub at: f64,
}

/// `BRAIN_OWN_CLOCK`: on only when it says `on`.
pub fn own_clock_enabled(raw: Option<&str>) -> bool {
    raw.is_some_and(|r| strip(r).to_lowercase() == "on")
}

/// `BRAIN_OWN_CLOCK_SECONDS`: 5–3600 seconds per tick, otherwise the default.
pub fn parse_period(raw: Option<&str>) -> f64 {
    let Some(raw) = raw.filter(|r| !strip(r).is_empty()) else { return DEFAULT_PERIOD };
    match parse_float(strip(raw)) {
        Some(v) if v.is_finite() && (MIN_PERIOD..=MAX_PERIOD).contains(&v) => v,
        _ => DEFAULT_PERIOD,
    }
}

/// The tick to deliver now, or none. At most one per look; never at or below the last.
pub fn next_due(state: Option<&ClockState>, now: f64, period: f64) -> Option<i64> {
    let Some(state) = state else { return Some(1) };
    if now < state.at {
        return None; // the wall clock went back: wait until it passes the last tick again
    }
    let periods = ((now - state.at) / period).floor();
    let due = (state.tick as f64 + periods).min(i64::MAX as f64) as i64;
    (due > state.tick).then_some(due)
}

/// What `load_state` makes of the file: `None` = no file; `Some(Err(()))` = it could not be read.
pub fn load_state(file: Option<Result<Vec<u8>, ()>>, now: f64) -> Option<ClockState> {
    let bytes = match file? {
        Ok(bytes) => bytes,
        Err(()) => return Some(ClockState { tick: 0, at: now }),
    };
    let parsed = std::str::from_utf8(&bytes).ok().and_then(json::parse);
    let Some(data) = parsed else { return Some(ClockState { tick: 0, at: now }) };
    let get = |key: &str| match &data {
        Value::Object(o) => json::get(o, key).cloned(),
        _ => None,
    };
    let count = match get("tick") {
        Some(Value::Int(n)) if n >= 0 => Some(n),
        Some(Value::BigInt(t)) if !t.starts_with('-') => Some(i64::MAX),
        _ => None,
    };
    let at = match get("at") {
        Some(Value::Int(n)) => Some(n as f64),
        Some(Value::Float(x)) if x.is_finite() => Some(x),
        _ => None,
    };
    match (count, at) {
        (Some(tick), Some(at)) => Some(ClockState { tick, at }),
        // damaged: keep whatever tick it still states, count the period from now
        (tick, _) => Some(ClockState { tick: tick.unwrap_or(0), at: now }),
    }
}

/// The file's text, as `json.dump({"tick": …, "at": …})` writes it.
pub fn save_text(state: &ClockState) -> String {
    format!("{{\"tick\": {}, \"at\": {}}}", state.tick, float_repr(state.at))
}

/// Seconds between two looks: a quarter tick, within [1, 15].
pub fn look_wait(period: f64) -> f64 {
    MIN_WAIT.max(MAX_WAIT.min(period / LOOKS_PER_TICK))
}

/// The wait after a Grid clock that could not be read (`clock_follower.ERROR_WAIT_SECONDS`).
pub const GRID_ERROR_WAIT: f64 = 10.0;
/// The wait when the Grid does not say its tick rate.
const GRID_DEFAULT_WAIT: f64 = 7.5;

/// The Grid's clock as one answer states it: the tick and how long to wait before the next look
/// (a quarter of a tick, 1–15 s). `None` when the answer holds no tick (a whole number ≥ 0).
#[allow(clippy::manual_clamp)] // `clamp` keeps a NaN rate NaN; Python's min/max give 15
pub fn grid_clock(answer: &json::Object) -> Option<(i64, f64)> {
    let tick = match json::get(answer, "tick") {
        Some(Value::Int(t)) if *t >= 0 => *t,
        _ => return None,
    };
    let rate = match json::get(answer, "tickRateMs") {
        Some(Value::Int(n)) => Some(*n as f64),
        Some(Value::Float(x)) => Some(*x),
        Some(Value::BigInt(t)) => Some(if t.starts_with('-') { f64::MIN } else { f64::MAX }),
        _ => None,
    };
    let wait = match rate {
        // `rate <= 0` is false for NaN, and Python's min/max then keep the upper bound
        Some(r) if r <= 0.0 => GRID_DEFAULT_WAIT,
        Some(r) => (r / 1000.0 / LOOKS_PER_TICK).min(MAX_WAIT).max(MIN_WAIT),
        None => GRID_DEFAULT_WAIT,
    };
    Some((tick, wait))
}

/// What one look at the Grid's clock leads to (`clock_follower.follow_once`).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct GridLook {
    /// The tick to deliver now, if any.
    pub deliver: Option<i64>,
    /// The clock went back: the Grid restarted, so the cycle markers start over first.
    pub restarted: bool,
    pub wait: f64,
}

/// One look, given the last tick delivered. `last` takes the new tick before it is delivered, so
/// a tick that then fails is not retried. Ticks not looked at are never delivered (P-GRIDTICK).
pub fn follow_step(last: &mut Option<i64>, clock: Option<(i64, f64)>) -> GridLook {
    let Some((tick, wait)) = clock else { return GridLook { deliver: None, restarted: false, wait: GRID_ERROR_WAIT } };
    if *last == Some(tick) {
        return GridLook { deliver: None, restarted: false, wait };
    }
    let restarted = last.is_some_and(|l| tick < l);
    *last = Some(tick);
    GridLook { deliver: Some(tick), restarted, wait }
}
