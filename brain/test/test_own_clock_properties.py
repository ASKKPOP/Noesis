"""Property tests for a Nous's own clock (P-OWNCLOCK-02, P-OWNCLOCK-03).

Generated inputs only. The same IDs mark the TLA+ invariants in
verification/tla/OwnClock.tla and the Lean theorems in
verification/lean/Verification/OwnClock.lean.

What runs for real: noesis_brain.own_clock (next_due, load_state, save_state,
parse_period, run_own_clock). Time is a generated sequence of wall-clock readings;
`sleep` is replaced so a whole run takes no real time.

Seed: set PBT_SEED to repeat a run; it is printed in the test header either way.
Cases per property: PBT_CASES (default 1000).
"""
from __future__ import annotations

import asyncio
import json
import math
import os
import random
import tempfile
from pathlib import Path
from typing import Any

from hypothesis import HealthCheck, given, seed, settings
from hypothesis import strategies as st

from noesis_brain.own_clock import (
    DEFAULT_PERIOD, MAX_PERIOD, MIN_PERIOD, ClockState, look_wait, load_state, next_due,
    own_clock_enabled, parse_period, run_own_clock, save_state,
)

SEED = int(os.environ.get("PBT_SEED") or random.SystemRandom().randrange(2**32))
CASES = int(os.environ.get("PBT_CASES") or 1000)

pbt = settings(
    max_examples=CASES, deadline=None, database=None,
    suppress_health_check=[HealthCheck.too_slow, HealthCheck.data_too_large],
)


def pytest_report_header() -> str:  # pragma: no cover - shown by pytest -v
    return f"PBT_SEED={SEED} PBT_CASES={CASES}"


print(f"[own clock properties] PBT_SEED={SEED} PBT_CASES={CASES}")

periods = st.sampled_from([5.0, 7.5, 30.0, 61.0, 3600.0])
# One step of the wall clock between two looks: mostly small, sometimes a long sleep,
# sometimes the clock set back.
steps = st.one_of(
    st.floats(min_value=0.0, max_value=20.0),
    st.floats(min_value=20.0, max_value=1_000_000.0),
    st.floats(min_value=-200_000.0, max_value=0.0),
)


class _Stop(Exception):
    pass


async def _run(path: Path | None, period: float, clock: list[float], looks: int) -> list[int]:
    """Drive run_own_clock through `looks` looks; the wall clock reads `clock[i]` on look i."""
    delivered: list[int] = []
    idx = {"i": 0}

    def now() -> float:
        return clock[min(idx["i"], len(clock) - 1)]

    async def sleep(_s: float) -> None:
        idx["i"] += 1
        if idx["i"] >= looks:
            raise _Stop

    async def deliver(params: dict[str, Any]) -> list[Any]:
        delivered.append(params["tick"])
        return []

    try:
        await run_own_clock(deliver, path, period, now=now, sleep=sleep)
    except _Stop:
        pass
    return delivered


def _walk(start: float, deltas: list[float]) -> list[float]:
    out, t = [], start
    for d in deltas:
        t += d
        out.append(t)
    return out


@seed(SEED)
@pbt
@given(
    period=periods,
    runs=st.lists(st.lists(steps, min_size=1, max_size=25), min_size=1, max_size=4),
    start=st.floats(min_value=1e9, max_value=2e9),
)
def test_ticks_strictly_increase_across_restarts(period: float, runs: list[list[float]], start: float) -> None:
    """P-OWNCLOCK-02: delivered tick numbers strictly increase, across restarts (the clock
    file is reloaded) and across wall-clock jumps backwards."""
    with tempfile.TemporaryDirectory() as d:
        path = Path(d) / "clock.json"
        all_ticks: list[int] = []
        t = start
        for deltas in runs:  # each inner list is one Brain process
            clock = _walk(t, [0.0, *deltas])
            t = clock[-1]
            all_ticks += asyncio.run(_run(path, period, clock, len(clock)))
        assert all(a < b for a, b in zip(all_ticks, all_ticks[1:])), all_ticks
        assert all(k >= 1 for k in all_ticks)


@seed(SEED)
@pbt
@given(
    period=periods,
    tick=st.integers(min_value=0, max_value=10**9),
    at=st.floats(min_value=0.0, max_value=2e9),
    gap=st.floats(min_value=-1e7, max_value=1e9),
)
def test_one_tick_per_look_numbered_by_wall_time(period: float, tick: int, at: float, gap: float) -> None:
    """P-OWNCLOCK-03: after any gap one look yields at most one tick, numbered by the
    periods that passed; a gap shorter than a period, or negative, yields none."""
    now = at + gap
    due = next_due(ClockState(tick, at), now, period)
    elapsed = math.floor((now - at) / period) if now >= at else -1
    if elapsed >= 1:
        assert due == tick + elapsed
    else:
        assert due is None


def test_first_tick_is_one() -> None:
    assert next_due(None, 123.0, 30.0) == 1


@seed(SEED)
@pbt
@given(
    period=periods,
    saved=st.integers(min_value=0, max_value=10**6),
    junk=st.one_of(
        st.binary(max_size=40),
        st.sampled_from([
            b'{"tick": true, "at": 1}', b'{"tick": -3, "at": 1}', b'{"tick": "7"}', b'[1,2]',
            b'{"tick": 5', b'null', b'{"at": 3}', b'{"tick": 1e400, "at": 1}', b'{"tick": 4, "at": "x"}',
        ]),
    ),
    keep_tick=st.booleans(),
)
def test_damaged_file_never_lowers_the_count(period: float, saved: int, junk: bytes, keep_tick: bool) -> None:
    """A damaged clock file never makes a tick number repeat: the next tick is above every
    tick the file still states, and the loader never raises."""
    with tempfile.TemporaryDirectory() as d:
        path = Path(d) / "clock.json"
        if keep_tick:
            path.write_text(json.dumps({"tick": saved, "at": "broken"}))
        else:
            path.write_bytes(junk)
        state = load_state(path, now=1000.0)
        ticks = asyncio.run(_run(path, period, [1000.0, 1000.0 + period, 1000.0 + 3 * period], 3))
        assert state is None or state.tick >= 0
        if keep_tick:
            assert ticks and ticks[0] > saved


@seed(SEED)
@pbt
@given(raw=st.one_of(st.none(), st.text(max_size=12), st.floats(allow_nan=True).map(str), st.integers().map(str)))
def test_parse_period(raw: str | None) -> None:
    p = parse_period(raw)
    assert p == DEFAULT_PERIOD or MIN_PERIOD <= p <= MAX_PERIOD
    assert math.isfinite(p)
    assert MIN_PERIOD <= p <= MAX_PERIOD
    w = look_wait(p)
    assert 1.0 <= w <= 15.0


def test_parse_period_examples() -> None:
    assert parse_period(None) == 30.0
    assert parse_period("") == 30.0
    assert parse_period("60") == 60.0
    assert parse_period(" 5 ") == 5.0
    assert parse_period("3600") == 3600.0
    assert parse_period("4.9") == 30.0
    assert parse_period("3601") == 30.0
    assert parse_period("nan") == 30.0
    assert parse_period("inf") == 30.0


def test_switch() -> None:
    assert own_clock_enabled("on") and own_clock_enabled(" ON ")
    for raw in (None, "", "off", "1", "true", "yes", "onn"):
        assert not own_clock_enabled(raw)


def test_save_is_atomic_and_readable() -> None:
    with tempfile.TemporaryDirectory() as d:
        path = Path(d) / "clock.json"
        save_state(path, ClockState(7, 12.5))
        assert load_state(path, now=0.0) == ClockState(7, 12.5)
        assert [p.name for p in Path(d).iterdir()] == ["clock.json"]
        save_state(None, ClockState(1, 1.0))  # no data folder: nothing written, no error


def test_failing_tick_is_not_retried_and_loop_survives() -> None:
    calls: list[int] = []
    clock = [0.0, 30.0, 30.0, 60.0]
    idx = {"i": 0}

    async def sleep(_s: float) -> None:
        idx["i"] += 1
        if idx["i"] >= len(clock):
            raise _Stop

    async def deliver(params: dict[str, Any]) -> list[Any]:
        calls.append(params["tick"])
        raise RuntimeError("model down")

    async def go() -> None:
        try:
            await run_own_clock(deliver, None, 30.0, now=lambda: clock[idx["i"]], sleep=sleep)
        except _Stop:
            pass

    asyncio.run(go())
    assert calls == [1, 2, 3]
