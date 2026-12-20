"""Owner-authorized, independent procurement lifecycle in configured mode (class A)."""
from __future__ import annotations

import hashlib
import json
import math
import os
import re
import uuid
from decimal import Decimal
from pathlib import Path
from typing import Any, cast

from noesis_brain.governance.configured_duties import civic_did, fields, strict_json, versioned

# P-PYPROC-01: only an exact owner grant, caller, live projection and current
# policy can authorize a new procurement mutation.
# P-PYPROC-02: only an exact immutable receipt advances an already reserved
# operation; no uncertain mutation is dispatched twice.
# P-PYPROC-03: a built claim requires the exact acknowledged own design and
# unchanged contract revision; a take requires an approved delivery payload.
_COMMON = "did revision operation_key action target_id"
_FIELDS = {
    "bid": "expected_notice_sha256 price_wei artifact_spec",
    "take": "expected_notice_sha256 wage_wei design_items",
    "design": "expected_design_sha256 expected_returned_count design_items",
    "built": "expected_design_sha256 expected_returned_count",
}


def identifier(value: Any) -> bool:
    return isinstance(value, str) and re.fullmatch(r"[A-Za-z0-9_:-]{1,128}", value) is not None


def operation_key(value: Any) -> bool:
    try:
        return isinstance(value, str) and str(uuid.UUID(value)) == value and uuid.UUID(value).version == 4
    except ValueError:
        return False


def sha(value: Any) -> bool:
    return isinstance(value, str) and re.fullmatch(r"[a-f0-9]{64}", value) is not None


def decimal_wei(value: Any) -> bool:
    return isinstance(value, str) and re.fullmatch(r"0|[1-9][0-9]{0,64}", value) is not None


def tick(value: Any) -> bool:
    return type(value) is int and 0 <= value <= 2**53 - 1


def _number(value: Any) -> str:
    # Use the same conservative coordinates as the Rust owner grant: decimal
    # values with at most six fractional digits, within a finite bounded range.
    if type(value) not in (int, float) or abs(value) > 1_000_000 or not math.isfinite(value):
        raise ValueError("invalid design number")
    if value == 0:
        return "0"
    number = Decimal(str(value))
    exponent = number.as_tuple().exponent
    if not isinstance(exponent, int) or exponent < -6:
        raise ValueError("design precision exceeds six fractional digits")
    fixed = format(number, "f")
    return fixed.rstrip("0").rstrip(".") if "." in fixed else fixed


def _quoted(text: str) -> str:
    text.encode("utf-8")
    return json.dumps(text, ensure_ascii=False)


def design_sha(items: Any) -> str:
    if not isinstance(items, list) or not 1 <= len(items) <= 400:
        raise ValueError("invalid design")
    encoded = []
    for item in items:
        if not isinstance(item, dict) or not {"kind", "pos", "size"} <= set(item) <= {"kind", "pos", "size", "rotY", "color", "label"}:
            raise ValueError("invalid design fields")
        if not isinstance(item["kind"], str) or re.fullmatch(r"[a-z][a-z0-9_]{0,39}", item["kind"]) is None:
            raise ValueError("invalid design kind")
        row = ['"kind":' + _quoted(item["kind"])]
        for key in ("pos", "size"):
            vec = item[key]
            if not isinstance(vec, list) or len(vec) != 3:
                raise ValueError("invalid design vector")
            values = [_number(v) for v in vec]
            if key == "size" and not all(0 < v <= 60 for v in vec):
                raise ValueError("invalid design size")
            row.append(_quoted(key) + ":[" + ",".join(values) + "]")
        if "rotY" in item:
            row.append('"rotY":' + _number(item["rotY"]))
        if "color" in item:
            if not isinstance(item["color"], str) or re.fullmatch(r"#[a-fA-F0-9]{6}", item["color"]) is None:
                raise ValueError("invalid design color")
            row.append('"color":' + _quoted(item["color"]))
        if "label" in item:
            if not isinstance(item["label"], str) or len(item["label"].encode("utf-16-le")) > 160:
                raise ValueError("invalid design label")
            row.append('"label":' + _quoted(item["label"]))
        encoded.append("{" + ",".join(row) + "}")
    raw = ("[" + ",".join(encoded) + "]").encode()
    if len(raw) > 200 * 1024:
        raise ValueError("design too large")
    return hashlib.sha256(raw).hexdigest()


def valid_grant(grant: Any, *, derived: bool = False) -> bool:
    try:
        if not isinstance(grant, dict) or not isinstance(grant.get("action"), str) or grant["action"] not in _FIELDS:
            return False
        action = grant["action"]
        if not fields(grant, _COMMON + " " + _FIELDS[action]) or (action == "built" and not derived):
            return False
        if not (isinstance(grant["did"], str) and tick(grant["revision"]) and operation_key(grant["operation_key"]) and operation_key(grant["target_id"])):
            return False
        if action in ("bid", "take") and not sha(grant["expected_notice_sha256"]):
            return False
        if action == "bid":
            artifact = grant["artifact_spec"]
            return decimal_wei(grant["price_wei"]) and isinstance(artifact, str) and bool(artifact.strip()) and len(artifact.encode("utf-16-le")) <= 8000
        if action in ("design", "built"):
            expected = grant["expected_design_sha256"]
            if not tick(grant["expected_returned_count"]) or (expected is not None and not sha(expected)):
                return False
            if action == "built":
                return sha(expected)
        if action == "take" and (not decimal_wei(grant["wage_wei"]) or grant["wage_wei"] == "0"):
            return False
        design_sha(grant["design_items"])
        return True
    except (TypeError, ValueError, OverflowError, UnicodeError, KeyError):
        return False


def snapshot_identity(snapshot: Any, civic: str, keys: str) -> bool:
    return (civic_did(civic) and fields(snapshot, keys + " procurement_cas_version civic_did lifetime_tick")
            and versioned(snapshot["procurement_cas_version"]) and snapshot["civic_did"] == civic
            and tick(snapshot["lifetime_tick"]))


def notice_projection(snapshot: Any, civic: str) -> dict[str, Any] | None:
    if not snapshot_identity(snapshot, civic, "notice notice_sha256") or not sha(snapshot["notice_sha256"]):
        return None
    n = snapshot["notice"]
    if not fields(n, "notice_id title spec budget_wei zone function_type status deadline_tick parcel_id"):
        return None
    if (not operation_key(n["notice_id"]) or not decimal_wei(n["budget_wei"]) or not tick(n["deadline_tick"])
            or not all(isinstance(n[k], str) for k in ("title", "spec", "zone", "function_type", "status"))
            or (n["parcel_id"] is not None and not identifier(n["parcel_id"]))):
        return None
    return cast(dict[str, Any], n)


def project_notice(grant: dict[str, Any], snapshot: Any, civic: str) -> bool:
    if not valid_grant(grant) or grant["action"] not in ("bid", "take"):
        return False
    n = notice_projection(snapshot, civic)
    if (n is None or n["notice_id"] != grant["target_id"] or n["status"] != "open"
            or snapshot["notice_sha256"] != grant["expected_notice_sha256"]
            or snapshot["lifetime_tick"] > n["deadline_tick"]):
        return False
    if grant["action"] == "bid":
        return n["parcel_id"] is None and int(grant["price_wei"]) <= int(n["budget_wei"])
    return n["parcel_id"] is not None and n["budget_wei"] == grant["wage_wei"]


def own_contracts(snapshot: Any, civic: str) -> list[dict[str, Any]] | None:
    if not snapshot_identity(snapshot, civic, "contracts count"):
        return None
    rows = snapshot["contracts"]
    if not isinstance(rows, list) or type(snapshot["count"]) is not int or snapshot["count"] != len(rows):
        return None
    seen = set()
    for row in rows:
        if not fields(row, "contract_id notice_id title parcel_id status award_wei paid_wei taken_at_s built_at_s inspection_note design_sha256 design_at_s design_note returned_count design_brief"):
            return None
        contract = row["contract_id"]
        if (not operation_key(contract) or contract in seen or not operation_key(row["notice_id"]) or not decimal_wei(row["award_wei"])
                or not tick(row["returned_count"]) or row["status"] not in ("active", "built", "settled", "cancelled", "fired")
                or (row["parcel_id"] is not None and not identifier(row["parcel_id"]))
                or (row["design_sha256"] is not None and not sha(row["design_sha256"]))):
            return None
        seen.add(contract)
    return rows


def project_contract(grant: dict[str, Any], rows: list[dict[str, Any]] | None) -> bool:
    if rows is None or not valid_grant(grant, derived=True) or grant["action"] not in ("design", "built"):
        return False
    return any(row["contract_id"] == grant["target_id"] and row["parcel_id"] is not None
               and row["status"] == "active" and row["design_sha256"] == grant["expected_design_sha256"]
               and row["returned_count"] == grant["expected_returned_count"] for row in rows)


def body(grant: dict[str, Any]) -> dict[str, Any]:
    action = grant["action"]
    out = {"procurement_cas_version": 1, "operation_key": grant["operation_key"]}
    if action in ("bid", "take"):
        out["expected_notice_sha256"] = grant["expected_notice_sha256"]
        if action == "bid":
            out.update(price_wei=grant["price_wei"], artifact_spec=grant["artifact_spec"])
    else:
        out.update(expected_design_sha256=grant["expected_design_sha256"], expected_returned_count=grant["expected_returned_count"])
        if action == "design":
            out["items"] = grant["design_items"]
    return out


def exact_receipt(grant: dict[str, Any], civic: str, envelope: Any, status: int | None = None) -> dict[str, Any] | None:
    action = grant["action"]
    if not fields(envelope, "procurement_cas_version civic_did receipt" + (" ok" if status is not None else "")):
        return None
    if not versioned(envelope["procurement_cas_version"]) or envelope["civic_did"] != civic:
        return None
    if status is not None and (envelope["ok"] is not True or status != (201 if action in ("bid", "take") else 200)):
        return None
    receipt = envelope["receipt"]
    expected = {"operation_key": grant["operation_key"], "action": "procurement_" + action, "target_id": grant["target_id"], "civic_did": civic}
    if action in ("bid", "take"):
        expected["notice_sha256"] = grant["expected_notice_sha256"]
        if action == "bid":
            expected.update(price_wei=grant["price_wei"], artifact_sha256=hashlib.sha256(grant["artifact_spec"].encode()).hexdigest())
            key = "bid_id"
        else:
            expected["wage_wei"] = grant["wage_wei"]
            key = "contract_id"
        if not isinstance(receipt, dict) or not operation_key(receipt.get(key)):
            return None
        expected[key] = receipt[key]
    else:
        expected.update(design_sha256=design_sha(grant["design_items"]) if action == "design" else grant["expected_design_sha256"],
                        returned_count=grant["expected_returned_count"])
        if not isinstance(receipt, dict) or type(receipt.get("returned_count")) is not int:
            return None
    return receipt if receipt == expected else None


class ProcurementJournal:
    """Single durable owner grant, with each uncertain send retained until exact evidence."""

    def __init__(self, path: Path | None) -> None:
        self.path = path

    def load(self) -> dict[str, Any] | None:
        if self.path is None or self.path.is_symlink():
            raise ValueError("procurement journal unavailable")
        try:
            row = strict_json(self.path.read_bytes())
        except FileNotFoundError:
            return None
        if not fields(row, "grant civic phase previous") or not valid_grant(row["grant"], derived=True) or not civic_did(row["civic"]) or row["phase"] not in ("ready", "sent", "sent_hold", "done"):
            raise ValueError("invalid procurement journal")
        previous = row["previous"]
        if previous is not None and not isinstance(previous, dict):
            raise ValueError("invalid procurement journal")
        grant = row["grant"]
        if row["phase"] != "done" and grant["action"] in ("bid", "take") and previous is not None:
            raise ValueError("unexpected procurement predecessor")
        if row["phase"] != "done" and grant["action"] == "built":
            if (previous is None or not fields(previous, "operation_key action target_id civic_did design_sha256 returned_count")
                    or previous["action"] != "procurement_design" or previous["target_id"] != grant["target_id"]
                    or previous["civic_did"] != row["civic"] or previous["design_sha256"] != grant["expected_design_sha256"]
                    or type(previous["returned_count"]) is not int or previous["returned_count"] != grant["expected_returned_count"]
                    or not operation_key(previous["operation_key"])):
                raise ValueError("unverified design predecessor")
        if row["phase"] != "done" and grant["action"] == "design" and previous is not None:
            if (not fields(previous, "operation_key action target_id civic_did notice_sha256 contract_id wage_wei")
                    or previous["action"] != "procurement_take" or previous["contract_id"] != grant["target_id"]
                    or previous["civic_did"] != row["civic"] or not operation_key(previous["operation_key"])
                    or not operation_key(previous["target_id"]) or not sha(previous["notice_sha256"])
                    or not decimal_wei(previous["wage_wei"]) or grant["expected_design_sha256"] is not None
                    or grant["expected_returned_count"] != 0):
                raise ValueError("unverified take predecessor")
        return cast(dict[str, Any], row)

    def write(self, row: dict[str, Any]) -> None:
        if self.path is None:
            raise ValueError("procurement journal unavailable")
        path = self.path
        scratch = path.with_name(path.name + ".tmp")
        if path.is_symlink() or scratch.is_symlink():
            raise ValueError("unsafe procurement journal")
        path.parent.mkdir(parents=True, exist_ok=True)
        fd = os.open(scratch, os.O_WRONLY | os.O_CREAT | os.O_TRUNC | getattr(os, "O_NOFOLLOW", 0), 0o600)
        with os.fdopen(fd, "w", encoding="utf-8") as out:
            os.fchmod(fd, 0o600)
            json.dump(row, out, allow_nan=False)
            out.flush()
            os.fsync(out.fileno())
        os.replace(scratch, path)
        fd = os.open(path.parent, os.O_RDONLY)
        try:
            os.fsync(fd)
        finally:
            os.close(fd)

    def authorize(self, grant: dict[str, Any], civic: str) -> bool:
        existing = self.load()
        if not valid_grant(grant) or not civic_did(civic):
            return False
        if existing is not None and existing["phase"] != "done":
            # An unsent owner-only grant can be restored at a fresh revision or
            # replaced with a new key. An uncertain or derived duty stays intact.
            prior = existing["grant"]
            if existing["phase"] != "ready" or existing["previous"] is not None or existing["civic"] != civic:
                return False
            if prior["operation_key"] == grant["operation_key"] and {**prior, "revision": grant["revision"]} != grant:
                return False
        self.write({"grant": grant, "civic": civic, "phase": "ready", "previous": None})
        return True


def advance(row: dict[str, Any], receipt: dict[str, Any]) -> dict[str, Any]:
    grant = row["grant"]
    action = grant["action"]
    common = {"did": grant["did"], "revision": grant["revision"], "operation_key": str(uuid.uuid4())}
    if action == "take":
        child = {**common, "action": "design", "target_id": receipt["contract_id"], "expected_design_sha256": None,
                 "expected_returned_count": 0, "design_items": grant["design_items"]}
    elif action == "design":
        child = {**common, "action": "built", "target_id": grant["target_id"], "expected_design_sha256": receipt["design_sha256"],
                 "expected_returned_count": receipt["returned_count"]}
    else:
        return {**row, "phase": "done", "previous": receipt}
    return {"grant": child, "civic": row["civic"], "phase": "ready", "previous": receipt}
