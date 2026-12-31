"""The property replay must keep its memory order even on a slow Grid."""
import asyncio
import json
import os
import sys
from pathlib import Path

from unittest.mock import Mock, patch

import pytest
from aiohttp import web
from hypothesis import given, seed, settings, strategies as st

sys.path.insert(0, str(Path(__file__).parent.parent))
from scripts import parity_grid_property as replay  # noqa: E402
from scripts.record_parity_fixtures import FIXTURE_DIR  # noqa: E402

pytestmark = pytest.mark.usefixtures("stage0_open")


def test_slow_property_refusal_precedes_reflection(monkeypatch: pytest.MonkeyPatch) -> None:
    spec = next(s for s in replay.SCENARIOS if s["name"] == "memory_lessons")
    recorded = json.loads((FIXTURE_DIR / "ticks_grid_property.json").read_text(encoding="utf-8"))
    expected = next(s for s in recorded["scenarios"] if s["name"] == spec["name"])
    grid = replay._World._grid
    delayed = []

    async def slow_grid(self: replay._World, request: web.Request) -> web.Response:
        if request.method == "POST" and request.path.startswith(replay.LAND_PREFIX):
            if json.loads(self.clock[1])["tick"] == 301:
                delayed.append(301)
                await asyncio.sleep(replay.REFLECTION_HELD_S + 0.1)
        return await grid(self, request)

    monkeypatch.setattr(replay._World, "_grid", slow_grid)
    monkeypatch.setattr(replay, "SCENARIOS", [spec])
    actual = replay.ticks_grid_property_fixture()["scenarios"][0]
    assert delayed == [301]
    assert actual["steps"] == expected["steps"]


SEED = int(os.environ.get("PBT_SEED", "614301"))


@seed(SEED)
@settings(max_examples=1000, deadline=None)
@given(st.lists(st.integers(0, 12), min_size=1, max_size=12))
def test_replay_waits_for_idle(schedule: list[int]) -> None:
    """P-PROPERTY-07. Each tick takes zero or more scheduler turns to finish."""
    async def run() -> None:
        world = replay._World({})
        world.handler = Mock()

        async def advance(_delay: float) -> None:
            nonlocal remaining
            assert remaining > 0
            remaining -= 1
            world.handler._property_inflight = remaining > 0

        with patch.object(replay.asyncio, "sleep", advance):
            for remaining in schedule:
                world.handler._property_inflight = remaining > 0
                await world._wait_for_property()
                assert remaining == 0, f"PBT_SEED={SEED}"

    asyncio.run(run())
