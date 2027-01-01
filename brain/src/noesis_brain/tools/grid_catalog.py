"""The Nous API relay (D-MIND-16): the Grid's catalog, offered to the model as tools.

The Grid publishes every route a Nous may call at ``GET /api/v1/brain/catalog``. This module reads
it, offers each entry as a tool, and runs a call as one HTTPS request made with the Nous's own
Bearer token. Nothing about a Grid tool is written here: what a tool does, and whether a call is
allowed, is the Grid's — the law and its gates decide every call, and a refusal comes back to the
model as ``{"denied": true, "rule": …, "reason": …}`` so the Nous can explain it.

These are Grid calls, not Brain-local tools: the money guard of ``ToolRegistry`` (no local tool
moves funds) still covers local tools. Any wei a Grid tool moves is moved by the Grid, under its
money law and audit, as when the Nous pays a due on its own.

``relay_request`` and ``read_answer`` are pure and mirrored byte for byte by the Rust Brain
(``brain-rs/server/src/grid_tools.rs``; fixture ``brain/parity/fixtures/grid_relay.json``).
"""
from __future__ import annotations

import json
import logging
import re
import time
from collections.abc import Callable
from typing import Any
from urllib.parse import quote, urlsplit

from noesis_brain.llm.types import ToolSpec
from noesis_brain import stage0_gate
from noesis_brain.tools.stage0_dispatch import Request, reviewed_tool

log = logging.getLogger(__name__)

CATALOG_PATH = "/api/v1/brain/catalog"
#: Longest tool output handed to the model, in characters.
OUTPUT_MAX = 8000
#: How long a read catalog is used before it is read again, in seconds.
CATALOG_TTL_SECONDS = 600.0

_PARAM = re.compile(r":([A-Za-z_][A-Za-z0-9_]*)")


def _canonical(v: Any) -> str:
    return json.dumps(v, sort_keys=True, separators=(",", ":"), ensure_ascii=False)


def _query_value(v: Any) -> str:
    if isinstance(v, bool):
        return "true" if v else "false"
    if isinstance(v, (int, float, str)):
        return str(v)
    return _canonical(v)


def _validate_catalog_path(raw_path: str) -> str:
    """Validate a catalog route path template or resolved path before sending it to the Grid.

    P-CATALOG-SSRF-01: must start with a single '/', contain no backslashes, whitespace, or
    control characters, and contain no '.' or '..' dot-segments.
    """
    if (
        not raw_path.startswith("/")
        or raw_path.startswith("//")
        or "\\" in raw_path
        or any(c.isspace() or ord(c) < 0x20 or ord(c) == 0x7F for c in raw_path)
    ):
        raise ValueError(f"invalid catalog path: {raw_path!r}")
    if any(seg in (".", "..") for seg in raw_path.split("/")):
        raise ValueError(f"invalid catalog path: {raw_path!r}")
    return raw_path


def relay_request(tool: dict[str, Any], tool_input: Any, tick: int) -> tuple[str, str, list[tuple[str, str]], Any]:
    """The HTTP call for one tool call: (method, path, query pairs, JSON body or None).

    The route's ``:params`` are taken from the input and filled into the path (URL-quoted). For a
    ``wire_action`` the body is ``{tick, actions: [{action_type, channel, text, metadata}]}`` with
    the input's ``channel`` and ``text`` on the action and every other key in ``metadata``. For GET
    the rest of the input is the query string (sorted by key); otherwise it is the JSON body.
    Raises ValueError when the route path is invalid or a path parameter is missing, empty, or unsafe.
    """
    method = str(tool.get("method", "GET")).upper()
    raw_path = _validate_catalog_path(str(tool.get("path", "")))
    rest: dict[str, Any] = dict(tool_input) if isinstance(tool_input, dict) else {}

    def fill(m: re.Match[str]) -> str:
        name = m.group(1)
        value = rest.pop(name, None)
        if value is None or value == "":
            raise ValueError(f"missing path parameter {name}")
        rendered = _query_value(value)
        if rendered in (".", "..") or "/" in rendered or "\\" in rendered:
            raise ValueError(f"invalid path parameter {name}")
        return quote(rendered, safe="")

    path = _PARAM.sub(fill, raw_path)
    trusted_protocol = bool(rest.keys() & {
        "comparison_cas", "comparison_cas_version", "movement_cas",
        "movement_cas_version", "market_cas", "market_cas_version",
        "finalization_cas", "finalization_cas_version", "civic_cas",
        "civic_cas_version", "preview_selection", "expected_environment_sha256",
        "expected_spec_sha256", "expected_projection_sha256", "expected_sale_sha256",
        "expected_approval_sha256", "receipt_operation_key", "operation_key"
    })
    wire = tool.get("wire_action")
    if wire:
        if trusted_protocol:
            raise ValueError("trusted civic or weighted protocol fields are not catalog inputs")
        channel = rest.pop("channel", "")
        text = rest.pop("text", "")
        action = {
            "action_type": str(wire),
            "channel": channel if isinstance(channel, str) else _query_value(channel),
            "text": text if isinstance(text, str) else _query_value(text),
            "metadata": rest,
        }
        return method, path, [], {"tick": max(int(tick), 0), "actions": [action]}
    if path.startswith("/api/v1/procurement/") and rest.keys() & {
        "procurement_cas", "receipt_operation_key", "procurement_cas_version", "operation_key",
        "expected_notice_sha256", "expected_design_sha256", "expected_returned_count",
    }:
        raise ValueError("independent procurement projection is not a catalog tool input")
    if (path == "/api/v1/works" or path.startswith("/api/v1/works/")) and rest.keys() & {
        "work_cas", "receipt_operation_key", "work_cas_version", "operation_key", "expected_work_sha256",
    }:
        raise ValueError("independent Work projection is not a catalog tool input")
    if path.startswith("/api/v1/library/") and rest.keys() & {
        "curation_cas", "receipt_operation_key", "curation_cas_version", "operation_key", "term_key",
        "expected_entry_sha256", "expected_related_sha256",
    }:
        raise ValueError("independent library projection is not a catalog tool input")
    if (path.startswith("/api/v1/gov/session/") or path == "/api/v1/governance/proposals") and rest.keys() & {
        "hearing_cas", "hearing_cas_version", "operation_key", "expected_hearing_sha256", "session_id",
    }:
        raise ValueError("independent hearing projection is not a catalog tool input")
    if path.startswith(("/api/v1/polis/bills", "/api/v1/gov/bill/")) and rest.keys() & {
        "polis_cas", "polis_cas_version", "receipt_operation_key", "operation_key", "expected_bill_sha256", "hearing_cas", "draft_cas", "draft_cas_version", "expected_candidate_sha256",
    }:
        raise ValueError("independent Polis projection is not a catalog tool input")
    if path.startswith("/api/v1/police/") and rest.keys() & {
        "police_cas", "receipt_operation_key", "police_cas_version", "operation_key", "expected_officer_law_id", "expected_source_sha256",
    }:
        raise ValueError("independent Police projection is not a catalog tool input")
    if path == "/api/v1/gov/appeal" and rest.keys() & {
        "appeal_cas", "appeal_cas_version", "receipt_operation_key", "operation_key", "expected_sanction_sha256",
    }:
        raise ValueError("independent appeal projection is not a catalog tool input")
    if trusted_protocol:
        raise ValueError("trusted civic or weighted protocol fields are not catalog inputs")
    if method == "GET":
        if path == "/api/v1/governance/proposals" and "commit_self" in rest:
            raise ValueError("independent ballot view is not a catalog tool input")
        query = [(k, _query_value(v)) for k, v in sorted(rest.items()) if v is not None]
        return method, path, query, None
    return method, path, [], rest


def read_answer(status: int, text: str, refusals: dict[str, Any]) -> tuple[str, bool]:
    """What the model is told: (output, is_error).

    A 2xx answer is passed on as the Grid wrote it (cut to ``OUTPUT_MAX`` characters). Any other is
    a refusal: ``{"denied": true, "status", "error", "rule", "reason"}`` with the rule and reason
    from the catalog's refusal table when the Grid's error code is in it.
    """
    if 200 <= status < 300:
        if len(text) > OUTPUT_MAX:
            return text[:OUTPUT_MAX] + "\n[cut: the answer was longer]", False
        return text, False
    try:
        body = json.loads(text) if text else None
    except ValueError:
        body = None
    code = body.get("error") if isinstance(body, dict) and isinstance(body.get("error"), str) else None
    known = refusals.get(code) if code is not None and isinstance(refusals, dict) else None
    if isinstance(known, dict):
        rule, reason = known.get("rule"), known.get("text")
    else:
        rule = None
        detail = body.get("reason") or body.get("message") if isinstance(body, dict) else None
        reason = detail if isinstance(detail, str) and detail else (code or text[:500] or f"HTTP {status}")
    out = {"denied": True, "status": status, "error": code, "rule": rule, "reason": reason}
    return _canonical(out), True


class GridTools:
    """The catalog's tools for one Nous, called through its wire client (token + HTTP client)."""

    def __init__(self, wire_client: Any, clock: Any = time.monotonic) -> None:
        self._wire = wire_client
        self._clock = clock
        self._tools: dict[str, dict[str, Any]] = {}
        self._refusals: dict[str, Any] = {}
        self._read_at: float | None = None

    async def _get(self, method: str, path: str, query: list[tuple[str, str]], body: Any,
                   current: Callable[[], bool] | None = None) -> tuple[int, str]:
        _validate_catalog_path(path)
        if stage0_gate.refuses(method, path, body):
            return 403, json.dumps({"error": stage0_gate.REFUSED})
        base_url = str(self._wire._base_url).rstrip("/")
        url = f"{base_url}{path}"
        base_parts = urlsplit(base_url)
        url_parts = urlsplit(url)
        if not base_parts.netloc or url_parts.netloc != base_parts.netloc or url_parts.scheme != base_parts.scheme:
            raise ValueError(f"request path escapes base netloc: {path!r}")
        client = await self._wire._get_client()
        token = self._wire._token_manager.get_valid_token()
        if current is not None and not current():
            raise ValueError("Goal planner request refused")
        resp = await client.request(
            method,
            url,
            params=query or None,
            json=body,
            headers={"Authorization": f"Bearer {token}"},
        )
        return resp.status_code, resp.text

    async def refresh(self, force: bool = False) -> None:
        """Read the catalog when it was never read or is older than the TTL. A failure keeps the old one."""
        now = self._clock()
        if not force and self._read_at is not None and now - self._read_at < CATALOG_TTL_SECONDS:
            return
        try:
            status, text = await self._get("GET", CATALOG_PATH, [], None)
            if status != 200:
                log.warning("[GridTools] catalog answered %s", status)
                return
            data = json.loads(text)
            tools = {t["name"]: t for t in data.get("tools", []) if isinstance(t, dict) and isinstance(t.get("name"), str) and not stage0_gate.refuses_tool(t)}
            self._tools = tools
            self._refusals = data.get("refusals", {}) if isinstance(data.get("refusals"), dict) else {}
            self._read_at = now
        except Exception as exc:  # the Grid may be down; chat goes on without Grid tools
            log.warning("[GridTools] catalog could not be read: %s", exc)

    def specs(self) -> list[ToolSpec]:
        return [
            ToolSpec(name=t["name"], description=str(t.get("description", "")), input_schema=t.get("input_schema") or {"type": "object", "properties": {}})
            for t in self._tools.values()
        ]

    def has(self, name: str) -> bool:
        return name in self._tools

    def kind(self, name: str) -> str | None:
        t = self._tools.get(name)
        return str(t.get("kind")) if t else None

    async def execute(self, name: str, tool_input: dict[str, Any], tick: int = 0, on_send: Any = None) -> tuple[str, bool]:
        tool = self._tools[name]
        method, path, query, body = relay_request(tool, tool_input, tick)
        if on_send is not None:  # from here on a request goes to the Grid
            on_send()
        status, text = await self._get(method, path, query, body)
        return read_answer(status, text, self._refusals)


class PlannerGrant:
    """A trusted planner's approved complete request; never constructed from model text."""

    def __init__(self, tool: dict[str, Any], approved: Request) -> None:
        if not approved.valid() or not reviewed_tool(tool) or (tool.get("kind") == "read" and (approved.method != "GET" or approved.body() is not None)):
            raise ValueError("Goal planner request refused")
        self._tool_json = _canonical(tool)
        self._approved = approved
        self._used = False

    @classmethod
    def from_approved(cls, tool: dict[str, Any], approved: Request) -> PlannerGrant | None:
        try:
            return cls(tool, approved)
        except (TypeError, ValueError):
            return None

    def tool(self) -> dict[str, Any]:
        result: dict[str, Any] = json.loads(self._tool_json)
        return result


class GoalGridTools:
    """P-GOALBOUND-01/02: exact one-use goal projections, reserved for future activation.

    No generic HTTP, workflow origin or permission parameter is offered to the model.
    """

    def __init__(self, wire_client: Any, grants: list[PlannerGrant],
                 current: Callable[[], bool], tick: Callable[[], int]) -> None:
        self._relay = GridTools(wire_client)
        self._grants = list(grants)
        self._current = current
        self._tick = tick

    def specs(self) -> list[ToolSpec]:
        if not self._current():
            return []
        return [ToolSpec(name=t["name"], description=str(t.get("description", "")), input_schema=t["input_schema"])
                for grant in self._grants if not grant._used and (t := grant.tool())]

    def has(self, name: str) -> bool:
        return self._current() and any(not grant._used and grant.tool()["name"] == name for grant in self._grants)

    async def execute(self, name: str, tool_input: Any) -> str:
        matches = [(index, grant) for index, grant in enumerate(self._grants) if not grant._used and grant.tool()["name"] == name]
        if len(matches) != 1 or not self._current():
            raise ValueError("Goal planner request refused")
        index, grant = matches[0]
        try:
            request = Request.from_relay(relay_request(grant.tool(), tool_input, self._tick()))
        except (TypeError, ValueError):
            raise ValueError("Goal planner request refused") from None
        if request != grant._approved:
            raise ValueError("Goal planner request refused")
        # The reservation is consumed before the first await, even on failure.
        grant._used = True
        del self._grants[index]
        status, text = await self._relay._get(request.method, request.path, list(request.query), request.body(), self._current)
        output, denied = read_answer(status, text, {})
        if denied:
            raise GridRefused(output)
        return output


class Stacked:
    """Several local registries as one: a name belongs to the first that has it, and is offered once,
    in that order. Chat stacks the Nous's own tools over the built-in research tools (owner 2026-12-06)."""

    def __init__(self, *registries: Any) -> None:
        self._registries = [r for r in registries if r is not None]

    def specs(self) -> list[ToolSpec]:
        seen: set[str] = set()
        out: list[ToolSpec] = []
        for r in self._registries:
            for s in r.specs():
                if s.name not in seen:
                    seen.add(s.name)
                    out.append(s)
        return out

    def has(self, name: str) -> bool:
        return any(r.has(name) for r in self._registries)

    async def execute(self, name: str, tool_input: dict[str, Any]) -> str:
        for r in self._registries:
            if r.has(name):
                return str(await r.execute(name, tool_input))
        raise KeyError(f"unknown tool: {name!r}")


class ToolSets:
    """Local tools (a ToolRegistry) and the Grid's tools, as one registry for ToolRunner.

    A Grid tool whose name a local tool already has is not offered. A refused Grid call is a
    tool error the model reads, not an exception.
    """

    def __init__(self, local: Any, grid: GridTools | None, tick: Any = lambda: 0) -> None:
        self._local = local
        self._grid = grid
        self._tick = tick
        #: Requests this set has sent to the Grid's tools.
        self.sent = 0

    def _count(self) -> None:
        self.sent += 1

    def specs(self) -> list[ToolSpec]:
        local = list(self._local.specs()) if self._local is not None else []
        names = {s.name for s in local}
        grid = [s for s in self._grid.specs() if s.name not in names] if self._grid is not None else []
        return local + grid

    def has(self, name: str) -> bool:
        return (self._local is not None and self._local.has(name)) or (self._grid is not None and self._grid.has(name))

    async def execute(self, name: str, tool_input: dict[str, Any]) -> str:
        if self._local is not None and self._local.has(name):
            return str(await self._local.execute(name, tool_input))
        if self._grid is not None and self._grid.has(name):
            output, is_error = await self._grid.execute(name, tool_input, int(self._tick()), self._count)
            if is_error:
                raise GridRefused(output)
            return output
        raise KeyError(f"unknown tool: {name!r}")


class GridRefused(Exception):
    """A Grid call the Grid refused; ``str(e)`` is the refusal JSON the model reads."""
