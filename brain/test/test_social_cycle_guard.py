"""One social cycle at a time (decision D2): a model slower than the cooldown must not start a
second one, which could offer and vote the same proposal twice."""
import asyncio
import json
from unittest.mock import AsyncMock, MagicMock

import pytest

from test.test_conversation_cycle import _handler


def test_no_second_cycle_while_one_runs():
    h = _handler()
    h._grid_wire_client = MagicMock()
    assert h._should_run_social_cycle(10) is True
    h._social_inflight = True
    assert h._should_run_social_cycle(10_000) is False


@pytest.mark.asyncio
async def test_the_guard_is_given_back_when_the_cycle_ends_or_fails():
    h = _handler()
    quiet = MagicMock(fetch_open_proposals=AsyncMock(return_value=[]),
                      fetch_relationships=AsyncMock(return_value=[]),
                      fetch_groups_list=AsyncMock(return_value=[]))
    down = MagicMock(fetch_open_proposals=AsyncMock(side_effect=RuntimeError("down")))
    for wire in (quiet, down):
        h._grid_wire_client, h._social_inflight = wire, True
        await h._run_social_cycle(10)
        assert h._social_inflight is False


@pytest.mark.asyncio
async def test_a_tick_during_a_slow_cycle_starts_no_second_one():
    h = _handler()
    asked, answer, calls = asyncio.Event(), asyncio.Event(), []

    async def proposals():
        calls.append(1)
        asked.set()
        await answer.wait()
        return []

    h._grid_wire_client = MagicMock(fetch_open_proposals=proposals,
                                    fetch_relationships=AsyncMock(return_value=[]),
                                    fetch_groups_list=AsyncMock(return_value=[]))
    h._mind_awake = AsyncMock(return_value=True)
    for name in ("planner", "decision", "tool", "reveal", "conversation", "work", "peer_inbox",
                 "economic", "property", "reflection"):
        if hasattr(h, f"_should_run_{name}_cycle"):
            setattr(h, f"_should_run_{name}_cycle", lambda tick: False)
    await h.on_tick({"tick": 100})
    await asked.wait()
    assert h._social_inflight is True
    await h.on_tick({"tick": 100 + h._SOCIAL_COOLDOWN_TICKS})
    await asyncio.sleep(0)
    assert len(calls) == 1
    answer.set()
    for _ in range(100):
        if not h._social_inflight:
            break
        await asyncio.sleep(0.01)
    assert h._social_inflight is False


@pytest.mark.asyncio
async def test_a_vote_needs_a_text_proposal_id():
    """Held under a number, a ballot would be dropped by the next reveal cycle (it looks up text)."""
    for pid, commits in ((7, 0), ("7", 1)):
        h = _handler()
        h.llm = MagicMock(generate=AsyncMock(return_value=MagicMock(
            text=json.dumps({"action": "vote", "proposal_id": pid, "choice": "yes"}))))
        h._grid_wire_client = MagicMock(
            fetch_open_proposals=AsyncMock(return_value=[{"proposal_id": pid, "status": "open", "deadline_tick": 100}]),
            fetch_relationships=AsyncMock(return_value=[]),
            fetch_groups_list=AsyncMock(return_value=[]))
        h._social_inflight = True
        await h._run_social_cycle(10)
        assert len(h._pending_actions) == commits
        assert len(h._governance_state.all_committed()) == commits
