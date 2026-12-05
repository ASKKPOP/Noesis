"""One work cycle at a time, and no wait that outlives a Grid restart (P-NOUSWORK-04).

The model of it is verification/tla/GridWork.tla; the Rust Brain's own tests are
brain-rs/server/tests/grid_work_properties.rs.
"""
import asyncio
from unittest.mock import AsyncMock, MagicMock

import pytest

from noesis_brain.work_cycle import WorkCycle
from test.test_conversation_cycle import _handler

ME = "did:civic:noesis:sophia"
CARD = {"work_id": "00000000-0000-4000-8000-000000000001", "stage": "goal", "builder": ME, "version": 3, "goal": "g"}


def _wire(cards=()):
    wire = MagicMock()
    wire.civic_did = ME
    wire.fetch_works = AsyncMock(side_effect=lambda role: list(cards) if role == "builder" else [])
    wire.post_work_step = AsyncMock(return_value=None)
    return wire


def test_no_second_cycle_while_one_runs():
    h = _handler()
    h._grid_wire_client = _wire()
    assert h._should_run_work_cycle(10) is True
    h._work_inflight = True
    assert h._should_run_work_cycle(10_000) is False


@pytest.mark.asyncio
async def test_the_guard_is_given_back_when_the_cycle_ends_or_fails():
    h = _handler()
    for wire in (_wire(), MagicMock(fetch_works=AsyncMock(side_effect=RuntimeError("down")), civic_did=ME)):
        h._grid_wire_client, h._work_cycle, h._work_inflight = wire, None, True
        await h._run_work_cycle(10)
        assert h._work_inflight is False


@pytest.mark.asyncio
async def test_a_grid_restart_forgets_the_waits():
    wire = _wire([CARD])
    h = _handler()
    h._grid_wire_client = wire
    h._work_cycle = WorkCycle(wire, AsyncMock(return_value="no idea"), AsyncMock())
    await h._work_cycle.run(5000)
    assert h._work_cycle._wait_until == {CARD["work_id"]: 5120}
    h.reset_tick_markers()
    assert h._work_cycle._wait_until == {}
    assert h._last_work_tick == -10_000


@pytest.mark.asyncio
async def test_a_cycle_running_across_a_restart_leaves_no_wait_of_the_old_count():
    asked, answer = asyncio.Event(), asyncio.Event()

    async def think(_prompt: str) -> str:
        asked.set()
        await answer.wait()
        return "no idea"

    cycle = WorkCycle(_wire([CARD]), think, AsyncMock())
    running = asyncio.ensure_future(cycle.run(5000))
    await asked.wait()
    cycle.forget_waits()
    answer.set()
    await running
    assert cycle._wait_until == {}


def test_a_restart_before_the_first_cycle_is_fine():
    h = _handler()
    h._work_cycle = None
    h.reset_tick_markers()
