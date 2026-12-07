"""D-MIND-16 working messages: POST /local/chat/stream and /local/chat/stop on the real BrainHttpServer
and BrainHandler.local_chat; the model and the Grid's HTTP client are stand-ins."""
from __future__ import annotations

import asyncio
import json
from typing import Any
from unittest.mock import AsyncMock

from aiohttp.test_utils import TestClient, TestServer

from noesis_brain.http.server import BrainHttpServer
from noesis_brain.llm.types import LLMResponse, ToolCall
from noesis_brain.rpc.handler import CHAT_NO_TOOLS_NOTE

from test.peer_inbox_support import make_handler
from test.test_grid_relay_properties import CATALOG, _Client, _Wire

SECRET = "s"
AUTH = {"X-Brain-Secret": SECRET}


class _Script:
    """A tool model that plays a script of turns: each a list of tool calls (with a say text) or a final text."""

    supports_tools = True

    def __init__(self, turns: list[Any], gate: asyncio.Event | None = None) -> None:
        self.turns, self.gate, self.n = turns, gate, 0

    async def generate_with_tools(self, messages: list[dict], tools: list[Any], opts: Any) -> LLMResponse:
        if self.gate is not None and self.n == 1:
            await self.gate.wait()
        turn = self.turns[min(self.n, len(self.turns) - 1)]
        self.n += 1
        if isinstance(turn, str):
            return LLMResponse(text=turn, model="m", provider="mock", usage={}, stop_reason="end_turn")
        say, calls = turn
        return LLMResponse(text=say, model="m", provider="mock", usage={}, stop_reason="tool_use",
                           tool_calls=[ToolCall(id=f"c{i}", name=n, input=a) for i, (n, a) in enumerate(calls)])


async def _events(client: TestClient, text: str = "hi") -> list[dict[str, Any]]:
    resp = await client.post("/local/chat/stream", json={"text": text}, headers=AUTH)
    assert resp.status == 200
    assert resp.headers["Content-Type"].startswith("application/x-ndjson")
    return [json.loads(line) for line in (await resp.text()).splitlines() if line.strip()]


def _on_grid(model: Any, answers: list[tuple[int, str]]) -> Any:
    h = make_handler("did:noesis:nous:june")
    h._grid_wire_client = _Wire(_Client(CATALOG, answers))
    h.llm = model
    return h


async def test_on_a_grid_the_work_shows_as_it_happens() -> None:
    model = _Script([("Checking my account first.", [("civic_account", {})]), "I have 410 wei."])
    h = _on_grid(model, [(200, '{"balance_wei":"410"}')])
    async with TestClient(TestServer(BrainHttpServer(handler=h, secret=SECRET, port=0)._app)) as client:
        ev = await _events(client)
    assert [e["type"] for e in ev] == ["say", "tool_start", "tool_end", "reply", "done"]
    assert ev[0]["text"] == "Checking my account first."
    assert ev[1]["tool"] == ev[2]["tool"] == "civic_account" and ev[2]["error"] is False
    assert ev[3]["text"] == "I have 410 wei." and ev[3]["actions"] == [{"tool": "civic_account", "kind": "read", "refused": False}]


async def test_a_question_to_the_owner_ends_the_turn() -> None:
    model = _Script([("", [("ask_owner", {"question": "Which parcel?", "choices": ["R-07", "R-11"]}), ("civic_account", {})]), "never reached"])
    h = _on_grid(model, [])
    async with TestClient(TestServer(BrainHttpServer(handler=h, secret=SECRET, port=0)._app)) as client:
        ev = await _events(client)
    types = [e["type"] for e in ev]
    assert types == ["tool_start", "ask", "tool_end", "reply", "done"]
    assert ev[1] == {"type": "ask", "question": "Which parcel?", "choices": ["R-07", "R-11"]}
    assert ev[3]["text"] == "Which parcel?"
    assert model.n == 1  # the model was not asked again after the question
    assert "civic_account" not in [e.get("tool") for e in ev]  # nor did the call after it run


async def test_stop_ends_after_the_current_tool() -> None:
    gate = asyncio.Event()
    model = _Script([("", [("civic_account", {})]), ("", [("works_list", {})]), "done"], gate=gate)
    h = _on_grid(model, [(200, "{}"), (200, "{}")])
    async with TestClient(TestServer(BrainHttpServer(handler=h, secret=SECRET, port=0)._app)) as client:
        task = asyncio.create_task(_events(client))
        while not h._chat_streaming:
            await asyncio.sleep(0.01)
        stop = await client.post("/local/chat/stop", headers=AUTH)
        assert (await stop.json()) == {"stopping": True}
        gate.set()
        ev = await task
    types = [e["type"] for e in ev]
    assert "stopped" in types and types[-2:] == ["reply", "done"]
    assert ev[-2]["text"] == ""
    # the tool running before Stop finished; the model's next request started no tool
    assert [e["tool"] for e in ev if e["type"] == "tool_start"] == ["civic_account"]


async def test_off_the_grid_the_stream_is_the_reply() -> None:
    h = make_handler("did:noesis:nous:june")
    h._grid_wire_client = None
    h.llm.generate = AsyncMock(return_value=LLMResponse(text=" hello ", model="m", provider="mock", usage={}))
    async with TestClient(TestServer(BrainHttpServer(handler=h, secret=SECRET, port=0)._app)) as client:
        assert await _events(client) == [{"type": "reply", "text": f"hello\n\n{CHAT_NO_TOOLS_NOTE}"}, {"type": "done"}]
        stop = await client.post("/local/chat/stop", headers=AUTH)
        assert (await stop.json()) == {"stopping": False}
        assert (await client.post("/local/chat/stop")).status == 401
        assert (await client.post("/local/chat/stream", json={"text": ""}, headers=AUTH)).status == 400
        assert (await client.post("/local/chat/stream", json={"text": "hi"})).status == 401
