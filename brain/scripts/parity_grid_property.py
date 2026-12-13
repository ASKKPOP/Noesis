"""Parity fixture for the property cycle on a Grid (port piece P4, PR 8c, P-PROPERTY-04): the Python
Brain's clock follower (``follow_once``) against a scripted Grid (parcels, account, debts, interiors)
and a scripted model.

Every hundred ticks a Nous that has switched the cycle on (BRAIN_PROPERTY_CYCLE=on) looks at the
land. When one stage applies it asks its model once and sends at most one write: buy a parcel, build
on the one it owns, or place an object in what it built. The Grid takes it, refuses it, or does not
answer. Recorded per tick: the reads, the model requests by kind (byte for byte), every write to a
parcel route (path and body), the cycle's marker and guard, the count of refusals since the last
reflection, the world-sight call count, ``/local/state``, the state hashes and the memory rows. The
Rust Brain replays it (``brain-rs/server/tests/grid_property_parity.rs``).

Left out on purpose: the tool cycle is switched off; each tick waits for its cycle (the guard:
``brain/test/test_property_cycle_guard.py``)."""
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
from noesis_brain.property_logic import civic_did_hash
from noesis_brain.rpc.handler import BrainHandler
from noesis_brain.state_hash import compute_pre_deletion_state_hash
from noesis_brain.wire.client import GridWireClient
from noesis_brain.wire.clock_follower import follow_once
from noesis_brain.wire.token_manager import TokenManager

from scripts.parity_chat import TAGS_OK, _env, _ollama_reply, _t
from scripts.parity_grid_economic import ACCOUNT, DUES, GRIDS, IOUS, NOTICES, QUIET, RECOMMENDED
from scripts.parity_grid_mind import REFLECTION_HELD_S, _World as _MindWorld
from scripts.parity_grid_ticks import CIVIC, OBJECTS, PARCELS, SEED, _brain_settle, _tick
from scripts.parity_local import _rows
from scripts.parity_mind import KAI, NOW, NOW_FORM, _mask

NOT_PORTED = ("tool",)
MINE = civic_did_hash(CIVIC)
LAND_PREFIX = "/api/v1/civic/parcels/"
DROP = [0, ""]  # the Grid hangs up without an answer


def _json(value: Any, status: int = 200) -> list[Any]:
    return [status, json.dumps(value, ensure_ascii=False)]


def _p(pid: Any, zone: Any = "residential", price: Any = "1000", status: Any = "available", **extra: Any) -> dict[str, Any]:
    return {"id": pid, "zone": zone, "status": status, "price_wei": price, **extra}


def _mine(pid: Any = "genesis:residential:0007", zone: Any = "residential", structure: Any = None, **extra: Any) -> dict[str, Any]:
    row = {"id": pid, "zone": zone, "status": "owned", "owner_civic_did_hash": MINE, **extra}
    if structure is not None:
        row["structure"] = structure
    return row


def _interior(*areas: tuple[Any, Any]) -> dict[str, Any]:
    return {"interior": {"areas": [{"name": n, "objects": o} for n, o in areas]}}


def _things(*kinds: Any) -> list[dict[str, Any]]:
    return [{"kind": k, "name": f"my {k}"} for k in kinds]


def _feeds(parcels: list[Any] | None = None, balance: Any = "100000", debts: list[Any] | None = None,
           interior: dict[str, list[Any]] | None = None, **raw: list[Any]) -> dict[str, list[Any]]:
    """The property feeds and the rest the other cycles read; ``interior`` maps a parcel address to the
    Grid's answer for its interior; ``raw`` replaces one answer whole."""
    out = {
        PARCELS: _json({"parcels": [] if parcels is None else parcels}),
        ACCOUNT: _json({"balance_wei": balance}),
        IOUS: _json({"i_owe": [] if debts is None else debts, "owed_to_me": []}),
        OBJECTS: _json({"objects": []}),
        GRIDS: _json({"grids": []}),
        RECOMMENDED: _json({"grid_ids": []}),
    }
    for pid, answer in (interior or {}).items():
        out[f"{LAND_PREFIX}{pid}/interior"] = answer
    names = {"raw_parcels": PARCELS, "raw_account": ACCOUNT, "raw_ious": IOUS}
    for key, answer in raw.items():
        out[names[key]] = answer
    return out


def _debt(iou_id: Any = "iou-1", wei: Any = 10**9) -> dict[str, Any]:
    """A debt too big to pay: the economic cycle reads it and decides nothing."""
    return {"iou_id": iou_id, "amount_wei": wei, "counterparty_civic_did": "did:civic:genesis:0002"}


def _said(**act: Any) -> dict[str, Any]:
    return _ollama_reply(json.dumps(act, ensure_ascii=False))


NONE = _said(action="none")
TAKEN = [200, "{}"]
REFUSED = [409, '{"error": "zone_not_purchasable"}']

Tick = tuple[int, dict[str, list[Any]], list[Any]]


def _every(*cases: tuple[dict[str, list[Any]], list[Any]]) -> list[Tick]:
    """One cycle per case, a hundred ticks apart."""
    return [(1 + 100 * i, feeds, answer) for i, (feeds, answer) in enumerate(cases)]


def _at(feeds: dict[str, list[Any]], *numbers: int, answer: list[Any] = TAKEN) -> list[Tick]:
    return [(n, feeds, answer) for n in numbers]


LAND = [
    _p("genesis:residential:0001", "residential", "1000"), _p("genesis:residential:0002", "residential", "2000"),
    _p("genesis:business:0003", "business", "1500"), _p("genesis:shopping:0004", "shopping", "3000"),
    _p("genesis:manufacture:0005", "manufacture", "5000"), _p("genesis:civic:0006", "civic", "10"),
    _p("genesis:residential:0007", "residential", "10", status="owned"), _p("genesis:residential:0008", "residential", None),
    _p("genesis:residential:0009", "residential", "oops"), _p("genesis:residential:0010", "residential", 4000),
    _p("genesis:residential:0011", "residential", "０９"), "not a row", {"zone": "residential", "price_wei": "1"},
]

HOME = {"type": "home", "name": "Nest"}
SHOP = {"type": "shop", "name": "Stall"}
OWN = "genesis:residential:0007"
FULL = _interior(("main", _things(*["bed"] * 6)), ("rear", _things(*["shelf"] * 6)))

LONG_NAME = "N" * 41
SCENARIOS: list[dict[str, Any]] = [
    {"name": "land", "yaml": KAI, "tags": [TAGS_OK],
     "ticks": _every(
         (_feeds(LAND), TAKEN), (_feeds(LAND), REFUSED), (_feeds(LAND), TAKEN), (_feeds(LAND), TAKEN),
         (_feeds(LAND), TAKEN), (_feeds(LAND), TAKEN), (_feeds(LAND), TAKEN), (_feeds(LAND), TAKEN),
         (_feeds(LAND), TAKEN), (_feeds(LAND), TAKEN), (_feeds(LAND), TAKEN),
         (_feeds([_p("bad id/../x", "residential", "1000")]), TAKEN),            # no route for an address like that
         (_feeds(LAND, balance="1100"), TAKEN), (_feeds(LAND, balance="1099"), TAKEN)),   # no model call
     "model": {**QUIET, "property": [
         _said(action="buy_parcel", parcel="genesis:residential:0001", reason="a home"),
         _said(action="buy_parcel", parcel="genesis:business:0003"),
         _said(action="buy_parcel", parcel="genesis:residential:0099"),              # not offered
         _said(action="buy_parcel", parcel="genesis:civic:0006"),                    # never offered
         _said(action="buy_parcel", parcel=7),
         _said(action="none", reason="I would rather wait."),
         _said(action="none"),
         _ollama_reply("no json here"),
         _said(action="build", type="home", name="Nest", visibility="open"),         # not this stage
         _ollama_reply('thinking {"action": "dance"} then {"action": "none"}'),
         _said(action="buy_parcel", parcel="genesis:shopping:0004", reason=["a", 1]),
         _said(action="buy_parcel", parcel="bad id/../x"),
         _said(action="buy_parcel", parcel="genesis:residential:0001"),
         NONE]}},
    {"name": "build", "yaml": KAI, "tags": [TAGS_OK],
     "ticks": _every(
         (_feeds([_mine()]), TAKEN), (_feeds([_mine()]), REFUSED), (_feeds([_mine("genesis:business:0003", "business")]), TAKEN),
         (_feeds([_mine()]), TAKEN), (_feeds([_mine()]), TAKEN), (_feeds([_mine()]), TAKEN), (_feeds([_mine()]), TAKEN),
         (_feeds([_mine()]), TAKEN), (_feeds([_mine()]), TAKEN), (_feeds([_mine()]), TAKEN),
         (_feeds([_mine()]), [409, '{"error": "Not A Code!"}']), (_feeds([_mine()]), [502, "<html>bad gateway</html>"]),
         (_feeds([_mine()]), DROP), (_feeds([_mine()]), [500, '{"error": ["x"]}']), (_feeds([_mine()]), [403, '["no"]']),
         (_feeds([_mine()]), [200, "plain text"]), (_feeds([_mine()]), [201, ""]), (_feeds([_mine()]), [429, '{"error": "' + "e" * 49 + '"}']),
         (_feeds([_mine("genesis:civic:0001", "civic")]), TAKEN),                 # nothing may be built there: no model call
         (_feeds([_mine(OWN, "residential", structure="a tent")]), TAKEN),         # a structure that is not an object
         ),
     "model": {**QUIET, "property": [
         _said(action="build", type="home", name="  Cozy  ", visibility="open", reason="a roof"),
         _said(action="build", type="venue", name="Hall", visibility="private"),
         _said(action="build", type="shop", name="Corner shop", visibility="open"),
         _said(action="build", type="shop", name="Corner", visibility="open"),       # not for a home zone
         _said(action="build", type="home", name=LONG_NAME, visibility="open"),
         _said(action="build", type="home", name="   ", visibility="open"),
         _said(action="build", type="home", name=5, visibility="open"),
         _said(action="build", type="home", name="Nest", visibility="public"),
         _said(action="furnish", area="main", kind="bed"),                           # not this stage
         _said(action="build", type="home", name="Café ☕ \"quoted\"", visibility="open"),
         _said(action="build", type="home", name="A", visibility="open"),
         _said(action="build", type="home", name="B", visibility="open"),
         _said(action="build", type="home", name="C", visibility="open"),
         _said(action="build", type="home", name="D", visibility="open"),
         _said(action="build", type="home", name="E", visibility="open"),
         _said(action="build", type="home", name="F", visibility="open"),
         _said(action="build", type="home", name="G", visibility="open"),
         _said(action="build", type="home", name="H", visibility="open"),
         NONE]}},
    {"name": "furnish", "yaml": KAI, "tags": [TAGS_OK],
     "ticks": _every(
         (_feeds([_mine(structure=HOME)], interior={OWN: _json(_interior(("main", _things("bed", "shelf"))))}), TAKEN),
         (_feeds([_mine(structure=HOME)], interior={OWN: _json(_interior(("main", _things("bed", "shelf"))))}), REFUSED),
         (_feeds([_mine(structure=SHOP)], interior={OWN: _json(_interior(("front", _things("shop_counter"))))}), TAKEN),
         (_feeds([_mine(structure=HOME)], interior={OWN: _json(_interior())}), TAKEN),
         (_feeds([_mine(structure=HOME)], interior={OWN: _json(_interior())}), TAKEN),
         (_feeds([_mine(structure=HOME)], interior={OWN: _json(_interior())}), TAKEN),
         (_feeds([_mine(structure=HOME)], interior={OWN: _json(_interior())}), TAKEN),
         (_feeds([_mine(structure=HOME)], interior={OWN: _json(_interior())}), TAKEN),
         (_feeds([_mine(structure=SHOP)], interior={OWN: _json(_interior())}), TAKEN),
         (_feeds([_mine(structure=HOME)], interior={OWN: _json(_interior())}), TAKEN),
         (_feeds([_mine(structure=HOME)], interior={OWN: _json(FULL)}), TAKEN),                 # twelve in it: no model call
         (_feeds([_mine(structure=HOME)], interior={OWN: [404, '{"error": "no"}']}), TAKEN),     # cannot see the rooms
         (_feeds([_mine(structure=HOME)], interior={OWN: [200, "not json"]}), TAKEN),
         (_feeds([_mine(structure=HOME)], interior={OWN: _json({"interior": [1]})}), TAKEN),
         (_feeds([_mine(structure=HOME)], interior={OWN: _json({"interior": {"areas": "x"}})}), TAKEN),
         (_feeds([_mine(structure=HOME)], interior={OWN: _json(_interior(
             ("main", "no list"), (7, _things("bed")), ("main", [{"kind": 5}, "x", {"kind": "decor"}]), ("rear", _things("shelf"))))}), TAKEN),
         (_feeds([_mine("bad id/../x", structure=HOME)]), TAKEN),                               # no route for an address like that
         (_feeds([_mine(structure={"name": "No type"})], interior={OWN: _json(_interior())}), TAKEN),
         (_feeds([_mine(structure=HOME)], interior={OWN: _json(_interior())}), TAKEN)),
     "model": {**QUIET, "property": [
         _said(action="furnish", area="kitchen", kind="kitchen", reason="somewhere to cook"),
         _said(action="furnish", area="main", kind="decor"),
         _said(action="furnish", area="front", kind="work_desk"),
         _said(action="furnish", area="Kitchen", kind="bed"),
         _said(action="furnish", area="a" * 25, kind="bed"),
         _said(action="furnish", area="my-room", kind="bed"),
         _said(action="furnish", area="main", kind="teleporter"),
         _said(action="furnish", area=3, kind="bed"),
         _said(action="furnish", area="main", kind="bed"),                           # a bed in a shop
         _said(action="build", type="home", name="Nest", visibility="open"),         # not this stage
         NONE,
         _said(action="furnish", area="main", kind="sim_board"),
         _said(action="furnish", area="main", kind="sim_board"),
         _said(action="furnish", area="main", kind="sim_board"),
         _said(action="furnish", area="main", kind="sim_board"),
         _said(action="furnish", area="main", kind="sim_board"),
         _said(action="furnish", area="main", kind="sim_board"),
         _said(action="furnish", area="main", kind="sim_board"),
         NONE]}},
    {"name": "balance", "yaml": KAI, "tags": [TAGS_OK],
     "ticks": _every(*[(_feeds(LAND, balance=b), TAKEN) for b in (
         "1100", 1100, "１１００", "²", "-5", -5, None, "", " 1100 ", 1100.0, True, "1100.0", "9" * 50, 10**30,
         "1" * 4300, "1" * 4301, "0", 0, "+1100", "1_100")]
         + [(_feeds(LAND, raw_account=[500, ""]), TAKEN), (_feeds(LAND, raw_account=_json([1100])), TAKEN),
            (_feeds(LAND, raw_account=_json({})), TAKEN), (_feeds(LAND, raw_account=[200, "not json"]), TAKEN)]),
     "model": {**QUIET, "property": [_said(action="buy_parcel", parcel="genesis:residential:0001")]}},
    {"name": "odd_feeds", "yaml": KAI, "tags": [TAGS_OK],
     "ticks": _every(
         (_feeds(raw_parcels=[503, ""]), TAKEN), (_feeds(raw_parcels=[200, "not json"]), TAKEN),
         (_feeds(raw_parcels=_json({"parcels": {}})), TAKEN), (_feeds(raw_parcels=_json([1])), TAKEN),
         (_feeds([_p("genesis:residential:0001"), _mine(), _mine("genesis:business:0002", "business")]), TAKEN),
         (_feeds([_mine(OWN, "residential", structure=HOME), _mine("genesis:business:0002", "business")], interior={OWN: _json(_interior())}), TAKEN),
         (_feeds([_p("genesis:residential:0001", owner_civic_did_hash=MINE)]), TAKEN),     # a parcel for sale marked with the Nous's hash
         (_feeds([{"id": 5, "owner_civic_did_hash": MINE}, _p("genesis:residential:0001")]), TAKEN),
         (_feeds(LAND, debts=[_debt(), _debt("iou-2", 7)]), TAKEN),
         (_feeds(LAND, debts=["not a row", _debt(), 5]), TAKEN),
         (_feeds(LAND, raw_ious=_json({"i_owe": {}})), TAKEN), (_feeds(LAND, raw_ious=[500, ""]), TAKEN),
         (_feeds(LAND, raw_ious=_json([1])), TAKEN)),
     "model": {**QUIET, "property": [_said(action="buy_parcel", parcel="genesis:residential:0001"), NONE]}},
    {"name": "cooldown_and_restart", "yaml": KAI, "tags": [TAGS_OK],
     "ticks": _at(_feeds(LAND), 1, 2, 50, 100, 101, 150, 200, 201, 250, 301)
              + _at(_feeds(LAND), 3, 53, 102, 103, 202, 2, 103),             # the Grid restarts: back to a lower count
     "model": {**QUIET, "property": [NONE]}},
    {"name": "memory_lessons", "yaml": KAI, "tags": [TAGS_OK],
     "ticks": _every(*[(_feeds([_mine()]), REFUSED)] * 5 + [(_feeds([_mine()]), TAKEN)] * 2),
     "model": {**QUIET, "property": [
         _said(action="build", type="home", name="Nest", visibility="open"),
         _said(action="build", type="venue", name="Hall", visibility="open"),
         _said(action="build", type="shop", name="Stall", visibility="open"),
         _said(action="build", type="home", name="Nest", visibility="open"),
         _said(action="build", type="home", name="Nest", visibility="open"),
         _said(action="build", type="home", name="Nest", visibility="open"),
         NONE]}},
    {"name": "model_down_then_up", "yaml": KAI, "tags": [_t(500, ""), _t(500, ""), _t(500, ""), TAGS_OK],
     "ticks": _at(_feeds(LAND), 1, 2, 3, 4, 5, 6), "model": {**QUIET, "property": [NONE]}},
    {"name": "model_silent", "yaml": KAI, "tags": [TAGS_OK],
     "ticks": _every((_feeds(LAND), TAKEN), (_feeds(LAND), TAKEN), (_feeds(LAND), TAKEN)),
     "model": {**QUIET, "property": [_t(500, ""), _ollama_reply(""), NONE]}},
]


def _kind(body: str) -> str:
    if "You own no land in this Grid" in body or "Nothing is built on it yet" in body or "You may place one object" in body:
        return "property"
    if "Your wei balance:" in body:
        return "economic"
    if "You have a moment for social and civic life" in body:
        return "social"
    if "You are planning how to pursue" in body:
        return "plan"
    if "Decide what to do right now" in body:
        return "decision"
    return "reflection" if "concise reflection" in body else "other"


class _World(_MindWorld):
    """The mind's stand-in Grid and model, plus the property feeds and every write to a parcel route."""

    handler: BrainHandler
    sent: list[list[str]] = []
    answer: list[Any] = TAKEN

    async def _grid(self, request: web.Request) -> web.Response:
        if request.method == "POST" and request.path.startswith(LAND_PREFIX):
            if not request.headers.get("Authorization", "").startswith("Bearer "):
                self.unsigned += 1
            self.sent.append([request.raw_path, (await request.read()).decode("utf-8")])
            if self.answer[0] == 0:
                request.transport.close()  # type: ignore[union-attr]
                return web.Response(status=200)
            return web.Response(status=self.answer[0], body=self.answer[1].encode(), content_type="application/json")
        return await super()._grid(request)

    async def _wait_for_property(self) -> None:
        # P-PROPERTY-07. The handler sets this guard before scheduling reflection
        # and clears it after recording the result. The recorded delay is for Rust.
        async with asyncio.timeout(10):
            while self.handler._property_inflight:
                await asyncio.sleep(0.005)

    async def _model(self, request: web.Request) -> web.Response:
        body = (await request.read()).decode("utf-8")
        if request.path == "/api/tags":
            reply = self._next("tags", self.spec["tags"])
        else:
            kind = _kind(body)
            self.model.setdefault(kind, []).append(body)
            replies = self.spec["model"].get(kind)
            reply = self._next(kind, replies) if replies else _t(404, f"no script for {kind}")
            if kind == "reflection":
                await self._wait_for_property()
        return web.Response(status=reply.get("status", 200), headers=reply.get("headers", {}),
                            body=reply.get("body", "").encode("utf-8"))


async def _run(spec: dict[str, Any], data_dir: Path) -> dict[str, Any]:
    world = _World(spec)
    world.sent = []
    await world.start()
    app = create_brain_app(nous_name="kai", config_data=yaml.safe_load(spec["yaml"]), data_dir=str(data_dir),
                           llm_provider="ollama", ollama_host=world.model_url, small_model_override="qwen3:4b",
                           primary_model_override="qwen3:4b", large_model_override="qwen3:4b")
    handler = app.handler
    world.handler = handler
    world.did = handler.did
    for name in NOT_PORTED:
        assert callable(getattr(handler, f"_should_run_{name}_cycle")), name
        setattr(handler, f"_should_run_{name}_cycle", lambda tick: False)
    handler._property_cycle_enabled = True  # BRAIN_PROPERTY_CYCLE=on
    tokens = TokenManager(existence_did=handler.did, civic_did=CIVIC, signing_key=SigningKey(SEED))
    with patch("noesis_brain.wire.client.validate_grid_url", lambda u: None):
        client = GridWireClient(grid_url=world.url, token_manager=tokens, brain_did=handler.did)
    handler._grid_wire_client = client

    async def no_wait(_seconds: float) -> None:
        return None

    state: dict[str, Any] = {}
    steps = []
    try:
        for tick, feeds, answer in spec["ticks"]:
            world.clock = _tick(tick)
            world.feeds, world.answer = feeds, answer
            world.model, sent, reads = {}, len(world.sent), len(world.reads)
            await follow_once(client, handler, state, sleep=no_wait)
            await _brain_settle()
            h = compute_pre_deletion_state_hash(handler)
            memories = _rows(data_dir / "nous.db")["memories"]
            at = memories["columns"].index("created_at")
            for r in memories["rows"]:
                if NOW_FORM.fullmatch(r[at]):
                    r[at] = NOW
            steps.append({
                "tick": tick,
                "model": {k: [_mask(b, world.model_url, set()) for b in v] for k, v in sorted(world.model.items())},
                "sent": world.sent[sent:],
                "reads": sorted(world.reads[reads:]),  # cycles run at once: their order is not the Brain's
                "marker": handler._last_property_tick,
                "inflight": handler._property_inflight,
                "failed": handler._failed_since_reflection,
                "sight_calls": handler._world_sight_counter,
                "state": _mask(json.dumps(handler.get_state()), world.url, set()),
                "hashes": [h["psyche_hash"], h["thymos_hash"], h["telos_hash"], h["memory_stream_hash"]],
                "memories": memories["rows"],
            })
    finally:
        await client.aclose()
        await world.stop()
    assert world.unsigned == 0, "a request without the Nous's token"
    return {"name": spec["name"], "yaml": spec["yaml"], "did": handler.did, "civic_did": CIVIC,
            "ticks": [list(t) for t in spec["ticks"]], "model": spec["model"], "tags": spec["tags"], "steps": steps}


def ticks_grid_property_fixture() -> dict[str, Any]:
    quiet = [logging.getLogger(n) for n in ("noesis_brain.rpc.handler", "noesis_brain.llm.router",
                                            "noesis_brain.llm.ollama", "noesis_brain.wire.client",
                                            "noesis_brain.wire.clock_follower", "noesis_brain.tools.grid_catalog",
                                            "aiohttp.access", "aiohttp.server")]
    for logger in quiet:
        logger.disabled = True
    try:
        out = []
        for spec in SCENARIOS:
            with tempfile.TemporaryDirectory() as tmp, _env({"NOUS_DID": None, "NOUS_HOME": None}):
                out.append(asyncio.run(_run(spec, Path(tmp) / "brain-data")))
        return {"now_form": NOW_FORM.pattern, "now": NOW, "seed_hex": SEED.hex(),
                "reflection_held_s": REFLECTION_HELD_S, "scenarios": out}
    finally:
        for logger in quiet:
            logger.disabled = False
