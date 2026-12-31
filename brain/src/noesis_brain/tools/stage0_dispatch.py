"""Trusted Stage 0 transport capabilities, never model-provided authorisation.

The planner is intentionally unactivated. Interactive and legacy tools retain their existing
relay, without the acts noesis_brain/stage0_gate.py closes. Independent workflows must establish provenance before issuing a one-use permit.
"""
from __future__ import annotations

import json
import re
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from functools import lru_cache
from importlib.resources import files
from typing import Any, TypeVar
from urllib.parse import quote, unquote


@lru_cache(maxsize=2)
def _reviewed(name: str) -> Any:
    return json.loads(files("noesis_brain.tools").joinpath(name).read_text(encoding="utf-8"))


def _canonical(value: Any) -> str:
    # Structural equality must not coerce bool to int or collapse nested keys.
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False, allow_nan=False)


@dataclass(frozen=True)
class Request:
    method: str
    path: str
    query: tuple[tuple[str, str], ...]
    body_json: str

    @classmethod
    def from_relay(cls, relay: tuple[str, str, list[tuple[str, str]], Any]) -> Request:
        method, path, query, body = relay
        return cls(method, path, tuple(query), _canonical(body))

    def body(self) -> Any:
        return json.loads(self.body_json)

    def valid(self) -> bool:
        path = self.path
        if (self.method not in ("GET", "POST") or not path.isascii()
            or not path.startswith("/") or path.startswith("//") or any(c in path for c in "?#\\")
            or any(c.isspace() or ord(c) < 32 or ord(c) == 127 for c in path)
            or re.search(r"%(?![0-9a-fA-F]{2})", path)
            or len({key for key, _ in self.query}) != len(self.query)):
            return False
        try:
            for segment in path.split("/"):
                decoded = unquote(segment, errors="strict")
                if (decoded in (".", "..") or any(c in decoded for c in "/\\%")
                    or any(ord(c) < 32 or ord(c) == 127 for c in decoded)):
                    return False
            # The canonical body representation rejects duplicate or ambiguous keys.
            return _canonical(self.body()) == self.body_json
        except (TypeError, ValueError, UnicodeError):
            return False


def reviewed_tool(tool: dict[str, Any]) -> bool:
    """P-GOALBOUND-01: exact reviewed read or allowed-action identity only."""
    try:
        name, method, path, schema = (tool[k] for k in ("name", "method", "path", "input_schema"))
        if not all(isinstance(x, str) for x in (name, method, path)):
            return False
        if tool.get("kind") == "read":
            keys = ("name", "kind", "method", "path", "input_schema", "wire_action")
            return method == "GET" and "wire_action" not in tool and sum(
                all((k in row) == (k in tool) and _canonical(row.get(k)) == _canonical(tool.get(k)) for k in keys)
                for row in _reviewed("stage0_privacy.generated.json")["tools"]
            ) == 1
        if tool.get("kind") != "act":
            return False
        rows = [row for row in _reviewed("stage0_policy.generated.json") if row["name"] == name]
        if len(rows) != 1:
            return False
        row = rows[0]
        return (
            row["classification"] == "allowed" and row["route"] == f"{method} {path}"
            and _canonical(row["inputSchema"]) == _canonical(schema)
            and ((row["wireAction"] is None and "wire_action" not in tool)
                 or (row["wireAction"] is not None and tool.get("wire_action") == row["wireAction"]))
        )
    except (KeyError, TypeError, ValueError, OSError):
        return False


_WORKFLOWS = {
    "obligations": {"dues_pay", "iou_pay"},
    "police": {"police_complaint", "police_investigate_complaint", "police_investigate_dispute",
               "police_charge", "police_execute_sanction"},
    "court": {"court_vote"},
    "polis": {"bill_draft", "bill_cosponsor", "session_argument", "appeal_sanction"},
    "procurement": {"procurement_bid", "procurement_take", "procurement_design", "procurement_built"},
    "work": {"work_create", "work_answer", "work_define", "work_plan", "work_plan_approve", "work_build",
             "work_test", "work_verify", "work_deploy", "work_notice"},
    "library": {"library_curate"},
    "market": {"market_confirm_settlement", "market_dispute"},
    "registry": {"registry_type_b_finalize", "registry_type_b_bond_refund"},
    "governance": {"governance_propose", "governance_ballot_commit", "governance_ballot_reveal"},
}


def _segment(operation: str, target: str | None) -> str | None:
    if (not isinstance(target, str) or not target or target in (".", "..")
        or any(c in target for c in "/\\?#%")
        or any(c.isspace() or ord(c) < 32 or 127 <= ord(c) <= 159 for c in target)):
        return None
    return quote(target, safe=":" if operation == "governance_ballot_reveal" else "")


def _exact_route(operation: str, target: str | None, request: Request) -> bool:
    rows = [row for row in _reviewed("stage0_policy.generated.json") if row["name"] == operation]
    if len(rows) != 1 or rows[0]["classification"] != "outside":
        return False
    method, template = rows[0]["route"].split(" ", 1)
    segments = template.split("/")
    parameters = [i for i, part in enumerate(segments) if part.startswith(":")]
    if len(parameters) > 1 or bool(parameters) != (target is not None):
        return False
    if parameters:
        encoded = _segment(operation, target)
        if encoded is None:
            return False
        segments[parameters[0]] = encoded
    return (request.method == method and request.path == "/".join(segments) and not request.query
            and request.valid() and isinstance(request.body(), dict))


T = TypeVar("T")
_ISSUED = object()


class IndependentPermit:
    """P-GOALBOUND-01/02: host-only, exact reviewed workflow request, consumed once."""

    def __init__(self, approved: Request, seal: object) -> None:
        if seal is not _ISSUED:
            raise ValueError("Independent workflow request refused")
        self._approved = approved
        self._used = False

    @classmethod
    def issue(cls, workflow: str, operation: str, target: str | None, approved: Request) -> IndependentPermit | None:
        try:
            if operation not in _WORKFLOWS.get(workflow, set()) or not _exact_route(operation, target, approved):
                return None
        except (TypeError, ValueError, OSError):
            return None
        return cls(approved, _ISSUED)

    async def send(self, candidate: Request, current: Callable[[], bool],
                   transport: Callable[[Request], Awaitable[T]]) -> T:
        if self._used:
            raise ValueError("Independent workflow request refused")
        self._used = True
        if self._approved != candidate or not current():
            raise ValueError("Independent workflow request refused")
        return await transport(candidate)
