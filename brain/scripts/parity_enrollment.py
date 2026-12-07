"""Parity fixture for enrolment (port piece P2, D-V3-39): what the Python Brain sends and signs,
recorded from its own code — the Civic-DID request and the token registration as they go on the
wire (captured with an httpx mock transport), the bearer JWT at a fixed clock, rotation, and how each
Grid answer is classified. Ed25519 is deterministic, so every signature is exact. Fixed seed."""
from __future__ import annotations

import asyncio
import json
import random
from typing import Any
from unittest.mock import patch

import httpx
from nacl.signing import SigningKey  # type: ignore[import]

from noesis_brain.wire import enrollment
from noesis_brain.wire.token_manager import TokenManager

SEED = 20261204
DIDS = ["did:noesis:nous:june", "did:noesis:sophia", "did:noesis:nous:a-b_c9"]
CIVICS = ["did:civic:noesis:abc123", "did:civic:genesis:0001"]


def _capture(coro_fn: Any, status: int, body: Any) -> tuple[Any, dict[str, Any]]:
    sent: dict[str, Any] = {}

    def handler(req: httpx.Request) -> httpx.Response:
        sent["path"] = req.url.path
        sent["body"] = req.content.decode("utf-8")
        return httpx.Response(status, json=body)

    async def go() -> Any:
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
            return await coro_fn(client)

    return asyncio.run(go()), sent


def enrollment_fixture() -> dict[str, Any]:
    r = random.Random(SEED)
    keys = []
    for i in range(12):
        seed = bytes(r.getrandbits(8) for _ in range(32))
        key = SigningKey(seed)
        did, civic, now = DIDS[i % len(DIDS)], CIVICS[i % len(CIVICS)], 1_790_000_000 + r.randrange(10**7)
        _, request = _capture(lambda c: enrollment._request_civic_did_once(c, "https://grid.test", did, key),
                              201, {"civic_did": civic})
        with patch("noesis_brain.wire.enrollment.time.time", return_value=float(now)):
            _, register = _capture(lambda c: enrollment._register_token(c, "https://grid.test", did, civic, key), 200, {})
        tm = TokenManager(existence_did=did, civic_did=civic, signing_key=key, clock=lambda now=now: float(now))
        rec = tm.create()
        keys.append({
            "seed": seed.hex(), "nous_did": did, "civic_did": civic, "now": now,
            "public_key_x": enrollment.public_key_x(key),
            "civic_request": {"path": request["path"], "body": request["body"]},
            "token_register": {"path": register["path"], "body": register["body"]},
            "bearer": {"token": rec.token, "expires_at": rec.expires_at},
        })
    rotate = []
    for _ in range(60):
        exp = 1_790_000_000 + r.randrange(10**6)
        now = exp + r.randrange(-7200, 7200)
        rotate.append({"expires_at": exp, "now": now,
                       "rotate": TokenManager._should_rotate(None, type("R", (), {"expires_at": exp})(), now)})  # type: ignore[arg-type]
    bodies = [{}, {"civic_did": "did:civic:x"}, {"error": "portal_approval_required"}, {"error": "nope"},
              {"error": 5}, {"error": None}, {"error": [1, 2]}, {"civic_did": 7}, {"error": True},
              {"civic_did": "did:civic:x", "error": "portal_approval_required"}]
    classify = [{"status": s, "body": b, "outcome": list(enrollment.classify(s, b))}
                for s in (200, 201, 400, 401, 403, 404, 409, 429, 500, 503, 599, 600) for b in bodies]
    reads = [{"text": t, "object": enrollment._json(httpx.Response(400, content=t.encode()))}
             for t in ["", "{}", "<html>502</html>", "[1]", '{"error": "x"}', "null", '"s"', "{"]]
    return {"keys": keys, "rotate": rotate, "classify": classify, "reads": reads}
