"""P-POLCONFIG-01/02: exact, model-free Police intake and conviction duty."""
from __future__ import annotations

import json
import os
import re
import sqlite3
import uuid
from pathlib import Path
from typing import Any

from noesis_brain.governance.configured_duties import civic_did, fields, versioned

ACTIONS = ("police_execute_sanction", "police_investigate_complaint", "police_investigate_dispute")
LIMIT = 2**53 - 1
Json = dict[str, Any]


def uuid_id(v: Any) -> bool:
    return isinstance(v, str) and re.fullmatch(r"[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}", v) is not None


def operation_key(v: Any) -> bool:
    return uuid_id(v) and v[14] == "4" and v[19] in "89ab"


def safe_tick(v: Any) -> bool:
    return type(v) is int and 0 <= v <= LIMIT


def candidate(v: Any) -> bool:
    return (fields(v, "action target_id officer_law_id source_sha256 sanction_type")
            and v["action"] in ACTIONS and uuid_id(v["target_id"]) and uuid_id(v["officer_law_id"])
            and isinstance(v["source_sha256"], str) and re.fullmatch(r"[a-f0-9]{64}", v["source_sha256"]) is not None
            and (v["sanction_type"] in ("warning", "exile", "freeze") if v["action"] == ACTIONS[0] else v["sanction_type"] is None))


def snapshot(v: Any, did: str) -> tuple[int, list[Json]] | None:
    if (not civic_did(did) or did.lower().startswith("did:civic:noesis:human:") or
            not fields(v, "police_cas_version civic_did lifetime_tick candidates count") or not versioned(v["police_cas_version"])
            or v["civic_did"] != did or not safe_tick(v["lifetime_tick"]) or not isinstance(v["candidates"], list)
            or type(v["count"]) is not int or v["count"] != len(v["candidates"]) or v["count"] > 300
            or not all(candidate(c) for c in v["candidates"])):
        return None
    rows = v["candidates"]
    if len({(c["action"], c["target_id"]) for c in rows}) != len(rows) or len({c["officer_law_id"] for c in rows}) > 1:
        return None
    return v["lifetime_tick"], rows


def exact_receipt(v: Any, did: str, row: Json, key: str, floor: int) -> bool:
    if not fields(v, "police_cas_version civic_did receipt") or not versioned(v["police_cas_version"]) or v["civic_did"] != did:
        return False
    r = v["receipt"]
    return (fields(r, "action target_id officer_law_id source_sha256 sanction_type operation_key civic_did result_id executed_lifetime_tick")
            and all(r[k] == val for k, val in row.items()) and r["operation_key"] == key and r["civic_did"] == did
            and uuid_id(r["result_id"]) and safe_tick(r["executed_lifetime_tick"]) and r["executed_lifetime_tick"] >= floor)


def body(row: Json, key: str) -> Json:
    return {"police_cas_version": 1, "operation_key": key, "expected_officer_law_id": row["officer_law_id"],
            "expected_source_sha256": row["source_sha256"]}


class Journal:
    def __init__(self, path: Path | None):
        self.path = path

    def connect(self) -> sqlite3.Connection:
        if self.path is None or self.path.is_symlink():
            raise ValueError("police journal unavailable")
        self.path.parent.mkdir(parents=True, exist_ok=True)
        fd = os.open(self.path, os.O_CREAT | os.O_WRONLY | getattr(os, "O_NOFOLLOW", 0), 0o600)
        os.fchmod(fd, 0o600)
        os.close(fd)
        c = sqlite3.connect(self.path)
        c.execute("""CREATE TABLE IF NOT EXISTS pending (grid TEXT,did TEXT,action TEXT,target TEXT,job TEXT,key TEXT,
                   floor INTEGER,checked INTEGER,hold INTEGER,PRIMARY KEY(grid,did,key))""")
        return c

    def choose(self, grid: str, did: str, now: int | None, rows: list[Json]) -> tuple[Json, str, int, bool] | None:
        with self.connect() as c:
            c.execute("BEGIN IMMEDIATE")
            pending = []
            for job, key, floor, checked, hold in c.execute("SELECT job,key,floor,checked,hold FROM pending WHERE grid=? AND did=?", (grid,did)):
                row = json.loads(job)
                if not candidate(row) or not operation_key(key) or not safe_tick(floor) or not safe_tick(checked) or hold not in (0,1):
                    raise ValueError("invalid police journal")
                pending.append((row,key,floor,checked,hold))
            checked_now = max((p[3] for p in pending), default=0) + 1
            for row in rows if now is not None else []:
                if any(p[0] == row for p in pending):
                    continue
                key = str(uuid.uuid4())
                pending.append((row,key,now,checked_now,0))
                c.execute("INSERT INTO pending VALUES(?,?,?,?,?,?,?,?,?)",(grid,did,row["action"],row["target_id"],json.dumps(row),key,now,checked_now,0))
            if not pending:
                return None
            row,key,floor,_,hold = min(pending,key=lambda p: (p[3],ACTIONS.index(p[0]["action"]),p[0]["target_id"]))
            c.execute("UPDATE pending SET checked=? WHERE grid=? AND did=? AND key=?",(checked_now+1,grid,did,key))
            return row,key,floor,bool(hold)

    def reserve(self, grid: str, did: str, key: str, floor: int) -> bool:
        with self.connect() as c:
            return c.execute("UPDATE pending SET checked=checked WHERE grid=? AND did=? AND key=? AND hold=0 AND floor<=?", (grid,did,key,floor)).rowcount == 1

    def finish(self, grid: str, did: str, key: str, done: bool) -> None:
        with self.connect() as c:
            if done:
                c.execute("DELETE FROM pending WHERE grid=? AND did=? AND key=?",(grid,did,key))
            else:
                c.execute("UPDATE pending SET hold=1 WHERE grid=? AND did=? AND key=?",(grid,did,key))
