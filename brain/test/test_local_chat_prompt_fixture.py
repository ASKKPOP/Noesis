"""P-CHATCTX-04: the system prompt the Brain's local chat sends, for the bundled Nous configurations.

The Mac app's Chat panel counts this prompt from the Rust core's (apps/nous-mac ChatContextTests
compares the two). These fixtures are that prompt as the Python Brain builds it — no body state,
as `BrainHandler.local_chat` calls `build_system_prompt` — so a change to the prompt fails here
until the fixture is rewritten, and then fails the app's test until the app matches.
"""

from __future__ import annotations

from pathlib import Path

import pytest
import yaml

from noesis_brain.prompts.system import build_system_prompt
from noesis_brain.psyche.loader import load_psyche
from noesis_brain.telos.manager import TelosManager
from noesis_brain.telos.types import GoalType
from noesis_brain.thymos.tracker import ThymosTracker

BRAIN = Path(__file__).resolve().parents[1]


def _telos(config: dict) -> TelosManager:
    # As __main__.create_brain_app builds it.
    t = TelosManager()
    tc = config.get("telos", {})
    for d in tc.get("short_term", []):
        t.add_goal(d, GoalType.SHORT_TERM, priority=0.8)
    for d in tc.get("medium_term", []):
        t.add_goal(d, GoalType.MEDIUM_TERM, priority=0.5)
    for d in tc.get("long_term", []):
        t.add_goal(d, GoalType.LONG_TERM, priority=0.3)
    if tc.get("earn_money", True):
        t.seed_economic_goal()
    return t


@pytest.mark.parametrize("name", ["sophia", "hermes", "themis"])
def test_local_chat_prompt_fixture(name: str) -> None:
    config = yaml.safe_load((BRAIN / "data" / "nous" / f"{name}.yaml").read_text())
    prompt = build_system_prompt(
        load_psyche(data=config), ThymosTracker(config=config.get("thymos", {})).mood, _telos(config),
        grid_name="genesis", location="Agora Central",
    )
    assert prompt == (BRAIN / "test" / "fixtures" / f"local-chat-prompt-{name}.txt").read_text()
