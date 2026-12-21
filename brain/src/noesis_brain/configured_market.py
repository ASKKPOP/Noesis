"""P-PYMARKET-01: exact local party declaration and immutable scoped receipt."""

from __future__ import annotations
import json
import os
import re
from pathlib import Path
from typing import Any, cast
from noesis_brain.configured_appeal import tick, hash_text
from noesis_brain.configured_procurement import operation_key, sha
from noesis_brain.governance.configured_duties import civic_did, fields, strict_json, versioned

Json = dict[str, Any]
SALE_KEYS = "listing_id escrow_id bid_id title description buyer_civic_did seller_civic_did seller_business_did party amount_wei accepted_at_tick buyer_confirmed seller_confirmed irs_fee_bps settlement_timeout_ticks zone_parcel_id zone_tax_bps zone_tax_wei"
ACTIONS = {"delivery_confirmed": "market_confirm_settlement", "sale_disputed": "market_dispute"}


def amount(v: Any) -> bool:
    return (
        isinstance(v, str)
        and re.fullmatch(r"0|[1-9][0-9]{0,15}", v) is not None
        and int(v) <= 2**53 - 1
    )


def valid_sale(v: Any) -> bool:
    return (
        fields(v, SALE_KEYS)
        and all(operation_key(v[k]) for k in ("listing_id", "escrow_id", "bid_id"))
        and all(isinstance(v[k], str) for k in ("title", "description", "seller_business_did"))
        and civic_did(v["buyer_civic_did"])
        and civic_did(v["seller_civic_did"])
        and v["buyer_civic_did"] != v["seller_civic_did"]
        and v["party"] in ("buyer", "seller")
        and amount(v["amount_wei"])
        and int(v["amount_wei"]) > 0
        and tick(v["accepted_at_tick"])
        and type(v["buyer_confirmed"]) is bool
        and type(v["seller_confirmed"]) is bool
        and tick(v["irs_fee_bps"])
        and 100 <= v["irs_fee_bps"] <= 300
        and tick(v["settlement_timeout_ticks"])
        and v["settlement_timeout_ticks"] > 0
        and (v["zone_parcel_id"] is None or isinstance(v["zone_parcel_id"], str))
        and tick(v["zone_tax_bps"])
        and amount(v["zone_tax_wei"])
        and int(v["zone_tax_wei"]) <= int(v["amount_wei"])
    )


def sale_hash(v: Json) -> str:
    try:
        return hash_text(
            json.dumps(
                {k: v[k] for k in SALE_KEYS.split()}, separators=(",", ":"), ensure_ascii=False
            )
        )
    except UnicodeError:
        return ""


def valid_grant(g: Any) -> bool:
    return (
        fields(g, "did revision operation_key listing_id expected_sale_sha256 declaration sale")
        and isinstance(g["did"], str)
        and bool(g["did"])
        and tick(g["revision"])
        and operation_key(g["operation_key"])
        and operation_key(g["listing_id"])
        and sha(g["expected_sale_sha256"])
        and isinstance(g["declaration"], str)
        and g["declaration"] in ACTIONS
        and valid_sale(g["sale"])
        and g["sale"]["listing_id"] == g["listing_id"]
        and sale_hash(g["sale"]) == g["expected_sale_sha256"]
        and (
            g["declaration"] == "sale_disputed" or not g["sale"][g["sale"]["party"] + "_confirmed"]
        )
    )


def scope(v: Any, did: str) -> tuple[int, list[Json]] | None:
    if (
        not civic_did(did)
        or did.lower().startswith("did:civic:noesis:human:")
        or not fields(v, "market_cas_version civic_did lifetime_tick sales count")
        or not versioned(v["market_cas_version"])
        or v["civic_did"] != did
        or not tick(v["lifetime_tick"])
        or not isinstance(v["sales"], list)
        or type(v["count"]) is not int
        or v["count"] != len(v["sales"])
        or v["count"] > 100
    ):
        return None
    now = v["lifetime_tick"]
    rows = v["sales"]
    for row in rows:
        if not fields(row, "sale sale_sha256") or not valid_sale(row["sale"]):
            return None
        s = row["sale"]
        if (
            s[s["party"] + "_civic_did"] != did
            or row["sale_sha256"] != sale_hash(s)
            or not 0 <= now - s["accepted_at_tick"] <= s["settlement_timeout_ticks"]
        ):
            return None
    if len({r["sale"]["listing_id"] for r in rows}) != len(rows):
        return None
    return now, rows


def exact_scope(v: Any, did: str, g: Json) -> int | None:
    observed = scope(v, did)
    if (
        not valid_grant(g)
        or observed is None
        or observed[1] != [{"sale": g["sale"], "sale_sha256": g["expected_sale_sha256"]}]
    ):
        return None
    return observed[0]


def exact_receipt(v: Any, grid: str, civic: str, g: Json, floor: int) -> bool:
    if not fields(v, "receipt") or not valid_grant(g):
        return False
    r = v["receipt"]
    s = g["sale"]
    if not fields(
        r,
        "market_cas_version grid_name civic_did operation_key action listing_id sale_sha256 party declaration applied_lifetime_tick status seller_payout_wei irs_fee_wei zone_tax_wei dispute_id investigation_id",
    ):
        return False
    if not (
        versioned(r["market_cas_version"])
        and r["grid_name"] == grid
        and r["civic_did"] == civic
        and r["operation_key"] == g["operation_key"]
        and r["action"] == ACTIONS[g["declaration"]]
        and r["listing_id"] == g["listing_id"]
        and r["sale_sha256"] == g["expected_sale_sha256"]
        and r["party"] == s["party"]
        and r["declaration"] == g["declaration"]
        and tick(r["applied_lifetime_tick"])
        and floor
        <= r["applied_lifetime_tick"]
        <= s["accepted_at_tick"] + s["settlement_timeout_ticks"]
    ):
        return False
    if g["declaration"] == "sale_disputed":
        return (
            r["status"] == "disputed"
            and r["seller_payout_wei"] == r["irs_fee_wei"] == r["zone_tax_wei"] == "0"
            and operation_key(r["dispute_id"])
            and operation_key(r["investigation_id"])
            and r["dispute_id"] != r["investigation_id"]
        )
    settled = s[("seller" if s["party"] == "buyer" else "buyer") + "_confirmed"]
    irs = int(s["amount_wei"]) * s["irs_fee_bps"] // 10000 if settled else 0
    zone = int(s["zone_tax_wei"]) if settled else 0
    payout = int(s["amount_wei"]) - irs - zone if settled else 0
    return (
        r["status"] == ("settled" if settled else "confirmed")
        and r["seller_payout_wei"] == str(payout)
        and r["irs_fee_wei"] == str(irs)
        and r["zone_tax_wei"] == str(zone)
        and r["dispute_id"] is None
        and r["investigation_id"] is None
    )


def body(g: Json) -> Json:
    return {
        "market_cas_version": 1,
        "operation_key": g["operation_key"],
        "expected_sale_sha256": g["expected_sale_sha256"],
        "party": g["sale"]["party"],
        "declaration": g["declaration"],
    }


class Journal:
    def __init__(self, path: Path | None):
        self.path = path

    def load(self) -> Json | None:
        if self.path is None or self.path.is_symlink():
            raise ValueError("market journal unavailable")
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
            raise ValueError("invalid market journal")
        if row["phase"] == "done":
            if not fields(row["grant"], "operation_key") or not operation_key(
                row["grant"]["operation_key"]
            ):
                raise ValueError("invalid market completion")
        elif not valid_grant(row["grant"]):
            raise ValueError("invalid market grant")
        return cast(Json, row)

    def write(self, row: Json) -> None:
        path = self.path
        if path is None:
            raise ValueError("market journal unavailable")
        temp = path.with_name(path.name + ".tmp")
        if path.is_symlink() or temp.is_symlink():
            raise ValueError("unsafe market journal")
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
