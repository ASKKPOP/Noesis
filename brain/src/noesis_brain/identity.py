"""
brain/src/noesis_brain/identity.py

The Nous ID a Brain goes by when NOUS_DID is not given (operator 2026-12-02 fix).

The Grid accepts a Nous's existence-DID only as `did:noesis:nous:<id>`
(grid/src/util/id-patterns.ts NOUS_EXISTENCE_DID_RE); the Portal filing and the
Civic-DID request must name that same ID. The three system agents keep their own
`did:noesis:<name>` (SYSTEM_AGENT_DID_RE). P-ENROLL-01.
"""

from __future__ import annotations

import os
import re

SYSTEM_AGENTS = frozenset({"sophia", "hermes", "themis"})
MANIFEST_DID_RE = re.compile(r"^did:[a-z0-9]+:[a-z0-9:_-]{1,128}$")


def slugify_nous_name(name: str) -> str:
    """Lowercase + collapse non-[a-z0-9_-] chars to '-'; strip leading/trailing dashes."""
    return re.sub(r"[^a-z0-9_-]+", "-", name.lower()).strip("-")


def safe_nous_socket_slug(name: str) -> str:
    """Validated non-empty slug for Unix socket and wire-queue filenames (P-RPCSOCK-01)."""
    slug = slugify_nous_name(name)
    if not slug:
        raise ValueError(f"NOUS_NAME {name!r} has no letters or digits for socket filename")
    return slug


def did_safe_stem(did: str, *, empty: str = "unknown") -> str:
    """Return `did.replace(':', '_')` while rejecting path-traversal / unsafe DID strings (P-FORKIMP-01).

    Preserves 100% parity with `brain/parity/fixtures/sqlite.json` (`did.replace(":", "_")`)
    for all valid DIDs while raising `ValueError` on `/`, `\\`, `..`, NUL, control characters,
    or empty / leading-dot colon segments.
    """
    if not isinstance(did, str):
        raise ValueError(f"Invalid DID type: {type(did).__name__}")
    if not did:
        return empty
    if "/" in did or "\\" in did or ".." in did or "\x00" in did:
        raise ValueError(f"Unsafe path characters in DID: {did!r}")
    if any(ord(ch) < 32 or ord(ch) == 127 for ch in did):
        raise ValueError(f"Control characters not permitted in DID: {did!r}")
    for seg in did.split(":"):
        if not seg or seg.startswith("."):
            raise ValueError(f"Empty or leading-dot segment in DID: {did!r}")
    return did.replace(":", "_")


def validate_manifest_did(did: object) -> str:
    """Validate `manifest['nous_existence_did']` syntax and path safety (P-FORKIMP-01)."""
    if not isinstance(did, str) or not MANIFEST_DID_RE.fullmatch(did) or ".." in did:
        raise ValueError(f"Invalid manifest nous_existence_did: {did!r}")
    did_safe_stem(did)
    return did


def default_nous_did(name: str) -> str:
    """`did:noesis:nous:<slug>`, or `did:noesis:<name>` for a system agent."""
    slug = slugify_nous_name(name)
    if not slug:
        raise ValueError(f"NOUS_NAME {name!r} has no letters or digits to make a Nous ID from")
    return f"did:noesis:{slug}" if slug in SYSTEM_AGENTS else f"did:noesis:nous:{slug}"


def nous_did_from_env(name: str) -> str:
    """NOUS_DID when set, else the default for this name."""
    return os.environ.get("NOUS_DID", "").strip() or default_nous_did(name)
