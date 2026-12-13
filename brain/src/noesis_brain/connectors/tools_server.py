"""``noesis-tools``: the Brain's own research tools as an MCP server (D-MIND-13, P4L step 5c).

The Rust Brain runs this as a separate process (stdio, newline-delimited JSON-RPC 2.0) through the Nous
Mac app's own ``uv``: ``python -m noesis_brain.connectors.tools_server``. It serves the same tool registry
the Python Brain's tool cycle uses (``tools.agentic.build_agentic_registry``: ``web_search``,
``web_fetch``, and ``run_code`` when Docker is up), unchanged: the same names, descriptions and input
schemas, the same outputs. A tool that raises answers ``isError: true`` with ``str(error)`` as its text,
which the Rust tool loop reads as Python's ToolRunner does (``tool error: <text>``).

Standard library and the Brain's own package only; one request at a time.
"""
from __future__ import annotations

import asyncio
import json
import sys
from typing import Any, TextIO

from noesis_brain.sandbox.executor import docker_reason
from noesis_brain.tools.agentic import build_agentic_registry

PROTOCOL = "2025-06-18"
_MAX_LINE_CHARS = 1_048_576


def _reply(mid: Any, result: Any = None, error: dict[str, Any] | None = None) -> dict[str, Any]:
    out: dict[str, Any] = {"jsonrpc": "2.0", "id": mid}
    if error is not None:
        out["error"] = error
    else:
        out["result"] = result
    return out


async def handle(registry: Any, msg: dict[str, Any]) -> dict[str, Any] | None:
    """The answer to one JSON-RPC message, or None for a notification."""
    method, mid = msg.get("method"), msg.get("id")
    if method == "initialize":
        return _reply(mid, {"protocolVersion": PROTOCOL, "capabilities": {"tools": {}},
                            "serverInfo": {"name": "noesis-tools", "version": "1"}})
    if method == "tools/list":
        return _reply(mid, {"tools": [{"name": s.name, "description": s.description, "inputSchema": s.input_schema}
                                      for s in registry.specs()]})
    if method == "tools/call":
        params = msg.get("params") or {}
        name, args = params.get("name"), params.get("arguments") or {}
        if not isinstance(name, str) or not registry.has(name):
            return _reply(mid, error={"code": -32602, "message": f"unknown tool: {name!r}"})
        try:
            text, is_error = await registry.execute(name, args), False
        except Exception as e:  # a tool failure is reported, as ToolRunner reports it
            text, is_error = str(e), True
        return _reply(mid, {"content": [{"type": "text", "text": text}], "isError": is_error})
    if mid is None:
        return None
    return _reply(mid, error={"code": -32601, "message": "no such method"})


async def serve(registry: Any, stdin: TextIO, stdout: TextIO) -> None:
    loop = asyncio.get_running_loop()
    while True:
        cap = _MAX_LINE_CHARS
        line = await loop.run_in_executor(None, stdin.readline, cap)
        if not line:
            return
        if len(line) >= cap and not line.endswith("\n"):
            while True:
                extra = await loop.run_in_executor(None, stdin.readline, cap)
                if not extra or extra.endswith("\n"):
                    break
            err = _reply(
                None,
                error={"code": -32600, "message": f"request line exceeds {cap} characters"},
            )
            stdout.write(json.dumps(err, ensure_ascii=False) + "\n")
            stdout.flush()
            continue
        try:
            msg = json.loads(line)
        except ValueError:
            continue
        if not isinstance(msg, dict):
            continue
        answer = await handle(registry, msg)
        if answer is not None:
            stdout.write(json.dumps(answer, ensure_ascii=False) + "\n")
            stdout.flush()


# The one line the Rust Brain copies from this server's stderr into its log (P-TOOLNOTE-02).
NOTE_PREFIX = "[noesis-tools] "


def start_note(registry: Any) -> str:
    """Whether run_code is offered, and why (P-TOOLNOTE-01)."""
    return f"{NOTE_PREFIX}run_code {'on' if registry.has('run_code') else 'off'}: {docker_reason()}"


def main() -> None:
    registry = build_agentic_registry()
    print(start_note(registry), file=sys.stderr, flush=True)
    asyncio.run(serve(registry, sys.stdin, sys.stdout))


if __name__ == "__main__":
    main()
