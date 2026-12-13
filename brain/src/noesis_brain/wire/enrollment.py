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

D-PQC-06: the Brain also holds an ML-DSA-44 bearer-token key (`brain-token-pq.key`, a 32-byte
seed, mode 0600) and binds it once with `bind_pq_key`, a request signed by both keys. Bound, its
bearer tokens are signed with ML-DSA-44 and the Grid refuses its Ed25519 tokens. A Grid that has
no such route (404, or the 401 `did_required` an old Grid gives an unknown route; deployed before D-PQC-06) keeps the Brain on Ed25519 tokens.

D-PQC-07: the sponsor files the Brain's **key code** — its Ed25519 public key, a dot, and its
ML-DSA-44 key's RFC 7638 thumbprint (`public_key_code`; also written to `brain-key-code` for the
app to show). The Civic-DID request adds the **hybrid oath**: both keys sign the oath text with
this Nous and that ML-DSA key (`oath_v2_message`). A Grid issues an approval filed by key code
only on it, and the Brain's token row then starts with the ML-DSA key bound.

D-PQC-09: the Brain also holds an ML-KEM-768 key (`brain-kem.key`, a 64-byte seed d‖z, mode
0600 — the same file the Rust Brain reads) for hybrid whispers and P2P offers. `bind_kem_key`
binds its public key once with a request signed by the Ed25519 key, and by the ML-DSA token key
too when that one is bound. A KEM key cannot sign, so there is no proof of possession: a Brain
that binds a key it does not hold only makes mail to itself unreadable to itself. A Grid without
the route (404) keeps the Brain classical. Unlike the token key, a refusal does NOT stop the
Brain: it logs it and stays classical (whispers and P2P still work, without the ML-KEM half).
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
from nacl.signing import SigningKey

from noesis_brain.crypto import suite
from noesis_brain.wire.token_manager import (
    TOKEN_TTL_SECONDS,
    _b64url_no_pad,
)

log = logging.getLogger(__name__)

KEY_FILENAME = "brain-wire.key"
PQ_KEY_FILENAME = "brain-token-pq.key"
PQ_BIND_PURPOSE = "noesis-brain-pq-key-v1"
KEM_KEY_FILENAME = "brain-kem.key"
KEM_BIND_PURPOSE = "noesis-brain-kem-key-v1"
CIVIC_DID_FILENAME = "civic-did"
KEY_CODE_FILENAME = "brain-key-code"
OATH_V2_PURPOSE = "noesis-civic-oath-v2"
NOUS_CIVIC_OATH = "I pledge to uphold the Genesis Grid civic charter."
APPROVAL_POLL_SECONDS = 30.0


class EnrollmentError(RuntimeError):
    """The Grid refused enrolment for a reason waiting will not fix."""


def _reject_symlink(path: Path) -> None:
    """Refuse symlink targets on Brain enrollment key/cache files (P-BRAINFS-01)."""
    if os.path.islink(path):
        raise ValueError(f"Refusing symlink enrollment path: {path}")


def _write_private_bytes(path: Path, data: bytes, *, exclusive: bool) -> None:
    """Write owner-only (0o600) file refusing symlinks (P-BRAINFS-01)."""
    _reject_symlink(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    flags = os.O_WRONLY | os.O_CREAT | (os.O_EXCL if exclusive else os.O_TRUNC) | getattr(os, "O_NOFOLLOW", 0)
    fd = os.open(path, flags, 0o600)
    with os.fdopen(fd, "wb") as f:
        os.fchmod(fd, 0o600)
        f.write(data)
    if not os.path.islink(path):
        os.chmod(path, 0o600)


def key_path(data_dir: str) -> Path:
    return Path(data_dir) / KEY_FILENAME


def load_or_create_brain_key(data_dir: str) -> SigningKey:
    """Return this Brain's Ed25519 key, creating it (mode 0600) on first use."""
    path = key_path(data_dir)
    _reject_symlink(path)
    if path.exists():
        os.chmod(path, 0o600)
        return SigningKey(path.read_bytes())
    key = SigningKey.generate()
    _write_private_bytes(path, bytes(key), exclusive=True)
    return key


def public_key_x(key: SigningKey) -> str:
    """The public key as the JWK `x` value — what the sponsor enters in the Portal."""
    return _b64url_no_pad(bytes(key.verify_key))


def public_jwk(key: SigningKey) -> dict[str, str]:
    return suite.public_jwk(key)


def public_key_code(key: SigningKey, pq_key: Any) -> str:
    """The key code the sponsor files (P-OATHPQ-01): the Ed25519 `x`, a dot, the ML-DSA-44 thumbprint."""
    return f"{public_key_x(key)}.{suite.pq_kid(pq_key)}"


def write_key_code(data_dir: str, key: SigningKey, pq_key: Any) -> str:
    """Write the key code (mode 0600) where the app reads it; return it."""
    code = public_key_code(key, pq_key)
    path = Path(data_dir) / KEY_CODE_FILENAME
    _reject_symlink(path)
    if not path.exists() or path.read_text(encoding="utf-8").strip() != code:
        _write_private_bytes(path, (code + "\n").encode("utf-8"), exclusive=False)
    else:
        os.chmod(path, 0o600)
    return code


def load_cached_civic_did(data_dir: str) -> str | None:
    path = Path(data_dir) / CIVIC_DID_FILENAME
    _reject_symlink(path)
    return path.read_text(encoding="utf-8").strip() or None if path.exists() else None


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


def oath_v2_message(nous_did: str, pq_key: Any) -> bytes:
    """The text both hybrid oath signatures cover:
    JSON.stringify({purpose, existence_did, civic_oath, pq_public_key_jwk})."""
    return json.dumps(
        {
            "purpose": OATH_V2_PURPOSE,
            "existence_did": nous_did,
            "civic_oath": NOUS_CIVIC_OATH,
            "pq_public_key_jwk": suite.pq_public_jwk(pq_key),
        },
        separators=(",", ":"),
    ).encode("utf-8")


def civic_did_request_body(nous_did: str, key: SigningKey, pq_key: Any | None) -> dict[str, Any]:
    """The Civic-DID request: the Ed25519 oath (every Grid checks it) and, with an ML-DSA-44 key,
    the hybrid oath (D-PQC-07; a Grid before it ignores the extra fields)."""
    body: dict[str, Any] = {
        "existence_did": nous_did,
        "civic_oath": NOUS_CIVIC_OATH,
        "existence_public_key_jwk": public_jwk(key),
        "existence_key_signature": suite.sign_compact(key, NOUS_CIVIC_OATH.encode("utf-8")),
    }
    if pq_key is not None:
        message = oath_v2_message(nous_did, pq_key)
        body["pq_public_key_jwk"] = suite.pq_public_jwk(pq_key)
        body["oath_signature"] = _b64url_no_pad(key.sign(message).signature)
        body["oath_signature_pq"] = _b64url_no_pad(suite.pq_sign(pq_key, message))
    return body


async def _request_civic_did_once(
    client: httpx.AsyncClient, grid_url: str, nous_did: str, key: SigningKey, pq_key: Any | None = None,
) -> tuple[str, str | None]:
    """One issuance attempt: classify()'s answer; a network failure is ("wait", ...)."""
    try:
        resp = await client.post(
            f"{grid_url}/api/v1/registry/civic-did/request",
            json=civic_did_request_body(nous_did, key, pq_key),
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
    pq_key: Any | None = None,
    client: httpx.AsyncClient | None = None,
    poll_seconds: float = APPROVAL_POLL_SECONDS,
) -> str:
    """Obtain this Nous's Civic-DID and register the Brain key. Returns the Civic-DID.

    Waits (polling) while the Portal registration is still unapproved, logging the
    key code the sponsor must file (the Ed25519 key alone without `pq_key`). Raises
    EnrollmentError on any other refusal.
    """
    owns_client = client is None
    client = client or httpx.AsyncClient()
    try:
        civic_did = load_cached_civic_did(data_dir)
        announced: set[str] = set()
        while civic_did is None:
            outcome, detail = await _request_civic_did_once(client, grid_url, nous_did, key, pq_key)
            if outcome == "issued":
                civic_did = detail
            elif outcome == "refused":
                raise EnrollmentError(f"civic-did request refused for {nous_did}: {detail}")
            else:
                detail = detail or "unknown"
                if detail not in announced:
                    if detail == "portal_approval_required":
                        log.warning(
                            "[Brain] %s has no approved registration yet. File one in Nous for Mac "
                            "(My Nous → Register a Nous) with this Brain key code: %s — waiting for approval…",
                            nous_did, public_key_x(key) if pq_key is None else public_key_code(key, pq_key),
                        )
                    else:
                        log.warning("[Brain] The Grid cannot answer now (%s); trying again every %ss…",
                                    detail, poll_seconds)
                    announced.add(detail)
                await asyncio.sleep(poll_seconds)
        while (busy := await _register_token(client, grid_url, nous_did, civic_did, key)) is not None:
            log.warning("[Brain] Token registration must wait (%s); trying again in %ss…", busy, poll_seconds)
            await asyncio.sleep(poll_seconds)
        _write_private_bytes(Path(data_dir) / CIVIC_DID_FILENAME, civic_did.encode("utf-8"), exclusive=False)
        return civic_did
    finally:
        if owns_client:
            await client.aclose()



# ── D-PQC-06: the ML-DSA-44 bearer-token key ────────────────────────────────────────────────


def load_or_create_pq_key(data_dir: str) -> Any:
    """Return this Brain's ML-DSA-44 token key, creating its seed (mode 0600) on first use."""
    path = Path(data_dir) / PQ_KEY_FILENAME
    _reject_symlink(path)
    if path.exists():
        os.chmod(path, 0o600)
        return suite.pq_key_from_seed(path.read_bytes())
    seed = os.urandom(suite.PQ_SEED_BYTES)
    _write_private_bytes(path, seed, exclusive=True)
    return suite.pq_key_from_seed(seed)


def pq_bind_message(nous_did: str, pq_key: Any, now: int) -> bytes:
    """The text both signatures cover: JSON.stringify({purpose, brain_did, pq_public_key_jwk, issued_at})."""
    return json.dumps(
        {"purpose": PQ_BIND_PURPOSE, "brain_did": nous_did, "pq_public_key_jwk": suite.pq_public_jwk(pq_key), "issued_at": now},
        separators=(",", ":"),
    ).encode("utf-8")


def pq_bind_body(nous_did: str, key: SigningKey, pq_key: Any, now: int) -> dict[str, Any]:
    """The register-pq request: the fields, the Ed25519 signature and the ML-DSA-44 one."""
    message = pq_bind_message(nous_did, pq_key, now)
    return {
        "brain_did": nous_did,
        "pq_public_key_jwk": suite.pq_public_jwk(pq_key),
        "issued_at": now,
        "signature": _b64url_no_pad(key.sign(message).signature),
        "signature_pq": _b64url_no_pad(suite.pq_sign(pq_key, message)),
    }


def classify_pq_bind(status: int, body: dict[str, Any]) -> tuple[str, str | None]:
    """What a Grid answer to register-pq means (P-BRAINPQ-03).

    ("bound", None)     — 200: sign bearer tokens with the ML-DSA-44 key;
    ("legacy", None)    — 404, or 401 `did_required`: a Grid without the route (before D-PQC-06;
                          one that answers an unknown route with its DID gate's 401): keep Ed25519
                          tokens. A Grid that has the route never says `did_required` here (the
                          route is public), so this cannot hide a refusal;
    ("wait", reason)    — rate-limited or a server-side failure: ask again;
    ("refused", reason) — anything else (another key already bound, a revoked Brain): waiting
                          will not fix it, and Ed25519 tokens would be refused too.
    """
    if status == 200:
        return "bound", None
    if status == 404 or (status == 401 and body.get("error") == "did_required"):
        return "legacy", None
    if status == 429 or 500 <= status <= 599:
        return "wait", f"grid_busy_http_{status}"
    return "refused", f"http_{status} {body.get('error')}"


async def bind_pq_key(
    *,
    grid_url: str,
    nous_did: str,
    key: SigningKey,
    pq_key: Any,
    client: httpx.AsyncClient | None = None,
    poll_seconds: float = APPROVAL_POLL_SECONDS,
) -> bool:
    """Bind the ML-DSA-44 token key (idempotent for the same key). True: sign tokens with it;
    False: the Grid has no such route. Waits while the Grid cannot answer; raises EnrollmentError
    on a refusal."""
    owns_client = client is None
    client = client or httpx.AsyncClient()
    try:
        while True:
            body = pq_bind_body(nous_did, key, pq_key, int(time.time()))
            try:
                resp = await client.post(f"{grid_url}/api/v1/brain/token/register-pq", json=body, timeout=10.0)
                outcome, detail = classify_pq_bind(resp.status_code, _json(resp))
            except httpx.TransportError as e:
                outcome, detail = "wait", f"grid_unreachable ({type(e).__name__})"
            if outcome == "bound":
                return True
            if outcome == "legacy":
                log.warning("[Brain] The Grid has no ML-DSA token-key route; bearer tokens stay Ed25519")
                return False
            if outcome == "refused":
                raise EnrollmentError(f"ML-DSA token key refused for {nous_did}: {detail}")
            log.warning("[Brain] Token-key binding must wait (%s); trying again in %ss…", detail, poll_seconds)
            await asyncio.sleep(poll_seconds)
    finally:
        if owns_client:
            await client.aclose()


# ── D-PQC-09: the ML-KEM-768 key for hybrid whispers and P2P offers ───────────────────────────


def load_or_create_kem_key(data_dir: str) -> Any:
    """Return this Brain's ML-KEM-768 key, creating its 64-byte seed (mode 0600) on first use."""
    path = Path(data_dir) / KEM_KEY_FILENAME
    _reject_symlink(path)
    if path.exists():
        os.chmod(path, 0o600)
        return suite.kem_key_from_seed(path.read_bytes())
    seed = os.urandom(suite.KEM_SEED_BYTES)
    _write_private_bytes(path, seed, exclusive=True)
    return suite.kem_key_from_seed(seed)


def kem_bind_message(nous_did: str, kem_key: Any, now: int) -> bytes:
    """The text the signatures cover: JSON.stringify({purpose, brain_did, kem_public_key_jwk, issued_at})."""
    return json.dumps(
        {"purpose": KEM_BIND_PURPOSE, "brain_did": nous_did, "kem_public_key_jwk": suite.kem_public_jwk(kem_key), "issued_at": now},
        separators=(",", ":"),
    ).encode("utf-8")


def kem_bind_body(nous_did: str, key: SigningKey, pq_key: Any | None, kem_key: Any, now: int) -> dict[str, Any]:
    """The register-kem request: the fields, the Ed25519 signature, and the ML-DSA-44 one when
    `pq_key` is given (the Grid requires it once a token key is bound)."""
    message = kem_bind_message(nous_did, kem_key, now)
    body: dict[str, Any] = {
        "brain_did": nous_did,
        "kem_public_key_jwk": suite.kem_public_jwk(kem_key),
        "issued_at": now,
        "signature": _b64url_no_pad(key.sign(message).signature),
    }
    if pq_key is not None:
        body["signature_pq"] = _b64url_no_pad(suite.pq_sign(pq_key, message))
    return body


def classify_kem_bind(status: int, body: dict[str, Any]) -> tuple[str, str | None]:
    """What a Grid answer to register-kem means (P-KEMPQ-03).

    ("bound", None)     — 200: open only hybrid mail from now on;
    ("legacy", None)    — 404: a Grid without the route (before D-PQC-09): stay classical;
    ("wait", reason)    — rate-limited or a server-side failure: ask again;
    ("refused", reason) — anything else (another KEM key already bound, a revoked Brain).
    """
    if status == 200:
        return "bound", None
    if status == 404:
        return "legacy", None
    if status == 429 or 500 <= status <= 599:
        return "wait", f"grid_busy_http_{status}"
    return "refused", f"http_{status} {body.get('error')}"


async def bind_kem_key(
    *,
    grid_url: str,
    nous_did: str,
    key: SigningKey,
    pq_key: Any | None,
    kem_key: Any,
    client: httpx.AsyncClient | None = None,
    poll_seconds: float = APPROVAL_POLL_SECONDS,
) -> bool:
    """Bind the ML-KEM-768 key (idempotent for the same key). True: the Grid holds it — take only
    hybrid mail. False: the Grid has no such route, or refused it — stay classical (logged; the
    Brain keeps running). Waits while the Grid cannot answer."""
    owns_client = client is None
    client = client or httpx.AsyncClient()
    try:
        while True:
            body = kem_bind_body(nous_did, key, pq_key, kem_key, int(time.time()))
            try:
                resp = await client.post(f"{grid_url}/api/v1/brain/token/register-kem", json=body, timeout=10.0)
                outcome, detail = classify_kem_bind(resp.status_code, _json(resp))
            except httpx.TransportError as e:
                outcome, detail = "wait", f"grid_unreachable ({type(e).__name__})"
            if outcome == "bound":
                return True
            if outcome == "legacy":
                log.warning("[Brain] The Grid has no ML-KEM key route; whispers and P2P stay classical")
                return False
            if outcome == "refused":
                log.error("[Brain] ML-KEM key refused for %s (%s); whispers and P2P stay classical", nous_did, detail)
                return False
            log.warning("[Brain] KEM-key binding must wait (%s); trying again in %ss…", detail, poll_seconds)
            await asyncio.sleep(poll_seconds)
    finally:
        if owns_client:
            await client.aclose()
