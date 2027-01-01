"""D-MIND-16: a chat turn on a Grid runs the tool loop over the Grid's Nous API and the own tools; off the
Grid it runs the loop over the own tools only (owner 2026-12-04); with a model without tools it is one
model call, as before. Real BrainHandler.local_chat and ToolRunner;
the model and the Grid's HTTP client are stand-ins."""
from __future__ import annotations

import asyncio
import json
from typing import Any
from unittest.mock import AsyncMock

from noesis_brain.llm.types import LLMResponse, ToolCall
from noesis_brain.rpc.handler import CHAT_NO_TOOLS_NOTE
from noesis_brain.tools.grid_catalog import CATALOG_PATH

from test.peer_inbox_support import make_handler
from test.test_grid_relay_properties import BASE, CATALOG, _Client, _Wire
import pytest

pytestmark = pytest.mark.usefixtures("stage0_open")


class _ToolModel:
    """Asks for civic_account once, then answers with what the tool said."""

    supports_tools = True

    def __init__(self) -> None:
        self.turns: list[Any] = []

    async def generate_with_tools(self, messages: list[dict], tools: list[Any], opts: Any) -> LLMResponse:
        self.turns.append((messages, [t.name for t in tools], opts))
        if len(self.turns) == 1:
            return LLMResponse(text="", model="m", provider="mock", usage={}, stop_reason="tool_use",
                               tool_calls=[ToolCall(id="c1", name="civic_account", input={})])
        result = messages[-1]["content"][0]["content"]
        return LLMResponse(text=f"  I have {json.loads(result)['balance_wei']} wei.  ", model="m", provider="mock", usage={}, stop_reason="end_turn")

    async def generate(self, *a: Any, **k: Any) -> LLMResponse:  # must not be used on a Grid
        raise AssertionError("plain generate used on a Grid with tools")


def test_on_a_grid_chat_uses_the_grid_tools() -> None:
    h = make_handler("did:noesis:nous:june")
    client = _Client(CATALOG, [(200, '{"civic_did":"x","balance_wei":"410"}')])
    h._grid_wire_client = _Wire(client)
    model = _ToolModel()
    h.llm = model
    reply = asyncio.run(h.local_chat("How much money do you have?", []))
    assert reply == "I have 410 wei."
    assert h._last_chat_actions == [{"tool": "civic_account", "kind": "read", "refused": False}]
    assert [c["url"] for c in client.calls] == [BASE + CATALOG_PATH, BASE + "/api/v1/civic/account"]
    offered = model.turns[0][1]
    assert {"civic_account", "dues_pay", "act_speak", "works_list"} <= set(offered)
    assert {"my_state", "goals_list", "goal_add", "reminder_set"} <= set(offered)
    assert "Grid's law decides every call" in model.turns[0][2].system_prompt


class _OwnModel:
    """Asks for goals_list once, then answers; records what it was offered."""

    supports_tools = True

    def __init__(self) -> None:
        self.turns: list[Any] = []

    async def generate_with_tools(self, messages: list[dict], tools: list[Any], opts: Any) -> LLMResponse:
        self.turns.append((messages, [t.name for t in tools], opts))
        if len(self.turns) == 1:
            return LLMResponse(text="", model="m", provider="mock", usage={}, stop_reason="tool_use",
                               tool_calls=[ToolCall(id="c1", name="goals_list", input={})])
        return LLMResponse(text=" I looked at my goals. ", model="m", provider="mock", usage={}, stop_reason="end_turn")

    async def generate(self, *a: Any, **k: Any) -> LLMResponse:
        raise AssertionError("plain generate used with a tool model")


def test_off_the_grid_chat_has_only_the_own_tools() -> None:
    h = make_handler("did:noesis:nous:june")
    h._grid_wire_client = None
    model = _OwnModel()
    h.llm = model
    assert asyncio.run(h.local_chat("What are you working on?", [])) == "I looked at my goals."
    assert h._last_chat_actions == [{"tool": "goals_list", "kind": "own", "refused": False}]
    assert h._chat_action_log == []  # the Live State's Grid section lists acts in a Grid only
    offered = set(model.turns[0][1])
    assert {"my_state", "memory_recent", "goals_list", "goal_add", "goal_drop", "reminder_set", "reminders_list",
            "memory_search", "my_skills", "my_skill_learn", "my_connectors"} == offered
    system = model.turns[0][2].system_prompt
    assert "nothing you do here reaches a Grid" in system and "Grid's law decides" not in system
    assert "Use your own tools if their last message needs it" in model.turns[0][0][0]["content"]


def test_on_a_grid_whose_catalog_offers_nothing_chat_has_the_own_tools() -> None:
    h = make_handler("did:noesis:nous:june")
    client = _Client({**CATALOG, "tools": []}, [])
    h._grid_wire_client = _Wire(client)
    model = _OwnModel()
    h.llm = model
    assert asyncio.run(h.local_chat("hi", [])) == "I looked at my goals."
    assert [c["url"] for c in client.calls] == [BASE + CATALOG_PATH]  # the catalog read, nothing else
    assert "goals_list" in model.turns[0][1] and "civic_account" not in model.turns[0][1]


def test_a_model_without_tools_off_the_grid_is_one_model_call() -> None:
    h = make_handler("did:noesis:nous:june")
    h._grid_wire_client = None
    h.llm.generate = AsyncMock(return_value=LLMResponse(text=" hello ", model="m", provider="mock", usage={}))
    assert asyncio.run(h.local_chat("hi", [])) == f"hello\n\n{CHAT_NO_TOOLS_NOTE}"
    assert h._last_chat_actions == []
    h.llm.generate.assert_awaited_once()


def test_a_model_without_tools_does_not_reach_the_grid() -> None:
    h = make_handler("did:noesis:nous:june")
    client = _Client(CATALOG, [])
    h._grid_wire_client = _Wire(client)
    h.llm.supports_tools = False
    h.llm.generate = AsyncMock(return_value=LLMResponse(text="hello", model="m", provider="mock", usage={}))
    assert asyncio.run(h.local_chat("hi", [])) == f"hello\n\n{CHAT_NO_TOOLS_NOTE}"
    assert client.calls == []
