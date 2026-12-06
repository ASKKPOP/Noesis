"""D-PQC-09 — the Python Brain's hybrid key agreement (crypto/hybrid.py), its ML-KEM-768 key
(crypto/suite.py, wire/enrollment.py) and the P2P client (wire/p2p.py).

The fixture brain/parity/fixtures/hybrid_kem.json is recorded from this code; the Grid's reference
and the Rust Brain reproduce it byte for byte. Here: what the other two sealed with their own
randomness opens here (real interop, not only the fixed vectors), the key file, the bind loop's
answers, and the P2P client's no-downgrade behaviour (P-KEMPQ-04/05).
"""
from __future__ import annotations

import asyncio
import base64
import json
import os
import stat
from pathlib import Path
from typing import Any

import httpx
import pytest
from nacl.public import SealedBox
from nacl.signing import SigningKey  # type: ignore[import]

from noesis_brain.crypto import hybrid, suite
from noesis_brain.wire import enrollment
from noesis_brain.wire.p2p import BrainP2PClient, decrypt_sdp_from_peer, encrypt_sdp_for_peer

FIXTURE = json.loads((Path(__file__).parent.parent / "parity" / "fixtures" / "hybrid_kem.json").read_text(encoding="utf-8"))


def _party(i: int) -> tuple[Any, bytes, bytes]:
    k = FIXTURE["keys"][i]
    return suite.kem_key_from_seed(bytes.fromhex(k["kem_seed"])), bytes.fromhex(k["x25519_secret"]), bytes.fromhex(k["x25519_public"])


@pytest.mark.parametrize("by", ["made_by_grid", "made_by_rust"])
def test_blobs_the_grid_and_rust_sealed_with_their_own_randomness_open_here(by: str) -> None:
    section = FIXTURE[by]
    assert section["whispers"] and section["p2p"]
    for w in section["whispers"]:
        kem, secret, _ = _party(w["recipient"])
        sender_pub = _party(w["sender"])[2]
        assert hybrid.whisper_open(secret, kem, sender_pub, bytes.fromhex(w["blob"])) == w["message"].encode("utf-8")
    for p in section["p2p"]:
        kem, secret, _ = _party(p["recipient"])
        assert hybrid.p2p_open(secret, kem, bytes.fromhex(p["blob"])) == p["message"].encode("utf-8")


def test_the_fixture_exercises_what_it_claims() -> None:
    assert len(FIXTURE["keys"]) >= 4 and len(FIXTURE["whispers"]) >= 5 and len(FIXTURE["p2p"]) >= 5
    assert {w["message"] for w in FIXTURE["whispers"]} >= {"", "hello"}
    assert len(FIXTURE["refused"]["whisper"]["blobs"]) >= 8 and len(FIXTURE["refused"]["p2p"]["blobs"]) >= 9
    assert len(FIXTURE["bad_jwks"]) >= 7
    assert any(b["pq_jwk"] for b in FIXTURE["binds"]) and any(b["pq_jwk"] is None for b in FIXTURE["binds"])
    # The Ed25519 → X25519 conversion recorded is libsodium's (clamped scalar).
    for k in FIXTURE["keys"]:
        s = bytes.fromhex(k["x25519_secret"])
        assert s[0] & 7 == 0 and s[31] & 0x80 == 0 and s[31] & 0x40


def test_low_order_publics_are_refused() -> None:
    kem, secret, _ = _party(0)
    ek = suite.kem_public_bytes(kem)
    for lo in FIXTURE["refused"]["low_order_publics"]:
        with pytest.raises(hybrid.HybridError):
            hybrid.whisper_seal(secret, bytes.fromhex(lo), ek, b"x")
        with pytest.raises(hybrid.HybridError):
            hybrid.p2p_seal(bytes.fromhex(lo), ek, b"x")


# ── the key file and the bind loop ─────────────────────────────────────────────────────────


def test_the_kem_key_file_is_a_64_byte_seed_mode_0600_and_reused(tmp_path: Path) -> None:
    a = enrollment.load_or_create_kem_key(str(tmp_path))
    path = tmp_path / enrollment.KEM_KEY_FILENAME
    assert path.name == "brain-kem.key" and len(path.read_bytes()) == 64
    assert stat.S_IMODE(os.stat(path).st_mode) == 0o600
    b = enrollment.load_or_create_kem_key(str(tmp_path))
    assert suite.kem_public_bytes(a) == suite.kem_public_bytes(b)
    path.write_bytes(b"short")
    with pytest.raises(ValueError):
        enrollment.load_or_create_kem_key(str(tmp_path))


def _bind(answers: list[int], pq: bool) -> tuple[bool, list[dict[str, Any]]]:
    sent: list[dict[str, Any]] = []
    it = iter(answers)

    def handler(req: httpx.Request) -> httpx.Response:
        sent.append(json.loads(req.content))
        assert req.url.path == "/api/v1/brain/token/register-kem"
        status = next(it)
        return httpx.Response(status, json={"error": "kem_key_already_bound"} if status == 409 else {"ok": True})

    async def go() -> bool:
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
            return await enrollment.bind_kem_key(
                grid_url="https://grid.test", nous_did="did:noesis:nous:x", key=SigningKey(b"\1" * 32),
                pq_key=suite.pq_key_from_seed(b"\2" * 32) if pq else None, kem_key=suite.kem_key_from_seed(b"\3" * 64),
                client=client, poll_seconds=0)

    return asyncio.run(go()), sent


@pytest.mark.parametrize(("answers", "bound"), [([200], True), ([404], False), ([409], False), ([403], False),
                                                ([503, 429, 200], True), ([500, 404], False)])
def test_the_bind_loop_reads_each_answer_and_never_stops_the_brain(answers: list[int], bound: bool) -> None:
    got, sent = _bind(answers, pq=True)
    assert got is bound and len(sent) == len(answers)
    assert all("signature_pq" in b for b in sent)
    got, sent = _bind(answers, pq=False)
    assert got is bound and all("signature_pq" not in b for b in sent)


# ── the P2P client (P-KEMPQ-04 / 05) ──────────────────────────────────────────────────────


class _Tokens:
    def get_valid_token(self) -> str:
        return "tok"


def _peer() -> tuple[SigningKey, Any, dict[str, str], dict[str, str]]:
    sk = SigningKey(b"\5" * 32)
    kem = suite.kem_key_from_seed(b"\6" * 64)
    ed_jwk = {"kty": "OKP", "crv": "Ed25519", "x": base64.urlsafe_b64encode(bytes(sk.verify_key)).rstrip(b"=").decode()}
    return sk, kem, ed_jwk, suite.kem_public_jwk(kem)


def test_sdp_to_a_peer_with_a_kem_key_is_hybrid_and_its_owner_takes_only_hybrid() -> None:
    sk, kem, ed_jwk, kem_jwk = _peer()
    blob = encrypt_sdp_for_peer("v=0 offer", ed_jwk, kem_jwk)
    assert hybrid.is_p2p_v2(blob)
    assert decrypt_sdp_from_peer(blob, sk, kem) == "v=0 offer"
    classical = encrypt_sdp_for_peer("v=0 offer", ed_jwk, None)
    assert SealedBox(sk.to_curve25519_private_key()).decrypt(classical) == b"v=0 offer"
    assert decrypt_sdp_from_peer(classical, sk) == "v=0 offer"  # P-KEMPQ-05: no KEM key, as before
    with pytest.raises(hybrid.HybridError):  # P-KEMPQ-04: bound → a SealedBox is refused
        decrypt_sdp_from_peer(classical, sk, kem)


def _client(answers: dict[str, httpx.Response]) -> tuple[BrainP2PClient, list[httpx.Request]]:
    seen: list[httpx.Request] = []

    def handler(req: httpx.Request) -> httpx.Response:
        seen.append(req)
        return answers[req.url.path]

    c = BrainP2PClient(grid_url="https://grid.test", token_manager=_Tokens(), civic_did="did:civic:noesis:me",  # type: ignore[arg-type]
                       signing_key=SigningKey(b"\7" * 32), client=httpx.AsyncClient(transport=httpx.MockTransport(handler)))
    return c, seen


@pytest.mark.parametrize(("status", "body", "want"), [
    (200, "kem", (True, "kem")), (200, None, (True, None)), (404, {"error": "unknown_brain"}, (True, None)),
    (500, {}, (False, None)), (401, {}, (False, None)), (200, "bad", (False, None)),
])
def test_the_peer_kem_key_comes_from_the_grid_directory_with_the_bearer_token(status: int, body: Any, want: tuple[bool, Any]) -> None:
    _, _, ed_jwk, kem_jwk = _peer()
    peer = "did:civic:noesis:peer"
    if body == "kem":
        payload: Any = {"brain_did": "did:noesis:nous:p", "public_key_jwk": ed_jwk, "kem_public_key_jwk": kem_jwk}
    elif body == "bad":
        payload = {"brain_did": "did:noesis:nous:p", "public_key_jwk": ed_jwk, "kem_public_key_jwk": {**kem_jwk, "alg": "x"}}
    elif body is None:
        payload = {"brain_did": "did:noesis:nous:p", "public_key_jwk": ed_jwk, "kem_public_key_jwk": None}
    else:
        payload = body
    c, seen = _client({f"/api/v1/brain/keys/{peer}": httpx.Response(status, json=payload)})
    got = asyncio.run(c.get_peer_kem_key(peer))
    assert got == (want[0], kem_jwk if want[1] == "kem" else None)
    assert seen[0].headers["authorization"] == "Bearer tok"


def test_a_hybrid_required_answer_drops_the_cached_no_kem_entry() -> None:
    peer = "did:civic:noesis:peer"
    c, _ = _client({f"/api/v1/p2p/signal/{peer}": httpx.Response(400, json={"error": "hybrid_required"})})
    c._peer_kem_cache[peer] = None
    resp = asyncio.run(c._post_signal(peer, b"sealedbox"))
    assert resp is not None and resp.status_code == 400
    assert peer not in c._peer_kem_cache
