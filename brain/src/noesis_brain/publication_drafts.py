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
_SEND_SCHEMA = """CREATE TABLE IF NOT EXISTS publication_sends(
 send_key TEXT PRIMARY KEY, did TEXT NOT NULL, receipt_json TEXT
);"""
_POLL_SCHEMA = (
    "CREATE TABLE IF NOT EXISTS publication_poll(did TEXT PRIMARY KEY,last_key TEXT NOT NULL);"
)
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
    conn.execute(_SEND_SCHEMA)
    conn.execute(_POLL_SCHEMA)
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
            send = conn.execute(
                "SELECT receipt_json FROM publication_sends WHERE send_key=? AND did=?",
                (draft["send_key"], profile.did),
            ).fetchone()
            rows.append(
                {
                    "send_state": "confirmed"
                    if send and send[0]
                    else "closed"
                    if send and closure and closure[0]
                    else "pending"
                    if send
                    else "none",
                    "send_receipt": json.loads(send[0]) if send and send[0] else None,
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
    if not isinstance(state, str) or (state, c["revision"]) not in {
        ("approved", 1),
        ("revoked", 2),
    }:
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
        ):
            conn.rollback()
            return False
        # An exact remote revoked grant is authoritative even when the local owner
        # withdrew from another client. Persist that terminal state and any receipt.
        conn.execute(
            "UPDATE publication_drafts SET revoked=1 WHERE send_key=? AND did=?", (key, profile.did)
        )
        conn.execute(
            "INSERT OR IGNORE INTO publication_closures VALUES (?,?,0,NULL)", (key, profile.did)
        )
        current = conn.execute(
            "SELECT confirmed,receipt_json FROM publication_closures WHERE send_key=? AND did=?",
            (key, profile.did),
        ).fetchone()
        known = conn.execute(
            "SELECT receipt_json FROM publication_sends WHERE send_key=? AND did=?",
            (key, profile.did),
        ).fetchone()
        if (
            not current
            or current[0]
            and (json.loads(current[1]) if current[1] else None) != confirmed[1]
            or known
            and known[0]
            and json.loads(known[0]) != confirmed[1]
        ):
            conn.rollback()
            return False
        if confirmed[1] is not None and not _save_receipt(conn, profile.did, key, confirmed[1]):
            conn.rollback()
            return False
        receipt = json.dumps(confirmed[1]) if confirmed[1] is not None else None
        if current[0]:
            conn.commit()
            return True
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
    profile: GoalProfile,
    scope: _SCOPE,
    key: str,
    call: Call,
    *,
    activated: bool,
    current_policy: Callable[[], bool] | None = None,
) -> str:
    """No publish path. Retry only an exact withdrawal of the prior owner's approval."""
    current = current_policy or (lambda: activated)
    if not activated or not current():
        return "inactive"
    draft = closure_draft(profile, scope, key)
    if draft is None:
        return "held"
    if draft["closure_state"] == "confirmed":
        return "revoked"
    result = await call({"action": "status", "sender": draft["sender"], "send_key": key})
    if result is None or result[0] != 200 or not current():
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
    if not current():
        return "pending"
    response = await call({"action": "withdraw", "revision": 1, **binding})
    return (
        "revoked"
        if response
        and response[0] == 200
        and confirm_closure(profile, scope, key, draft, response[1])
        else "pending"
    )


def signed_publication_readiness() -> bool:
    """Fail closed unless the trusted configured runner supplies current readiness."""
    return False


def publication_draft(profile: GoalProfile, scope: _SCOPE, key: str) -> dict[str, Any] | None:
    return next(
        (
            d
            for d in drafts(profile, scope)["drafts"]
            if d["send_key"] == key and scope == (d["grid_name"], d["grid_origin"], d["sender"])
        ),
        None,
    )


def claim_publication(profile: GoalProfile, scope: _SCOPE, draft: dict[str, Any]) -> bool:
    conn = profile.conn
    conn.execute("BEGIN IMMEDIATE")
    try:
        profile.refresh()
        row = conn.execute(
            "SELECT draft_json,revoked FROM publication_drafts WHERE send_key=? AND did=?",
            (draft["send_key"], profile.did),
        ).fetchone()
        if (
            not row
            or row[1]
            or not _current(profile, draft, scope)
            or json.loads(row[0]) != {k: draft[k] for k in _FIELDS}
        ):
            conn.rollback()
            return False
        inserted = conn.execute(
            "INSERT OR IGNORE INTO publication_sends VALUES(?,?,NULL)",
            (draft["send_key"], profile.did),
        ).rowcount
        conn.commit()
        return inserted == 1
    except BaseException:
        conn.rollback()
        raise


def _save_receipt(conn: Any, did: str, key: str, receipt: Any) -> bool:
    prior = conn.execute(
        "SELECT receipt_json FROM publication_sends WHERE send_key=? AND did=?",
        (key, did),
    ).fetchone()
    if prior and prior[0] is not None:
        return bool(json.loads(prior[0]) == receipt)
    count = conn.execute(
        "INSERT INTO publication_sends VALUES(?,?,?) ON CONFLICT(send_key) DO UPDATE SET receipt_json=excluded.receipt_json WHERE did=excluded.did",
        (key, did, json.dumps(receipt)),
    ).rowcount
    return bool(count == 1)


def record_publication(
    profile: GoalProfile, scope: _SCOPE, draft: dict[str, Any], status: Any
) -> bool:
    remote = remote_closure(draft, status)
    if remote is None or remote[1] is None:
        return False
    conn = profile.conn
    conn.execute("BEGIN IMMEDIATE")
    try:
        row = conn.execute(
            "SELECT draft_json FROM publication_drafts WHERE send_key=? AND did=?",
            (draft["send_key"], profile.did),
        ).fetchone()
        if (
            not row
            or scope != (draft["grid_name"], draft["grid_origin"], draft["sender"])
            or json.loads(row[0]) != {k: draft[k] for k in _FIELDS}
        ):
            conn.rollback()
            return False
        closure = conn.execute(
            "SELECT confirmed,receipt_json FROM publication_closures WHERE send_key=? AND did=?",
            (draft["send_key"], profile.did),
        ).fetchone()
        if closure and closure[0] and (json.loads(closure[1]) if closure[1] else None) != remote[1]:
            conn.rollback()
            return False
        accepted = _save_receipt(conn, profile.did, draft["send_key"], remote[1])
        if accepted:
            conn.commit()
        else:
            conn.rollback()
        return accepted
    except BaseException:
        conn.rollback()
        raise


async def publish_once(
    profile: GoalProfile,
    scope: _SCOPE,
    key: str,
    call: Call,
    current_policy: Callable[[], bool],
    *,
    readiness: Callable[[], bool] | None = None,
) -> str:
    active = readiness or signed_publication_readiness
    if not active() or not current_policy():
        return "inactive"
    draft = publication_draft(profile, scope, key)
    if draft is None:
        return "held"
    if draft["send_state"] == "confirmed":
        return "published"
    if draft["state"] != "draft" and draft["send_state"] != "pending":
        return "held"
    response = await call({"action": "status", "sender": draft["sender"], "send_key": key})
    if response is None or response[0] != 200:
        return "pending" if draft["send_state"] == "pending" else "held"
    status = response[1]
    remote = remote_closure(draft, status)
    if remote is None:
        return "pending" if draft["send_state"] == "pending" else "held"
    if remote[0] == "revoked":
        if not confirm_closure(profile, scope, key, draft, status):
            return "pending"
        return "published" if remote[1] is not None else "revoked"
    if remote[1] is not None:
        return "published" if record_publication(profile, scope, draft, status) else "pending"
    if draft["send_state"] == "pending":
        return "pending"
    if remote[0] != "approved" or not active() or not current_policy():
        return "held"
    if not claim_publication(profile, scope, draft):
        return "held"
    binding = {k: draft[k] for k in _BINDING_FIELDS}
    if not active() or not current_policy():
        return "pending"
    response = await call({"action": "publish", "revision": 1, **binding})
    if response is not None and response[0] == 200:
        return (
            "published"
            if record_publication(
                profile, scope, draft, {"consent": status["consent"], "receipt": response[1]}
            )
            else "pending"
        )
    return "pending"


def next_operation(profile: GoalProfile, scope: _SCOPE) -> tuple[str, str] | None:
    """P-PYGOALPUBSCHED-01: durable per-DID round-robin selection; closures dominate their send."""
    rows = drafts(profile, scope)["drafts"]
    candidates = sorted(
        (row["send_key"], "withdraw" if row["closure_state"] == "pending" else "publish")
        for row in rows
        if scope == (row["grid_name"], row["grid_origin"], row["sender"])
        and (
            row["closure_state"] == "pending"
            or row["closure_state"] != "confirmed"
            and (
                row["send_state"] == "pending"
                or row["state"] == "draft"
                and row["send_state"] == "none"
            )
        )
    )
    if not candidates:
        return None
    conn = profile.conn
    conn.execute("BEGIN IMMEDIATE")
    try:
        prior = conn.execute(
            "SELECT last_key FROM publication_poll WHERE did=?", (profile.did,)
        ).fetchone()
        selected = next(
            (entry for entry in candidates if prior is None or entry[0] > prior[0]), candidates[0]
        )
        conn.execute(
            "INSERT INTO publication_poll VALUES(?,?) ON CONFLICT(did) DO UPDATE SET last_key=excluded.last_key",
            (profile.did, selected[0]),
        )
        conn.commit()
        return selected
    except BaseException:
        conn.rollback()
        raise


async def configured_cycle(
    profile: GoalProfile, grid_name: str, wire: Any, current: Callable[[], bool]
) -> str:
    """Only the trusted active runner supplies current authority; one exact operation per cycle."""
    if not current():
        return "inactive"
    scope = (grid_name, wire._base_url, wire.civic_did)
    selected = next_operation(profile, scope)
    if selected is None or not current():
        return "held"
    key, action = selected
    if action == "withdraw":
        return str(
            await wire.reconcile_publication_closure(
                profile, grid_name, key, activated=True, current_policy=current
            )
        )
    return str(
        await wire.configured_publication_tick(profile, grid_name, key, current, readiness=current)
    )
