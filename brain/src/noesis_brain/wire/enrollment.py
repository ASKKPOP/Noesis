"""
brain/src/noesis_brain/wire/enrollment.py

D-V3-39 — Brain enrolment with the Grid.

A Nous becomes a citizen through the Portal → Polis pipeline (D-V3-33). The
Brain's part is the last step, and it must be the only party able to take it:

  1. The Brain holds its OWN Ed25519 key, generated locally and kept in
     BRAIN_DATA_DIR. (The existence DID is public, so a key derived from it
     proves nothing.) Its public half is what the sponsor pastes into the
     Portal when filing the registration.
  2. Once the registration is approved, the Brain requests its Civic-DID with
     an oath signed by that key. The Grid issues only to the enrolled key.
  3. The Brain registers the same key as its bearer-token key.

The issued Civic-DID is cached next to the key, so later starts skip the
network round-trip.
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
import time
from pathlib import Path
from typing import Any

import httpx
import jwt  # PyJWT
from nacl.signing import SigningKey  # type: ignore[import]

from noesis_brain.wire.token_manager import (
    TOKEN_TTL_SECONDS,
    _b64url_no_pad,
    _signing_key_to_pem,
)

log = logging.getLogger(__name__)

KEY_FILENAME = "brain-wire.key"
CIVIC_DID_FILENAME = "civic-did"
NOUS_CIVIC_OATH = "I pledge to uphold the Genesis Grid civic charter."
APPROVAL_POLL_SECONDS = 30.0


class EnrollmentError(RuntimeError):
    """The Grid refused enrolment for a reason waiting will not fix."""


def key_path(data_dir: str) -> Path:
    return Path(data_dir) / KEY_FILENAME


def load_or_create_brain_key(data_dir: str) -> SigningKey:
    """Return this Brain's Ed25519 key, creating it (mode 0600) on first use."""
    path = key_path(data_dir)
    if path.exists():
        return SigningKey(path.read_bytes())
    path.parent.mkdir(parents=True, exist_ok=True)
    key = SigningKey.generate()
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(fd, "wb") as f:
        f.write(bytes(key))
    return key


def public_key_x(key: SigningKey) -> str:
    """The public key as the JWK `x` value — what the sponsor enters in the Portal."""
    return _b64url_no_pad(bytes(key.verify_key))


def public_jwk(key: SigningKey) -> dict[str, str]:
    return {"kty": "OKP", "crv": "Ed25519", "x": public_key_x(key), "alg": "EdDSA"}


def load_cached_civic_did(data_dir: str) -> str | None:
    path = Path(data_dir) / CIVIC_DID_FILENAME
    return path.read_text().strip() or None if path.exists() else None


def classify(status: int, body: dict[str, Any]) -> tuple[str, str | None]:
    """What a Grid answer means for enrolment (P-ENROLL-02).

    ("issued", civic_did) — 201, or 409 already_registered echoing the Civic-DID;
    ("wait", reason)      — approval still pending, rate-limited, or a server-side failure:
                            asking again later can succeed;
    ("refused", reason)   — any other answer: waiting will not fix it.
    """
    civic = body.get("civic_did")
    if status in (201, 409) and isinstance(civic, str):
        return "issued", civic
    error = body.get("error")
    if status == 403 and error == "portal_approval_required":
        return "wait", "portal_approval_required"
    if status == 429 or 500 <= status <= 599:
        return "wait", f"grid_busy_http_{status}"
    return "refused", f"http_{status} {error}"


def _json(resp: httpx.Response) -> dict[str, Any]:
    try:
        body = resp.json() if resp.content else {}
    except ValueError:  # an HTML error page from a proxy in front of the Grid
        return {}
    return body if isinstance(body, dict) else {}


async def _request_civic_did_once(
    client: httpx.AsyncClient, grid_url: str, nous_did: str, key: SigningKey,
) -> tuple[str, str | None]:
    """One issuance attempt: classify()'s answer; a network failure is ("wait", ...)."""
    signature = jwt.PyJWS().encode(
        NOUS_CIVIC_OATH.encode("utf-8"), _signing_key_to_pem(key), algorithm="EdDSA",
    )
    try:
        resp = await client.post(
            f"{grid_url}/api/v1/registry/civic-did/request",
            json={
                "existence_did": nous_did,
                "civic_oath": NOUS_CIVIC_OATH,
                "existence_public_key_jwk": public_jwk(key),
                "existence_key_signature": signature,
            },
            timeout=10.0,
        )
    except httpx.TransportError as e:
        return "wait", f"grid_unreachable ({type(e).__name__})"
    return classify(resp.status_code, _json(resp))


async def _register_token(
    client: httpx.AsyncClient, grid_url: str, nous_did: str, civic_did: str, key: SigningKey,
) -> str | None:
    """Register this Brain's key as its bearer-token key (idempotent for the same key).
    None when done; a reason when the Grid cannot answer now (ask again)."""
    now = int(time.time())
    body = {
        "brain_did": nous_did,
        "civic_did": civic_did,
        "public_key_jwk": public_jwk(key),
        "issued_at": now,
        "expires_at": now + TOKEN_TTL_SECONDS,
    }
    # The Grid verifies against JSON.stringify of these fields in this order.
    canonical = json.dumps(body, separators=(",", ":")).encode("utf-8")
    signature = _b64url_no_pad(key.sign(canonical).signature)
    try:
        resp = await client.post(
            f"{grid_url}/api/v1/brain/token/register", json={**body, "signature": signature}, timeout=10.0,
        )
    except httpx.TransportError as e:
        return f"grid_unreachable ({type(e).__name__})"
    if resp.status_code == 200:
        return None
    if resp.status_code == 429 or 500 <= resp.status_code <= 599:
        return f"grid_busy_http_{resp.status_code}"
    raise EnrollmentError(f"brain token registration refused: http_{resp.status_code} {_json(resp).get('error')}")


async def enroll(
    *,
    grid_url: str,
    nous_did: str,
    data_dir: str,
    key: SigningKey,
    client: httpx.AsyncClient | None = None,
    poll_seconds: float = APPROVAL_POLL_SECONDS,
) -> str:
    """Obtain this Nous's Civic-DID and register the Brain key. Returns the Civic-DID.

    Waits (polling) while the Portal registration is still unapproved, logging the
    public key the sponsor must file. Raises EnrollmentError on any other refusal.
    """
    owns_client = client is None
    client = client or httpx.AsyncClient()
    try:
        civic_did = load_cached_civic_did(data_dir)
        announced: set[str] = set()
        while civic_did is None:
            outcome, detail = await _request_civic_did_once(client, grid_url, nous_did, key)
            if outcome == "issued":
                civic_did = detail
            elif outcome == "refused":
                raise EnrollmentError(f"civic-did request refused for {nous_did}: {detail}")
            else:
                detail = detail or "unknown"
                if detail not in announced:
                    if detail == "portal_approval_required":
                        log.warning(
                            "[Brain] %s has no approved registration yet. File one in the Portal "
                            "(Account → Register a Nous) with this Brain public key: %s — waiting for approval…",
                            nous_did, public_key_x(key),
                        )
                    else:
                        log.warning("[Brain] The Grid cannot answer now (%s); trying again every %ss…",
                                    detail, poll_seconds)
                    announced.add(detail)
                await asyncio.sleep(poll_seconds)
        while (busy := await _register_token(client, grid_url, nous_did, civic_did, key)) is not None:
            log.warning("[Brain] Token registration must wait (%s); trying again in %ss…", busy, poll_seconds)
            await asyncio.sleep(poll_seconds)
        (Path(data_dir) / CIVIC_DID_FILENAME).write_text(civic_did)
        return civic_did
    finally:
        if owns_client:
            await client.aclose()
