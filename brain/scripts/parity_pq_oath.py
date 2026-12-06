"""Parity fixture for the Brain key code and the hybrid civic oath (D-PQC-07, post-quantum plan P2
step 4): what the Python Brain computes from an Ed25519 seed and an ML-DSA-44 seed — the key code the
sponsor files, the oath text both keys sign, and the Civic-DID request as it goes on the wire
(captured from its own code with an httpx mock transport), with and without the ML-DSA key. ML-DSA
signatures are hedged (randomised), so the fixture keeps Python's `oath_signature_pq` for the other
side to *verify*, and compares everything else byte for byte (Ed25519 is deterministic). Fixed seed.
So that a fresh recording is byte-identical (test_parity_fixtures), a recorded ML-DSA signature is
kept while it still verifies over the freshly computed text under the same key."""
from __future__ import annotations

import asyncio
import json
import random
from pathlib import Path
from typing import Any

import httpx
from nacl.signing import SigningKey  # type: ignore[import]

from noesis_brain.crypto import suite
from noesis_brain.wire import enrollment
from scripts.parity_pq_token import _kept

SEED = 20261206
DIDS = ["did:noesis:nous:sophia", "did:noesis:hermes", "did:noesis:nous:a-b_c9"]
_RECORDED = Path(__file__).resolve().parent.parent / "parity" / "fixtures" / "pq_oath.json"


def _recorded() -> list[dict[str, Any]]:
    try:
        return list(json.loads(_RECORDED.read_text(encoding="utf-8"))["keys"])
    except (OSError, ValueError, KeyError):
        return []


def _request(did: str, key: SigningKey, pq_key: Any | None) -> dict[str, Any]:
    sent: dict[str, Any] = {}

    def handler(req: httpx.Request) -> httpx.Response:
        sent["path"] = req.url.path
        sent["body"] = req.content.decode("utf-8")
        return httpx.Response(201, json={"civic_did": "did:civic:noesis:x"})

    async def go() -> tuple[str, str | None]:
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
            return await enrollment._request_civic_did_once(client, "https://grid.test", did, key, pq_key)

    assert asyncio.run(go()) == ("issued", "did:civic:noesis:x")
    return sent


def pq_oath_fixture() -> dict[str, Any]:
    r = random.Random(SEED)
    recorded = _recorded()
    keys = []
    for i in range(8):
        ed_seed = bytes(r.getrandbits(8) for _ in range(32))
        pq_seed = bytes(r.getrandbits(8) for _ in range(32))
        key, pq_key = SigningKey(ed_seed), suite.pq_key_from_seed(pq_seed)
        did = DIDS[i % len(DIDS)]
        message = enrollment.oath_v2_message(did, pq_key)
        hybrid = _request(did, key, pq_key)
        new_sig = json.loads(hybrid["body"])["oath_signature_pq"]
        before = recorded[i] if i < len(recorded) else {}
        old_sig = json.loads(before["hybrid"]["body"])["oath_signature_pq"] if before else None
        hybrid["body"] = hybrid["body"].replace(new_sig, _kept(pq_key, message, new_sig, old_sig))
        keys.append({
            "ed_seed": ed_seed.hex(), "pq_seed": pq_seed.hex(), "nous_did": did,
            "key_code": enrollment.public_key_code(key, pq_key),
            "oath_message": message.decode("utf-8"),
            "hybrid": hybrid,
            "ed25519_only": _request(did, key, None),
        })
    return {"filename": enrollment.KEY_CODE_FILENAME, "purpose": enrollment.OATH_V2_PURPOSE, "keys": keys}
