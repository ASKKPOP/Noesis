"""The Brain's ML-DSA-44 bearer-token key (D-PQC-06, post-quantum plan P2 step 3b).

Examples, then properties (P-BRAINPQ-03, Brain side) on generated inputs: how a Grid answer to
register-pq is read, what `bind_pq_key` does over a generated sequence of answers (an httpx
MockTransport plays the Grid), and that every request and token it makes verifies under its keys.
The same ID marks the TLA+ spec verification/tla/BrainPqKey.tla and the Lean theorems in
verification/lean/Verification/BrainPqKey.lean.

Seed: set PBT_SEED to repeat a run; it is printed either way. Cases per property: PBT_CASES (1000).
"""
from __future__ import annotations

import asyncio
import base64
import json
import os
import random
import stat
from typing import Any

import httpx
import pytest
from cryptography.exceptions import InvalidSignature
from hypothesis import HealthCheck, given, seed, settings
from hypothesis import strategies as st
from nacl.signing import SigningKey  # type: ignore[import]

from noesis_brain.crypto import suite
from noesis_brain.wire import enrollment
from noesis_brain.wire.token_manager import TOKEN_TTL_SECONDS, TokenManager

SEED = int(os.environ.get("PBT_SEED") or random.SystemRandom().randrange(2**32))
CASES = int(os.environ.get("PBT_CASES") or 1000)
SETTINGS = settings(max_examples=CASES, deadline=None, suppress_health_check=[HealthCheck.too_slow])
print(f"[test_pq_token] PBT_SEED={SEED} PBT_CASES={CASES}")

DID = "did:noesis:nous:pq-test"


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


def _run_bind(key: SigningKey, pq_key: Any, answers: list[tuple[int, dict[str, Any]]]) -> tuple[Any, list[dict[str, Any]]]:
    """bind_pq_key against a Grid that gives `answers` in order (a transport error for status 0)."""
    sent: list[dict[str, Any]] = []
    queue = list(answers)

    def handler(req: httpx.Request) -> httpx.Response:
        sent.append({"path": req.url.path, "body": json.loads(req.content)})
        status, body = queue.pop(0)
        if status == 0:
            raise httpx.ConnectError("down", request=req)
        return httpx.Response(status, json=body)

    async def go() -> Any:
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
            try:
                return await enrollment.bind_pq_key(grid_url="https://grid.test", nous_did=DID, key=key,
                                                    pq_key=pq_key, client=client, poll_seconds=0)
            except enrollment.EnrollmentError as e:
                return e

    return asyncio.run(go()), sent


# ── examples ────────────────────────────────────────────────────────────────────────────────


def test_key_file_is_created_once_mode_0600_and_reused(tmp_path: Any) -> None:
    k1 = enrollment.load_or_create_pq_key(str(tmp_path))
    path = tmp_path / enrollment.PQ_KEY_FILENAME
    assert stat.S_IMODE(path.stat().st_mode) == 0o600
    assert len(path.read_bytes()) == suite.PQ_SEED_BYTES
    k2 = enrollment.load_or_create_pq_key(str(tmp_path))
    assert suite.pq_public_jwk(k1) == suite.pq_public_jwk(k2)


def test_seed_must_be_32_bytes() -> None:
    for n in (0, 31, 33, 64):
        with pytest.raises(ValueError):
            suite.pq_key_from_seed(b"\x01" * n)


def test_seed_07_gives_the_key_every_language_computes() -> None:
    k = suite.pq_key_from_seed(b"\x07" * 32)
    jwk = suite.pq_public_jwk(k)
    assert list(jwk) == ["kty", "alg", "pub"]
    assert jwk["pub"].startswith("IkxhkiByDho") and len(_unb64(jwk["pub"])) == 1312
    assert suite.pq_kid(k) == "4b-E9MDN0qzwahAwy49_ytc9fhFQfIvbHr_5m20Da5Q"
    assert suite.suite_of_jwk(jwk) == suite.TOKEN_PQ_SUITE


def test_classify_table() -> None:
    c = enrollment.classify_pq_bind
    assert c(200, {}) == ("bound", None)
    assert c(404, {"error": "not_found"}) == ("legacy", None)
    assert c(429, {}) == ("wait", "grid_busy_http_429")
    assert c(503, {}) == ("wait", "grid_busy_http_503")
    assert c(409, {"error": "pq_key_already_bound"}) == ("refused", "http_409 pq_key_already_bound")
    assert c(403, {"error": "brain_revoked"}) == ("refused", "http_403 brain_revoked")
    assert c(401, {}) == ("refused", "http_401 None")
    # an old Grid meets the unknown route with its DID gate: 401 did_required means "no such route"
    assert c(401, {"error": "did_required"}) == ("legacy", None)
    assert c(401, {"error": "did_required_x"}) == ("refused", "http_401 did_required_x")
    assert c(403, {"error": "did_required"}) == ("refused", "http_403 did_required")
    assert c(401, {"error": ["did_required"]}) == ("refused", "http_401 ['did_required']")


def test_bind_outcomes() -> None:
    key, pq_key = SigningKey.generate(), suite.pq_key_from_seed(os.urandom(32))
    assert _run_bind(key, pq_key, [(200, {"ok": True})])[0] is True
    assert _run_bind(key, pq_key, [(404, {})])[0] is False
    assert _run_bind(key, pq_key, [(401, {"error": "did_required"})])[0] is False
    assert _run_bind(key, pq_key, [(503, {}), (0, {}), (429, {}), (200, {})])[0] is True
    err, sent = _run_bind(key, pq_key, [(409, {"error": "pq_key_already_bound"})])
    assert isinstance(err, enrollment.EnrollmentError) and "pq_key_already_bound" in str(err)
    assert sent[0]["path"] == "/api/v1/brain/token/register-pq"


def test_token_manager_signs_with_the_pq_key_once_bound() -> None:
    key, pq_key = SigningKey.generate(), suite.pq_key_from_seed(os.urandom(32))
    ed = TokenManager(existence_did=DID, civic_did="did:civic:noesis:x", signing_key=key, clock=lambda: 1_800_000_000.0)
    pq = TokenManager(existence_did=DID, civic_did="did:civic:noesis:x", signing_key=key, clock=lambda: 1_800_000_000.0, pq_key=pq_key)
    assert json.loads(_unb64(ed.create().token.split(".")[0]))["alg"] == "EdDSA"
    h, p, s = pq.create().token.split(".")
    assert json.loads(_unb64(h)) == {"alg": "ML-DSA-44", "kid": suite.pq_kid(pq_key), "typ": "JWT"}
    assert _pq_ok(pq_key, f"{h}.{p}".encode(), _unb64(s))


# ── properties ──────────────────────────────────────────────────────────────────────────────

json_values = st.recursive(st.none() | st.booleans() | st.integers() | st.text(max_size=8),
                           lambda c: st.lists(c, max_size=3) | st.dictionaries(st.text(max_size=5), c, max_size=3),
                           max_leaves=6)
bodies = st.dictionaries(st.sampled_from(["error", "ok", "x"]),
                         st.one_of(json_values, st.sampled_from(["did_required", "did_required_x"])), max_size=3)


@seed(SEED)
@SETTINGS
@given(st.integers(min_value=100, max_value=699), bodies)
def test_p_brainpq_03_an_answer_is_read_one_way(status: int, body: dict[str, Any]) -> None:
    """Only 200 binds; only 404 and 401 did_required keep Ed25519; 429 and 5xx wait; everything else is refused."""
    outcome, detail = enrollment.classify_pq_bind(status, body)
    no_route = status == 404 or (status == 401 and body.get("error") == "did_required")
    want = ("bound" if status == 200 else "legacy" if no_route
            else "wait" if status == 429 or 500 <= status <= 599 else "refused")
    assert outcome == want
    assert (detail is None) == (outcome in ("bound", "legacy"))
    if outcome == "refused":
        assert detail == f"http_{status} {body.get('error')}"


answers = st.lists(st.sampled_from([0, 200, 400, 401, 403, 404, 409, 429, 500, 502, 503]), min_size=1, max_size=5)
seeds = st.binary(min_size=32, max_size=32)


@seed(SEED)
@SETTINGS
@given(seeds, seeds, answers)
def test_p_brainpq_03_bind_stops_at_the_first_answer_that_settles_it(ed_seed: bytes, pq_seed: bytes, statuses: list[int]) -> None:
    """bind_pq_key asks again only while the Grid cannot answer; the first settling answer decides
    (200 → sign with ML-DSA, 404 → stay Ed25519, any other → refuse). Every request it sends names
    the one key and carries two signatures that verify over the one bind text."""
    key, pq_key = SigningKey(ed_seed), suite.pq_key_from_seed(pq_seed)
    settle = next((n for n, s in enumerate(statuses) if s not in (0, 429, 500, 502, 503)), None)
    script = statuses if settle is not None else statuses + [200]
    k = settle if settle is not None else len(statuses)
    result, sent = _run_bind(key, pq_key, [(s, {"error": "e"}) for s in script])
    assert len(sent) == k + 1
    final = script[k]
    if final == 200:
        assert result is True
    elif final == 404:
        assert result is False
    else:
        assert isinstance(result, enrollment.EnrollmentError)
    jwk = suite.pq_public_jwk(pq_key)
    for req in sent:
        b = req["body"]
        assert req["path"] == "/api/v1/brain/token/register-pq"
        assert b["brain_did"] == DID and b["pq_public_key_jwk"] == jwk
        message = enrollment.pq_bind_message(DID, pq_key, b["issued_at"])
        assert json.loads(message) == {"purpose": enrollment.PQ_BIND_PURPOSE, "brain_did": DID,
                                       "pq_public_key_jwk": jwk, "issued_at": b["issued_at"]}
        assert _ed_ok(key, message, _unb64(b["signature"]))
        assert _pq_ok(pq_key, message, _unb64(b["signature_pq"]))
        assert not _pq_ok(pq_key, message + b" ", _unb64(b["signature_pq"]))


@seed(SEED)
@SETTINGS
@given(seeds, st.integers(min_value=0, max_value=2**40), st.from_regex(r"[a-z0-9_\-]{1,20}", fullmatch=True))
def test_p_brainpq_03_a_pq_token_verifies_only_under_its_key(pq_seed: bytes, now: int, name: str) -> None:
    """A token from the bound key: header {alg ML-DSA-44, kid, typ}, the Ed25519 token's payload,
    a signature that verifies under that key and over those bytes only."""
    pq_key = suite.pq_key_from_seed(pq_seed)
    did = f"did:noesis:nous:{name}"
    tm = TokenManager(existence_did=did, civic_did="did:civic:noesis:c", signing_key=SigningKey(pq_seed),
                      clock=lambda: float(now), pq_key=pq_key)
    h, p, s = tm.create().token.split(".")
    assert json.loads(_unb64(h)) == {"alg": "ML-DSA-44", "kid": suite.pq_kid(pq_key), "typ": "JWT"}
    assert json.loads(_unb64(p)) == {"iss": did, "sub": "did:civic:noesis:c", "iat": now,
                                     "exp": now + TOKEN_TTL_SECONDS, "scope": "brain_wire"}
    assert _pq_ok(pq_key, f"{h}.{p}".encode(), _unb64(s))
    other = suite.pq_key_from_seed(bytes(b ^ 0xFF for b in pq_seed))
    assert not _pq_ok(other, f"{h}.{p}".encode(), _unb64(s))
