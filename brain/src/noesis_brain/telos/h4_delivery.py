"""P-H4DELIVERY-01/02: internal joined-Grid H4 delivery, dormant until authorized rollout."""
from __future__ import annotations

import base64
import hashlib
import json
import re
import sqlite3
import time
from dataclasses import dataclass
from collections.abc import Callable
from typing import Any, TYPE_CHECKING
from urllib.parse import urlparse

from noesis_brain.crypto import hybrid, suite
from noesis_brain.governance.configured_duties import strict_json
from noesis_brain.telos.h4_force import VerifiedH4Scope, apply_verified_h4

if TYPE_CHECKING:
    from noesis_brain.rpc.handler import BrainHandler
    from noesis_brain.wire.client import GridWireClient

_ROUTE = "/api/v1/brain/h4-delivery"
_MAX = 512 * 1024
_FIELDS = set("force_telos_version grid_name target_did civic_did operator_id tier request_id expected_revision key_sha256 command_sha256 claim_id claimed_at claim_expires_at".split())
_UUID = r"[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}"
_SCHEMA = """CREATE TABLE IF NOT EXISTS h4_delivery_receipts (
    grid_name TEXT NOT NULL, target_did TEXT NOT NULL, civic_did TEXT NOT NULL,
    request_id TEXT NOT NULL, claim_json TEXT NOT NULL, receipt_json TEXT NOT NULL,
    audit_event_hash TEXT,
    PRIMARY KEY(grid_name,target_did,civic_did,request_id)
)"""


def _canonical(value: Any) -> str:
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=True, allow_nan=False)


def _uint(value: Any) -> bool:
    return type(value) is int and 0 <= value <= 9_007_199_254_740_991


def _matches(value: Any, pattern: str) -> bool:
    return isinstance(value, str) and re.fullmatch(pattern, value) is not None


def _blob(value: Any) -> bytes:
    if not _matches(value, r"[A-Za-z0-9_-]+") or len(value) > _MAX:
        raise ValueError("invalid H4 ciphertext")
    raw = base64.urlsafe_b64decode(value + "=" * (-len(value) % 4))
    if base64.urlsafe_b64encode(raw).decode().rstrip("=") != value:
        raise ValueError("invalid H4 ciphertext")
    return raw


@dataclass(frozen=True)
class ClaimWindow:
    started: float
    received: float
    received_wall: float
    wall_now: Callable[[], float] = time.time
    mono_now: Callable[[], float] = time.monotonic

    def applied_at(self, claim: dict[str, Any]) -> int:
        now, mono = self.wall_now(), self.mono_now()
        elapsed = mono - self.received
        if (not 0 <= elapsed <= 30 or not 0 <= mono - self.started <= 30
                or not claim["claimed_at"] <= self.received_wall <= claim["claim_expires_at"]
                or not self.received_wall <= now <= claim["claim_expires_at"]
                or abs(now - self.received_wall - elapsed) > 1
                or self.received_wall + elapsed > claim["claim_expires_at"]):
            raise ValueError("expired H4 claim")
        return int(now)


def open_claim(raw: bytes, grid: str, did: str, civic: str, ed_x: str, secret: bytes,
               kem: suite.KemKey, window: ClaimWindow) -> tuple[dict[str, Any], dict[str, Any], VerifiedH4Scope]:
    """The caller has fetched this response directly from its joined authenticated Grid."""
    outer = strict_json(raw)
    if not isinstance(outer, dict) or set(outer) != _FIELDS | {"command_ciphertext", "authorization_ciphertext"}:
        raise ValueError("invalid H4 claim")
    claim = {key: outer[key] for key in _FIELDS}
    if (type(claim["force_telos_version"]) is not int or claim["force_telos_version"] != 1
            or (claim["grid_name"], claim["target_did"], claim["civic_did"]) != (grid, did, civic)
            or not civic or not _matches(claim["request_id"], _UUID) or not _matches(claim["claim_id"], _UUID)
            or not isinstance(claim["operator_id"], str) or (not _uint(claim["expected_revision"]) or claim["expected_revision"] >= 9_007_199_254_740_991)
            or not all(_uint(claim[key]) for key in ("claimed_at", "claim_expires_at"))
            or claim["claim_expires_at"] - claim["claimed_at"] != 30
            or not _matches(claim["command_sha256"], "[0-9a-f]{64}")):
        raise ValueError("invalid H4 claim")
    issuer = VerifiedH4Scope(grid, did, claim["operator_id"], claim["tier"])
    issuer.binding(grid, did)
    ek = base64.urlsafe_b64encode(suite.kem_public_bytes(kem)).decode().rstrip("=")
    fingerprint = hashlib.sha256(_canonical([ed_x, ek]).encode()).hexdigest()
    command_bytes = _blob(outer["command_ciphertext"])
    if claim["key_sha256"] != fingerprint or hashlib.sha256(command_bytes).hexdigest() != claim["command_sha256"]:
        raise ValueError("H4 recipient mismatch")
    window.applied_at(claim)
    authorization = strict_json(hybrid.h4_open(secret, kem, _blob(outer["authorization_ciphertext"])))
    if _canonical(authorization) != _canonical({"purpose": "noesis-h4-telos-claim-v1", **{k: v for k, v in claim.items() if k != "force_telos_version"}}):
        raise ValueError("H4 authorization mismatch")
    inner = strict_json(hybrid.h4_open(secret, kem, command_bytes))
    if not isinstance(inner, dict) or set(inner) != {"purpose", "issuer", "recipient", "command"}:
        raise ValueError("invalid H4 envelope")
    command = inner["command"]
    if not isinstance(command, dict):
        raise ValueError("invalid H4 command")
    expected = {"purpose": "noesis-h4-telos-command-v1",
                "issuer": {key: claim[key] for key in ("grid_name", "target_did", "operator_id", "tier")},
                "recipient": {key: claim[key] for key in ("civic_did", "key_sha256")},
                "command": {**command, **{key: claim[key] for key in (
                    "force_telos_version", "grid_name", "target_did", "request_id", "expected_revision")}}}
    if _canonical(inner) != _canonical(expected):
        raise ValueError("H4 command scope mismatch")
    return claim, command, issuer


def _receipt_valid(receipt: Any, claim: Any, result: Any, grid: str, did: str, civic: str, request: str) -> bool:
    keys = ("force_telos_version", "grid_name", "target_did", "request_id", "claim_id", "command_sha256", "expected_revision")
    if (not isinstance(claim, dict) or set(claim) != _FIELDS or not isinstance(receipt, dict)
            or set(receipt) != set(keys) | {"applied_at", "revision", "telos_hash_before", "telos_hash_after"}
            or not isinstance(result, dict) or set(result) != {"did", "request_id", "revision", "telos_hash_before", "telos_hash_after"}
            or (claim["grid_name"], claim["target_did"], claim["civic_did"], claim["request_id"]) != (grid, did, civic, request)
            or type(claim["force_telos_version"]) is not int or claim["force_telos_version"] != 1
            or not _matches(claim["claim_id"], _UUID) or not _matches(claim["command_sha256"], "[0-9a-f]{64}")
            or not all(_uint(claim[key]) for key in ("expected_revision", "claimed_at", "claim_expires_at"))
            or claim["expected_revision"] >= 9_007_199_254_740_991
            or claim["claim_expires_at"] - claim["claimed_at"] != 30
            or not _uint(receipt["applied_at"]) or not _uint(receipt["revision"])
            or not claim["claimed_at"] <= receipt["applied_at"] <= claim["claim_expires_at"]
            or not claim["expected_revision"] <= receipt["revision"] <= claim["expected_revision"] + 1
            or not all(_matches(receipt[key], "[0-9a-f]{64}") for key in ("telos_hash_before", "telos_hash_after"))
            or (receipt["revision"] == claim["expected_revision"] and receipt["telos_hash_before"] != receipt["telos_hash_after"])):
        return False
    expected_result = {"did": did, "request_id": request, **{key: receipt[key] for key in
                       ("revision", "telos_hash_before", "telos_hash_after")}}
    return (_canonical(result) == _canonical(expected_result)
            and all(_canonical(receipt[key]) == _canonical(claim[key]) for key in keys))


def persist_receipt(conn: sqlite3.Connection, claim: dict[str, Any], result: dict[str, Any],
                    window: ClaimWindow) -> None:
    # P-H4DELIVERY-02: same local transaction as the profile mutation.
    receipt = {key: claim[key] for key in ("force_telos_version", "grid_name", "target_did",
                                          "request_id", "claim_id", "command_sha256", "expected_revision")}
    receipt.update({key: result[key] for key in ("revision", "telos_hash_before", "telos_hash_after")})
    receipt["applied_at"] = window.applied_at(claim)
    if not _receipt_valid(receipt, claim, result, claim["grid_name"], claim["target_did"], claim["civic_did"], claim["request_id"]):
        raise ValueError("invalid H4 receipt")
    conn.execute("INSERT INTO h4_delivery_receipts VALUES (?,?,?,?,?,?,NULL)",
                 (claim["grid_name"], claim["target_did"], claim["civic_did"], claim["request_id"], _canonical(claim), _canonical(receipt)))


async def _post(wire: GridWireClient, path: str, body: dict[str, Any]) -> tuple[int, bytes]:
    client = await wire._get_independent_client()
    async with client.stream("POST", wire._base_url.rstrip("/") + path, json=body,
                             headers={"Authorization": f"Bearer {wire._token_manager.get_valid_token()}"},
                             follow_redirects=False) as response:
        raw = bytearray()
        async for chunk in response.aiter_bytes():
            if len(raw) + len(chunk) > _MAX:
                raise ValueError("oversized H4 response")
            raw.extend(chunk)
        return response.status_code, bytes(raw)


async def deliver_once(handler: BrainHandler, kem: suite.KemKey, allow_claim: Callable[[], bool]) -> str:
    """Trusted internal caller. The verified current paired scheduler governs new claims."""
    profile, wire = handler._goal_profile, handler._grid_wire_client
    if profile is None or wire is None:
        return "held"
    try:
        origin = urlparse(wire._base_url)
        if (origin.scheme != "https" or not origin.hostname or origin.username is not None
                or origin.password is not None or origin.path not in ("", "/") or origin.query or origin.fragment
                or wire._brain_did != profile.did or wire._token_manager._existence_did != profile.did):
            return "held"
        grid, did, civic = handler.grid_name, profile.did, wire.civic_did
        conn = profile.conn
        conn.execute(_SCHEMA)
        # Reconcile only persisted, already-applied receipts. No new claim with pending local work.
        row = conn.execute("SELECT request_id,claim_json,receipt_json FROM h4_delivery_receipts WHERE grid_name=? AND target_did=? AND civic_did=? AND audit_event_hash IS NULL ORDER BY request_id LIMIT 1",
                           (grid, did, civic)).fetchone()
        if row is not None:
            request_id, claim_encoded, encoded = row
            if not _matches(request_id, _UUID):
                return "held"
            result = conn.execute("SELECT response_json FROM durable_telos_requests WHERE request_id=?", (request_id,)).fetchone()
            receipt = strict_json(encoded)
            if result is None or not _receipt_valid(receipt, strict_json(claim_encoded), strict_json(result[0]), grid, did, civic, request_id):
                return "held"
            status, raw = await _post(wire, f"{_ROUTE}/{request_id}/receipt", receipt)
            reply = strict_json(raw)
            if status == 200 and isinstance(reply, dict) and _matches(reply.get("audit_event_hash"), "[0-9a-f]{64}") and _canonical(reply) == _canonical({
                "force_telos_version": 1, "request_id": request_id, "status": "completed", "audit_event_hash": reply["audit_event_hash"]
            }):
                with conn:
                    conn.execute("UPDATE h4_delivery_receipts SET audit_event_hash=? WHERE grid_name=? AND target_did=? AND civic_did=? AND request_id=? AND receipt_json=? AND audit_event_hash IS NULL",
                                 (reply["audit_event_hash"], grid, did, civic, request_id, encoded))
                return "completed"
            return "held"
        if not allow_claim():
            return "held"
        started = time.monotonic()
        status, raw = await _post(wire, _ROUTE + "/claim", {"force_telos_version": 1})
        window = ClaimWindow(started, time.monotonic(), time.time())
        if status != 200:
            return "empty" if status == 204 else "held"
        signing_key = wire._token_manager._signing_key
        claim, command, issuer = open_claim(raw, grid, did, civic, suite.public_jwk(signing_key)["x"],
                                            bytes(signing_key.to_curve25519_private_key()), kem, window)
        if not allow_claim() or handler._grid_wire_client is not wire or handler._goal_profile is not profile or handler.grid_name != grid:
            return "held"
        apply_verified_h4(profile, grid, issuer, command, delivery=lambda tx, result: persist_receipt(tx, claim, result, window))
        handler.telos = profile.manager
        return "applied"
    except Exception:
        # Never surface goal plaintext, ciphertext, credentials or parser errors in logs.
        return "held"


def start_delivery(handler: BrainHandler, tick: int, allow_claim: Callable[[], bool]) -> None:
    """Reserve at most one internal delivery task on the currently enrolled Grid link."""
    import asyncio

    wire = handler._grid_wire_client
    if tick % 10 != 0 or wire is None or wire._h4_kem is None:
        return
    if wire._h4_delivery_task is not None and not wire._h4_delivery_task.done():
        return
    wire._h4_delivery_task = asyncio.create_task(deliver_once(handler,wire._h4_kem,lambda: handler._grid_wire_client is wire and allow_claim()))
