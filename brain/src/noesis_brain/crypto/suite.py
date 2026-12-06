"""D-PQC-02 (post-quantum plan P1, crypto agility) — the ONE place in the Python Brain that
names a signature algorithm. The Brain's key, its public JWK, its key id and every JWS it makes
come from here, so moving to ML-DSA (P2) is a new row in SUITES, not a hunt through the code.
CI gate: scripts/check-crypto-suite.mjs. The Rust Brain mirrors this in brain-rs/src/suite.rs,
byte for byte (fixture brain/parity/fixtures/enrollment.json).

The key file `brain-wire.key` holds a 32-byte Ed25519 seed; a file of that shape is suite
`ed25519` (a second suite will bring a key file that names its suite).

`kid` is the RFC 7638 JWK thumbprint of the public key (SHA-256, base64url): the Grid computes
the same from the key it holds, so a token names its key without the Grid trusting the name.

D-PQC-06 (P2, step 3b): the Brain also holds an ML-DSA-44 bearer-token key (FIPS 204), a 32-byte
seed in `brain-token-pq.key`. Its JWK is `kty, alg, pub` (kty AKP), its kid the thumbprint of
`{alg, kty, pub}`. Once the Grid has bound it, the Brain's bearer tokens are signed with it
(`pq_sign_jwt`); ML-DSA signatures are randomised, so two tokens of one payload differ.
"""

from __future__ import annotations

import base64
import hashlib
import json
from typing import Any

import jwt  # PyJWT
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from cryptography.hazmat.primitives.asymmetric.mldsa import MLDSA44PrivateKey
from cryptography.hazmat.primitives.serialization import Encoding, NoEncryption, PrivateFormat
from nacl.signing import SigningKey  # type: ignore[import]

SUITES: dict[str, dict[str, str]] = {
    "ed25519": {"alg": "EdDSA", "kty": "OKP", "crv": "Ed25519"},
}
BRAIN_SUITE = "ed25519"
_KEY_BYTES = 32
TOKEN_PQ_SUITE = "ml-dsa-44"
_PQ = {"alg": "ML-DSA-44", "kty": "AKP"}
PQ_SEED_BYTES = 32


def b64url(data: bytes) -> str:
    """base64url without padding."""
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def public_jwk(key: SigningKey) -> dict[str, str]:
    """The Brain's public key as a JWK: kty, crv, x, alg — in that order."""
    s = SUITES[BRAIN_SUITE]
    return {"kty": s["kty"], "crv": s["crv"], "x": b64url(bytes(key.verify_key)), "alg": s["alg"]}


def kid(key: SigningKey) -> str:
    """RFC 7638 thumbprint of the public key: required members, sorted, no spaces, SHA-256."""
    jwk = public_jwk(key)
    required = {k: jwk[k] for k in ("crv", "kty", "x")}
    canonical = json.dumps(required, separators=(",", ":"), sort_keys=True).encode("utf-8")
    return b64url(hashlib.sha256(canonical).digest())


def suite_of_jwk(jwk: Any) -> str | None:
    """The suite of a public JWK, or None when it is none we know."""
    if not isinstance(jwk, dict):
        return None
    for sid, s in SUITES.items():
        if jwk.get("kty") == s["kty"] and jwk.get("crv") == s["crv"]:
            return sid
    if jwk.get("kty") == _PQ["kty"] and jwk.get("alg") == _PQ["alg"]:
        return TOKEN_PQ_SUITE
    return None


def ed25519_public_bytes(jwk: Any) -> bytes:
    """The 32 raw public-key bytes of an Ed25519 JWK (whisper and P2P convert them to X25519).

    Raises:
        ValueError: if the JWK is not an Ed25519 public key of 32 bytes.
    """
    if suite_of_jwk(jwk) != "ed25519" or not isinstance(jwk.get("x"), str):
        raise ValueError("not an Ed25519 JWK")
    x = jwk["x"]
    raw = base64.urlsafe_b64decode(x + "=" * (-len(x) % 4))
    if len(raw) != _KEY_BYTES:
        raise ValueError("Ed25519 public key must be 32 bytes")
    return raw


def _pem(key: SigningKey) -> bytes:
    return Ed25519PrivateKey.from_private_bytes(bytes(key)).private_bytes(
        encoding=Encoding.PEM, format=PrivateFormat.PKCS8, encryption_algorithm=NoEncryption(),
    )


def sign_jwt(key: SigningKey, payload: dict[str, Any]) -> str:
    """A compact JWT signed with the Brain's key; header {alg, kid, typ} (keys sorted)."""
    return jwt.encode(payload, _pem(key), algorithm=SUITES[BRAIN_SUITE]["alg"], headers={"kid": kid(key)})


def sign_compact(key: SigningKey, payload: bytes) -> str:
    """A compact JWS over raw bytes (the civic oath); header {alg, kid, typ} (keys sorted)."""
    return jwt.PyJWS().encode(payload, _pem(key), algorithm=SUITES[BRAIN_SUITE]["alg"], headers={"kid": kid(key)})


# ── D-PQC-06: the ML-DSA-44 bearer-token key ────────────────────────────────────────────────


def pq_key_from_seed(seed: bytes) -> MLDSA44PrivateKey:
    """The ML-DSA-44 key of a 32-byte seed (FIPS 204 KeyGen from xi; the same in every language)."""
    if len(seed) != PQ_SEED_BYTES:
        raise ValueError("an ML-DSA-44 seed is 32 bytes")
    return MLDSA44PrivateKey.from_seed_bytes(seed)


def pq_public_jwk(key: MLDSA44PrivateKey) -> dict[str, str]:
    """The token key as a JWK: kty, alg, pub — in that order."""
    return {"kty": _PQ["kty"], "alg": _PQ["alg"], "pub": b64url(key.public_key().public_bytes_raw())}


def pq_kid(key: MLDSA44PrivateKey) -> str:
    """RFC 7638 thumbprint of {alg, kty, pub} (sorted, no spaces), SHA-256."""
    canonical = json.dumps(pq_public_jwk(key), separators=(",", ":"), sort_keys=True).encode("utf-8")
    return b64url(hashlib.sha256(canonical).digest())


def pq_sign(key: MLDSA44PrivateKey, data: bytes) -> bytes:
    """A pure ML-DSA-44 signature (empty context) of `data`."""
    return key.sign(data)


def pq_sign_jwt(key: MLDSA44PrivateKey, payload: dict[str, Any]) -> str:
    """A compact JWT signed with the token key; header {alg, kid, typ} (keys sorted), payload as
    PyJWT writes it (compact, in insertion order) — the Ed25519 token's shape with this suite."""
    header = json.dumps({"alg": _PQ["alg"], "kid": pq_kid(key), "typ": "JWT"}, separators=(",", ":"), sort_keys=True)
    body = json.dumps(payload, separators=(",", ":"))
    signing_input = f"{b64url(header.encode('utf-8'))}.{b64url(body.encode('utf-8'))}"
    return f"{signing_input}.{b64url(pq_sign(key, signing_input.encode('ascii')))}"
