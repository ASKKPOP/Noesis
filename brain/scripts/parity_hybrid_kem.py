"""Parity fixture for D-PQC-09 (post-quantum plan P3): the hybrid key agreement — X25519 and
ML-KEM-768 together — for whispers and P2P offers, and the binding of a Brain's ML-KEM-768 key.

What the Python Brain computes: from a 64-byte seed the ML-KEM-768 key, its JWK and kid; an
encapsulation (ciphertext → shared secret); the X25519 key of an Ed25519 Brain key; whispers and
P2P blobs sealed with a given encapsulation (byte for byte); blobs that must not open; the bind
text and request (captured from its own code with an httpx mock transport); how each Grid answer
to register-kem is classified.

ML-KEM encapsulation, the P2P ephemeral key and ML-DSA signatures are randomised, so the recorder
keeps what is already recorded while it still checks out under the same keys (the ciphertext still
decapsulates to the recorded secret, the signature still verifies), so a fresh recording is
byte-identical (test_parity_fixtures). `made_by_grid` and `made_by_rust` are blobs the Grid's
reference (grid/src/whisper/hybrid.ts) and the Rust Brain (brain-rs/src/hybrid.rs) sealed with
their own randomness; they are written by those languages' recorders and copied here verbatim, and
every language opens them."""
from __future__ import annotations

import asyncio
import base64
import hashlib
import json
import random
from pathlib import Path
from typing import Any
from unittest.mock import patch

import httpx
from cryptography.exceptions import InvalidSignature
from nacl.signing import SigningKey  # type: ignore[import]

from noesis_brain.crypto import hybrid, suite
from noesis_brain.wire import enrollment

SEED = 20261206
DIDS = ["did:noesis:nous:sophia", "did:noesis:hermes", "did:noesis:nous:a-b_c9"]
MESSAGES = [
    "",
    "hello",
    "νοῦς — 마음 🧠 «whisper»",
    "v=0\r\no=- 4611731400430051336 2 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\na=group:BUNDLE 0\r\n",
    "x" * 5000,
]
_RECORDED = Path(__file__).resolve().parent.parent / "parity" / "fixtures" / "hybrid_kem.json"


def _recorded() -> dict[str, Any]:
    try:
        return dict(json.loads(_RECORDED.read_text(encoding="utf-8")))
    except (OSError, ValueError):
        return {}


def _encaps(kem_key: Any, before: dict[str, Any] | None) -> tuple[bytes, bytes]:
    """The recorded (ss, ct) when ct still decapsulates to ss under this key, else a fresh one."""
    if before:
        ss, ct = bytes.fromhex(before["ss_m"]), bytes.fromhex(before["ct_m"])
        if len(ct) == suite.KEM_CIPHERTEXT_BYTES and suite.kem_decapsulate(kem_key, ct) == ss:
            return ss, ct
    return suite.kem_encapsulate(suite.kem_public_bytes(kem_key))


def _bind(did: str, key: SigningKey, pq_key: Any, kem_key: Any, now: int) -> dict[str, Any]:
    sent: dict[str, Any] = {}

    def handler(req: httpx.Request) -> httpx.Response:
        sent["path"] = req.url.path
        sent["body"] = req.content.decode("utf-8")
        return httpx.Response(200, json={"ok": True})

    async def go() -> bool:
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
            return await enrollment.bind_kem_key(grid_url="https://grid.test", nous_did=did, key=key,
                                                 pq_key=pq_key, kem_key=kem_key, client=client, poll_seconds=0)

    with patch("noesis_brain.wire.enrollment.time.time", return_value=float(now)):
        assert asyncio.run(go()) is True
    return sent


def _kept_pq(pq_key: Any, data: bytes, new: str, old: str | None) -> str:
    if old is None:
        return new
    try:
        pq_key.public_key().verify(_unb64(old), data)
        return old
    except (InvalidSignature, ValueError):
        return new


def _unb64(s: str) -> bytes:
    return base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))


def _flip(blob: bytes, at: int) -> bytes:
    b = bytearray(blob)
    b[at] ^= 0x01
    return bytes(b)


def hybrid_kem_fixture() -> dict[str, Any]:
    r = random.Random(SEED)
    before = _recorded()
    rb = lambda n: bytes(r.getrandbits(8) for _ in range(n))  # noqa: E731

    # ── Keys: ML-KEM-768 seeds and Ed25519 Brain keys (as X25519) ──
    keys = []
    kems = []
    xs = []
    for i in range(4):
        kem_seed, ed_seed = rb(64), rb(32)
        kem = suite.kem_key_from_seed(kem_seed)
        sk = SigningKey(ed_seed)
        x_secret = bytes(sk.to_curve25519_private_key())
        x_pub = bytes(sk.verify_key.to_curve25519_public_key())
        old_keys = before.get("keys") or []
        ss, ct = _encaps(kem, old_keys[i]["encaps"] if i < len(old_keys) else None)
        keys.append({
            "kem_seed": kem_seed.hex(), "kem_jwk": suite.kem_public_jwk(kem), "kem_kid": suite.kem_kid(kem),
            "ek_sha256": hashlib.sha256(suite.kem_public_bytes(kem)).hexdigest(),
            "encaps": {"ct_m": ct.hex(), "ss_m": ss.hex()},
            "ed_seed": ed_seed.hex(), "x25519_secret": x_secret.hex(), "x25519_public": x_pub.hex(),
        })
        kems.append(kem)
        xs.append((x_secret, x_pub))

    # ── Whispers: sealed with a given encapsulation, byte for byte ──
    whispers = []
    old_w = before.get("whispers") or []
    for i, msg in enumerate(MESSAGES):
        s, t = i % 4, (i + 1) % 4
        ss, ct = _encaps(kems[t], old_w[i] if i < len(old_w) else None)
        blob = hybrid.whisper_seal_with(xs[s][0], xs[t][1], suite.kem_public_bytes(kems[t]), msg.encode("utf-8"), ss, ct)
        assert hybrid.whisper_open(xs[t][0], kems[t], xs[s][1], blob) == msg.encode("utf-8")
        whispers.append({"sender": s, "recipient": t, "message": msg, "ct_m": ct.hex(), "ss_m": ss.hex(), "blob": blob.hex()})

    # ── P2P: sealed with a given ephemeral key and encapsulation ──
    p2p = []
    old_p = before.get("p2p") or []
    for i, msg in enumerate(MESSAGES):
        t = (i + 2) % 4
        eph = rb(32)
        ss, ct = _encaps(kems[t], old_p[i] if i < len(old_p) else None)
        blob = hybrid.p2p_seal_with(eph, xs[t][1], suite.kem_public_bytes(kems[t]), msg.encode("utf-8"), ss, ct)
        assert hybrid.p2p_open(xs[t][0], kems[t], blob) == msg.encode("utf-8")
        p2p.append({"recipient": t, "ephemeral_secret": eph.hex(), "message": msg, "ct_m": ct.hex(), "ss_m": ss.hex(), "blob": blob.hex()})

    # ── Blobs that must not open ──
    w, p = bytes.fromhex(whispers[1]["blob"]), bytes.fromhex(p2p[1]["blob"])
    w_tampered = {
        "magic": _flip(w, 0), "ct_m_first": _flip(w, 4), "ct_m_last": _flip(w, 4 + 1087),
        "sealed_first": _flip(w, 4 + 1088), "tag_last": _flip(w, len(w) - 1),
        "truncated": w[:-1], "too_short": w[:4 + 1088 + 15],
        "classical_magic": b"NPv2" + w[4:],
    }
    p_tampered = {
        "magic": _flip(p, 0), "epk_first": _flip(p, 4), "ct_m_first": _flip(p, 36), "ct_m_last": _flip(p, 36 + 1087),
        "sealed_first": _flip(p, 36 + 1088), "tag_last": _flip(p, len(p) - 1),
        "truncated": p[:-1], "too_short": p[:4 + 32 + 1088 + 15], "whisper_magic": b"NWv2" + p[4:],
    }
    refused = {
        "whisper": {"sender": whispers[1]["sender"], "recipient": whispers[1]["recipient"],
                    "blobs": {k: v.hex() for k, v in w_tampered.items()},
                    "wrong_sender": (whispers[1]["sender"] + 2) % 4,
                    "wrong_recipient": (whispers[1]["recipient"] + 1) % 4},
        "p2p": {"recipient": p2p[1]["recipient"], "blobs": {k: v.hex() for k, v in p_tampered.items()},
                "wrong_recipient": (p2p[1]["recipient"] + 1) % 4},
        # X25519 public keys whose shared secret is all zero: sealing to them is refused.
        "low_order_publics": ["00" * 32, "01" + "00" * 31],
    }
    for k in w_tampered:
        try:
            hybrid.whisper_open(xs[whispers[1]["recipient"]][0], kems[whispers[1]["recipient"]], xs[whispers[1]["sender"]][1], w_tampered[k])
        except (hybrid.HybridError, ValueError):
            continue
        raise AssertionError(f"tampered whisper {k} opened")
    for k in p_tampered:
        try:
            hybrid.p2p_open(xs[p2p[1]["recipient"]][0], kems[p2p[1]["recipient"]], p_tampered[k])
        except (hybrid.HybridError, ValueError):
            continue
        raise AssertionError(f"tampered p2p {k} opened")

    # ── JWKs every language refuses ──
    good = suite.kem_public_jwk(kems[0])
    bad_ek = bytearray(suite.kem_public_bytes(kems[0]))
    bad_ek[0], bad_ek[1] = 0xFF, 0xFF  # first coefficient 0xFFF >= q: fails the modulus check
    bad_jwks = {
        "wrong_kty": {**good, "kty": "OKP"},
        "wrong_alg": {**good, "alg": "ML-KEM-512"},
        "short_pub": {**good, "pub": good["pub"][:-4]},
        "padded_pub": {**good, "pub": good["pub"] + "="},
        "std_alphabet_pub": {**good, "pub": "+" + good["pub"][1:]},
        "pub_not_string": {**good, "pub": 5},
        "not_reduced": {**good, "pub": suite.b64url(bytes(bad_ek))},
    }
    for name, jwk in bad_jwks.items():
        try:
            suite.kem_public_bytes_from_jwk(jwk)
        except ValueError:
            continue
        raise AssertionError(f"bad KEM JWK {name} was accepted")

    # ── Binding the KEM key: the text, and the request with and without the ML-DSA key ──
    binds = []
    old_b = before.get("binds") or []
    for i in range(4):
        ed = SigningKey(bytes.fromhex(keys[i]["ed_seed"]))
        pq_key = suite.pq_key_from_seed(rb(32)) if i % 2 == 0 else None
        did, now = DIDS[i % len(DIDS)], 1_790_000_000 + r.randrange(10**7)
        sent = _bind(did, ed, pq_key, kems[i], now)
        message = enrollment.kem_bind_message(did, kems[i], now)
        body = json.loads(sent["body"])
        if pq_key is not None:
            old_sig = json.loads(old_b[i]["body"])["signature_pq"] if i < len(old_b) and "signature_pq" in json.loads(old_b[i]["body"]) else None
            kept = _kept_pq(pq_key, message, body["signature_pq"], old_sig)
            sent["body"] = sent["body"].replace(body["signature_pq"], kept)
        binds.append({
            "key": i, "nous_did": did, "now": now,
            "pq_jwk": suite.pq_public_jwk(pq_key) if pq_key is not None else None,
            "message": message.decode("utf-8"), "path": sent["path"], "body": sent["body"],
        })
    bodies = [{}, {"error": "kem_key_already_bound"}, {"error": "brain_revoked"}, {"error": 5}, {"error": None}]
    classify = [{"status": s, "body": b, "outcome": list(enrollment.classify_kem_bind(s, b))}
                for s in (200, 201, 400, 401, 403, 404, 409, 429, 500, 503, 599, 600) for b in bodies]

    return {
        "keys": keys, "whispers": whispers, "p2p": p2p, "refused": refused, "bad_jwks": bad_jwks,
        "binds": binds, "classify": classify,
        "made_by_grid": before.get("made_by_grid", {"whispers": [], "p2p": []}),
        "made_by_rust": before.get("made_by_rust", {"whispers": [], "p2p": []}),
    }
