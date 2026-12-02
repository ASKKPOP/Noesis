"""Property tests for the Brain handler on its own clock
(P-OWNCLOCK-01 handler half, P-OWNCLOCK-04, P-OWNCLOCK-05).

Generated inputs only. The same IDs mark the TLA+ invariants in
verification/tla/OwnClock.tla and the Lean theorems in
verification/lean/Verification/OwnClock.lean.

What runs for real: BrainHandler.use_own_clock, own_tick, on_tick, the planner and
decision dispatch in _on_tick, _run_planner_cycle, _run_decision_cycle. The model is
a fake whose replies wait until the test releases them, so a "slow local model" is
generated, not assumed. The Grid wire is a spy that records any call.

Seed: set PBT_SEED to repeat a run; it is printed either way.
Cases per property: PBT_CASES (default 1000).
"""
from __future__ import annotations

import asyncio
import json
import os
import random
from typing import Any
from unittest.mock import MagicMock

from hypothesis import HealthCheck, given, seed, settings
from hypothesis import strategies as st

from noesis_brain.llm.types import LLMResponse

from test.peer_inbox_support import make_handler

SEED = int(os.environ.get("PBT_SEED") or random.SystemRandom().randrange(2**32))
CASES = int(os.environ.get("PBT_CASES") or 1000)
print(f"[own clock handler properties] PBT_SEED={SEED} PBT_CASES={CASES}")

pbt = settings(
    max_examples=CASES, deadline=None, database=None,
    suppress_health_check=[HealthCheck.too_slow, HealthCheck.data_too_large],
)


class SlowModel:
    """Each generate() waits for a release; counts how many are open at once."""

    def __init__(self, replies: list[str]) -> None:
        self.replies = replies
        self.open = 0
        self.max_open = 0
        self.calls = 0
        self.gates: list[asyncio.Event] = []
        self.supports_tools = False

    async def generate(self, prompt: str, options: Any = None) -> LLMResponse:
        self.calls += 1
        self.open += 1
        self.max_open = max(self.max_open, self.open)
        gate = asyncio.Event()
        self.gates.append(gate)
        try:
            await gate.wait()
        finally:
            self.open -= 1
        text = self.replies[(self.calls - 1) % len(self.replies)] if self.replies else ""
        return LLMResponse(text=text, model="m", provider="mock", usage={})

    def release_one(self) -> None:
        for g in self.gates:
            if not g.is_set():
                g.set()
                return


class WireSpy:
    def __init__(self) -> None:
        self.calls: list[str] = []

    def __getattr__(self, name: str) -> Any:
        async def call(*_a: Any, **_k: Any) -> Any:
            self.calls.append(name)
            return {}
        return call


def _own_handler(model: Any) -> Any:
    h = make_handler("did:noesis:nous:june")
    h.llm = model
    h._mind_awake = _always_awake  # type: ignore[method-assign]
    assert h.use_own_clock() is True
    return h


async def _always_awake(_tick: int) -> bool:
    return True


decision_replies = st.one_of(
    st.builds(lambda t: json.dumps({"action": "speak", "text": t}), st.text(max_size=40)),
    st.builds(lambda to: json.dumps({"action": "move", "to": to}), st.text(max_size=10)),
    st.builds(lambda n, c: json.dumps({"action": "work_task", "note": n, "completed": c}),
              st.text(max_size=20), st.booleans()),
    st.builds(lambda n: json.dumps({"action": "rest", "note": n}), st.text(max_size=20)),
    st.just(json.dumps({"tasks": ["read", "write"]})),
    st.text(max_size=30),
)

# A run: a sequence of events — a tick of the own clock (with a step of 1..40 ticks)
# or the model answering one open call.
events = st.lists(
    st.one_of(st.tuples(st.just("tick"), st.integers(min_value=1, max_value=40)),
              st.tuples(st.just("answer"), st.just(0))),
    min_size=1, max_size=40,
)


async def _drive(h: Any, model: SlowModel, evs: list[tuple[str, int]]) -> None:
    tick = 0
    for kind, step in evs:
        if kind == "tick":
            tick += step
            await h.own_tick({"tick": tick, "epoch": 0})
        else:
            model.release_one()
        for _ in range(3):
            await asyncio.sleep(0)
    await _settle(model)


async def _settle(model: SlowModel) -> None:
    """Answer every call until none is open or about to open."""
    for _ in range(200):
        for _ in range(5):
            await asyncio.sleep(0)
        if model.open == 0 and all(g.is_set() for g in model.gates):
            return
        model.release_one()
    raise AssertionError("model calls never settled")


@seed(SEED)
@pbt
@given(replies=st.lists(decision_replies, min_size=1, max_size=6), evs=events)
def test_one_mind_step_at_a_time(replies: list[str], evs: list[tuple[str, int]]) -> None:
    """P-OWNCLOCK-04: however slow the model, at most one planner or decision step is
    in flight; and once it ends, the guard is clear again."""
    model = SlowModel(replies)
    h = _own_handler(model)
    asyncio.run(_drive(h, model, evs))
    assert model.max_open <= 1, model.max_open
    assert h._mind_step_inflight is False


@seed(SEED)
@pbt
@given(replies=st.lists(decision_replies, min_size=1, max_size=6), evs=events)
def test_off_grid_nothing_is_posted(replies: list[str], evs: list[tuple[str, int]]) -> None:
    """P-OWNCLOCK-05: on the own clock no call reaches a Grid, whatever the model says;
    a non-empty `speak` is kept as a private memory instead."""
    model = SlowModel(replies)
    h = _own_handler(model)
    spy = WireSpy()
    h._own_wire_spy = spy  # nothing may set _grid_wire_client on the own clock
    asyncio.run(_drive(h, model, evs))
    assert h._grid_wire_client is None
    assert spy.calls == []
    said = [c.kwargs["content"] for c in h.memory.record_event.call_args_list
            if str(c.kwargs.get("content", "")).startswith("Wanted to say:")]
    for content in said:
        assert content.startswith('Wanted to say: "') and content.endswith('"')


def test_speak_off_grid_becomes_memory() -> None:
    model = SlowModel([json.dumps({"action": "speak", "text": "  hello there  "})])
    h = _own_handler(model)

    async def go() -> None:
        await h.own_tick({"tick": 25, "epoch": 0})
        await _settle(model)

    goal = h.telos.top_priority(1)[0]
    h._goal_ledger.add_tasks(goal.description, ["say hello"], tick=1)
    asyncio.run(go())
    contents = [c.kwargs["content"] for c in h.memory.record_event.call_args_list]
    assert 'Wanted to say: "hello there"' in contents


@seed(SEED)
@pbt
@given(ticks=st.lists(st.integers(min_value=0, max_value=10**6), min_size=1, max_size=10),
       wired=st.booleans())
def test_one_clock(ticks: list[int], wired: bool) -> None:
    """P-OWNCLOCK-01 (handler half): with a Grid configured the own clock is refused and
    outside ticks keep working; once the own clock is chosen, no outside tick reaches
    the mind."""
    h = make_handler("did:noesis:nous:june")
    entered: list[int] = []

    async def fake_on_tick(params: dict[str, Any]) -> list[dict[str, Any]]:
        entered.append(params["tick"])
        return []

    h._on_tick = fake_on_tick  # type: ignore[method-assign]
    if wired:
        h._grid_wire_client = MagicMock()
    chose = h.use_own_clock()
    assert chose is (not wired)

    async def go() -> None:
        for t in ticks:
            await h.on_tick({"tick": t, "epoch": 0})

    asyncio.run(go())
    if wired:
        assert entered == ticks
        assert h._tick_source == "external"
    else:
        assert entered == []
        asyncio.run(h.own_tick({"tick": 1, "epoch": 0}))
        assert entered == [1]


def test_wired_brain_keeps_its_gate() -> None:
    """A Brain neither wired nor on its own clock never plans or decides (as before)."""
    h = make_handler("did:noesis:nous:x")
    assert h._should_run_decision_cycle(10_000) is False
    assert h._should_run_planner_cycle(10_000) is False
