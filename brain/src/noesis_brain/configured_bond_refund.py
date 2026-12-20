"""P-BONDDUTY-01/02/03: configured statutory sponsor refund (Class A)."""

from __future__ import annotations

import os
import re
import sqlite3
from pathlib import Path
from typing import Any

from noesis_brain.governance.configured_duties import civic_did, fields, versioned

MATURITY = 1_051_200
LIMIT = 2**53 - 1
COOLDOWN = 50
Json = dict[str, Any]


def safe_tick(value: Any) -> bool:
    return type(value) is int and 0 <= value <= LIMIT


def request_id(value: Any) -> bool:
    return isinstance(value, str) and re.fullmatch(r"[0-9a-f]{32}", value) is not None


def candidate(row: Any) -> bool:
    return (
        fields(row, "request_id type_b_did amount_wei issued_lifetime_tick")
        and request_id(row["request_id"])
        and isinstance(row["type_b_did"], str)
        and re.fullmatch(r"did:noesis:nous:typeb:[0-9a-f]{16}", row["type_b_did"]) is not None
        and isinstance(row["amount_wei"], str)
        and re.fullmatch(r"[1-9][0-9]{0,15}", row["amount_wei"]) is not None
        and int(row["amount_wei"]) <= LIMIT
        and safe_tick(row["issued_lifetime_tick"])
    )


def snapshot(data: Any, sponsor: str) -> tuple[int, list[Json]] | None:
    if (
        not civic_did(sponsor)
        or sponsor.lower().startswith("did:civic:noesis:human:")
        or not fields(data, "bond_receipt_version sponsor_civic_did lifetime_tick bonds count")
        or not versioned(data["bond_receipt_version"])
        or data["sponsor_civic_did"] != sponsor
        or not safe_tick(data["lifetime_tick"])
        or not isinstance(data["bonds"], list)
        or type(data["count"]) is not int
        or data["count"] != len(data["bonds"])
        or data["count"] > 200
    ):
        return None
    now = data["lifetime_tick"]
    rows = data["bonds"]
    if not all(candidate(row) and now - row["issued_lifetime_tick"] >= MATURITY for row in rows):
        return None
    if len({row["request_id"] for row in rows}) != len(rows):
        return None
    return now, rows


def receipt(data: Any, sponsor: str, bond: Json, floor: int) -> bool:
    return (
        fields(
            data,
            "bond_receipt_version request_id sponsor_civic_did type_b_did amount_wei refund_lifetime_tick status",
        )
        and versioned(data["bond_receipt_version"])
        and data["sponsor_civic_did"] == sponsor
        and data["request_id"] == bond["request_id"]
        and data["type_b_did"] == bond["type_b_did"]
        and data["amount_wei"] == bond["amount_wei"]
        and data["status"] == "bond_refunded"
        and safe_tick(data["refund_lifetime_tick"])
        and data["refund_lifetime_tick"] >= floor
        and data["refund_lifetime_tick"] - bond["issued_lifetime_tick"] >= MATURITY
    )


def body(bond: Json) -> Json:
    return {
        "bond_cas_version": 1,
        "expected_amount_wei": bond["amount_wei"],
        "expected_type_b_did": bond["type_b_did"],
    }


def choose(now: int, entries: list[tuple[Json, int, int]]) -> tuple[Json, int, int] | None:
    available = [entry for entry in entries if entry[2] == -1 or now - entry[2] >= COOLDOWN]
    return (
        min(available, key=lambda entry: (entry[2], entry[0]["request_id"])) if available else None
    )


class Journal:
    """Durable scoped per-request bindings. Old or altered rows do not stall other requests."""

    def __init__(self, path: Path | None) -> None:
        self.path = path

    def connect(self) -> sqlite3.Connection:
        if self.path is None or self.path.is_symlink():
            raise ValueError("bond journal unavailable")
        self.path.parent.mkdir(parents=True, exist_ok=True)
        fd = os.open(self.path, os.O_CREAT | os.O_WRONLY | getattr(os, "O_NOFOLLOW", 0), 0o600)
        os.fchmod(fd, 0o600)
        os.close(fd)
        conn = sqlite3.connect(self.path)
        conn.execute("""CREATE TABLE IF NOT EXISTS pending (grid TEXT,sponsor TEXT,id TEXT,type_b TEXT,amount TEXT,
                    issued INTEGER,floor INTEGER,checked INTEGER,PRIMARY KEY(grid,sponsor,id))""")
        return conn

    def select(
        self, grid: str, sponsor: str, now: int, rows: list[Json]
    ) -> tuple[Json, int] | None:
        conn = self.connect()
        try:
            conn.execute("BEGIN IMMEDIATE")
            stored = {}
            for id_, type_b, amount, issued, floor, checked in conn.execute(
                "SELECT id,type_b,amount,issued,floor,checked FROM pending WHERE grid=? AND sponsor=?",
                (grid, sponsor),
            ):
                bond = {
                    "request_id": id_,
                    "type_b_did": type_b,
                    "amount_wei": amount,
                    "issued_lifetime_tick": issued,
                }
                if (
                    not candidate(bond)
                    or not safe_tick(floor)
                    or not safe_tick(checked)
                    or checked < floor
                ):
                    raise ValueError("invalid bond journal")
                stored[id_] = (bond, floor, checked)
            for bond in rows:
                stored.setdefault(bond["request_id"], (bond, now, -1))
            selected = choose(now, list(stored.values()))
            if selected is None:
                return None
            bond, floor, _ = selected
            with conn:
                conn.execute(
                    """INSERT INTO pending VALUES(?,?,?,?,?,?,?,?)
                    ON CONFLICT(grid,sponsor,id) DO UPDATE SET checked=excluded.checked""",
                    (
                        grid,
                        sponsor,
                        bond["request_id"],
                        bond["type_b_did"],
                        bond["amount_wei"],
                        bond["issued_lifetime_tick"],
                        floor,
                        now,
                    ),
                )
            return bond, floor
        finally:
            conn.close()

    def complete(self, grid: str, sponsor: str, bond: Json) -> None:
        conn = self.connect()
        try:
            with conn:
                conn.execute(
                    "DELETE FROM pending WHERE grid=? AND sponsor=? AND id=? AND type_b=? AND amount=? AND issued=?",
                    (
                        grid,
                        sponsor,
                        bond["request_id"],
                        bond["type_b_did"],
                        bond["amount_wei"],
                        bond["issued_lifetime_tick"],
                    ),
                )
        finally:
            conn.close()
