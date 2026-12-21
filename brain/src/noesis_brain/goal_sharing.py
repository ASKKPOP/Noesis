"""Owner-local Stage 3 consent and closed, authenticated sharing projections."""

from __future__ import annotations

import json
import re
import sqlite3
from pathlib import Path
import time
import uuid
from collections.abc import Awaitable, Callable, Iterator
from contextlib import contextmanager
from typing import Any, TYPE_CHECKING

if TYPE_CHECKING:
    from noesis_brain.wire.client import GridWireClient

from noesis_brain.telos.profile import GoalProfile
from noesis_brain.telos.types import GoalStatus

DAY = 2880
CONSENT_MS = 300_000
_UUID = re.compile(r"[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}")
_DID = re.compile(r"did:civic:noesis:[a-z0-9_:-]{1,220}")
_PATH = "/api/v1/civic/goal-sharing"
_SCHEMA = "CREATE TABLE IF NOT EXISTS goal_sharing_consent(singleton INTEGER PRIMARY KEY CHECK(singleton=1),did TEXT NOT NULL,state_json TEXT NOT NULL);"
Scope = tuple[str, str, str]
Call = Callable[[str, str, dict[str, Any] | None], Awaitable[tuple[int, Any] | None]]
MEET = {"meeting_offer", "meeting_confirm", "meeting_withdraw", "meeting_block", "meeting_unblock"}
WORK = {
    "work_invite",
    "work_activate",
    "work_remove",
    "work_accept",
    "work_leave",
    "work_unlink",
    "work_link",
}
PEER_WORK = {"work_invite", "work_activate", "work_remove"}
CONSTRAINT = "Use only the public Work Card and its approved plan."


def integer(v: Any, positive: bool = False) -> bool:
    return type(v) is int and (1 if positive else 0) <= v < 2**53


def ident(pattern: re.Pattern[str], v: Any) -> bool:
    return isinstance(v, str) and pattern.fullmatch(v) is not None


def local_intent(c: Any, sender: str) -> bool:
    """Closed local owner projection. Work link never accepts caller-supplied prose."""
    if not isinstance(c, dict) or not isinstance(c.get("action"), str):
        return False
    action = c["action"]
    if action in MEET:
        expected = {"action", "peer", "version"} | (
            {"id"} if action == "meeting_confirm" else set()
        )
        return (
            set(c) == expected
            and ident(_DID, c["peer"])
            and c["peer"] != sender
            and integer(c["version"])
            and (action != "meeting_confirm" or ident(_UUID, c["id"]))
        )
    if action not in WORK:
        return False
    keys = {"action", "work_id", "card_version", "version"}
    if action in PEER_WORK:
        keys.add("peer")
    if action == "work_link":
        keys |= {"goal_id", "goal_revision", "task_id", "step"}
    if (
        set(c) != keys
        or not ident(_UUID, c["work_id"])
        or not integer(c["card_version"], True)
        or not integer(c["version"])
    ):
        return False
    if action in PEER_WORK:
        return ident(_DID, c["peer"]) and c["peer"] != sender
    if action == "work_link":
        return isinstance(c["goal_id"], str) and all(
            integer(c[k], True) for k in ("goal_revision", "task_id", "step")
        )
    return True


def status_query(c: dict[str, Any]) -> dict[str, Any]:
    if c["action"].startswith("meeting_"):
        return {"action": "meeting_status", "peer": c["peer"]}
    return {"action": "work_status", "work_id": c["work_id"], "card_version": c["card_version"]}


def meeting_projection(v: Any) -> bool:
    keys = {
        "version",
        "id",
        "state",
        "offered_by_you",
        "blocked_by_you",
        "confirmed_tick",
        "expires_tick",
    }
    if (
        not isinstance(v, dict)
        or set(v) != keys
        or not integer(v["version"])
        or (v["id"] is not None and not ident(_UUID, v["id"]))
        or type(v["offered_by_you"]) is not bool
        or type(v["blocked_by_you"]) is not bool
    ):
        return False
    if v["state"] == "confirmed":
        return (
            ident(_UUID, v["id"])
            and integer(v["confirmed_tick"])
            and integer(v["expires_tick"])
            and v["expires_tick"] == v["confirmed_tick"] + DAY
        )
    return (
        v["state"] in {"offered", "withdrawn", "blocked", "expired"}
        and (v["state"] != "offered" or ident(_UUID, v["id"]))
        and v["confirmed_tick"] is None
        and v["expires_tick"] is None
    )


def workspace_projection(c: dict[str, Any], v: Any) -> bool:
    if (
        not isinstance(v, dict)
        or v.get("work_id") != c["work_id"]
        or v.get("card_version") != c["card_version"]
        or not integer(v.get("card_version"), True)
        or not integer(v.get("version"))
        or type(v.get("open")) is not bool
    ):
        return False
    keys = {"work_id", "card_version", "version", "open", "role"}
    if v.get("role") == "owner":
        keys.add("members")
        members = v.get("members")
        if not isinstance(members, list) or any(
            not isinstance(x, dict)
            or set(x) != {"did", "state"}
            or not ident(_DID, x["did"])
            or x["state"] not in {"invited", "accepted", "active", "left"}
            for x in members
        ):
            return False
    elif v.get("role") not in {"invited", "accepted", "active", "left"}:
        return False
    return set(v) == keys


def current_status(c: dict[str, Any], v: Any) -> bool:
    action = c["action"]
    if action in MEET:
        return bool(
            meeting_projection(v)
            and v["version"] == c["version"]
            and (
                action != "meeting_confirm"
                or (v["id"] == c["id"] and v["state"] == "offered" and not v["offered_by_you"])
            )
        )
    if not workspace_projection(c, v) or v["version"] != c["version"]:
        return False
    if action in {"work_invite", "work_activate", "work_remove", "work_link", "work_unlink"}:
        return v["role"] == "owner" and (v["open"] or action in {"work_unlink", "work_remove"})
    return bool(
        (action == "work_accept" and v["role"] == "invited" and v["open"])
        or (action == "work_leave" and v["role"] in {"invited", "accepted", "active"})
    )


def brief_projection(
    c: dict[str, Any], scope: Scope, card: Any, share_ref: str
) -> dict[str, Any] | None:
    if not isinstance(card, dict) or not isinstance(card.get("work"), dict):
        return None
    w = card["work"]
    if (
        w.get("grid") != scope[0]
        or w.get("work_id") != c["work_id"]
        or w.get("owner") != scope[2]
        or not integer(w.get("version"), True)
        or w["version"] != c["card_version"]
        or w.get("stage") not in {"build", "test", "verify"}
        or w.get("plan_approved") is not True
    ):
        return None
    plan = w.get("plan")
    if not isinstance(plan, list):
        return None
    steps = [
        s
        for s in plan
        if isinstance(s, dict) and s.get("step") == c["step"] and integer(s.get("step"), True)
    ]
    if len(steps) != 1 or steps[0].get("done") is not False:
        return None
    ref = f"Work Card {c['work_id']} revision {c['card_version']} step {c['step']}"
    return {
        "share_ref": share_ref,
        "goal_revision": c["goal_revision"],
        "milestone": f"Complete {ref}.",
        "constraints": [CONSTRAINT],
        "allowed_evidence": [ref],
    }


def receipt_matches(key: str, c: dict[str, Any], v: Any) -> bool:
    if not isinstance(v, dict) or set(v) != {"receipt"} or not isinstance(v["receipt"], dict):
        return False
    r = v["receipt"]
    if (
        set(r) != {"operation_key", "status", "result"}
        or r["operation_key"] != key
        or r["status"] != "applied"
    ):
        return False
    result = r["result"]
    if c["action"] in MEET:
        if not meeting_projection(result) or result["version"] != c["version"] + 1:
            return False
        expected = {
            "meeting_offer": "offered",
            "meeting_confirm": "confirmed",
            "meeting_withdraw": "withdrawn",
            "meeting_block": "blocked",
        }
        if c["action"] == "meeting_unblock":
            return not result["blocked_by_you"] and result["state"] in {"withdrawn", "blocked"}
        if c["action"] == "meeting_confirm" and result["id"] != c["id"]:
            return False
        # Another party may retain a block during withdrawal.
        if c["action"] == "meeting_withdraw":
            return result["state"] in {"withdrawn", "blocked"}
        return bool(result["state"] == expected[c["action"]])
    return bool(
        isinstance(result, dict)
        and set(result) == {"work_id", "card_version", "version"}
        and result["work_id"] == c["work_id"]
        and result["card_version"] == c["card_version"]
        and integer(result["card_version"], True)
        and integer(result["version"])
        and result["version"] == c["version"] + 1
    )


class Journal:
    def __init__(
        self, profile: GoalProfile, scope: Scope | None, clock: Callable[[], int] | None = None
    ) -> None:
        self.profile = profile
        self.scope = scope
        self.conn = profile.conn
        self.clock = clock or (lambda: int(time.time() * 1000))
        self.conn.execute(_SCHEMA)

    @contextmanager
    def state(self) -> Iterator[dict[str, Any]]:
        self.conn.execute("BEGIN IMMEDIATE")
        try:
            self.profile.refresh()
            row = self.conn.execute(
                "SELECT did,state_json FROM goal_sharing_consent WHERE singleton=1"
            ).fetchone()
            if row and row[0] != self.profile.did:
                raise ValueError("sharing consent owner mismatch")
            data = (
                json.loads(row[1])
                if row
                else {"revision": 0, "drafts": [], "visibility": [], "revocations": []}
            )
            data.setdefault("revocations", [])
            yield data
            self.conn.execute(
                "INSERT INTO goal_sharing_consent VALUES(1,?,?) ON CONFLICT(singleton) DO UPDATE SET state_json=excluded.state_json",
                (self.profile.did, json.dumps(data)),
            )
            self.conn.commit()
        except BaseException:
            self.conn.rollback()
            raise

    def goal_current(self, c: dict[str, Any], task: bool = False) -> bool:
        if not isinstance(c.get("goal_id"), str) or not integer(c.get("goal_revision"), True):
            return False
        active = any(
            g.id == c["goal_id"]
            and g.revision == c["goal_revision"]
            and g.status == GoalStatus.ACTIVE
            for g in self.profile.manager.all_goals()
        )
        return active and (
            not task
            or self.conn.execute(
                "SELECT 1 FROM goal_tasks WHERE goal_key=? AND task_id=? AND status='pending'",
                (c["goal_id"], c["task_id"]),
            ).fetchone()
            is not None
        )

    def current(self, row: dict[str, Any]) -> bool:
        scope = tuple(row["scope"])
        now = self.clock()
        c = row["intent"]
        return (
            self.scope == scope
            and row["approved_at_ms"] <= now < row["expires_ms"]
            and (c["action"] != "work_link" or self.goal_current(c, True))
        )

    def command(self, c: dict[str, Any] | None = None) -> dict[str, Any]:
        with self.state() as data:
            if (
                c is not None
                and c.get("action") == "stage"
                and c.get("did") == self.profile.did
                and set(c)
                == {"action", "did", "expected_revision", "scope", "request_key", "intent"}
            ):
                held = next(
                    (r for r in data["drafts"] if r["request_key"] == c["request_key"]), None
                )
                if held:
                    if (
                        held["scope"] != c["scope"]
                        or held["intent"] != c["intent"]
                        or held["base_revision"] != c["expected_revision"]
                    ):
                        raise ValueError("operation key already bound")
                    c = None
            if c is not None:
                if (
                    c.get("did") != self.profile.did
                    or not integer(c.get("expected_revision"))
                    or c["expected_revision"] != data["revision"]
                ):
                    raise ValueError("stale consent revision")
                action = c.get("action")
                if action == "stage" and set(c) == {
                    "action",
                    "did",
                    "expected_revision",
                    "scope",
                    "request_key",
                    "intent",
                }:
                    if (
                        self.scope is None
                        or c["scope"] != list(self.scope)
                        or self.scope[0] != "genesis"
                        or not ident(_UUID, c["request_key"])
                        or not local_intent(c["intent"], self.scope[2])
                    ):
                        raise ValueError("invalid sharing consent")
                    if c["intent"]["action"] == "work_link" and not self.goal_current(
                        c["intent"], True
                    ):
                        raise ValueError("stale linked goal")
                    existing = next(
                        (r for r in data["drafts"] if r["request_key"] == c["request_key"]), None
                    )
                    if existing:
                        if existing["scope"] != c["scope"] or existing["intent"] != c["intent"]:
                            raise ValueError("operation key already bound")
                    else:
                        now = self.clock()
                        data["drafts"].append(
                            {
                                "scope": c["scope"],
                                "request_key": c["request_key"],
                                "base_revision": c["expected_revision"],
                                "intent": c["intent"],
                                "approved_at_ms": now,
                                "expires_ms": now + CONSENT_MS,
                                "share_ref": str(uuid.uuid4()),
                                "state": "staged",
                                "wire": None,
                                "receipt": None,
                            }
                        )
                elif action == "cancel" and set(c) == {
                    "action",
                    "did",
                    "expected_revision",
                    "request_key",
                }:
                    row = next(
                        (r for r in data["drafts"] if r["request_key"] == c["request_key"]), None
                    )
                    if row is None or row["state"] != "staged":
                        raise ValueError("only unsent consent can be cancelled")
                    row["state"] = "cancelled"
                elif (
                    action == "visibility"
                    and set(c)
                    == {
                        "action",
                        "did",
                        "expected_revision",
                        "goal_id",
                        "goal_revision",
                        "public_summary",
                    }
                    and type(c["public_summary"]) is bool
                ):
                    if not self.goal_current(c):
                        raise ValueError("stale goal")
                    data["visibility"] = [
                        r for r in data["visibility"] if r["goal_id"] != c["goal_id"]
                    ] + [
                        {
                            "goal_id": c["goal_id"],
                            "goal_revision": c["goal_revision"],
                            "public_summary": c["public_summary"],
                        }
                    ]
                else:
                    raise ValueError("invalid sharing consent")
                data["revision"] += 1
            active = {g.id for g in self.profile.manager.active_goals()}
            tasks = [
                {"task_id": r[0], "goal_id": r[1], "description": r[2]}
                for r in self.conn.execute(
                    "SELECT task_id,goal_key,description FROM goal_tasks WHERE status='pending' ORDER BY task_id"
                )
                if r[1] in active
            ]
            return {
                "did": self.profile.did,
                "tasks": tasks,
                "sharing_active": False,
                "revocations": data["revocations"],
                "revision": data["revision"],
                "scope": list(self.scope) if self.scope else None,
                "drafts": [{**r, "current": self.current(r)} for r in data["drafts"]],
                "visibility": [{**r, "current": self.goal_current(r)} for r in data["visibility"]],
            }

    def authorized_wire(self, body: dict[str, Any]) -> bool:
        """The final transport guard reopens the durable local grant immediately before send."""
        if body.get("sharing_version") != 1:
            return True
        key, wire = body.get("operation_key"), body.get("command")
        with self.state() as data:
            for row in data["drafts"]:
                if row["request_key"] == key and tuple(row["scope"]) == self.scope:
                    return row["state"] == "pending" and row["wire"] == wire and self.current(row)
            for revocation in data["revocations"]:
                if revocation["operation_key"] != key or tuple(revocation["scope"]) != self.scope:
                    continue
                original = next(
                    (
                        r
                        for r in data["drafts"]
                        if r["request_key"] == revocation["original_key"]
                        and tuple(r["scope"]) == self.scope
                    ),
                    None,
                )
                return bool(
                    original
                    and original["state"] == "confirmed"
                    and original["intent"]["action"] == "work_link"
                    and not self.goal_current(original["intent"], True)
                    and revocation["state"] == "pending"
                    and revocation["wire"] == wire
                )
            return False

    def scheduled(self, turn: int) -> tuple[str | None, str | None, str | None]:
        """At most one stale revocation, one receipt lookup and one fresh owner grant per cycle."""
        with self.state() as data:
            owned = [r for r in data["drafts"] if tuple(r["scope"]) == self.scope]
            revocations = {
                r["original_key"]: r for r in data["revocations"] if tuple(r["scope"]) == self.scope
            }
            stale = [
                r["request_key"]
                for r in owned
                if r["state"] == "confirmed"
                and r["intent"]["action"] == "work_link"
                and (
                    revocations.get(r["request_key"], {}).get("state") == "pending"
                    or (
                        r["request_key"] not in revocations
                        and not self.goal_current(r["intent"], True)
                    )
                )
            ]
            pending = [r["request_key"] for r in owned if r["state"] == "pending"]
            staged = [r["request_key"] for r in owned if r["state"] == "staged" and self.current(r)]

            def select(keys: list[str]) -> str | None:
                return keys[turn % len(keys)] if keys else None

            return select(stale), select(pending), select(staged)

    def load(self, key: str) -> dict[str, Any] | None:
        with self.state() as data:
            row = next(
                (
                    r
                    for r in data["drafts"]
                    if r["request_key"] == key and tuple(r["scope"]) == self.scope
                ),
                None,
            )
            return {**row, "current": self.current(row)} if row else None

    def reserve(self, row: dict[str, Any], wire: dict[str, Any]) -> bool:
        with self.state() as data:
            held = next((r for r in data["drafts"] if r["request_key"] == row["request_key"]), None)
            if (
                not held
                or held["state"] != "staged"
                or held["intent"] != row["intent"]
                or not self.current(held)
            ):
                return False
            held.update(state="pending", wire=wire)
            return True

    def stale_link(self, key: str) -> dict[str, Any] | None:
        with self.state() as data:
            return next(
                (
                    r
                    for r in data["drafts"]
                    if r["request_key"] == key
                    and tuple(r["scope"]) == self.scope
                    and r["state"] == "confirmed"
                    and r["intent"]["action"] == "work_link"
                    and not self.goal_current(r["intent"], True)
                ),
                None,
            )

    def revoke_status(self, key: str) -> dict[str, Any] | None:
        with self.state() as data:
            return next(
                (
                    r
                    for r in data["revocations"]
                    if r["original_key"] == key and tuple(r["scope"]) == self.scope
                ),
                None,
            )

    def reserve_revocation(self, key: str, wire: dict[str, Any]) -> dict[str, Any] | None:
        with self.state() as data:
            row = next(
                (
                    r
                    for r in data["drafts"]
                    if r["request_key"] == key
                    and tuple(r["scope"]) == self.scope
                    and r["state"] == "confirmed"
                    and r["intent"]["action"] == "work_link"
                ),
                None,
            )
            if (
                not row
                or self.goal_current(row["intent"], True)
                or any(r["original_key"] == key for r in data["revocations"])
            ):
                return None
            brief = row["wire"]["brief"]
            if (
                wire["share_ref"] != brief["share_ref"]
                or wire["goal_revision"] != brief["goal_revision"]
                or wire["work_id"] != row["intent"]["work_id"]
            ):
                return None
            operation = {
                "original_key": key,
                "scope": row["scope"],
                "operation_key": str(uuid.uuid4()),
                "wire": wire,
                "state": "pending",
                "receipt": None,
            }
            data["revocations"].append(operation)
            return operation

    def confirm_revocation(self, operation: dict[str, Any], value: Any) -> bool:
        if not receipt_matches(operation["operation_key"], operation["wire"], value):
            return False
        with self.state() as data:
            row = next((r for r in data["revocations"] if r == operation), None)
            if not row:
                return False
            row.update(state="confirmed", receipt=value["receipt"])
            return True

    def confirm(self, key: str, wire: dict[str, Any], value: Any) -> bool:
        if not receipt_matches(key, wire, value):
            return False
        with self.state() as data:
            row = next(
                (
                    r
                    for r in data["drafts"]
                    if r["request_key"] == key and tuple(r["scope"]) == self.scope
                ),
                None,
            )
            if row is None or row["state"] != "pending" or row["wire"] != wire:
                return False
            row.update(state="confirmed", receipt=value["receipt"])
            return True


async def execute(
    journal: Journal,
    key: str,
    call: Call,
    *,
    activated: bool,
    current_policy: Callable[[], bool] = lambda: True,
) -> str:
    if not activated or not current_policy():
        return "inactive"
    row = journal.load(key)
    if not row:
        return "held"
    if row["state"] == "pending":
        result = await call("POST", _PATH, {"action": "operation_status", "operation_key": key})
        return (
            "confirmed"
            if current_policy()
            and result
            and result[0] == 200
            and journal.confirm(key, row["wire"], result[1])
            else "pending"
        )
    if row["state"] != "staged" or not row["current"]:
        return "held"
    c = row["intent"]
    status = await call("POST", _PATH, status_query(c))
    if not current_policy() or not status or status[0] != 200 or not current_status(c, status[1]):
        return "held"
    wire = c
    if c["action"] == "work_link":
        card = await call("GET", f"/api/v1/works/{c['work_id']}", None)
        brief = (
            brief_projection(c, tuple(row["scope"]), card[1], row["share_ref"])
            if card and card[0] == 200
            else None
        )
        if brief is None:
            return "held"
        wire = {k: c[k] for k in ("action", "work_id", "card_version", "version")}
        wire["brief"] = brief
    if not current_policy() or not journal.reserve(row, wire):
        return "held"
    if not current_policy():
        return "pending"
    reply = await call("POST", _PATH, {"sharing_version": 1, "operation_key": key, "command": wire})
    return (
        "confirmed"
        if current_policy() and reply and reply[0] == 200 and journal.confirm(key, wire, reply[1])
        else "pending"
    )


def inspect_query(v: Any, sender: str) -> bool:
    if not isinstance(v, dict):
        return False
    action = v.get("action")
    if action == "meeting_status":
        return set(v) == {"action", "peer"} and ident(_DID, v["peer"]) and v["peer"] != sender
    if action not in {"work_status", "work_read"}:
        return False
    return (
        set(v)
        == (
            {"action", "work_id", "card_version"}
            | ({"version"} if action == "work_read" else set())
        )
        and ident(_UUID, v["work_id"])
        and integer(v["card_version"], True)
        and (action != "work_read" or integer(v["version"]))
    )


def inspect_projection(query: dict[str, Any], value: Any) -> bool:
    if query["action"] == "meeting_status":
        return meeting_projection(value)
    if query["action"] == "work_status":
        return workspace_projection(query, value)
    if not isinstance(value, dict) or not isinstance(value.get("brief"), dict):
        return False
    status = {k: v for k, v in value.items() if k != "brief"}
    if (
        not workspace_projection(query, status)
        or status["version"] != query["version"]
        or status["role"] not in {"owner", "active"}
        or not status["open"]
    ):
        return False
    brief = value["brief"]
    if (
        set(brief) != {"milestone", "constraints", "allowed_evidence"}
        or brief["constraints"] != [CONSTRAINT]
        or not isinstance(brief["allowed_evidence"], list)
        or len(brief["allowed_evidence"]) != 1
    ):
        return False
    ref = brief["allowed_evidence"][0]
    prefix = f"Work Card {query['work_id']} revision {query['card_version']} step "
    return (
        isinstance(ref, str)
        and ref.startswith(prefix)
        and re.fullmatch(r"[1-9][0-9]{0,14}", ref[len(prefix) :]) is not None
        and brief["milestone"] == f"Complete {ref}."
    )


def wire_request(body: Any, sender: str) -> bool:
    if inspect_query(body, sender):
        return True
    if not isinstance(body, dict):
        return False
    if body.get("action") == "operation_status":
        return set(body) == {"action", "operation_key"} and ident(_UUID, body["operation_key"])
    if (
        set(body) != {"sharing_version", "operation_key", "command"}
        or type(body["sharing_version"]) is not int
        or body["sharing_version"] != 1
        or not ident(_UUID, body["operation_key"])
    ):
        return False
    cmd = body["command"]
    if not isinstance(cmd, dict):
        return False
    if cmd.get("action") == "work_unlink_exact":
        return (
            set(cmd)
            == {"action", "work_id", "card_version", "version", "share_ref", "goal_revision"}
            and ident(_UUID, cmd["work_id"])
            and integer(cmd["card_version"], True)
            and integer(cmd["version"])
            and ident(_UUID, cmd["share_ref"])
            and integer(cmd["goal_revision"], True)
        )
    if cmd.get("action") != "work_link":
        return local_intent(cmd, sender)
    if (
        set(cmd) != {"action", "work_id", "card_version", "version", "brief"}
        or not ident(_UUID, cmd["work_id"])
        or not integer(cmd["card_version"], True)
        or not integer(cmd["version"])
    ):
        return False
    b = cmd["brief"]
    if (
        not isinstance(b, dict)
        or set(b) != {"share_ref", "goal_revision", "milestone", "constraints", "allowed_evidence"}
        or not ident(_UUID, b["share_ref"])
        or not integer(b["goal_revision"], True)
    ):
        return False
    projected = {k: v for k, v in b.items() if k not in {"share_ref", "goal_revision"}}
    query = {k: cmd[k] for k in ("work_id", "card_version", "version")}
    query["action"] = "work_read"
    return inspect_projection(
        query,
        {
            "work_id": cmd["work_id"],
            "card_version": cmd["card_version"],
            "version": cmd["version"],
            "open": True,
            "role": "active",
            "brief": projected,
        },
    )


async def revoke_stale(
    journal: Journal,
    key: str,
    call: Call,
    *,
    activated: bool,
    current_policy: Callable[[], bool] = lambda: True,
) -> str:
    """A prior exact owner grant cannot persist after its local goal/milestone changes."""
    if not activated or not current_policy():
        return "inactive"
    prior = journal.revoke_status(key)
    if prior:
        if prior["state"] == "confirmed":
            return "revoked"
        reply = await call(
            "POST", _PATH, {"action": "operation_status", "operation_key": prior["operation_key"]}
        )
        return (
            "revoked"
            if current_policy()
            and reply
            and reply[0] == 200
            and journal.confirm_revocation(prior, reply[1])
            else "pending"
        )
    stale = journal.stale_link(key)
    if not stale:
        return "held"
    work_id = stale["intent"]["work_id"]
    source = await call("GET", f"/api/v1/works/{work_id}", None)
    if (
        not current_policy()
        or not source
        or source[0] != 200
        or not isinstance(source[1], dict)
        or not isinstance(source[1].get("work"), dict)
    ):
        return "held"
    w = source[1]["work"]
    if (
        w.get("grid") != stale["scope"][0]
        or w.get("owner") != stale["scope"][2]
        or w.get("work_id") != work_id
        or not integer(w.get("version"), True)
    ):
        return "held"
    query = {"action": "work_status", "work_id": work_id, "card_version": w["version"]}
    status = await call("POST", _PATH, query)
    if (
        not current_policy()
        or not status
        or status[0] != 200
        or not workspace_projection(query, status[1])
        or status[1]["role"] != "owner"
    ):
        return "held"
    brief = stale["wire"]["brief"]
    command = {
        "action": "work_unlink_exact",
        "work_id": work_id,
        "card_version": w["version"],
        "version": status[1]["version"],
        "share_ref": brief["share_ref"],
        "goal_revision": brief["goal_revision"],
    }
    if not current_policy():
        return "held"
    operation = journal.reserve_revocation(key, command)
    if not operation:
        return "held"
    if not current_policy():
        return "pending"
    reply = await call(
        "POST",
        _PATH,
        {"sharing_version": 1, "operation_key": operation["operation_key"], "command": command},
    )
    return (
        "revoked"
        if current_policy()
        and reply
        and reply[0] == 200
        and journal.confirm_revocation(operation, reply[1])
        else "pending"
    )


@contextmanager
def detached_profile(profile: GoalProfile) -> Iterator[GoalProfile]:
    """A scheduler never holds a shared local profile transaction during network I/O.
    Opening an absent or in-memory ledger cannot create a new consent authority.
    """
    row = next((r for r in profile.conn.execute("PRAGMA database_list") if r[1] == "main"), None)
    if row is None or not row[2]:
        raise ValueError("durable goal ledger required")
    path = Path(row[2])
    if not path.is_file():
        raise ValueError("durable goal ledger unavailable")
    conn = sqlite3.connect(path.resolve().as_uri() + "?mode=rw", uri=True, timeout=3)
    try:
        if conn.execute("SELECT did FROM durable_telos WHERE singleton=1").fetchone() != (
            profile.did,
        ):
            raise ValueError("goal ledger identity changed")
        yield GoalProfile(conn, profile.did, profile.manager)
    finally:
        conn.close()


async def configured_cycle(
    profile: GoalProfile, wire: GridWireClient, grid_name: str, turn: int, current: Callable[[], bool]
) -> list[str]:
    """P-GOALSHARERUN-01: trusted current gate, selected durable grants and exact stale revocation."""
    scope = (grid_name, wire._base_url, wire.civic_did)
    if grid_name != "genesis" or not integer(turn) or not current():
        return []

    def policy() -> bool:
        return current() and (grid_name, wire._base_url, wire.civic_did) == scope

    async def call(method: str, path: str, body: dict[str, Any] | None) -> tuple[int, Any] | None:
        if not policy():
            return None
        return await wire._goal_sharing_call(
            method,
            path,
            body,
            current_policy=lambda: policy() and (body is None or journal.authorized_wire(body)) and policy(),
        )

    try:
        with detached_profile(profile) as private:
            journal = Journal(private, scope)
            stale, pending, staged = journal.scheduled(turn)
            results = []
            if stale and policy():
                results.append(
                    await revoke_stale(journal, stale, call, activated=True, current_policy=policy)
                )
            if pending and policy():
                results.append(
                    await execute(journal, pending, call, activated=True, current_policy=policy)
                )
            if staged and policy():
                results.append(
                    await execute(journal, staged, call, activated=True, current_policy=policy)
                )
            return results
    except (ValueError, OSError, sqlite3.Error, TypeError, KeyError):
        return ["held"]
