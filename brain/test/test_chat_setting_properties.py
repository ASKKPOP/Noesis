"""P-CHATSET-01 on the real BrainHandler.local_chat and my_settings_set, over generated conversations:
a `setting` event is shown only on a stream turn whose message is exactly "Yes, change it" and whose
previous chat turn asked about that very setting and value; it carries them unchanged; one question
gives at most one event; the turn that applies calls no model. my_settings_set takes only provider
ollama/claude, join_grid on/off, or a model name, is offered only on a stream, and shows the question.

Same rules as verification/tla/ChatSetting.tla and verification/lean/Verification/ChatSetting.lean.
The model is a stand-in. Seed PBT_SEED; cases PBT_CASES (default 1000).
"""
from __future__ import annotations

import asyncio
import os
import random
import re
from typing import Any

from hypothesis import HealthCheck, given, seed, settings
from hypothesis import strategies as st

from noesis_brain.llm.types import LLMResponse, ToolCall

from test.peer_inbox_support import make_handler

SEED = int(os.environ.get("PBT_SEED") or random.SystemRandom().randrange(2**32))
CASES = int(os.environ.get("PBT_CASES") or 1000)
SETTINGS = settings(max_examples=CASES, deadline=None, suppress_health_check=list(HealthCheck))
print(f"[test_chat_setting_properties] PBT_SEED={SEED} PBT_CASES={CASES}")

YES = "Yes, change it"
_setting = st.sampled_from(["provider", "model", "join_grid", "colour", "", None])
_value = st.sampled_from(["ollama", "claude", "on", "off", "qwen3:8b", "a/b-c_d.e", "-x", "", "a b", "a\n", "é", "a" * 100, "a" * 101, True, None])
_good = st.sampled_from([("provider", "claude"), ("provider", "ollama"), ("join_grid", "on"), ("join_grid", "off"), ("model", "qwen3:8b"), ("model", "m2")])
_call = st.one_of(
    _good.map(lambda g: ("my_settings_set", {"setting": g[0], "value": g[1]})),
    st.tuples(_setting, _value).map(lambda t: ("my_settings_set", {"setting": t[0], "value": t[1]})),
    # a real setting with another setting's value, often: the near misses
    st.tuples(st.sampled_from(["provider", "join_grid", "model"]), st.sampled_from(["ollama", "claude", "on", "off", "-x"]))
    .map(lambda t: ("my_settings_set", {"setting": t[0], "value": t[1]})),
    st.just(("ask_owner", {"question": "Which?", "choices": [YES, "b"]})),
    st.just(("goals_list", {})),
)
_message = st.sampled_from([YES, YES, YES, "yes, change it", " Yes, change it", "No", "hello"])
# one chat turn: the message, streamed or not, and the tool calls the model then makes
_turn = st.tuples(_message, st.booleans(), st.lists(_call, max_size=3))


def _takes(inp: dict) -> bool:
    s, v = inp["setting"], inp["value"]
    if s == "provider":
        return v in ("ollama", "claude")
    if s == "join_grid":
        return v in ("on", "off")
    return s == "model" and isinstance(v, str) and re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._:/-]{0,99}", v) is not None


class _Model:
    supports_tools = True

    def __init__(self) -> None:
        self.calls: list = []
        self.asked = 0
        self.offered: list[list[str]] = []

    async def generate_with_tools(self, messages: list[dict], tools: list[Any], opts: Any) -> LLMResponse:
        self.asked += 1
        self.offered.append([t.name for t in tools])
        calls, self.calls = self.calls, []
        if not calls:
            return LLMResponse(text="ok", model="m", provider="mock", usage={}, stop_reason="end_turn")
        return LLMResponse(text="", model="m", provider="mock", usage={}, stop_reason="tool_use",
                           tool_calls=[ToolCall(id=f"c{i}", name=n, input=a) for i, (n, a) in enumerate(calls)])


APPLIED = [0]


@seed(SEED)
@SETTINGS
@given(st.lists(_turn, min_size=1, max_size=8))
def test_p_chatset_01_only_the_owner_s_yes_changes_a_setting(turns: list[tuple]) -> None:
    h = make_handler("did:noesis:nous:june")
    model = _Model()
    h.llm = model
    pending: tuple[str, str] | None = None
    for message, streamed, calls in turns:
        events: list[dict] = []
        model.calls, model.asked, model.offered = list(calls), 0, []
        reply = asyncio.run(h.local_chat(message, [], on_event=events.append if streamed else None))
        shown = [e for e in events if e["type"] == "setting"]
        confirm = pending is not None and streamed and message == YES
        asked_before, pending = pending, None
        if confirm:
            APPLIED[0] += 1
            assert shown == [{"type": "setting", "setting": asked_before[0], "value": asked_before[1]}]
            assert events == shown and model.asked == 0 and h._last_chat_actions == []
            assert reply.startswith("I asked the app to change ") and reply.endswith(f" to {asked_before[1]}.")
            continue
        assert shown == []
        assert all(("my_settings_set" in o) == streamed for o in model.offered) and model.offered
        if not streamed:
            assert h._pending_setting is None
            continue
        # the turn stops at the first question, its own or ask_owner's
        for name, inp in calls:
            if name == "ask_owner":
                break
            if name == "my_settings_set" and _takes(inp):
                pending = (inp["setting"], inp["value"])
                ask = next(e for e in events if e["type"] == "ask")
                assert ask["choices"] == [YES, "No"] and ask["question"].endswith(f" to {inp['value']}? Your Brain restarts to apply it.")
                assert reply == ask["question"]
                break
        # nothing is left asked but what the property says (a refused call asks nothing)
        assert h._pending_setting == pending


def test_p_chatset_01_the_runs_above_reached_the_applying_turn() -> None:
    assert APPLIED[0] > 0
