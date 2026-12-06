"""D-PQC-02 (post-quantum plan P1, crypto agility) — the ONE place in the Python Brain that
names a signature algorithm. The Brain's key, its public JWK, its key id and every JWS it makes
come from here, so moving to ML-DSA (P2) is a new row in SUITES, not a hunt through the code.
CI gate: scripts/check-crypto-suite.mjs. The Rust Brain mirrors this in brain-rs/src/suite.rs,
byte for byte (fixture brain/parity/fixtures/enrollment.json).

The key file `brain-wire.key` holds a 32-byte Ed25519 seed; a file of that shape is suite
`ed25519` (a second suite will bring a key file that names its suite).

`kid` is the RFC 7638 JWK thumbprint of the public key (SHA-256, base64url): the Grid computes
the same from the key it holds, so a token names its key without the Grid trusting the name.
"""

from __future__ import annotations

import base64
import hashlib
import json
from typing import Any

import jwt  # PyJWT
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from cryptography.hazmat.primitives.serialization import Encoding, NoEncryption, PrivateFormat
from nacl.signing import SigningKey  # type: ignore[import]

SUITES: dict[str, dict[str, str]] = {
    "ed25519": {"alg": "EdDSA", "kty": "OKP", "crv": "Ed25519"},
}
BRAIN_SUITE = "ed25519"
_KEY_BYTES = 32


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
