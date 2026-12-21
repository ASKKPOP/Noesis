"""Ollama adapter — local LLM via HTTP API (localhost:11434)."""

from __future__ import annotations

import json
import os
import time
from typing import Any

import httpx

from noesis_brain.llm.base import LLMAdapter, LLMError, NO_TOOLS
from noesis_brain.llm.types import GenerateOptions, LLMResponse, ToolCall, ToolSpec

_FIXTURE_MODE_VAR = "NOESIS_FIXTURE_MODE"


class OllamaAdapter(LLMAdapter):
    """Adapter for Ollama local LLM server."""

    def __init__(
        self,
        model: str = "qwen3:4b",
        base_url: str = "http://localhost:11434",
        timeout: float = 120.0,
    ) -> None:
        if os.environ.get(_FIXTURE_MODE_VAR) == "1":
            raise RuntimeError(
                f"OllamaAdapter: network LLM calls forbidden — {_FIXTURE_MODE_VAR}=1 is set. "
                "Use FixtureBrainAdapter for rig runs (Phase 14 D-14-06)."
            )
        self._model = model
        self._base_url = base_url.rstrip("/")
        self._timeout = timeout
        self._client = httpx.AsyncClient(
            base_url=self._base_url,
            timeout=httpx.Timeout(self._timeout),
        )

    async def generate_private_ballot(self, prompt: str) -> str | None:
        """Send eligible civic text only to an explicitly loopback model, once."""
        from noesis_brain.governance.configured_duties import BALLOT_SYSTEM
        return await self._generate_private_civic(prompt, BALLOT_SYSTEM)

    async def generate_private_cosponsor(self, prompt: str) -> str | None:
        from noesis_brain.governance.configured_polis import SYSTEM
        return await self._generate_private_civic(prompt, SYSTEM)

    async def generate_private_hearing(self, prompt: str) -> str | None:
        from noesis_brain.governance.configured_hearings import SYSTEM
        return await self._generate_private_civic(prompt, SYSTEM)

    async def generate_private_deck_draft(self, prompt: str) -> str | None:
        from noesis_brain.governance.configured_deck_draft import SYSTEM
        return await self._generate_private_civic(prompt, SYSTEM)

    async def generate_private_civic_evidence(self, prompt: str) -> str | None:
        from noesis_brain.configured_civic_evidence import SYSTEM
        return await self._generate_private_civic(prompt, SYSTEM)

    async def _generate_private_civic(self, prompt: str, system: str) -> str | None:
        from urllib.parse import urlsplit
        url = urlsplit(self._base_url)
        if (self._model.lower().removesuffix(":latest").endswith(("-cloud", ":cloud"))
                or url.scheme != "http" or url.hostname not in ("localhost", "127.0.0.1", "::1")
                or url.username is not None or url.password is not None
                or url.path not in ("", "/") or url.query or url.fragment):
            return None
        try:
            host = "[::1]" if url.hostname == "::1" else "127.0.0.1"
            port = url.port or 80
            async with httpx.AsyncClient(
                base_url=f"http://{host}:{port}", timeout=self._timeout,
                trust_env=False, follow_redirects=False,
            ) as client:
                # A local daemon may proxy a remotely hosted model or a renamed alias.
                # Inspect model metadata without sending proposal text first.
                show = await client.post("/api/show", json={"model": self._model})
                if show.status_code != 200:
                    return None
                metadata = show.json()
                if (not isinstance(metadata, dict)
                        or metadata.get("remote_model", "") != "" or metadata.get("remote_host", "") != ""
                        or not isinstance(metadata.get("model_info"), dict) or not metadata["model_info"]):
                    return None
                response = await client.post("/api/chat", json={
                    "model": self._model,
                    "messages": [{"role": "system", "content": system},
                                 {"role": "user", "content": prompt}],
                    "stream": False, "think": False, "format": "json",
                    "options": {"temperature": 0.2, "num_predict": 64},
                })
                if response.status_code != 200:
                    return None
                message = response.json().get("message", {})
                if not isinstance(message, dict) or message.get("tool_calls"):
                    return None
                content = message.get("content")
                return content if isinstance(content, str) else None
        except (httpx.HTTPError, OSError, ValueError, AttributeError):
            return None

    @property
    def provider_name(self) -> str:
        return "ollama"

    @property
    def supports_tools(self) -> bool:
        return True

    async def generate(
        self,
        prompt: str,
        options: GenerateOptions | None = None,
    ) -> LLMResponse:
        opts = options or GenerateOptions()
        start = time.monotonic()

        messages = []
        if opts.system_prompt:
            messages.append({"role": "system", "content": opts.system_prompt})
        messages.append({"role": "user", "content": prompt})

        payload: dict[str, Any] = {
            "model": self._model,
            "messages": messages,
            "stream": False,
            "options": {
                "temperature": opts.temperature,
                "num_predict": opts.max_tokens,
            },
        }
        if opts.stop_sequences:
            payload["options"]["stop"] = opts.stop_sequences
        # Reasoning models (qwen3, the default): thinking is OFF by default so the
        # final answer lands in `content`. Otherwise the hidden <think> block eats
        # the whole num_predict budget and `content` comes back EMPTY — which
        # silently no-ops EVERY capped call: decisions (empty→unparseable),
        # reflection (empty→no insight), and conversation (empty→the Nous goes
        # SILENT when spoken to). Verified against qwen3:4b. Callers that genuinely
        # want visible reasoning set options.think=True. json_mode additionally
        # constrains output to a JSON object (structured decisions).
        payload["think"] = opts.think if opts.think is not None else False
        # gpt-oss cannot switch reasoning off (it ignores think=false and spends the
        # whole budget reasoning); "low" is its floor. Verified against gpt-oss:20b.
        if payload["think"] is False and self._model.startswith("gpt-oss"):
            payload["think"] = "low"
        if opts.json_mode:
            payload["format"] = "json"

        try:
            resp = await self._client.post("/api/chat", json=payload)
            resp.raise_for_status()
        except httpx.HTTPError as e:
            raise LLMError("ollama", f"HTTP error: {e}") from e

        data = resp.json()
        elapsed = (time.monotonic() - start) * 1000

        text = data.get("message", {}).get("content", "")
        usage = {}
        if "prompt_eval_count" in data:
            usage["prompt_tokens"] = data["prompt_eval_count"]
        if "eval_count" in data:
            usage["completion_tokens"] = data["eval_count"]

        return LLMResponse(
            text=text,
            model=self._model,
            provider="ollama",
            usage=usage,
            latency_ms=elapsed,
        )

    @staticmethod
    def _to_ollama_messages(
        messages: list[dict[str, Any]], system_prompt: str | None
    ) -> list[dict[str, Any]]:
        """Translate the loop's Anthropic-style messages to Ollama /api/chat format.

        tool_use blocks → assistant message with tool_calls; tool_result blocks →
        role='tool' messages (Ollama's tool-result convention).
        """
        out: list[dict[str, Any]] = []
        if system_prompt:
            out.append({"role": "system", "content": system_prompt})
        for m in messages:
            role = m.get("role", "user")
            content = m.get("content", "")
            if isinstance(content, str):
                out.append({"role": role, "content": content})
                continue
            # block list (Anthropic content blocks)
            if role == "assistant":
                tcs = [
                    {"function": {"name": b["name"], "arguments": b.get("input", {})}}
                    for b in content
                    if b.get("type") == "tool_use"
                ]
                text = "".join(b.get("text", "") for b in content if b.get("type") == "text")
                out.append({"role": "assistant", "content": text, "tool_calls": tcs})
            else:
                for b in content:
                    if b.get("type") == "tool_result":
                        out.append({"role": "tool", "content": str(b.get("content", ""))})
                    elif b.get("type") == "text":
                        out.append({"role": "user", "content": b.get("text", "")})
        return out

    async def generate_with_tools(
        self,
        messages: list[dict[str, Any]],
        tools: list[ToolSpec],
        options: GenerateOptions | None = None,
    ) -> LLMResponse:
        opts = options or GenerateOptions()
        start = time.monotonic()
        payload: dict[str, Any] = {
            "model": self._model,
            "messages": self._to_ollama_messages(messages, opts.system_prompt),
            "tools": [
                {"type": "function", "function": {
                    "name": t.name, "description": t.description, "parameters": t.input_schema,
                }}
                for t in tools
            ],
            "stream": False,
            "options": {"temperature": opts.temperature, "num_predict": opts.max_tokens},
        }
        try:
            resp = await self._client.post("/api/chat", json=payload)
            if resp.status_code == 400 and "does not support tools" in resp.text:
                raise LLMError("ollama", NO_TOOLS)
            resp.raise_for_status()
        except httpx.HTTPError as e:
            raise LLMError("ollama", f"HTTP error: {e}") from e

        data = resp.json()
        elapsed = (time.monotonic() - start) * 1000
        msg = data.get("message", {})

        tool_calls: list[ToolCall] = []
        for i, c in enumerate(msg.get("tool_calls") or [], start=1):
            fn = c.get("function", {})
            args = fn.get("arguments", {})
            if isinstance(args, str):
                try:
                    args = json.loads(args or "{}")
                except json.JSONDecodeError:
                    args = {}
            tool_calls.append(ToolCall(id=f"call_{i}", name=fn.get("name", ""), input=args))

        usage = {}
        if "prompt_eval_count" in data:
            usage["prompt_tokens"] = data["prompt_eval_count"]
        if "eval_count" in data:
            usage["completion_tokens"] = data["eval_count"]

        return LLMResponse(
            text=msg.get("content", ""),
            model=self._model,
            provider="ollama",
            usage=usage,
            latency_ms=elapsed,
            tool_calls=tool_calls,
            stop_reason="tool_use" if tool_calls else "end_turn",
        )

    async def list_models(self) -> list[str]:
        try:
            resp = await self._client.get("/api/tags")
            resp.raise_for_status()
        except httpx.HTTPError as e:
            raise LLMError("ollama", f"Cannot list models: {e}") from e

        data = resp.json()
        return [m["name"] for m in data.get("models", [])]

    async def is_available(self) -> bool:
        try:
            resp = await self._client.get("/api/tags")
            return resp.status_code == 200
        except httpx.HTTPError:
            return False

    async def close(self) -> None:
        await self._client.aclose()
