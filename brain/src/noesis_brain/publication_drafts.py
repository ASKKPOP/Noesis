"""Owner-local publication drafts and prepared exact withdrawal reconciliation."""

from __future__ import annotations

import hashlib
import json
import re
from typing import Any
from collections.abc import Awaitable, Callable

from noesis_brain.telos.profile import GoalProfile
from noesis_brain.telos.types import GoalStatus

_SCHEMA = """CREATE TABLE IF NOT EXISTS publication_drafts(
 send_key TEXT PRIMARY KEY, did TEXT NOT NULL, draft_json TEXT NOT NULL, revoked INTEGER NOT NULL
);"""
_CLOSURE_SCHEMA = """CREATE TABLE IF NOT EXISTS publication_closures(
 send_key TEXT PRIMARY KEY, did TEXT NOT NULL, confirmed INTEGER NOT NULL, receipt_json TEXT
);"""
_BINDING_FIELDS = {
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
_SCOPE = tuple[str, str, str]
Call = Callable[[dict[str, Any]], Awaitable[tuple[int, Any] | None]]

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


def _goal_current(profile: GoalProfile, draft: dict[str, Any]) -> bool:
    return any(
        goal.id == draft["goal_id"]
        and goal.revision == draft["goal_revision"]
        and goal.status == GoalStatus.ACTIVE
        for goal in profile.manager.all_goals()
    )


def _current(profile: GoalProfile, draft: dict[str, Any], scope: _SCOPE | None) -> bool:
    return scope == (draft["grid_name"], draft["grid_origin"], draft["sender"]) and _goal_current(
        profile, draft
    )


def drafts(
    profile: GoalProfile, scope: tuple[str, str, str] | None, command: dict[str, Any] | None = None
) -> dict[str, Any]:
    """P-GOALPUBLISH-03: exact active local goal revisions and joined scope; revoke is durable."""
    conn = profile.conn
    conn.execute(_SCHEMA)
    conn.execute(_CLOSURE_SCHEMA)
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
            if revoked or not _goal_current(profile, draft):
                conn.execute(
                    "INSERT OR IGNORE INTO publication_closures VALUES (?,?,0,NULL)",
                    (draft["send_key"], profile.did),
                )
            closure = conn.execute(
                "SELECT confirmed,receipt_json FROM publication_closures WHERE send_key=? AND did=?",
                (draft["send_key"], profile.did),
            ).fetchone()
            rows.append(
                {
                    **draft,
                    "closure_state": "confirmed"
                    if closure and closure[0]
                    else "pending"
                    if closure
                    else "none",
                    "closure_receipt": json.loads(closure[1]) if closure and closure[1] else None,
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


def remote_closure(draft: dict[str, Any], value: Any) -> tuple[str, Any] | None:
    """P-GOALPUBCLOSE-02 only an exact current private receipt establishes withdrawal."""
    if (
        not isinstance(value, dict)
        or set(value) != {"consent", "receipt"}
        or not isinstance(value["consent"], dict)
    ):
        return None
    c = value["consent"]
    if set(c) != _BINDING_FIELDS | {"approved_tick", "revision", "state"} or any(
        c[k] != draft[k] for k in _BINDING_FIELDS
    ):
        return None
    if (
        type(c["work_revision"]) is not int
        or type(c["expiry_tick"]) is not int
        or type(c["approved_tick"]) is not int
        or not 0 <= c["approved_tick"] < c["expiry_tick"]
        or type(c["revision"]) is not int
    ):
        return None
    state = c["state"]
    if not isinstance(state, str) or (state, c["revision"]) not in {("approved", 1), ("revoked", 2)}:
        return None
    receipt = value["receipt"]
    if receipt is not None:
        if (
            not isinstance(receipt, dict)
            or set(receipt) != {"send_key", "post_id", "posted_tick", "content_hash"}
            or receipt["send_key"] != draft["send_key"]
            or receipt["content_hash"] != draft["content_hash"]
            or not isinstance(receipt["post_id"], str)
            or not _UUID.fullmatch(receipt["post_id"])
            or type(receipt["posted_tick"]) is not int
            or not c["approved_tick"] <= receipt["posted_tick"] < draft["expiry_tick"]
        ):
            return None
    return state, receipt


def closure_draft(profile: GoalProfile, scope: _SCOPE | None, key: str) -> dict[str, Any] | None:
    snapshot = drafts(profile, scope)
    return next(
        (
            row
            for row in snapshot["drafts"]
            if row["send_key"] == key
            and scope == (row["grid_name"], row["grid_origin"], row["sender"])
            and row["closure_state"] in {"pending", "confirmed"}
        ),
        None,
    )


def confirm_closure(
    profile: GoalProfile, scope: _SCOPE, key: str, draft: dict[str, Any], result: Any
) -> bool:
    confirmed = remote_closure(draft, result)
    if confirmed is None or confirmed[0] != "revoked":
        return False
    conn = profile.conn
    conn.execute("BEGIN IMMEDIATE")
    try:
        profile.refresh()
        row = conn.execute(
            "SELECT draft_json,revoked FROM publication_drafts WHERE send_key=? AND did=?",
            (key, profile.did),
        ).fetchone()
        if not row:
            conn.rollback()
            return False
        held = json.loads(row[0])
        if (
            not _valid(held)
            or any(held[k] != draft[k] for k in _FIELDS)
            or scope != (held["grid_name"], held["grid_origin"], held["sender"])
            or (not row[1] and _goal_current(profile, held))
        ):
            conn.rollback()
            return False
        current = conn.execute(
            "SELECT confirmed,receipt_json FROM publication_closures WHERE send_key=? AND did=?",
            (key, profile.did),
        ).fetchone()
        if not current:
            conn.rollback()
            return False
        receipt = json.dumps(confirmed[1]) if confirmed[1] is not None else None
        if current[0]:
            conn.commit()
            return bool((json.loads(current[1]) if current[1] else None) == confirmed[1])
        conn.execute(
            "UPDATE publication_closures SET confirmed=1,receipt_json=? WHERE send_key=? AND did=?",
            (receipt, key, profile.did),
        )
        conn.commit()
        return True
    except BaseException:
        conn.rollback()
        raise


async def reconcile_closure(
    profile: GoalProfile, scope: _SCOPE, key: str, call: Call, *, activated: bool
) -> str:
    """No publish path. Retry only an exact withdrawal of the prior owner's approval."""
    if not activated:
        return "inactive"
    draft = closure_draft(profile, scope, key)
    if draft is None:
        return "held"
    if draft["closure_state"] == "confirmed":
        return "revoked"
    result = await call({"action": "status", "sender": draft["sender"], "send_key": key})
    if result is None or result[0] != 200:
        return "pending"
    remote = remote_closure(draft, result[1])
    if remote is None:
        return "pending"
    if remote[0] == "revoked":
        return "revoked" if confirm_closure(profile, scope, key, draft, result[1]) else "pending"
    # Recheck the durable local closure and exact binding before transport.
    now = closure_draft(profile, scope, key)
    if now is None or now["closure_state"] != "pending" or any(now[k] != draft[k] for k in _FIELDS):
        return "held"
    binding = {k: draft[k] for k in _BINDING_FIELDS}
    response = await call({"action": "withdraw", "revision": 1, **binding})
    return (
        "revoked"
        if response
        and response[0] == 200
        and confirm_closure(profile, scope, key, draft, response[1])
        else "pending"
    )
