"""Property tests for the Nous API relay (D-MIND-16), on the real GridTools / ToolSets code with a
stand-in HTTP client (I/O only).

P-CHATCTL-01: every Grid call the relay makes (the catalog read and every tool call) goes to the
Nous's own Grid with the Nous's own Bearer token — never another identity, whatever the model puts
in the input (a ``token``, ``authorization`` or a DID in the input is data in the query or body).
P-CHATCTL-03: a call the Grid refuses reaches the model as a refusal naming the rule (from the
catalog's table when the code is known) and is never reported as done.

Seed: PBT_SEED (printed). Cases: PBT_CASES (default 1000).
"""
from __future__ import annotations

import asyncio
import json
import os
import random
from typing import Any

from hypothesis import HealthCheck, given, seed, settings
from hypothesis import strategies as st

from noesis_brain.tools.grid_catalog import CATALOG_PATH, GridRefused, GridTools, ToolSets
import pytest

pytestmark = pytest.mark.usefixtures("stage0_open")

SEED = int(os.environ.get("PBT_SEED") or random.SystemRandom().randrange(2**32))
CASES = int(os.environ.get("PBT_CASES") or 1000)
SETTINGS = settings(max_examples=CASES, deadline=None, suppress_health_check=list(HealthCheck))
print(f"[test_grid_relay_properties] PBT_SEED={SEED} PBT_CASES={CASES}")

BASE = "https://api.grid.test"
OWN_TOKEN = "own.jwt.token"
REFUSALS = {"civic_duty_unmet": {"rule": "D-MONEY-10", "text": "Civic duty unmet."}}


class _Resp:
    def __init__(self, status: int, text: str) -> None:
        self.status_code, self.text = status, text


class _Client:
    def __init__(self, catalog: dict[str, Any], answers: list[tuple[int, str]]) -> None:
        self.catalog, self.answers, self.calls = catalog, list(answers), []

    async def request(self, method: str, url: str, params: Any = None, json: Any = None, headers: Any = None) -> _Resp:
        self.calls.append({"method": method, "url": url, "params": params, "json": json, "headers": dict(headers or {})})
        if url == BASE + CATALOG_PATH:
            return _Resp(200, __import__("json").dumps(self.catalog))
        status, text = self.answers.pop(0) if self.answers else (200, "{}")
        return _Resp(status, text)


class _Tokens:
    def get_valid_token(self) -> str:
        return OWN_TOKEN


class _Wire:
    def __init__(self, client: _Client) -> None:
        self._base_url, self._token_manager, self._client = BASE, _Tokens(), client

    async def _get_client(self) -> _Client:
        return self._client


TOOLS = [
    {"name": "civic_account", "method": "GET", "path": "/api/v1/civic/account", "kind": "read"},
    {"name": "dues_pay", "method": "POST", "path": "/api/v1/civic/dues/:dueId/pay", "kind": "act"},
    {"name": "act_speak", "method": "POST", "path": "/api/v1/brain/actions", "kind": "act", "wire_action": "speak"},
    {"name": "works_list", "method": "GET", "path": "/api/v1/works", "kind": "read"},
]
CATALOG = {"version": 1, "tools": TOOLS, "refusals": REFUSALS}

# What a model might put in a tool input, including attempts at another identity.
_scalar = st.one_of(st.text(max_size=20), st.integers(-5, 10**6), st.booleans(), st.none())
def _safe_due_id(v: Any) -> Any:
    if v is None or v == "":
        return "due-1"
    s = "true" if v is True else "false" if v is False else str(v) if isinstance(v, (int, float, str)) else json.dumps(v)
    if s in (".", "..") or "/" in s or "\\" in s:
        return "due-1"
    return v


_input = st.dictionaries(
    st.sampled_from(["dueId", "method", "text", "channel", "token", "authorization", "Authorization", "did", "as_did", "role", "limit"]),
    st.one_of(_scalar, st.lists(_scalar, max_size=3)),
    max_size=6,
).map(lambda d: {**d, "dueId": _safe_due_id(d.get("dueId"))})
_answer = st.one_of(
    st.tuples(st.sampled_from([200, 201]), st.text(max_size=50)),
    st.tuples(st.sampled_from([400, 401, 403, 404, 409, 500]), st.sampled_from(
        ['{"error":"civic_duty_unmet"}', '{"error":"insufficient_balance"}', '{"error":"x","reason":"too poor"}', "boom", ""])),
)
_calls = st.lists(st.tuples(st.sampled_from([t["name"] for t in TOOLS]), _input, _answer), min_size=1, max_size=8)


def _run(calls: list[tuple[str, dict[str, Any], tuple[int, str]]]) -> tuple[_Client, list[tuple[str, bool]]]:
    client = _Client(CATALOG, [a for _, _, a in calls])
    tools = GridTools(_Wire(client))
    sets = ToolSets(None, tools, tick=lambda: 42)
    results: list[tuple[str, bool]] = []

    async def go() -> None:
        await tools.refresh()
        for name, tool_input, _ in calls:
            try:
                results.append((await sets.execute(name, tool_input), False))
            except GridRefused as exc:
                results.append((str(exc), True))

    asyncio.run(go())
    return client, results


@seed(SEED)
@SETTINGS
@given(_calls)
def test_p_chatctl_01_every_call_is_the_nous_itself(calls: list[tuple[str, dict[str, Any], tuple[int, str]]]) -> None:
    client, _ = _run(calls)
    assert len(client.calls) == len(calls) + 1  # the catalog, then one request per call
    for call in client.calls:
        assert call["url"].startswith(BASE + "/")
        assert call["headers"] == {"Authorization": f"Bearer {OWN_TOKEN}"}


@seed(SEED)
@SETTINGS
@given(_calls)
def test_p_chatctl_03_a_refusal_is_reported_with_its_rule(calls: list[tuple[str, dict[str, Any], tuple[int, str]]]) -> None:
    _, results = _run(calls)
    for (_, _, (status, text)), (output, refused) in zip(calls, results):
        assert refused == (not 200 <= status < 300)
        if refused:
            out = json.loads(output)
            assert out["denied"] is True and out["status"] == status
            if "civic_duty_unmet" in text:
                assert out["rule"] == "D-MONEY-10"
        else:
            assert "denied" not in output or text == output  # a success is passed on as the Grid wrote it
