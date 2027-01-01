"""ToolRunner — drives the Anthropic tool loop over a ToolRegistry.

The trace stores only a sha256 digest of each tool's output, never the raw
output: raw tool output is free text/content that must not cross the Grid audit
boundary (FORBIDDEN_KEY_PATTERN). Raw output is fed back to the model in-memory
only, mirroring the Whisper plaintext-stays-local discipline.
"""
from __future__ import annotations

import hashlib
import re
from dataclasses import dataclass, field, replace
from typing import Any, Awaitable, Callable, Protocol

from noesis_brain.llm.base import LLMAdapter
from noesis_brain.llm.types import GenerateOptions, ToolSpec
from noesis_brain.skills.types import REASONING_MARKER


def visible_answer(text: str) -> str:
    """Keep only the answer after the last closing marker, never an unfinished span."""
    answer = re.split(r"</\s*(?ai:think|thinking|analysis|reasoning)\s*>", text)[-1]
    return "" if REASONING_MARKER.search(answer) else answer.strip()


class ToolRegistryLike(Protocol):
    """Common structural interface satisfied by ToolRegistry, Stacked, and ToolSets."""

    def specs(self) -> list[ToolSpec]: ...
    def has(self, name: str) -> bool: ...
    async def execute(self, name: str, tool_input: dict[str, Any]) -> str: ...


@dataclass(frozen=True)
class ToolTrace:
    """One executed tool call — auditable (digest only, no raw output)."""

    tool_name: str
    input: dict[str, Any]
    output_sha256: str
    is_error: bool = False


@dataclass
class RunResult:
    final_text: str
    trace: list[ToolTrace] = field(default_factory=list)
    truncated: bool = False
    #: Ended early because ``should_stop`` said so (D-MIND-16: Stop, or a question to the owner).
    stopped: bool = False

#: How much of a tool's output a ``tool_end`` event shows.
EVENT_OUTPUT_MAX = 300


class ToolRunner:
    """Runs an LLM tool-use conversation to completion."""

    def __init__(
        self,
        adapter: LLMAdapter,
        registry: ToolRegistryLike,
        max_iterations: int = 8,
        *,
        pre_tool: "Callable[[str, dict[str, Any]], Awaitable[str | None]] | None" = None,
        post_tool: "Callable[[str, dict[str, Any], str, bool], None] | None" = None,
        on_event: "Callable[[dict[str, Any]], None] | None" = None,
        should_stop: "Callable[[], bool] | None" = None,
        on_call: "Callable[[ToolTrace], None] | None" = None,
        qwen_chat_tokens: int | None = None,
        skill_write: bool = False,
    ) -> None:
        self._adapter = adapter
        self._registry = registry
        self._max_iterations = max_iterations
        # Hooks (noesis_brain/hooks): a reason from pre_tool blocks the call; post_tool sees each result.
        self._pre_tool = pre_tool
        self._post_tool = post_tool
        # D-MIND-16 working messages: what happens, as it happens (none by default), and a way to
        # end after the current tool (Stop, or a question put to the owner).
        self._on_event = on_event
        self._should_stop = should_stop
        # Each call as it ends, before anything else runs (the chat's journal).
        self._on_call = on_call
        self._qwen_chat_tokens = qwen_chat_tokens
        self._skill_write = skill_write

    def _emit(self, event: dict[str, Any]) -> None:
        if self._on_event is not None:
            self._on_event(event)

    def _stopping(self) -> bool:
        return self._should_stop is not None and self._should_stop()

    async def run(self, *, system: str, user: str) -> RunResult:
        messages: list[dict[str, Any]] = [{"role": "user", "content": user}]
        opts = GenerateOptions(system_prompt=system, purpose="tool_loop")
        trace: list[ToolTrace] = []

        if self._qwen_chat_tokens is not None:
            opts = replace(opts, max_tokens=self._qwen_chat_tokens)
        for turn in range(self._max_iterations):
            specs = self._registry.specs()
            resp = await self._adapter.generate_with_tools(messages, specs, opts)
            text = resp.text
            if self._qwen_chat_tokens is not None:
                # P-CHATREL-01. Only repeat inference before any tool ran.
                if turn == 0 and not resp.tool_calls and (
                    self._skill_write or (isinstance(text, str) and not visible_answer(text))
                ):
                    if self._stopping():
                        return RunResult(final_text="", trace=trace, truncated=True, stopped=True)
                    if self._skill_write:
                        opts = replace(opts, system_prompt=system + (
                            "\nNo skill tool ran. Use my_skill_learn for the requested change if valid. "
                            "Never claim a write without a successful tool result."
                        ))
                    resp = await self._adapter.generate_with_tools(messages, specs, opts)
                    text = resp.text
                if isinstance(text, str):
                    text = "" if self._skill_write and resp.tool_calls else visible_answer(text)
            if resp.stop_reason != "tool_use":
                return RunResult(final_text=text, trace=trace, truncated=False)
            if self._stopping():  # stopped while the model was thinking: no new tool starts
                return RunResult(final_text="", trace=trace, truncated=True, stopped=True)
            if isinstance(text, str) and text.strip():
                self._emit({"type": "say", "text": text.strip()})

            # Keep rejected skill content out of the next prompt, hooks, stream and journal.
            calls = [
                replace(c, input={}) if c.name == "my_skill_learn" and isinstance(c.input, dict)
                and any(isinstance(v, str) and REASONING_MARKER.search(v) for v in c.input.values())
                else c for c in resp.tool_calls
            ]

            # Echo the assistant's tool-use turn back into the conversation.
            messages.append(
                {
                    "role": "assistant",
                    "content": [
                        {"type": "tool_use", "id": c.id, "name": c.name, "input": c.input}
                        for c in calls
                    ],
                }
            )
            tool_results = []
            for call in calls:
                if self._stopping():  # checked before every tool start (P-CHATCTL-04)
                    return RunResult(final_text="", trace=trace, truncated=True, stopped=True)
                self._emit({"type": "tool_start", "tool": call.name, "input": call.input})
                if call.name == "my_skill_learn" and call.input == {}:
                    blocked: str | None = "Supply skill fields containing only the final procedure or observation."
                else:
                    blocked = await self._pre_tool(call.name, call.input) if self._pre_tool else None
                if blocked is not None:
                    output, is_error = f"blocked: {blocked}", True
                else:
                    try:
                        output = await self._registry.execute(call.name, call.input)
                        is_error = False
                    except Exception as e:  # tool failures are reported, not fatal
                        output = f"tool error: {e}"
                        is_error = True
                    if self._post_tool:
                        self._post_tool(call.name, call.input, output, is_error)
                self._emit({"type": "tool_end", "tool": call.name, "error": is_error, "output": output[:EVENT_OUTPUT_MAX]})
                trace.append(
                    ToolTrace(
                        tool_name=call.name,
                        input=call.input,
                        output_sha256=hashlib.sha256(output.encode("utf-8")).hexdigest(),
                        is_error=is_error,
                    )
                )
                if self._on_call is not None:
                    self._on_call(trace[-1])
                tool_results.append(
                    {
                        "type": "tool_result",
                        "tool_use_id": call.id,
                        "content": output,
                        "is_error": is_error,
                    }
                )
                if self._stopping():  # Stop, or a question to the owner: no further tool starts
                    return RunResult(final_text="", trace=trace, truncated=True, stopped=True)
            messages.append({"role": "user", "content": tool_results})
            if self._stopping():
                return RunResult(final_text="", trace=trace, truncated=True, stopped=True)

        return RunResult(final_text="", trace=trace, truncated=True)
