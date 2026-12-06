"""One economic cycle at a time (decision D2): a model slower than the cooldown must not start a
second one, which could pay the same debt or due twice before the first answer is in."""
import asyncio
from unittest.mock import AsyncMock, MagicMock

import pytest

from test.test_conversation_cycle import _handler


def test_no_second_cycle_while_one_runs():
    h = _handler()
    h._grid_wire_client = MagicMock()
    assert h._should_run_economic_cycle(10) is True
    h._econ_inflight = True
    assert h._should_run_economic_cycle(10_000) is False


@pytest.mark.asyncio
async def test_the_guard_is_given_back_when_the_cycle_ends_or_fails():
    h = _handler()
    quiet = MagicMock(fetch_dues=AsyncMock(return_value=[]),
                      fetch_open_rfps=AsyncMock(return_value=[]),
                      fetch_ious=AsyncMock(return_value={"i_owe": []}))
    down = MagicMock(fetch_dues=AsyncMock(side_effect=RuntimeError("down")))
    for wire in (quiet, down):
        h._grid_wire_client, h._econ_inflight = wire, True
        await h._run_economic_cycle(10)
        assert h._econ_inflight is False


@pytest.mark.asyncio
async def test_a_tick_during_a_slow_cycle_starts_no_second_one():
    h = _handler()
    asked, answer, calls = asyncio.Event(), asyncio.Event(), []

    async def dues():
        calls.append(1)
        asked.set()
        await answer.wait()
        return []

    h._grid_wire_client = MagicMock(fetch_dues=dues,
                                    fetch_open_rfps=AsyncMock(return_value=[]),
                                    fetch_ious=AsyncMock(return_value={"i_owe": []}))
    h._mind_awake = AsyncMock(return_value=True)
    for name in ("planner", "decision", "tool", "reveal", "conversation", "work", "peer_inbox",
                 "social", "property", "reflection"):
        if hasattr(h, f"_should_run_{name}_cycle"):
            setattr(h, f"_should_run_{name}_cycle", lambda tick: False)
    await h.on_tick({"tick": 100})
    await asked.wait()
    assert h._econ_inflight is True
    await h.on_tick({"tick": 100 + h._ECON_COOLDOWN_TICKS})
    await asyncio.sleep(0)
    assert len(calls) == 1
    answer.set()
    for _ in range(100):
        if not h._econ_inflight:
            break
        await asyncio.sleep(0.01)
    assert h._econ_inflight is False


@pytest.mark.parametrize("price,bids", [("300", True), ("６００", False), ("²", False), ("٣", False)])
def test_a_price_is_ascii_digits_only(price, bids):
    """The Grid takes /^\\d+$/ (ASCII): anything else is a refusal paid for with a thought."""
    h = _handler()
    action = h._economic_action_from_decision(
        {"action": "bid_rfp", "notice_id": "n", "price_wei": price, "artifact_spec": "x"},
        None, [{"notice_id": "n", "budget_wei": "5000"}], 0)
    assert (action is not None) is bids
