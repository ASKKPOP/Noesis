"""P-CHATNOTOOL-01 on the real BrainHandler.local_chat and ToolRunner, over generated chats: a model that
says it has no tools, or one whose tool turns are any run of own-tool calls ended by a text, a "does not
support tools" refusal or another failure; on a Grid or off it; streamed or not; any plain answer.

A model without tools (it says so, or its server refuses before any tool ran) gets one plain call and its
answer with the note under it (the note alone when it says nothing): no tool, no action. A refusal after
a tool ran, or any other failure, is an error: no plain call, no note, no memory of an exchange. A model
that uses tools never gets the note.

Same rules as verification/tla/ChatNoTools.tla and verification/lean/Verification/ChatNoTools.lean.
Model and Grid client are stand-ins (I/O only). Seed PBT_SEED; cases PBT_CASES (default 1000).
"""
from __future__ import annotations

import asyncio
import os
import random
from typing import Any

from hypothesis import HealthCheck, given, seed, settings
from hypothesis import strategies as st

from noesis_brain.llm.base import NO_TOOLS, LLMError
from noesis_brain.llm.types import LLMResponse, ToolCall
from noesis_brain.rpc.handler import CHAT_NO_TOOLS_NOTE
from noesis_brain.tools.grid_catalog import CATALOG_PATH

from test.peer_inbox_support import make_handler
from test.test_grid_relay_properties import BASE, CATALOG, _Client, _Wire

SEED = int(os.environ.get("PBT_SEED") or random.SystemRandom().randrange(2**32))
CASES = int(os.environ.get("PBT_CASES") or 1000)
SETTINGS = settings(max_examples=CASES, deadline=None, suppress_health_check=list(HealthCheck))
print(f"[test_no_tools_properties] PBT_SEED={SEED} PBT_CASES={CASES}")

_names = st.sampled_from(["goals_list", "my_state", "memory_recent", "reminders_list", "no_such_tool"])
_calls = st.lists(st.lists(_names, min_size=1, max_size=3), max_size=3)
_refusal = st.sampled_from([
    f"[ollama] {NO_TOOLS}",
    f"[router] no tool-capable provider available. Last error: [ollama] {NO_TOOLS}",
])
_end = st.one_of(
    st.tuples(st.just("text"), st.text(max_size=30)),
    st.tuples(st.just("refuse"), _refusal),
    st.tuples(st.just("fail"), st.sampled_from(["[ollama] HTTP error: boom", "[ollama] does not answer", "[x] tools"])),
)
_said = st.one_of(st.sampled_from(["", "   ", " hello "]), st.text(max_size=40))


class _Model:
    def __init__(self, supports: bool, rounds: list[list[str]], end: tuple[str, str], said: str) -> None:
        self.supports_tools, self.rounds, self.end, self.said = supports, list(rounds), end, said
        self.plain: list[str] = []

    async def generate_with_tools(self, messages: list[dict], tools: list[Any], opts: Any) -> LLMResponse:
        assert self.supports_tools
        if self.rounds:
            calls = [ToolCall(id=f"c{i}", name=n, input={}) for i, n in enumerate(self.rounds.pop(0))]
            return LLMResponse(text="", model="m", provider="mock", usage={}, stop_reason="tool_use", tool_calls=calls)
        kind, value = self.end
        if kind == "text":
            return LLMResponse(text=value, model="m", provider="mock", usage={}, stop_reason="end_turn")
        raise LLMError("x", value)

    async def generate(self, prompt: str, opts: Any) -> LLMResponse:
        self.plain.append(prompt)
        return LLMResponse(text=self.said, model="m", provider="mock", usage={})


SEEN = {"noted": 0, "error": 0, "tools": 0, "after_tool": 0}


@seed(SEED)
@SETTINGS
@given(st.booleans(), _calls, _end, _said, st.booleans(), st.booleans())
def test_p_chatnotool_01_a_model_without_tools_says_so(
    supports: bool, rounds: list[list[str]], end: tuple[str, str], said: str, on_grid: bool, streamed: bool
) -> None:
    h = make_handler("did:noesis:nous:june")
    client = _Client(CATALOG, [])
    h._grid_wire_client = _Wire(client) if on_grid else None
    h._grid_tools = None
    model = _Model(supports, rounds, end, said)
    h.llm = model
    events: list[dict] = []
    error: LLMError | None = None
    reply = ""
    try:
        reply = asyncio.run(h.local_chat("hi", [], on_event=events.append if streamed else None))
    except LLMError as e:
        error = e

    ran = sum(len(r) for r in rounds) if supports else 0
    noted = not supports or (end[0] == "refuse" and ran == 0)
    failed = supports and (end[0] == "fail" or (end[0] == "refuse" and ran > 0))
    remembered = [c for c in h.memory.record_event.call_args_list if "My human told me" in c.kwargs["content"]]
    assert all(c["method"] == "GET" and c["url"] == BASE + CATALOG_PATH for c in client.calls)

    if noted:
        SEEN["noted"] += 1
        text = said.strip()
        assert error is None
        assert reply == (f"{text}\n\n{CHAT_NO_TOOLS_NOTE}" if text else CHAT_NO_TOOLS_NOTE)
        assert len(model.plain) == 1
        assert h._last_chat_actions == []
        assert [e for e in events if e["type"].startswith("tool_")] == []
        assert len(remembered) == 1 and reply in remembered[0].kwargs["content"]
    elif failed:
        SEEN["error"] += 1
        SEEN["after_tool"] += end[0] == "refuse"
        assert error is not None and end[1] in str(error)
        assert model.plain == [] and remembered == []
    else:
        SEEN["tools"] += 1
        assert error is None
        assert reply == end[1].strip()
        assert model.plain == []
        assert len(h._last_chat_actions) == ran
        assert CHAT_NO_TOOLS_NOTE not in reply or CHAT_NO_TOOLS_NOTE in end[1]


def test_p_chatnotool_01_the_runs_above_reached_every_case() -> None:
    assert all(SEEN.values()), SEEN
