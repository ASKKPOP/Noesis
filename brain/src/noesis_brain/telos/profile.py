"""Transactional owner-local Telos profile in the shared per-DID goal ledger."""
from __future__ import annotations

import json
import sqlite3
from dataclasses import asdict
from copy import deepcopy
from collections.abc import Callable
from typing import Any, TypeVar

from noesis_brain.telos.manager import TelosManager
from noesis_brain.telos.types import Goal, GoalDomain, GoalStatus, GoalType

_SCHEMA = """CREATE TABLE IF NOT EXISTS durable_telos (
    singleton INTEGER PRIMARY KEY CHECK(singleton = 1), did TEXT NOT NULL,
    revision INTEGER NOT NULL, goals_json TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS durable_telos_requests (
    request_id TEXT PRIMARY KEY, request_json TEXT NOT NULL, response_json TEXT NOT NULL
);"""
T = TypeVar("T")


def _encode(manager: TelosManager) -> str:
    return json.dumps([asdict(g) for g in manager.all_goals()], ensure_ascii=False, allow_nan=False)


def _decode(raw: str, revision: int) -> TelosManager:
    rows = json.loads(raw)
    if not isinstance(rows, list) or type(revision) is not int or revision < 0:
        raise ValueError("invalid durable Telos profile")
    result = TelosManager()
    result.revision = revision
    for position, row in enumerate(rows, 1):
        if (not isinstance(row, dict) or row.get("sequence") != position or row.get("id") != f"g-{position}"
                or type(row.get("revision")) is not int or row["revision"] < 1
                or not isinstance(row.get("description"), str) or not isinstance(row.get("purpose"), str)
                or not isinstance(row.get("author"), str) or row.get("audience") != "private"
                or not 0 <= row["priority"] <= 1 or not 0 <= row["progress"] <= 1):
            raise ValueError("invalid durable Telos goal")
        result._goals.append(Goal(**{**row, "goal_type": GoalType(row["goal_type"]),
                                     "status": GoalStatus(row["status"]), "domain": GoalDomain(row["domain"])}))
    return result


class GoalProfile:
    def __init__(self, conn: sqlite3.Connection, did: str, configured: TelosManager, *, legacy_profile: bool = False) -> None:
        self.conn = conn
        self.did = did
        conn.executescript(_SCHEMA)
        conn.execute("BEGIN IMMEDIATE")
        try:
            row = conn.execute("SELECT did,revision,goals_json FROM durable_telos WHERE singleton=1").fetchone()
            if row is None:
                self.manager = deepcopy(configured)
                self.manager.revision = 0
                if legacy_profile:
                    for goal in self.manager.all_goals():
                        goal.block()
                        goal.blocked_reason = "legacy_profile_requires_review"
                conn.execute("INSERT INTO durable_telos VALUES (1, ?, 0, ?)", (did, _encode(self.manager)))
                # Move all legacy task keys in one transaction, using task ID for unbound history.
                matches: dict[str, list[str]] = {}
                for goal in self.manager.all_goals():
                    matches.setdefault(goal.description, []).append(goal.id)
                for task_id, key in conn.execute("SELECT task_id, goal_key FROM goal_tasks").fetchall():
                    ids = matches.get(key, [])
                    conn.execute("UPDATE goal_tasks SET goal_key=? WHERE task_id=?",
                                 (ids[0] if len(ids) == 1 else f"legacy-task-{task_id}", task_id))
            else:
                if row[0] != did:
                    raise ValueError("Telos profile owner mismatch")
                self.manager = _decode(row[2], row[1])
            conn.commit()
        except BaseException:
            conn.rollback()
            raise

    def _prepare(self, expected: int, apply: Callable[[TelosManager], T]) -> tuple[TelosManager, T]:
        if expected != self.manager.revision:
            raise ValueError("stale Telos profile revision")
        next_goals = deepcopy(self.manager)
        outcome = apply(next_goals)
        old = self.manager.all_goals()
        new = next_goals.all_goals()
        if len(new) < len(old):
            raise ValueError("goal deletion must preserve dismissal records")
        for a, b in zip(old, new, strict=False):
            if (a.id, a.sequence, a.purpose, a.author) != (b.id, b.sequence, b.purpose, b.author):
                raise ValueError("goal identity cannot change")
            if a.status == GoalStatus.ABANDONED and b.status != GoalStatus.ABANDONED:
                raise ValueError("dismissed goal cannot be restored")
            if a != b:
                b.revision = a.revision + 1
        if old != new:
            next_goals.revision = expected + 1
        return next_goals, outcome

    def refresh(self) -> None:
        row = self.conn.execute("SELECT revision,goals_json FROM durable_telos WHERE singleton=1 AND did=?", (self.did,)).fetchone()
        if row is None:
            raise ValueError("Telos profile unavailable")
        self.manager = _decode(row[1], row[0])

    def snapshot(self) -> dict[str, Any]:
        self.refresh()
        return {"did": self.did, "revision": self.manager.revision, "goals": json.loads(_encode(self.manager))}

    def _store(self, expected: int, next_goals: TelosManager) -> None:
        encoded = _encode(next_goals)
        _decode(encoded, next_goals.revision)
        changed = self.conn.execute("UPDATE durable_telos SET revision=?,goals_json=? WHERE singleton=1 AND did=? AND revision=?",
                                    (next_goals.revision, encoded, self.did, expected)).rowcount
        if changed != 1:
            raise ValueError("stale Telos profile revision")

    def change(self, expected: int, apply: Callable[[TelosManager], T]) -> T:
        next_goals, outcome = self._prepare(expected, apply)
        with self.conn:
            self._store(expected, next_goals)
        self.manager = next_goals
        return outcome

    def request(
        self, command: dict[str, Any], *, author: str = "operator", h4_issuer_scope: str | None = None,
        h4_delivery: Callable[[sqlite3.Connection, dict[str, Any]], None] | None = None
    ) -> dict[str, Any]:
        """A private durable command. Replay returns its original receipt; changed reuse fails."""
        common = {"did", "request_id", "expected_revision", "action"}
        action = command.get("action")
        if not isinstance(action, str):
            raise ValueError("invalid Telos command")
        fields = {"add": {"description", "goal_type", "priority"},
                  "edit": {"goal_id", "expected_goal_revision", "description", "priority"},
                  "dismiss": {"goal_id", "expected_goal_revision"},
                  "activate": {"goal_id", "expected_goal_revision"}, "replace": {"goals"}}
        if action not in fields or set(command) != common | fields[action] or command["did"] != self.did:
            raise ValueError("invalid Telos command")
        key = command["request_id"]
        if not isinstance(key, str) or not 1 <= len(key) <= 100 or not key.isascii() or not all(c.isalnum() or c in "-_:" for c in key):
            raise ValueError("invalid request ID")
        expected = command["expected_revision"]
        if type(expected) is not int or expected < 0:
            raise ValueError("invalid profile revision")
        if action in ("add", "edit"):
            desc, priority = command["description"], command["priority"]
            if (not isinstance(desc, str) or not desc.strip() or len(desc) > 4000
                    or type(priority) not in (int, float) or not 0 <= priority <= 1):
                raise ValueError("invalid goal description or priority")
        if action not in ("add", "replace") and (not isinstance(command["goal_id"], str) or type(command["expected_goal_revision"]) is not int):
            raise ValueError("invalid goal revision")
        binding = {"author": author, "command": command}
        if h4_issuer_scope is not None:
            if action != "replace":
                raise ValueError("invalid H4 action")
            binding["h4_issuer_scope"] = h4_issuer_scope
        if h4_delivery is not None and h4_issuer_scope is None:
            raise ValueError("missing H4 issuer")
        raw = json.dumps(binding, sort_keys=True, ensure_ascii=False, allow_nan=False)
        self.conn.execute("BEGIN IMMEDIATE")
        try:
            self.refresh()
            receipt = self.conn.execute("SELECT request_json,response_json FROM durable_telos_requests WHERE request_id=?", (key,)).fetchone()
            if receipt is not None:
                if h4_delivery is not None or json.loads(receipt[0]) != binding:
                    raise ValueError("request ID already used")
                self.conn.commit()
                self.refresh()
                result: dict[str, Any] = json.loads(receipt[1])
                return result
            from noesis_brain.telos.hashing import compute_active_telos_hash
            before = compute_active_telos_hash(self.manager.all_goals()) if action == "replace" else None
            def mutate(manager: TelosManager) -> str:
                if action == "replace":
                    rows = command["goals"]
                    if not isinstance(rows, list) or len(rows) > 1000:
                        raise ValueError("invalid replacement")
                    for row in rows:
                        if (not isinstance(row, dict) or set(row) != {"description", "goal_type", "priority"}
                                or not isinstance(row["description"], str) or not row["description"].strip()
                                or len(row["description"]) > 4000 or type(row["priority"]) not in (int,float)
                                or not 0 <= row["priority"] <= 1):
                            raise ValueError("invalid replacement goal")
                        GoalType(row["goal_type"])
                    for existing in manager.all_goals():
                        existing.abandon()
                    for row in rows:
                        manager.add_goal(row["description"], GoalType(row["goal_type"]), float(row["priority"])).author = author
                    return ""
                if action == "add":
                    goal = manager.add_goal(desc, GoalType(command["goal_type"]), float(priority))
                    goal.author = author
                else:
                    found = next((g for g in manager.all_goals() if g.id == command["goal_id"]), None)
                    if found is None or found.revision != command["expected_goal_revision"] or found.status == GoalStatus.ABANDONED:
                        raise ValueError("stale or dismissed goal")
                    goal = found
                    if action == "edit":
                        goal.description, goal.priority = desc, float(priority)
                    elif action == "activate":
                        if goal.blocked_reason != "legacy_profile_requires_review":
                            raise ValueError("goal is not awaiting legacy review")
                        goal.unblock()
                        goal.blocked_reason = None
                    else:
                        goal.abandon()
                return goal.id
            next_goals, goal_id = self._prepare(expected, mutate)
            self._store(expected, next_goals)
            outcome: dict[str, Any] = {"did": self.did, "request_id": key, "revision": next_goals.revision}
            if action == "replace":
                outcome.update(telos_hash_before=before, telos_hash_after=compute_active_telos_hash(next_goals.all_goals()))
            else:
                outcome["goal_id"] = goal_id
            self.conn.execute("INSERT INTO durable_telos_requests VALUES (?, ?, ?)", (key, raw, json.dumps(outcome)))
            if h4_delivery is not None:
                h4_delivery(self.conn, outcome)
            self.conn.commit()
        except BaseException:
            self.conn.rollback()
            raise
        self.manager = next_goals
        return outcome

    def replace(self, expected: int, goals: TelosManager) -> None:
        def replace_all(manager: TelosManager) -> None:
            for goal in manager.all_goals():
                if goal.status != GoalStatus.ABANDONED:
                    goal.abandon()
            for goal in goals.all_goals():
                replacement = manager.add_goal(goal.description, goal.goal_type, goal.priority, goal.domain)
                replacement.author = "operator"
        self.change(expected, replace_all)
