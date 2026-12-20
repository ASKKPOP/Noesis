"""Owner-local publication drafts. Storage and preview only; no wire dispatch path."""

from __future__ import annotations

import hashlib
import json
import re
from typing import Any

from noesis_brain.telos.profile import GoalProfile
from noesis_brain.telos.types import GoalStatus

_SCHEMA = """CREATE TABLE IF NOT EXISTS publication_drafts(
 send_key TEXT PRIMARY KEY, did TEXT NOT NULL, draft_json TEXT NOT NULL, revoked INTEGER NOT NULL
);"""
_UUID = re.compile(r"[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}")
_HEX = re.compile(r"[0-9a-f]{64}")
_FIELDS = {
    "did",
    "goal_id",
    "goal_revision",
    "grid_name",
    "grid_origin",
    "sender",
    "community_id",
    "work_id",
    "work_revision",
    "send_key",
    "content_hash",
    "charter_hash",
    "policy",
    "expiry_tick",
}


def _version(value: Any) -> bool:
    return type(value) is int and 0 < value < 2**53


def _valid(d: dict[str, Any]) -> bool:
    if set(d) != _FIELDS or any(
        not isinstance(d[name], str)
        for name in _FIELDS - {"goal_revision", "work_revision", "expiry_tick"}
    ):
        return False
    if any(not _version(d[name]) for name in ("goal_revision", "work_revision", "expiry_tick")):
        return False
    if not all(
        _UUID.fullmatch(d[name]) for name in ("community_id", "work_id", "send_key")
    ) or not _HEX.fullmatch(d["charter_hash"]):
        return False
    body = f"Work Card {d['work_id']} was independently verified and completed (revision {d['work_revision']})."
    return bool(
        d["policy"] == "work-completion-v1"
        and d["content_hash"] == hashlib.sha256(body.encode()).hexdigest()
    )


def _current(
    profile: GoalProfile, draft: dict[str, Any], scope: tuple[str, str, str] | None
) -> bool:
    return scope == (draft["grid_name"], draft["grid_origin"], draft["sender"]) and any(
        goal.id == draft["goal_id"]
        and goal.revision == draft["goal_revision"]
        and goal.status == GoalStatus.ACTIVE
        for goal in profile.manager.all_goals()
    )


def drafts(
    profile: GoalProfile, scope: tuple[str, str, str] | None, command: dict[str, Any] | None = None
) -> dict[str, Any]:
    """P-GOALPUBLISH-03: exact active local goal revisions and joined scope; revoke is durable."""
    conn = profile.conn
    conn.execute(_SCHEMA)
    conn.execute("BEGIN IMMEDIATE")
    try:
        profile.refresh()
        if command is not None:
            if not isinstance(command, dict) or command.get("did") != profile.did:
                raise ValueError("invalid publication draft")
            action = command.get("action")
            if action == "save":
                draft = {k: v for k, v in command.items() if k != "action"}
                if not _valid(draft) or not _current(profile, draft, scope):
                    raise ValueError("stale publication draft")
                previous = conn.execute(
                    "SELECT did,draft_json FROM publication_drafts WHERE send_key=?",
                    (draft["send_key"],),
                ).fetchone()
                if previous:
                    if previous[0] != profile.did or json.loads(previous[1]) != draft:
                        raise ValueError("publication key already bound")
                else:
                    conn.execute(
                        "INSERT INTO publication_drafts VALUES (?,?,?,0)",
                        (draft["send_key"], profile.did, json.dumps(draft)),
                    )
            elif (
                action == "revoke"
                and set(command) == {"action", "did", "send_key"}
                and isinstance(command["send_key"], str)
            ):
                if (
                    conn.execute(
                        "UPDATE publication_drafts SET revoked=1 WHERE did=? AND send_key=?",
                        (profile.did, command["send_key"]),
                    ).rowcount
                    != 1
                ):
                    raise ValueError("unknown publication draft")
            else:
                raise ValueError("invalid publication draft")
        rows = []
        for raw, revoked in conn.execute(
            "SELECT draft_json,revoked FROM publication_drafts WHERE did=? ORDER BY rowid",
            (profile.did,),
        ):
            draft = json.loads(raw)
            if not _valid(draft) or draft["did"] != profile.did:
                raise ValueError("invalid publication draft storage")
            rows.append(
                {
                    **draft,
                    "state": "revoked"
                    if revoked
                    else "draft"
                    if _current(profile, draft, scope)
                    else "held",
                }
            )
        conn.commit()
        return {
            "did": profile.did,
            "publication_active": False,
            "drafts": rows,
            "scope": dict(zip(("grid_name", "grid_origin", "sender"), scope, strict=True))
            if scope
            else None,
        }
    except BaseException:
        conn.rollback()
        raise
