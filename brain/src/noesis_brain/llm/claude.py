"""Claude adapter — Anthropic cloud API."""

from __future__ import annotations

import os
import time
from typing import TYPE_CHECKING, Any

from noesis_brain.llm.base import LLMAdapter, LLMError
from noesis_brain.llm.types import GenerateOptions, LLMResponse, ToolCall, ToolSpec

if TYPE_CHECKING:
    import anthropic

_FIXTURE_MODE_VAR = "NOESIS_FIXTURE_MODE"

# Blocks that come before the answer when the model thinks first. They hold no reply.
_THINKING = ("thinking", "redacted_thinking")


def _reply_text(content: Any) -> Any:
    """The reply's text: the first block after any leading thinking blocks.

    A model that thinks first sends ``thinking`` blocks before the ``text`` block; reading
    ``content[0].text`` then failed the request (500). Only thinking is skipped: any other
    shape is read as before.
    """
    if not content:
        return ""
    if isinstance(content, list):
        i = 0
        while i < len(content) and getattr(content[i], "type", None) in _THINKING:
            i += 1
        if i == len(content):
            return ""
        return content[i].text
    return content[0].text


def rejects_temperature(error: Exception) -> bool:
    """Does this API error say the model does not take `temperature` (P-CLAUDETEMP-01)?
    Newer Claude models answer 400 "`temperature` is deprecated for this model"."""
    status = getattr(error, "status_code", None)
    return status == 400 and "temperature" in str(error).lower()


class ClaudeAdapter(LLMAdapter):
    """Adapter for Anthropic Claude API."""

    def __init__(
        self,
        model: str = "claude-sonnet-4-6",
        api_key: str | None = None,
    ) -> None:
        if os.environ.get(_FIXTURE_MODE_VAR) == "1":
            raise RuntimeError(
                f"ClaudeAdapter: network LLM calls forbidden — {_FIXTURE_MODE_VAR}=1 is set. "
                "Use FixtureBrainAdapter for rig runs (Phase 14 D-14-06)."
            )
        self._model = model
        self._api_key = api_key or os.environ.get("ANTHROPIC_API_KEY", "")
        if not self._api_key:
            raise LLMError("claude", "No API key: set ANTHROPIC_API_KEY or pass api_key")
        self._client: "anthropic.AsyncAnthropic | None" = None
        # Set once the model has refused `temperature`; from then on it is not sent.
        self._omit_temperature = False

    def _get_client(self) -> "anthropic.AsyncAnthropic":
        if self._client is None:
            import anthropic

            self._client = anthropic.AsyncAnthropic(api_key=self._api_key)
        return self._client

    async def _create(self, client: "anthropic.AsyncAnthropic", kwargs: dict[str, Any]) -> Any:
        """messages.create, without `temperature` for a model that refuses it: the first such
        refusal is retried once without it and remembered (P-CLAUDETEMP-01)."""
        if self._omit_temperature:
            kwargs = {k: v for k, v in kwargs.items() if k != "temperature"}
        try:
            return await client.messages.create(**kwargs)
        except Exception as e:
            if "temperature" not in kwargs or not rejects_temperature(e):
                raise LLMError("claude", f"API error: {e}") from e
        self._omit_temperature = True
        try:
            return await client.messages.create(**{k: v for k, v in kwargs.items() if k != "temperature"})
        except Exception as e:
            raise LLMError("claude", f"API error: {e}") from e

    @property
    def provider_name(self) -> str:
        return "claude"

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
        client = self._get_client()

        kwargs: dict = {
            "model": self._model,
            "max_tokens": opts.max_tokens,
            "temperature": opts.temperature,
            "messages": [{"role": "user", "content": prompt}],
        }
        if opts.system_prompt:
            kwargs["system"] = opts.system_prompt
        if opts.stop_sequences:
            kwargs["stop_sequences"] = opts.stop_sequences

        response = await self._create(client, kwargs)

        elapsed = (time.monotonic() - start) * 1000
        text = _reply_text(response.content)
        usage = {}
        if response.usage:
            usage["prompt_tokens"] = response.usage.input_tokens
            usage["completion_tokens"] = response.usage.output_tokens

        return LLMResponse(
            text=text,
            model=self._model,
            provider="claude",
            usage=usage,
            latency_ms=elapsed,
        )

    async def generate_with_tools(
        self,
        messages: list[dict],
        tools: list[ToolSpec],
        options: GenerateOptions | None = None,
    ) -> LLMResponse:
        opts = options or GenerateOptions()
        start = time.monotonic()
        client = self._get_client()

        kwargs: dict = {
            "model": self._model,
            "max_tokens": opts.max_tokens,
            "temperature": opts.temperature,
            "messages": messages,
            "tools": [t.to_anthropic() for t in tools],
        }
        if opts.system_prompt:
            kwargs["system"] = opts.system_prompt

        response = await self._create(client, kwargs)

        elapsed = (time.monotonic() - start) * 1000
        text_parts: list[str] = []
        tool_calls: list[ToolCall] = []
        for block in response.content or []:
            if getattr(block, "type", None) == "tool_use":
                tool_calls.append(ToolCall(id=block.id, name=block.name, input=block.input))
            elif getattr(block, "type", None) == "text":
                text_parts.append(block.text)

        usage = {}
        if response.usage:
            usage["prompt_tokens"] = response.usage.input_tokens
            usage["completion_tokens"] = response.usage.output_tokens

        return LLMResponse(
            text="".join(text_parts),
            model=self._model,
            provider="claude",
            usage=usage,
            latency_ms=elapsed,
            tool_calls=tool_calls,
            stop_reason=getattr(response, "stop_reason", None),
        )

    async def list_models(self) -> list[str]:
        return [
            "claude-opus-4-6",
            "claude-sonnet-4-6",
            "claude-haiku-4-5-20251001",
        ]

    async def is_available(self) -> bool:
        try:
            client = self._get_client()
            # Quick health check with minimal tokens
            await client.messages.create(
                model=self._model,
                max_tokens=1,
                messages=[{"role": "user", "content": "hi"}],
            )
            return True
        except Exception:
            return False

    async def close(self) -> None:
        if self._client:
            await self._client.close()
            self._client = None
