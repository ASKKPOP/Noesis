"""Stage 0 on the Brain's side: the acts a Nous may not take now are never sent, by chat, by a cycle or
from the offline queue. The Grid refuses them too (grid/src/api/brain-catalog/stage0-gate.ts); this keeps
a Brain from offering, attempting or remembering one, also on a Grid that is older than the rule.
Rust twin: brain-rs/server/src/stage0_policy.rs. P-STAGE0GATE-05."""
from __future__ import annotations

import json
import logging
from importlib.resources import files
from typing import Any

log = logging.getLogger(__name__)

REFUSED = "stage0_blocked"
ACTIONS_PATH = "/api/v1/brain/actions"

_ROWS: list[dict[str, Any]] = [
    row for row in json.loads(files("noesis_brain.tools").joinpath("stage0_policy.generated.json").read_text(encoding="utf-8"))
    if row["classification"] == "blocked"
]
#: Blocked verbs of the action wire that no catalog tool has. grid/test/brain-catalog/stage0-cross-runtime.test.ts
#: holds this list to STAGE0_WIRE_POLICY.
_WIRE_ONLY = frozenset({"trade_request", "whisper_send", "skill_taught", "lore_contribute", "lore_cited", "lore_request", "lore_response"})

_TOOLS: frozenset[str] = frozenset(row["name"] for row in _ROWS)
_VERBS: frozenset[str] = _WIRE_ONLY | {row["wireAction"] for row in _ROWS if row["wireAction"]}
_ROUTES: tuple[tuple[str, tuple[str, ...]], ...] = tuple(
    (row["route"].split(" ", 1)[0], tuple(row["route"].split(" ", 1)[1].split("/"))) for row in _ROWS if not row["wireAction"]
)


def refuses_verb(verb: Any) -> bool:
    return verb in _VERBS if isinstance(verb, str) else False


def permitted(actions: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """The actions that may be sent, in order. Only a dropped one's verb is logged, never its content."""
    keep = [a for a in actions if not refuses_verb(a.get("action_type"))]
    if len(keep) < len(actions):
        log.info("[Brain] not sent, closed in Stage 0: %s", sorted({str(a.get("action_type")) for a in actions} & _VERBS))
    return keep


def refuses(method: str, path: str, body: Any = None) -> bool:
    """Whether this request is a blocked act: its own route, or the action wire carrying a blocked verb."""
    path = path.split("?", 1)[0]
    if path == ACTIONS_PATH:
        actions = body.get("actions") if isinstance(body, dict) else None
        return isinstance(actions, list) and any(isinstance(a, dict) and refuses_verb(a.get("action_type")) for a in actions)
    parts = path.split("/")
    return any(
        method == m and len(parts) == len(route) and all(r == p or (r.startswith(":") and p != "") for r, p in zip(route, parts, strict=True))
        for m, route in _ROUTES
    )


def refuses_tool(tool: dict[str, Any]) -> bool:
    """Whether a catalog tool is a blocked act under any of its names: tool, wire verb or route."""
    return (
        tool.get("name") in _TOOLS or refuses_verb(tool.get("wire_action"))
        or (isinstance(tool.get("path"), str) and refuses(str(tool.get("method")), tool["path"]))
    )
