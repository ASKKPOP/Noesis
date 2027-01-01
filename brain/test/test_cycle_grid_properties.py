"""P-CYCLEGRID-01..02 on the real BrainHandler mind cycles (_run_decision_cycle, _use_grid,
_run_tool_cycle) and ToolRunner, over generated Grids (off, a catalog that cannot be read, a catalog of
generated tools), models with and without tools, any decision answer and any tool-loop script.

01: a cycle is offered the Grid exactly when its tools are usable (on a Grid, a model with tools, a
catalog with tools). Otherwise the decision prompt and the research prompt and tool list are what they
were without this feature.
02: ``use_grid`` runs a loop only when it was offered: only the Grid's tools, at most six model turns;
what ran is mirrored to the Grid as digests only (also when the model then fails), a memory of using the Grid is written only when a call
ran, and the step is released in every case.

Same rules as verification/tla/CycleGrid.tla and verification/lean/Verification/CycleGrid.lean. Model
and Grid client are stand-ins (I/O only). Seed PBT_SEED; cases PBT_CASES (default 1000).
"""
from __future__ import annotations

import asyncio
import hashlib
import json
import os
import random
from typing import Any
from unittest.mock import AsyncMock

from hypothesis import HealthCheck, given, seed, settings
from hypothesis import strategies as st

from noesis_brain.llm.base import LLMError
from noesis_brain.llm.types import LLMResponse, ToolCall, ToolSpec
from noesis_brain.prompts.decision import build_decision_prompt
from noesis_brain.rpc.handler import CYCLE_GRID_NOTE
from noesis_brain.tools.grid_catalog import CATALOG_PATH
from noesis_brain.tools.registry import ToolRegistry

from test.peer_inbox_support import make_handler
from test.test_grid_relay_properties import BASE, _Resp, _Wire
import pytest

pytestmark = pytest.mark.usefixtures("stage0_open")

SEED = int(os.environ.get("PBT_SEED") or random.SystemRandom().randrange(2**32))
CASES = int(os.environ.get("PBT_CASES") or 1000)
SETTINGS = settings(max_examples=CASES, deadline=None, suppress_health_check=list(HealthCheck))
print(f"[test_cycle_grid_properties] PBT_SEED={SEED} PBT_CASES={CASES}")

OPTION = '"action": "use_grid"'
RESEARCH = "You are an autonomous Nous. Research and compute concisely using your tools."
ANSWER = "SECRET-ANSWER-OF-THE-GRID"

_names = st.sampled_from(["civic_account", "dues_pay", "cafe_x", "calc"])
_catalog = st.lists(_names, max_size=4, unique=True)
_place = st.sampled_from(["off", "catalog", "catalog", "catalog", "404", "garbage"])
_model_calls = st.lists(st.lists(st.sampled_from(["civic_account", "dues_pay", "cafe_x", "calc", "goal_add"]), min_size=1, max_size=2), max_size=8)
# None: the model fails at that turn
_final = st.one_of(st.none(), st.sampled_from(["", "I paid.", "Nothing to do."]), st.text(max_size=30))
_action = st.sampled_from(["use_grid", "use_grid", "use_grid", "rest", "work_task", "speak", "move", "fly"])


class _Grid:
    def __init__(self, status: int, body: str) -> None:
        self.status, self.body, self.calls = status, body, []

    async def request(self, method: str, url: str, params: Any = None, json: Any = None, headers: Any = None) -> _Resp:
        self.calls.append((method, url))
        if url == BASE + CATALOG_PATH:
            return _Resp(self.status, self.body)
        return _Resp(200, ANSWER)


class _Model:
    def __init__(self, tools: bool, action: str, calls: list[list[str]], final: str | None) -> None:
        self.supports_tools, self.action, self.calls, self.final = tools, action, list(calls), final
        self.prompts: list[tuple[str, str]] = []
        self.turns: list[tuple[str, str, list[str]]] = []

    async def generate(self, prompt: str, opts: Any) -> LLMResponse:
        self.prompts.append((prompt, opts.system_prompt))
        return LLMResponse(text=json.dumps({"action": self.action, "note": "look", "text": "hi"}), model="m", provider="mock", usage={})

    async def generate_with_tools(self, messages: list[dict], tools: list[Any], opts: Any) -> LLMResponse:
        self.turns.append((opts.system_prompt, messages[0]["content"], [t.name for t in tools]))
        if self.calls:
            return LLMResponse(text="", model="m", provider="mock", usage={}, stop_reason="tool_use",
                               tool_calls=[ToolCall(id=f"c{i}", name=n, input={}) for i, n in enumerate(self.calls.pop(0))])
        if self.final is None:
            raise LLMError("x", "down")
        return LLMResponse(text=self.final, model="m", provider="mock", usage={}, stop_reason="end_turn")


def _handler(place: str, catalog: list[str], model: _Model) -> tuple[Any, _Grid | None, Any]:
    h = make_handler("did:noesis:nous:june")
    body = json.dumps({"version": 1, "refusals": {}, "tools": [
        {"name": n, "kind": "act", "description": n, "input_schema": {"type": "object", "properties": {}},
         "method": "GET", "path": f"/api/v1/x/{n}"} for n in catalog]})
    grid = None if place == "off" else _Grid(*{"catalog": (200, body), "404": (404, "{}"), "garbage": (200, "<html>")}[place])
    post = AsyncMock()
    wire = None
    if grid is not None:
        wire = _Wire(grid)
        wire.post_actions = post
        wire.fetch_places = AsyncMock(side_effect=RuntimeError("no places"))
    h._grid_wire_client = wire
    h._grid_tools = None
    h.llm = model
    registry = ToolRegistry()
    registry.register(ToolSpec(name="calc", description="calc", input_schema={"type": "object", "properties": {}}), lambda _: "4")
    h._tool_registry = registry
    return h, grid, post


def _usable(place: str, catalog: list[str], tools: bool) -> bool:
    return place == "catalog" and tools and len(catalog) > 0


SEEN = {"offered_use": 0, "unoffered_use": 0, "ran_calls": 0, "no_calls": 0, "failed_after_calls": 0}


@seed(SEED)
@SETTINGS
@given(_place, _catalog, st.booleans(), _action, _model_calls, _final)
def test_p_cyclegrid_01_02_the_decision_step(
    place: str, catalog: list[str], tools: bool, action: str, calls: list[list[str]], final: str
) -> None:
    model = _Model(tools, action, calls, final)
    h, grid, post = _handler(place, catalog, model)
    goal = h._top_goal()
    h._mind_step_inflight = True
    usable = _usable(place, catalog, tools)

    asyncio.run(h._run_decision_cycle(100))

    # P-CYCLEGRID-01: the option is there exactly when usable; else the prompt is the old one
    prompt, system = model.prompts[0]
    assert (OPTION in prompt) == usable
    if not usable:
        assert prompt == build_decision_prompt(goal.description, None, [], None)
    # P-CYCLEGRID-02
    assert h._mind_step_inflight is False
    used = [c.kwargs["content"] for c in h.memory.record_event.call_args_list if c.kwargs["content"].startswith("Used my Grid")]
    acted = [c for c in (grid.calls if grid else []) if c[1] != BASE + CATALOG_PATH]
    if not (usable and action == "use_grid"):
        SEEN["unoffered_use"] += action == "use_grid"
        assert model.turns == [] and used == [] and acted == []
        assert not any(a.get("action_type") == "tool_used" for call in post.await_args_list for a in call.args[0])
        return
    SEEN["offered_use"] += 1
    assert 1 <= len(model.turns) <= 6
    for sys_prompt, user, names in model.turns:
        assert sys_prompt == system + CYCLE_GRID_NOTE.format(grid=h.grid_name)
        assert names == catalog  # the Grid's tools alone
        assert goal.description in user
    asked = [n for round_ in calls[:6] for n in round_]
    assert acted == [("GET", f"{BASE}/api/v1/x/{n}") for n in asked if n in catalog]
    mirrored = [a for call in post.await_args_list for a in call.args[0]]
    assert [a["metadata"]["tool_name"] for a in mirrored] == asked
    for a, n in zip(mirrored, asked):
        assert set(a["metadata"]) == {"tool_name", "output_sha256", "is_error"}
        assert a["metadata"]["is_error"] is (n not in catalog)
        if n in catalog:
            assert a["metadata"]["output_sha256"] == hashlib.sha256(ANSWER.encode()).hexdigest()
    assert ANSWER not in json.dumps(mirrored)
    finished = len(calls) < 6
    SEEN["ran_calls" if asked else "no_calls"] += 1
    SEEN["failed_after_calls"] += bool(asked and finished and final is None)
    assert len(used) == (1 if asked and finished and final else 0)


@seed(SEED)
@SETTINGS
@given(_place, _catalog, _model_calls, _final)
def test_p_cyclegrid_01_the_research_cycle(place: str, catalog: list[str], calls: list[list[str]], final: str) -> None:
    model = _Model(True, "rest", calls, final)
    h, _, post = _handler(place, catalog, model)
    usable = _usable(place, catalog, True)

    asyncio.run(h._run_tool_cycle(100))

    names = ["calc", *[n for n in catalog if n != "calc"]] if usable else ["calc"]
    for system, _, offered in model.turns:
        assert offered == names
        assert system == RESEARCH + (CYCLE_GRID_NOTE.format(grid=h.grid_name) if usable else "")
    assert 1 <= len(model.turns) <= 6
    mirrored = [a["metadata"]["tool_name"] for call in post.await_args_list for a in call.args[0]]
    assert mirrored == ([n for r in calls[:6] for n in r] if place != "off" else [])


def test_p_cyclegrid_01_02_the_runs_above_reached_every_case() -> None:
    assert all(SEEN.values()), SEEN
