"""A Nous's own clock — ticks for a Brain that does not join a Grid.

A Brain thinks only when something calls `on_tick`. On a Grid that is the Grid
(socket bridge, firehose, or the clock follower in wire/clock_follower.py). A Nous
that does not join a Grid — the owner's local Nous on the Mac with "This Nous joins
the Grid" off — had no tick at all: no reminder, no scheduled task, no reflection,
no planning. This module is the clock such a Nous keeps for itself.

Which clock runs is chosen once, when the Brain starts (spec option A): the own
clock runs only when `BRAIN_OWN_CLOCK=on` and no Grid is configured. It is never
inferred from a missing GRID_URL, because Brains on the shared server have none
and are driven over the socket.

Tick numbers are periods of wall time, kept in `<BRAIN_DATA_DIR>/clock.json`:

  - they strictly increase, across restarts and when the wall clock is set back;
  - ticks missed while the machine slept or the Brain was stopped are skipped,
    never replayed: one look delivers at most one tick;
  - a tick that fails is not retried (the number is saved before delivery).

Design: docs/superpowers/specs/2026-12-02-nous-own-clock-design.md
Properties: P-OWNCLOCK-02, P-OWNCLOCK-03 (verification/PROPERTIES.md)
"""

from __future__ import annotations

import asyncio
import json
import logging
import math
import os
import tempfile
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Awaitable, Callable, TypeGuard

log = logging.getLogger(__name__)

__all__ = [
    "DEFAULT_PERIOD", "MIN_PERIOD", "MAX_PERIOD", "ClockState", "own_clock_enabled", "parse_period",
    "next_due", "load_state", "save_state", "look_wait", "run_own_clock",
]

DEFAULT_PERIOD = 30.0  # the Grid's own default tick (grid/src/clock/ticker.ts)
MIN_PERIOD = 5.0
MAX_PERIOD = 3600.0
_LOOKS_PER_TICK = 4
_MIN_WAIT, _MAX_WAIT = 1.0, 15.0


@dataclass(frozen=True)
class ClockState:
    """The last tick delivered and the wall time (unix seconds) it was delivered at."""

    tick: int
    at: float


def own_clock_enabled(raw: str | None) -> bool:
    return (raw or "").strip().lower() == "on"


def parse_period(raw: str | None) -> float:
    """Seconds per tick from BRAIN_OWN_CLOCK_SECONDS: 5–3600, otherwise the default."""
    if raw is None or not raw.strip():
        return DEFAULT_PERIOD
    try:
        value = float(raw.strip())
    except ValueError:
        value = math.nan
    if not math.isfinite(value) or not (MIN_PERIOD <= value <= MAX_PERIOD):
        log.warning("[Brain] BRAIN_OWN_CLOCK_SECONDS=%r is not 5–3600; using %s", raw, DEFAULT_PERIOD)
        return DEFAULT_PERIOD
    return value


def next_due(state: ClockState | None, now: float, period: float) -> int | None:
    """The tick to deliver now, or None. At most one per look; never at or below the last."""
    if state is None:
        return 1
    if now < state.at:
        return None  # the wall clock went back: wait until it passes the last tick again
    due = state.tick + math.floor((now - state.at) / period)
    return due if due > state.tick else None


def _is_count(value: Any) -> TypeGuard[int]:
    return isinstance(value, int) and not isinstance(value, bool) and value >= 0


def _is_time(value: Any) -> TypeGuard[int | float]:
    return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value)


def load_state(path: Path | None, now: float) -> ClockState | None:
    """The saved clock, or None when there is none. Never raises.

    A damaged file keeps whatever tick it still states (so no number is ever used twice)
    and restarts the period count from `now`."""
    if path is None or not path.exists():
        return None
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError, UnicodeDecodeError) as exc:
        log.warning("[Brain] own clock file unreadable (%s); counting on from 0", exc)
        return ClockState(0, now)
    tick = data.get("tick") if isinstance(data, dict) else None
    at = data.get("at") if isinstance(data, dict) else None
    if _is_count(tick) and _is_time(at):
        return ClockState(tick, float(at))
    log.warning("[Brain] own clock file damaged (%r); counting on from tick %s", data, tick if _is_count(tick) else 0)
    return ClockState(tick if _is_count(tick) else 0, now)


def save_state(path: Path | None, state: ClockState) -> None:
    """Write the clock atomically (temp file + rename). No data folder: nothing to write."""
    if path is None:
        return
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(prefix=".clock-", suffix=".json", dir=path.parent)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump({"tick": state.tick, "at": state.at}, f)
        os.replace(tmp, path)
    except BaseException:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise


def look_wait(period: float) -> float:
    """Seconds between two looks: a quarter tick, within [1, 15]."""
    return max(_MIN_WAIT, min(_MAX_WAIT, period / _LOOKS_PER_TICK))


Deliver = Callable[[dict[str, Any]], Awaitable[Any]]
Sleep = Callable[[float], Awaitable[Any]]


async def run_own_clock(
    deliver: Deliver,
    path: Path | None,
    period: float,
    *,
    now: Callable[[], float] = time.time,
    sleep: Sleep = asyncio.sleep,
) -> None:
    """Tick until cancelled. A tick that fails is logged and not retried; the loop goes on."""
    state = load_state(path, now())
    while True:
        try:
            t = now()
            due = next_due(state, t, period)
            if due is not None:
                state = ClockState(due, t)
                save_state(path, state)  # before delivery: a failing tick is not retried
                await deliver({"tick": due, "epoch": 0})
        except asyncio.CancelledError:
            raise
        except Exception as exc:  # the mind must keep its clock
            log.warning("[Brain] own clock tick failed: %s", exc)
        await sleep(look_wait(period))
