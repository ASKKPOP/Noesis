"""Parity fixture for ticks on a Grid (port piece P4, PR 1, P-GRIDTICK): the Python Brain's own
clock follower (``follow_once``) against one scripted server standing in for the Grid, with the
model unreachable. Recorded for every look at the clock: what the Grid answered, the wait the
follower chose, the batches posted to ``/api/v1/brain/actions`` (byte for byte, with the token's
presence), the cycle markers, and after chosen looks the state, hashes, drives and tables.
The Rust Brain replays the same clock answers (``brain-rs/server/tests/grid_tick_parity.rs``).

The ``world_*`` scenarios add aisthesis: the scripted Grid also answers the parcel and object
feeds (``WORLD``, one pair for every ``SIGHT_EVERY`` looks), and each look records which feeds it
read. In the other scenarios the feeds answer 404, so the Nous sees an empty world.

Not covered here: the conversation, work and peer-inbox cycles (later pull requests); every other
Grid path answers 404, so they do nothing."""
from __future__ import annotations

import asyncio
import hashlib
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

from scripts.parity_local import _env
from scripts.parity_ticks import (KAI, LORE, MEMORIES, NOW_FORM, NOW, TASKS, _closed_port_url, _drives, _fill,
                                  _masked_rows)

CIVIC = "did:civic:genesis:0007"
SEED = bytes(range(32))
CLOCK = "/api/v1/grid/clock"
ACTIONS = "/api/v1/brain/actions"
PARCELS = "/api/v1/civic/parcels"
OBJECTS = "/api/v1/orbital/objects"
#: Looks between two reads of the feeds (``_get_world_sight``).
SIGHT_EVERY = 20


def _feed(key: str, items: Any, status: int = 200) -> list[Any]:
    return [status, json.dumps({key: items}, ensure_ascii=False)]


def _parcels(items: Any, status: int = 200) -> list[Any]:
    return _feed("parcels", items, status)


def _objects(items: Any, status: int = 200) -> list[Any]:
    return _feed("objects", items, status)


_HOME = {"id": "p-001", "zone": "residential", "status": "available", "structure": None}
_SHOP = {"id": "p-002", "zone": "shopping", "status": "owned", "owner": "did:civic:genesis:0001", "structure": "market"}
_CORE = {"object_id": "o-1", "function_type": "solar", "zone": "orbit-1", "status": "active"}
_DOCK = {"id": 2, "kind": "dock", "sector": "north", "status": "building"}
#: Values the feeds may hold that the Python Brain turns into text.
_ODD_PARCELS: list[Any] = [
    7, "a string", None, [1, 2], {}, {"id": None, "zone": None, "status": None},
    {"parcel_id": 12.5, "zone": 3, "status": True, "owner": {"did": "d", "n": [1, 2.0, "x'y"]}, "structure": [False, None]},
    {"id": "dup", "zone": "first"}, {"id": "dup", "zone": "second", "status": "owned"}, {"id": "ünï-π", "zone": "광장 \U0001f30d"},
]
_ODD_OBJECTS: list[Any] = [
    {"name": "beacon"}, {"type": "relay", "kind": None}, {"id": 1e300, "kind": {"a": 1}, "zone": ["z"]}, "not an object",
    {"object_id": True, "id": False, "sector": 0, "status": 1e-7},
]
_MANY = [{"id": f"n-{i:03d}", "zone": "manufacture", "status": "available"} for i in range(20)]
_LONG = [{"id": f"long-{i}", "zone": f"quarter of the {'very ' * 20}long name {i}", "status": "available"} for i in range(6)]

#: (parcels, objects) the Grid serves for looks 1-20, 21-40, ... (a pair of [status, body]).
WORLD: list[list[Any]] = [
    [_parcels([_HOME, _SHOP]), _objects([_CORE])],                      # the first sight: nothing is noticed
    [_parcels([_HOME, _SHOP]), _objects([_CORE])],                      # unchanged
    [_parcels([{**_HOME, "status": "owned"}, _SHOP]), _objects([_CORE])],  # one change (below the memory threshold)
    [_parcels([{**_HOME, "status": "owned"}]), _objects([_CORE, _DOCK])],  # one gone, one new
    [_parcels(_MANY), _objects([{**_CORE, "status": "idle"}])],            # more than twelve changes
    [_parcels(_MANY + _LONG), _objects([])],                               # a memory longer than 300 characters
    [_parcels(_ODD_PARCELS), _objects(_ODD_OBJECTS)],
    [_parcels([_HOME]), [500, ""]],                                        # one feed fails
    [[503, ""], [503, ""]],                                                # both fail: all vanishes
    [_parcels([_HOME, _SHOP]), _objects([_CORE])],                         # and is there again
    [[200, "not json"], [200, "[1]"]],
    [_parcels([_HOME]), _objects([_CORE])],
    [[200, "{}"], _objects("no list")],
    [_parcels([_HOME], 201), _objects([_CORE], 302)],
    [_parcels({"p": 1}), [200, '{"parcels": []}']],
]


def _tick(tick: Any, rate: Any = 30000, status: int = 200) -> list[Any]:
    body: dict[str, Any] = {"tick": tick, "epoch": 0}
    if rate is not None:
        body["tickRateMs"] = rate
    return [status, json.dumps(body)]


def _raw(body: str, status: int = 200) -> list[Any]:
    return [status, body]


# One look each: (clock answer [status, body], the status the Grid answers a post made by this look).
LOOKS: list[list[Any]] = [
    _tick(5), _tick(5), _tick(5, 100), _tick(6, 100), _raw("", 500), _raw("not json"), _raw("[1]"), _raw("{}"),
    _tick(-1), _tick("7"), _tick(7.5), _tick(True), _raw('{"epoch": 1}'), _tick(7, 10_000_000), _tick(8, 0),
    _tick(9, -5), _tick(20, "fast"), _tick(21, True), _tick(40, None), _tick(41, 20_000.5), _tick(42, status=201),
    _tick(43, status=401), _tick(43, status=302), _tick(119), _tick(120), _tick(121), _tick(240), _tick(241),
    # the Grid restarts: back to a lower count
    _tick(3), _tick(3), _tick(4), _tick(123), _tick(124), _tick(0), _tick(1), _tick(2, 4000), _tick(500),
    _tick(501), _tick(502), _tick(620), _tick(1000), _tick(1001), _tick(2), _tick(1003),
]
#: Posts the Grid refuses (by order of arrival): a client error and a server error; neither is retried.
POST_STATUS = {2: 400, 4: 500, 5: 403}

LONG_TICKS = 2400
LONG_STATES = range(400, LONG_TICKS + 1, 400)


async def _brain_settle() -> None:
    """Wait for the Brain's own background tasks only (`parity_ticks._settle` waits for every task,
    and the scripted Grid's keep-alive connections in this loop never end)."""
    for _ in range(5):
        mine = [t for t in asyncio.all_tasks()
                if t is not asyncio.current_task() and "noesis_brain" in getattr(getattr(t.get_coro(), "cr_code", None), "co_filename", "")]
        if not mine:
            return
        await asyncio.gather(*mine, return_exceptions=True)


class _Grid:
    def __init__(self) -> None:
        self.clock: list[Any] = [200, "{}"]
        self.posts: list[str] = []
        self.unsigned = 0
        self.other: set[str] = set()
        self.feeds: dict[str, list[Any]] = {}
        self.reads: list[str] = []
        self.url = ""
        self.runner: web.AppRunner | None = None

    async def _handle(self, request: web.Request) -> web.Response:
        body = await request.read()
        if not request.headers.get("Authorization", "").startswith("Bearer "):
            self.unsigned += 1
        if request.method == "GET" and request.path == CLOCK:
            return web.Response(status=self.clock[0], body=self.clock[1].encode())
        if request.method == "POST" and request.path == ACTIONS:
            self.posts.append(body.decode("utf-8"))
            return web.Response(status=POST_STATUS.get(len(self.posts) - 1, 200), body=b'{"accepted": 1}')
        if request.method == "GET" and request.path in (PARCELS, OBJECTS):
            self.reads.append(request.path)
            if request.path in self.feeds:
                status, text = self.feeds[request.path]
                return web.Response(status=status, body=text.encode(), content_type="application/json")
        self.other.add(f"{request.method} {request.path}")
        return web.Response(status=404, text="not found")

    async def start(self) -> None:
        app = web.Application()
        app.router.add_route("*", "/{tail:.*}", self._handle)
        self.runner = web.AppRunner(app)
        await self.runner.setup()
        site = web.TCPSite(self.runner, "127.0.0.1", 0)
        await site.start()
        self.url = f"http://127.0.0.1:{site._server.sockets[0].getsockname()[1]}"  # type: ignore[union-attr]

    async def stop(self) -> None:
        if self.runner is not None:
            await self.runner.cleanup()


def _snapshot(handler: Any, data_dir: Path, given: set[str]) -> dict[str, Any]:
    safe = handler.did.replace(":", "_")
    return {
        "state": NOW_FORM.sub(NOW, json.dumps(handler.get_state())),
        "hashes": compute_pre_deletion_state_hash(handler),
        **_drives(handler),
        "reminders": [[r.note, r.due_tick] for r in handler._reminders.pending()],
        "nous_db": _masked_rows(data_dir / "nous.db", given),
        "scheduler_db": _masked_rows(data_dir / f"scheduler_{safe}.db", given),
        "synopsis_db": _masked_rows(data_dir / f"synopsis_{safe}.db", given),
    }


def _markers(handler: Any) -> list[int]:
    return [handler._last_synopsis_tick, handler._last_plan_tick, handler._last_decision_tick, handler._last_tool_tick]


async def _run(name: str, spec: dict[str, Any], looks: list[Any], snapshot_at: Any, tmp: Path,
               config: str = KAI, world: list[list[Any]] | None = None) -> dict[str, Any]:
    grid = _Grid()
    await grid.start()
    data_dir = tmp / "brain-data"
    model = _closed_port_url()
    app = create_brain_app(nous_name="kai", config_data=yaml.safe_load(config), data_dir=str(data_dir), llm_provider="ollama",
                           ollama_host=model, small_model_override="qwen3:4b", primary_model_override="qwen3:4b",
                           large_model_override="qwen3:4b")
    handler = app.handler
    _fill(data_dir, handler.did.replace(":", "_"), spec, handler)
    given = {m[6] for m in spec["memories"]}
    tokens = TokenManager(existence_did=handler.did, civic_did=CIVIC, signing_key=SigningKey(SEED))
    with patch("noesis_brain.wire.client.validate_grid_url", lambda u: None):
        client = GridWireClient(grid_url=grid.url, token_manager=tokens, brain_did=handler.did)
    handler._grid_wire_client = client

    async def no_wait(_seconds: float) -> None:
        return None

    state: dict[str, Any] = {}
    steps = []
    everything = hashlib.sha256()
    total = 0
    try:
        for i, answer in enumerate(looks):
            grid.clock = answer
            if world is not None:
                parcels, objects = world[i // SIGHT_EVERY]
                grid.feeds = {PARCELS: parcels, OBJECTS: objects}
            before, read = len(grid.posts), len(grid.reads)
            wait = await follow_once(client, handler, state, sleep=no_wait)
            await _brain_settle()
            posts = grid.posts[before:]
            for p in posts:
                everything.update(p.encode("utf-8") + b"\n")
            total += len(posts)
            snap = snapshot_at(i)
            quiet = all('"action_type":"noop"' in p and p.count('"action_type"') == 1 for p in posts)
            # The long run records only what is not a plain noop batch; the digest covers the rest.
            if name != "long_body" or snap or not quiet:
                step: dict[str, Any] = {"look": i, "wait": wait, "posts": posts, "markers": _markers(handler),
                                        "reads": grid.reads[read:]}
                if snap:
                    step.update(_snapshot(handler, data_dir, given))
                steps.append(step)
    finally:
        await client.aclose()
        await grid.stop()
    assert grid.unsigned == 0, "a request without the Nous's token"
    return {"name": name, "yaml": config, "nous_name": "kai", "did": handler.did, "civic_did": CIVIC,
            "memories": spec["memories"], "tasks": spec["tasks"], "lore": spec["lore"], "steps": steps,
            "posted": total, "posts_sha256": everything.hexdigest()}


def ticks_grid_body_fixture() -> dict[str, Any]:
    quiet = [logging.getLogger(n) for n in ("noesis_brain.rpc.handler", "noesis_brain.llm.router",
                                            "noesis_brain.wire.client", "noesis_brain.wire.clock_follower",
                                            "aiohttp.access")]
    for logger in quiet:
        logger.disabled = True
    lived = {"memories": MEMORIES, "tasks": TASKS, "lore": LORE}
    fresh: dict[str, Any] = {"memories": [], "tasks": [], "lore": []}
    long_looks = [_tick(t) for t in range(1, LONG_TICKS + 1)] + [_tick(1), _tick(2)]
    world_looks = [_tick(t) for t in range(1, len(WORLD) * SIGHT_EVERY + 1)]
    # The state right after each reading, and one look later (the percepts are gone again).
    at_a_reading = lambda i: i % SIGHT_EVERY in (0, 1)  # noqa: E731
    try:
        out = []
        for name, spec, looks, snapshot_at, extra in (
            ("kai_lived_in", lived, LOOKS, lambda i: True, {}),
            ("long_body", fresh, long_looks, lambda i: (i + 1) in LONG_STATES or i >= LONG_TICKS, {}),
            ("world_seen", lived, world_looks, at_a_reading, {"world": WORLD}),
            ("world_floor", fresh, world_looks, at_a_reading,
             {"world": WORLD, "config": KAI + "\naisthesis:\n  salience_floor: 0.5\n"}),
        ):
            with tempfile.TemporaryDirectory() as tmp, _env({}):
                out.append(asyncio.run(_run(name, spec, looks, snapshot_at, Path(tmp), **extra)))
        return {"now_form": NOW_FORM.pattern, "seed_hex": SEED.hex(), "post_status": {str(k): v for k, v in POST_STATUS.items()},
                "looks": {"kai_lived_in": LOOKS, "long_body": {"consecutive": LONG_TICKS, "then": [1, 2]},
                          "world_seen": {"consecutive": len(world_looks), "then": []},
                          "world_floor": {"consecutive": len(world_looks), "then": []}},
                "world": WORLD, "sight_every": SIGHT_EVERY,
                "scenarios": out}
    finally:
        for logger in quiet:
            logger.disabled = False
