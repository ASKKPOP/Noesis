"""One property cycle at a time (decision D2): a model slower than the cooldown must not start a
second one, which could buy or build twice before the first answer is in."""
import asyncio
from unittest.mock import AsyncMock, MagicMock

import pytest

from noesis_brain import property_logic
from test.test_conversation_cycle import _handler

pytestmark = pytest.mark.usefixtures("stage0_open")


def test_no_second_cycle_while_one_runs():
    h = _handler()
    h._property_cycle_enabled = True
    h._grid_wire_client = MagicMock()
    assert h._should_run_property_cycle(10) is True
    h._property_inflight = True
    assert h._should_run_property_cycle(10_000) is False


@pytest.mark.asyncio
async def test_the_guard_is_given_back_when_the_cycle_ends_or_fails():
    h = _handler()
    quiet = MagicMock(fetch_parcels=AsyncMock(return_value=[]), fetch_account=AsyncMock(return_value={}),
                      civic_did="did:civic:genesis:0001")
    down = MagicMock(fetch_parcels=AsyncMock(side_effect=RuntimeError("down")))
    for wire in (quiet, down, None):
        h._grid_wire_client, h._property_inflight = wire, True
        await h._run_property_cycle(10)
        assert h._property_inflight is False


@pytest.mark.asyncio
async def test_a_tick_during_a_slow_cycle_starts_no_second_one():
    h = _handler()
    h._property_cycle_enabled = True
    asked, answer, calls = asyncio.Event(), asyncio.Event(), []

    async def account():
        calls.append(1)
        asked.set()
        await answer.wait()
        return {}

    # the world sight reads the parcels and the objects on its own; only the cycle reads the account
    h._grid_wire_client = MagicMock(fetch_parcels=AsyncMock(return_value=[]), fetch_objects=AsyncMock(return_value=[]),
                                    fetch_account=account, civic_did="did:civic:genesis:0001")
    h._mind_awake = AsyncMock(return_value=True)
    for name in ("planner", "decision", "tool", "reveal", "conversation", "work", "peer_inbox",
                 "social", "economic", "reflection"):
        if hasattr(h, f"_should_run_{name}_cycle"):
            setattr(h, f"_should_run_{name}_cycle", lambda tick: False)
    await h.on_tick({"tick": 100})
    await asked.wait()
    assert h._property_inflight is True
    await h.on_tick({"tick": 100 + h._PROPERTY_COOLDOWN_TICKS})
    await asyncio.sleep(0)
    assert len(calls) == 1
    answer.set()
    for _ in range(100):
        if not h._property_inflight:
            break
        await asyncio.sleep(0.01)
    assert h._property_inflight is False


@pytest.mark.parametrize("account,want", [
    ({"balance_wei": "1000"}, 1000), ({"balance_wei": 7}, 7), ({"balance_wei": "６００"}, 0),
    ({"balance_wei": "²"}, 0), ({"balance_wei": "-5"}, 0), ({"balance_wei": -5}, 0),
    ({"balance_wei": True}, 0), ({"balance_wei": 1000.9}, 0), ({"balance_wei": None}, 0),
    ({"balance_wei": "1" * 4301}, 0), ({}, 0), ([1], 0), (None, 0)])
def test_a_balance_is_ascii_digits_only(account, want):
    assert property_logic.balance_of(account) == want
