"""Parity fixture for the economic cycle on a Grid (port piece P4, PR 8a, P-ECON-01..05): the
Python Brain's clock follower (``follow_once``) against a scripted Grid (dues, procurement
notices, debts, the Nous's own contracts, account, Grids in reach, the world feeds, and the Grid's
catalog for the work on a build job) and a scripted model. P-ECON-01..09.

Every fiftieth tick the Brain reads what it owes and what it may bid on. When there is something
to decide it asks its model once, and sends at most one payment, bid or take of a build job,
which the Grid takes or refuses. While it holds an active build job it first works on it: one tool
loop over the Grid's tools (P-ECON-09). Recorded per tick: the reads, the model requests by kind (byte for byte), every economic
post (path and body), the cycle's marker, the notices bid on, the debts left alone, the count of
refusals since the last reflection, the world-sight call count, ``/local/state``, the state hashes
and the memory rows. The Rust Brain replays it
(``brain-rs/server/tests/grid_economic_parity.rs``).

Left out on purpose: the property cycle (not ported) and the tool cycle are switched off; each tick
waits for its cycle (the guard: ``brain/test/test_economic_cycle_guard.py``)."""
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
from scripts.parity_grid_mind import REFLECTION_HELD_S, _World as _MindWorld
from scripts.parity_grid_ticks import CIVIC, OBJECTS, PARCELS, SEED, _brain_settle, _tick
from scripts.parity_local import _rows
from scripts.parity_mind import KAI, NOW, NOW_FORM, _mask
from scripts.parity_tool_cycle import _ollama_calls, _ollama_text

DUES = "/api/v1/civic/dues"
NOTICES = "/api/v1/procurement/notices"
IOUS = "/api/v1/civic/ious"
ACCOUNT = "/api/v1/civic/account"
GRIDS = "/api/v1/portal/grids"
RECOMMENDED = "/api/v1/civic/grid-recommendations"
MINE = "/api/v1/procurement/contracts/mine"
NOT_PORTED = ("tool", "property")
QUIET = {"plan": [_ollama_reply('{"tasks": []}')], "decision": [_ollama_reply('{"action": "rest", "note": ""}')],
         "reflection": [_ollama_reply("Pay what I can, when I can.")],
         "social": [_ollama_reply('{"action": "none"}')]}
ASKED = "Your wei balance:"


def _json(value: Any, status: int = 200) -> list[Any]:
    return [status, json.dumps(value, ensure_ascii=False)]


def _due(due_id: Any = "due-1", status: Any = "assessed", wei: Any = "500") -> dict[str, Any]:
    return {"due_id": due_id, "status": status, "amount_wei": wei, "amount_credit": "5"}


def _rfp(notice_id: Any = "n-1", budget: Any = "5000", status: Any = "open", **parcel: Any) -> dict[str, Any]:
    """A notice; ``parcel_id=…`` adds the key (a build job unless it is ``None``)."""
    return {"notice_id": notice_id, "function_type": "energy", "budget_wei": budget, "status": status, **parcel}


def _job(notice_id: Any = "n-job", parcel: Any = "genesis:infrastructure:0001") -> dict[str, Any]:
    return _rfp(notice_id, "300", parcel_id=parcel)


def _debt(iou_id: Any = "iou-1", wei: Any = 300) -> dict[str, Any]:
    return {"iou_id": iou_id, "amount_wei": wei, "counterparty_civic_did": "did:civic:genesis:0002"}


def _feeds(dues: list[Any] | None = None, rfps: list[Any] | None = None, debts: list[Any] | None = None,
           balance: Any = "1000", **raw: list[Any]) -> dict[str, list[Any]]:
    """The six economic feeds and the two world feeds; ``raw`` replaces one answer whole."""
    out = {
        DUES: _json({"dues": [] if dues is None else dues}),
        NOTICES: _json({"notices": [] if rfps is None else rfps}),
        IOUS: _json({"i_owe": [] if debts is None else debts, "owed_to_me": []}),
        ACCOUNT: _json({"balance_wei": balance}),
        GRIDS: _json({"grids": [{"grid_id": "Genesis", "name": "Genesis", "status": "active", "polis": "Genesis Polis",
                                 "environment": {"name": "orbit"}}, {"grid_id": "aurora"}]}),
        RECOMMENDED: _json({"grid_ids": ["GENESIS"]}),
        PARCELS: _json({"parcels": [{"parcel_id": "A-01", "zone": "residential", "status": "free"}]}),
        OBJECTS: _json({"objects": []}),
    }
    names = {"raw_dues": DUES, "raw_rfps": NOTICES, "raw_ious": IOUS, "raw_account": ACCOUNT, "raw_grids": GRIDS,
             "raw_recommended": RECOMMENDED, "raw_mine": MINE}
    for key, answer in raw.items():
        out[names[key]] = answer
    return out


ALL = _feeds([_due()], [_rfp(), _rfp("n-2", "100")], [_debt(), _debt("iou-big", 5000)])


def _said(**act: Any) -> dict[str, Any]:
    return _ollama_reply(json.dumps(act, ensure_ascii=False))


NONE = _said(action="none")
TAKEN = [200, "{}"]
REFUSED = [409, '{"error": "no"}']

#: (tick, feeds, the Grid's answer to a post made in that tick).
Tick = tuple[int, dict[str, list[Any]], list[Any]]


def _ticks(*numbers: int, feeds: dict[str, list[Any]] = ALL, answer: list[Any] = TAKEN) -> list[Tick]:
    return [(n, feeds, answer) for n in numbers]


def _every(*cases: tuple[dict[str, list[Any]], list[Any]]) -> list[Tick]:
    """One cycle per case, fifty ticks apart."""
    return [(1 + 50 * i, feeds, answer) for i, (feeds, answer) in enumerate(cases)]


EVERY_ACT = [
    _said(action="pay_due", method="wei"),
    _said(action="pay_due", method="labor", reason="short of wei"),
    _said(action="pay_iou", iou_id="iou-1"),
    _said(action="bid_rfp", notice_id="n-1", price_wei="300", artifact_spec="a solar array"),
    _said(action="bid_rfp", notice_id="n-1", price_wei="300"),                       # hidden once bid on
    _said(action="bid_rfp", notice_id="n-2", price_wei="100", artifact_spec=""),     # at budget, default text
    _said(action="none", reason="I would rather wait."),
    _said(action="none"),
    _ollama_reply("no json here"),
    _ollama_reply('thinking {"action": "dance"} then {"action": "pay_iou", "iou_id": "iou-1"}'),
    _said(action="bid_rfp", notice_id="n-1", price_wei="5", artifact_spec={"k": ["v", 1, True, None]}),
    _said(action="bid_rfp", notice_id="n-1", price_wei="6", artifact_spec="again, after the notice closed"),
]

GUARDED = [
    _said(action="pay_due", method="gold"),
    _said(action="pay_due"),
    _said(action="pay_due", method="wei"),                       # the due costs more than the balance
    _said(action="pay_due", method="wei"),                       # no due listed
    _said(action="pay_iou", iou_id="iou-big"),                   # not offered: beyond the balance
    _said(action="pay_iou", iou_id="nope"),
    _said(action="pay_iou"),
    _said(action="bid_rfp", notice_id="n-9", price_wei="1"),
    _said(action="bid_rfp", notice_id="n-1", price_wei="-1"),
    _said(action="bid_rfp", notice_id="n-1", price_wei="1.5"),
    _said(action="bid_rfp", notice_id="n-1", price_wei=300),
    _said(action="bid_rfp", notice_id="n-1", price_wei="5001"),
    _said(action="bid_rfp", notice_id="n-1", price_wei="６００"),   # full-width digits
    _said(action="bid_rfp", notice_id="n-1", price_wei="²"),               # a superscript two
    _said(action="bid_rfp", notice_id="n-1", price_wei=""),
    _said(action="bid_rfp", notice_id="n-1", price_wei="99999999999999999999999999"),
]

def _contract(status: str, parcel: Any = "genesis:infrastructure:0001", **more: Any) -> dict[str, Any]:
    return {"contract_id": "c-1", "notice_id": "n-job", "title": "Base hall 3", "parcel_id": parcel, "status": status, **more}


def _mine(*contracts: Any) -> list[Any]:
    return _json({"contracts": list(contracts), "count": len(contracts)})


#: The Grid's catalog for the work step (P-ECON-09): its tools reach the contracts feed and the
#: design and built posts, which the world records with the payments.
JOB_CATALOG = {"version": 1, "refusals": {}, "tools": [
    {"name": "procurement_my_jobs", "description": "Your jobs and their design briefs.",
     "input_schema": {"type": "object", "properties": {}}, "method": "GET", "path": MINE, "kind": "read", "open_while_denied": True},
    {"name": "procurement_design", "description": "Send the hall you designed.",
     "input_schema": {"type": "object", "properties": {"contractId": {"type": "string"}, "items": {"type": "array"}}, "required": ["contractId", "items"]},
     "method": "POST", "path": "/api/v1/procurement/contracts/:contractId/design", "kind": "act", "open_while_denied": False},
    {"name": "procurement_built", "description": "Say the job is built.",
     "input_schema": {"type": "object", "properties": {"contractId": {"type": "string"}}, "required": ["contractId"]},
     "method": "POST", "path": "/api/v1/procurement/contracts/:contractId/built", "kind": "act", "open_while_denied": False},
]}
HALL = [{"kind": "door", "pos": [-19.85, 1.1, 0], "size": [0.3, 2.2, 1.2], "color": "#2a2f34"}]
WORKED = [
    {"status": 200, "headers": {"Content-Type": "application/json"}, "body": _ollama_calls(
        ("procurement_my_jobs", {}), ("procurement_design", {"contractId": "c-1", "items": HALL}),
        ("procurement_built", {"contractId": "c-1"}))},
    {"status": 200, "headers": {"Content-Type": "application/json"}, "body": _ollama_text("Designed Base hall 3 and said it is built.")},
]

SCENARIOS: list[dict[str, Any]] = [
    {"name": "every_act", "yaml": KAI, "tags": [TAGS_OK],
     "ticks": _ticks(1, 30, 51, 101, 151, 201, 251, 301, 351, 401, 451, 501)
              + _ticks(551, feeds=_feeds([], [], [_debt()]))           # the notice closed: its bid is forgotten
              + _ticks(601, feeds=_feeds([], [_rfp()], [])),
     "model": {**QUIET, "economic": EVERY_ACT}},
    {"name": "refused", "yaml": KAI, "tags": [TAGS_OK],
     "ticks": _every(
         (_feeds([], [], [_debt(), _debt("iou-2", 10)]), REFUSED),
         (_feeds([], [], [_debt(), _debt("iou-2", 10)]), REFUSED),
         (_feeds([_due()], [_rfp()], [_debt(), _debt("iou-2", 10)]), REFUSED),
         (_feeds([_due()], [_rfp()], [_debt()]), REFUSED),            # a refused bid is not remembered as bid
         (_feeds([], [_rfp()], [_debt()]), REFUSED),
         (_feeds([], [], [_debt()]), TAKEN))
              + _ticks(451, 501, 551, feeds=_feeds([], [], [_debt()]), answer=REFUSED)   # 500 ticks after the first
              + _ticks(3, 53, feeds=_feeds([], [], [_debt()]), answer=TAKEN),            # a Grid restart
     "model": {**QUIET, "economic": [
         _said(action="pay_iou", iou_id="iou-1"), _said(action="pay_iou", iou_id="iou-2"),
         _said(action="pay_due", method="wei"), _said(action="bid_rfp", notice_id="n-1", price_wei="10"),
         _said(action="bid_rfp", notice_id="n-1", price_wei="11"), _said(action="pay_iou", iou_id="iou-1"), NONE]}},
    {"name": "guarded", "yaml": KAI, "tags": [TAGS_OK],
     "ticks": _every(
         (_feeds([_due()], [_rfp()], [_debt("iou-big", 5000)]), TAKEN),
         (_feeds([_due()], [_rfp()], []), TAKEN),
         (_feeds([_due(wei="5000")], [_rfp()], []), TAKEN),
         (_feeds([_due(status="paid")], [_rfp()], []), TAKEN),
         *[(_feeds([], [_rfp()], [_debt(), _debt("iou-big", 5000)]), TAKEN)] * 12),
     "model": {**QUIET, "economic": GUARDED}},
    {"name": "nothing_to_decide", "yaml": "identity: {name: Kai}\ntelos:\n  earn_money: false\n", "tags": [TAGS_OK],
     "ticks": _every(
         (_feeds(), TAKEN),
         (_feeds([_due(status="paid")], [_rfp(status="awarded")], []), TAKEN),
         (_feeds([], [], [_debt("iou-big", 5000)]), TAKEN),                 # owes, cannot pay yet
         (_feeds([], [], [_debt("iou-bool", True), _debt("iou-float", 3.0), _debt("iou-zero", 0), _debt(7, 5),
                          _debt("iou-text", "5"), {"amount_wei": 5}]), TAKEN)),
     "model": {**QUIET, "economic": [NONE]}},
    {"name": "odd_feeds", "yaml": KAI, "tags": [TAGS_OK],
     "ticks": _every(
         (_feeds(raw_dues=[503, "{}"], raw_rfps=[200, "not json"], raw_ious=[200, "[1]"]), TAKEN),
         (_feeds(raw_dues=_json({"dues": {}}), raw_rfps=_json({"notices": None}), raw_ious=_json({"i_owe": {}})), TAKEN),
         (_feeds(["not a row"]), TAKEN),                                                   # fails the cycle
         (_feeds([], ["not a row"]), TAKEN),                                               # fails the cycle
         (_feeds([], [], ["not a row", _debt()]), TAKEN),
         (_feeds([_due()], raw_account=[500, ""]), TAKEN),                                 # no account: balance 0
         (_feeds([_due()], raw_account=_json([1])), TAKEN),
         (_feeds([_due()], balance=None), TAKEN),
         (_feeds([_due()], balance=""), TAKEN),
         (_feeds([_due()], balance="much"), TAKEN),                                        # fails the cycle
         (_feeds([_due()], balance=" 1_000 "), TAKEN),
         (_feeds([_due()], balance=1000.9), TAKEN),
         (_feeds([{"status": "assessed"}]), TAKEN),                                        # a due with no id
         (_feeds([_due(due_id=None)]), TAKEN),
         (_feeds([_due(due_id=7, wei=None)]), TAKEN),
         (_feeds([], [{"function_type": "energy", "budget_wei": "50"}]), TAKEN),           # a notice with no id
         (_feeds([], [_rfp(9, budget=None), _rfp("n-1", budget=50.5, status="open")]), TAKEN),
         (_feeds([], [], [_debt(f"iou-{i:02}", 1) for i in range(25)]), TAKEN),            # only 20 are offered
         (_feeds([_due()], raw_grids=_json({"grids": ["not a grid"]}), raw_recommended=_json({"grid_ids": ["x"]})), TAKEN),
         (_feeds([_due()], raw_grids=_json({"grids": [{"grid_id": 5}, {}]}), raw_recommended=_json({"grid_ids": [5]})), TAKEN)),
     "model": {**QUIET, "economic": [
         _said(action="pay_iou", iou_id="iou-1"),
         _said(action="pay_due", method="wei"), _said(action="pay_due", method="labor"), _said(action="pay_due", method="wei"),
         _said(action="pay_due", method="wei"), _said(action="pay_due", method="wei"), _said(action="pay_due", method="wei"),
         _said(action="pay_due", method="labor"), _said(action="pay_due", method="labor"), _said(action="pay_due", method="labor"),
         _said(action="bid_rfp", notice_id=None, price_wei="1"),
         _said(action="bid_rfp", notice_id=9, price_wei="0"),
         _said(action="pay_iou", iou_id="iou-24"),
         NONE, NONE]}},
    # P-ECON-06: a build job (a notice naming a parcel) is taken, never bid on: it is not put to the model.
    {"name": "build_jobs", "yaml": KAI, "tags": [TAGS_OK],
     "ticks": _every(
         (_feeds([], [_job()], []), TAKEN),                                               # only a build job: no model call
         (_feeds([], [_job(), _job("n-job2", "")], []), TAKEN),                           # "" and 0 name a parcel too
         (_feeds([], [_job("n-zero", 0), _job("n-list", [])], []), TAKEN),
         (_feeds([], [_job(), _rfp()], []), TAKEN),                                       # the job is hidden, n-1 offered
         (_feeds([], [_job(), _rfp()], []), TAKEN),
         (_feeds([], [_rfp("n-null", "300", parcel_id=None), _job()], []), TAKEN),        # parcel_id null: an RFP
         (_feeds([_due()], [_job()], []), TAKEN)),                                         # asked for the due only
     "model": {**QUIET, "economic": [
         _said(action="bid_rfp", notice_id="n-job", price_wei="300"),
         _said(action="bid_rfp", notice_id="n-1", price_wei="10"),
         _said(action="bid_rfp", notice_id="n-null", price_wei="300"),
         _said(action="bid_rfp", notice_id="n-job", price_wei="1"),
         NONE]}},
    # P-ECON-08: a build job is put to it only while it holds no live job and its contracts could be
    # read; a take sent (taken or refused) is not put again. P-ECON-09: an active build job is worked on.
    {"name": "take_jobs", "yaml": KAI, "tags": [TAGS_OK], "catalog": [200, json.dumps(JOB_CATALOG)],
     "ticks": _every(
         (_feeds([], [_job(), _job("n-job2", "genesis:infrastructure:0002")], [], raw_mine=_mine()), TAKEN),
         (_feeds([], [_job("n-job2", "genesis:infrastructure:0002")], [], raw_mine=_mine(_contract("active"))), TAKEN),
         (_feeds([], [_job("n-job2", "genesis:infrastructure:0002")], [], raw_mine=_mine(_contract("built"))), TAKEN),
         (_feeds([], [_job("n-job2", "genesis:infrastructure:0002")], [], raw_mine=[500, ""]), TAKEN),
         (_feeds([], [_job("n-job2", "genesis:infrastructure:0002")], [], raw_mine=_json({"contracts": None})), TAKEN),
         (_feeds([], [_job("n-job2", "p2"), _job("n-job3", "p3")], [], raw_mine=_mine(_contract("settled"))), REFUSED),
         (_feeds([], [_job("n-job2", "p2"), _job("n-job3", "p3")], [], raw_mine=_mine(_contract("fired"))), TAKEN),
         (_feeds([], [_job(f"n-j{i}", f"p{i}") for i in range(5)], [], raw_mine=_mine()), TAKEN),
         (_feeds([], [_job("n-job2", "p2")], [], raw_mine=_mine("not a row", _contract("active", None))), TAKEN),
         (_feeds([], [_job(None, "p9")], [], raw_mine=_mine()), TAKEN)),
     "model": {**QUIET, "tools_use": WORKED, "economic": [
         _said(action="take_job", notice_id="n-job", reason="I can design that hall"),
         _said(action="take_job", notice_id="n-job3"),
         _said(action="take_job", notice_id="n-job3"),                  # refused before: not offered again
         _said(action="take_job", notice_id="n-j4"),                    # only three are offered
         _said(action="take_job", notice_id=None)]}},                   # a job with no id: the cycle ends
    {"name": "job_no_catalog", "yaml": KAI, "tags": [TAGS_OK],
     "ticks": _every((_feeds([], [], [], raw_mine=_mine(_contract("active"))), TAKEN)),
     "model": {**QUIET, "economic": [NONE]}},
    {"name": "model_down_then_up", "yaml": KAI, "tags": [_t(500, ""), _t(500, ""), _t(500, ""), TAGS_OK],
     "ticks": _ticks(1, 2, 3, 4, 5, 6), "model": {**QUIET, "economic": [NONE]}},
]


def _kind(body: str) -> str:
    if '"tools":' in body and "Act on your goal with your Grid's tools" in body:
        return "tools_use"
    if ASKED in body:
        return "economic"
    if "You have a moment for social and civic life" in body:
        return "social"
    if "You are planning how to pursue" in body:
        return "plan"
    if "Decide what to do right now" in body:
        return "decision"
    return "reflection" if "concise reflection" in body else "other"


class _World(_MindWorld):
    """The mind's stand-in Grid and model, plus the economic feeds and every economic post."""

    paid: list[list[str]] = []
    answer: list[Any] = TAKEN
    catalog_reads = 0

    async def _grid(self, request: web.Request) -> web.Response:
        if request.method == "GET" and request.path == CATALOG_PATH:
            if not request.headers.get("Authorization", "").startswith("Bearer "):
                self.unsigned += 1
            self.catalog_reads += 1
            status, text = self.spec.get("catalog", [404, '{"error": "not_found"}'])
            return web.Response(status=status, body=text.encode(), content_type="application/json")
        if request.method == "POST" and request.path.endswith(("/pay", "/bids", "/take", "/design", "/built")):
            if not request.headers.get("Authorization", "").startswith("Bearer "):
                self.unsigned += 1
            self.paid.append([request.raw_path, (await request.read()).decode("utf-8")])
            return web.Response(status=self.answer[0], body=self.answer[1].encode(), content_type="application/json")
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
            if kind == "reflection":
                # held, so that the count of refusals is reset after the economic cycle's own refusal
                # of the same tick, as in the mind's and the property cycle's fixtures: the two tasks
                # would otherwise race, and a Brain on threads (Rust) can end them in either order
                await asyncio.sleep(REFLECTION_HELD_S)
        return web.Response(status=reply.get("status", 200), headers=reply.get("headers", {}),
                            body=reply.get("body", "").encode("utf-8"))


async def _run(spec: dict[str, Any], data_dir: Path) -> dict[str, Any]:
    world = _World(spec)
    world.paid, world.catalog_reads = [], 0
    await world.start()
    app = create_brain_app(nous_name="kai", config_data=yaml.safe_load(spec["yaml"]), data_dir=str(data_dir),
                           llm_provider="ollama", ollama_host=world.model_url, small_model_override="qwen3:4b",
                           primary_model_override="qwen3:4b", large_model_override="qwen3:4b")
    handler = app.handler
    world.did = handler.did
    for name in NOT_PORTED:
        assert callable(getattr(handler, f"_should_run_{name}_cycle")), name
        setattr(handler, f"_should_run_{name}_cycle", lambda tick: False)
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
            world.model, paid, reads, catalogs = {}, len(world.paid), len(world.reads), world.catalog_reads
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
                "paid": world.paid[paid:],
                "reads": sorted(world.reads[reads:]),  # cycles run at once: their order is not the Brain's
                # read or not: how often depends on whether the decision cycle's read overlaps the work step's
                "catalog_read": world.catalog_reads > catalogs,
                "marker": handler._last_econ_tick,
                "bids": sorted(handler._bid_notice_ids),
                "refused": sorted([i, t] for i, t in handler._refused_iou_ticks.items()),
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
            "ticks": [list(t) for t in spec["ticks"]], "model": spec["model"], "tags": spec["tags"],
            **({"catalog": spec["catalog"]} if "catalog" in spec else {}), "steps": steps}


def ticks_grid_economic_fixture() -> dict[str, Any]:
    quiet = [logging.getLogger(n) for n in ("noesis_brain.rpc.handler", "noesis_brain.llm.router",
                                            "noesis_brain.llm.ollama", "noesis_brain.wire.client",
                                            "noesis_brain.wire.clock_follower", "noesis_brain.tools.grid_catalog", "noesis_brain.tools.runner",
                                            "aiohttp.access")]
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


def economic_log_fixture() -> dict[str, Any]:
    """P-ECON-07: the log line for a model reply the economic cycle could not read, for hand-made
    and generated replies (Unicode spaces, the separators 0x1C-0x1F, controls, quotes, long text)."""
    import random
    from noesis_brain.rpc.handler import BrainHandler

    rng = random.Random(7)
    alphabet = list("ab {}\"\\:,") + ["\n", "\t", "\r", "\x1c", "\x1f", "\x85", "\xa0", "\u2028", "\u3000",
                                       "\x00", "\x7f", "é", "한", "😀", "\u200b", "\ufeff"]
    replies = [
        "", " ", "no json here", '{"action": "take_job", "notice_id": "n-1"}',
        '{"action": "pay_due", "method": "labor"', "I will " * 80, "line one\nline two\r\n\tthree",
        "\x1cfield\x1dsep\x1erecord\x1funit", "quote \" and back\\slash", "\u3000full\u3000width\u3000space",
    ]
    replies += ["".join(rng.choice(alphabet) for _ in range(rng.randrange(0, 400))) for _ in range(300)]
    return {"cases": [{"reply": r, "line": BrainHandler._dropped_reply_line(r)} for r in replies]}
