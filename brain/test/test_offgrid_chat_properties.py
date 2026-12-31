"""P-CHATCTL-08 (owner 2026-12-04) on the real BrainHandler.local_chat and ToolRunner, over generated
sequences of chat turns. Between turns the Nous may be off a Grid, on a Grid whose catalog cannot be
read (404, 500, not JSON) or offers nothing, or on a Grid with a catalog. Each round the model calls
any mix of own tools, the catalog's tools, names nobody offers and ask_owner, on /local/chat or the
stream. Checked after every turn:

- the tools offered are exactly the own tools (plus ask_owner, plan_set, my_settings_set, my_connector_add and my_connector_remove on a stream) without a usable catalog,
  and the own tools then the catalog's unshadowed tools with one, own tools first, every round;
- without a usable catalog nothing is asked of a Grid but the catalog read (and nothing at all off a
  Grid); with one, the Grid is asked once for each offered Grid tool that ran, and for nothing else;
- a refused name is never labelled "own" and reaches nothing;
- the Live State's list of acts in the Grid grows only on a turn with Grid tools, by that turn's acts.

Same rules as verification/tla/ChatStream.tla (NoGridCallOffGrid, NoGridLogOffGrid) and
verification/lean/Verification/NousApi.lean (offered, route). Model and Grid client are stand-ins (I/O
only). Seed PBT_SEED; cases PBT_CASES (default 1000).
"""
from __future__ import annotations

import asyncio
import os
import random
from typing import Any

from hypothesis import HealthCheck, given, seed, settings
from hypothesis import strategies as st

from noesis_brain.llm.types import LLMResponse, ToolCall
from noesis_brain.rpc.handler import CHAT_ACTION_LOG
from noesis_brain.tools.grid_catalog import CATALOG_PATH

from test.peer_inbox_support import make_handler
from test.test_grid_relay_properties import BASE, CATALOG, _Client, _Resp, _Wire
import pytest

pytestmark = pytest.mark.usefixtures("stage0_open")

SEED = int(os.environ.get("PBT_SEED") or random.SystemRandom().randrange(2**32))
CASES = int(os.environ.get("PBT_CASES") or 1000)
SETTINGS = settings(max_examples=CASES, deadline=None, suppress_health_check=list(HealthCheck))
print(f"[test_offgrid_chat_properties] PBT_SEED={SEED} PBT_CASES={CASES}")

OWN = ["my_state", "memory_recent", "goals_list", "goal_add", "goal_drop", "reminder_set", "reminders_list",
       "memory_search", "my_skills", "my_skill_learn", "my_connectors"]
GRID = [t["name"] for t in CATALOG["tools"]]
GRID_PATHS = {BASE + t["path"].split("/:")[0] for t in CATALOG["tools"]}


class _BadCatalog(_Client):
    """A Grid whose catalog read fails (status, body)."""

    def __init__(self, status: int, body: str) -> None:
        super().__init__(CATALOG, [])
        self.status, self.body = status, body

    async def request(self, method: str, url: str, params: Any = None, json: Any = None, headers: Any = None) -> _Resp:
        if url == BASE + CATALOG_PATH:
            self.calls.append({"method": method, "url": url})
            return _Resp(self.status, self.body)
        return await super().request(method, url, params=params, json=json, headers=headers)


_place = st.sampled_from(["off", "catalog", "empty", "404", "500", "garbage"])
_name = st.one_of(st.sampled_from(OWN), st.sampled_from(GRID), st.sampled_from(["civic_dues", "rm_rf", ""]))
_call = st.one_of(_name.map(lambda n: (n, {})), st.just(("ask_owner", {"question": "Which?", "choices": ["a", "b"]})))
_round = st.one_of(st.just("final"), st.lists(_call, min_size=1, max_size=3))
_turn = st.tuples(_place, st.lists(_round, min_size=1, max_size=4), st.booleans())


def _client(place: str) -> Any:
    if place == "off":
        return None
    if place == "catalog":
        return _Client(CATALOG, [])
    if place == "empty":
        return _Client({**CATALOG, "tools": []}, [])
    return _BadCatalog(int(place), "{}") if place in ("404", "500") else _BadCatalog(200, "<html>")


class _Model:
    supports_tools = True

    def __init__(self, rounds: list[Any]) -> None:
        self.rounds, self.n, self.offered = rounds, 0, []

    async def generate_with_tools(self, messages: list[dict], tools: list[Any], opts: Any) -> LLMResponse:
        self.offered.append([t.name for t in tools])
        r = self.rounds[min(self.n, len(self.rounds) - 1)]
        self.n += 1
        if r == "final":
            return LLMResponse(text="ok", model="m", provider="mock", usage={}, stop_reason="end_turn")
        return LLMResponse(text="", model="m", provider="mock", usage={}, stop_reason="tool_use",
                           tool_calls=[ToolCall(id=f"c{i}", name=n, input=a) for i, (n, a) in enumerate(r)])


@seed(SEED)
@SETTINGS
@given(st.lists(_turn, min_size=1, max_size=4))
def test_p_chatctl_08_where_the_turn_runs(turns: list[Any]) -> None:
    h = make_handler("did:noesis:nous:june")
    for place, rounds, streamed in turns:
        client = _client(place)
        h._grid_wire_client = None if client is None else _Wire(client)
        h._grid_tools = None  # each turn has its own Grid stand-in, so its own relay
        model = _Model(rounds)
        h.llm = model
        log_before = list(h._chat_action_log)
        asyncio.run(h.local_chat("hi", [], on_event=(lambda e: None) if streamed else None))
        usable = place == "catalog"
        own = OWN + (["ask_owner", "plan_set", "my_settings_set", "my_connector_add", "my_connector_remove"] if streamed else [])
        want = own + ([n for n in GRID if n not in own] if usable else [])
        # what was offered, every round
        assert model.offered and all(o == want for o in model.offered), (place, model.offered, want)
        # what reached a Grid
        urls = [c["url"] for c in (client.calls if client is not None else [])]
        if client is None:
            assert urls == []
        elif not usable:
            assert urls == [BASE + CATALOG_PATH]
        else:
            assert urls[0] == BASE + CATALOG_PATH
            # the stand-in answers every Grid request 200, so a request was sent exactly for each Grid
            # tool that was not refused (one with bad input is refused before anything is sent)
            ran_grid = [a["tool"] for a in h._last_chat_actions if a["kind"] not in ("own", "") and not a["refused"]]
            assert len(urls) - 1 == len(ran_grid)
            assert all(any(u.startswith(p) for p in GRID_PATHS) for u in urls[1:])
        # labels: own only for own tools; a name nobody offered is refused and never "own"
        for a in h._last_chat_actions:
            if a["tool"] not in want:
                assert a["refused"] and a["kind"] == ""
            if a["kind"] == "own":
                assert a["tool"] in own
        # the Live State's Grid list
        if usable:
            assert h._chat_action_log == (log_before + h._last_chat_actions)[-CHAT_ACTION_LOG:]
        else:
            assert h._chat_action_log == log_before
