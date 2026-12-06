"""Property tests: the Brain's signature suite (D-PQC-02, post-quantum plan P1). P-SUITE-01 on the
Brain side: every JWS a Brain makes names its algorithm and key id from crypto/suite.py, the key id
is the RFC 7638 thumbprint the Grid computes, and the signature verifies under the Brain's public
JWK and no other. Generated keys only. Models: verification/tla/SuiteKeys.tla,
verification/lean/Verification/SuiteKeys.lean; the Grid side: grid/test/crypto/suite.property.test.ts.

Seed: set PBT_SEED to repeat a run; it is printed in the test header either way.
Cases per property: PBT_CASES (default 1000).
"""
from __future__ import annotations

import base64
import hashlib
import json
import os
import random

import jwt
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey
from hypothesis import HealthCheck, given, seed, settings
from hypothesis import strategies as st
from nacl.signing import SigningKey

from noesis_brain.crypto import suite
from noesis_brain.wire.enrollment import public_jwk as enrollment_jwk
from noesis_brain.wire.token_manager import TokenManager

SEED = int(os.environ.get("PBT_SEED") or random.SystemRandom().randrange(2**32))
CASES = int(os.environ.get("PBT_CASES") or 1000)
SETTINGS = settings(max_examples=CASES, deadline=None, suppress_health_check=[HealthCheck.too_slow])
print(f"[test_crypto_suite_properties] PBT_SEED={SEED} PBT_CASES={CASES}")

seeds = st.binary(min_size=32, max_size=32)


def _b64(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


def _thumbprint(jwk: dict) -> str:
    """RFC 7638, written apart from the code: required members of an OKP key, sorted, compact."""
    canonical = '{"crv":"%s","kty":"%s","x":"%s"}' % (jwk["crv"], jwk["kty"], jwk["x"])
    return _b64(hashlib.sha256(canonical.encode()).digest())


def _header(token: str) -> dict:
    h = token.split(".")[0]
    return json.loads(base64.urlsafe_b64decode(h + "=" * (-len(h) % 4)))


def _pub(key: SigningKey) -> Ed25519PublicKey:
    return Ed25519PublicKey.from_public_bytes(bytes(key.verify_key))


@seed(SEED)
@SETTINGS
@given(seeds, seeds, st.dictionaries(st.sampled_from(["iss", "sub", "scope"]), st.text(max_size=20), max_size=3))
def test_p_suite_01_brain_jwt_names_its_key_and_verifies_only_under_it(a: bytes, b: bytes, claims: dict) -> None:
    key, other = SigningKey(a), SigningKey(b)
    jwk = suite.public_jwk(key)
    assert list(jwk) == ["kty", "crv", "x", "alg"]
    assert suite.suite_of_jwk(jwk) == suite.BRAIN_SUITE
    assert suite.kid(key) == _thumbprint(jwk)
    token = suite.sign_jwt(key, claims)
    h = _header(token)
    assert h == {"alg": suite.SUITES[suite.BRAIN_SUITE]["alg"], "kid": _thumbprint(jwk), "typ": "JWT"}
    assert list(h) == sorted(h), "header keys sorted (the Rust Brain writes the same bytes)"
    assert jwt.decode(token, _pub(key), algorithms=[h["alg"]]) == claims
    if a != b:
        try:
            jwt.decode(token, _pub(other), algorithms=[h["alg"]])
            raise AssertionError("verified under another key")
        except jwt.InvalidSignatureError:
            pass


@seed(SEED)
@SETTINGS
@given(seeds, st.binary(max_size=64))
def test_p_suite_01_brain_compact_jws_names_its_key(a: bytes, payload: bytes) -> None:
    key = SigningKey(a)
    jws = suite.sign_compact(key, payload)
    assert _header(jws)["kid"] == _thumbprint(suite.public_jwk(key))
    assert jwt.PyJWS().decode(jws, _pub(key), algorithms=[_header(jws)["alg"]]) == payload


@seed(SEED)
@SETTINGS
@given(seeds, st.integers(0, 2**31))
def test_p_suite_01_token_manager_and_enrollment_use_the_suite(a: bytes, now: int) -> None:
    key = SigningKey(a)
    mgr = TokenManager(existence_did="did:noesis:nous:x", civic_did="did:civic:noesis:y", signing_key=key, clock=lambda: now)
    assert mgr.public_jwk() == suite.public_jwk(key) == enrollment_jwk(key)
    assert _header(mgr.get_valid_token())["kid"] == suite.kid(key)


@seed(SEED)
@SETTINGS
@given(st.one_of(
    st.none(), st.integers(), st.text(max_size=5),
    st.fixed_dictionaries({"kty": st.sampled_from(["OKP", "EC", "RSA"]), "crv": st.sampled_from(["Ed25519", "X25519", "P-256"]),
                           "x": st.one_of(st.binary(min_size=0, max_size=40).map(_b64), st.integers())}),
))
def test_p_suite_01_ed25519_public_bytes_takes_only_ed25519_keys(jwk) -> None:
    ok = (isinstance(jwk, dict) and jwk.get("kty") == "OKP" and jwk.get("crv") == "Ed25519"
          and isinstance(jwk.get("x"), str) and len(base64.urlsafe_b64decode(jwk["x"] + "=" * (-len(jwk["x"]) % 4))) == 32)
    try:
        raw = suite.ed25519_public_bytes(jwk)
        assert ok and len(raw) == 32
    except ValueError:
        assert not ok
