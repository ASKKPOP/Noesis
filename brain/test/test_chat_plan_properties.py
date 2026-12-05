"""P-CHATPLAN-01/02 on the real BrainHandler.local_chat, ToolRunner and plan_set, over generated
turns: on /local/chat or the stream, each round any mix of plan_set (valid, almost valid and junk
inputs), another own tool and ask_owner.

- P-CHATPLAN-01: plan_set takes exactly 1-10 steps, each a non-blank text of at most 80 characters and
  a state todo/doing/done; what it takes becomes one `plan` event with those steps in order (text
  stripped, text and state only); what it refuses shows nothing.
- P-CHATPLAN-02: plan_set is offered only on a stream; a `plan` event stands only between that call's
  tool_start and tool_end, so none after Stop or a question; the system prompt names plan_set only then.

Same rules as verification/tla/ChatStream.tla and verification/lean/Verification/ChatPlan.lean. The
model is a stand-in (I/O only). Seed PBT_SEED; cases PBT_CASES (default 1000).
"""
from __future__ import annotations

import asyncio
import os
import random
from typing import Any

from hypothesis import HealthCheck, given, seed, settings
from hypothesis import strategies as st

from noesis_brain.llm.types import LLMResponse, ToolCall

from test.peer_inbox_support import make_handler

SEED = int(os.environ.get("PBT_SEED") or random.SystemRandom().randrange(2**32))
CASES = int(os.environ.get("PBT_CASES") or 1000)
SETTINGS = settings(max_examples=CASES, deadline=None, suppress_health_check=list(HealthCheck))
print(f"[test_chat_plan_properties] PBT_SEED={SEED} PBT_CASES={CASES}")

_text = st.one_of(
    st.text(max_size=12),
    st.sampled_from(["", " ", "  Look  ", "x" * 80, "x" * 81, " " + "x" * 79, "☃" * 80, "\U0001f600" * 81]),
    st.integers(), st.none(),
)
_state = st.one_of(st.sampled_from(["todo", "doing", "done"]), st.sampled_from(["", "Done", "waiting"]), st.none(), st.integers())
_step = st.one_of(
    st.fixed_dictionaries({"text": _text, "state": _state}, optional={"extra": st.integers()}),
    st.fixed_dictionaries({"text": st.just("a")}), st.just("a"), st.none(),
)
_good = st.fixed_dictionaries({"text": st.text(min_size=1, max_size=20).filter(str.strip),
                               "state": st.sampled_from(["todo", "doing", "done"])})
# one step at an edge among good ones, so a loosened limit has nothing else to be refused for
_edge = st.sampled_from([{"text": "x" * 80, "state": "todo"}, {"text": "x" * 81, "state": "todo"}, {"text": " " + "x" * 79, "state": "done"},
                         {"text": "\U0001f600" * 80, "state": "doing"}, {"text": " ", "state": "done"}, {"text": "a", "state": "Done"}])
_near = st.tuples(st.lists(_good, max_size=10), _edge, st.integers(0, 10)).map(lambda t: {"steps": t[0][: t[2]] + [t[1]] + t[0][t[2] :]})
_plan_input = st.one_of(
    _near,
    st.lists(_good, min_size=1, max_size=10).map(lambda s: {"steps": s}),
    st.lists(_step, max_size=12).map(lambda s: {"steps": s}),
    st.just({}), st.just({"steps": "a"}), st.just({"steps": [{"text": "a", "state": "done"}] * 11}),
)
_call = st.one_of(
    _plan_input.map(lambda i: ("plan_set", i)),
    st.just(("goals_list", {})),
    st.just(("ask_owner", {"question": "Which?", "choices": ["a", "b"]})),
)
_round = st.lists(_call, min_size=1, max_size=3)


def _expected(inp: dict) -> list[dict] | None:
    """The property, said on its own: what a taken list shows, or None for a refusal."""
    steps = inp.get("steps")
    if not isinstance(steps, list) or not 1 <= len(steps) <= 10:
        return None
    out = []
    for s in steps:
        if not isinstance(s, dict):
            return None
        text, state = s.get("text"), s.get("state")
        if not isinstance(text, str) or text.strip() == "" or len(text) > 80 or state not in ("todo", "doing", "done"):
            return None
        out.append({"text": text.strip(), "state": state})
    return out


class _Model:
    supports_tools = True

    def __init__(self, rounds: list[Any]) -> None:
        self.rounds, self.n, self.offered, self.systems = rounds, 0, [], []

    async def generate_with_tools(self, messages: list[dict], tools: list[Any], opts: Any) -> LLMResponse:
        self.offered.append([t.name for t in tools])
        self.systems.append(opts.system_prompt)
        if self.n >= len(self.rounds):
            return LLMResponse(text="ok", model="m", provider="mock", usage={}, stop_reason="end_turn")
        r = self.rounds[self.n]
        self.n += 1
        return LLMResponse(text="", model="m", provider="mock", usage={}, stop_reason="tool_use",
                           tool_calls=[ToolCall(id=f"c{i}", name=n, input=a) for i, (n, a) in enumerate(r)])


@seed(SEED)
@SETTINGS
@given(st.lists(_round, min_size=1, max_size=4), st.booleans(), st.one_of(st.none(), st.integers(0, 8)))
def test_p_chatplan_01_02_the_step_list(rounds: list[Any], streamed: bool, stop_after: int | None) -> None:
    h = make_handler("did:noesis:nous:june")
    model = _Model(rounds)
    h.llm = model
    events: list[dict] = []

    def on_event(e: dict) -> None:
        events.append(e)
        if stop_after is not None and len(events) == stop_after:
            h.request_chat_stop()

    asyncio.run(h.local_chat("hi", [], on_event=on_event if streamed else None))

    # 02: offered only on a stream, every round; the prompt speaks of it only then
    assert all(("plan_set" in o) == streamed for o in model.offered)
    assert all(("plan_set" in s) == streamed and "short recap" in s for s in model.systems)
    if not streamed:
        assert not events
        for a in h._last_chat_actions:
            assert a["tool"] != "plan_set" or a["refused"]
        return

    # 01 and 02: walk the stream beside the calls the model made, in order
    calls = [c for r in rounds for c in r]
    k, i = 0, 0
    while i < len(events):
        e = events[i]
        assert e["type"] != "plan", "a plan outside a call"
        if e["type"] != "tool_start":
            i += 1
            continue
        name, inp = calls[k]
        assert e["tool"] == name
        inside = []
        i += 1
        while events[i]["type"] != "tool_end":
            inside.append(events[i])
            i += 1
        end = events[i]
        if name == "plan_set":
            want = _expected(inp)
            assert inside == ([] if want is None else [{"type": "plan", "steps": want}]), (inp, inside)
            assert end["error"] == (want is None)
        else:
            assert all(x["type"] != "plan" for x in inside)
        k += 1
        i += 1
    assert k == len(h._last_chat_actions)
