"""Start-up of the own clock (P-OWNCLOCK-01 process half, P-OWNCLOCK-06).

What runs for real: BrainApp.start/stop, the own clock loop and BrainHandler. The
RPC server is a stand-in (no socket); time is driven by the test.

Seed: set PBT_SEED to repeat a run; it is printed either way.
Cases per property: PBT_CASES (default 1000; this file's liveness property uses 1/10 of it,
each case runs a whole Brain loop).
"""
from __future__ import annotations

import asyncio
import json
import os
import random
from typing import Any
from unittest.mock import AsyncMock, MagicMock

import pytest
from hypothesis import HealthCheck, given, seed, settings
from hypothesis import strategies as st

from noesis_brain.__main__ import BrainApp
from noesis_brain.llm.types import LLMResponse
from noesis_brain.own_clock import run_own_clock

from test.peer_inbox_support import make_handler

SEED = int(os.environ.get("PBT_SEED") or random.SystemRandom().randrange(2**32))
CASES = int(os.environ.get("PBT_CASES") or 1000)
print(f"[own clock startup properties] PBT_SEED={SEED} PBT_CASES={CASES}")


def _app(handler: Any) -> BrainApp:
    rpc = MagicMock()
    rpc.start = AsyncMock()
    rpc.stop = AsyncMock()
    return BrainApp(handler=handler, rpc=rpc, nous_name="june")


async def _start_stop(app: BrainApp) -> asyncio.Task | None:  # type: ignore[type-arg]
    await app.start()
    task = app._own_clock_task
    await app.stop()
    return task


def test_no_switch_no_own_clock_and_outside_ticks_work(monkeypatch: pytest.MonkeyPatch) -> None:
    """A server Brain (no GRID_URL, no switch) behaves as before."""
    monkeypatch.delenv("BRAIN_OWN_CLOCK", raising=False)
    h = make_handler("did:noesis:nous:server")
    app = _app(h)
    assert asyncio.run(_start_stop(app)) is None
    assert h._tick_source == "external"
    assert asyncio.run(h.on_tick({"tick": 5, "epoch": 0}))  # the socket tick reaches the mind


def test_switch_without_grid_starts_own_clock_and_refuses_outside(monkeypatch: pytest.MonkeyPatch, tmp_path: Any) -> None:
    monkeypatch.setenv("BRAIN_OWN_CLOCK", "on")
    monkeypatch.setenv("BRAIN_DATA_DIR", str(tmp_path))
    h = make_handler("did:noesis:nous:june")
    app = _app(h)

    async def go() -> None:
        await app.start()
        assert app._own_clock_task is not None
        await asyncio.sleep(0.05)  # the first tick is delivered at once
        assert await h.on_tick({"tick": 99, "epoch": 0}) == []
        await app.stop()
        assert app._own_clock_task is None

    asyncio.run(go())
    assert h._tick_source == "own"
    assert json.loads((tmp_path / "clock.json").read_text())["tick"] == 1


def test_switch_with_grid_keeps_the_grid_clock(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("BRAIN_OWN_CLOCK", "on")
    h = make_handler("did:noesis:nous:joined")
    h._grid_wire_client = MagicMock()
    app = _app(h)

    async def go() -> None:
        app._start_own_clock()
        assert app._own_clock_task is None

    asyncio.run(go())
    assert h._tick_source == "external"


@seed(SEED)
@settings(max_examples=max(50, CASES // 10), deadline=None, database=None,
          suppress_health_check=[HealthCheck.too_slow])
@given(
    period=st.sampled_from([5.0, 30.0, 600.0]),
    first_reply=st.sampled_from([
        json.dumps({"tasks": ["read the notes", "write a page"]}),
        json.dumps({"action": "rest", "note": "tired"}),
        "not json at all",
    ]),
)
def test_goal_eventually_decides(period: float, first_reply: str) -> None:
    """P-OWNCLOCK-06: on the own clock, with a goal and a model that answers, a decision
    step starts within the planner + 20-tick decision cooldown, whatever the planner said."""
    h = make_handler("did:noesis:nous:june")
    purposes: list[str] = []
    replies = [first_reply, json.dumps({"tasks": ["read the notes"]})]

    async def generate(prompt: str, options: Any = None) -> LLMResponse:
        purposes.append(getattr(options, "purpose", ""))
        text = replies.pop(0) if replies else json.dumps({"action": "rest", "note": "ok"})
        return LLMResponse(text=text, model="m", provider="mock", usage={})

    h.llm = MagicMock()
    h.llm.generate = generate
    h.llm.supports_tools = False

    async def awake(_t: int) -> bool:
        return True

    h._mind_awake = awake  # type: ignore[method-assign]
    assert h.use_own_clock()
    clock = {"t": 1_000_000.0, "looks": 0}

    async def sleep(_s: float) -> None:
        clock["t"] += period  # one tick per look
        clock["looks"] += 1
        for _ in range(5):
            await asyncio.sleep(0)
        if "decision" in purposes or clock["looks"] > 260:
            raise asyncio.CancelledError

    async def go() -> None:
        try:
            await run_own_clock(h.own_tick, None, period, now=lambda: clock["t"], sleep=sleep)
        except asyncio.CancelledError:
            pass

    asyncio.run(go())
    assert "decision" in purposes, (purposes, clock["looks"])
    # The planner may refill once (cooldown 200 ticks); a decision follows within 20 ticks
    # of the ledger holding a task.
    assert clock["looks"] <= 225
