"""P-CHATTOOLS-01..02 on the real BrainHandler.local_tools and local_chat, over generated Grids: off a
Grid, a catalog that cannot be read or offers nothing, or a catalog of generated tools (some sharing an
own tool's name), with a model that has tools or not.

01: the list is exactly what a streamed chat turn then offers the model, in the same order with the same
descriptions; ``kind`` is ``own`` for an own tool, else the catalog's; ``grid`` says whether the
catalog's tools are in it; a model without tools gets an empty list.
02: reading the list asks no model, changes nothing the Nous keeps, and sends a Grid nothing but the
catalog read.

Same rules as verification/tla/LocalTools.tla and verification/lean/Verification/LocalTools.lean. Model
and Grid client are stand-ins (I/O only). Seed PBT_SEED; cases PBT_CASES (default 1000).
"""
from __future__ import annotations

import asyncio
import json
import os
import random
from typing import Any

from hypothesis import HealthCheck, given, seed, settings
from hypothesis import strategies as st

from noesis_brain.llm.types import LLMResponse
from noesis_brain.tools.grid_catalog import CATALOG_PATH

from test.peer_inbox_support import make_handler
from test.test_grid_relay_properties import BASE, _Resp, _Wire
import pytest

pytestmark = pytest.mark.usefixtures("stage0_open")

SEED = int(os.environ.get("PBT_SEED") or random.SystemRandom().randrange(2**32))
CASES = int(os.environ.get("PBT_CASES") or 1000)
SETTINGS = settings(max_examples=CASES, deadline=None, suppress_health_check=list(HealthCheck))
print(f"[test_local_tools_properties] PBT_SEED={SEED} PBT_CASES={CASES}")

OWN = ["my_state", "memory_recent", "goals_list", "goal_add", "goal_drop", "reminder_set", "reminders_list",
       "memory_search", "my_skills", "my_skill_learn", "my_connectors", "ask_owner", "plan_set", "my_settings_set",
       "my_connector_add", "my_connector_remove"]
_grid_name = st.one_of(st.sampled_from(["civic_account", "dues_pay", "act_speak", "cafe_x"]), st.sampled_from(OWN))
_tool = st.tuples(_grid_name, st.sampled_from(["read", "act", "money"]), st.text(max_size=20))
_catalog = st.lists(_tool, max_size=6, unique_by=lambda t: t[0])
_place = st.sampled_from(["off", "catalog", "catalog", "404", "garbage"])


class _Grid:
    def __init__(self, status: int, body: str) -> None:
        self.status, self.body, self.calls = status, body, []

    async def request(self, method: str, url: str, params: Any = None, json: Any = None, headers: Any = None) -> _Resp:
        self.calls.append((method, url))
        return _Resp(self.status, self.body)


class _Model:
    def __init__(self, tools: bool) -> None:
        self.supports_tools, self.offered, self.asked = tools, [], 0

    async def generate_with_tools(self, messages: list[dict], tools: list[Any], opts: Any) -> LLMResponse:
        self.asked += 1
        self.offered.append([(t.name, t.description) for t in tools])
        return LLMResponse(text="ok", model="m", provider="mock", usage={}, stop_reason="end_turn")

    async def generate(self, prompt: str, opts: Any) -> LLMResponse:
        self.asked += 1
        return LLMResponse(text="ok", model="m", provider="mock", usage={}, stop_reason="end_turn")


def _kept(h: Any) -> tuple:
    return (
        list(h.memory.mock_calls), [g.description for g in h.telos.all_goals()], len(h._reminders.pending()),
        h._pending_setting, list(h._chat_action_log), list(getattr(h, "_last_chat_actions", [])),
    )


GRID_SEEN = [0]


@seed(SEED)
@SETTINGS
@given(_place, _catalog, st.booleans(), st.integers(min_value=1, max_value=3))
def test_p_chattools_01_02_the_list_is_what_chat_offers(place: str, catalog: list[tuple], tools: bool, reads: int) -> None:
    h = make_handler("did:noesis:nous:june")
    body = json.dumps({"version": 1, "refusals": {}, "tools": [
        {"name": n, "kind": k, "description": d, "input_schema": {"type": "object", "properties": {}},
         "method": "GET", "path": "/api/v1/x"} for n, k, d in catalog]})
    grid = None if place == "off" else _Grid(*{"catalog": (200, body), "404": (404, "{}"), "garbage": (200, "<html>")}[place])
    h._grid_wire_client = None if grid is None else _Wire(grid)
    h._grid_tools = None
    h._pending_setting = ("model", "m2")
    model = _Model(tools)
    h.llm = model
    before = _kept(h)

    listed = [asyncio.run(h.local_tools()) for _ in range(reads)]

    # P-CHATTOOLS-02
    assert model.asked == 0
    assert _kept(h) == before
    assert all(call == ("GET", BASE + CATALOG_PATH) for call in (grid.calls if grid else []))
    # P-CHATTOOLS-01
    assert all(x == listed[0] for x in listed)
    got = listed[0]
    if not tools:
        assert got == {"model_tools": False, "grid": False, "tools": []}
        return
    asyncio.run(h.local_chat("hi", [], on_event=lambda e: None))
    assert [(t["name"], t["description"]) for t in got["tools"]] == model.offered[0]
    usable = place == "catalog" and len(catalog) > 0
    kinds = {n: k for n, k, _ in catalog} if usable else {}
    assert got["model_tools"] is True and got["grid"] is usable
    for t in got["tools"]:
        assert t["kind"] == ("own" if t["name"] in OWN else kinds[t["name"]])
    GRID_SEEN[0] += any(t["kind"] != "own" for t in got["tools"])


def test_p_chattools_01_the_runs_above_listed_grid_tools() -> None:
    assert GRID_SEEN[0] > 0
