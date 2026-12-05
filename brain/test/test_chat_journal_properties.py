"""P-CHATJRNL-01..03 on the real BrainHandler.local_chat, ToolRunner and journal, over generated
sequences of chat turns sharing one data folder. Each turn is on /local/chat or the stream, off a Grid
or on one with a catalog; each round the model calls any mix of own tools, catalog tools, names nobody
offers and ask_owner, with generated inputs (unicode, quotes, floats, nesting); a hook may block a
call; the model may fail after tools ran; and on a stream any line's write may fail (a folder stands
where the file belongs while that line is written).

- P-CHATJRNL-01: each call that ran adds exactly one line, in order, with its tick, name, input, the SHA-256 of
  its output and whether it failed; every earlier line is on disk when the next tool starts.
- P-CHATJRNL-02: a turn that ran no tool writes nothing; a line holds those seven keys and no output.
- P-CHATJRNL-03: a failed write changes nothing else: the same answer, actions and events as a twin Nous whose
  journal works, and the later lines are written.

Same rules as verification/tla/ChatJournal.tla and verification/lean/Verification/ChatJournal.lean.
Model, Grid client, clock of the Grid are stand-ins (I/O only). Seed PBT_SEED; cases PBT_CASES (1000).
"""
from __future__ import annotations

import asyncio
import copy
import hashlib
import json
import os
import random
import re
import shutil
import tempfile
from datetime import datetime
from pathlib import Path
from typing import Any

from hypothesis import HealthCheck, given, seed, settings
from hypothesis import strategies as st

from noesis_brain.llm.base import LLMError
from noesis_brain.llm.types import LLMResponse, ToolCall
from noesis_brain.tools.journal import JOURNAL_FILE

from test.peer_inbox_support import make_handler
from test.test_grid_relay_properties import CATALOG, _Client, _Wire

SEED = int(os.environ.get("PBT_SEED") or random.SystemRandom().randrange(2**32))
CASES = int(os.environ.get("PBT_CASES") or 1000)
SETTINGS = settings(max_examples=CASES, deadline=None, suppress_health_check=list(HealthCheck))
print(f"[test_chat_journal_properties] PBT_SEED={SEED} PBT_CASES={CASES}")

OWN = ["my_state", "memory_recent", "goals_list", "goal_add", "goal_drop", "reminder_set", "reminders_list"]
GRID = [t["name"] for t in CATALOG["tools"]]

_json = st.recursive(
    st.one_of(st.none(), st.booleans(), st.integers(-10**6, 10**6), st.floats(allow_nan=False), st.text(max_size=12)),
    lambda c: st.one_of(st.lists(c, max_size=3), st.dictionaries(st.text(max_size=6), c, max_size=3)),
    max_leaves=6,
)
_input = st.dictionaries(st.sampled_from(["limit", "description", "index", "note", "due_tick", "dueId", "text", "x☃"]), _json, max_size=3)
_call = st.one_of(
    st.tuples(st.one_of(st.sampled_from(OWN), st.sampled_from(GRID), st.sampled_from(["rm_rf", ""])), _input),
    st.just(("ask_owner", {"question": "Which?", "choices": ["a", "b"]})),
)
_round = st.one_of(st.just("final"), st.just("down"), st.lists(_call, min_size=1, max_size=3))


@st.composite
def _turn(draw: Any) -> dict[str, Any]:
    return {
        "rounds": draw(st.lists(_round, min_size=1, max_size=4)),
        "streamed": draw(st.booleans()),
        "grid": draw(st.booleans()),
        "tick": draw(st.integers(-1, 10**6)),
        "blocked": draw(st.sets(st.sampled_from(OWN), max_size=2)),
        # which calls (by their number in the turn) cannot be written; used on a stream only
        "fail": draw(st.sets(st.integers(0, 11), max_size=4)),
    }


class _Model:
    supports_tools = True

    def __init__(self, rounds: list[Any]) -> None:
        self.rounds, self.n = rounds, 0

    async def generate_with_tools(self, messages: list[dict], tools: list[Any], opts: Any) -> LLMResponse:
        r = self.rounds[min(self.n, len(self.rounds) - 1)]
        self.n += 1
        if r == "down":
            raise LLMError("mock", "down")
        if r == "final":
            return LLMResponse(text="ok", model="m", provider="mock", usage={}, stop_reason="end_turn")
        return LLMResponse(text="", model="m", provider="mock", usage={}, stop_reason="tool_use",
                           tool_calls=[ToolCall(id=f"c{i}", name=n, input=copy.deepcopy(a)) for i, (n, a) in enumerate(r)])


class _Hooks:
    """Blocks the named tools; sees every result (the real Brain's pre/post hook seam)."""

    def __init__(self, blocked: set[str]) -> None:
        self.blocked = blocked
        self.outputs: list[str] = []

    def fire(self, *a: Any) -> None:
        pass

    async def pre_tool(self, name: str, tool_input: dict, tick: int) -> str | None:
        return "no" if name in self.blocked else None

    def post_tool(self, *a: Any) -> None:
        pass


def _lines(path: Path) -> list[str]:
    return path.read_text("ascii").splitlines() if path.is_file() else []


def _run(h: Any, turn: dict[str, Any], folder: Path, inject: bool) -> dict[str, Any]:
    """One turn; with ``inject``, the writes named by ``turn['fail']`` fail."""
    path, aside = folder / JOURNAL_FILE, folder / "aside"
    h._grid_wire_client = _Wire(_Client(CATALOG, [])) if turn["grid"] else None
    h._grid_tools = None
    h._last_tick_seen = turn["tick"]
    h._hooks = _Hooks(turn["blocked"])
    h.llm = _Model(turn["rounds"])
    events: list[dict[str, Any]] = []
    before = len(_lines(path))
    seen_at_start: list[tuple[int, int]] = []  # (lines on disk, calls ended that could be written)
    ended = {"n": 0, "written": 0}

    def restore() -> None:
        if path.is_dir():
            path.rmdir()
            if aside.exists():
                aside.rename(path)

    def on_event(e: dict[str, Any]) -> None:
        events.append(e)
        if e["type"] == "tool_start":
            restore()
            seen_at_start.append((len(_lines(path)) - before, ended["written"]))
        elif e["type"] == "tool_end":
            restore()
            if inject and ended["n"] in turn["fail"]:
                if path.exists():
                    path.rename(aside)
                path.mkdir()
            else:
                ended["written"] += 1
            ended["n"] += 1

    # what each tool really answered, read where the model gets it back
    model = h.llm
    real = model.generate_with_tools
    transcript: list[dict] = []

    async def spy(messages: list[dict], tools: list[Any], opts: Any) -> LLMResponse:
        transcript[:] = messages
        return await real(messages, tools, opts)

    model.generate_with_tools = spy
    failed, reply = False, None
    try:
        reply = asyncio.run(h.local_chat("hi", [], on_event=on_event if turn["streamed"] else None))
    except LLMError:
        failed = True
    restore()
    return {"reply": reply, "failed": failed, "events": events, "seen_at_start": seen_at_start,
            "new": _lines(path)[before:], "transcript": transcript,
            "actions": None if failed else list(h._last_chat_actions)}


@seed(SEED)
@SETTINGS
@given(st.lists(_turn(), min_size=1, max_size=3))
def test_p_chatjrnl_the_journal(turns: list[dict[str, Any]]) -> None:
    mine, twin = Path(tempfile.mkdtemp()), Path(tempfile.mkdtemp())
    try:
        h = make_handler("did:noesis:nous:june", journal_dir=mine)
        t = make_handler("did:noesis:nous:june", journal_dir=twin)
        for turn in turns:
            had_file = (mine / JOURNAL_FILE).exists()
            got = _run(h, turn, mine, inject=turn["streamed"])
            want = _run(t, turn, twin, inject=False)

            # 03: failing writes change nothing else
            assert (got["reply"], got["failed"], got["actions"]) == (want["reply"], want["failed"], want["actions"])
            assert [e["type"] for e in got["events"]] == [e["type"] for e in want["events"]]

            # the calls the turn ran, from the twin's complete journal
            entries = [json.loads(line) for line in want["new"]]
            ran = _ran(turn, want)
            # 01: one line per call, in order, with its fields
            assert [(e["tool"], e["input"]) for e in entries] == ran
            if want["actions"] is not None:
                assert [(e["tool"], e["is_error"]) for e in entries] == [(a["tool"], a["refused"]) for a in want["actions"]]
            digests = _digests(want["transcript"])
            assert [(e["output_sha256"], e["is_error"]) for e in entries][: len(digests)] == digests
            for e in entries:
                # 02: these keys and no others — nothing holds the output
                assert list(e) == ["time", "tick", "who", "tool", "input", "output_sha256", "is_error"]
                assert e["who"] == "chat" and e["tick"] == max(turn["tick"], 0)
                assert datetime.fromisoformat(e["time"]).utcoffset().total_seconds() == 0
                assert re.fullmatch(r"[0-9a-f]{64}", e["output_sha256"])
            # 03: exactly the lines whose write failed are missing
            failing = turn["fail"] if turn["streamed"] else set()
            kept = [e for i, e in enumerate(entries) if i not in failing]
            assert [_timeless(json.loads(line)) for line in got["new"]] == [_timeless(e) for e in kept]
            # 01: every earlier line was on disk when the next tool started
            assert all(on_disk == written for on_disk, written in got["seen_at_start"]), got["seen_at_start"]
            # 02: no tool, no line, no file
            if not ran:
                assert got["new"] == [] and (mine / JOURNAL_FILE).exists() == had_file
    finally:
        shutil.rmtree(mine)
        shutil.rmtree(twin)


def _timeless(e: dict[str, Any]) -> dict[str, Any]:
    return {k: v for k, v in e.items() if k != "time"}


def _ran(turn: dict[str, Any], result: dict[str, Any]) -> list[tuple[str, Any]]:
    """The calls that ran: the model's calls in order, up to the point the turn ended."""
    offered: list[tuple[str, Any]] = []
    for r in turn["rounds"] + [turn["rounds"][-1]] * 8:
        if len(offered) > 40 or r in ("final", "down"):
            break
        offered.extend((n, a) for n, a in r)
    if turn["streamed"]:
        return offered[: sum(1 for e in result["events"] if e["type"] == "tool_end")]
    if result["actions"] is not None:
        return offered[: len(result["actions"])]
    return offered[: sum(len(r) for r in turn["rounds"][: turn["rounds"].index("down")])]


def _digests(messages: list[dict]) -> list[tuple[str, bool]]:
    """(SHA-256, is_error) of every tool answer the model was given back."""
    return [(hashlib.sha256(b["content"].encode("utf-8")).hexdigest(), b["is_error"])
            for m in messages if isinstance(m["content"], list)
            for b in m["content"] if b.get("type") == "tool_result"]


def test_p_chatjrnl_02_no_data_folder_no_journal(tmp_path: Path, monkeypatch: Any) -> None:
    monkeypatch.chdir(tmp_path)
    h = make_handler("did:noesis:nous:june")
    h.llm = _Model([[("goals_list", {})], "final"])
    assert asyncio.run(h.local_chat("hi", [])) == "ok"
    assert list(tmp_path.iterdir()) == []
