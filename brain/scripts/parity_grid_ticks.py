"""Parity fixture for ticks on a Grid (port piece P4, PR 1, P-GRIDTICK): the Python Brain's own
clock follower (``follow_once``) against one scripted server standing in for the Grid, with the
model unreachable. Recorded for every look at the clock: what the Grid answered, the wait the
follower chose, the batches posted to ``/api/v1/brain/actions`` (byte for byte, with the token's
presence), the cycle markers, and after chosen looks the state, hashes, drives and tables.
The Rust Brain replays the same clock answers (``brain-rs/server/tests/grid_tick_parity.rs``).

Not covered here: aisthesis, the conversation, work and peer-inbox cycles (later pull requests);
every other Grid path answers 404, so they do nothing."""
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


async def _run(name: str, spec: dict[str, Any], looks: list[Any], snapshot_at: Any, tmp: Path) -> dict[str, Any]:
    grid = _Grid()
    await grid.start()
    data_dir = tmp / "brain-data"
    model = _closed_port_url()
    app = create_brain_app(nous_name="kai", config_data=yaml.safe_load(KAI), data_dir=str(data_dir), llm_provider="ollama",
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
            before = len(grid.posts)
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
                step: dict[str, Any] = {"look": i, "wait": wait, "posts": posts, "markers": _markers(handler)}
                if snap:
                    step.update(_snapshot(handler, data_dir, given))
                steps.append(step)
    finally:
        await client.aclose()
        await grid.stop()
    assert grid.unsigned == 0, "a request without the Nous's token"
    return {"name": name, "yaml": KAI, "nous_name": "kai", "did": handler.did, "civic_did": CIVIC,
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
    try:
        out = []
        for name, spec, looks, snapshot_at in (
            ("kai_lived_in", lived, LOOKS, lambda i: True),
            ("long_body", fresh, long_looks, lambda i: (i + 1) in LONG_STATES or i >= LONG_TICKS),
        ):
            with tempfile.TemporaryDirectory() as tmp, _env({}):
                out.append(asyncio.run(_run(name, spec, looks, snapshot_at, Path(tmp))))
        return {"now_form": NOW_FORM.pattern, "seed_hex": SEED.hex(), "post_status": {str(k): v for k, v in POST_STATUS.items()},
                "looks": {"kai_lived_in": LOOKS, "long_body": {"consecutive": LONG_TICKS, "then": [1, 2]}},
                "scenarios": out}
    finally:
        for logger in quiet:
            logger.disabled = False
