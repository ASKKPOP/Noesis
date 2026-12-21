"""P-PYTYPEBFINAL-01: exact approved own sponsorship and durable receipt."""

from __future__ import annotations
import json
import os
import re
import sqlite3
from pathlib import Path
from typing import Any
from noesis_brain.configured_appeal import hash_text, tick, uuid_id
from noesis_brain.configured_bond_refund import request_id, COOLDOWN
from noesis_brain.configured_procurement import sha
from noesis_brain.governance.configured_duties import civic_did, fields, versioned

KEYS = "request_id type_b_did sponsor_civic_did portal_approval_id brain_key_sha256 pq_key_sha256 filed_lifetime_tick eligible_lifetime_tick approval_lifetime_tick bond_amount_wei"
Json = dict[str, Any]


def candidate(row: Any, sponsor: str, now: int) -> bool:
    if not fields(row, "decision approval_sha256") or not sha(row["approval_sha256"]):
        return False
    d = row["decision"]
    if not fields(d, KEYS):
        return False
    if not (
        request_id(d["request_id"])
        and isinstance(d["type_b_did"], str)
        and re.fullmatch(r"did:noesis:nous:typeb:[0-9a-f]{16}", d["type_b_did"])
        and d["sponsor_civic_did"] == sponsor
        and uuid_id(d["portal_approval_id"])
        and sha(d["brain_key_sha256"])
        and (d["pq_key_sha256"] is None or sha(d["pq_key_sha256"]))
        and all(
            tick(d[k])
            for k in ("filed_lifetime_tick", "eligible_lifetime_tick", "approval_lifetime_tick")
        )
        and d["eligible_lifetime_tick"] - d["filed_lifetime_tick"] == 20160
        and d["eligible_lifetime_tick"] <= d["approval_lifetime_tick"] <= now
        and isinstance(d["bond_amount_wei"], str)
        and re.fullmatch(r"[1-9][0-9]{0,15}", d["bond_amount_wei"])
        and int(d["bond_amount_wei"]) <= 2**53 - 1
    ):
        return False
    return bool(
        hash_text(
            json.dumps({k: d[k] for k in KEYS.split()}, separators=(",", ":"), ensure_ascii=False)
        )
        == row["approval_sha256"]
    )


def snapshot(data: Any, sponsor: str) -> tuple[int, list[Json]] | None:
    if not (
        civic_did(sponsor)
        and not sponsor.lower().startswith("did:civic:noesis:human:")
        and fields(data, "finalization_cas_version sponsor_civic_did lifetime_tick decisions count")
        and versioned(data["finalization_cas_version"])
        and data["sponsor_civic_did"] == sponsor
        and tick(data["lifetime_tick"])
        and isinstance(data["decisions"], list)
        and type(data["count"]) is int
        and data["count"] == len(data["decisions"]) <= 100
        and all(candidate(row, sponsor, data["lifetime_tick"]) for row in data["decisions"])
    ):
        return None
    if len({r["decision"]["request_id"] for r in data["decisions"]}) != data["count"]:
        return None
    return data["lifetime_tick"], data["decisions"]


def operation_key(row: Json) -> str:
    h = hash_text("type-b-finalization:" + row["approval_sha256"])
    return f"{h[:8]}-{h[8:12]}-4{h[13:16]}-8{h[17:20]}-{h[20:32]}"


def body(row: Json) -> Json:
    return {
        "finalization_cas_version": 1,
        "operation_key": operation_key(row),
        "expected_approval_sha256": row["approval_sha256"],
    }


def receipt(data: Any, grid: str, sponsor: str, row: Json, floor: int) -> bool:
    if not fields(data, "receipt"):
        return False
    r = data["receipt"]
    d = row["decision"]
    return (
        fields(
            r,
            "finalization_cas_version grid_name sponsor_civic_did operation_key request_id type_b_did portal_approval_id approval_sha256 finalized_lifetime_tick status",
        )
        and versioned(r["finalization_cas_version"])
        and r["grid_name"] == grid
        and r["sponsor_civic_did"] == sponsor
        and r["operation_key"] == operation_key(row)
        and r["request_id"] == d["request_id"]
        and r["type_b_did"] == d["type_b_did"]
        and r["portal_approval_id"] == d["portal_approval_id"]
        and r["approval_sha256"] == row["approval_sha256"]
        and tick(r["finalized_lifetime_tick"])
        and r["finalized_lifetime_tick"] >= max(floor, d["approval_lifetime_tick"])
        and r["status"] == "sponsored"
    )


class Journal:
    def __init__(self, path: Path | None) -> None:
        self.path = path

    def connect(self) -> sqlite3.Connection:
        if self.path is None or self.path.is_symlink():
            raise ValueError("finalization journal unavailable")
        self.path.parent.mkdir(parents=True, exist_ok=True)
        fd = os.open(self.path, os.O_CREAT | os.O_WRONLY | getattr(os, "O_NOFOLLOW", 0), 0o600)
        os.fchmod(fd, 0o600)
        os.close(fd)
        conn = sqlite3.connect(self.path)
        conn.execute(
            "CREATE TABLE IF NOT EXISTS pending(grid TEXT,sponsor TEXT,id TEXT,card TEXT,floor INTEGER,checked INTEGER,PRIMARY KEY(grid,sponsor,id))"
        )
        return conn

    def select(
        self, grid: str, sponsor: str, now: int, rows: list[Json]
    ) -> tuple[Json, int] | None:
        conn = self.connect()
        try:
            conn.execute("BEGIN IMMEDIATE")
            stored: dict[str, tuple[Json, int, int]] = {}
            for id_, raw, floor, checked in conn.execute(
                "SELECT id,card,floor,checked FROM pending WHERE grid=? AND sponsor=?",
                (grid, sponsor),
            ):
                row = json.loads(raw)
                if (
                    not tick(floor)
                    or not tick(checked)
                    or checked < floor
                    or not candidate(row, sponsor, floor)
                    or row["decision"]["request_id"] != id_
                ):
                    raise ValueError("invalid finalization journal")
                stored[id_] = (row, floor, checked)
            for row in rows:
                stored.setdefault(row["decision"]["request_id"], (row, now, -1))
            available = [e for e in stored.values() if e[2] == -1 or now - e[2] >= COOLDOWN]
            if not available:
                return None
            row, floor, _ = min(available, key=lambda e: (e[2], e[0]["decision"]["request_id"]))
            with conn:
                conn.execute(
                    "INSERT INTO pending VALUES(?,?,?,?,?,?) ON CONFLICT(grid,sponsor,id) DO UPDATE SET checked=excluded.checked",
                    (grid, sponsor, row["decision"]["request_id"], json.dumps(row), floor, now),
                )
            return row, floor
        finally:
            conn.close()

    def complete(self, grid: str, sponsor: str, row: Json) -> None:
        conn = self.connect()
        try:
            with conn:
                conn.execute(
                    "DELETE FROM pending WHERE grid=? AND sponsor=? AND id=? AND card=?",
                    (grid, sponsor, row["decision"]["request_id"], json.dumps(row)),
                )
        finally:
            conn.close()
