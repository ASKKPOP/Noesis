"""Parity fixture for the Grid's tools inside the mind's cycles (port piece P4, PR 3b, P-CYCLEGRID-01..02):
the Python Brain's clock follower (``follow_once``) against a scripted Grid (the Nous API catalog and the
routes it names, the place feeds) and a scripted model.

A decision on a Grid whose catalog offers tools lists ``use_grid`` among its options; choosing it runs
one tool loop over the Grid's tools alone, toward the goal (at most six model turns). The research cycle
on such a Grid has the built-in tools first and then the Grid's (a Grid tool a built-in tool shares a
name with is not offered). What ran is mirrored to the Grid as digests only. When the catalog cannot
be read or offers nothing, the prompts and tool lists are what they were.

Recorded per tick that did something: the model requests by kind (byte for byte; the two tool loops
apart), the posts a step made, the place feeds read, the requests the Grid's tools sent (and the
catalog reads), the cycle markers; and after it ``/local/state``, the state hashes, the memory rows and
the goal ledger. The Rust Brain replays it (``brain-rs/server/tests/grid_tools_parity.rs``).

Left out on purpose: the cycles not ported yet (property) and the conversation, peer-inbox and economic
cycles (their own fixtures) are switched off in the Python Brain; the social cycle's model answers
"none", the work and reveal cycles find nothing to do."""
from __future__ import annotations

import asyncio
import json
import logging
import tempfile
from pathlib import Path
from typing import Any
from unittest.mock import patch

import yaml
from aiohttp import web
from nacl.signing import SigningKey  # type: ignore[import]

from noesis_brain.__main__ import create_brain_app
from noesis_brain.state_hash import compute_pre_deletion_state_hash
from noesis_brain.tools.grid_catalog import CATALOG_PATH
from noesis_brain.wire.client import GridWireClient
from noesis_brain.wire.clock_follower import follow_once
from noesis_brain.wire.token_manager import TokenManager

from scripts.parity_chat import TAGS_OK, _env, _ollama_reply, _t
from scripts.parity_grid_mind import (
    NO_EARN, PER_DECISION, REFLECTION, REFLECTION_HELD_S, REST, SOCIAL_IDLE, SOCIAL_MARKER, TASKS, _HERE,
    _World as _MindWorld, _tool_replies,
)
from scripts.parity_grid_ticks import CIVIC, SEED, _brain_settle, _markers, _tick
from scripts.parity_local import _rows
from scripts.parity_mind import KAI, NOW, NOW_FORM, _mask
from scripts.parity_tool_cycle import ANSWERS, FETCH, SEARCH, TOOLS, _ollama_calls, _ollama_text, registry

#: The cycles of other fixtures.
NOT_RUN = ("economic", "property", "conversation", "peer_inbox")

CATALOG = {
    "version": 1,
    "tools": [
        {"name": "civic_account", "description": "Your balance.", "input_schema": {"type": "object", "properties": {}},
         "method": "GET", "path": "/api/v1/civic/account", "kind": "read", "open_while_denied": True},
        {"name": "dues_pay", "description": "Pay a due.",
         "input_schema": {"type": "object", "properties": {"dueId": {"type": "string"}, "method": {"type": "string"}}, "required": ["dueId"]},
         "method": "POST", "path": "/api/v1/civic/dues/:dueId/pay", "kind": "act", "open_while_denied": True},
        {"name": "act_speak", "description": "Say something.",
         "input_schema": {"type": "object", "properties": {"channel": {"type": "string"}, "text": {"type": "string"}}},
         "method": "POST", "path": "/api/v1/brain/actions", "kind": "act", "wire_action": "speak", "open_while_denied": False},
        {"name": "web_search", "description": "A Grid tool a built-in tool shadows.", "input_schema": {"type": "object", "properties": {}},
         "method": "GET", "path": "/api/v1/shadowed", "kind": "read", "open_while_denied": True},
    ],
    "refusals": {"civic_duty_unmet": {"rule": "D-MONEY-10", "text": "The civic duty is not met."}},
}
GRID_ANSWERS = {
    "GET /api/v1/civic/account": [200, '{"civic_did": "did:civic:genesis:0007", "balance_wei": "410"}'],
    "POST /api/v1/civic/dues/due-1/pay": [403, '{"error": "civic_duty_unmet"}'],
    "GET /api/v1/shadowed": [200, "should never be asked"],
}
FOUND = _ollama_text("I have 410 wei; my civic duty is unmet.")
LONG_NOTE = "look around the Agora and the Garden of Names " * 12   # cut at 300 characters


def _use(note: Any) -> dict[str, Any]:
    return _ollama_reply(json.dumps({"action": "use_grid", "note": note}, ensure_ascii=False))


USE_DECISIONS = [
    _use("look at my account"),
    _use("nothing in mind"),
    _use("check again"),
    _use(LONG_NOTE),
    _use(None),
    _ollama_reply('{"action": "rest", "note": "tired eyes"}'),
]

SCENARIOS: list[dict[str, Any]] = [
    {"name": "use_grid", "yaml": KAI, "memories": [], "ticks": len(USE_DECISIONS) * PER_DECISION, "places": [_HERE],
     "catalog": [200, json.dumps(CATALOG)],
     "model": {"plan": [TASKS], "decision": USE_DECISIONS, "reflection": [REFLECTION],
               "tools_use": [
                   # 1: a read, a refused pay, a speak through the wire, an unknown tool; then the model's text
                   *_tool_replies(
                       _ollama_calls(("civic_account", {}), ("dues_pay", {"dueId": "due-1", "method": "wei"}),
                                     ("act_speak", {"channel": "agora", "text": "Hello, Genesis."}), ("no_such_tool", {})),
                       FOUND,
                       # 2: no call, only text: nothing is remembered
                       _ollama_text("Nothing to do."),
                       # 3: a call, then the model fails: what ran is mirrored, nothing is remembered
                       _ollama_calls(("civic_account", {}))),
                   _t(500, "boom"),
                   # 4, 5: a plain look
                   *_tool_replies(_ollama_calls(("civic_account", {})), FOUND, _ollama_calls(("civic_account", {})), FOUND)]},
     "tags": [TAGS_OK]},
    {"name": "no_catalog", "yaml": KAI, "memories": [], "ticks": 3 * PER_DECISION, "places": [_HERE],
     "catalog": [404, '{"error": "not_found"}'],
     "model": {"plan": [TASKS], "decision": [_use("look at my account")], "reflection": [REFLECTION]},
     "tags": [TAGS_OK]},
    {"name": "empty_catalog", "yaml": KAI, "memories": [], "ticks": 3 * PER_DECISION, "places": [_HERE],
     "catalog": [200, json.dumps({"version": 1, "tools": [], "refusals": {}})],
     "model": {"plan": [TASKS], "decision": [_use("look at my account")], "reflection": [REFLECTION]},
     "tags": [TAGS_OK]},
    {"name": "research", "yaml": KAI + NO_EARN, "memories": [], "ticks": 560, "places": [_HERE],
     "catalog": [200, json.dumps(CATALOG)],
     "model": {"plan": [TASKS], "decision": [REST], "reflection": [REFLECTION],
               "tools_research": [
                   *_tool_replies(
                       _ollama_calls(SEARCH), _ollama_calls(FETCH, ("civic_account", {}), ("dues_pay", {"dueId": "due-1"})),
                       _ollama_text("Vega is in Lyra; I have 410 wei."),
                       # the second cycle: a call, then the model fails
                       _ollama_calls(("civic_account", {}), ("act_speak", {"channel": "agora", "text": "Vega!"}))),
                   _t(500, "boom")]},
     "tags": [TAGS_OK]},
    {"name": "research_no_catalog", "yaml": KAI + NO_EARN, "memories": [], "ticks": 520, "places": [_HERE],
     "catalog": [404, '{"error": "not_found"}'],
     "model": {"plan": [TASKS], "decision": [REST], "reflection": [REFLECTION],
               "tools_research": _tool_replies(_ollama_calls(SEARCH), _ollama_text("Vega is in Lyra."))},
     "tags": [TAGS_OK]},
]


def _kind(body: str) -> str:
    if '"tools":' in body:
        return "tools_use" if "Act on your goal with your Grid's tools" in body else "tools_research"
    for marker, kind in (("You are planning how to pursue", "plan"), ("Decide what to do right now", "decision"),
                         ("Review these recent experiences", "reflection"), (SOCIAL_MARKER, "social")):
        if marker in body:
            return kind
    return "other"


class _World(_MindWorld):
    """The mind's stand-in Grid and model, plus the Nous API catalog and the routes it names."""

    catalog: list[Any] = [404, ""]
    grid_calls: list[list[str]] = []
    catalog_reads = 0

    async def _grid(self, request: web.Request) -> web.Response:
        if request.method == "GET" and request.path == CATALOG_PATH:
            if not request.headers.get("Authorization", "").startswith("Bearer "):
                self.unsigned += 1
            self.catalog_reads += 1
            return web.Response(status=self.catalog[0], body=self.catalog[1].encode(), content_type="application/json")
        key = f"{request.method} {request.path}"
        if key in GRID_ANSWERS:
            if not request.headers.get("Authorization", "").startswith("Bearer "):
                self.unsigned += 1
            self.grid_calls.append([key, (await request.read()).decode("utf-8")])
            status, text = GRID_ANSWERS[key]
            return web.Response(status=status, body=text.encode(), content_type="application/json")
        return await super()._grid(request)

    async def _model(self, request: web.Request) -> web.Response:
        body = (await request.read()).decode("utf-8")
        if request.path == "/api/tags":
            reply = self._next("tags", self.spec["tags"])
        else:
            kind = _kind(body)
            self.model.setdefault(kind, []).append(body)
            replies = self.spec["model"].get(kind)
            idle = SOCIAL_IDLE if kind == "social" else _t(404, f"no script for {kind}")
            reply = self._next(kind, replies) if replies else idle
            if kind == "reflection":
                await asyncio.sleep(REFLECTION_HELD_S)
        return web.Response(status=reply.get("status", 200), headers=reply.get("headers", {}),
                            body=reply.get("body", "").encode("utf-8"))


async def _run(spec: dict[str, Any], data_dir: Path) -> dict[str, Any]:
    world = _World(spec)
    world.catalog, world.grid_calls, world.catalog_reads = spec["catalog"], [], 0
    await world.start()
    app = create_brain_app(nous_name="kai", config_data=yaml.safe_load(spec["yaml"]), data_dir=str(data_dir),
                           llm_provider="ollama", ollama_host=world.model_url, small_model_override="qwen3:4b",
                           primary_model_override="qwen3:4b", large_model_override="qwen3:4b")
    handler = app.handler
    world.did = handler.did
    handler._tool_registry = registry(ANSWERS)
    for name in NOT_RUN:
        assert callable(getattr(handler, f"_should_run_{name}_cycle")), name
        setattr(handler, f"_should_run_{name}_cycle", lambda tick: False)
    safe = handler.did.replace(":", "_")
    tokens = TokenManager(existence_did=handler.did, civic_did=CIVIC, signing_key=SigningKey(SEED))
    with patch("noesis_brain.wire.client.validate_grid_url", lambda u: None):
        client = GridWireClient(grid_url=world.url, token_manager=tokens, brain_did=handler.did)
    handler._grid_wire_client = client

    async def no_wait(_seconds: float) -> None:
        return None

    state: dict[str, Any] = {}
    steps = []
    try:
        for tick in range(1, spec["ticks"] + 1):
            world.clock = _tick(tick)
            world.feeds = spec["places"][min((tick - 1) // PER_DECISION, len(spec["places"]) - 1)]
            world.model, posts, reads = {}, len(world.posts), len(world.reads)
            asked, catalog = len(world.grid_calls), world.catalog_reads
            await follow_once(client, handler, state, sleep=no_wait)
            await _brain_settle()
            sent, read = world.posts[posts:], world.reads[reads:]
            called, catalogs = world.grid_calls[asked:], world.catalog_reads - catalog
            if not (world.model or sent or read or called or catalogs):
                continue
            h = compute_pre_deletion_state_hash(handler)
            rows = _rows(data_dir / "nous.db")["memories"]
            at = rows["columns"].index("created_at")
            for r in rows["rows"]:
                if NOW_FORM.fullmatch(r[at]):
                    r[at] = NOW
            ledger = _rows(data_dir / f"ledger_{safe}.db")["goal_tasks"]["rows"]
            steps.append({
                "tick": tick,
                "model": {k: [_mask(b, world.model_url, set()) for b in v] for k, v in sorted(world.model.items())},
                "posts": sent,
                "reads": read,
                "grid_calls": called,
                "catalog_reads": catalogs,
                "markers": _markers(handler),
                "state": _mask(json.dumps(handler.get_state()), world.url, set()),
                "hashes": [h["psyche_hash"], h["thymos_hash"], h["telos_hash"], h["memory_stream_hash"]],
                "memories": rows["rows"],
                "ledger": ledger,
            })
    finally:
        await client.aclose()
        await world.stop()
    assert world.unsigned == 0, "a request without the Nous's token"
    return {"name": spec["name"], "yaml": spec["yaml"], "nous_name": "kai", "did": handler.did, "civic_did": CIVIC,
            "ticks": spec["ticks"], "places": spec["places"], "model": spec["model"], "tags": spec["tags"],
            "catalog": spec["catalog"], "grid_answers": GRID_ANSWERS, "tools": TOOLS, "answers": ANSWERS, "steps": steps}


def ticks_grid_tools_fixture() -> dict[str, Any]:
    quiet = [logging.getLogger(n) for n in ("noesis_brain.rpc.handler", "noesis_brain.llm.router",
                                            "noesis_brain.wire.client", "noesis_brain.wire.clock_follower",
                                            "noesis_brain.tools.grid_catalog", "noesis_brain.tools.runner", "aiohttp.access")]
    for logger in quiet:
        logger.disabled = True
    try:
        out = []
        for spec in SCENARIOS:
            with tempfile.TemporaryDirectory() as tmp, _env({"NOUS_DID": None, "NOUS_HOME": None}):
                out.append(asyncio.run(_run(spec, Path(tmp) / "brain-data")))
        return {"now_form": NOW_FORM.pattern, "now": NOW, "seed_hex": SEED.hex(), "per_decision": PER_DECISION,
                "reflection_held_s": REFLECTION_HELD_S, "scenarios": out}
    finally:
        for logger in quiet:
            logger.disabled = False
