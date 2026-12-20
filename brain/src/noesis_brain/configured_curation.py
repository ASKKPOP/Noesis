"""P-CURDUTY-01/02/03: exact owner-reviewed editorial choice under elected term."""

from __future__ import annotations
import hashlib
import json
import os
import re
from pathlib import Path
from typing import Any
from noesis_brain.governance.configured_duties import fields, civic_did, strict_json, versioned

Json = dict[str, Any]


def category(x: Any) -> bool:
    try:
        return isinstance(x, str) and bool(x.strip()) and len(x.encode("utf-16-le")) <= 64
    except UnicodeError:
        return False


def key(x: Any) -> bool:
    return (
        isinstance(x, str)
        and re.fullmatch(r"[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}", x)
        is not None
    )


def digest(x: Any) -> bool:
    return isinstance(x, str) and re.fullmatch(r"[0-9a-f]{64}", x) is not None


def tick(x: Any) -> bool:
    return type(x) is int and 0 <= x <= 2**53 - 1


def grant_valid(g: Any) -> bool:
    if not fields(
        g,
        "did revision operation_key term_key entry_id expected_entry_sha256 action category related_entry_id expected_related_sha256",
    ):
        return False
    if not (
        isinstance(g["did"], str)
        and tick(g["revision"])
        and all(key(g[k]) for k in ("operation_key", "term_key", "entry_id"))
        and digest(g["expected_entry_sha256"])
    ):
        return False
    action = g["action"]
    if action == "categorize":
        return (
            category(g["category"])
            and g["related_entry_id"] is None
            and g["expected_related_sha256"] is None
        )
    if action == "link":
        return (
            g["category"] is None
            and key(g["related_entry_id"])
            and g["related_entry_id"] != g["entry_id"]
            and digest(g["expected_related_sha256"])
        )
    return action in ("pin", "flag") and all(
        g[k] is None for k in ("category", "related_entry_id", "expected_related_sha256")
    )


def entry_hash(entry: Json) -> str:
    return hashlib.sha256(
        json.dumps(entry, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode()
    ).hexdigest()


def entry_valid(x: Any) -> bool:
    if not fields(x, "entry_id content_hash title body category status pinned"):
        return False
    return (
        key(x["entry_id"])
        and digest(x["content_hash"])
        and isinstance(x["title"], str)
        and isinstance(x["body"], str)
        and category(x["category"])
        and x["status"] in ("published", "flagged")
        and type(x["pinned"]) is bool
        and hashlib.sha256((x["title"] + "\n" + x["body"]).encode()).hexdigest()
        == x["content_hash"]
    )


def term_valid(t: Any) -> bool:
    return (
        fields(t, "term_key start_lifetime_tick end_lifetime_tick")
        and key(t["term_key"])
        and tick(t["start_lifetime_tick"])
        and tick(t["end_lifetime_tick"])
        and t["start_lifetime_tick"] < t["end_lifetime_tick"]
    )


def scoped(data: Any, civic: str, entry_id: str | None = None) -> bool:
    keys = "curation_cas_version civic_did lifetime_tick term categories" + (
        " entry entry_sha256" if entry_id else ""
    )
    if not (
        fields(data, keys)
        and versioned(data["curation_cas_version"])
        and civic_did(civic)
        and data["civic_did"] == civic
        and isinstance(data["categories"], list)
        and all(category(c) for c in data["categories"])
        and len(set(data["categories"])) == len(data["categories"])
        and tick(data["lifetime_tick"])
        and term_valid(data["term"])
        and data["term"]["start_lifetime_tick"]
        <= data["lifetime_tick"]
        < data["term"]["end_lifetime_tick"]
    ):
        return False
    if entry_id is None:
        return True
    e = data["entry"]
    return (
        entry_valid(e)
        and e["status"] == "published"
        and e["entry_id"] == entry_id
        and data["entry_sha256"] == entry_hash(e)
    )


def eligible(g: Json, view: Any, civic: str, related: Any = None) -> bool:
    if (
        not grant_valid(g)
        or not scoped(view, civic, g["entry_id"])
        or view["term"]["term_key"] != g["term_key"]
        or view["entry_sha256"] != g["expected_entry_sha256"]
    ):
        return False
    e = view["entry"]
    a = g["action"]
    if a == "pin":
        return not e["pinned"]
    if a == "categorize":
        return e["category"] != g["category"] and g["category"] in view["categories"]
    if a == "link":
        return (
            scoped(related, civic, g["related_entry_id"])
            and related["term"] == view["term"]
            and related["entry_sha256"] == g["expected_related_sha256"]
        )
    return bool(a == "flag")


def body(g: Json) -> Json:
    return {
        "curation_cas_version": 1,
        **{
            k: g[k]
            for k in (
                "operation_key",
                "term_key",
                "expected_entry_sha256",
                "action",
                "category",
                "related_entry_id",
                "expected_related_sha256",
            )
        },
    }


def exact_receipt(g: Json, before: Json, term: Json, floor: int, civic: str, r: Any) -> bool:
    expected = {**body(g), "entry_id": g["entry_id"], "civic_did": civic}
    if (
        not fields(r, " ".join(expected) + " applied_lifetime_tick result_entry_sha256")
        or not versioned(r["curation_cas_version"])
        or not all(r[k] == v for k, v in expected.items())
    ):
        return False
    result = before.copy()
    if g["action"] == "pin":
        result["pinned"] = True
    elif g["action"] == "flag":
        result["status"] = "flagged"
    elif g["action"] == "categorize":
        result["category"] = g["category"]
    return (
        tick(r["applied_lifetime_tick"])
        and floor <= r["applied_lifetime_tick"] < term["end_lifetime_tick"]
        and r["result_entry_sha256"] == entry_hash(result)
    )


class Journal:
    def __init__(self, path: Path | None) -> None:
        self.path = path

    def load(self) -> Json | None:
        if self.path is None or self.path.is_symlink():
            raise ValueError("curation journal unavailable")
        try:
            row = strict_json(self.path.read_bytes())
        except FileNotFoundError:
            return None
        if (
            not fields(row, "grant civic grid phase before term floor")
            or not grant_valid(row["grant"])
            or not civic_did(row["civic"])
            or not isinstance(row["grid"], str)
            or row["phase"] not in ("ready", "sent", "held", "done")
        ):
            raise ValueError("curation journal invalid")
        if row["phase"] != "ready" and (
            not entry_valid(row["before"])
            or entry_hash(row["before"]) != row["grant"]["expected_entry_sha256"]
            or not term_valid(row["term"])
            or row["term"]["term_key"] != row["grant"]["term_key"]
            or not tick(row["floor"])
        ):
            raise ValueError("curation journal invalid")
        return row  # type: ignore[no-any-return]

    def save(self, row: Json) -> None:
        if self.path is None or self.path.is_symlink():
            raise ValueError("curation journal unavailable")
        self.path.parent.mkdir(parents=True, exist_ok=True)
        tmp = self.path.with_name(self.path.name + ".tmp")
        fd = os.open(
            tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC | getattr(os, "O_NOFOLLOW", 0), 0o600
        )
        with os.fdopen(fd, "w", encoding="utf8") as out:
            os.fchmod(fd, 0o600)
            json.dump(row, out, allow_nan=False)
            out.flush()
            os.fsync(out.fileno())
        os.replace(tmp, self.path)
        fd = os.open(self.path.parent, os.O_RDONLY)
        try:
            os.fsync(fd)
        finally:
            os.close(fd)

    def authorize(self, g: Json, civic: str, grid: str) -> bool:
        if not grant_valid(g) or not civic_did(civic):
            return False
        old = self.load()
        if old and old["phase"] != "done":
            if old["civic"] != civic or old["grid"] != grid:
                return False
            if old["grant"]["operation_key"] == g["operation_key"]:
                if {**old["grant"], "revision": g["revision"]} != g:
                    return False
                self.save({**old, "grant": g})
                return True
            if old["phase"] != "ready":
                return False
        self.save(
            {
                "grant": g,
                "civic": civic,
                "grid": grid,
                "phase": "ready",
                "before": None,
                "term": None,
                "floor": None,
            }
        )
        return True
