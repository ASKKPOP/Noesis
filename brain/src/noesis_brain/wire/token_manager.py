"""
brain/src/noesis_brain/wire/token_manager.py

Phase 38 WIRE-02 — bearer JWT creation + proactive rotation (algorithm and kid: crypto/suite.py, D-PQC-02).

Brain produces a short-lived JWT (24h) signed with the operator's Ed25519
existence-key (PyNaCl SigningKey).  Grid verifies via jose.jwtVerify with
the stored Ed25519 public JWK.

Token rotation policy:
  - TTL: 24 hours (TOKEN_TTL_SECONDS)
  - Rotate: proactively 1 hour before expiry (ROTATE_BEFORE_EXPIRY_SECONDS = 3600)
  - Overlap: during the 1h window before old-token expiry, both the old and
    new token verify on Grid side because the same Ed25519 public key covers
    both.  Grid only rejects when exp passes OR when the brain_tokens row is
    revoked.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Callable, Optional

from nacl.signing import SigningKey  # type: ignore[import]

from noesis_brain.crypto import suite

__all__ = ["TokenManager", "TokenRecord", "WireError"]

TOKEN_TTL_SECONDS: int = 24 * 60 * 60       # 24 h
ROTATE_BEFORE_EXPIRY_SECONDS: int = 60 * 60  # rotate at 23 h mark


class WireError(Exception):
    """Raised when wire-protocol operations fail."""


@dataclass
class TokenRecord:
    """A single issued JWT with its timing metadata."""

    token: str        # compact JWS string
    issued_at: int    # unix seconds
    expires_at: int   # unix seconds


def _b64url_no_pad(data: bytes) -> str:
    """Return base64url encoding without padding characters."""
    return suite.b64url(data)


class TokenManager:
    """Create and rotate bearer JWTs for Brain → Grid authentication.

    Usage::

        mgr = TokenManager(
            existence_did="did:noesis:nous:abc123",
            civic_did="did:civic:noesis:xyz789",
            signing_key=my_nacl_signing_key,
        )
        token_str = mgr.get_valid_token()
        jwk = mgr.public_jwk()  # register this with Grid
    """

    def __init__(
        self,
        *,
        existence_did: str,
        civic_did: str,
        signing_key: SigningKey,
        clock: Optional[Callable[[], float]] = None,
        pq_key: Any = None,
    ) -> None:
        self._existence_did = existence_did
        self._civic_did = civic_did
        self._signing_key = signing_key
        # D-PQC-06: the ML-DSA-44 token key, once the Grid has bound it; tokens are then signed with it.
        self._pq_key = pq_key
        self._clock: Callable[[], float] = clock if clock is not None else __import__("time").time
        self._current: Optional[TokenRecord] = None

    # ── Public API ────────────────────────────────────────────────────────────

    def create(self) -> TokenRecord:
        """Issue a fresh 24h JWT and store it as the current token.

        Returns the new TokenRecord (also available via self._current).
        """
        now = int(self._clock())
        expires_at = now + TOKEN_TTL_SECONDS
        payload = {
            "iss": self._existence_did,
            "sub": self._civic_did,
            "iat": now,
            "exp": expires_at,
            "scope": "brain_wire",
        }
        token_str: str = (
            suite.pq_sign_jwt(self._pq_key, payload) if self._pq_key is not None
            else suite.sign_jwt(self._signing_key, payload)
        )
        record = TokenRecord(token=token_str, issued_at=now, expires_at=expires_at)
        self._current = record
        return record

    def get_valid_token(self) -> str:
        """Return a valid JWT string, creating or rotating as needed.

        If no token exists, creates one.
        If within ROTATE_BEFORE_EXPIRY_SECONDS of expiry, rotates to a new one.
        The caller should treat the returned string as opaque — it is a compact JWS.
        """
        if self._current is None:
            self.create()
        elif self._should_rotate(self._current, int(self._clock())):
            self.create()
        assert self._current is not None  # always set after create()
        return self._current.token

    def _should_rotate(self, record: TokenRecord, now: int) -> bool:
        """Return True when the token has entered the rotation window (≥23h old)."""
        return now >= record.expires_at - ROTATE_BEFORE_EXPIRY_SECONDS

    def public_jwk(self) -> dict:  # type: ignore[type-arg]
        """Return the verify key as a JWK dict suitable for registration (crypto/suite.py:
        kty, crv, x, alg; "x" is the public key, base64url without padding)."""
        return suite.public_jwk(self._signing_key)
