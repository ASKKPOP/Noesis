"""P-CONNSET-01 on the real BrainHandler.local_chat, my_settings_set and my_connectors, over generated
``NOUS_HOME/mcp.json`` files: connector_on / connector_off asks only for a connector the owner set up that
is in the other state; the owner's "Yes, change it" shows that change once; the Brain never writes
mcp.json; my_connectors marks "off" exactly the switched-off ones.

Same rules as verification/tla/ConnectorSwitch.tla, verification/lean/Verification/ConnectorSwitch.lean
and brain-rs/server/tests/connector_switch_properties.rs. Seed PBT_SEED; cases PBT_CASES (1000).
"""
from __future__ import annotations

import asyncio
import json
import os
import random
import tempfile
from pathlib import Path

from hypothesis import HealthCheck, given, seed, settings
from hypothesis import strategies as st

from test.peer_inbox_support import make_handler
from test.test_chat_setting_properties import YES, _Model

SEED = int(os.environ.get("PBT_SEED") or random.SystemRandom().randrange(2**32))
CASES = int(os.environ.get("PBT_CASES") or 1000)
SETTINGS = settings(max_examples=CASES, deadline=None, suppress_health_check=list(HealthCheck))
print(f"[test_connector_switch_properties] PBT_SEED={SEED} PBT_CASES={CASES}")

ABSENT = object()
NAMES = ["github", "slack", "g-2"]
_entry = st.one_of(
    st.none(),  # no such connector
    st.tuples(st.sampled_from(["uvx", "uvx", " "]), st.sampled_from([ABSENT, ABSENT, True, True, False, "no", 0, None])),
)
_file = st.fixed_dictionaries({n: _entry for n in NAMES})
_call = st.tuples(st.sampled_from(["connector_on", "connector_off"]), st.sampled_from(NAMES + ["other", "", None, 1, ["slack"]]))

APPLIED = [0]


def _doc(entries: dict) -> dict:
    servers = {}
    for name, e in entries.items():
        if e is None:
            continue
        command, disabled = e
        servers[name] = {"command": command, **({} if disabled is ABSENT else {"disabled": disabled})}
    return {"mcpServers": servers}


def _states(entries: dict) -> dict[str, bool]:
    """name -> switched off, for the connectors that count."""
    return {n: e[1] is not ABSENT and e[1] is not False for n, e in entries.items() if e is not None and e[0].strip()}


@seed(SEED)
@SETTINGS
@given(_file, st.lists(_call, min_size=1, max_size=4))
def test_p_connset_01_only_a_set_up_connector_to_its_other_state(entries: dict, calls: list) -> None:
    states = _states(entries)
    with tempfile.TemporaryDirectory() as home:
        path = Path(home) / "mcp.json"
        path.write_text(json.dumps(_doc(entries)), encoding="utf-8")
        before = path.read_bytes()
        h = make_handler("did:noesis:nous:june")
        h._nous_home = home
        model = _Model()
        h.llm = model
        for setting, value in calls:
            events: list[dict] = []
            model.calls = [("my_settings_set", {"setting": setting, "value": value})]
            reply = asyncio.run(h.local_chat("change it", [], on_event=events.append))
            on = setting == "connector_on"
            allowed = isinstance(value, str) and states.get(value) is on  # off now to turn on, and back
            asks = [e for e in events if e["type"] == "ask"]
            assert h._pending_setting == ((setting, value) if allowed else None)
            assert len(asks) == int(allowed)
            if allowed:
                assert reply == f"Turn {'on' if on else 'off'} the connector {value}? Your Brain restarts to apply it."
                events.clear()
                model.asked = 0
                reply = asyncio.run(h.local_chat(YES, [], on_event=events.append))
                assert events == [{"type": "setting", "setting": setting, "value": value}] and model.asked == 0
                assert reply == f"I asked the app to turn {'on' if on else 'off'} the connector {value}."
                APPLIED[0] += 1
        events = []
        model.calls = [("my_connectors", {})]
        asyncio.run(h.local_chat("which connectors?", [], on_event=events.append))
        shown = next(e for e in events if e["type"] == "tool_end")
        listed = json.loads(shown.get("output") or "[]")
        assert listed == [{"name": n, "running": False, **({"off": True} if off else {})} for n, off in sorted(states.items())]
        assert path.read_bytes() == before


def test_p_connset_01_the_runs_above_reached_the_applying_turn() -> None:
    assert APPLIED[0] > 0
