"""Parity fixture for the conversation cycle on a Grid (port piece P4, PR 4, P-CONV): the Python
Brain's clock follower (``follow_once``) against a scripted Grid inbox and a scripted model.

Every tick reads the threads waiting on the Nous, answers at most the first two whose last word is
the human's, posts each answer to its thread and remembers it. Recorded per tick: the inbox reads,
the model's availability probes, the model requests by kind (byte for byte), the replies posted,
the cycle's marker, and after it ``/local/state``, the state hashes and the memory rows. The Rust
Brain replays it (``brain-rs/server/tests/grid_talk_parity.rs``).

Left out on purpose:
- the cycles not ported yet (economic, property) and the peer-inbox cycle are
  switched off in the Python Brain. The work cycle runs (PR 6b): its Work reads find nothing, and
  it asks whether the model is up on its ticks;
- the planner and the decision run, with replies that write nothing, and every scenario ends before
  the first reflection, so only the conversation writes memories;
- the tool cycle is switched off; the Grid's Nous API catalog and the place feeds answer 404.

Each tick waits for its cycle, so the one-cycle-at-a-time guard is not seen here
(``brain/test/test_conversation_cycle.py``, ``grid_talk_properties.rs``)."""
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

INBOX = "/api/v1/civic/conversation-inbox"
REPLY = "/api/v1/civic/conversation-inbox/reply"
HUMAN = "did:noesis:human:0xabc"
OTHER = "did:noesis:human:0xdef"
THIRD = "did:noesis:human:0x123"
#: The cycles of later pull requests, and the tool cycle (`ticks_grid_mind`'s subject).
NOT_PORTED = ("tool", "economic", "property", "peer_inbox")
QUIET = {"plan": [_ollama_reply('{"tasks": []}')], "decision": [_ollama_reply('{"action": "rest", "note": ""}')]}


def _said(sender: Any, text: Any, tick: int = 1) -> dict[str, Any]:
    return {"sender": sender, "text": text, "tick": tick}


def _thread(did: Any = HUMAN, *messages: Any) -> dict[str, Any]:
    return {"human_did": did, "messages": list(messages) or [_said("human", "hello there")]}


def _inbox(*threads: Any) -> list[Any]:
    return [200, json.dumps({"threads": list(threads), "count": len(threads)}, ensure_ascii=False)]


NOBODY = _inbox()
LONG = _thread(HUMAN, _said("human", "hello"), _said("nous", "Well met."), _said("human", "what are you building?"))
ODD = _thread(
    HUMAN,
    {"text": "no sender"}, _said("system", "광장 \U0001f30d \"quoted\"\nsecond line"), _said("human", ""),
    _said("human", 0), _said("nous", 5), _said("human", 2.5), _said(None, True), _said("human", ["a", {"b": None}]),
    _said("human", "  spaced  "),
)
#: (inbox answer, reply-post status), one per tick.
ANSWERS_TICKS: list[tuple[list[Any], int]] = [
    (NOBODY, 200),
    (_inbox(_thread()), 200),
    (NOBODY, 200),
    (_inbox(LONG, _thread(OTHER), _thread(THIRD)), 200),                      # two of three
    (_inbox(_thread(HUMAN, _said("nous", "done")), _thread(OTHER), _thread(THIRD)), 200),  # first answered
    (_inbox(ODD, {"messages": [_said("human", "no did")]}), 200),
    (_inbox({"human_did": None, "messages": [_said("human", "did is null")]}, {"human_did": "", "messages": [_said("human", "x")]}), 200),
    (_inbox({"human_did": HUMAN, "messages": []}, {"human_did": OTHER}), 200),
    ([200, '{"threads": {}}'], 200),
    ([200, "not json"], 200),
    ([503, '{"error": "db_unavailable"}'], 200),
    ([200, "[1]"], 200),
    (_inbox("not a thread", _thread()), 200),                                    # the cycle ends
    (_inbox(_thread(HUMAN, "not a message"), _thread(OTHER)), 200),
    (_inbox({"human_did": HUMAN, "messages": 5}, _thread(OTHER)), 200),
    (_inbox({"human_did": HUMAN, "messages": ""}, {"human_did": OTHER, "messages": None}), 200),
    (_inbox(_thread(), _thread(OTHER)), 404),                                    # refused: not remembered
]
#: A second run: what the model answers.
MODEL_TICKS: list[tuple[list[Any], int]] = [
    (_inbox(_thread(), _thread(OTHER)), 200),     # blank, then an answer
    (_inbox(_thread(), _thread(OTHER)), 200),     # the model fails: the second is not asked
    (_inbox(_thread(), _thread(OTHER)), 200),     # both answered (the failure used two replies)
    (_inbox(_thread(HUMAN, _said("human", "별 " * 400))), 500),
    (_inbox(_thread(HUMAN, _said("human", "again?"))), 200),
]
MODEL_REPLIES = [
    _ollama_reply("  \n "), _ollama_reply("  A lighthouse, slowly.\n"),
    _t(500, "boom"), _t(500, "boom"),
    _ollama_reply('He said "no".\n광장 \U0001f30d'), _ollama_reply("Again, yes."),
]

SCENARIOS: list[dict[str, Any]] = [
    {"name": "answers", "yaml": KAI, "memories": PRIOR, "ticks": ANSWERS_TICKS,
     "model": {**QUIET, "conversation": [_ollama_reply("Well, hello."), _ollama_reply("A lighthouse.")]}, "tags": [TAGS_OK]},
    {"name": "model_answers", "yaml": KAI, "memories": [], "ticks": MODEL_TICKS,
     "model": {**QUIET, "conversation": MODEL_REPLIES}, "tags": [TAGS_OK]},
    {"name": "model_down_then_up", "yaml": KAI, "memories": [], "ticks": [(_inbox(_thread()), 200)] * 7,
     "model": {**QUIET, "conversation": [_ollama_reply("Awake now.")]},
     "tags": [_t(500, ""), _t(500, ""), _t(500, ""), _t(500, ""), TAGS_OK]},
    {"name": "nobody_waits", "yaml": KAI, "memories": [], "ticks": [(NOBODY, 200)] * 6,
     "model": {**QUIET, "conversation": [_ollama_reply("never")]}, "tags": [TAGS_OK]},
]

MARKERS = (("You are planning how to pursue", "plan"), ("Decide what to do right now", "decision"),
           ("A human is talking with you in the Portal", "conversation"))


def _kind(body: str) -> str:
    markers = (*MARKERS, (SOCIAL_MARKER, "social"))
    return next((kind for marker, kind in markers if marker in body), "other")


class _World(_MindWorld):
    """The mind's stand-in Grid and model, plus the inbox and its reply route."""

    post_status = 200
    probes = 0

    async def _grid(self, request: web.Request) -> web.Response:
        if request.method == "POST" and request.path == REPLY:
            if not request.headers.get("Authorization", "").startswith("Bearer "):
                self.unsigned += 1
            self.posts.append((await request.read()).decode("utf-8"))
            return web.Response(status=self.post_status, body=b'{"ok": true}')
        return await super()._grid(request)

    async def _model(self, request: web.Request) -> web.Response:
        body = (await request.read()).decode("utf-8")
        if request.path == "/api/tags":
            self.probes += 1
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
        for tick, (inbox, post_status) in enumerate(spec["ticks"], start=1):
            world.clock = _tick(tick)
            world.feeds = {INBOX: inbox}
            world.post_status = post_status
            world.model, posts, reads, probes = {}, len(world.posts), len(world.reads), world.probes
            await follow_once(client, handler, state, sleep=no_wait)
            await _brain_settle()
            h = compute_pre_deletion_state_hash(handler)
            rows = _rows(data_dir / "nous.db")["memories"]
            at = rows["columns"].index("created_at")
            for r in rows["rows"]:
                if r[at] not in given and NOW_FORM.fullmatch(r[at]):
                    r[at] = NOW
            steps.append({
                "tick": tick,
                "model": {k: [_mask(b, world.model_url, given_minutes) for b in v] for k, v in sorted(world.model.items())},
                "posts": world.posts[posts:],
                "reads": world.reads[reads:],
                "probes": world.probes - probes,
                "marker": handler._last_conversation_tick,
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


def ticks_grid_talk_fixture() -> dict[str, Any]:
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
        return {"now_form": NOW_FORM.pattern, "now": NOW, "seed_hex": SEED.hex(), "scenarios": out}
    finally:
        for logger in quiet:
            logger.disabled = False
