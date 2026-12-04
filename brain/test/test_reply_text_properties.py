"""P-CHATCTL-05 on the Python Claude client: whatever thinking blocks a model sends before its
answer, reading the reply gives the answer's text (or "" when it sent only thinking), never a
crash. Before 2026-12-03 a thinking block first failed every chat with 500.

Seed: PBT_SEED (printed). Cases: PBT_CASES (default 1000).
"""
from __future__ import annotations

import os
import random
from types import SimpleNamespace

from hypothesis import HealthCheck, given, seed, settings
from hypothesis import strategies as st

from noesis_brain.llm.claude import _reply_text

SEED = int(os.environ.get("PBT_SEED") or random.SystemRandom().randrange(2**32))
CASES = int(os.environ.get("PBT_CASES") or 1000)
print(f"[P-CHATCTL-05] PBT_SEED={SEED} PBT_CASES={CASES}")

TEXT = st.text(max_size=80)
THINKING = st.one_of(
    TEXT.map(lambda t: SimpleNamespace(type="thinking", thinking=t, signature="s")),
    TEXT.map(lambda d: SimpleNamespace(type="redacted_thinking", data=d)),
    # A thinking block that also carries `text`: still thinking, still skipped.
    TEXT.map(lambda t: SimpleNamespace(type="thinking", text=t)),
)


@seed(SEED)
@settings(max_examples=CASES, deadline=None, suppress_health_check=list(HealthCheck))
@given(leading=st.lists(THINKING, max_size=5), answer=st.none() | TEXT)
def test_p_chatctl_05_thinking_never_breaks_the_reply(leading, answer):
    content = list(leading)
    if answer is not None:
        content.append(SimpleNamespace(type="text", text=answer))
    assert _reply_text(content) == (answer if answer is not None else "")


def test_a_thinking_model_reply_is_read():
    """Regression for the chat 500 seen in the Nous app on 2026-12-03."""
    content = [SimpleNamespace(type="thinking", thinking="hm", signature="s"), SimpleNamespace(type="text", text="Hello.")]
    assert _reply_text(content) == "Hello."
