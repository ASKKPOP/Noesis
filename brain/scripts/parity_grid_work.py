"""Parity fixture for the work cycle on a Grid (port piece P4, PR 6b, P-NOUSWORK-03): the Python
Brain's clock follower (``follow_once``) against a scripted Grid holding Work cards and a scripted
model.

Every fifth tick the Brain reads the Works it builds and the ones waiting for a verifier, takes its
own step on at most two of them, and sends each naming the version it read. Recorded per tick: the
Work reads, the model requests by kind (byte for byte), the steps posted (path and body), the
cycle's marker, the Works left alone, and after it ``/local/state``, the state hashes and the memory
rows. The Rust Brain replays it (``brain-rs/server/tests/grid_work_parity.rs``).

Left out on purpose:
- the cycles not ported yet (economic, property) and the tool, conversation and
  peer-inbox cycles (their own fixtures) are switched off in the Python Brain;
- the Grid's Nous API catalog and the place feeds answer 404.

Each tick waits for its cycle, so the one-cycle-at-a-time guard is not seen here
(``brain/test/test_work_cycle_guard.py``, ``grid_work_properties.rs``)."""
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
from scripts.parity_grid_mind import SOCIAL_IDLE, SOCIAL_MARKER
from scripts.parity_grid_mind import _World as _MindWorld
from scripts.parity_grid_ticks import CIVIC, SEED, _brain_settle, _tick
from scripts.parity_local import _rows
from scripts.parity_mind import KAI, NOW, NOW_FORM, PRIOR, _mask, _minute
from scripts.parity_tool_cycle import ANSWERS, SEARCH, TOOLS, _ollama_calls, _ollama_text, registry

WORKS = "/api/v1/works"
OTHER = "did:civic:noesis:other"
#: The cycles of later pull requests, and the cycles with fixtures of their own.
NOT_PORTED = ("tool", "economic", "property", "conversation", "peer_inbox")
QUIET = {"plan": [_ollama_reply('{"tasks": []}')], "decision": [_ollama_reply('{"action": "rest", "note": ""}')]}


def _id(n: int) -> str:
    return f"00000000-0000-4000-8000-{n:012d}"


def _card(n: Any, stage: str, builder: str = CIVIC, version: Any = 3, **more: Any) -> dict[str, Any]:
    card = {"work_id": _id(n) if isinstance(n, int) else n, "stage": stage, "builder": builder, "version": version,
            "goal": f"a lighthouse {n}", "for_whom": "sailors", "for_what": "safety", "how": "a lamp", "which": [],
            "checks": ["it shines", "it turns"], "results": [None, None],
            "plan": [{"step": 1, "do": "draw it", "done": False}, {"step": 2, "do": "light it", "done": False}]}
    card.update(more)
    return card


def _list(*cards: Any) -> list[Any]:
    return [200, json.dumps({"works": list(cards)}, ensure_ascii=False)]


NONE = _list()
TAKEN = [200, json.dumps({"work": {"work_id": _id(1), "version": 4}})]
STALE = [409, '{"error": "stale"}']

GOAL = _card(1, "goal")
BUILD = _card(2, "build")
TEST = _card(3, "test", results=[{"passed": True, "evidence": "seen"}, None])
VERIFY = _card(4, "verify", builder=OTHER, results=[{"passed": True, "evidence": "lit"}, {"passed": True, "evidence": "turns"}])
DEPLOY = _card(5, "deploy")
NOTICE = _card(6, "notice", result={"where": "the quay", "changed": "ships see"})

SAID = {
    "answer": '{"accept": false, "reason": "I cannot reach the sea"}',
    "verify": 'I looked. {"confirm": true, "reason": "evidence shows it"}',
    "deploy": '{"where": "this card", "changed": "a drawing"}',
    "notice": '{"goal_info": "a light", "guide": "look up", "presentation": "drawn then lit"}',
}


def _scripts(*replies: str) -> list[dict[str, Any]]:
    return [_ollama_reply(r) for r in replies]


#: (tick, builder list, verify list, answer to a step posted this tick).
Tick = tuple[int, list[Any], list[Any], list[Any]]

STEPS_TICKS: list[Tick] = [
    (1, NONE, NONE, TAKEN),                                    # nothing: no model
    (2, _list(GOAL), NONE, TAKEN),                             # not five ticks yet: no read
    (6, _list(GOAL), NONE, TAKEN),                             # answer (declined)
    (11, _list(BUILD), NONE, TAKEN),                           # build with a tool
    (16, _list(TEST), NONE, TAKEN),                            # test
    (21, NONE, _list(VERIFY), TAKEN),                          # verify
    (26, _list(DEPLOY, NOTICE, GOAL), NONE, TAKEN),            # two writes, the third waits
    (31, _list(GOAL), _list(GOAL, VERIFY), TAKEN),             # listed twice: once
    (36, _list(_card(7, "define"), _card(8, "build", builder=OTHER), _card(9, "goal", version=0)), NONE, TAKEN),
]
#: A second run: what is refused is left alone, and taken again later or after a Grid restart.
WAIT_TICKS: list[Tick] = [
    (1, _list(GOAL), NONE, STALE),                             # refused: left alone
    (6, _list(GOAL), NONE, TAKEN),                             # not asked again
    (11, _list(GOAL, DEPLOY), NONE, [200, '{"work": null}']),  # no card back: refused
    (121, _list(GOAL), NONE, TAKEN),                           # 120 ticks on: again
    (126, _list(DEPLOY), NONE, [200, "not json"]),
    (3, _list(DEPLOY), NONE, TAKEN),                           # the Grid restarted: the wait is forgotten
    (8, _list(NOTICE), NONE, TAKEN),
]
#: A third run: unreadable lists, cards that are not cards, answers that say nothing.
ODD_TICKS: list[Tick] = [
    (1, [503, '{"error": "x"}'], [200, "not json"], TAKEN),
    (6, [200, '{"works": {}}'], [200, "[1]"], TAKEN),
    (11, _list("a card", None, {"work_id": 5}, _card("not-an-id", "deploy"), _card(10, "deploy")), NONE, TAKEN),
    (16, _list(_card(11, "build", plan=[]), _card(12, "test", checks=[], results=[])), NONE, TAKEN),
    (21, _list(_card(13, "build")), NONE, TAKEN),              # CANNOT: nothing sent
    (26, _list(_card(14, "goal", goal=["별", {"a": None}] , for_what="")), NONE, TAKEN),
    (31, _list(_card(15, "answer"), _card(16, "goal")), NONE, TAKEN),   # the model fails
    (36, _list(_card(17, "goal", version=10**20)), NONE, TAKEN),
]

SCENARIOS: list[dict[str, Any]] = [
    {"name": "every_step", "yaml": KAI, "memories": PRIOR, "ticks": STEPS_TICKS, "tags": [TAGS_OK],
     "model": {**QUIET,
               "think": _scripts(SAID["answer"], SAID["verify"], SAID["deploy"], SAID["notice"], SAID["answer"], SAID["verify"]),
               "act": [{"status": 200, "body": _ollama_calls(SEARCH)}, {"status": 200, "body": _ollama_text("I drew it.")},
                       {"status": 200, "body": _ollama_text('{"passed": true, "evidence": "it shone"}')}]}},
    {"name": "refused_and_retried", "yaml": KAI, "memories": [], "ticks": WAIT_TICKS, "tags": [TAGS_OK],
     "model": {**QUIET, "think": _scripts(SAID["answer"], SAID["deploy"], SAID["answer"], SAID["deploy"], SAID["deploy"],
                                          SAID["notice"])}},
    {"name": "odd", "yaml": KAI, "memories": [], "ticks": ODD_TICKS, "tags": [TAGS_OK],
     "model": {**QUIET,
               "think": [_ollama_reply(SAID["deploy"]), _ollama_reply("no json here"), _t(500, "boom"), _t(500, "boom"),
                         _ollama_reply(SAID["answer"])],
               "act": [{"status": 200, "body": _ollama_text("CANNOT: no land")}]}},
    {"name": "model_down_then_up", "yaml": KAI, "memories": [], "tags": [_t(500, ""), _t(500, ""), _t(500, ""), TAGS_OK],
     "ticks": [(t, _list(GOAL), NONE, TAKEN) for t in (1, 2, 3, 4, 5)], "model": {**QUIET, "think": _scripts(SAID["answer"])}},
]

MARKERS = (("You are planning how to pursue", "plan"), ("Decide what to do right now", "decision"),
           ("You are building this Work", "act"), ("You built this Work and now test it", "act"),
           ("A member of your Grid asks you", "think"), ("Another Nous built this Work", "think"),
           ("Your Work was verified", "think"), ("Your Work is deployed", "think"))


def _kind(body: str) -> str:
    markers = (*MARKERS, (SOCIAL_MARKER, "social"))
    return next((kind for marker, kind in markers if marker in body), "other")


class _World(_MindWorld):
    """The mind's stand-in Grid and model, plus the Work lists and the step routes."""

    taken: list[Any] = TAKEN

    async def _grid(self, request: web.Request) -> web.Response:
        if request.path == WORKS or request.path.startswith(WORKS + "/"):
            if not request.headers.get("Authorization", "").startswith("Bearer "):
                self.unsigned += 1
            if request.method == "POST":
                self.posts.append(f"{request.path} {(await request.read()).decode('utf-8')}")
                status, text = self.taken
            else:
                self.reads.append(request.path_qs)
                status, text = self.feeds[request.query["role"]]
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
        return web.Response(status=reply.get("status", 200), headers=reply.get("headers", {}),
                            body=reply.get("body", "").encode("utf-8"))


async def _run(spec: dict[str, Any], data_dir: Path) -> dict[str, Any]:
    world = _World(spec)
    await world.start()
    app = create_brain_app(nous_name="kai", config_data=yaml.safe_load(spec["yaml"]), data_dir=str(data_dir),
                           llm_provider="ollama", ollama_host=world.model_url, small_model_override="qwen3:4b",
                           primary_model_override="qwen3:4b", large_model_override="qwen3:4b")
    handler = app.handler
    world.did = handler.did
    for name in NOT_PORTED:
        assert callable(getattr(handler, f"_should_run_{name}_cycle")), name
        setattr(handler, f"_should_run_{name}_cycle", lambda tick: False)
    handler._tool_registry = registry(ANSWERS)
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
        for tick, built, verify, taken in spec["ticks"]:
            world.clock = _tick(tick)
            world.feeds = {"builder": built, "verify": verify}
            world.taken = taken
            world.model, posts, reads = {}, len(world.posts), len(world.reads)
            await follow_once(client, handler, state, sleep=no_wait)
            await _brain_settle()
            h = compute_pre_deletion_state_hash(handler)
            rows = _rows(data_dir / "nous.db")["memories"]
            at = rows["columns"].index("created_at")
            for r in rows["rows"]:
                if r[at] not in given and NOW_FORM.fullmatch(r[at]):
                    r[at] = NOW
            waits = {} if handler._work_cycle is None else handler._work_cycle._wait_until
            steps.append({
                "tick": tick,
                "model": {k: [_mask(b, world.model_url, given_minutes) for b in v] for k, v in sorted(world.model.items())},
                "posts": world.posts[posts:],
                "reads": world.reads[reads:],
                "marker": handler._last_work_tick,
                "waits": [list(item) for item in sorted(waits.items())],
                "state": _mask(json.dumps(handler.get_state()), world.url, given_minutes),
                "hashes": [h["psyche_hash"], h["thymos_hash"], h["telos_hash"], h["memory_stream_hash"]],
                "memories": rows["rows"],
            })
    finally:
        await client.aclose()
        await world.stop()
    assert world.unsigned == 0, "a request without the Nous's token"
    return {"name": spec["name"], "yaml": spec["yaml"], "nous_name": "kai", "did": handler.did, "civic_did": CIVIC,
            "memories": spec["memories"], "ticks": [list(t) for t in spec["ticks"]], "model": spec["model"],
            "tags": spec["tags"], "steps": steps}


def ticks_grid_work_fixture() -> dict[str, Any]:
    quiet = [logging.getLogger(n) for n in ("noesis_brain.rpc.handler", "noesis_brain.llm.router",
                                            "noesis_brain.wire.client", "noesis_brain.wire.clock_follower",
                                            "noesis_brain.tools.grid_catalog", "noesis_brain.tools.runner",
                                            "noesis_brain.work_cycle", "aiohttp.access")]
    for logger in quiet:
        logger.disabled = True
    try:
        out = []
        for spec in SCENARIOS:
            with tempfile.TemporaryDirectory() as tmp, _env({"NOUS_DID": None, "NOUS_HOME": None}):
                out.append(asyncio.run(_run(spec, Path(tmp) / "brain-data")))
        return {"now_form": NOW_FORM.pattern, "now": NOW, "seed_hex": SEED.hex(), "tools": TOOLS, "answers": ANSWERS,
                "scenarios": out}
    finally:
        for logger in quiet:
            logger.disabled = False
