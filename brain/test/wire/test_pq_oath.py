"""The Brain key code and the hybrid civic oath (D-PQC-07, post-quantum plan P2 step 4).

Examples, then properties on generated inputs. P-OATHPQ-01 (Brain side): the key code is the
Ed25519 `x`, a dot and the ML-DSA-44 thumbprint, written where the app reads it; the Civic-DID
request carries the Ed25519 oath every Grid checks and, with the ML-DSA key, both signatures over
the oath text for this Nous and that key. A stateful property runs `enroll` against a Grid (an httpx
MockTransport) that gives a generated sequence of answers: every request it sends is the hybrid one
and verifies, and the key code is announced once while the approval is missing. The same ID marks
the TLA+ spec verification/tla/CivicOathPq.tla and the Lean theorems in
verification/lean/Verification/CivicOathPq.lean.

Seed: set PBT_SEED to repeat a run; it is printed either way. Cases per property: PBT_CASES (1000).
"""
from __future__ import annotations

import asyncio
import base64
import json
import logging
import os
import random
import re
import tempfile
from typing import Any

import httpx
import pytest
from cryptography.exceptions import InvalidSignature
from hypothesis import HealthCheck, given, seed, settings
from hypothesis import strategies as st
from nacl.signing import SigningKey  # type: ignore[import]

from noesis_brain.crypto import suite
from noesis_brain.wire import enrollment

SEED = int(os.environ.get("PBT_SEED") or random.SystemRandom().randrange(2**32))
CASES = int(os.environ.get("PBT_CASES") or 1000)
SETTINGS = settings(max_examples=CASES, deadline=None,
                    suppress_health_check=[HealthCheck.too_slow, HealthCheck.function_scoped_fixture])
print(f"[test_pq_oath] PBT_SEED={SEED} PBT_CASES={CASES}")

KEY_CODE_RE = re.compile(r"^([A-Za-z0-9_-]{43})\.([A-Za-z0-9_-]{43})$")  # the Grid's parseBrainKeyCode
seeds = st.binary(min_size=32, max_size=32)
names = st.from_regex(r"[a-z0-9_-]{1,24}", fullmatch=True)


def _unb64(s: str) -> bytes:
    return base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))


def _pq_ok(pq_key: Any, data: bytes, sig: bytes) -> bool:
    try:
        pq_key.public_key().verify(sig, data)
        return True
    except InvalidSignature:
        return False


def _ed_ok(key: SigningKey, data: bytes, sig: bytes) -> bool:
    try:
        key.verify_key.verify(data, sig)
        return True
    except Exception:
        return False


def _hybrid_ok(body: dict[str, Any], did: str, key: SigningKey, pq_key: Any) -> bool:
    message = enrollment.oath_v2_message(did, pq_key)
    return (body["existence_did"] == did
            and body["civic_oath"] == enrollment.NOUS_CIVIC_OATH
            and body["existence_public_key_jwk"] == enrollment.public_jwk(key)
            and body["pq_public_key_jwk"] == suite.pq_public_jwk(pq_key)
            and _ed_ok(key, message, _unb64(body["oath_signature"]))
            and _pq_ok(pq_key, message, _unb64(body["oath_signature_pq"])))


# ── examples ──────────────────────────────────────────────────────────────────────────────


def test_key_code_is_x_dot_thumbprint() -> None:
    key, pq_key = SigningKey(bytes(32)), suite.pq_key_from_seed(bytes([7]) * 32)
    code = enrollment.public_key_code(key, pq_key)
    assert len(code) == 87 and KEY_CODE_RE.match(code)
    assert code == f"{enrollment.public_key_x(key)}.{suite.pq_kid(pq_key)}"


def test_oath_text_is_compact_json_in_order() -> None:
    pq_key = suite.pq_key_from_seed(bytes([7]) * 32)
    text = enrollment.oath_v2_message("did:noesis:nous:a", pq_key).decode()
    assert text.startswith('{"purpose":"noesis-civic-oath-v2","existence_did":"did:noesis:nous:a","civic_oath":')
    assert list(json.loads(text)) == ["purpose", "existence_did", "civic_oath", "pq_public_key_jwk"]
    assert list(json.loads(text)["pq_public_key_jwk"]) == ["kty", "alg", "pub"]
    assert " " not in text.replace(enrollment.NOUS_CIVIC_OATH, "")


def test_without_pq_key_the_request_is_the_ed25519_oath_alone() -> None:
    body = enrollment.civic_did_request_body("did:noesis:nous:a", SigningKey(bytes(32)), None)
    assert set(body) == {"existence_did", "civic_oath", "existence_public_key_jwk", "existence_key_signature"}


def test_write_key_code_writes_once_and_keeps_it(tmp_path: Any) -> None:
    key, pq_key = SigningKey(bytes(32)), suite.pq_key_from_seed(bytes([7]) * 32)
    code = enrollment.write_key_code(str(tmp_path), key, pq_key)
    path = tmp_path / enrollment.KEY_CODE_FILENAME
    assert path.read_text() == code + "\n"
    mtime = path.stat().st_mtime_ns
    assert enrollment.write_key_code(str(tmp_path), key, pq_key) == code
    assert path.stat().st_mtime_ns == mtime, "an unchanged key code is not rewritten"
    other = suite.pq_key_from_seed(bytes([8]) * 32)
    assert enrollment.write_key_code(str(tmp_path), key, other) != code
    assert path.read_text().strip() == enrollment.public_key_code(key, other)


# ── properties ────────────────────────────────────────────────────────────────────────────


@seed(SEED)
@SETTINGS
@given(ed_seed=seeds, pq_seed=seeds, name=names, flip=st.integers(0, 31))
def test_p_oathpq_01_key_code_and_request(ed_seed: bytes, pq_seed: bytes, name: str, flip: int) -> None:
    key, pq_key = SigningKey(ed_seed), suite.pq_key_from_seed(pq_seed)
    did = f"did:noesis:nous:{name}"
    code = enrollment.public_key_code(key, pq_key)
    m = KEY_CODE_RE.match(code)
    assert m and m.group(1) == enrollment.public_key_x(key) and m.group(2) == suite.pq_kid(pq_key)

    body = enrollment.civic_did_request_body(did, key, pq_key)
    assert _hybrid_ok(body, did, key, pq_key)
    # The v1 Ed25519 oath stays, so a Grid before D-PQC-07 still issues.
    head, payload, sig = body["existence_key_signature"].split(".")
    assert _unb64(payload) == enrollment.NOUS_CIVIC_OATH.encode()
    assert json.loads(_unb64(head))["alg"] == "EdDSA" and json.loads(_unb64(head))["kid"] == suite.kid(key)
    assert _ed_ok(key, f"{head}.{payload}".encode(), _unb64(sig))
    # Both signatures cover this Nous and this ML-DSA key only.
    other = enrollment.oath_v2_message(did + "x", pq_key)
    assert not _ed_ok(key, other, _unb64(body["oath_signature"]))
    assert not _pq_ok(pq_key, other, _unb64(body["oath_signature_pq"]))
    pq2 = suite.pq_key_from_seed(bytes(b ^ (1 if i == flip else 0) for i, b in enumerate(pq_seed)))
    assert enrollment.public_key_code(key, pq2) != code
    assert not _pq_ok(pq2, enrollment.oath_v2_message(did, pq_key), _unb64(body["oath_signature_pq"]))
    assert not _hybrid_ok(body, did, key, pq2)


answers = st.lists(st.sampled_from(["approval", "busy", "down"]), max_size=6)


@seed(SEED)
@SETTINGS
@given(ed_seed=seeds, pq_seed=seeds, waits=answers, use_pq=st.booleans())
def test_p_oathpq_01_enroll_sends_the_hybrid_oath_every_time(
    ed_seed: bytes, pq_seed: bytes, waits: list[str], use_pq: bool, caplog: pytest.LogCaptureFixture,
) -> None:
    key, pq_key = SigningKey(ed_seed), suite.pq_key_from_seed(pq_seed)
    did = "did:noesis:nous:oath-pbt"
    queue = list(waits)
    sent: list[dict[str, Any]] = []

    def handler(req: httpx.Request) -> httpx.Response:
        body = json.loads(req.content)
        if req.url.path.endswith("/registry/civic-did/request"):
            sent.append(body)
            step = queue.pop(0) if queue else "issue"
            if step == "approval":
                return httpx.Response(403, json={"error": "portal_approval_required"})
            if step == "busy":
                return httpx.Response(503, json={"error": "busy"})
            if step == "down":
                raise httpx.ConnectError("down", request=req)
            return httpx.Response(201, json={"civic_did": "did:civic:noesis:pbt"})
        assert req.url.path.endswith("/brain/token/register")
        return httpx.Response(200, json={"ok": True})

    async def go(data_dir: str) -> str:
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
            return await enrollment.enroll(grid_url="https://grid.test", nous_did=did, data_dir=data_dir, key=key,
                                           pq_key=pq_key if use_pq else None, client=client, poll_seconds=0)

    caplog.clear()
    with tempfile.TemporaryDirectory() as d, caplog.at_level(logging.WARNING, logger=enrollment.log.name):
        assert asyncio.run(go(d)) == "did:civic:noesis:pbt"
    assert len(sent) == len(waits) + 1
    for body in sent:
        if use_pq:
            assert _hybrid_ok(body, did, key, pq_key)
        else:
            assert "oath_signature_pq" not in body and "pq_public_key_jwk" not in body
    told = [r.getMessage() for r in caplog.records if "Register a Nous" in r.getMessage()]
    assert len(told) == (1 if "approval" in waits else 0), "the key code is announced once"
    want = enrollment.public_key_code(key, pq_key) if use_pq else enrollment.public_key_x(key)
    assert all(want in t for t in told)
