"""Parity fixture for tool use on the wire (Rust port piece P4L step 5a): ``llm_tools``.

What ``generate_with_tools`` of the Ollama and Claude clients and of the router sends to a scripted
model server, byte for byte, and how each reply or failure is read: the text, the tool calls (id,
name, input), the stop reason; or the ``LLMError`` message; or the exception that escapes. The loop's
messages are Anthropic-style (text, ``tool_use`` and ``tool_result`` blocks); the Ollama client turns
them into its own shape.
"""
from __future__ import annotations

import asyncio
import json
import logging
from typing import Any

from noesis_brain.llm.base import LLMError
from noesis_brain.llm.claude import ClaudeAdapter
from noesis_brain.llm.ollama import OllamaAdapter
from noesis_brain.llm.router import ModelRouter
from noesis_brain.llm.types import GenerateOptions, LLMConfig, ModelTier, ToolSpec

from scripts.parity_chat import (
    CLAUDE_KEY, TAGS_OK, Stub, _claude_error, _closed_port_url, _env, _j, _mask, _t,
)

SEARCH = {"name": "web_search", "description": "Search the web. Returns titles and links.",
          "input_schema": {"type": "object", "properties": {"query": {"type": "string"}}, "required": ["query"]}}
FETCH = {"name": "web_fetch", "description": "Fetch a page as text.",
         "input_schema": {"type": "object", "properties": {"url": {"type": "string"}, "max_chars": {"type": "integer"}},
                          "required": ["url"]}}
ODD = {"name": "ünïcode_tool", "description": "Tabs\tand \"quotes\" — 안녕", "input_schema": {}}

FIRST = [{"role": "user", "content": "Briefly research and learn something relevant to: the stars"}]
# a loop's second turn: the model asked for a tool, the tool answered
SECOND = FIRST + [
    {"role": "assistant", "content": [
        {"type": "text", "text": "Let me look."},
        {"type": "tool_use", "id": "call_1", "name": "web_search", "input": {"query": "Vega"}},
    ]},
    {"role": "user", "content": [
        {"type": "tool_result", "tool_use_id": "call_1", "content": "Vega — the brightest star in Lyra"},
    ]},
]
# shapes the loop never makes but the client must read the same way
ODD_MESSAGES = [
    {"content": "no role"},
    {"role": "assistant", "content": [{"type": "tool_use", "name": "web_fetch"}, {"type": "image"}]},
    {"role": "user", "content": [{"type": "tool_result", "content": ["a", 1]}, {"type": "tool_result"},
                                 {"type": "text"}, {"type": "text", "text": "plain"}]},
    {"role": "system", "content": "a system turn"},
]

OPTIONS = {"system_prompt": "You are an autonomous Nous. Research and compute concisely using your tools.",
           "temperature": 0.7, "max_tokens": 1024}


def _ollama(message: dict[str, Any], **extra: Any) -> dict[str, Any]:
    return _j(200, json.dumps({"model": "qwen3:4b", "message": message, "done": True, **extra}))


OLLAMA_CASES: list[dict[str, Any]] = [
    {"name": "text_only", "messages": FIRST, "tools": [SEARCH, FETCH],
     "replies": [_ollama({"role": "assistant", "content": "Vega is bright."}, prompt_eval_count=9, eval_count=4)]},
    {"name": "one_call", "messages": FIRST, "tools": [SEARCH],
     "replies": [_ollama({"role": "assistant", "content": "", "tool_calls": [
         {"function": {"name": "web_search", "arguments": {"query": "Vega"}}}]})]},
    {"name": "two_calls_string_args", "messages": FIRST, "tools": [SEARCH, FETCH],
     "replies": [_ollama({"role": "assistant", "content": "x", "tool_calls": [
         {"function": {"name": "web_search", "arguments": "{\"query\": \"Deneb\"}"}},
         {"function": {"name": "web_fetch", "arguments": "not json"}},
         {"function": {"name": "web_fetch", "arguments": ""}},
         {"function": {}}, {}]})]},
    {"name": "second_turn", "messages": SECOND, "tools": [SEARCH], "options": OPTIONS,
     "replies": [_ollama({"role": "assistant", "content": "Vega is in Lyra."})]},
    {"name": "odd_messages", "messages": ODD_MESSAGES, "tools": [ODD], "options": {"system_prompt": ""},
     "replies": [_ollama({"content": "ok"})]},
    {"name": "no_tools_no_options", "messages": FIRST, "tools": [], "options": None,
     "replies": [_ollama({"role": "assistant", "content": "fine"})]},
    {"name": "no_message", "messages": FIRST, "tools": [SEARCH], "replies": [_j(200, "{\"done\": true}")]},
    {"name": "null_tool_calls", "messages": FIRST, "tools": [SEARCH],
     "replies": [_ollama({"content": "t", "tool_calls": None})]},
    {"name": "content_not_text", "messages": FIRST, "tools": [SEARCH], "replies": [_ollama({"content": ["a"]})]},
    {"name": "message_not_object", "messages": FIRST, "tools": [SEARCH], "replies": [_j(200, "{\"message\": 3}")]},
    {"name": "not_json", "messages": FIRST, "tools": [SEARCH], "replies": [_t(200, "nope")]},
    {"name": "http_500", "messages": FIRST, "tools": [SEARCH], "replies": [_t(500, "boom")]},
    {"name": "http_404", "messages": FIRST, "tools": [SEARCH], "replies": [_t(404, "model not found")]},
    {"name": "down", "messages": FIRST, "tools": [SEARCH], "down": True},
]


def _claude(content: list[dict[str, Any]], stop: str | None = "end_turn") -> dict[str, Any]:
    return _j(200, json.dumps({"id": "msg_1", "type": "message", "role": "assistant", "model": "claude-sonnet-4-6",
                               "content": content, "stop_reason": stop, "stop_sequence": None,
                               "usage": {"input_tokens": 12, "output_tokens": 5}}))


CLAUDE_CASES: list[dict[str, Any]] = [
    {"name": "text_only", "messages": FIRST, "tools": [SEARCH, FETCH], "options": OPTIONS,
     "replies": [_claude([{"type": "text", "text": "Vega is bright."}])]},
    {"name": "tool_use", "messages": FIRST, "tools": [SEARCH], "options": OPTIONS,
     "replies": [_claude([{"type": "text", "text": "Looking. "}, {"type": "text", "text": "Now."},
                          {"type": "tool_use", "id": "toolu_1", "name": "web_search", "input": {"query": "Vega"}},
                          {"type": "tool_use", "id": "toolu_2", "name": "web_fetch", "input": {}}], "tool_use")]},
    {"name": "second_turn", "messages": SECOND, "tools": [SEARCH], "options": {"temperature": 0.0, "max_tokens": 5},
     "replies": [_claude([{"type": "text", "text": "Lyra."}])]},
    {"name": "no_system_defaults", "messages": FIRST, "tools": [ODD], "options": None,
     "replies": [_claude([], None)]},
    {"name": "overloaded_then_ok", "messages": FIRST, "tools": [SEARCH], "options": OPTIONS,
     "replies": [_claude_error(529, "overloaded_error", "Overloaded", **{"retry-after-ms": "1"}),
                 _claude([{"type": "text", "text": "ok"}])]},
    {"name": "bad_request", "messages": FIRST, "tools": [SEARCH], "options": OPTIONS,
     "replies": [_claude_error(400, "invalid_request_error", "tools.0: bad schema")]},
]

ROUTER_CASES: list[dict[str, Any]] = [
    {"name": "first_answers", "script": {"GET /api/tags": [TAGS_OK], "POST /api/chat": [
        _ollama({"content": "", "tool_calls": [{"function": {"name": "web_search", "arguments": {"query": "x"}}}]})]}},
    {"name": "nobody_up", "script": {"GET /api/tags": [_t(500, "")]}},
    {"name": "primary_fails_large_answers",
     "script": {"GET /api/tags": [TAGS_OK], "POST /api/chat": [_t(500, ""), _ollama({"content": "late"})]}},
    {"name": "both_fail", "script": {"GET /api/tags": [TAGS_OK], "POST /api/chat": [_t(500, ""), _t(503, "")]}},
    {"name": "crash_is_not_retried", "script": {"GET /api/tags": [TAGS_OK], "POST /api/chat": [_t(200, "x")]}},
]


def _specs(raw: list[dict[str, Any]]) -> list[ToolSpec]:
    return [ToolSpec(**t) for t in raw]


def _options(raw: dict[str, Any] | None) -> GenerateOptions | None:
    return None if raw is None else GenerateOptions(**raw)


async def _outcome(coro: Any, url: str) -> dict[str, Any]:
    try:
        r = await coro
    except LLMError as e:
        return {"llm_error": _mask(str(e), url)}
    except Exception as e:  # noqa: BLE001 — recorded: what escapes
        return {"crash": type(e).__name__}
    return {"ok": {"text": r.text, "model": r.model, "provider": r.provider, "usage": r.usage,
                   "tool_calls": [{"id": c.id, "name": c.name, "input": c.input} for c in r.tool_calls],
                   "stop_reason": r.stop_reason}}


async def _ollama_cases() -> list[dict[str, Any]]:
    out = []
    for case in OLLAMA_CASES:
        stub = None if case.get("down") else Stub({"POST /api/chat": case.get("replies", [])})
        url = await stub.start() if stub else _closed_port_url()
        adapter = OllamaAdapter(model="qwen3:4b", base_url=url)
        result = await _outcome(adapter.generate_with_tools(case["messages"], _specs(case["tools"]),
                                                            _options(case.get("options", OPTIONS))), url)
        await adapter.close()
        out.append({"name": case["name"], "messages": case["messages"], "tools": case["tools"],
                    "options": case.get("options", OPTIONS), "replies": case.get("replies", []),
                    "down": case.get("down", False), "sent": stub.requests if stub else [], "result": result})
        if stub:
            await stub.stop()
    return out


async def _claude_cases() -> list[dict[str, Any]]:
    out = []
    for case in CLAUDE_CASES:
        stub = Stub({"POST /v1/messages": case["replies"]})
        url = await stub.start()
        with _env({"ANTHROPIC_BASE_URL": url}):
            adapter = ClaudeAdapter(model="claude-sonnet-4-6", api_key=CLAUDE_KEY)
            result = await _outcome(adapter.generate_with_tools(case["messages"], _specs(case["tools"]),
                                                                _options(case["options"])), url)
            await adapter.close()
        out.append({"name": case["name"], "messages": case["messages"], "tools": case["tools"],
                    "options": case["options"], "replies": case["replies"], "sent": stub.requests, "result": result})
        await stub.stop()
    return out


async def _router_cases() -> list[dict[str, Any]]:
    out = []
    for case in ROUTER_CASES:
        stub = Stub(case["script"])
        url = await stub.start()
        router = ModelRouter(LLMConfig(provider="ollama"))
        for tier in ModelTier:
            router.register_tier(tier, OllamaAdapter(model="qwen3:4b", base_url=url))
        result = await _outcome(router.generate_with_tools(FIRST, _specs([SEARCH]), GenerateOptions(**OPTIONS)), url)
        await router.close()
        out.append({"name": case["name"], "script": case["script"], "sent": stub.requests, "result": result})
        await stub.stop()
    return out


def llm_tools_fixture() -> dict[str, Any]:
    async def run() -> dict[str, Any]:
        return {"claude_key": CLAUDE_KEY, "ollama": await _ollama_cases(), "claude": await _claude_cases(),
                "router": await _router_cases()}

    quiet = [logging.getLogger(n) for n in ("noesis_brain.llm.router", "anthropic")]
    for logger in quiet:
        logger.disabled = True
    try:
        return asyncio.run(run())
    finally:
        for logger in quiet:
            logger.disabled = False
