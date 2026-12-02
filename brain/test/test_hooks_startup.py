"""Hooks wired into the Brain (P-HOOKS-01 at start-up; events from the handler).

What runs for real: BrainApp.start/stop, BrainHandler (own_tick, local_chat, reminders, task outcomes)
and the hook engine with real shell commands writing into a temporary NOUS_HOME.
"""
from __future__ import annotations

import asyncio
import json
from pathlib import Path
from typing import Any
from unittest.mock import AsyncMock, MagicMock

import pytest

from noesis_brain.__main__ import BrainApp
from noesis_brain.llm.types import LLMResponse

from test.peer_inbox_support import make_handler

SOPHIA_HOME = Path(__file__).parent.parent / "data" / "nous" / "sophia"


def _app(handler: Any) -> BrainApp:
    rpc = MagicMock()
    rpc.start = AsyncMock()
    rpc.stop = AsyncMock()
    return BrainApp(handler=handler, rpc=rpc, nous_name="sophia")


def _log_hooks(home: Path, events: list[str]) -> None:
    (home / "hooks.json").write_text(json.dumps({"hooks": {
        e: [{"hooks": [{"type": "command", "command": f"cat >> {e}.log; echo >> {e}.log"}]}] for e in events}}))


def test_no_nous_home_no_hooks(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("NOUS_HOME", raising=False)
    monkeypatch.delenv("BRAIN_OWN_CLOCK", raising=False)
    h = make_handler("did:noesis:nous:sophia")
    app = _app(h)

    async def go() -> None:
        await app.start()
        await app.stop()

    asyncio.run(go())
    assert h._hooks is None


def test_events_reach_hooks(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    _log_hooks(tmp_path, ["BrainStart", "Tick", "ChatReceived", "ReminderFired", "TaskCompleted"])
    monkeypatch.setenv("NOUS_HOME", str(tmp_path))
    monkeypatch.delenv("BRAIN_OWN_CLOCK", raising=False)
    h = make_handler("did:noesis:nous:sophia")
    h.llm.generate = AsyncMock(return_value=LLMResponse(text="hello", model="m", provider="mock", usage={}))
    app = _app(h)

    async def go() -> None:
        await app.start()
        assert h.use_own_clock()
        await h.own_tick({"tick": 3, "epoch": 0})
        await h._hooks.drain()  # one run per hook at a time: let tick 3's finish before tick 4
        await h.local_chat("remind me", [])
        h.schedule_reminder({"note": "water the plants", "due_tick": 4})
        await h.own_tick({"tick": 4, "epoch": 0})
        goal = h.telos.top_priority(1)[0]
        h._goal_ledger.add_tasks(goal.description, ["read"], tick=4)
        h.record_task_outcome(h._goal_ledger.next_task(goal.description), success=True, tick=5)
        await h._hooks.drain()
        await app.stop()

    asyncio.run(go())
    read = {e: (tmp_path / f"{e}.log").read_text() for e in
            ["BrainStart", "Tick", "ChatReceived", "ReminderFired", "TaskCompleted"]}
    assert '"event": "BrainStart"' in read["BrainStart"]
    ticks = [json.loads(line)["tick"] for line in read["Tick"].splitlines() if line.strip()]
    assert ticks == [3, 4]
    assert '"message": "remind me"' in read["ChatReceived"]
    assert '"note": "water the plants"' in read["ReminderFired"]
    assert '"task": "read"' in read["TaskCompleted"]


def test_sophia_home_is_valid() -> None:
    """The home Sophia ships with loads (no hook silently dropped)."""
    from noesis_brain.hooks.config import load_hooks, parse_hooks

    doc = json.loads((SOPHIA_HOME / "hooks.json").read_text())
    assert load_hooks(SOPHIA_HOME) == parse_hooks(doc)
    assert not load_hooks(SOPHIA_HOME).empty


def test_stop_kills_running_hooks(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    """P-HOOKS-05: stopping the Brain kills every hook command still running and leaves nothing behind."""
    marker = tmp_path / "survived"
    (tmp_path / "hooks.json").write_text(json.dumps({"hooks": {"BrainStart": [{"hooks": [
        {"type": "command", "command": f"sleep 2; touch {marker}", "timeout": 60}]}]}}))
    monkeypatch.setenv("NOUS_HOME", str(tmp_path))
    monkeypatch.delenv("BRAIN_OWN_CLOCK", raising=False)
    h = make_handler("did:noesis:nous:sophia")
    app = _app(h)

    async def go() -> None:
        await app.start()
        await asyncio.sleep(0.3)  # the command is running
        assert h._hooks.running
        t0 = asyncio.get_running_loop().time()
        await app.stop()
        assert asyncio.get_running_loop().time() - t0 < 1.5
        assert not h._hooks.running

    asyncio.run(go())
    import time as _t
    _t.sleep(2.5)
    assert not marker.exists()
