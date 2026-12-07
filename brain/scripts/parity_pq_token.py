"""Parity fixture for the ML-DSA-44 bearer-token key (D-PQC-06, post-quantum plan P2 step 3b):
what the Python Brain computes from a token-key seed — the JWK, the kid, the bind text and request
(captured from its own code with an httpx mock transport) and the bearer JWT at a fixed clock — and
how each Grid answer to register-pq is classified. ML-DSA signatures are hedged (randomised), so the
fixture keeps Python's signatures for the other side to *verify*, and compares everything else byte
for byte. Fixed seed. So that a fresh recording is byte-identical (test_parity_fixtures), a recorded
ML-DSA signature is kept while it still verifies over the freshly computed bytes under the same key;
when those bytes change, it no longer verifies and the new signature is written."""
from __future__ import annotations

import asyncio
import base64
import json
import random
from pathlib import Path
from typing import Any
from unittest.mock import patch

import httpx
from cryptography.exceptions import InvalidSignature
from nacl.signing import SigningKey  # type: ignore[import]

from noesis_brain.crypto import suite
from noesis_brain.wire import enrollment
from noesis_brain.wire.token_manager import TokenManager

SEED = 20261205
DIDS = ["did:noesis:nous:sophia", "did:noesis:hermes", "did:noesis:nous:a-b_c9"]
CIVICS = ["did:civic:noesis:abc123", "did:civic:noesis:genesis-0001"]
_RECORDED = Path(__file__).resolve().parent.parent / "parity" / "fixtures" / "pq_token.json"


def _unb64(s: str) -> bytes:
    return base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))


def _kept(pq_key: Any, data: bytes, new: str, old: str | None) -> str:
    """The recorded signature when it still verifies over `data`, else the new one."""
    if old is None:
        return new
    try:
        pq_key.public_key().verify(_unb64(old), data)
        return old
    except (InvalidSignature, ValueError):
        return new


def _recorded() -> list[dict[str, Any]]:
    try:
        return list(json.loads(_RECORDED.read_text(encoding="utf-8"))["keys"])
    except (OSError, ValueError, KeyError):
        return []


def _bind(did: str, key: SigningKey, pq_key: Any, now: int) -> dict[str, Any]:
    sent: dict[str, Any] = {}

    def handler(req: httpx.Request) -> httpx.Response:
        sent["path"] = req.url.path
        sent["body"] = req.content.decode("utf-8")
        return httpx.Response(200, json={"ok": True})

    async def go() -> bool:
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
            return await enrollment.bind_pq_key(grid_url="https://grid.test", nous_did=did, key=key,
                                                pq_key=pq_key, client=client, poll_seconds=0)

    with patch("noesis_brain.wire.enrollment.time.time", return_value=float(now)):
        assert asyncio.run(go()) is True
    return sent


def pq_token_fixture() -> dict[str, Any]:
    r = random.Random(SEED)
    recorded = _recorded()
    keys = []
    for i in range(8):
        ed_seed = bytes(r.getrandbits(8) for _ in range(32))
        pq_seed = bytes(r.getrandbits(8) for _ in range(32))
        key, pq_key = SigningKey(ed_seed), suite.pq_key_from_seed(pq_seed)
        did, civic, now = DIDS[i % len(DIDS)], CIVICS[i % len(CIVICS)], 1_790_000_000 + r.randrange(10**7)
        bind = _bind(did, key, pq_key, now)
        tm = TokenManager(existence_did=did, civic_did=civic, signing_key=key, clock=lambda now=now: float(now), pq_key=pq_key)
        rec = tm.create()
        before = recorded[i] if i < len(recorded) else {}
        message = enrollment.pq_bind_message(did, pq_key, now)
        new_sig = json.loads(bind["body"])["signature_pq"]
        old_sig = json.loads(before["bind"]["body"])["signature_pq"] if before else None
        bind["body"] = bind["body"].replace(new_sig, _kept(pq_key, message, new_sig, old_sig))
        head, new_tsig = rec.token.rsplit(".", 1)
        old_tsig = before["bearer"]["token"].rsplit(".", 1)[1] if before else None
        token = f"{head}.{_kept(pq_key, head.encode('ascii'), new_tsig, old_tsig)}"
        keys.append({
            "ed_seed": ed_seed.hex(), "pq_seed": pq_seed.hex(), "nous_did": did, "civic_did": civic, "now": now,
            "pq_jwk": suite.pq_public_jwk(pq_key), "pq_kid": suite.pq_kid(pq_key),
            "bind_message": message.decode("utf-8"),
            "bind": {"path": bind["path"], "body": bind["body"]},
            "bearer": {"token": token, "expires_at": rec.expires_at},
        })
    bodies = [{}, {"error": "pq_key_already_bound"}, {"error": "brain_revoked"}, {"error": 5}, {"error": None},
              {"error": [1, "a"]}, {"error": True}, {"error": {"k": "v"}}, {"ok": True},
              {"error": "did_required"}, {"error": "did_required_x"}]
    classify = [{"status": s, "body": b, "outcome": list(enrollment.classify_pq_bind(s, b))}
                for s in (200, 201, 400, 401, 403, 404, 409, 429, 500, 503, 599, 600) for b in bodies]
    return {"keys": keys, "classify": classify}
