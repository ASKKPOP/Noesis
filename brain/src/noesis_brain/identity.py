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


def slugify_nous_name(name: str) -> str:
    """Lowercase + collapse non-[a-z0-9_-] chars to '-'; strip leading/trailing dashes."""
    return re.sub(r"[^a-z0-9_-]+", "-", name.lower()).strip("-")


def default_nous_did(name: str) -> str:
    """`did:noesis:nous:<slug>`, or `did:noesis:<name>` for a system agent."""
    slug = slugify_nous_name(name)
    if not slug:
        raise ValueError(f"NOUS_NAME {name!r} has no letters or digits to make a Nous ID from")
    return f"did:noesis:{slug}" if slug in SYSTEM_AGENTS else f"did:noesis:nous:{slug}"


def nous_did_from_env(name: str) -> str:
    """NOUS_DID when set, else the default for this name."""
    return os.environ.get("NOUS_DID", "").strip() or default_nous_did(name)
