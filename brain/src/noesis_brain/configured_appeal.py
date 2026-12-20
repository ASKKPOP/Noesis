"""P-PYAPPEAL-01/02: exact local owner appeal and scoped immutable Grid receipt."""

from __future__ import annotations

import hashlib
import json
import os
import re
from pathlib import Path
from typing import Any, cast

from noesis_brain.configured_procurement import operation_key, sha
from noesis_brain.governance.configured_duties import civic_did, fields, strict_json, versioned

LIMIT = 2**53 - 1
Json = dict[str, Any]


def tick(v: Any) -> bool:
    return type(v) is int and 0 <= v <= LIMIT


def grounds_valid(v: Any) -> bool:
    if (
        not isinstance(v, str)
        or not v
        or v.strip() != v
        or v.startswith("\ufeff")
        or v.endswith("\ufeff")
    ):
        return False
    try:
        return len(v.encode("utf-16-le")) // 2 <= 4000 and bool(v.encode("utf-8"))
    except UnicodeError:
        return False


def valid_grant(g: Any) -> bool:
    return (
        fields(g, "did revision operation_key sanction_id expected_sanction_sha256 grounds")
        and isinstance(g["did"], str)
        and bool(g["did"])
        and tick(g["revision"])
        and operation_key(g["operation_key"])
        and operation_key(g["sanction_id"])
        and sha(g["expected_sanction_sha256"])
        and grounds_valid(g["grounds"])
    )


def hash_text(v: str) -> str:
    return hashlib.sha256(v.encode("utf-8")).hexdigest()


def uuid_id(v: Any) -> bool:
    return (
        isinstance(v, str)
        and re.fullmatch(
            r"[a-fA-F0-9]{8}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{12}", v
        )
        is not None
    )


def valid_sanction(v: Any) -> bool:
    if not fields(v, "sanction sanction_sha256") or not sha(v["sanction_sha256"]):
        return False
    s = v["sanction"]
    keys = "sanction_id charge_id trial_case_id sanction_type alleged_law_id executed_tick"
    if (
        not fields(s, keys)
        or not operation_key(s["sanction_id"])
        or not all(uuid_id(s[k]) for k in ("charge_id", "trial_case_id", "alleged_law_id"))
        or s["sanction_type"] not in ("warning", "fine", "freeze", "exile")
        or not tick(s["executed_tick"])
    ):
        return False
    canonical = {k: s[k] for k in keys.split()}
    return hash_text(json.dumps(canonical, separators=(",", ":"), ensure_ascii=False)) == str(
        v["sanction_sha256"]
    )


def scope(v: Any, did: str) -> tuple[int, list[Json]] | None:
    if (
        not civic_did(did)
        or did.lower().startswith("did:civic:noesis:human:")
        or not fields(v, "appeal_cas_version civic_did lifetime_tick sanctions count")
        or not versioned(v["appeal_cas_version"])
        or v["civic_did"] != did
        or not tick(v["lifetime_tick"])
        or not isinstance(v["sanctions"], list)
        or type(v["count"]) is not int
        or v["count"] != len(v["sanctions"])
        or v["count"] > 100
        or not all(valid_sanction(r) for r in v["sanctions"])
    ):
        return None
    rows = v["sanctions"]
    if len({r["sanction"]["sanction_id"] for r in rows}) != len(rows) or any(
        r["sanction"]["executed_tick"] > v["lifetime_tick"] for r in rows
    ):
        return None
    return v["lifetime_tick"], rows


def exact_scope(v: Any, did: str, g: Json) -> int | None:
    observed = scope(v, did)
    if observed is None or len(observed[1]) != 1:
        return None
    row = observed[1][0]
    return (
        observed[0]
        if row["sanction"]["sanction_id"] == g["sanction_id"]
        and row["sanction_sha256"] == g["expected_sanction_sha256"]
        else None
    )


def exact_receipt(v: Any, grid: str, civic: str, g: Json, floor: int) -> bool:
    if not fields(v, "receipt"):
        return False
    r = v["receipt"]
    return (
        fields(
            r,
            "appeal_cas_version grid_name civic_did operation_key sanction_id sanction_sha256 grounds_sha256 appeal_id case_id filed_lifetime_tick status",
        )
        and versioned(r["appeal_cas_version"])
        and r["grid_name"] == grid
        and r["civic_did"] == civic
        and r["operation_key"] == g["operation_key"]
        and r["sanction_id"] == g["sanction_id"]
        and r["sanction_sha256"] == g["expected_sanction_sha256"]
        and r["grounds_sha256"] == hash_text(g["grounds"])
        and operation_key(r["appeal_id"])
        and operation_key(r["case_id"])
        and r["appeal_id"] != r["case_id"]
        and tick(r["filed_lifetime_tick"])
        and r["filed_lifetime_tick"] >= floor
        and r["status"] == "pending"
    )


def body(g: Json) -> Json:
    return {
        "appeal_cas_version": 1,
        **{
            k: g[k] for k in ("operation_key", "sanction_id", "expected_sanction_sha256", "grounds")
        },
    }


class Journal:
    def __init__(self, path: Path | None):
        self.path = path

    def load(self) -> Json | None:
        if self.path is None or self.path.is_symlink():
            raise ValueError("appeal journal unavailable")
        try:
            row = strict_json(self.path.read_bytes())
        except FileNotFoundError:
            return None
        if (
            not fields(row, "grant civic grid phase floor")
            or not civic_did(row["civic"])
            or not isinstance(row["grid"], str)
            or row["phase"] not in ("ready", "sent", "hold", "done")
            or not tick(row["floor"])
        ):
            raise ValueError("invalid appeal journal")
        if row["phase"] == "done":
            if not fields(row["grant"], "operation_key") or not operation_key(
                row["grant"]["operation_key"]
            ):
                raise ValueError("invalid appeal completion")
        elif not valid_grant(row["grant"]):
            raise ValueError("invalid appeal grant")
        return cast(Json, row)

    def write(self, row: Json) -> None:
        path = self.path
        if path is None:
            raise ValueError("appeal journal unavailable")
        temp = path.with_name(path.name + ".tmp")
        if path.is_symlink() or temp.is_symlink():
            raise ValueError("unsafe appeal journal")
        path.parent.mkdir(parents=True, exist_ok=True)
        fd = os.open(
            temp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC | getattr(os, "O_NOFOLLOW", 0), 0o600
        )
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            os.fchmod(fd, 0o600)
            json.dump(row, f, allow_nan=False)
            f.flush()
            os.fsync(f.fileno())
        os.replace(temp, path)
        fd = os.open(path.parent, os.O_RDONLY)
        try:
            os.fsync(fd)
        finally:
            os.close(fd)

    def authorize(self, g: Json, civic: str, grid: str) -> bool:
        prior = self.load()
        if not valid_grant(g) or not civic_did(civic):
            return False
        if prior:
            old = prior["grant"]
            if prior["phase"] == "done":
                if old["operation_key"] == g["operation_key"]:
                    return False
            else:
                if prior["civic"] != civic or prior["grid"] != grid or prior["phase"] == "hold":
                    return False
                if prior["phase"] == "sent" or old["operation_key"] == g["operation_key"]:
                    if {**old, "revision": g["revision"]} != g:
                        return False
                    self.write({**prior, "grant": g})
                    return True
        self.write({"grant": g, "civic": civic, "grid": grid, "phase": "ready", "floor": 0})
        return True

    def done(self, row: Json) -> None:
        self.write(
            {**row, "phase": "done", "grant": {"operation_key": row["grant"]["operation_key"]}}
        )
