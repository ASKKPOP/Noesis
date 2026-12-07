"""Parity fixture for the tool cycle on a Nous's own clock (Rust port piece P4L step 5b): ``ticks_tools``.

A Nous not on a Grid ticks from 1 to past 500, where its curiosity reaches 0.6 and the tool cycle starts
(then every 50 ticks). The model is a scripted server that answers each kind of request from its own
list (tool loop turns, probes); the tools are stand-ins with fixed answers (a ``!`` answer fails with
that text), the same on both Brains. Cases: a cycle that ends in text after two tool turns, an unknown
tool and a failing one, a PreToolUse hook that blocks a call and a PostToolUse hook that sees each
result, a cycle cut off after six turns, and the same on Claude.

Recorded for the ticks listed in ``record`` (all ticks run): every request the model was sent since
the last recorded tick, ``/local/state``, the four state hashes and the memory rows.
"""
from __future__ import annotations

import asyncio
import json
import logging
import tempfile
from pathlib import Path
from typing import Any

import yaml
from aiohttp import web

from noesis_brain.__main__ import create_brain_app
from noesis_brain.llm.types import ToolSpec
from noesis_brain.state_hash import compute_pre_deletion_state_hash
from noesis_brain.tools.registry import ToolRegistry

from scripts.parity_chat import CLAUDE_KEY, _env
from scripts.parity_local import _rows
from scripts.parity_mind import NOW, NOW_FORM, _settle

TOOLS = [
    {"name": "web_search", "description": "Search the web. Returns titles and links.",
     "input_schema": {"type": "object", "properties": {"query": {"type": "string"}}, "required": ["query"]}},
    {"name": "web_fetch", "description": "Fetch a page as text.",
     "input_schema": {"type": "object", "properties": {"url": {"type": "string"}}, "required": ["url"]}},
]
ANSWERS = {"web_search": "1. Vega — Wikipedia {input}", "web_fetch": "Vega is the brightest star in Lyra."}

NOUS = "identity: {name: Kai}\ntelos:\n  short_term: [\"learn the names of the stars\"]\n  earn_money: false\n"
NO_GOALS = "identity: {name: Mo}\ntelos:\n  earn_money: false\n"


def _ollama_calls(*calls: tuple[str, dict[str, Any]], text: str = "") -> str:
    return json.dumps({"message": {"role": "assistant", "content": text, "tool_calls": [
        {"function": {"name": n, "arguments": a}} for n, a in calls]}, "done": True})


def _ollama_text(text: str) -> str:
    return json.dumps({"message": {"role": "assistant", "content": text}, "done": True})


def _claude(content: list[dict[str, Any]], stop: str) -> str:
    return json.dumps({"id": "m", "type": "message", "role": "assistant", "model": "claude-sonnet-4-6",
                       "content": content, "stop_reason": stop, "stop_sequence": None,
                       "usage": {"input_tokens": 1, "output_tokens": 1}})


SEARCH = ("web_search", {"query": "Vega"})
FETCH = ("web_fetch", {"url": "https://example.org/vega"})

SCENARIOS: list[dict[str, Any]] = [
    {"name": "research", "yaml": NOUS, "provider": "ollama", "answers": ANSWERS,
     "tools_replies": [_ollama_calls(SEARCH), _ollama_calls(FETCH, ("dance", {})), _ollama_text("Vega is in Lyra."),
                       _ollama_calls(SEARCH, text="again"), _ollama_text("Still Vega.")]},
    {"name": "failing_tool", "yaml": NO_GOALS, "provider": "ollama", "answers": {**ANSWERS, "web_fetch": "!timed out"},
     "tools_replies": [_ollama_calls(FETCH), _ollama_text("The page would not load.")]},
    {"name": "blocked_by_hook", "yaml": NOUS, "provider": "ollama", "answers": ANSWERS,
     "hooks": {"hooks": {"PreToolUse": [{"matcher": "web_fetch", "hooks": [{"type": "command", "command": "echo no fetching >&2; exit 2"}]}],
                         # a file, not a memory: the hook's process may end before or after the research
                         # memory is written, in Python as in Rust
                         "PostToolUse": [{"hooks": [{"type": "command", "command": "cat >> posted.jsonl; echo >> posted.jsonl"}]}]}},
     "tools_replies": [_ollama_calls(SEARCH, FETCH), _ollama_text("Only the search worked.")]},
    {"name": "cut_off", "yaml": NOUS, "provider": "ollama", "answers": ANSWERS,
     "tools_replies": [_ollama_calls(SEARCH)]},   # always another tool call: six turns, then nothing kept
    {"name": "claude", "yaml": NOUS, "provider": "claude", "answers": ANSWERS,
     "tools_replies": [_claude([{"type": "tool_use", "id": "toolu_1", "name": "web_search", "input": {"query": "Vega"}}], "tool_use"),
                       _claude([{"type": "text", "text": "Vega, "}, {"type": "text", "text": "in Lyra."}], "end_turn")]},
]

RUN = list(range(1, 561))
RECORD = [1, 20, 100, 499, 500, 501, 502, 550, 551, 552, 560]


class ToolStub:
    """The model server: tool-loop turns from their own list (the last repeats); every other request
    (probes, a reflection) a plain answer. Records every request."""

    def __init__(self, provider: str, tools_replies: list[str]) -> None:
        self.provider, self.tools_replies = provider, tools_replies
        self.used = 0
        self.requests: list[dict[str, str]] = []
        self.runner: web.AppRunner | None = None
        self.url = ""

    async def _handle(self, request: web.Request) -> web.Response:
        body = (await request.read()).decode("utf-8")
        self.requests.append({"method": request.method, "path": request.raw_path, "body": body})
        if request.path == "/api/tags":
            return web.json_response({"models": [{"name": "qwen3:4b"}]})
        if '"tools":' in body:
            reply = self.tools_replies[min(self.used, len(self.tools_replies) - 1)]
            self.used += 1
            return web.Response(status=200, content_type="application/json", text=reply)
        if self.provider == "claude":
            return web.Response(status=200, content_type="application/json",
                                text=_claude([{"type": "text", "text": "ok"}], "end_turn"))
        return web.Response(status=200, content_type="application/json", text=_ollama_text("A thought."))

    async def start(self) -> str:
        app = web.Application()
        app.router.add_route("*", "/{tail:.*}", self._handle)
        self.runner = web.AppRunner(app, access_log=None)
        await self.runner.setup()
        site = web.TCPSite(self.runner, "127.0.0.1", 0)
        await site.start()
        self.url = f"http://127.0.0.1:{site._server.sockets[0].getsockname()[1]}"  # type: ignore[union-attr]
        return self.url

    async def stop(self) -> None:
        if self.runner is not None:
            await self.runner.cleanup()


def registry(answers: dict[str, str]) -> ToolRegistry:
    reg = ToolRegistry()
    for t in TOOLS:
        answer = answers[t["name"]]

        def handler(tool_input: dict[str, Any], answer: str = answer) -> str:
            if answer.startswith("!"):
                raise RuntimeError(answer[1:])
            return answer.replace("{input}", repr(tool_input))

        reg.register(ToolSpec(**t), handler)
    return reg


async def _drain(handler: Any) -> None:
    await _settle()
    hooks = getattr(handler, "_hooks", None)
    if hooks is not None:
        await hooks.drain()
    for _ in range(5):  # the tool cycle and its hook runs
        pending = [t for t in asyncio.all_tasks() if t is not asyncio.current_task()
                   and "BrainHandler" in getattr(t.get_coro(), "__qualname__", "")]
        if not pending:
            break
        await asyncio.gather(*pending, return_exceptions=True)
        if hooks is not None:
            await hooks.drain()


async def _run(spec: dict[str, Any], tmp: Path) -> dict[str, Any]:
    stub = ToolStub(spec["provider"], spec["tools_replies"])
    url = await stub.start()
    data_dir, home = tmp / "brain-data", tmp / "home"
    env: dict[str, str | None] = {"NOUS_DID": None, "NOUS_HOME": None}
    if spec.get("hooks"):
        home.mkdir()
        (home / "hooks.json").write_text(json.dumps(spec["hooks"]), encoding="utf-8")
        env["NOUS_HOME"] = str(home)
    if spec["provider"] == "claude":
        env.update({"ANTHROPIC_API_KEY": CLAUDE_KEY, "ANTHROPIC_BASE_URL": url})
    try:
        with _env(env):
            app = create_brain_app(nous_name="kai", config_data=yaml.safe_load(spec["yaml"]) or {}, data_dir=str(data_dir),
                                   llm_provider=spec["provider"], ollama_host=url, small_model_override="qwen3:4b",
                                   primary_model_override="qwen3:4b", large_model_override="qwen3:4b")
            handler = app.handler
            assert handler.use_own_clock()
            handler._tool_registry = registry(spec["answers"])
            if spec.get("hooks"):
                app._start_hooks()
            await _drain(handler)
            steps, seen = [], 0
            for tick in RUN:
                await handler.own_tick({"tick": tick, "epoch": 0})
                await _drain(handler)
                if tick not in RECORD:
                    continue
                sent = stub.requests[seen:]
                seen = len(stub.requests)
                h = compute_pre_deletion_state_hash(handler)
                rows = _rows(data_dir / "nous.db")["memories"]
                at = rows["columns"].index("created_at")
                for r in rows["rows"]:
                    r[at] = NOW if NOW_FORM.fullmatch(r[at]) else r[at]
                steps.append({"tick": tick,
                              "sent": [{"method": r["method"], "path": r["path"], "body": r["body"].replace(url, "{stub}")}
                                       for r in sent],
                              "state": NOW_FORM.sub(NOW, json.dumps(handler.get_state()).replace(url, "{stub}")),
                              "hashes": [h["psyche_hash"], h["thymos_hash"], h["telos_hash"], h["memory_stream_hash"]],
                              "memories": rows["rows"]})
            if getattr(handler, "_hooks", None) is not None:
                await handler._hooks.close()
            posted = (home / "posted.jsonl").read_text(encoding="utf-8") if (home / "posted.jsonl").exists() else None
    finally:
        await stub.stop()
    return {"name": spec["name"], "yaml": spec["yaml"], "provider": spec["provider"], "did": handler.did,
            "tools": TOOLS, "answers": spec["answers"], "hooks": spec.get("hooks"),
            "tools_replies": spec["tools_replies"], "claude_key": CLAUDE_KEY, "run": [RUN[0], RUN[-1]], "steps": steps,
            "posted": posted}


def ticks_tools_fixture() -> dict[str, Any]:
    quiet = [logging.getLogger(n) for n in ("noesis_brain.rpc.handler", "noesis_brain.llm.router",
                                            "noesis_brain.hooks.engine", "anthropic")]
    for logger in quiet:
        logger.disabled = True
    try:
        out = []
        for spec in SCENARIOS:
            with tempfile.TemporaryDirectory() as tmp:
                out.append(asyncio.run(_run(spec, Path(tmp))))
        return {"now_form": NOW_FORM.pattern, "scenarios": out}
    finally:
        for logger in quiet:
            logger.disabled = False
