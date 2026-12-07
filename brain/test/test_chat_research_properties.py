"""P-CHATRESEARCH-01 on the real BrainHandler.local_tools and local_chat (owner 2026-12-06: the built-in
research tools in chat), over generated research sets and Grids: no research tools or a generated set
(some sharing a name with an own or a Grid tool), off a Grid or with a generated catalog, and a model
that calls one generated name.

01: chat offers the own tools, then each research tool no own tool names, then each Grid tool no own
or research tool names, each name once; `/local/tools` is exactly that list with `kind` own, research
or the catalog's; a call runs on the set its name belongs to (own before research before Grid) and is
labelled with that kind; the system prompt carries CHAT_RESEARCH_NOTE exactly when the Brain has
research tools.

Same rules as verification/lean/Verification/ChatResearch.lean and
brain-rs/server/tests/chat_research_properties.rs. Seed PBT_SEED; cases PBT_CASES (default 1000).
"""
from __future__ import annotations

import asyncio
import json
import os
import random
from typing import Any

from hypothesis import HealthCheck, given, seed, settings
from hypothesis import strategies as st

from noesis_brain.llm.types import LLMResponse, ToolCall, ToolSpec
from noesis_brain.rpc.handler import CHAT_RESEARCH_NOTE
from noesis_brain.tools.grid_catalog import CATALOG_PATH
from noesis_brain.tools.registry import ToolRegistry

from test.peer_inbox_support import make_handler
from test.test_grid_relay_properties import BASE, _Wire
from test.test_local_tools_properties import OWN, _Grid

SEED = int(os.environ.get("PBT_SEED") or random.SystemRandom().randrange(2**32))
CASES = int(os.environ.get("PBT_CASES") or 1000)
SETTINGS = settings(max_examples=CASES, deadline=None, suppress_health_check=list(HealthCheck))
print(f"[test_chat_research_properties] PBT_SEED={SEED} PBT_CASES={CASES}")

#: Names a research tool may have: its own, an own tool's, a Grid tool's.
RESEARCH_NAMES = ["web_search", "web_fetch", "run_code", "goals_list", "dues_pay", "cafe_x"]
GRID_NAMES = ["civic_account", "dues_pay", "cafe_x", "web_search", "goals_list"]
_research = st.one_of(st.none(), st.lists(st.sampled_from(RESEARCH_NAMES), max_size=5, unique=True))
_catalog = st.lists(st.tuples(st.sampled_from(GRID_NAMES), st.sampled_from(["read", "act"])), max_size=5, unique_by=lambda t: t[0])

SEEN = {"own": 0, "research": 0, "grid": 0}


class _Model:
    """Calls `pick` once, then answers."""

    def __init__(self, pick: str | None) -> None:
        self.supports_tools, self.pick, self.offered, self.systems = True, pick, [], []

    async def generate_with_tools(self, messages: list[dict], tools: list[Any], opts: Any) -> LLMResponse:
        self.offered.append([t.name for t in tools])
        self.systems.append(getattr(opts, "system_prompt", None) or "")
        if len(self.offered) == 1 and self.pick is not None:
            return LLMResponse(text="", model="m", provider="mock", usage={}, stop_reason="tool_use",
                               tool_calls=[ToolCall(id="t1", name=self.pick, input={})])
        return LLMResponse(text="done", model="m", provider="mock", usage={}, stop_reason="end_turn")

    async def generate(self, prompt: str, opts: Any) -> LLMResponse:
        return LLMResponse(text="ok", model="m", provider="mock", usage={}, stop_reason="end_turn")


def _registry(names: list[str], ran: list[str]) -> ToolRegistry:
    reg = ToolRegistry()
    for n in names:
        def handler(tool_input: dict[str, Any], n: str = n) -> str:
            ran.append(n)
            return f"research:{n}"
        reg.register(ToolSpec(name=n, description=f"research {n}", input_schema={"type": "object", "properties": {}}), handler)
    return reg


def expected(own: list[str], research: list[str] | None, grid: list[str]) -> list[str]:
    """The rule, written out: own, research not named by own, Grid not named by either."""
    research = research or []
    r = [n for n in research if n not in own]
    return own + r + [n for n in grid if n not in own and n not in r]


@seed(SEED)
@SETTINGS
@given(st.booleans(), _catalog, _research, st.integers(min_value=0, max_value=40))
def test_p_chatresearch_01_offered_routed_labelled(on_grid: bool, catalog: list[tuple], research: list[str] | None, pick_at: int) -> None:
    h = make_handler("did:noesis:nous:june")
    body = json.dumps({"version": 1, "refusals": {}, "tools": [
        {"name": n, "kind": k, "description": f"grid {n}", "input_schema": {"type": "object", "properties": {}},
         "method": "GET", "path": "/api/v1/x"} for n, k in catalog]})
    grid = _Grid(200, body) if on_grid else None
    h._grid_wire_client = None if grid is None else _Wire(grid)
    h._grid_tools = None
    ran: list[str] = []
    h._tool_registry = None if research is None else _registry(research, ran)
    usable = on_grid and len(catalog) > 0
    grid_names = [n for n, _ in catalog] if usable else []
    want = expected(OWN, research, grid_names)
    pick = want[pick_at % len(want)] if pick_at < 30 else None
    if pick in ("ask_owner", "plan_set", "my_settings_set", "my_connector_add", "my_connector_remove", "goal_drop", "goal_add", "reminder_set"):
        pick = None  # tools that need input or end the turn: not routing cases
    model = _Model(pick)
    h.llm = model

    listed = asyncio.run(h.local_tools())
    asyncio.run(h.local_chat("hi", [], on_event=lambda e: None))

    # offered: the rule, each name once, and /local/tools is the same list
    assert model.offered[0] == want
    assert len(set(want)) == len(want)
    assert [t["name"] for t in listed["tools"]] == want
    kinds = dict(catalog)
    for t in listed["tools"]:
        n = t["name"]
        assert t["kind"] == ("own" if n in OWN else "research" if research and n in research else kinds[n])
    # the note, exactly with research tools
    assert (CHAT_RESEARCH_NOTE in model.systems[0]) == (research is not None)
    if pick is None:
        return
    # routed: own before research before Grid, and labelled so
    grid_calls = [c for c in (grid.calls if grid else []) if c != ("GET", BASE + CATALOG_PATH)]
    action = h._last_chat_actions[0]
    if pick in OWN:
        assert ran == [] and grid_calls == [] and action["kind"] == "own"
        SEEN["own"] += 1
    elif research and pick in research:
        assert ran == [pick] and grid_calls == [] and action["kind"] == "research"
        SEEN["research"] += 1
    else:
        assert ran == [] and len(grid_calls) == 1 and action["kind"] == kinds[pick]
        SEEN["grid"] += 1


def test_p_chatresearch_01_the_runs_above_routed_every_way() -> None:
    assert all(v > 0 for v in SEEN.values()), SEEN


def test_the_program_has_its_research_tools(monkeypatch: Any) -> None:
    """`main()` gives the program's Brain its research tools before it serves (as NOUS_TOOLS does in Rust)."""
    import noesis_brain.__main__ as entry

    h = make_handler("did:noesis:nous:june")

    class _App:
        nous_name, handler = "june", h

        async def serve_forever(self) -> None:
            return None

    async def made() -> Any:
        return _App()

    monkeypatch.setattr(entry, "create_brain_app_from_env", made)
    monkeypatch.setattr("noesis_brain.tools.agentic.build_agentic_registry", lambda: _registry(["web_search"], []))
    asyncio.run(entry.main())
    assert h._tool_registry is not None and h._tool_registry.has("web_search")
