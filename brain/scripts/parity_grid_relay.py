"""Parity fixture for the Nous API relay (D-MIND-16): what ``relay_request`` and ``read_answer``
compute, on generated inputs (fixed seed), for the Rust Brain to reproduce byte for byte."""
from __future__ import annotations

import json
import random
from typing import Any

from noesis_brain.tools.grid_catalog import OUTPUT_MAX, read_answer, relay_request

SEED = 20261204
CASES = 400
ANSWERS = 300

_WORDS = ["a", "genesis:r:1", "did:noesis:nous:june", "héllo wörld", "x/y?z=1&w", "", " ", "日本", "100%", "~_.-"]
_KEYS = ["id", "dueId", "workId", "role", "limit", "text", "channel", "region", "hidden", "amount", "q", "meta", "ünï"]


def _value(r: random.Random, depth: int = 0) -> Any:
    kind = r.randrange(9 if depth < 2 else 6)
    if kind == 0:
        return r.choice(_WORDS)
    if kind == 1:
        return r.randrange(-5, 10_000)
    if kind == 2:
        return r.choice([0.5, 1.0, -2.25, 1e-05, 123456789.0, 3.14159])
    if kind == 3:
        return r.random() < 0.5
    if kind == 4:
        return None
    if kind == 5:
        return r.choice(_WORDS) + str(r.randrange(100))
    if kind == 6:
        return [_value(r, depth + 1) for _ in range(r.randrange(3))]
    return {r.choice(_KEYS): _value(r, depth + 1) for _ in range(r.randrange(3))}


def _tool(r: random.Random) -> dict[str, Any]:
    method = r.choice(["GET", "POST", "PATCH", "DELETE", "get"])
    segs = [r.choice(["api", "v1", "civic", "parcels", ":id", ":dueId", "pay", ":workId", "x"]) for _ in range(r.randrange(1, 5))]
    tool: dict[str, Any] = {"name": "t", "method": method, "path": "/" + "/".join(segs)}
    if r.random() < 0.2:
        tool = {"name": "t", "method": "POST", "path": "/api/v1/brain/actions", "wire_action": r.choice(["speak", "move", "direct_message"])}
    return tool


def _input(r: random.Random) -> Any:
    if r.random() < 0.05:
        return r.choice([None, "text", 5, []])
    return {r.choice(_KEYS): _value(r) for _ in range(r.randrange(6))}


def _request_case(r: random.Random) -> dict[str, Any]:
    tool, tool_input, tick = _tool(r), _input(r), r.randrange(-3, 50_000)
    try:
        method, path, query, body = relay_request(tool, tool_input, tick)
        out: dict[str, Any] = {"ok": {"method": method, "path": path, "query": [list(p) for p in query], "body": body}}
    except ValueError as exc:
        out = {"error": str(exc)}
    return {"tool": tool, "input": tool_input, "tick": tick, **out}


_REFUSALS = {"civic_duty_unmet": {"rule": "D-MONEY-10", "text": "The civic duty is not met."}, "odd": {"rule": None}}


def _answer_case(r: random.Random) -> dict[str, Any]:
    status = r.choice([200, 201, 204, 299, 300, 400, 401, 403, 404, 409, 500, 503])
    kind = r.randrange(8)
    if kind == 0:
        text = json.dumps({"error": r.choice(["civic_duty_unmet", "odd", "unauthorized", "", "nope"])})
    elif kind == 1:
        text = json.dumps({"error": r.choice(["x", "civic_duty_unmet"]), "reason": r.choice(["", "too poor", 5, None])})
    elif kind == 2:
        text = json.dumps({"message": r.choice(["boom", ""]), "reason": r.choice([None, "", "why"])})
    elif kind == 3:
        text = r.choice(["", "not json", "<html>500</html>", "{", "[1,2]", "null", "\"str\""])
    elif kind == 4:
        text = "é" * r.choice([OUTPUT_MAX - 1, OUTPUT_MAX, OUTPUT_MAX + 1, 9000])
    elif kind == 5:
        text = "x" * r.choice([499, 500, 501, 600])
    elif kind == 6:
        text = json.dumps({"ok": True, "items": [_value(r) for _ in range(3)]}, ensure_ascii=False)
    else:
        text = json.dumps({"error": 5})
    refusals = _REFUSALS if r.random() < 0.8 else r.choice([{}, []])
    output, is_error = read_answer(status, text, refusals)
    return {"status": status, "text": text, "refusals": refusals, "output": output, "is_error": is_error}


def grid_relay_fixture() -> dict[str, Any]:
    r = random.Random(SEED)
    return {
        "requests": [_request_case(r) for _ in range(CASES)],
        "answers": [_answer_case(r) for _ in range(ANSWERS)],
    }
