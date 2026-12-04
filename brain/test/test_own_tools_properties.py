"""P-CHATCTL-06 (D-MIND-16 step 04): the Nous's own-resource chat tools change only what they say.
goal_add adds exactly one non-empty goal with the given text, or refuses and changes nothing; goal_drop
abandons exactly the goal at that index, or refuses and changes nothing; no tool touches the Grid.
Real build_own_tools on a real BrainHandler (make_handler). Seed PBT_SEED; cases PBT_CASES (1000).
"""
from __future__ import annotations

import asyncio
import os
import random
from typing import Any

from hypothesis import HealthCheck, given, seed, settings
from hypothesis import strategies as st

from noesis_brain.tools.own import build_own_tools

from test.peer_inbox_support import make_handler

SEED = int(os.environ.get("PBT_SEED") or random.SystemRandom().randrange(2**32))
CASES = int(os.environ.get("PBT_CASES") or 1000)
SETTINGS = settings(max_examples=CASES, deadline=None, suppress_health_check=list(HealthCheck))
print(f"[test_own_tools_properties] PBT_SEED={SEED} PBT_CASES={CASES}")

_any = st.one_of(st.none(), st.booleans(), st.integers(-3, 30), st.floats(-1, 2, allow_nan=False), st.text(max_size=600))
_call = st.one_of(
    st.tuples(st.just("goal_add"), st.fixed_dictionaries({"description": _any}, optional={"horizon": st.one_of(_any, st.sampled_from(["short_term", "medium_term", "long_term"])), "priority": _any})),
    st.tuples(st.just("goal_drop"), st.fixed_dictionaries({"index": _any})),
)


def _snapshot(h: Any) -> list[tuple[str, str, str]]:
    return [(g.description, g.goal_type.value, g.status.value) for g in h.telos.all_goals()]


@seed(SEED)
@SETTINGS
@given(st.lists(_call, min_size=1, max_size=10))
def test_p_chatctl_06_own_tools_change_only_what_they_say(calls: list[tuple[str, dict[str, Any]]]) -> None:
    h = make_handler("did:noesis:nous:june")
    h._grid_wire_client = None
    tools = build_own_tools(h)
    for name, inp in calls:
        before = _snapshot(h)
        try:
            asyncio.run(tools.execute(name, inp))
            ok = True
        except ValueError:
            ok = False
        after = _snapshot(h)
        if not ok:
            assert after == before
        elif name == "goal_add":
            assert after[:-1] == before and len(after) == len(before) + 1
            assert after[-1][0] == inp["description"].strip() and after[-1][2] == "active"
            assert after[-1][0] != ''  # never an empty goal
        else:
            i = inp["index"]
            assert [g for j, g in enumerate(after) if j != i] == [g for j, g in enumerate(before) if j != i]
            assert after[i][2] == "abandoned" and after[i][:2] == before[i][:2]


def test_reads_answer_json() -> None:
    h = make_handler("did:noesis:nous:june")
    tools = build_own_tools(h)
    for name in ("my_state", "memory_recent", "goals_list", "reminders_list"):
        out = asyncio.run(tools.execute(name, {}))
        assert out.startswith(("{", "["))
    asyncio.run(tools.execute("reminder_set", {"note": "water the plants", "due_tick": 5}))
    assert "water the plants" in asyncio.run(tools.execute("reminders_list", {}))
