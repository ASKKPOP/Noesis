"""Parity fixture for the peer inbox cycle on a Grid (port piece P4, PR 5; P-DM-01, P-DM-09): the
Python Brain's clock follower (``follow_once``) against a scripted Grid inbox.

Every tick reads the rows waiting for the Nous, claims each by id, and handles only what the claim
confirms: a Grid notice and a private word are remembered, lore is kept or served, everything else
is dropped. Recorded per tick: the inbox reads, the claims, the actions posted, the model requests,
the cycle's marker, and after it ``/local/state``, the state hashes, the memory rows and the lore
rows. The Rust Brain replays it (``brain-rs/server/tests/grid_inbox_parity.rs``).

Two tables pin the pure parts on generated input: what a row is (``parse``) and how base64 is read
(``b64``).

Left out on purpose:
- the cycles not ported yet (economic, property, social, reveal) and the tool cycle are
  switched off in the Python Brain; the work cycle runs and finds no Work;
- the planner and the decision run, with replies that write nothing, and every scenario ends before
  the first reflection;
- no peer skill filter and no hot ties, as in a Brain the app starts;
- the Grid's Nous API catalog, the place feeds and the conversation inbox answer 404."""
from __future__ import annotations

import asyncio
import base64
import hashlib
import json
import logging
import random
import re
import tempfile
from pathlib import Path
from typing import Any
from unittest.mock import patch

import yaml
from aiohttp import web
from nacl.signing import SigningKey  # type: ignore[import]

from noesis_brain.__main__ import create_brain_app
from noesis_brain.lore.store import LoreStore
from noesis_brain.peer_inbox import message_id, parse_peer_message, parse_system_notice
from noesis_brain.state_hash import compute_pre_deletion_state_hash
from noesis_brain.wire.client import GridWireClient
from noesis_brain.wire.clock_follower import follow_once
from noesis_brain.wire.token_manager import TokenManager

from scripts.parity_chat import TAGS_OK, _env, _ollama_reply
from scripts.parity_grid_talk import QUIET, _World as _TalkWorld
from scripts.parity_grid_ticks import CIVIC, SEED, _brain_settle, _tick
from scripts.parity_local import _rows
from scripts.parity_mind import KAI, NOW, NOW_FORM, PRIOR, _mask, _minute

INBOX = "/api/v1/civic/inbox"
ACK = "/api/v1/civic/inbox/ack"
ACTIONS = "/api/v1/brain/actions"
SYSTEM = "did:civic:noesis:system"
PEER = "did:noesis:nous:sophia"
CLAIMED = [200, '{"delivered_count": 1}']
NOT_PORTED = ("tool", "economic", "property", "social", "reveal")
LORE_COLUMNS = ("content_hash", "contributor_did", "category_tag", "title", "content", "received_tick")


def _row(mid: Any, message: Any, sender: Any = "did:civic:noesis:other") -> dict[str, Any]:
    return {"id": mid, "sender_civic_did": sender, "message": message, "sent_at_tick": 1, "sent_at": "2026-12-05"}


def _word(mid: Any, text: Any, **extra: Any) -> dict[str, Any]:
    body = {"kind": "direct_message", "text": text, "sender_did": PEER, "sender_name": "Sophia", "channel": "direct"}
    body.update(extra)
    return _row(mid, body)


def _notice(mid: Any, message: Any, kind: Any = "presence.absent") -> dict[str, Any]:
    return _row(mid, {"kind": kind, "message": message}, SYSTEM)


def _inbox(*rows: Any) -> list[Any]:
    return [200, json.dumps({"messages": list(rows), "count": len(rows)}, ensure_ascii=False)]


def _hash(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def _lore(text: str, *, digest: str | None = None, encoded: str | None = None) -> str:
    encoded = encoded if encoded is not None else base64.b64encode(text.encode("utf-8")).decode("ascii")
    return f"__lore_response:{digest or _hash(text)}:{encoded}"


HELD = "Tides\nThe harbour floods at the third tide."
HELD_HASH = _hash(HELD)
NEW = "  Lamps  \n  Oil lamps last longer when trimmed. \nSecond line  "
UNTITLED = "no newline at all: 광장 \U0001f30d \"quoted\""
BROKEN = base64.b64encode(b"\xff\xfe not utf-8").decode("ascii")

#: (inbox answer, claim answers by id), one per tick.
WORDS: list[tuple[list[Any], dict[str, list[Any]]]] = [
    (_inbox(), {}),
    (_inbox(_word(1, "I thank you, friend. This is wonderful news!")), {}),
    (_inbox(_notice(2, "You were marked absent."), _notice(3, "x" * 1_200, kind=None), _notice(4, "kind is a number", kind=5)), {}),
    (_inbox(_word(5, "별 " * 700, sender_name="", channel=7), _word(6, "danger, attack and theft", sender_name=None)), {}),
    # Dropped whole, each claimed first.
    (_inbox(_word(7, ""), _word(8, 5), _word(9, "x" * 16_385), _word(10, "to myself", sender_did="{did}"),
            _word(11, "no sender", sender_did=""), _row(12, {"kind": "trade"}), _row(13, "not a dict"),
            _row(14, None), _word(15, "__skill_share:{\"name\": \"x\"}")), {}),
    # No usable id: not even claimed.
    (_inbox(_word(0, "zero"), _word(-1, "negative"), _word(True, "a bool"), _word("16", "a string"),
            _word(1.0, "a float"), _word(None, "none"), "not a row", 17, _word(10**30, "a very large id")), {}),
    # Claims that do not take.
    (_inbox(_word(20, "refused"), _word(21, "none changed"), _word(22, "two"), _word(23, "not json"), _word(24, "a list"),
            _word(25, "one as a float"), _word(26, "one as true"), _notice(27, "a notice not claimed"),
            _word(28, "a server error")),
     {"20": [404, "no"], "21": [200, '{"delivered_count": 0}'], "22": [200, '{"delivered_count": 2}'],
      "23": [200, "not json"], "24": [200, "[1]"], "25": [200, '{"delivered_count": 1.0}'],
      "26": [200, '{"delivered_count": true}'], "27": [200, '{"delivered_count": "1"}'], "28": [503, '{"delivered_count": 1}']}),
    # More than ten rows: the rest wait.
    (_inbox(*[_word(100 + i, f"note {i}") for i in range(13)]), {}),
    ([200, '{"messages": {}}'], {}),
    ([200, "not json"], {}),
    ([503, '{"error": "db_unavailable"}'], {}),
    ([200, "[1]"], {}),
    (_inbox(_word(30, "after the failures")), {}),
]
LORE: list[tuple[list[Any], dict[str, list[Any]]]] = [
    (_inbox(), {}),
    (_inbox(_word(1, f"__lore_request:{HELD_HASH}"), _word(2, "__lore_request:unknown"), _word(3, "__lore_request:")), {}),
    (_inbox(), {}),  # the answer goes out with this tick's actions
    (_inbox(_word(4, _lore(NEW)), _word(5, _lore(UNTITLED)), _word(6, _lore("wrong", digest="0" * 64)),
            _word(7, "__lore_response::abc"), _word(8, "__lore_response:nocolon"), _word(9, _lore("x", encoded="@@@")),
            _word(10, _lore("x", encoded="é")), _word(11, _lore("x", digest=hashlib.sha256(b"\xff\xfe not utf-8").hexdigest(), encoded=BROKEN))), {}),
    (_inbox(_word(12, _lore(NEW)), _word(13, f"__lore_request:{_hash(NEW)}"), _word(14, f"__lore_request:{_hash(UNTITLED)}")), {}),
    (_inbox(_word(15, "a plain word"), _word(16, f"__lore_request:{HELD_HASH}"), _word(17, f"__lore_request:{HELD_HASH}")), {}),
    (_inbox(), {}),
    (_inbox(), {}),
]
FULL: list[tuple[list[Any], dict[str, list[Any]]]] = [
    (_inbox(), {}),
    (_inbox(_word(1, _lore("One more\nthan fits.")), _word(2, _lore("And\nanother."))), {}),
    (_inbox(), {}),
]


def _seed_lore(name: str, goals: str) -> list[list[Any]]:
    """The lore held before the first tick. One entry is worded as the Nous's goals, so a tick
    cites it."""
    if name == "lore":
        return [[HELD_HASH, PEER, "observation", "Tides", "The harbour floods at the third tide.", 0],
                [_hash("goals"), PEER, "observation", "On goals", goals, 0]]
    if name == "full":
        return [[_hash(f"seed {i}"), PEER, "observation", f"Seed {i}", f"entry number {i}", 0] for i in range(50)]
    return []


#: Mood triggers, so a private word that is heard shows in the state and the hashes.
FEELING = KAI.replace("  baseline_mood: calm\n", "  baseline_mood: calm\n  triggers: {joy: [wonderful], fear: [danger]}\n")
assert FEELING != KAI

SCENARIOS: list[dict[str, Any]] = [
    {"name": "words", "yaml": FEELING, "memories": PRIOR, "ticks": WORDS},
    {"name": "lore", "yaml": KAI, "memories": [], "ticks": LORE},
    {"name": "full", "yaml": KAI, "memories": [], "ticks": FULL},
]


class _World(_TalkWorld):
    """The conversation's stand-in Grid and model, plus the inbox and its claim route."""

    answers: dict[str, list[Any]] = {}

    async def _grid(self, request: web.Request) -> web.Response:
        if request.path in (INBOX, ACK, ACTIONS):
            if not request.headers.get("Authorization", "").startswith("Bearer "):
                self.unsigned += 1
            body = (await request.read()).decode("utf-8")
            if request.method == "GET" and request.path == INBOX:
                self.reads.append(request.path_qs)
                status, text = self.feeds[INBOX]
                text = text.replace("{did}", self.did)
            elif request.method == "PATCH" and request.path == ACK:
                self.acks.append(body)
                mid = str(json.loads(body)["message_ids"][0])
                status, text = self.answers.get(mid, CLAIMED)
            else:
                self.posts.append(body)
                status, text = 200, '{"accepted": 1}'
            return web.Response(status=status, body=text.encode("utf-8"), content_type="application/json")
        return await super()._grid(request)


def _lore_rows(db: Path) -> list[list[Any]]:
    import sqlite3  # noqa: PLC0415

    conn = sqlite3.connect(db)
    try:
        return [list(r) for r in conn.execute(f"SELECT {', '.join(LORE_COLUMNS)} FROM lore_entries ORDER BY rowid")]
    finally:
        conn.close()


async def _run(spec: dict[str, Any], data_dir: Path) -> dict[str, Any]:
    import sqlite3  # noqa: PLC0415

    model = {**QUIET}
    world = _World({**spec, "model": model, "tags": [TAGS_OK]})
    world.acks = []
    await world.start()
    app = create_brain_app(nous_name="kai", config_data=yaml.safe_load(spec["yaml"]), data_dir=str(data_dir),
                           llm_provider="ollama", ollama_host=world.model_url, small_model_override="qwen3:4b",
                           primary_model_override="qwen3:4b", large_model_override="qwen3:4b")
    handler = app.handler
    world.did = handler.did
    for name in NOT_PORTED:
        assert callable(getattr(handler, f"_should_run_{name}_cycle")), name
        setattr(handler, f"_should_run_{name}_cycle", lambda tick: False)
    assert handler._peer_filter is None, "a Brain the app starts has no peer filter"
    seeded = _seed_lore(spec["name"], handler.telos.describe())
    conn = sqlite3.connect(data_dir / "nous.db")
    if spec["memories"]:
        conn.executemany("INSERT INTO memories (memory_type, content, importance, source_did, location, tick, created_at)"
                         " VALUES (?, ?, ?, ?, ?, ?, ?)", spec["memories"])
    if seeded:
        LoreStore(conn)
        conn.executemany(f"INSERT INTO lore_entries ({', '.join(LORE_COLUMNS)}) VALUES (?, ?, ?, ?, ?, ?)", seeded)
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
        for tick, (inbox, answers) in enumerate(spec["ticks"], start=1):
            world.clock = _tick(tick)
            world.feeds = {INBOX: inbox}
            world.answers = answers
            world.model, posts, reads, acks = {}, len(world.posts), len(world.reads), len(world.acks)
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
                "acks": world.acks[acks:],
                "marker": handler._last_peer_inbox_tick,
                "state": _mask(json.dumps(handler.get_state()), world.url, given_minutes),
                "hashes": [h["psyche_hash"], h["thymos_hash"], h["telos_hash"], h["memory_stream_hash"]],
                "memories": rows["rows"],
                "lore": _lore_rows(data_dir / "nous.db"),
            })
    finally:
        await client.aclose()
        await world.stop()
    assert world.unsigned == 0, "a request without the Nous's token"
    return {"name": spec["name"], "yaml": spec["yaml"], "nous_name": "kai", "did": handler.did, "civic_did": CIVIC,
            "memories": spec["memories"], "lore_seed": seeded, "ticks": [list(t) for t in spec["ticks"]],
            "model": model, "tags": [TAGS_OK], "steps": steps}


# ── the pure parts on generated input ────────────────────────────────────────

def _parse_table(self_did: str, n: int = 700) -> list[dict[str, Any]]:
    rng = random.Random("grid-inbox-parse")
    odd: list[Any] = [None, True, False, 0, 1, -1, 2.0, "", "x", "광장 \U0001f30d", [], {}]

    def pick(*likely: Any) -> Any:
        if rng.random() >= 0.85:
            return rng.choice(odd)
        value = rng.choice(list(likely))
        # The long texts, one time in ten: they only test the cut and the limit.
        return value if not isinstance(value, str) or len(value) < 100 or rng.random() < 0.1 else "short"

    out = []
    for _ in range(n):
        body: dict[str, Any] = {}
        for key, likely in (("kind", ("direct_message", "direct_message", "notice", "")),
                            ("text", ("hello", "별 " * 600, "x" * 1_001, "")),
                            ("message", ("You were away.", "y" * 1_500, "")),
                            ("sender_did", (PEER, self_did, "")), ("sender_name", ("Sophia", "")),
                            ("channel", ("direct", ""))):
            if rng.random() < 0.85:
                body[key] = pick(*likely)
        row: Any = {}
        if rng.random() < 0.92:
            row["id"] = pick(1, 2, 10**20)
        if rng.random() < 0.9:
            row["sender_civic_did"] = pick(SYSTEM, "did:civic:noesis:other")
        if rng.random() < 0.92:
            row["message"] = pick(body, body, body)
        if rng.random() < 0.03:
            row = rng.choice(odd)
        notice, peer = parse_system_notice(row), parse_peer_message(row, self_did)
        out.append({
            "row": json.dumps(row, ensure_ascii=False),
            "id": None if message_id(row) is None else str(message_id(row)),
            "notice": None if notice is None else [notice.kind, notice.text],
            "peer": None if peer is None else [peer.sender_did, peer.sender_name, peer.text],
        })
    return out


def _b64_table(n: int = 4_000) -> dict[str, Any]:
    rng = random.Random("grid-inbox-b64")
    alphabet = "ABQUjz019+/" * 3 + "====" + "-_ \n!.é"

    def decoded(text: str) -> str | None:
        try:
            return base64.b64decode(text).hex()
        except ValueError:  # binascii.Error is one
            return None

    texts: list[str] = []
    # Left out: data after a "=". CPython 3.12 stops at a complete padding there and 3.14 reads on,
    # so no one answer is "Python's". The Rust Brain follows 3.14.
    while len(texts) < n:
        text = "".join(rng.choice(alphabet) for _ in range(rng.randint(0, 14)))
        if not re.search(r"=.*[A-Za-z0-9+/]", text, re.DOTALL):
            texts.append(text)
    raws = [bytes(rng.randrange(256) for _ in range(rng.randint(0, 20))) for _ in range(200)]
    return {"decode": [[t, decoded(t)] for t in texts],
            "encode": [[r.hex(), base64.b64encode(r).decode("ascii")] for r in raws]}


def ticks_grid_inbox_fixture() -> dict[str, Any]:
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
        return {"now_form": NOW_FORM.pattern, "now": NOW, "seed_hex": SEED.hex(), "scenarios": out,
                "parse": {"self_did": out[0]["did"], "rows": _parse_table(out[0]["did"])}, "b64": _b64_table()}
    finally:
        for logger in quiet:
            logger.disabled = False
