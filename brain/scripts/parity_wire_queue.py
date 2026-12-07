"""Parity fixture for the Brain's offline action queue (port piece P4, PR 9; P-WIREQ-01..05): the idempotency
key, the SQLite queue (FIFO, 10,000-row cap that evicts the oldest, kept across a restart) and the post that
keeps a batch the Grid did not take (`GridWireClient.post_actions`, `_enqueue_all`, `_maybe_replay`).
The Rust Brain replays it (`brain-rs/server/tests/wire_queue_parity.rs`).

Generated with a fixed seed. Every JSON value travels as JSON text so nothing is rounded on the way in;
bodies are recorded as canonical JSON (sorted keys, no spaces)."""
from __future__ import annotations

import asyncio
import json
import random
import tempfile
from pathlib import Path
from typing import Any

import httpx

from noesis_brain.wire import queue as qmod
from noesis_brain.wire.client import GridWireClient
from noesis_brain.wire.queue import WireQueue, derive_idempotency_key

DID = "did:noesis:nous:alpha"


def canon(value: Any) -> str:
    return json.dumps(value, sort_keys=True, separators=(",", ":"))


class _Resp:
    def __init__(self, status: int) -> None:
        self.status_code = status
        self.text = f"status {status}"


class _Token:
    def get_valid_token(self) -> str:
        return "t"


class _Gen:
    def __init__(self, seed: str) -> None:
        self.rng = random.Random(seed)
        self.n = 0

    def action(self) -> dict[str, Any]:
        self.n += 1
        r = self.rng
        pick = r.choice
        base: dict[str, Any] = {"action_type": pick(["speak", "move", "trade", "vote", "lore", "join_group", "", "ß"])}
        if r.random() < 0.05:
            del base["action_type"]
        extras: dict[str, Any] = {
            "n": self.n,
            "text": pick(["hi", "읽을 곳", "emoji 😀", "a\nb", "q\"uote", "", "tab\t", " "]),
            "amount": pick([0, 1, -5, 2**63, 10**20, 1.5, 2.0, 1e21, 1e-7, True, False, None]),
            "nested": pick([{}, [], {"b": 1, "a": [1, 2, {"z": None}]}, [[], {}], {"k": "ü"}]),
        }
        for k, v in extras.items():
            if r.random() < 0.8:
                base[k] = v
        return base


def _rows(q: WireQueue) -> list[list[Any]]:
    return [[e.row_id, e.idempotency_key, e.tick, e.event_type, canon(e.payload)] for e in q.dequeue_batch(10**6)]


def _key_cases(gen: _Gen) -> list[dict[str, Any]]:
    out = []
    for _ in range(300):
        act = gen.action()
        did = gen.rng.choice([DID, "did:x", "", "a:b", "ü"])
        tick = gen.rng.choice([0, 1, 7, 10**6, 2**40, -1])
        et = gen.rng.choice(["speak", "a:b", "", "ü", "x:1"])
        out.append({
            "did": did, "tick": tick, "event_type": et, "payload": canon(act),
            "key": derive_idempotency_key(brain_did=did, tick=tick, event_type=et, payload=act),
        })
    return out


def _queue_cases(gen: _Gen) -> list[dict[str, Any]]:
    """Operation scripts against one queue at a small capacity. ops: enqueue / dequeue / ack / reopen."""
    cases = []
    for cap in (1, 2, 3, 5, 8):
        for variant in range(4):
            with tempfile.TemporaryDirectory() as d:
                path = Path(d) / "q.db"
                qmod.QUEUE_CAPACITY = cap
                q = WireQueue(path)
                ops: list[dict[str, Any]] = []
                trace: list[Any] = []
                pool: list[dict[str, Any]] = []
                for _ in range(40):
                    roll = gen.rng.random()
                    if roll < 0.55:
                        if pool and gen.rng.random() < 0.25:
                            act = gen.rng.choice(pool)  # a duplicate of an event already seen
                        else:
                            act = gen.action()
                            pool.append(act)
                        et = str(act.get("action_type", "unknown"))
                        tick = gen.rng.randint(0, 3)
                        key = q.enqueue(brain_did=DID, tick=tick, event_type=et, payload=act)
                        ops.append({"op": "enqueue", "tick": tick, "event_type": et, "payload": canon(act)})
                        trace.append(key)
                    elif roll < 0.7:
                        n = gen.rng.randint(1, 4)
                        batch = q.dequeue_batch(n)
                        ops.append({"op": "dequeue", "n": n})
                        trace.append([[e.row_id, e.idempotency_key] for e in batch])
                    elif roll < 0.85:
                        batch = q.dequeue_batch(gen.rng.randint(1, 3))
                        ids = [e.row_id for e in batch] + ([999999] if gen.rng.random() < 0.2 else [])
                        q.mark_acked(ids)
                        ops.append({"op": "ack", "row_ids": ids})
                        trace.append(None)
                    elif roll < 0.92:
                        q.close()
                        q = WireQueue(path)
                        ops.append({"op": "reopen"})
                        trace.append(None)
                    else:
                        ops.append({"op": "size"})
                        trace.append(q.size())
                cases.append({"cap": cap, "ops": ops, "trace": trace, "rows": _rows(q), "size": q.size()})
                q.close()
    qmod.QUEUE_CAPACITY = 10_000
    return cases


def _cap_case() -> dict[str, Any]:
    """At the real cap: 10,005 distinct events leave the last 10,000, the oldest five gone."""
    with tempfile.TemporaryDirectory() as d:
        q = WireQueue(Path(d) / "q.db")
        for i in range(10_005):
            q.enqueue(brain_did=DID, tick=i, event_type="speak", payload={"i": i})
        rows = q.dequeue_batch(10**6)
        out = {"count": 10_005, "size": q.size(), "first_tick": rows[0].tick, "last_tick": rows[-1].tick,
               "first_row_id": rows[0].row_id, "last_row_id": rows[-1].row_id}
        q.close()
        return out


async def _run_client(steps_in: list[dict[str, Any]], gen: _Gen, batch_size: int) -> dict[str, Any]:
    with tempfile.TemporaryDirectory() as d:
        path = Path(d) / "q.db"
        calls: list[dict[str, Any]] = []
        script: dict[str, list[Any]] = {"actions": [], "batch": []}

        def build() -> tuple[GridWireClient, WireQueue]:
            q = WireQueue(path)
            c = GridWireClient(grid_url="https://grid.example", token_manager=_Token(), brain_did=DID, queue=q,
                               replay_batch_size=batch_size)

            async def do_post(actions: Any, tick: int) -> Any:
                calls.append({"path": "/api/v1/brain/actions", "body": canon({"tick": tick, "actions": actions})})
                reply = script["actions"].pop(0) if script["actions"] else 200
                if reply == "transport":
                    raise httpx.ConnectError("down")
                return _Resp(reply)

            class _Http:
                async def post(self, url: str, json: Any = None, headers: Any = None) -> Any:  # noqa: A002
                    calls.append({"path": url.replace("https://grid.example", ""), "body": canon(json)})
                    reply = script["batch"].pop(0) if script["batch"] else 200
                    if reply == "transport":
                        raise httpx.ConnectError("down")
                    return _Resp(reply)

            async def get_client() -> Any:
                return _Http()

            c._do_post_actions = do_post  # type: ignore[method-assign]
            c._get_client = get_client  # type: ignore[method-assign]
            return c, q

        client, q = build()
        steps = []
        for s in steps_in:
            if s["op"] == "restart":
                q.close()
                client, q = build()
                steps.append({"op": "restart", "calls": [], "rows": _rows(q)})
                continue
            actions = [gen.action() for _ in range(s["n"])]
            script["actions"] = [s["reply"]]
            script["batch"] = list(s.get("batch", []))
            before = len(calls)
            await client.post_actions(actions, s["tick"])
            steps.append({
                "op": "post", "tick": s["tick"], "actions": canon(actions), "reply": s["reply"], "batch": s.get("batch", []),
                "calls": calls[before:], "rows": _rows(q), "size": q.size(),
            })
        q.close()
        return {"batch_size": batch_size, "steps": steps}


def _client_cases(gen: _Gen) -> list[dict[str, Any]]:
    replies = [200, 201, 400, 401, 404, 429, 500, 502, 503, "transport"]
    cases = []
    hand = [
        [{"op": "post", "tick": 1, "n": 2, "reply": 503}, {"op": "post", "tick": 2, "n": 1, "reply": 200}],
        [{"op": "post", "tick": 1, "n": 2, "reply": "transport"}, {"op": "restart"},
         {"op": "post", "tick": 2, "n": 1, "reply": 200}],
        [{"op": "post", "tick": 1, "n": 3, "reply": 400}, {"op": "post", "tick": 2, "n": 1, "reply": 200}],
        [{"op": "post", "tick": 1, "n": 3, "reply": 500}, {"op": "post", "tick": 2, "n": 4, "reply": 200, "batch": [503]},
         {"op": "post", "tick": 3, "n": 0, "reply": 200}, {"op": "post", "tick": 4, "n": 1, "reply": 200}],
        [{"op": "post", "tick": 1, "n": 5, "reply": 500}, {"op": "post", "tick": 2, "n": 1, "reply": 200, "batch": [200, "transport"]}],
        [{"op": "post", "tick": 1, "n": 5, "reply": 500}, {"op": "post", "tick": 2, "n": 1, "reply": 200, "batch": [400]}],
    ]
    for steps in hand:
        for bs in (2, 100):
            cases.append(asyncio.run(_run_client(steps, gen, bs)))
    for _ in range(40):
        steps = []
        for t in range(gen.rng.randint(3, 9)):
            if gen.rng.random() < 0.1:
                steps.append({"op": "restart"})
            steps.append({"op": "post", "tick": t, "n": gen.rng.randint(0, 4), "reply": gen.rng.choice(replies),
                          "batch": [gen.rng.choice(replies) for _ in range(gen.rng.randint(0, 3))]})
        cases.append(asyncio.run(_run_client(steps, gen, gen.rng.choice((1, 2, 3, 100)))))
    return cases


def wire_queue_fixture() -> dict[str, Any]:
    gen = _Gen("wire-queue-1")
    return {
        "keys": _key_cases(gen),
        "queues": _queue_cases(gen),
        "cap": _cap_case(),
        "clients": _client_cases(gen),
    }
