"""Stage 4 private community rules, exact free-join reconciliation and closed claim screening."""

from __future__ import annotations

import json
import re
import sqlite3
import uuid
from collections.abc import Awaitable, Callable, Iterator
from contextlib import contextmanager
from typing import Any, TYPE_CHECKING

if TYPE_CHECKING:
    from noesis_brain.wire.client import GridWireClient

from noesis_brain.telos.profile import GoalProfile
from noesis_brain.telos.types import GoalStatus

DAY = 2880
_PAGE = 20
_UUID = re.compile(r"[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}")
_HEX = re.compile(r"[a-f0-9]{64}")
_DID = re.compile(r"did:civic:noesis:[a-z0-9_:-]{1,220}")
_TOPIC = re.compile(r"[A-Za-z0-9][A-Za-z0-9 -]{0,79}")
_CLAIM = re.compile(
    r"Work Card ([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}) was independently verified and completed \(revision ([1-9][0-9]{0,14})\)\."
)
_SCHEMA = """CREATE TABLE IF NOT EXISTS community_participation(singleton INTEGER PRIMARY KEY CHECK(singleton=1),did TEXT NOT NULL,state_json TEXT NOT NULL);"""
_FIELDS = {
    "grid_name",
    "grid_origin",
    "sender",
    "community_id",
    "topic",
    "charter_hash",
    "goal_id",
    "goal_revision",
    "task_id",
    "join_enabled",
    "read_enabled",
}
Scope = tuple[str, str, str]
Call = Callable[[str, str, dict[str, Any] | None], Awaitable[tuple[int, Any] | None]]


def whole(value: Any, *, positive: bool = False) -> bool:
    return type(value) is int and (1 if positive else 0) <= value < 2**53


def matches(pattern: re.Pattern[str], value: Any) -> bool:
    return isinstance(value, str) and pattern.fullmatch(value) is not None


def valid_rule(rule: dict[str, Any]) -> bool:
    return (
        set(rule) == _FIELDS | {"revision"}
        and whole(rule["revision"], positive=True)
        and rule["grid_name"] == "genesis"
        and isinstance(rule["grid_origin"], str)
        and matches(_DID, rule["sender"])
        and matches(_UUID, rule["community_id"])
        and matches(_HEX, rule["charter_hash"])
        and matches(_TOPIC, rule["topic"])
        and isinstance(rule["goal_id"], str)
        and whole(rule["goal_revision"], positive=True)
        and whole(rule["task_id"], positive=True)
        and type(rule["join_enabled"]) is bool
        and type(rule["read_enabled"]) is bool
    )


def scope_of(rule: dict[str, Any]) -> Scope:
    return (rule["grid_name"], rule["grid_origin"], rule["sender"])


def rule_key(rule: dict[str, Any]) -> tuple[str, str, str, str]:
    return (*scope_of(rule), rule["community_id"])


class Journal:
    def __init__(self, profile: GoalProfile, scope: Scope | None) -> None:
        self.profile = profile
        self.scope = scope
        self.conn = profile.conn
        self.conn.execute(_SCHEMA)

    @contextmanager
    def state(self) -> Iterator[dict[str, Any]]:
        self.conn.execute("BEGIN IMMEDIATE")
        try:
            self.profile.refresh()
            row = self.conn.execute(
                "SELECT did,state_json FROM community_participation WHERE singleton=1"
            ).fetchone()
            if row and row[0] != self.profile.did:
                raise ValueError("community participation owner mismatch")
            data = (
                json.loads(row[1])
                if row
                else {"revision": 0, "rules": [], "attempts": [], "claims": []}
            )
            yield data
            self.conn.execute(
                "INSERT INTO community_participation VALUES(1,?,?) ON CONFLICT(singleton) DO UPDATE SET state_json=excluded.state_json",
                (self.profile.did, json.dumps(data)),
            )
            self.conn.commit()
        except BaseException:
            self.conn.rollback()
            raise

    def current(self, rule: dict[str, Any]) -> bool:
        if self.scope != scope_of(rule):
            return False
        if not any(
            g.id == rule["goal_id"]
            and g.revision == rule["goal_revision"]
            and g.status == GoalStatus.ACTIVE
            for g in self.profile.manager.all_goals()
        ):
            return False
        return (
            self.conn.execute(
                "SELECT 1 FROM goal_tasks WHERE goal_key=? AND task_id=? AND status='pending'",
                (rule["goal_id"], rule["task_id"]),
            ).fetchone()
            is not None
        )

    def command(self, command: dict[str, Any] | None = None) -> dict[str, Any]:
        """Owner-local opt-ins; no setting grants a production send."""
        with self.state() as data:
            if command is not None:
                if (
                    command.get("did") != self.profile.did
                    or not whole(command.get("expected_revision"))
                    or command.get("expected_revision") != data["revision"]
                ):
                    raise ValueError("stale community participation setting")
                action = command.get("action")
                if action == "set":
                    rule = {
                        k: v
                        for k, v in command.items()
                        if k not in {"action", "did", "expected_revision"}
                    }
                    if set(rule) != _FIELDS:
                        raise ValueError("invalid community rule fields")
                    rule["revision"] = data["revision"] + 1
                    if not valid_rule(rule) or not self.current(rule):
                        raise ValueError("invalid or stale community rule")
                    data["rules"] = [r for r in data["rules"] if rule_key(r) != rule_key(rule)] + [
                        rule
                    ]
                elif action == "revoke" and set(command) == {
                    "action",
                    "did",
                    "expected_revision",
                    "grid_name",
                    "grid_origin",
                    "sender",
                    "community_id",
                }:
                    found = next(
                        (r for r in data["rules"] if rule_key(r) == rule_key(command)), None
                    )
                    if found is None:
                        raise ValueError("unknown community rule")
                    found["join_enabled"] = False
                    found["read_enabled"] = False
                    found["revision"] = data["revision"] + 1
                else:
                    raise ValueError("invalid community rule")
                data["revision"] += 1
            goals = {g.id for g in self.profile.manager.active_goals()}
            tasks = [
                {"task_id": r[0], "goal_id": r[1], "description": r[2]}
                for r in self.conn.execute(
                    "SELECT task_id,goal_key,description FROM goal_tasks WHERE status='pending' ORDER BY task_id"
                )
                if r[1] in goals
            ]
            return {
                "did": self.profile.did,
                "active": False,
                "revision": data["revision"],
                "scope": dict(zip(("grid_name", "grid_origin", "sender"), self.scope, strict=True))
                if self.scope
                else None,
                "rules": [{**r, "current": self.current(r)} for r in data["rules"]],
                "tasks": tasks,
                "attempts": data["attempts"],
                "claims": data["claims"],
            }

    def allowed(self, rule: dict[str, Any], field: str) -> bool:
        with self.state() as data:
            return rule in data["rules"] and self.current(rule) and rule[field] is True

    def scheduled(self, turn: int) -> dict[str, Any] | None:
        with self.state() as data:
            scoped = [r for r in data["rules"] if scope_of(r) == self.scope and valid_rule(r)]
            pending = next(
                (
                    a
                    for a in data["attempts"]
                    if scope_of(a) == self.scope and a["state"] in {"pending", "conflict_pending"}
                ),
                None,
            )
            if pending:
                return next(
                    (r for r in scoped if r["community_id"] == pending["community_id"]), None
                )
            rules = [
                r for r in scoped if self.current(r) and (r["join_enabled"] or r["read_enabled"])
            ]
            return rules[turn % len(rules)] if rules else None

    def pending(self) -> dict[str, Any] | None:
        with self.state() as data:
            return next(
                (
                    r
                    for r in data["attempts"]
                    if scope_of(r) == self.scope and r["state"] in {"pending", "conflict_pending"}
                ),
                None,
            )

    def reserve(self, rule: dict[str, Any], quote: dict[str, Any]) -> dict[str, Any] | None:
        if not exact_quote(rule, quote) or quote["already_member"]:
            return None
        with self.state() as data:
            if (
                rule not in data["rules"]
                or not self.current(rule)
                or rule["join_enabled"] is not True
            ):
                return None
            if any(
                scope_of(r) == self.scope
                and (
                    r["state"] in {"pending", "conflict_pending"}
                    or r["grid_day"] == quote["grid_day"]
                )
                for r in data["attempts"]
            ):
                return None
            attempt = {
                **dict(zip(("grid_name", "grid_origin", "sender"), scope_of(rule), strict=True)),
                "community_id": rule["community_id"],
                "charter_hash": rule["charter_hash"],
                "operation_key": str(uuid.uuid4()),
                "grid_day": quote["grid_day"],
                "quote_tick": quote["lifetime_tick"],
                "state": "pending",
                "rule_revision": rule["revision"],
            }
            data["attempts"].append(attempt)
            return attempt

    def claim_send(self, rule: dict[str, Any], attempt: dict[str, Any]) -> dict[str, Any] | None:
        """Consume the durable exact send permission before any transport."""
        with self.state() as data:
            if rule not in data["rules"] or not self.current(rule) or not rule["join_enabled"]:
                return None
            row = next((r for r in data["attempts"] if r == attempt), None)
            if (
                row is None
                or row.get("dispatch_claimed")
                or row["state"] != "pending"
                or scope_of(row) != self.scope
                or row["community_id"] != rule["community_id"]
                or row["charter_hash"] != rule["charter_hash"]
                or row["rule_revision"] != rule["revision"]
            ):
                return None
            row["dispatch_claimed"] = True
            return dict(row)

    def confirm(self, attempt: dict[str, Any], receipt: Any) -> bool:
        if not matches_receipt(attempt, receipt):
            return False
        with self.state() as data:
            row = next(
                (r for r in data["attempts"] if r["operation_key"] == attempt["operation_key"]),
                None,
            )
            if row is None or row != attempt:
                return False
            row.update(state="joined", joined_tick=receipt["joined_tick"])
        return True

    def mark_attempt(self, attempt: dict[str, Any], state: str) -> None:
        with self.state() as data:
            row = next((r for r in data["attempts"] if r == attempt), None)
            if row is not None:
                row["state"] = state

    def remember(self, rule: dict[str, Any], claim: dict[str, Any]) -> bool:
        with self.state() as data:
            if rule not in data["rules"] or not self.current(rule) or not rule["read_enabled"]:
                return False
            if any(
                scope_of(r) == self.scope
                and (
                    r["post_id"] == claim["post_id"]
                    or (r["work_id"], r["work_revision"], r["goal_id"], r["task_id"])
                    == (claim["work_id"], claim["work_revision"], rule["goal_id"], rule["task_id"])
                )
                for r in data["claims"]
            ):
                return False
            data["claims"].append(
                {
                    **{k: v for k, v in claim.items() if k != "poster"},
                    **dict(
                        zip(("grid_name", "grid_origin", "sender"), scope_of(rule), strict=True)
                    ),
                    "goal_id": rule["goal_id"],
                    "goal_revision": rule["goal_revision"],
                    "rule_revision": rule["revision"],
                    "charter_hash": rule["charter_hash"],
                    "task_id": rule["task_id"],
                }
            )
            return True


def exact_quote(rule: dict[str, Any], value: Any) -> bool:
    return (
        isinstance(value, dict)
        and set(value)
        == {
            "join_version",
            "community_id",
            "civic_did",
            "charter_hash",
            "already_member",
            "lifetime_tick",
            "grid_day",
            "fee_wei",
        }
        and type(value["join_version"]) is int
        and value["join_version"] == 1
        and value["community_id"] == rule["community_id"]
        and value["civic_did"] == rule["sender"]
        and value["charter_hash"] == rule["charter_hash"]
        and value["fee_wei"] == "0"
        and type(value["already_member"]) is bool
        and whole(value["lifetime_tick"])
        and whole(value["grid_day"])
        and value["grid_day"] == value["lifetime_tick"] // DAY
    )


def matches_receipt(attempt: dict[str, Any], value: Any) -> bool:
    return (
        isinstance(value, dict)
        and set(value)
        == {
            "community_id",
            "civic_did",
            "operation_key",
            "charter_hash",
            "joined_tick",
            "grid_day",
            "status",
            "fee_wei",
        }
        and all(
            value[k] == attempt[k]
            for k in ("community_id", "operation_key", "charter_hash", "grid_day")
        )
        and value["civic_did"] == attempt["sender"]
        and value["status"] == "joined"
        and value["fee_wei"] == "0"
        and whole(value["joined_tick"])
        and whole(value["grid_day"])
        and value["joined_tick"] >= attempt["quote_tick"]
        and value["joined_tick"] // DAY == attempt["grid_day"]
    )


def screened_post(rule: dict[str, Any], row: Any, now: int) -> dict[str, Any] | None:
    if (
        not isinstance(row, dict)
        or set(row) != {"post_id", "community_id", "poster_civic_did", "body", "posted_tick"}
        or row["community_id"] != rule["community_id"]
        or not matches(_UUID, row["post_id"])
        or not matches(_DID, row["poster_civic_did"])
        or not whole(row["posted_tick"])
        or now < row["posted_tick"]
        or now - row["posted_tick"] >= DAY
        or not isinstance(row["body"], str)
        or len(row["body"]) > 150
    ):
        return None
    match = _CLAIM.fullmatch(row["body"])
    if match is None:
        return None
    return {
        "post_id": row["post_id"],
        "community_id": row["community_id"],
        "poster": row["poster_civic_did"],
        "work_id": match[1],
        "work_revision": int(match[2]),
        "source_tick": row["posted_tick"],
        "observed_tick": now,
        "expires_tick": row["posted_tick"] + DAY,
        "kind": "verified_public_work_completion",
        "confidence": "verified_public_record",
    }


def verified_work(claim: dict[str, Any], value: Any, grid: str) -> bool:
    if not isinstance(value, dict) or not isinstance(value.get("work"), dict):
        return False
    w = value["work"]
    v, r = w.get("verified"), w.get("result")
    return (
        w.get("grid") == grid
        and w.get("work_id") == claim["work_id"]
        and whole(w.get("version"), positive=True)
        and w.get("version") == claim["work_revision"]
        and w.get("owner") == claim["poster"]
        and w.get("stage") == "done"
        and isinstance(v, dict)
        and isinstance(r, dict)
        and matches(_DID, w.get("builder"))
        and matches(_DID, v.get("by"))
        and v["by"] != w["builder"]
        and r.get("verified_by") == v["by"]
        and r.get("built_by") == w["builder"]
    )


async def run_once(
    journal: Journal,
    rule: dict[str, Any],
    call: Call,
    *,
    activated: bool,
    current_policy: Callable[[], bool] = lambda: True,
) -> str:
    """Compare/fixture caller only until signed Stage 4 readiness. Never calls a model."""
    if not activated or not current_policy() or not valid_rule(rule):
        return "inactive"
    pending = journal.pending()
    if pending:
        path = f"/api/v1/community/{pending['community_id']}/join-open?operation_key={pending['operation_key']}"
        response = await call("GET", path, None)
        if (
            current_policy()
            and response
            and response[0] == 200
            and isinstance(response[1], dict)
            and journal.confirm(pending, response[1].get("receipt"))
        ):
            return "join_reconciled"
        if (
            current_policy()
            and pending["state"] == "conflict_pending"
            and response
            == (
                404,
                {"error": "unknown_receipt"},
            )
        ):
            journal.mark_attempt(pending, "refused")
            return "join_refused"
        return "join_pending"
    if not (journal.allowed(rule, "join_enabled") or journal.allowed(rule, "read_enabled")):
        return "held"
    directory = await call("GET", "/api/v1/communities", None)
    entries = (
        directory[1].get("communities")
        if directory and directory[0] == 200 and isinstance(directory[1], dict)
        else None
    )
    if not isinstance(entries, list):
        return "held"
    selected = [
        r for r in entries if isinstance(r, dict) and r.get("community_id") == rule["community_id"]
    ]
    if (
        len(selected) != 1
        or selected[0].get("name") != rule["topic"]
        or not isinstance(selected[0].get("charter"), dict)
        or selected[0]["charter"].get("membership") != "open"
    ):
        return "held"
    if not current_policy() or not (
        journal.allowed(rule, "join_enabled") or journal.allowed(rule, "read_enabled")
    ):
        return "held"
    path = f"/api/v1/community/{rule['community_id']}/join-open"
    result = await call("GET", path, None)
    if not current_policy() or not result or result[0] != 200 or not exact_quote(rule, result[1]):
        return "held"
    quote = result[1]
    if not quote["already_member"]:
        attempt = journal.reserve(rule, quote)
        if attempt is None:
            return "held"
        if not current_policy():
            journal.mark_attempt(attempt, "cancelled")
            return "held"
        claimed = journal.claim_send(rule, attempt)
        if claimed is None:
            journal.mark_attempt(attempt, "cancelled")
            return "held"
        attempt = claimed
        if not current_policy():
            return "join_pending"
        response = await call(
            "POST",
            path,
            {
                "join_version": 1,
                "operation_key": attempt["operation_key"],
                "charter_hash": attempt["charter_hash"],
                "grid_day": attempt["grid_day"],
            },
        )
        if (
            current_policy()
            and response
            and response[0] == 201
            and isinstance(response[1], dict)
            and journal.confirm(attempt, response[1].get("receipt"))
        ):
            return "joined"
        if current_policy() and response == (409, {"error": "join_conflict"}):
            journal.mark_attempt(attempt, "conflict_pending")
        return "join_pending"
    if not current_policy() or not journal.allowed(rule, "read_enabled"):
        return "member"
    feed = await call("GET", f"/api/v1/community/{rule['community_id']}/posts?limit={_PAGE}", None)
    page = feed[1] if feed and feed[0] == 200 else None
    if (
        not isinstance(page, dict)
        or set(page) != {"community_id", "civic_did", "posts", "count", "next"}
        or page["community_id"] != rule["community_id"]
        or page["civic_did"] != rule["sender"]
    ):
        return "held"
    if (
        not isinstance(page["posts"], list)
        or not whole(page["count"])
        or len(page["posts"]) != page["count"]
        or len(page["posts"]) > _PAGE
    ):
        return "held"
    for row in page["posts"]:
        claim = screened_post(rule, row, quote["lifetime_tick"])
        if claim is None or not current_policy() or not journal.allowed(rule, "read_enabled"):
            continue
        source = await call("GET", f"/api/v1/works/{claim['work_id']}", None)
        if (
            source
            and source[0] == 200
            and verified_work(claim, source[1], rule["grid_name"])
            and current_policy()
            and journal.allowed(rule, "read_enabled")
        ):
            fresh = await call("GET", path, None)
            if (
                fresh
                and fresh[0] == 200
                and exact_quote(rule, fresh[1])
                and fresh[1]["already_member"]
                and fresh[1]["lifetime_tick"] >= quote["lifetime_tick"]
            ):
                updated = screened_post(rule, row, fresh[1]["lifetime_tick"])
                if updated is not None and current_policy():
                    journal.remember(rule, updated)
    return "read"


def review_topic(
    scope: Scope, community_id: str, directory: Any, quote: Any
) -> dict[str, Any] | None:
    """Owner preview uses public metadata only, before any local goal binding or join."""
    if scope[0] != "genesis" or not matches(_UUID, community_id) or not isinstance(directory, dict):
        return None
    entries = directory.get("communities")
    if not isinstance(entries, list):
        return None
    selected = [r for r in entries if isinstance(r, dict) and r.get("community_id") == community_id]
    if (
        len(selected) != 1
        or not matches(_TOPIC, selected[0].get("name"))
        or not isinstance(selected[0].get("charter"), dict)
        or selected[0]["charter"].get("membership") != "open"
    ):
        return None
    if (
        not isinstance(quote, dict)
        or not matches(_HEX, quote.get("charter_hash"))
        or not exact_quote(
            {
                "community_id": community_id,
                "sender": scope[2],
                "charter_hash": quote["charter_hash"],
            },
            quote,
        )
    ):
        return None
    return {
        "grid_name": scope[0],
        "grid_origin": scope[1],
        "sender": scope[2],
        "community_id": community_id,
        "topic": selected[0]["name"],
        "charter_hash": quote["charter_hash"],
        "already_member": quote["already_member"],
    }


def exact_transport_request(
    rule: dict[str, Any], attempt: dict[str, Any] | None, method: str, path: str, body: Any
) -> bool:
    """Closed route set for requests produced by run_once; no generic model binding."""
    join = f"/api/v1/community/{rule['community_id']}/join-open"
    if method == "POST":
        return bool(
            attempt
            and attempt.get("dispatch_claimed") is True
            and attempt["state"] == "pending"
            and scope_of(attempt) == scope_of(rule)
            and attempt["community_id"] == rule["community_id"]
            and attempt["rule_revision"] == rule["revision"]
            and attempt["charter_hash"] == rule["charter_hash"]
            and path == join
            and isinstance(body, dict)
            and set(body) == {"join_version", "operation_key", "charter_hash", "grid_day"}
            and type(body["join_version"]) is int
            and body["join_version"] == 1
            and matches(_UUID, body["operation_key"])
            and body["operation_key"] == attempt["operation_key"]
            and body["charter_hash"] == attempt["charter_hash"]
            and whole(body["grid_day"])
            and body["grid_day"] == attempt["grid_day"]
        )
    if method != "GET" or body is not None:
        return False
    if (
        attempt
        and scope_of(attempt) == scope_of(rule)
        and matches(_UUID, attempt["community_id"])
        and matches(_UUID, attempt["operation_key"])
    ):
        if (
            path
            == f"/api/v1/community/{attempt['community_id']}/join-open?operation_key={attempt['operation_key']}"
        ):
            return True
    return path in {
        "/api/v1/communities",
        join,
        f"/api/v1/community/{rule['community_id']}/posts?limit={_PAGE}",
    } or (path.startswith("/api/v1/works/") and matches(_UUID, path.removeprefix("/api/v1/works/")))


def signed_community_readiness() -> bool:
    """No production activation exists until prior signed readiness is integrated."""
    return False


async def configured_cycle(
    profile: GoalProfile, wire: GridWireClient, grid_name: str, turn: int, current: Callable[[], bool]
) -> str:
    """P-GOALCOMMRUN-01: exact receipt reconciliation precedes any fresh public read or join."""
    from noesis_brain.goal_sharing import detached_profile

    scope = (grid_name, wire._base_url, wire.civic_did)
    if grid_name != "genesis" or not whole(turn) or not current():
        return "inactive"

    def policy() -> bool:
        return current() and (grid_name, wire._base_url, wire.civic_did) == scope

    try:
        with detached_profile(profile) as private:
            rule = Journal(private, scope).scheduled(turn)
            if rule is None or not policy():
                return "held"
            return await wire.configured_community_tick(
                private, grid_name, rule, policy, trusted_current=policy
            )
    except (ValueError, OSError, sqlite3.Error, TypeError, KeyError):
        return "held"
