"""Parity fixture for the reveal cycle on a Grid (port piece P4, PR 7a; P-VOTE-05): the Python
Brain's clock follower (``follow_once``) holding committed ballots in ``ballots.json``, against a
scripted Grid.

Every tenth tick, while a ballot is held, the Brain reads the proposals and reveals each ballot whose
proposal is listed as ``reveal``. Recorded per tick: the list reads, the reveals posted (raw path and
body), the cycle's marker, the ballot file's text, and after it ``/local/state``, the state hashes
and the memory rows. The model is down throughout: revealing needs none. The Rust Brain replays it
(``brain-rs/server/tests/grid_reveal_parity.rs``).

Left out on purpose: every other cycle that has its own fixture or is not ported is switched off."""
from __future__ import annotations

import asyncio
import json
import logging
import stat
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

from scripts.parity_chat import _env, _t
from scripts.parity_grid_mind import _World as _MindWorld
from scripts.parity_grid_ticks import CIVIC, SEED, _brain_settle, _tick
from scripts.parity_local import _rows
from scripts.parity_mind import KAI, NOW, NOW_FORM, _mask

PROPOSALS = "/api/v1/governance/proposals"
NOT_PORTED = ("tool", "economic", "property", "conversation", "peer_inbox", "work")
ODD_ID = "pid with space/?x=1&y=#%2F 별"
NONCE = "0123456789abcdef0123456789abcdef"


def _ballot(choice: Any = "yes", nonce: Any = NONCE) -> dict[str, Any]:
    return {"choice": choice, "nonce": nonce}


def _listed(*rows: Any) -> list[Any]:
    return [200, json.dumps({"proposals": list(rows)}, ensure_ascii=False)]


def _p(pid: Any, status: Any) -> dict[str, Any]:
    return {"proposal_id": pid, "status": status, "deadline_tick": 5}


HELD = {
    "p-open": _ballot("no"), "p-ok": _ballot(), "p-409": _ballot("abstain"), "p-500": _ballot(),
    "p-gone": _ballot(), ODD_ID: _ballot("no", "x"), "None": _ballot(), "7": _ballot(),
    # skipped when read, and gone from the file at its next save
    "bad-choice": _ballot("maybe"), "bad-nonce": _ballot("yes", 5), "not-a-ballot": ["yes"], "empty": {},
}
EVERY = _listed(_p("p-open", "open"), _p("p-ok", "reveal"), _p("p-409", "reveal"), _p("p-500", "reveal"),
                _p(ODD_ID, "reveal"), _p("None", "open"), _p("7", "open"),
                _p("p-ok-other", "reveal"))
ANSWERS = {"p-409": [409, '{"error": "already_revealed"}'], "p-500": [500, "boom"]}
OK = [200, "{}"]

#: (tick, the proposals answer, the answers to a reveal by proposal id).
Tick = tuple[int, list[Any], dict[str, list[Any]]]

REVEAL_TICKS: list[Tick] = [
    (1, EVERY, ANSWERS),                                            # p-gone forgotten, three taken
    (5, EVERY, ANSWERS),                                            # not ten ticks yet
    (11, [503, '{"error": "x"}'], {}),                              # unreadable: everything kept
    (21, [200, "not json"], {}),
    (31, [200, '{"proposals": {}}'], {}),
    (41, [200, "[1]"], {}),
    (3, _listed(_p("p-500", "reveal"), _p("p-open", "open"), _p("7", "reveal"), _p("7", "open")), {}),  # ambiguous restart list: hold
    (13, _listed(_p("p-open", "reveal")), {"p-open": [201, ""]}),
    (23, _listed(), {}),                                            # nothing listed: forgotten
    (33, _listed(), {}),                                            # nothing held: no read
]
NOTHING_TICKS: list[Tick] = [(t, EVERY, {}) for t in (1, 11, 21)]
TWICE = ('{"a": {"choice": "yes", "nonce": "00000000000000000000000000000001"}, '
         '"b": {"choice": "no", "nonce": "00000000000000000000000000000002"}, '
         '"a": {"choice": "abstain", "nonce": "00000000000000000000000000000003"}}')
MALFORMED_NONCES = {"short": _ballot("yes", "private-short"),
                    "uppercase": _ballot("abstain", "AB" * 16),
                    "nonhex": _ballot("no", "z" * 32)}


SCENARIOS: list[dict[str, Any]] = [
    {"name": "reveals", "file": json.dumps(HELD, ensure_ascii=False), "ticks": REVEAL_TICKS},
    {"name": "refused_stays", "file": json.dumps({"p-500": _ballot()}),
     "ticks": [(t, _listed(_p("p-500", "reveal")), {"p-500": [s, ""]}) for t, s in ((1, 404), (11, 400), (21, 302), (31, 204), (41, 200))]},
    {"name": "conflict_acknowledgments", "file": json.dumps({"p-409": _ballot()}),
     "ticks": [(t, _listed(_p("p-409", "reveal")), {"p-409": [409, body]}) for t, body in (
         (1, '{"error":"civic_did_frozen"}'),
         (11, '{"error":"already_revealed","error":"already_revealed"}'),
         (21, '{"error":"already_revealed","unexpected":true}'),
         (31, '[{"error":"already_revealed"}]'),
         (41, '{"error":"already_revealed"} trailing'),
         (51, '{ "error": "already_revealed" }'),
         (61, '{"error":"already_revealed"}'),
     )]},
    {"name": "malformed_list_retains", "file": json.dumps({"keep": _ballot(), "ready": _ballot()}),
     "ticks": [(t, listed, {}) for t, listed in (
         (1, _listed(_p("ready", "reveal"), None)),
         (11, _listed(_p("ready", "reveal"), {"status": "reveal"})),
         (21, _listed(_p("ready", "reveal"), _p(7, "open"))),
         (31, _listed(_p("ready", "reveal"), _p("ready", "open"))),
         (41, _listed(_p("ready", "tallied"))),
         (51, [200, '{"proposals":[],"proposals":[{"proposal_id":"ready","status":"reveal"}]}']),
         (61, [200, '{"proposals":[{"proposal_id":"ready","status":"open","status":"reveal"}]}']),
         (71, _listed(_p("ready", "reveal"), _p("keep", "open"))),
         (81, _listed(_p("keep", "reveal"))),
     )]},
    {"name": "name_twice", "file": TWICE, "ticks": [(1, _listed(_p("a", "reveal"), _p("b", "open")), {}), (11, _listed(_p("b", "reveal")), {})]},
    {"name": "malformed_held_nonces", "file": json.dumps({**MALFORMED_NONCES, "valid": _ballot()}),
     "ticks": [(1, _listed(*(_p(pid, "reveal") for pid in [*MALFORMED_NONCES, "valid"])), {}),
               (11, _listed(*(_p(pid, "reveal") for pid in MALFORMED_NONCES)), {})]},
    {"name": "no_file", "file": None, "ticks": NOTHING_TICKS},
    {"name": "damaged_file", "file": "{not json", "ticks": NOTHING_TICKS},
    {"name": "not_an_object", "file": "[1, 2]", "ticks": NOTHING_TICKS},
]


class _World(_MindWorld):
    """The mind's stand-in Grid, plus the proposals list and the reveal route."""

    by_id: dict[str, list[Any]] = {}
    listed: list[Any] = [200, "{}"]

    async def _grid(self, request: web.Request) -> web.Response:
        if request.path.startswith(PROPOSALS):
            if not request.headers.get("Authorization", "").startswith("Bearer "):
                self.unsigned += 1
            if request.method == "POST":
                self.posts.append(f"{request.raw_path} {(await request.read()).decode('utf-8')}")
                pid = request.path[len(PROPOSALS) + 1:-len("/ballots/reveal")]
                status, text = self.by_id.get(pid, OK)
            else:
                self.reads.append(request.path_qs)
                status, text = self.listed
            return web.Response(status=status, body=text.encode(), content_type="application/json")
        return await super()._grid(request)

    async def _model(self, request: web.Request) -> web.Response:
        await request.read()
        return web.Response(status=500, text="")


def _file(data_dir: Path) -> list[Any]:
    path = data_dir / "ballots.json"
    if not path.exists():
        return [None, None]
    return [path.read_text(encoding="utf-8"), stat.S_IMODE(path.stat().st_mode)]


async def _run(spec: dict[str, Any], data_dir: Path) -> dict[str, Any]:
    data_dir.mkdir(parents=True)
    if spec["file"] is not None:
        (data_dir / "ballots.json").write_text(spec["file"], encoding="utf-8")
        (data_dir / "ballots.json").chmod(0o644)
    world = _World({"tags": [_t(500, "")], "model": {}})
    await world.start()
    app = create_brain_app(nous_name="kai", config_data=yaml.safe_load(KAI), data_dir=str(data_dir),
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
        for tick, listed, by_id in spec["ticks"]:
            world.clock = _tick(tick)
            world.listed, world.by_id = listed, by_id
            posts, reads = len(world.posts), len(world.reads)
            await follow_once(client, handler, state, sleep=no_wait)
            await _brain_settle()
            h = compute_pre_deletion_state_hash(handler)
            rows = _rows(data_dir / "nous.db")["memories"]
            at = rows["columns"].index("created_at")
            for r in rows["rows"]:
                if NOW_FORM.fullmatch(r[at]):
                    r[at] = NOW
            steps.append({
                "tick": tick,
                "posts": world.posts[posts:],
                "reads": world.reads[reads:],
                "marker": handler._last_reveal_tick,
                "file": _file(data_dir),
                "state": _mask(json.dumps(handler.get_state()), world.url, set()),
                "hashes": [h["psyche_hash"], h["thymos_hash"], h["telos_hash"], h["memory_stream_hash"]],
                "memories": rows["rows"],
            })
    finally:
        await client.aclose()
        await world.stop()
    assert world.unsigned == 0, "a request without the Nous's token"
    return {"name": spec["name"], "yaml": KAI, "did": handler.did, "civic_did": CIVIC, "file": spec["file"],
            "ticks": [list(t) for t in spec["ticks"]], "steps": steps}


def ticks_grid_reveal_fixture() -> dict[str, Any]:
    quiet = [logging.getLogger(n) for n in ("noesis_brain.rpc.handler", "noesis_brain.llm.router",
                                            "noesis_brain.llm.ollama", "noesis_brain.wire.client",
                                            "noesis_brain.wire.clock_follower", "noesis_brain.governance.state",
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
