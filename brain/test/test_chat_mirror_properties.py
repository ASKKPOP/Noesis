"""P-CHATMIRROR-01 on the real BrainHandler.local_chat, ToolSets, GridTools and ToolRunner: generated chat
turns that mix own tools, Grid tools (some the Grid refuses, some lacking a path parameter, so nothing is
sent), unknown names and a model that may fail at the end; on a Grid or off it; the audit post may fail.

The calls that sent a request to the Grid's tools, and only those, are posted once after the turn as
``tool_used`` actions in order, each a name, the digest of its output and whether it failed; also when
the model then fails; nothing is posted when none were sent; a failing post changes nothing of the turn.

Same rules as verification/tla/ChatMirror.tla and verification/lean/Verification/ChatMirror.lean. Model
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
from noesis_brain.llm.types import LLMResponse, ToolCall

from test.peer_inbox_support import make_handler
from test.test_grid_relay_properties import _Client, _Wire

SEED = int(os.environ.get("PBT_SEED") or random.SystemRandom().randrange(2**32))
CASES = int(os.environ.get("PBT_CASES") or 1000)
SETTINGS = settings(max_examples=CASES, deadline=None, suppress_health_check=list(HealthCheck))
print(f"[test_chat_mirror_properties] PBT_SEED={SEED} PBT_CASES={CASES}")

CATALOG = {"version": 1, "refusals": {}, "tools": [
    {"name": "civic_account", "method": "GET", "path": "/api/v1/civic/account", "kind": "read"},
    {"name": "dues_pay", "method": "POST", "path": "/api/v1/civic/dues/:dueId/pay", "kind": "act"},
]}
# (name, input, sends a request on a Grid)
_call = st.sampled_from([
    ("civic_account", {}, True), ("dues_pay", {"dueId": "d1"}, True), ("dues_pay", {}, False),
    ("goals_list", {}, False), ("my_state", {}, False), ("no_such_tool", {}, False),
])
_rounds = st.lists(st.lists(_call, min_size=1, max_size=3), max_size=3)


class _Model:
    supports_tools = True

    def __init__(self, rounds: list, fails: bool) -> None:
        self.rounds, self.fails, self.results = list(rounds), fails, []

    async def generate_with_tools(self, messages: list[dict], tools: list[Any], opts: Any) -> LLMResponse:
        if messages[-1]["role"] == "user" and isinstance(messages[-1]["content"], list):
            self.results += [r["content"] for r in messages[-1]["content"]]
        if self.rounds:
            calls = [ToolCall(id=f"c{i}", name=n, input=a) for i, (n, a, _) in enumerate(self.rounds.pop(0))]
            return LLMResponse(text="", model="m", provider="mock", usage={}, stop_reason="tool_use", tool_calls=calls)
        if self.fails:
            raise LLMError("x", "down")
        return LLMResponse(text="ok", model="m", provider="mock", usage={}, stop_reason="end_turn")


SEEN = {"mirrored": 0, "nothing": 0, "after_failure": 0, "post_failed": 0, "refused": 0}


@seed(SEED)
@SETTINGS
@given(_rounds, st.booleans(), st.booleans(), st.booleans(), st.sampled_from([200, 403]))
def test_p_chatmirror_01_the_grid_gets_the_digests_of_what_it_was_sent(
    rounds: list, fails: bool, on_grid: bool, post_fails: bool, status: int
) -> None:
    h = make_handler("did:noesis:nous:june")
    asked = [c for r in rounds for c in r]
    client = _Client(CATALOG, [(status, '{"balance_wei": "SECRET"}')] * len(asked))
    post = AsyncMock(side_effect=RuntimeError("grid down") if post_fails else None)
    wire = None
    if on_grid:
        wire = _Wire(client)
        wire.post_actions = post
    h._grid_wire_client = wire
    h._grid_tools = None
    model = _Model(rounds, fails)
    h.llm = model
    reply: str | None = None
    try:
        reply = asyncio.run(h.local_chat("hi", []))
    except LLMError:
        pass

    assert reply == (None if fails else "ok")  # a failing post changes nothing
    want = [i for i, (_, _, sends) in enumerate(asked) if sends and on_grid]
    if not want:
        SEEN["nothing"] += 1
        post.assert_not_awaited()
        return
    post.assert_awaited_once()
    actions = post.await_args.args[0]
    assert [a["action_type"] for a in actions] == ["tool_used"] * len(want)
    assert [a["metadata"]["tool_name"] for a in actions] == [asked[i][0] for i in want]
    for a, i in zip(actions, want):
        assert set(a) == {"action_type", "channel", "text", "metadata"} and a["channel"] == a["text"] == ""
        assert set(a["metadata"]) == {"tool_name", "output_sha256", "is_error"}
        assert a["metadata"]["output_sha256"] == hashlib.sha256(model.results[i].encode()).hexdigest()
        assert a["metadata"]["is_error"] is (status != 200)
    assert "SECRET" not in json.dumps(actions)
    SEEN["mirrored"] += 1
    SEEN["after_failure"] += fails
    SEEN["post_failed"] += post_fails
    SEEN["refused"] += status != 200


def test_p_chatmirror_01_the_runs_above_reached_every_case() -> None:
    assert all(SEEN.values()), SEEN
