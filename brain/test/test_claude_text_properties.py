"""Property test: the text of a Claude reply (P-CLAUDETEXT-01). Generated inputs only. The same ID
marks the Lean theorems in verification/lean/Verification/ClaudeText.lean and the Rust property
test brain-rs/server/tests/claude_text_properties.rs.

What runs for real: ClaudeAdapter.generate on messages the Anthropic SDK builds itself
(`construct_type`, as the client does from a 2xx body) from generated content blocks.

Seed: set PBT_SEED to repeat a run; it is printed in the test header either way.
Cases: PBT_CASES (default 1000).
"""
from __future__ import annotations

import asyncio
import os
import random
from types import SimpleNamespace

from anthropic._models import construct_type
from anthropic.types import Message
from hypothesis import HealthCheck, given, seed, settings
from hypothesis import strategies as st

from noesis_brain.llm.claude import ClaudeAdapter
from noesis_brain.llm.types import GenerateOptions

SEED = int(os.environ.get("PBT_SEED") or random.SystemRandom().randrange(2**32))
CASES = int(os.environ.get("PBT_CASES") or 1000)
SETTINGS = settings(max_examples=CASES, deadline=None, suppress_health_check=[HealthCheck.too_slow])
print(f"[test_claude_text_properties] PBT_SEED={SEED} PBT_CASES={CASES}")

_words = st.text(max_size=12)
TEXT = st.builds(lambda t: {"type": "text", "text": t}, _words)
OTHER = st.one_of(
    st.builds(lambda t: {"type": "thinking", "thinking": t, "signature": "s"}, _words),
    st.just({"type": "redacted_thinking", "data": "d"}),
    st.builds(lambda n: {"type": "tool_use", "id": "toolu_1", "name": n or "t", "input": {}}, _words),
    st.just({"type": "server_tool_use", "id": "srvtoolu_1", "name": "web_search", "input": {}}),
    st.builds(lambda t: {"type": "weird", "text": t}, _words),  # a type this SDK does not know
)


def _read(blocks: list[dict]) -> str:
    message = construct_type(type_=Message, value={"content": blocks, "usage": {"input_tokens": 1, "output_tokens": 1}})
    adapter = ClaudeAdapter(model="claude-sonnet-5-5", api_key="test")

    async def create(**_):
        return message

    adapter._client = SimpleNamespace(messages=SimpleNamespace(create=create))  # type: ignore[assignment]
    return asyncio.run(adapter.generate("x", GenerateOptions(max_tokens=8))).text


@seed(SEED)
@SETTINGS
@given(st.lists(st.one_of(TEXT, OTHER), max_size=8))
def test_p_claudetext_01_every_text_block_in_order_nothing_else(blocks: list[dict]) -> None:
    """P-CLAUDETEXT-01: the reply's text is every text block's text, joined in order; a thinking,
    tool or unknown block adds nothing and never makes the read fail."""
    assert _read(blocks) == "".join(b["text"] for b in blocks if b["type"] == "text")


@seed(SEED + 1)
@SETTINGS
@given(st.lists(TEXT, max_size=5), st.lists(OTHER, min_size=1, max_size=4), st.data())
def test_p_claudetext_01_thinking_first_changes_nothing(texts: list[dict], others: list[dict], data) -> None:
    """P-CLAUDETEXT-01: blocks that are not text, put anywhere (first, as a model that thinks first
    does), leave the text exactly as the text blocks alone give it."""
    mixed = list(texts)
    for o in others:
        mixed.insert(data.draw(st.integers(0, len(mixed))), o)
    assert _read(mixed) == _read(texts) == "".join(t["text"] for t in texts)
