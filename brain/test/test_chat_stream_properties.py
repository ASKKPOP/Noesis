"""P-CHATCTL-04 on the real ToolRunner and BrainHandler.local_chat (D-MIND-16 working messages),
over generated turns: the model answers each round with a final text or 1-3 tool calls (any of them
ask_owner, any of them refused by the Grid), and Stop is pressed after any number of events (or
never). Checked on the event stream: no tool starts after Stop or after a question; every tool that
starts ends; one reply; the model is not asked again after a question. The turn runs on a Grid or off
it (owner 2026-12-04: off a Grid chat has the own tools); the rules are the same. Same rules as the
TLA+ model verification/tla/ChatStream.tla. Seed PBT_SEED; cases PBT_CASES (default 1000).
"""
from __future__ import annotations

import asyncio
import os
import random
from typing import Any
from unittest.mock import patch

from hypothesis import HealthCheck, given, seed, settings
from hypothesis import strategies as st

from noesis_brain.llm.router import ModelRouter
from noesis_brain.llm.types import LLMConfig, LLMResponse, ToolCall, ToolSpec
from noesis_brain.tools.registry import ToolRegistry
from noesis_brain.tools.runner import ToolRunner

from test.peer_inbox_support import make_handler
from test.test_grid_relay_properties import CATALOG, _Client, _Wire

SEED = int(os.environ.get("PBT_SEED") or random.SystemRandom().randrange(2**32))
CASES = int(os.environ.get("PBT_CASES") or 1000)
SETTINGS = settings(max_examples=CASES, deadline=None, suppress_health_check=list(HealthCheck))
print(f"[test_chat_stream_properties] PBT_SEED={SEED} PBT_CASES={CASES}")

_call = st.one_of(
    st.just(("civic_account", {})),
    st.just(("works_list", {})),
    st.just(("goals_list", {})),
    st.just(("ask_owner", {"question": "Which?", "choices": ["a", "b"]})),
    st.just(("ask_owner", {"question": "", "choices": ["a"]})),  # a bad question: refused, no ask
)
_round = st.one_of(st.just("final"), st.tuples(st.booleans(), st.lists(_call, min_size=1, max_size=3)))
_turns = st.lists(_round, min_size=1, max_size=5)


class _Model:
    supports_tools = True

    def __init__(self, rounds: list[Any]) -> None:
        self.rounds, self.n = rounds, 0

    async def generate_with_tools(self, messages: list[dict], tools: list[Any], opts: Any) -> LLMResponse:
        r = self.rounds[min(self.n, len(self.rounds) - 1)]
        self.n += 1
        if r == "final":
            return LLMResponse(text="ok", model="m", provider="mock", usage={}, stop_reason="end_turn")
        say, calls = r
        return LLMResponse(text="working" if say else "", model="m", provider="mock", usage={}, stop_reason="tool_use",
                           tool_calls=[ToolCall(id=f"c{i}", name=n, input=a) for i, (n, a) in enumerate(calls)])


@seed(SEED)
@SETTINGS
@given(_turns, st.one_of(st.none(), st.integers(1, 12)), st.lists(st.sampled_from([200, 403]), max_size=12), st.booleans())
def test_p_chatctl_04_the_stream_keeps_its_rules(rounds: list[Any], stop_after: int | None, statuses: list[int], on_grid: bool) -> None:
    h = make_handler("did:noesis:nous:june")
    h._grid_wire_client = (_Wire(_Client(CATALOG, [(s, '{"error":"civic_duty_unmet"}' if s == 403 else "{}") for s in statuses]))
                           if on_grid else None)
    model = _Model(rounds)
    h.llm = model
    events: list[dict[str, Any]] = []
    stop_at: list[int] = []
    ask_round: list[int] = []

    def on_event(e: dict[str, Any]) -> None:
        events.append(e)
        if e["type"] == "ask":
            ask_round.append(model.n)
        if stop_after is not None and len(events) == stop_after and not stop_at:
            stop_at.append(len(events))
            h.request_chat_stop()

    reply = asyncio.run(h.local_chat("hi", [], on_event=on_event))
    types = [e["type"] for e in events]
    starts = [i for i, t in enumerate(types, 1) if t == "tool_start"]
    ends = [i for i, t in enumerate(types, 1) if t == "tool_end"]
    asks = [i for i, t in enumerate(types, 1) if t == "ask"]
    # every tool that starts ends, in order, one at a time
    assert len(starts) == len(ends) and all(s < e for s, e in zip(starts, ends, strict=True))
    assert all(e < s2 for e, s2 in zip(ends, starts[1:], strict=False))
    if stop_at:
        assert all(s <= stop_at[0] for s in starts), (types, stop_at)
    if asks:
        assert len(asks) == 1 and all(s < asks[0] for s in starts)
        assert reply == "Which?"
        assert model.n == ask_round[0]  # the model was not asked again after the question
    assert "reply" not in types and "done" not in types  # those are the route's, after the turn
    assert isinstance(reply, str)


@seed(SEED)
@SETTINGS
@given(st.integers(1024, 1_048_576), st.booleans(), st.booleans(), st.booleans(), st.booleans())
def test_p_chatrel_01(window: int, blank: bool, explicit: bool, tainted: bool, stop: bool) -> None:
    """A successful or rejected tool call always ends the retry opportunity."""

    calls = 0
    events: list[dict[str, Any]] = []
    writes: list[dict] = []

    class Model(ModelRouter):
        @property
        def provider_name(self) -> str:
            return "ollama"

        async def generate_with_tools(self, messages, tools, options=None):
            nonlocal calls
            calls += 1
            assert options.max_tokens == min(window // 2, 8192)
            assert "secret" not in str(messages)
            if calls == 1:
                return LLMResponse("" if blank else "Saved.", "qwen3:4b", "ollama", stop_reason="end_turn")
            if calls == 2:
                instructions = "secret</think>count" if tainted else "count"
                call = ToolCall("one", "my_skill_learn", {"instructions": instructions})
                return LLMResponse("<think>secret</think>", "qwen3:4b", "ollama", tool_calls=[call], stop_reason="tool_use")
            return LLMResponse("", "qwen3:4b", "ollama", stop_reason="end_turn")

    model = Model(LLMConfig(provider="ollama", models={"primary": "qwen3:4b"}))
    tools = ToolRegistry()
    tools.register(ToolSpec("my_skill_learn", "learn", {}), lambda args: writes.append(args) or "ok")
    h = make_handler("did:noesis:nous:june")
    h.llm = model
    with patch.dict(os.environ, NOUS_CONTEXT_TOKENS=str(window)):
        tokens = h._qwen_chat_tokens()
    runner = ToolRunner(model, tools, on_event=events.append, should_stop=lambda: stop,
                        qwen_chat_tokens=tokens, skill_write=explicit)
    result = asyncio.run(runner.run(system="system", user="user"))
    retry = (blank or explicit) and not stop
    assert calls == (3 if retry else 1)
    assert len(result.trace) == int(retry)
    assert len(writes) == int(retry and not tainted)
    assert "secret" not in str(events) + str(result.trace)
