"""Parity fixture for the social cycle on a Grid (port piece P4, PR 7b, P-NOUSVOTE-02,
P-SOCIAL-01..04): the Python Brain's clock follower (``follow_once``) against a scripted Grid
(open proposals, ties, Groups) and a scripted model.

Every sixtieth tick the Brain reads the three, asks its model for one small act, and queues it for
the next tick's actions: a message to a peer, a skill taught, lore added, a ballot committed or a
Group joined. Recorded per tick: the reads, the model requests by kind (byte for byte), the action
batch posted, the cycle's marker, the ballot file, the lore rows, and after it ``/local/state``,
the state hashes and the memory rows. The Rust Brain replays it
(``brain-rs/server/tests/grid_social_parity.rs``).

A ballot's nonce is random in both Brains: each side checks that the commit hash it posted is
``sha256(choice|nonce|did)`` of the saved ballot, then writes ``<nonce>`` and ``<commit>``.

Left out on purpose: the cycles not ported yet (economic, property) and the tool cycle are switched
off; each tick waits for its cycle (the guard: ``brain/test/test_social_cycle_guard.py``)."""
from __future__ import annotations

import asyncio
import hashlib
import json
import logging
import sqlite3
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
from scripts.parity_grid_mind import _World as _MindWorld
from scripts.parity_grid_ticks import ACTIONS, CIVIC, SEED, _brain_settle, _tick
from scripts.parity_local import _rows
from scripts.parity_mind import KAI, NOW, NOW_FORM, _mask

PROPOSALS = "/api/v1/governance/proposals"
GROUPS = "/api/v1/groups"
NOT_PORTED = ("tool", "economic", "property")
QUIET = {"plan": [_ollama_reply('{"tasks": []}')], "decision": [_ollama_reply('{"action": "rest", "note": ""}')]}
SOCIAL = "You have a moment for social and civic life"
A, B, C, D = (f"did:noesis:nous:{n}" for n in ("ada", "bo", "cy", "di"))

#: (name, description, instructions, triggers, usage_count, success_rate, last_used_at). In the
#: table, yet never offered: production builds no skill store (decision D4), so neither Brain does.
SKILLS = [
    ("star-names", "learn the names of the stars", "Look up, then say each name.", '["stars"]', 0, 0.0, "2026-12-01T08:00:00+00:00"),
]


def _list(key: str, *rows: Any) -> list[Any]:
    return [200, json.dumps({key: list(rows)}, ensure_ascii=False)]


def _tie(did: Any, bucket: Any) -> dict[str, Any]:
    return {"counterparty_did": did, "warmth_bucket": bucket}


def _prop(pid: Any, status: Any = "open", deadline: Any = 100_000) -> dict[str, Any]:
    return {"proposal_id": pid, "status": status, "deadline_tick": deadline}


def _group(gid: Any, name: Any = "Aegis", domain: Any = "defence") -> dict[str, Any]:
    return {"group_id": gid, "display_name": name, "domain": domain}


TIES = _list("edges", _tie(C, "warm"), _tie(A, "hot"), _tie(D, "cold"), _tie(B, "warm"), _tie(A, "warm"), "x", _tie(5, "hot"),
             _tie("did:noesis:nous:eve", "warm"))
NO_TIES = _list("edges")
PROPS = _list("proposals", _prop("p-1"), _prop("p-2"), _prop("p-closed", "reveal"), _prop("p-late", "open", 1),
              _prop("p-str", "open", "99999"), _prop("p-nodeadline", "open", None))
NO_PROPS = _list("proposals")
GROUPS_ALL = _list("groups", _group("g-1"), _group("g-2", "별 Works", None), _group(7, "Seven", "numbers"))
NO_GROUPS = _list("groups")


def _said(**act: Any) -> dict[str, Any]:
    return _ollama_reply(json.dumps(act, ensure_ascii=False))


#: (tick, proposals answer, ties answer, groups answer).
Tick = tuple[int, list[Any], list[Any], list[Any]]


def _ticks(*numbers: int, props: list[Any] = PROPS, ties: list[Any] = TIES, groups: list[Any] = GROUPS_ALL) -> list[Tick]:
    return [(n, props, ties, groups) for n in numbers]


LONG = "knowledge " * 400
ACTS_REPLIES = [
    _said(action="message_peer", peer_did=A, text="  hello " + "x" * 400 + "  "),
    _said(action="share_skill", peer_did=B, skill_name="star-names"),
    _said(action="contribute_lore", title="  " + "t" * 90, content="  Vega is bright.  ", category="observation"),
    _said(action="contribute_lore", title="again", content="Vega is bright.", category="synthesis"),   # held already
    _said(action="vote", proposal_id="p-1", choice="yes"),
    _said(action="vote", proposal_id="p-1", choice="no"),                                             # not offered now
    _said(action="join_group", group_id="g-1"),
    _said(action="join_group", group_id="g-1"),                                                       # not offered now
    _said(action="join_group", group_id=7),
    _said(action="vote", proposal_id="p-str", choice="abstain"),
    _said(action="contribute_lore", title="long", content=LONG, category="cultural"),
    _said(action="none"),
]
REFUSED_REPLIES = [
    _said(action="message_peer", peer_did=D, text="hi"),            # cold: not a peer
    _said(action="message_peer", peer_did=A, text="   "),
    _said(action="message_peer", peer_did=[A], text="hi"),
    _said(action="share_skill", peer_did=A, skill_name="no-such"),
    _said(action="share_skill", peer_did=D, skill_name="star-names"),
    _said(action="contribute_lore", title="t", content="c", category="gossip"),
    _said(action="contribute_lore", title=5, content="c", category="cultural"),
    _said(action="contribute_lore", title="t", content="   ", category="cultural"),
    _said(action="vote", proposal_id="p-late", choice="yes"),
    _said(action="vote", proposal_id="p-1", choice="maybe"),
    _said(action="join_group", group_id="g-9"),
    _said(action="dance"),
    _ollama_reply("no json here"),
    _t(500, "boom"), _t(500, "boom"),
]

SCENARIOS: list[dict[str, Any]] = [
    {"name": "every_act", "yaml": KAI, "skills": SKILLS, "tags": [TAGS_OK],
     "ticks": _ticks(1, 30, 61, 121, 181, 241, 301, 361, 421, 481, 541, 601, 661, 721, 3, 63),   # the last two: a Grid restart
     "model": {**QUIET, "social": ACTS_REPLIES + [_said(action="vote", proposal_id="p-2", choice="no"), _said(action="none")]}},
    {"name": "refused", "yaml": KAI, "skills": SKILLS, "tags": [TAGS_OK],
     "ticks": _ticks(*range(1, 14 * 60, 60)),
     "model": {**QUIET, "social": REFUSED_REPLIES}},
    {"name": "nothing_to_offer", "yaml": "identity: {name: Kai}\ntelos:\n  earn_money: false\n", "skills": [], "tags": [TAGS_OK],
     "ticks": _ticks(1, 61, props=NO_PROPS, ties=NO_TIES, groups=NO_GROUPS),
     "model": {**QUIET, "social": [_said(action="message_peer", peer_did=A, text="hi"), _said(action="none")]}},
    {"name": "odd_feeds", "yaml": KAI, "skills": SKILLS, "tags": [TAGS_OK],
     "ticks": [
         (1, [503, "{}"], [200, "not json"], [200, "[1]"]),
         (61, [200, '{"proposals": {}}'], [200, '{"edges": {}}'], [200, '{"groups": null}']),
         (121, _list("proposals", "not a row"), TIES, GROUPS_ALL),                                  # fails the cycle
         (181, _list("proposals", _prop("p-1", "open", "soon")), TIES, GROUPS_ALL),                 # fails the cycle
         (241, _list("proposals", _prop("p-x", "closed", "soon"), _prop("p-f", "open", 100000.5), {"status": "open"}),
          TIES, _list("groups", {"display_name": "no id"})),
         (301, PROPS, TIES, _list("groups", "not a group")),                                        # fails the cycle
         (361, [200, '{"proposals": [{"proposal_id": 7, "status": "open", "deadline_tick": true}]}'], TIES, NO_GROUPS),
         (421, _list("proposals", _prop(7, "open", " 100000 ")), TIES, NO_GROUPS),                  # a numeric id: no vote
         (481, _list("proposals", _prop(7, "open")), TIES, NO_GROUPS),
     ],
     "model": {**QUIET, "social": [_said(action="none"), _said(action="none"), _said(action="vote", proposal_id=None, choice="yes"),
                                   _said(action="none"),
                                   _said(action="vote", proposal_id=7, choice="yes"), _said(action="none")]}},
    {"name": "model_down_then_up", "yaml": KAI, "skills": [], "tags": [_t(500, ""), _t(500, ""), _t(500, ""), TAGS_OK],
     "ticks": _ticks(1, 2, 3, 4, 5, 6), "model": {**QUIET, "social": [_said(action="none")]}},
]


def _kind(body: str) -> str:
    if SOCIAL in body:
        return "social"
    return "plan" if "You are planning how to pursue" in body else "decision" if "Decide what to do right now" in body else "other"


class _World(_MindWorld):
    """The mind's stand-in Grid and model, plus proposals, ties, Groups and every action batch."""

    batches: list[str] = []

    async def _grid(self, request: web.Request) -> web.Response:
        if request.method == "POST" and request.path == ACTIONS:
            self.batches.append((await request.read()).decode("utf-8"))
            return web.Response(status=200, body=b'{"accepted": 1}')
        key = "ties" if request.path.endswith("/relationships") else {PROPOSALS: "proposals", GROUPS: "groups"}.get(request.path)
        if request.method == "GET" and key:
            if not request.headers.get("Authorization", "").startswith("Bearer "):
                self.unsigned += 1
            self.reads.append(request.raw_path)
            status, text = self.feeds[key]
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
            reply = self._next(kind, replies) if replies else _t(404, f"no script for {kind}")
        return web.Response(status=reply.get("status", 200), headers=reply.get("headers", {}),
                            body=reply.get("body", "").encode("utf-8"))


def _ballots(data_dir: Path) -> dict[str, Any]:
    path = data_dir / "ballots.json"
    return json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}


def _blind(batch: str, ballots: dict[str, Any], did: str) -> str:
    """Check each commit in a batch against its saved ballot, then blank the hash."""
    for action in json.loads(batch)["actions"]:
        if action["action_type"] != "vote_commit":
            continue
        meta = action["metadata"]
        saved = ballots[str(meta["proposal_id"])]
        expected = hashlib.sha256(f"{saved['choice']}|{saved['nonce'].lower()}|{did}".encode()).hexdigest()
        assert meta["commit_hash"] == expected, "the commit hash is not the saved ballot's"
        batch = batch.replace(expected, "<commit>")
    return batch


async def _run(spec: dict[str, Any], data_dir: Path) -> dict[str, Any]:
    world = _World(spec)
    world.batches = []
    await world.start()
    app = create_brain_app(nous_name="kai", config_data=yaml.safe_load(spec["yaml"]), data_dir=str(data_dir),
                           llm_provider="ollama", ollama_host=world.model_url, small_model_override="qwen3:4b",
                           primary_model_override="qwen3:4b", large_model_override="qwen3:4b")
    handler = app.handler
    world.did = handler.did
    for name in NOT_PORTED:
        assert callable(getattr(handler, f"_should_run_{name}_cycle")), name
        setattr(handler, f"_should_run_{name}_cycle", lambda tick: False)
    if spec["skills"]:
        conn = sqlite3.connect(data_dir / "nous.db")
        conn.executemany(
            "INSERT INTO skills (name, description, instructions, triggers, tags, usage_count, success_rate, source_did,"
            " peer_verified, created_at, last_used_at) VALUES (?, ?, ?, ?, '[]', ?, ?, '', 1, ?, ?)",
            [(*s[:6], s[6], s[6]) for s in spec["skills"]])
        conn.commit()
        conn.close()
    tokens = TokenManager(existence_did=handler.did, civic_did=CIVIC, signing_key=SigningKey(SEED))
    with patch("noesis_brain.wire.client.validate_grid_url", lambda u: None):
        client = GridWireClient(grid_url=world.url, token_manager=tokens, brain_did=handler.did)
    handler._grid_wire_client = client

    async def no_wait(_seconds: float) -> None:
        return None

    state: dict[str, Any] = {}
    steps = []
    try:
        for tick, props, ties, groups in spec["ticks"]:
            world.clock = _tick(tick)
            world.feeds = {"proposals": props, "ties": ties, "groups": groups}
            world.model, batches, reads = {}, len(world.batches), len(world.reads)
            await follow_once(client, handler, state, sleep=no_wait)
            await _brain_settle()
            h = compute_pre_deletion_state_hash(handler)
            rows = _rows(data_dir / "nous.db")
            memories = rows["memories"]
            at = memories["columns"].index("created_at")
            for r in memories["rows"]:
                if NOW_FORM.fullmatch(r[at]):
                    r[at] = NOW
            ballots = _ballots(data_dir)
            steps.append({
                "tick": tick,
                "model": {k: [_mask(b, world.model_url, set()) for b in v] for k, v in sorted(world.model.items())},
                "batches": [_blind(b, ballots, handler.did) for b in world.batches[batches:]],
                "reads": sorted(world.reads[reads:]),  # cycles run at once: their order is not the Brain's
                "marker": handler._last_social_tick,
                "ballots": [[pid, b["choice"]] for pid, b in ballots.items()],
                "lore": rows["lore_entries"]["rows"],
                "state": _mask(json.dumps(handler.get_state()), world.url, set()),
                "hashes": [h["psyche_hash"], h["thymos_hash"], h["telos_hash"], h["memory_stream_hash"]],
                "memories": memories["rows"],
            })
    finally:
        await client.aclose()
        await world.stop()
    assert world.unsigned == 0, "a request without the Nous's token"
    return {"name": spec["name"], "yaml": spec["yaml"], "did": handler.did, "civic_did": CIVIC,
            "skills": [list(s) for s in spec["skills"]], "ticks": [list(t) for t in spec["ticks"]], "model": spec["model"],
            "tags": spec["tags"], "steps": steps}


def ticks_grid_social_fixture() -> dict[str, Any]:
    quiet = [logging.getLogger(n) for n in ("noesis_brain.rpc.handler", "noesis_brain.llm.router",
                                            "noesis_brain.llm.ollama", "noesis_brain.wire.client",
                                            "noesis_brain.wire.clock_follower", "noesis_brain.tools.grid_catalog",
                                            "aiohttp.access")]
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
