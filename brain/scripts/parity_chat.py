"""Parity fixtures for the Brain's model clients and the Mac app's chat (Rust port P1 step 2).

Two fixtures, built by ``record_parity_fixtures``:

- ``llm_wire``: what the Python Ollama and Claude clients, and the model router, send for a
  call — method, path, the headers that carry meaning, the exact body bytes — and how each
  scripted reply or failure is read: a text, the ``LLMError`` message, or the exception that
  escapes (which the HTTP server turns into a 500).
- ``local_chat``: ``POST /local/chat`` and ``/local-ai/*`` through the real Brain HTTP server,
  with a scripted model server behind it: every answer, every request the Brain sent to the
  model, and the Nous's state and memories afterwards.

A scripted server (``Stub``) stands in for Ollama or the Anthropic API. Its script maps
``"METHOD /path"`` to a list of replies used in order; the last one repeats. Its address is
written ``{stub}`` in the fixtures. A memory's ``created_at`` is the wall clock, so it is
written ``<now>`` (the Rust test checks its form separately).
"""
from __future__ import annotations

import asyncio
import logging
import os
import re
import tempfile
from contextlib import contextmanager
from pathlib import Path
from typing import Any, Iterator

import yaml
from aiohttp import web
from aiohttp.test_utils import TestClient, TestServer

from noesis_brain.__main__ import create_brain_app
from noesis_brain.http.server import BrainHttpServer
from noesis_brain.llm.base import LLMError
from noesis_brain.llm.claude import ClaudeAdapter
from noesis_brain.llm.ollama import OllamaAdapter
from noesis_brain.llm.router import ModelRouter
from noesis_brain.llm.types import GenerateOptions, LLMConfig, ModelTier

from scripts.parity_local import READ_DATABASES, SECRET, _rows

STUB = "{stub}"
NOW = "<now>"
# Headers a model server reads; the SDK's telemetry headers (x-stainless-*, user-agent) are not part of the contract.
RECORDED_HEADERS = ("content-type", "accept", "x-api-key", "anthropic-version")

# A wall-clock timestamp as the Brain writes it (`datetime.now(timezone.utc).isoformat()`).
NOW_FORM = re.compile(r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{6})?\+00:00")


class Stub:
    """A scripted HTTP server standing in for a model server, recording what it is sent."""

    def __init__(self, script: dict[str, list[dict[str, Any]]]) -> None:
        self.script = script
        self.used: dict[str, int] = {}
        self.requests: list[dict[str, Any]] = []
        self.runner: web.AppRunner | None = None
        self.url = ""

    async def _handle(self, request: web.Request) -> web.Response:
        body = await request.read()
        self.requests.append({
            "method": request.method,
            "path": request.raw_path,
            "headers": {h: request.headers[h] for h in RECORDED_HEADERS if h in request.headers},
            "body": body.decode("utf-8"),
        })
        key = f"{request.method} {request.path}"
        replies = self.script.get(key)
        if not replies:
            return web.Response(status=404, text=f"no script for {key}")
        n = self.used.get(key, 0)
        self.used[key] = n + 1
        reply = replies[min(n, len(replies) - 1)]
        return web.Response(status=reply.get("status", 200), headers=reply.get("headers", {}),
                            body=reply.get("body", "").encode("utf-8"))

    async def start(self) -> str:
        app = web.Application()
        app.router.add_route("*", "/{tail:.*}", self._handle)
        self.runner = web.AppRunner(app)
        await self.runner.setup()
        site = web.TCPSite(self.runner, "127.0.0.1", 0)
        await site.start()
        port = site._server.sockets[0].getsockname()[1]  # type: ignore[union-attr]
        self.url = f"http://127.0.0.1:{port}"
        return self.url

    async def stop(self) -> None:
        if self.runner is not None:
            await self.runner.cleanup()


def _closed_port_url() -> str:
    """An address nothing listens on: a port bound and released."""
    import socket  # noqa: PLC0415

    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return f"http://127.0.0.1:{s.getsockname()[1]}"


def _mask(text: str, url: str) -> str:
    return text.replace(url, STUB) if url else text


@contextmanager
def _env(values: dict[str, str | None]) -> Iterator[None]:
    saved = {k: os.environ.get(k) for k in values}
    for k, v in values.items():
        if v is None:
            os.environ.pop(k, None)
        else:
            os.environ[k] = v
    try:
        yield
    finally:
        for k, v in saved.items():
            if v is None:
                os.environ.pop(k, None)
            else:
                os.environ[k] = v


def _plain(value: Any) -> Any:
    if hasattr(value, "text") and hasattr(value, "provider"):
        out = {"text": value.text, "model": value.model, "provider": value.provider, "usage": value.usage}
        if value.tier is not None:
            out["tier"] = value.tier.value
        return out
    return value


async def _outcome(coro: Any, url: str) -> dict[str, Any]:
    try:
        value = await coro
    except LLMError as e:
        return {"llm_error": _mask(str(e), url)}
    except Exception as e:  # noqa: BLE001 — recorded: the server answers 500
        return {"crash": type(e).__name__}
    return {"ok": _plain(value)}


# ── Replies a model server gives ─────────────────────────────────────────────

def _j(status: int, body: str, **headers: str) -> dict[str, Any]:
    return {"status": status, "headers": {"Content-Type": "application/json", **headers}, "body": body}


def _t(status: int, body: str, **headers: str) -> dict[str, Any]:
    return {"status": status, "headers": {"Content-Type": "text/plain", **headers}, "body": body}


TAGS_OK = _j(200, '{"models": [{"name": "qwen3:4b", "size": 1}, {"name": "gpt-oss:20b"}, {"name": "모델:latest"}]}')
OLLAMA_REPLY = _j(200, '{"model": "qwen3:4b", "message": {"role": "assistant", "content": "Hello, I am here."}, '
                       '"done": true, "prompt_eval_count": 12, "eval_count": 7}')


def _ollama_reply(content: str) -> dict[str, Any]:
    import json  # noqa: PLC0415

    return _j(200, json.dumps({"message": {"role": "assistant", "content": content}, "done": True}))


def _claude_reply(text: str | None, *, blocks: str | None = None) -> dict[str, Any]:
    import json  # noqa: PLC0415

    content = blocks if blocks is not None else json.dumps([{"type": "text", "text": text}])
    return _j(200, '{"id": "msg_01", "type": "message", "role": "assistant", "model": "claude-sonnet-4-6", '
                   f'"content": {content}, "stop_reason": "end_turn", "stop_sequence": null, '
                   '"usage": {"input_tokens": 9, "output_tokens": 4}}')


def _claude_error(status: int, kind: str, message: str, **headers: str) -> dict[str, Any]:
    import json  # noqa: PLC0415

    return _j(status, json.dumps({"type": "error", "error": {"type": kind, "message": message},
                                  "request_id": "req_011"}), **headers)


FAST = {"retry-after-ms": "1"}   # the SDK waits this long between retries
TEMPERATURE_REFUSED = _claude_error(400, "invalid_request_error", "`temperature` is deprecated for this model.")

CHAT_OPTIONS = {"system_prompt": "You are Kai.", "temperature": 0.7, "max_tokens": 1024,
                "purpose": "conversation", "think": True}

OLLAMA_GENERATE_CASES: list[dict[str, Any]] = [
    {"name": "chat_options", "options": CHAT_OPTIONS, "replies": [OLLAMA_REPLY]},
    {"name": "defaults", "options": None, "replies": [OLLAMA_REPLY]},
    {"name": "gpt_oss_cannot_stop_thinking", "model": "gpt-oss:20b", "options": {}, "replies": [OLLAMA_REPLY]},
    {"name": "gpt_oss_asked_to_think", "model": "gpt-oss:20b", "options": {"think": True}, "replies": [OLLAMA_REPLY]},
    {"name": "json_mode_and_stops", "options": {"json_mode": True, "stop_sequences": ["\n\n", "END"], "temperature": 0.0,
                                                "max_tokens": 1, "system_prompt": ""}, "replies": [OLLAMA_REPLY]},
    {"name": "float_text", "options": {"temperature": 0.1 + 0.2, "max_tokens": 7}, "replies": [OLLAMA_REPLY]},
    {"name": "float_tiny", "options": {"temperature": 1e-7}, "replies": [OLLAMA_REPLY]},
    {"name": "float_huge", "options": {"temperature": 1e22}, "replies": [OLLAMA_REPLY]},
    {"name": "unicode_prompt", "prompt": "Héllo \"you\" — 안녕 🜂\ttab\nline \\ back \x01   \x7f",
     "options": {"system_prompt": "Sé é"}, "replies": [OLLAMA_REPLY]},
    {"name": "base_url_with_path", "base_path": "/prefix/", "options": {}, "replies": [OLLAMA_REPLY]},
    # how a reply is read
    {"name": "unicode_reply", "options": {}, "replies": [_ollama_reply("  Bonjour 🜂 — 네  \n")]},
    {"name": "no_message", "options": {}, "replies": [_j(200, '{"done": true}')]},
    {"name": "message_without_content", "options": {}, "replies": [_j(200, '{"message": {"role": "assistant"}}')]},
    {"name": "content_null", "options": {}, "replies": [_j(200, '{"message": {"content": null}}')]},
    {"name": "content_number", "options": {}, "replies": [_j(200, '{"message": {"content": 5}}')]},
    {"name": "message_null", "options": {}, "replies": [_j(200, '{"message": null}')]},
    {"name": "message_list", "options": {}, "replies": [_j(200, '{"message": []}')]},
    {"name": "body_list", "options": {}, "replies": [_j(200, '[1, 2]')]},
    {"name": "body_not_json", "options": {}, "replies": [_t(200, 'not json')]},
    {"name": "body_empty", "options": {}, "replies": [_t(200, '')]},
    {"name": "usage_only_eval", "options": {}, "replies": [_j(200, '{"message": {"content": "x"}, "eval_count": 3}')]},
    {"name": "duplicate_keys", "options": {}, "replies": [_j(200, '{"message": {"content": "a", "content": "b"}}')]},
    {"name": "server_error", "options": {}, "replies": [_t(500, 'boom')]},
    {"name": "not_found", "options": {}, "replies": [_j(404, '{"error": "model \\"qwen3:4b\\" not found"}')]},
    {"name": "bad_request", "options": {}, "replies": [_t(400, 'bad')]},
    {"name": "unavailable", "options": {}, "replies": [_t(503, '')]},
    {"name": "teapot", "options": {}, "replies": [_t(418, '')]},
    {"name": "redirect", "options": {}, "replies": [_t(301, '', Location="/elsewhere")]},
    {"name": "no_server", "options": {}, "down": True},
]

OLLAMA_LIST_CASES: list[dict[str, Any]] = [
    {"name": "tags", "replies": [TAGS_OK]},
    {"name": "no_models", "replies": [_j(200, '{"models": []}')]},
    {"name": "models_missing", "replies": [_j(200, '{}')]},
    {"name": "name_missing", "replies": [_j(200, '{"models": [{"model": "x"}]}')]},
    {"name": "name_number", "replies": [_j(200, '{"models": [{"name": 7}, {"name": null}]}')]},
    {"name": "models_object", "replies": [_j(200, '{"models": {"a": 1}}')]},
    {"name": "body_not_json", "replies": [_t(200, '<html>')]},
    {"name": "server_error", "replies": [_t(500, '')]},
    {"name": "no_server", "down": True},
]

OLLAMA_AVAILABLE_CASES: list[dict[str, Any]] = [
    {"name": "up", "replies": [TAGS_OK]},
    {"name": "up_garbage_body", "replies": [_t(200, 'garbage')]},
    {"name": "server_error", "replies": [_t(500, '')]},
    {"name": "not_found", "replies": [_t(404, '')]},
    {"name": "redirect", "replies": [_t(302, '', Location="/x")]},
    {"name": "no_content", "replies": [_t(204, '')]},
    {"name": "no_server", "down": True},
]

CLAUDE_GENERATE_CASES: list[dict[str, Any]] = [
    {"name": "chat_options", "options": CHAT_OPTIONS, "calls": 1, "replies": [_claude_reply("Hi — I am Kai.")]},
    {"name": "defaults_and_stops", "options": {"stop_sequences": ["END"], "system_prompt": ""}, "calls": 1,
     "replies": [_claude_reply("ok")]},
    {"name": "temperature_refused_then_remembered", "options": CHAT_OPTIONS, "calls": 2,
     "replies": [TEMPERATURE_REFUSED, _claude_reply("first"), _claude_reply("second")]},
    {"name": "refused_twice", "options": CHAT_OPTIONS, "calls": 1,
     "replies": [TEMPERATURE_REFUSED, TEMPERATURE_REFUSED]},
    {"name": "other_bad_request", "options": CHAT_OPTIONS, "calls": 1,
     "replies": [_claude_error(400, "invalid_request_error", "max_tokens: must be ≤ 8192 — it's 'too' \"big\"")]},
    {"name": "unauthorized", "options": {}, "calls": 1,
     "replies": [_claude_error(401, "authentication_error", "invalid x-api-key")]},
    {"name": "retried_then_ok", "options": {}, "calls": 1,
     "replies": [_claude_error(429, "rate_limit_error", "slow down", **FAST), _claude_reply("after wait")]},
    {"name": "server_error_retried_out", "options": {}, "calls": 1,
     "replies": [_claude_error(500, "api_error", "Internal", **FAST)]},
    {"name": "overloaded_told_not_to_retry", "options": {}, "calls": 1,
     "replies": [_claude_error(529, "overloaded_error", "Overloaded", **{"x-should-retry": "false"})]},
    {"name": "told_to_retry_a_400", "options": {}, "calls": 1,
     "replies": [_claude_error(400, "invalid_request_error", "try again", **{"x-should-retry": "true", **FAST}),
                 _claude_reply("second try")]},
    {"name": "error_body_not_json", "options": {}, "calls": 1, "replies": [_t(400, '  bad thing  ')]},
    {"name": "error_body_empty", "options": {}, "calls": 1, "replies": [_t(502, '', **{"x-should-retry": "false"})]},
    {"name": "error_body_values", "options": {}, "calls": 1,
     "replies": [_j(422, '{"a": [1, 2.5, true, false, null, 1e400, 12345678901234567890], "b": {"c": "d\'e"}, '
                       '"q": "it\'s \\"x\\"", "u": "é\\u00e9\\n\\t\\u0001", "e": {}, "l": []}')]},
    {"name": "no_content_blocks", "options": {}, "calls": 1, "replies": [_claude_reply(None, blocks="[]")]},
    {"name": "tool_use_first", "options": {}, "calls": 1,
     "replies": [_claude_reply(None, blocks='[{"type": "tool_use", "id": "t1", "name": "x", "input": {}}, '
                                            '{"type": "text", "text": "after"}]')]},
    {"name": "body_not_json", "options": {}, "calls": 1, "replies": [_t(200, 'not json')]},
    {"name": "no_server", "options": {}, "calls": 1, "down": True},
]

# How the SDK reads a 2xx body it cannot validate: it builds the message without checking it,
# so only what the Brain touches (``content[0].text``, ``usage``) decides the outcome.
_U = '"usage": {"input_tokens": 1, "output_tokens": 1}'
CLAUDE_BODY_SHAPES: dict[str, str] = {
    "no_content": '{"type": "message", %s}' % _U,
    "content_null": '{"content": null, %s}' % _U,
    "content_empty_str": '{"content": "", %s}' % _U,
    "content_empty_obj": '{"content": {}, %s}' % _U,
    "content_false": '{"content": false, %s}' % _U,
    "content_zero": '{"content": 0, %s}' % _U,
    "content_str": '{"content": "hi", %s}' % _U,
    "content_obj": '{"content": {"a": 1}, %s}' % _U,
    "content_num": '{"content": 7, %s}' % _U,
    "content_true": '{"content": true, %s}' % _U,
    "text_missing": '{"content": [{"type": "text"}], %s}' % _U,
    "text_number": '{"content": [{"type": "text", "text": 5}], %s}' % _U,
    "text_list": '{"content": [{"type": "text", "text": ["a"]}], %s}' % _U,
    "no_type": '{"content": [{"text": "x"}], %s}' % _U,
    "type_number": '{"content": [{"type": 5, "text": "x"}], %s}' % _U,
    "unknown_type": '{"content": [{"type": "weird", "text": "x"}], %s}' % _U,
    "unknown_type_no_text": '{"content": [{"type": "weird"}], %s}' % _U,
    "empty_block": '{"content": [{}], %s}' % _U,
    "thinking_first": '{"content": [{"type": "thinking", "thinking": "hm", "signature": "s"}, {"type": "text", "text": "x"}], %s}' % _U,
    "thinking_with_text": '{"content": [{"type": "thinking", "text": "x"}], %s}' % _U,
    "thinking_only": '{"content": [{"type": "thinking", "thinking": "hm", "signature": "s"}, {"type": "redacted_thinking", "data": "d"}], %s}' % _U,
    "thinking_then_tool_use": '{"content": [{"type": "thinking", "thinking": "hm", "signature": "s"}, {"type": "tool_use", "id": "t", "name": "n", "input": {}}], %s}' % _U,
    "tool_use_with_text": '{"content": [{"type": "tool_use", "text": "x", "id": "a", "name": "n", "input": {}}], %s}' % _U,
    "container_upload": '{"content": [{"type": "container_upload", "file_id": "f"}], %s}' % _U,
    "block_null": '{"content": [null], %s}' % _U,
    "block_str": '{"content": ["x"], %s}' % _U,
    "block_list": '{"content": [[1]], %s}' % _U,
    "no_usage": '{"content": [{"type": "text", "text": "x"}]}',
    "usage_null": '{"content": [{"type": "text", "text": "x"}], "usage": null}',
    "usage_empty": '{"content": [{"type": "text", "text": "x"}], "usage": {}}',
    "usage_partial": '{"content": [{"type": "text", "text": "x"}], "usage": {"input_tokens": 3}}',
    "usage_odd_values": '{"content": [{"type": "text", "text": "x"}], "usage": {"input_tokens": "3", "output_tokens": [1]}}',
    "usage_empty_list": '{"content": [{"type": "text", "text": "x"}], "usage": []}',
    "usage_zero": '{"content": [{"type": "text", "text": "x"}], "usage": 0}',
    "usage_number": '{"content": [{"type": "text", "text": "x"}], "usage": 5}',
    "usage_str": '{"content": [{"type": "text", "text": "x"}], "usage": "u"}',
    "usage_list": '{"content": [{"type": "text", "text": "x"}], "usage": [1]}',
    "body_empty_obj": '{}',
    "body_list": '[1]',
    "body_str": '"x"',
    "json_as_text_plain": None,
}
CLAUDE_GENERATE_CASES += [
    {"name": f"shape_{name}", "options": {}, "calls": 1,
     "replies": [_j(200, body) if body is not None else
                 _t(200, '{"content": [{"type": "text", "text": "x"}], %s}' % _U)]}
    for name, body in CLAUDE_BODY_SHAPES.items()
]

CLAUDE_AVAILABLE_CASES: list[dict[str, Any]] = [
    {"name": "up_body_not_json", "replies": [_t(200, 'garbage')]},
    {"name": "server_error", "replies": [_claude_error(500, "api_error", "x", **FAST)]},
    {"name": "up", "replies": [_claude_reply("h")]},
    {"name": "unauthorized", "replies": [_claude_error(401, "authentication_error", "invalid x-api-key")]},
]

# The router: three Ollama tiers on one server, asked on the PRIMARY tier as the chat asks.
ROUTER_CASES: list[dict[str, Any]] = [
    {"name": "first_answers", "script": {"GET /api/tags": [TAGS_OK], "POST /api/chat": [OLLAMA_REPLY]}},
    {"name": "nobody_up", "script": {"GET /api/tags": [_t(500, '')]}},
    {"name": "primary_fails_large_answers",
     "script": {"GET /api/tags": [TAGS_OK], "POST /api/chat": [_t(500, ''), OLLAMA_REPLY]}},
    {"name": "both_fail", "script": {"GET /api/tags": [TAGS_OK], "POST /api/chat": [_t(500, ''), _t(404, '')]}},
    {"name": "primary_down_large_up",
     "script": {"GET /api/tags": [_t(500, ''), TAGS_OK], "POST /api/chat": [OLLAMA_REPLY]}},
    {"name": "crash_is_not_retried", "script": {"GET /api/tags": [TAGS_OK], "POST /api/chat": [_t(200, 'x')]}},
]


def _options(raw: dict[str, Any] | None) -> GenerateOptions | None:
    return None if raw is None else GenerateOptions(**raw)


async def _with_stub(replies: list[dict[str, Any]] | None, route: str, down: bool,
                     base_path: str = "") -> tuple[Stub | None, str]:
    if down:
        return None, _closed_port_url()
    stub = Stub({route: replies or []})
    return stub, await stub.start() + base_path


async def _ollama_cases() -> dict[str, list[dict[str, Any]]]:
    out: dict[str, list[dict[str, Any]]] = {"generate": [], "list_models": [], "is_available": []}
    for case in OLLAMA_GENERATE_CASES:
        base = case.get("base_path", "")
        stub, url = await _with_stub(case.get("replies"), f"POST {base.rstrip('/')}/api/chat", case.get("down", False), base)
        model = case.get("model", "qwen3:4b")
        adapter = OllamaAdapter(model=model, base_url=url)
        prompt = case.get("prompt", "Say hello.")
        result = await _outcome(adapter.generate(prompt, _options(case["options"])), url.removesuffix(base))
        await adapter.close()
        out["generate"].append({"name": case["name"], "model": model, "base_url": _mask(url, url.removesuffix(base)),
                                "prompt": prompt, "options": case["options"], "replies": case.get("replies", []),
                                "down": case.get("down", False), "sent": stub.requests if stub else [], "result": result})
        if stub:
            await stub.stop()
    for kind, cases in (("list_models", OLLAMA_LIST_CASES), ("is_available", OLLAMA_AVAILABLE_CASES)):
        for case in cases:
            stub, url = await _with_stub(case.get("replies"), "GET /api/tags", case.get("down", False))
            adapter = OllamaAdapter(base_url=url)
            call = adapter.list_models() if kind == "list_models" else adapter.is_available()
            result = await _outcome(call, url)
            await adapter.close()
            out[kind].append({"name": case["name"], "replies": case.get("replies", []), "down": case.get("down", False),
                              "sent": stub.requests if stub else [], "result": result})
            if stub:
                await stub.stop()
    return out


CLAUDE_KEY = "sk-ant-test-key"


async def _claude_cases() -> dict[str, list[dict[str, Any]]]:
    out: dict[str, list[dict[str, Any]]] = {"generate": [], "is_available": []}
    quiet = logging.getLogger("anthropic")
    for case in CLAUDE_GENERATE_CASES:
        stub, url = await _with_stub(case.get("replies"), "POST /v1/messages", case.get("down", False))
        with _env({"ANTHROPIC_BASE_URL": url}):
            adapter = ClaudeAdapter(model="claude-sonnet-4-6", api_key=CLAUDE_KEY)
            results = [await _outcome(adapter.generate("Say hello.", _options(case["options"])), url)
                       for _ in range(case["calls"])]
            await adapter.close()
        out["generate"].append({"name": case["name"], "model": "claude-sonnet-4-6", "prompt": "Say hello.",
                                "options": case["options"], "replies": case.get("replies", []),
                                "down": case.get("down", False), "sent": stub.requests if stub else [],
                                "results": results})
        if stub:
            await stub.stop()
    for case in CLAUDE_AVAILABLE_CASES:
        stub, url = await _with_stub(case.get("replies"), "POST /v1/messages", False)
        with _env({"ANTHROPIC_BASE_URL": url}):
            adapter = ClaudeAdapter(model="claude-haiku-4-5-20251001", api_key=CLAUDE_KEY)
            result = await _outcome(adapter.is_available(), url)
            await adapter.close()
        out["is_available"].append({"name": case["name"], "model": "claude-haiku-4-5-20251001",
                                    "replies": case["replies"], "sent": stub.requests if stub else [],
                                    "result": result})
        if stub:
            await stub.stop()
    del quiet
    return out


async def _router_cases() -> list[dict[str, Any]]:
    out = []
    for case in ROUTER_CASES:
        stub = Stub(case["script"])
        url = await stub.start()
        router = ModelRouter(LLMConfig(provider="ollama"))
        for tier in ModelTier:
            router.register_tier(tier, OllamaAdapter(model="qwen3:4b", base_url=url))
        result = await _outcome(router.generate("Say hello.", GenerateOptions(**CHAT_OPTIONS)), url)
        await router.close()
        out.append({"name": case["name"], "script": case["script"], "sent": stub.requests, "result": result})
        await stub.stop()
    return out


def llm_wire_fixture() -> dict[str, Any]:
    async def run() -> dict[str, Any]:
        return {"claude_key": CLAUDE_KEY, "ollama": await _ollama_cases(), "claude": await _claude_cases(),
                "router": await _router_cases()}

    logging.getLogger("noesis_brain.llm.router").disabled = True
    try:
        return asyncio.run(run())
    finally:
        logging.getLogger("noesis_brain.llm.router").disabled = False


# ── The Mac app's chat, through the Brain's HTTP server ──────────────────────

KAI = ("identity: {name: Kai, archetype: The Listener}\n"
       "psyche:\n  personality: {openness: high, resilience: medium}\n  values: [curiosity, kindness]\n"
       "thymos:\n  baseline_mood: calm\n  emotional_intensity: high\n"
       "  triggers:\n    joy: [garden, Sun]\n    fear: [storm]\n    anger: [unfair]\n"
       "telos:\n  short_term: [\"learn the names of the stars\"]\n")

LONG = "x" * 4000


def _chat(body: Any, secret: str | None = SECRET, *, raw: str | None = None,
          content_type: str = "application/json") -> dict[str, Any]:
    import json  # noqa: PLC0415

    return {"method": "POST", "path": "/local/chat", "secret": secret, "content_type": content_type,
            "body": raw if raw is not None else json.dumps(body, ensure_ascii=False)}


def _get(path: str, query: str = "") -> dict[str, Any]:
    return {"method": "GET", "path": path, "query": query}


OLLAMA_CHAT_REQUESTS: list[dict[str, Any]] = [
    # before the model is asked: the gate, the method, the body
    _chat({"text": "hi"}, secret=None),
    _chat({"text": "hi"}, secret="wrong"),
    {"method": "GET", "path": "/local/chat"},
    {"method": "PUT", "path": "/local/chat"},
    _chat(None, raw="not json"),
    _chat(None, raw=""),
    _chat(None, raw="  {\"text\": \"padded json\"}  \n"),
    _chat(None, raw="﻿{\"text\": \"bom\"}"),
    _chat(None, raw="[1]"),
    {**_chat(None, raw=""), "body_hex": "7b2274657874223a2022ff227d"},     # not UTF-8
    {**_chat(None, raw=""), "body_repeat": ["a", 1024 * 1024 + 1]},          # over aiohttp's 1 MiB
    _chat({"text": "hi"}, content_type="text/plain"),
    _chat(None, raw="\"text\""),
    _chat(None, raw="{\"text\": NaN}"),
    _chat({}),
    _chat({"text": ""}),
    _chat({"text": " \t\n　"}),
    _chat({"text": 5}),
    _chat({"text": None}),
    _chat({"text": ["hi"]}),
    _chat({"text": "x" * 4001}),
    _chat({"text": "__skill_offer"}),
    _chat({"text": "  __padded"}),
    _chat({"text": "hi", "history": "nope"}),
    _chat({"text": "hi", "history": {"role": "human"}}),
    _chat({"text": "hi", "history": [{"role": "robot", "text": "x"}]}),
    _chat({"text": "hi", "history": [{"role": "human"}]}),
    _chat({"text": "hi", "history": [{"role": "human", "text": 1}]}),
    _chat({"text": "hi", "history": [{"role": "nous", "text": "y" * 4001}]}),
    _chat({"text": "hi", "history": ["human"]}),
    _chat({"text": "hi", "history": [None]}),
    # answered
    _chat({"text": "Hello, Kai."}),
    _chat({"text": "  The garden is in bloom and the Sun is out.  ", "history": None}),
    _get("/local/state"),
    _chat({"text": "Tell me more.", "history": [{"role": "human", "text": "Hello, Kai."},
                                                  {"role": "nous", "text": "Hello! — 안녕"},
                                                  {"role": "human", "text": ""}]}),
    _chat({"text": "x" * 4000, "history": [{"role": "nous" if n % 2 else "human", "text": f"turn {n}"}
                                            for n in range(25)]}),
    _chat({"text": "Is a storm coming? It's unfair!", "text2": "ignored", "history": []}),
    _get("/local/state"),
    # the model answers nothing: the reply is empty and nothing is remembered
    _chat({"text": "Say nothing."}),
    # the model fails on the main model and answers on the large one
    _chat({"text": "Second chance."}),
    # the model fails on both
    _chat({"text": "No luck."}),
    # the model server is not up
    _chat({"text": "Anyone there?"}),
    # a reply the Brain cannot read
    _chat({"text": "Speak in numbers."}),
    _chat({"text": "Speak in garbage."}),
    _get("/local/state"),
    _get("/local/memory/recent"),
    # the local-AI routes
    {"method": "GET", "path": "/local-ai/models", "secret": None},
    {"method": "POST", "path": "/local-ai/models"},
    _get("/local-ai/models"),
    _get("/local-ai/models"),
    _get("/local-ai/models"),
    {"method": "GET", "path": "/local-ai/status", "secret": "wrong"},
    _get("/local-ai/status"),
    _get("/local-ai/status"),
]

# The model server's replies, in the order the requests above reach it.
OLLAMA_CHAT_SCRIPT: dict[str, list[dict[str, Any]]] = {
    "GET /api/tags": [
        TAGS_OK, TAGS_OK, TAGS_OK, TAGS_OK, TAGS_OK, TAGS_OK, TAGS_OK,   # seven answered chats
        TAGS_OK,                                       # "Say nothing."
        TAGS_OK, TAGS_OK,                              # "Second chance." (primary, then large)
        TAGS_OK, TAGS_OK,                              # "No luck."
        _t(500, ''), _t(500, ''),                      # "Anyone there?"
        TAGS_OK, TAGS_OK,                              # numbers, garbage
        TAGS_OK, _j(200, '{"models": [{"model": "nameless"}]}'), _t(503, ''),   # /local-ai/models ×3
        TAGS_OK, _t(500, ''),                          # /local-ai/status ×2
    ],
    "POST /api/chat": [
        _ollama_reply("Padded, but read."),
        _ollama_reply("Any content type is read as JSON."),
        _ollama_reply("  Hello. I am Kai — 반가워요.  "),
        _ollama_reply("How lovely! 🌱"),
        _ollama_reply("There is more: the stars have names."),
        _ollama_reply("I hear you.\n"),
        _ollama_reply("A storm? That frightens me."),
        _ollama_reply(" \n "),                                     # "Say nothing."
        _t(500, 'boom'), _ollama_reply("Second time lucky."),     # "Second chance."
        _t(500, 'boom'), _j(404, '{"error": "model not found"}'), # "No luck."
        _j(200, '{"message": {"content": 42}}'),                  # numbers
        _t(200, '<html>'),                                        # garbage
    ],
}

CLAUDE_CHAT_REQUESTS: list[dict[str, Any]] = [
    _get("/local-ai/models"),
    _get("/local-ai/status"),
    _chat({"text": "Hello from the app."}),
    _chat({"text": "And again."}),
    _get("/local/memory/recent"),
    _get("/local-ai/status"),
    _chat({"text": "Are you there?"}),
]

CLAUDE_CHAT_SCRIPT: dict[str, list[dict[str, Any]]] = {
    "POST /v1/messages": [
        _claude_reply("h"),                                        # /local-ai/status
        _claude_reply("h"), TEMPERATURE_REFUSED, _claude_reply("Hello, human."),    # first chat
        _claude_reply("h"), _claude_reply("Again, hello."),       # second chat: no temperature sent
        _claude_error(401, "authentication_error", "invalid x-api-key"),          # /local-ai/status
        _claude_error(401, "authentication_error", "invalid x-api-key"),          # chat: primary not up
        _claude_error(401, "authentication_error", "invalid x-api-key"),          # large not up
    ],
}

CHAT_SCENARIOS: list[dict[str, Any]] = [
    {"name": "ollama_kai", "yaml": KAI, "nous_name": "kai", "data_dir": True,
     "env": {"LLM_PROVIDER": "ollama", "LLM_MODEL": "qwen3:4b"}, "script": OLLAMA_CHAT_SCRIPT,
     "requests": OLLAMA_CHAT_REQUESTS},
    {"name": "ollama_no_data_dir", "yaml": KAI, "nous_name": "kai", "data_dir": False,
     "env": {"LLM_PROVIDER": "ollama", "LLM_MODEL": "gpt-oss:20b"},
     "script": {"GET /api/tags": [TAGS_OK], "POST /api/chat": [_ollama_reply("Remembered in memory only.")]},
     "requests": [_chat({"text": "Remember this."}), _get("/local/memory/recent"), _get("/local/state")]},
    {"name": "ollama_base_path", "yaml": "identity: {name: Pip}\n", "nous_name": "pip", "data_dir": True,
     "env": {"LLM_PROVIDER": "ollama"}, "base_path": "/ollama/",
     "script": {"GET /ollama/api/tags": [TAGS_OK], "POST /ollama/api/chat": [_ollama_reply("Found you.")]},
     "requests": [_chat({"text": "Where are you?"}), _get("/local-ai/models"), _get("/local-ai/status")]},
    {"name": "claude_sky", "yaml": "identity: {name: Sky, archetype: The Navigator}\nthymos: {baseline_mood: curious}\n",
     "nous_name": "sky", "data_dir": True, "env": {"LLM_PROVIDER": "claude"}, "script": CLAUDE_CHAT_SCRIPT,
     "requests": CLAUDE_CHAT_REQUESTS},
    {"name": "claude_chosen_model", "yaml": "identity: {name: Sky}\n", "nous_name": "sky", "data_dir": True,
     "env": {"LLM_PROVIDER": "anthropic", "LLM_MODEL": "claude-opus-4-8"},
     "script": {"POST /v1/messages": [_claude_reply("h"), _claude_reply("Opus here.")]},
     "requests": [_chat({"text": "Which model?"})]},
    {"name": "claude_yaml_models", "yaml": ("identity: {name: Sky}\nllm:\n  models: {primary: claude-haiku-4-5-20251001, "
                                            "large: claude-opus-4-8}\n"),
     "nous_name": "sky", "data_dir": True, "env": {"LLM_PROVIDER": "claude", "LLM_MODEL": "qwen3:4b"},
     "script": {"POST /v1/messages": [_claude_reply("h"), _t(500, '', **{"x-should-retry": "false"}),
                                      _claude_reply("h"), _claude_reply("From the large model.")]},
     "requests": [_chat({"text": "Which model?"})]},
]


async def _ask_chat(client: TestClient, req: dict[str, Any]) -> dict[str, Any]:
    secret = req.get("secret", SECRET)
    headers: dict[str, str] = {} if secret is None else {"X-Brain-Secret": secret}
    if "content_type" in req:
        headers["Content-Type"] = req["content_type"]
    url = req["path"] + (f"?{req['query']}" if req.get("query") else "")
    data = req["body"].encode("utf-8") if "body" in req else None
    if "body_hex" in req:
        data = bytes.fromhex(req["body_hex"])
    if "body_repeat" in req:
        unit, count = req["body_repeat"]
        data = unit.encode("utf-8") * count
    async with client.request(req["method"], url, headers=headers, data=data) as resp:
        body = await resp.text()
        out = {**req, "secret": secret, "status": resp.status,
               "response_content_type": resp.headers.get("Content-Type", ""), "response": NOW_FORM.sub(NOW, body)}
        if "Allow" in resp.headers:
            out["allow"] = resp.headers["Allow"]
        return out


def _brain_kwargs(env: dict[str, str], url: str) -> dict[str, Any]:
    """`create_brain_app_from_env` for a Nous not on a Grid: every tier is LLM_MODEL."""
    model = env.get("LLM_MODEL", "qwen3:4b")
    return {"llm_provider": env.get("LLM_PROVIDER", "ollama"), "ollama_host": url,
            "small_model_override": model, "primary_model_override": model, "large_model_override": model}


async def _chat_scenario(spec: dict[str, Any]) -> dict[str, Any]:
    stub = Stub(spec["script"])
    url = await stub.start()
    base_url = url + spec.get("base_path", "")
    provider = spec["env"].get("LLM_PROVIDER", "ollama")
    env_for_rust = {**spec["env"]}
    if provider == "ollama":
        env_for_rust["OLLAMA_HOST"] = STUB + spec.get("base_path", "")
    else:
        env_for_rust["ANTHROPIC_API_KEY"] = CLAUDE_KEY
        env_for_rust["ANTHROPIC_BASE_URL"] = STUB
    sdk_env = {"ANTHROPIC_API_KEY": CLAUDE_KEY, "ANTHROPIC_BASE_URL": url} if provider != "ollama" else {}
    with tempfile.TemporaryDirectory() as tmp, _env({"NOUS_DID": None, **sdk_env}):
        data_dir = Path(tmp) / "brain-data" if spec["data_dir"] else None
        app = create_brain_app(nous_name=spec["nous_name"], config_data=yaml.safe_load(spec["yaml"]) or {},
                               data_dir=str(data_dir) if data_dir else None, **_brain_kwargs(spec["env"], base_url))
        handler = app.handler
        server = BrainHttpServer(handler=handler, secret=SECRET, port=0)
        quiet = [logging.getLogger(n) for n in ("aiohttp.server", "noesis_brain.llm.router")]
        for logger in quiet:
            logger.disabled = True
        try:
            async with TestClient(TestServer(server._app)) as client:
                responses = [await _ask_chat(client, r) for r in spec["requests"]]
        finally:
            for logger in quiet:
                logger.disabled = False
            await stub.stop()
        data: dict[str, Any] = {}
        if data_dir is not None:
            name = READ_DATABASES[0]
            memories = _rows(data_dir / name)["memories"]
            at = memories["columns"].index("created_at")
            for row in memories["rows"]:
                row[at] = NOW if NOW_FORM.fullmatch(row[at]) else row[at]
            data[name] = {"memories": memories}
        sent = [{**r, "body": _mask(r["body"], url)} for r in stub.requests]
        for r in responses:
            r["response"] = _mask(r["response"], url)
        return {"name": spec["name"], "yaml": spec["yaml"], "nous_name": spec["nous_name"], "env": env_for_rust,
                "data_dir": spec["data_dir"], "did": handler.did, "script": spec["script"],
                "requests": responses, "sent": sent, "data": data}


def local_chat_fixture() -> dict[str, Any]:
    async def run() -> list[dict[str, Any]]:
        return [await _chat_scenario(s) for s in CHAT_SCENARIOS]

    return {"secret": SECRET, "now_form": NOW_FORM.pattern, "scenarios": asyncio.run(run())}
