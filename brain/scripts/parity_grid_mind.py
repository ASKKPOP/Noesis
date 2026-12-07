"""Parity fixture for the mind and the tool cycle on a Grid (port piece P4, PR 3, P-GRIDMIND):
the Python Brain's clock follower (``follow_once``) against a scripted Grid and a scripted model.

A decision on a Grid reads where the Nous stands (the roster and region feeds), offers the places
it can walk to, posts a ``speak`` or a ``move`` to the Grid, and a tool cycle mirrors what ran as
digests. Recorded per tick that did something: the model requests by kind (byte for byte), the
posts a step made, the place feeds read, the cycle markers; and after it ``/local/state``, the
state hashes and the memory rows. The Rust Brain replays it
(``brain-rs/server/tests/grid_mind_parity.rs``).

Left out on purpose:
- the cycles not ported yet (economic, property) and the conversation and
  peer-inbox cycles (their own fixtures) are switched off in the Python Brain; the work cycle
  runs and finds no Work;
- the Grid's Nous API catalog answers 404, so no cycle is offered the Grid's tools (PR 3b).

The tick batch of the body is ``ticks_grid_body``'s subject, so only posts holding ``speak``,
``move`` or ``tool_used`` are recorded here. A reflection's reply is held back, so that on a tick
with both, the decision writes its memory first in both Brains."""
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
from noesis_brain.wire.client import GridWireClient
from noesis_brain.wire.clock_follower import follow_once
from noesis_brain.wire.token_manager import TokenManager

from scripts.parity_chat import TAGS_OK, _env, _ollama_reply, _t
from scripts.parity_grid_ticks import ACTIONS, CIVIC, CLOCK, SEED, _brain_settle, _markers, _tick
from scripts.parity_local import _rows
from scripts.parity_mind import KAI, NOW, NOW_FORM, PRIOR, _mask, _minute
from scripts.parity_tool_cycle import ANSWERS, FETCH, SEARCH, TOOLS, _ollama_calls, _ollama_text, registry

ROSTER = "/api/v1/grid/nous"
REGIONS = "/api/v1/grid/regions"
STEP_ACTIONS = ("speak", "move", "tool_used")
#: Ticks between two decisions: the feeds change once per decision.
PER_DECISION = 20
REFLECTION_HELD_S = 0.15
#: The cycles of later pull requests.
NOT_PORTED = ("economic", "property", "conversation", "peer_inbox")


def _feeds(nous: Any, regions: Any, connections: Any, nous_status: int = 200, regions_status: int = 200) -> dict[str, Any]:
    return {ROSTER: [nous_status, json.dumps({"nous": nous}, ensure_ascii=False)],
            REGIONS: [regions_status, json.dumps({"regions": regions, "connections": connections}, ensure_ascii=False)]}


def _roster(region: Any) -> list[Any]:
    return [{"did": "did:noesis:other", "region": "tower"}, {"did": "{did}", "region": region}]


MAP = [
    {"id": "agora", "name": "Agora", "description": "The public square."},
    {"id": "garden", "name": "Garden of Names", "description": "Roses. " * 40},
    {"id": "library", "name": "Library"},
    {"id": "tower", "name": "Tower", "description": "One way in."},
]
LINKS = [
    {"fromRegion": "agora", "toRegion": "garden", "bidirectional": True},
    {"fromRegion": "library", "toRegion": "agora", "bidirectional": True},
    {"fromRegion": "tower", "toRegion": "agora", "bidirectional": False},
]
_HERE = _feeds(_roster("agora"), MAP, LINKS)
_ODD = _feeds(
    [7, None, {"did": "{did}", "region": "광장 \U0001f30d"}, {"did": "{did}", "region": "agora"}],
    ["x", {"id": 5}, {"id": "광장 \U0001f30d", "name": ""}, {"id": "a", "name": 12.5, "description": 0},
     {"id": "b", "name": {"n": [1, 2.0, "y'z"]}, "description": ["d", None]}, {"id": "c", "description": "é" * 200},
     {"id": "a", "name": "later wins", "description": True}],
    [None, 3, {"fromRegion": "광장 \U0001f30d", "toRegion": "a"}, {"fromRegion": "광장 \U0001f30d", "toRegion": "a"},
     {"fromRegion": "b", "toRegion": "광장 \U0001f30d", "bidirectional": 1}, {"fromRegion": "c", "toRegion": "광장 \U0001f30d", "bidirectional": []},
     {"fromRegion": "광장 \U0001f30d", "toRegion": "c", "bidirectional": False}, {"fromRegion": "광장 \U0001f30d", "toRegion": "광장 \U0001f30d"},
     {"fromRegion": "광장 \U0001f30d", "toRegion": "nowhere"}, {"fromRegion": "광장 \U0001f30d", "toRegion": ["a"]}],
)
#: (decision reply, the place feeds served while it is made). Decisions come at ticks 2, 22, 42, …
DECISIONS: list[tuple[Any, dict[str, Any]]] = [
    ({"action": "speak", "text": "  The sky is wide  "}, _HERE),
    ({"action": "move", "to": "garden"}, _HERE),
    ({"action": "move", "to": "agora"}, _HERE),            # where it stands: not a place to walk to
    ({"action": "move", "to": "tower"}, _HERE),            # one way, the wrong way
    ({"action": "move", "to": 7}, _HERE),
    ({"action": "move"}, _HERE),
    ({"action": "speak", "text": "별 " * 400}, _HERE),        # cut at 500 characters
    ({"action": "speak", "text": " \n\t "}, _HERE),
    ({"action": "speak", "text": 5}, _HERE),
    ({"action": "use_grid", "note": "look at my account"}, _HERE),  # not offered: nothing happens
    ({"action": "work_task", "note": "found it", "completed": True}, _HERE),
    ({"action": "rest", "note": "tired eyes"}, _HERE),
    ({"action": "move", "to": "library"}, _feeds([], MAP, LINKS, nous_status=500)),   # not placed
    ({"action": "speak", "text": "still here"}, _feeds([{"did": "did:noesis:other", "region": "agora"}], MAP, LINKS)),
    ({"action": "move", "to": "garden"}, _feeds(_roster("agora"), MAP, LINKS, regions_status=503)),
    ({"action": "move", "to": "a"}, _ODD),
    ({"action": "move", "to": "agora"}, _feeds(_roster("garden"), MAP, LINKS)),
    ({"action": "move", "to": "b"}, _ODD),
    ({"action": "move", "to": ["garden"]}, _HERE),
    ("not json at all", _HERE),
    ({"action": "rest"}, _feeds(_roster(""), MAP, LINKS)),
    ({"action": "move", "to": "library"}, {ROSTER: [200, "not json"], REGIONS: [200, "[1]"]}),
    ({"action": "move", "to": "library"}, _HERE),
]


def _decision_replies() -> list[dict[str, Any]]:
    return [_ollama_reply(d if isinstance(d, str) else json.dumps(d, ensure_ascii=False)) for d, _ in DECISIONS]


TASKS = _ollama_reply('{"tasks": ["find Vega in the sky", "find Deneb"]}')
REFLECTION = _ollama_reply("I keep looking east.\nWIKI_UPDATE: Vega")
REST = _ollama_reply('{"action": "rest", "note": ""}')
NO_EARN = "  earn_money: false\n"


def _tool_replies(*replies: str) -> list[dict[str, Any]]:
    return [{"status": 200, "headers": {"Content-Type": "application/json"}, "body": r} for r in replies]


SCENARIOS: list[dict[str, Any]] = [
    {"name": "places", "yaml": KAI, "memories": PRIOR, "ticks": len(DECISIONS) * PER_DECISION,
     "places": [p for _, p in DECISIONS],
     "model": {"plan": [TASKS], "decision": _decision_replies(), "reflection": [REFLECTION]}, "tags": [TAGS_OK]},
    {"name": "model_down_then_up", "yaml": KAI, "memories": [], "ticks": 45, "places": [_HERE],
     "model": {"plan": [TASKS], "decision": [_ollama_reply('{"action": "speak", "text": "hello"}')], "reflection": [REFLECTION]},
     "tags": [_t(500, ""), _t(500, ""), _t(500, ""), TAGS_OK]},
    {"name": "research", "yaml": KAI + NO_EARN, "memories": [], "ticks": 560, "places": [_HERE],
     "model": {"plan": [TASKS], "decision": [REST], "reflection": [REFLECTION],
               "tools": _tool_replies(_ollama_calls(SEARCH), _ollama_calls(FETCH, ("dance", {})), _ollama_text("Vega is in Lyra."),
                                      _ollama_calls(SEARCH, text="again"), _ollama_text(""))},
     "tags": [TAGS_OK]},
    {"name": "research_model_fails_after_a_call", "yaml": KAI + NO_EARN, "memories": [], "ticks": 520, "places": [_HERE],
     "model": {"plan": [TASKS], "decision": [REST], "reflection": [REFLECTION],
               "tools": [*_tool_replies(_ollama_calls(SEARCH, FETCH)), _t(500, "boom")]},
     "answers": {**ANSWERS, "web_fetch": "!timed out"}, "tags": [TAGS_OK]},
    {"name": "research_without_calls", "yaml": KAI + NO_EARN, "memories": [], "ticks": 520, "places": [_HERE],
     "model": {"plan": [TASKS], "decision": [REST], "reflection": [REFLECTION],
               "tools": _tool_replies(_ollama_text("Nothing to look up."))}, "tags": [TAGS_OK]},
]


#: The social cycle runs beside these ticks; unscripted, its model does nothing (see ticks_grid_social).
SOCIAL_MARKER = "You have a moment for social and civic life"
SOCIAL_IDLE = _ollama_reply('{"action": "none"}')


def _kind(body: str) -> str:
    if '"tools":' in body:
        return "tools"
    for marker, kind in (("You are planning how to pursue", "plan"), ("Decide what to do right now", "decision"),
                         ("Review these recent experiences", "reflection"), (SOCIAL_MARKER, "social")):
        if marker in body:
            return kind
    return "other"


class _World:
    """One server standing in for the Grid and one for the model."""

    def __init__(self, spec: dict[str, Any]) -> None:
        self.spec = spec
        self.did = ""
        self.clock: list[Any] = [200, "{}"]
        self.feeds: dict[str, list[Any]] = {}
        self.used: dict[str, int] = {}
        self.model: dict[str, list[str]] = {}
        self.posts: list[str] = []
        self.reads: list[str] = []
        self.unsigned = 0
        self.url = ""
        self.model_url = ""
        self.runners: list[web.AppRunner] = []

    async def _grid(self, request: web.Request) -> web.Response:
        body = await request.read()
        if not request.headers.get("Authorization", "").startswith("Bearer "):
            self.unsigned += 1
        if request.method == "GET" and request.path == CLOCK:
            return web.Response(status=self.clock[0], body=self.clock[1].encode())
        if request.method == "POST" and request.path == ACTIONS:
            text = body.decode("utf-8")
            if any(a["action_type"] in STEP_ACTIONS for a in json.loads(text)["actions"]):
                self.posts.append(text)
            return web.Response(status=200, body=b'{"accepted": 1}')
        if request.method == "GET" and request.path in self.feeds:
            self.reads.append(request.path)
            status, text = self.feeds[request.path]
            return web.Response(status=status, body=text.replace("{did}", self.did).encode(), content_type="application/json")
        return web.Response(status=404, text="not found")

    def _next(self, key: str, replies: list[dict[str, Any]]) -> dict[str, Any]:
        n = self.used.get(key, 0)
        self.used[key] = n + 1
        return replies[min(n, len(replies) - 1)]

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

    async def start(self) -> None:
        urls = []
        for handle in (self._grid, self._model):
            app = web.Application()
            app.router.add_route("*", "/{tail:.*}", handle)
            runner = web.AppRunner(app, access_log=None)
            await runner.setup()
            site = web.TCPSite(runner, "127.0.0.1", 0)
            await site.start()
            self.runners.append(runner)
            urls.append(f"http://127.0.0.1:{site._server.sockets[0].getsockname()[1]}")  # type: ignore[union-attr]
        self.url, self.model_url = urls

    async def stop(self) -> None:
        for runner in self.runners:
            await runner.cleanup()


async def _run(spec: dict[str, Any], data_dir: Path) -> dict[str, Any]:
    world = _World(spec)
    await world.start()
    app = create_brain_app(nous_name="kai", config_data=yaml.safe_load(spec["yaml"]), data_dir=str(data_dir),
                           llm_provider="ollama", ollama_host=world.model_url, small_model_override="qwen3:4b",
                           primary_model_override="qwen3:4b", large_model_override="qwen3:4b")
    handler = app.handler
    world.did = handler.did
    answers = spec.get("answers", ANSWERS)
    handler._tool_registry = registry(answers)
    for name in NOT_PORTED:
        assert callable(getattr(handler, f"_should_run_{name}_cycle")), name
        setattr(handler, f"_should_run_{name}_cycle", lambda tick: False)
    safe = handler.did.replace(":", "_")
    if spec["memories"]:
        import sqlite3  # noqa: PLC0415

        conn = sqlite3.connect(data_dir / "nous.db")
        conn.executemany("INSERT INTO memories (memory_type, content, importance, source_did, location, tick, created_at)"
                         " VALUES (?, ?, ?, ?, ?, ?, ?)", spec["memories"])
        conn.commit()
        conn.close()
    given_minutes = {_minute(m[6]) for m in spec["memories"]}
    given = {m[6] for m in spec["memories"]}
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
            await follow_once(client, handler, state, sleep=no_wait)
            await _brain_settle()
            sent = world.posts[posts:]
            read = world.reads[reads:]
            if not (world.model or sent or read):
                continue
            h = compute_pre_deletion_state_hash(handler)
            rows = _rows(data_dir / "nous.db")["memories"]
            at = rows["columns"].index("created_at")
            for r in rows["rows"]:
                if r[at] not in given and NOW_FORM.fullmatch(r[at]):
                    r[at] = NOW
            ledger = _rows(data_dir / f"ledger_{safe}.db")["goal_tasks"]["rows"]
            steps.append({
                "tick": tick,
                "model": {k: [_mask(b, world.model_url, given_minutes) for b in v] for k, v in sorted(world.model.items())},
                "posts": sent,
                "reads": read,
                "markers": _markers(handler),
                "state": _mask(json.dumps(handler.get_state()), world.url, given_minutes),
                "hashes": [h["psyche_hash"], h["thymos_hash"], h["telos_hash"], h["memory_stream_hash"]],
                "memories": rows["rows"],
                "ledger": ledger,
            })
    finally:
        await client.aclose()
        await world.stop()
    assert world.unsigned == 0, "a request without the Nous's token"
    return {"name": spec["name"], "yaml": spec["yaml"], "nous_name": "kai", "did": handler.did, "civic_did": CIVIC,
            "memories": spec["memories"], "ticks": spec["ticks"], "places": spec["places"], "model": spec["model"],
            "tags": spec["tags"], "tools": TOOLS, "answers": answers, "steps": steps}


def ticks_grid_mind_fixture() -> dict[str, Any]:
    quiet = [logging.getLogger(n) for n in ("noesis_brain.rpc.handler", "noesis_brain.llm.router",
                                            "noesis_brain.wire.client", "noesis_brain.wire.clock_follower",
                                            "noesis_brain.tools.grid_catalog", "aiohttp.access")]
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
