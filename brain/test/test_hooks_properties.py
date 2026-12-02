"""Property tests for a Nous's hooks (P-HOOKS-01 … P-HOOKS-06).

Generated inputs only. The same IDs mark the TLA+ invariants in verification/tla/HookSchedule.tla and the
Lean theorems in verification/lean/Verification/Hooks.lean.

What runs for real: noesis_brain.hooks (parse_hooks, load_hooks, matches, HookEngine, run_command — real
subprocesses in the isolation tests) and ToolRunner with hook callbacks. The model and, in the schedule
tests, the command runner are fakes whose runs finish when the test says so.

Seed: set PBT_SEED to repeat a run; it is printed either way. Cases per property: PBT_CASES (default 1000).
"""
from __future__ import annotations

import asyncio
import json
import os
import random
import re
import tempfile
import time
from pathlib import Path
from typing import Any

import pytest
from hypothesis import HealthCheck, given, seed, settings
from hypothesis import strategies as st

from noesis_brain.hooks.config import EVENTS, HookConfig, HooksError, load_hooks, matches, parse_hooks
from noesis_brain.hooks.engine import CommandResult, HookEngine, run_command
from noesis_brain.llm.types import LLMResponse, ToolCall, ToolSpec
from noesis_brain.tools.registry import ToolRegistry
from noesis_brain.tools.runner import ToolRunner

SEED = int(os.environ.get("PBT_SEED") or random.SystemRandom().randrange(2**32))
CASES = int(os.environ.get("PBT_CASES") or 1000)
print(f"[hooks properties] PBT_SEED={SEED} PBT_CASES={CASES}")

pbt = settings(max_examples=CASES, deadline=None, database=None,
               suppress_health_check=[HealthCheck.too_slow, HealthCheck.data_too_large])
few = settings(max_examples=max(20, CASES // 50), deadline=None, database=None,
               suppress_health_check=[HealthCheck.too_slow])

HOME = Path(tempfile.gettempdir())

# ── P-HOOKS-01 ───────────────────────────────────────────────────────────────
json_values = st.recursive(
    st.none() | st.booleans() | st.integers(-5, 400) | st.floats(allow_nan=False, width=32) | st.text(max_size=8),
    lambda c: st.lists(c, max_size=3) | st.dictionaries(st.text(max_size=8), c, max_size=3),
    max_leaves=12,
)
hook_like = st.fixed_dictionaries({
    "type": st.sampled_from(["command", "prompt", "shell", 3]),
    "command": st.sampled_from(["echo hi", "", 5]),
    "prompt": st.sampled_from(["think", ""]),
}, optional={"timeout": st.sampled_from([1, 30, 0, -1, 301, True, "x", 300])})
group_like = st.fixed_dictionaries({"hooks": st.lists(hook_like, max_size=3)},
                                   optional={"matcher": st.sampled_from(["*", "", "web_.*", "(", 7]),
                                             "every": st.sampled_from([1, 20, 0, -3, True, "5"])})
docs = st.one_of(
    json_values,
    st.builds(lambda m: {"hooks": m},
              st.dictionaries(st.sampled_from([*EVENTS, "Nope"]), st.lists(group_like, max_size=2), max_size=4)),
)


@seed(SEED)
@pbt
@given(doc=docs)
def test_p_hooks_01_invalid_loads_nothing_and_never_raises(doc: Any) -> None:
    """P-HOOKS-01: a document is either valid (every hook well formed) or ignored whole; loading never raises."""
    with tempfile.TemporaryDirectory() as d:
        Path(d, "hooks.json").write_text(json.dumps(doc))
        loaded = load_hooks(Path(d))
        try:
            parsed = parse_hooks(doc)
        except HooksError:
            assert loaded.empty
            return
        assert loaded == parsed
        for groups in parsed.groups.values():
            for g in groups:
                assert g.every >= 1 and g.hooks
                for h in g.hooks:
                    assert h.type in ("command", "prompt") and h.text.strip() and 0 < h.timeout <= 300


def test_p_hooks_01_no_home_no_file_no_hooks() -> None:
    assert load_hooks(None).empty
    with tempfile.TemporaryDirectory() as d:
        assert load_hooks(Path(d)).empty
        Path(d, "hooks.json").write_bytes(b"\xff\xfe not json")
        assert load_hooks(Path(d)).empty


# ── P-HOOKS-02 / 03: the Tick schedule with slow hooks ──────────────────────
class Gate:
    """A fake command runner whose runs finish only when released."""

    def __init__(self) -> None:
        self.started: list[tuple[str, int]] = []
        self.open: dict[int, asyncio.Event] = {}
        self.max_open: dict[str, int] = {}
        self.now_open: dict[str, int] = {}
        self._n = 0

    async def __call__(self, command: str, cwd: Path, stdin: str, timeout: float) -> CommandResult:
        tick = json.loads(stdin)["tick"]
        self.started.append((command, tick))
        self.now_open[command] = self.now_open.get(command, 0) + 1
        self.max_open[command] = max(self.max_open.get(command, 0), self.now_open[command])
        self._n += 1
        ev = asyncio.Event()
        self.open[self._n] = ev
        try:
            await ev.wait()
        finally:
            self.now_open[command] -= 1
        return CommandResult(0, "", "", False)

    def release_all(self) -> None:
        for ev in self.open.values():
            ev.set()


def _tick_engine(everies: list[int], run: Any) -> HookEngine:
    cfg = parse_hooks({"hooks": {"Tick": [
        {"every": e, "hooks": [{"type": "command", "command": f"h{i}"}]} for i, e in enumerate(everies)]}})
    return HookEngine(cfg, HOME, nous="did:noesis:nous:sophia", model=lambda: None, remember=lambda t, k: None, run=run)


@seed(SEED)
@pbt
@given(
    everies=st.lists(st.integers(1, 30), min_size=1, max_size=3),
    steps=st.lists(st.tuples(st.integers(1, 25), st.booleans()), min_size=1, max_size=40),
)
def test_p_hooks_02_03_tick_schedule(everies: list[int], steps: list[tuple[int, bool]]) -> None:
    """P-HOOKS-02: a Tick hook runs at most once per tick and never twice within `every` ticks, and runs
    whenever it is due and free. P-HOOKS-03: never two runs of one hook at once."""
    gate = Gate()

    async def go() -> None:
        eng = _tick_engine(everies, gate)
        tick = 0
        last: dict[str, int] = {}
        for gap, release in steps:
            tick += gap
            busy = {f"h{i}" for i in range(len(everies)) if gate.now_open.get(f"h{i}", 0) > 0}
            before = len(gate.started)
            eng.on_tick(tick)
            for _ in range(3):
                await asyncio.sleep(0)
            ran = {c for c, t in gate.started[before:]}
            for i, e in enumerate(everies):
                name = f"h{i}"
                due = name not in last or tick - last[name] >= e
                assert (name in ran) == (due and name not in busy), (name, tick, last, busy)
                if name in ran:
                    last[name] = tick
            if release:
                gate.release_all()
                for _ in range(3):
                    await asyncio.sleep(0)
        gate.release_all()
        await eng.drain()

    asyncio.run(go())
    assert all(v <= 1 for v in gate.max_open.values())
    per_tick = [(c, t) for c, t in gate.started]
    assert len(per_tick) == len(set(per_tick))


# ── P-HOOKS-04 ───────────────────────────────────────────────────────────────
outcomes = st.one_of(
    st.builds(lambda c, e: ("exit", c, e), st.integers(-1, 5), st.text(max_size=10)),
    st.just(("timeout", None, "")),
    st.just(("launch", None, "")),
)


@seed(SEED)
@pbt
@given(outcome=outcomes, tool=st.sampled_from(["web_fetch", "web_search", "run_code"]))
def test_p_hooks_04_pre_tool_command(outcome: tuple[str, Any, str], tool: str) -> None:
    """P-HOOKS-04: exit 2 blocks with stderr as the reason; every other outcome lets the tool run."""
    kind, code, err = outcome

    async def run(command: str, cwd: Path, stdin: str, timeout: float) -> CommandResult:
        if kind == "timeout":
            return CommandResult(None, "", "timed out", True)
        if kind == "launch":
            return CommandResult(None, "", "could not start", False)
        return CommandResult(code, "", err, False)

    cfg = parse_hooks({"hooks": {"PreToolUse": [{"matcher": "web_", "hooks": [{"type": "command", "command": "x"}]}]}})
    eng = HookEngine(cfg, HOME, nous="n", model=lambda: None, remember=lambda t, k: None, run=run)
    reason = asyncio.run(eng.pre_tool(tool, {}, 1))
    blocks = tool.startswith("web_") and kind == "exit" and code == 2
    assert (reason is not None) == blocks
    if blocks:
        assert reason == (err.strip() or "blocked by a PreToolUse hook")


class Reply:
    supports_tools = False

    def __init__(self, text: str) -> None:
        self.text = text

    async def generate(self, prompt: str, options: Any = None) -> LLMResponse:
        return LLMResponse(text=self.text, model="m", provider="mock", usage={})


@seed(SEED)
@pbt
@given(reply=st.one_of(
    st.builds(lambda ok, r: json.dumps({"ok": ok, "reason": r}), st.one_of(st.booleans(), st.none(), st.just(0)),
              st.one_of(st.text(max_size=8), st.integers(), st.none(), st.lists(st.integers(), max_size=2))),
    st.text(max_size=30),
))
def test_p_hooks_04_pre_tool_prompt(reply: str) -> None:
    """A prompt PreToolUse hook blocks only on a JSON reply with "ok": false."""
    cfg = parse_hooks({"hooks": {"PreToolUse": [{"hooks": [{"type": "prompt", "prompt": "allowed?"}]}]}})
    eng = HookEngine(cfg, HOME, nous="n", model=lambda: Reply(reply), remember=lambda t, k: None)
    reason = asyncio.run(eng.pre_tool("web_fetch", {"url": "x"}, 1))
    try:
        d = json.loads(reply[reply.index("{"): reply.rindex("}") + 1])
        blocks = isinstance(d, dict) and d.get("ok") is False
    except ValueError:
        d, blocks = None, False
    assert (reason is not None) == blocks
    if blocks:
        given = d.get("reason")
        assert reason == (given if isinstance(given, str) and given else "blocked by a PreToolUse hook")


class ToolModel:
    supports_tools = True

    def __init__(self, calls: list[str]) -> None:
        self.calls = calls
        self.round = 0
        self.seen: list[Any] = []

    async def generate_with_tools(self, messages: list, specs: list, options: Any) -> LLMResponse:
        self.round += 1
        if self.round == 1:
            return LLMResponse(text="", model="m", provider="mock", usage={}, stop_reason="tool_use",
                               tool_calls=[ToolCall(id=f"c{i}", name=n, input={}) for i, n in enumerate(self.calls)])
        self.seen = messages[-1]["content"]
        return LLMResponse(text="done", model="m", provider="mock", usage={}, stop_reason="end_turn")


@seed(SEED)
@pbt
@given(calls=st.lists(st.sampled_from(["web_fetch", "web_search"]), min_size=1, max_size=4))
def test_p_hooks_04_blocked_tool_never_runs(calls: list[str]) -> None:
    """In the real tool loop: a blocked tool is never executed and the model gets the reason; others run."""
    ran: list[str] = []
    reg = ToolRegistry()
    for name in ("web_fetch", "web_search"):
        reg.register(ToolSpec(name=name, description="d", input_schema={"type": "object"}),
                     lambda inp, n=name: ran.append(n) or "ok")
    posted: list[str] = []

    async def pre(name: str, inp: dict) -> str | None:
        return "no fetching" if name == "web_fetch" else None

    model = ToolModel(calls)
    runner = ToolRunner(model, reg, pre_tool=pre, post_tool=lambda n, i, o, e: posted.append(n))
    asyncio.run(runner.run(system="s", user="u"))
    assert ran == [c for c in calls if c != "web_fetch"]
    assert posted == ran
    for call, result in zip(calls, model.seen):
        assert result["is_error"] is (call == "web_fetch")
        if call == "web_fetch":
            assert result["content"] == "blocked: no fetching"


# ── P-HOOKS-05: isolation, with real subprocesses ────────────────────────────
commands = st.sampled_from([
    "exit 1", "exit 2", "echo ok", "cat", "sleep 5", "yes | head -c 200000", "printf '\\xff\\xfe'",
    "this-command-does-not-exist", "kill -9 $$",
])


@seed(SEED)
@few
@given(cmds=st.lists(commands, min_size=1, max_size=4), event=st.sampled_from(["ChatReceived", "ReminderFired"]))
def test_p_hooks_05_isolation(cmds: list[str], event: str) -> None:
    """P-HOOKS-05: whatever a command does, firing returns at once, nothing raises, a timed-out command is
    killed, and only exit-0 output is kept (at most 4,000 characters)."""
    kept: list[str] = []
    cfg = parse_hooks({"hooks": {event: [{"hooks": [
        {"type": "command", "command": c, "timeout": 0.5} for c in cmds]}]}})

    async def go() -> None:
        with tempfile.TemporaryDirectory() as d:
            eng = HookEngine(cfg, Path(d), nous="n", model=lambda: None, remember=lambda t, k: kept.append(t))
            t0 = time.monotonic()
            eng.fire(event, "anything", 3, {"note": "x", "message": "x"})
            assert time.monotonic() - t0 < 0.2
            await asyncio.wait_for(eng.drain(), 10)
            assert eng.running == frozenset()

    asyncio.run(go())
    for text in kept:
        assert len(text) <= 4000 + 64
    if "sleep 5" in cmds:
        assert not any("sleep" in t for t in kept)


def test_p_hooks_05_timeout_kills_the_process_group() -> None:
    with tempfile.TemporaryDirectory() as d:
        marker = Path(d, "alive")

        async def go() -> CommandResult:
            return await run_command(f"(sleep 2; touch {marker}) & sleep 5", Path(d), "{}", 0.3)

        res = asyncio.run(go())
        assert res.timed_out and res.code is None
        time.sleep(2.5)
        assert not marker.exists()


def test_p_hooks_05_prompt_hook_failure_is_contained() -> None:
    class Boom:
        async def generate(self, *a: Any, **k: Any) -> Any:
            raise RuntimeError("model down")

    cfg = parse_hooks({"hooks": {"TaskCompleted": [{"hooks": [{"type": "prompt", "prompt": "what did I learn?"}]}]}})

    async def go() -> None:
        eng = HookEngine(cfg, HOME, nous="n", model=lambda: Boom(), remember=lambda t, k: None)
        eng.fire("TaskCompleted", "t", 1, {"task": "t", "goal": "g"})
        await eng.drain()

    asyncio.run(go())


def test_prompt_hook_reply_is_remembered() -> None:
    kept: list[tuple[str, int]] = []
    cfg = parse_hooks({"hooks": {"Tick": [{"every": 5, "hooks": [{"type": "prompt", "prompt": "review"}]}]}})

    async def go() -> None:
        eng = HookEngine(cfg, HOME, nous="n", model=lambda: Reply(" next: read more "),
                         remember=lambda t, k: kept.append((t, k)))
        eng.on_tick(7)
        await eng.drain()

    asyncio.run(go())
    assert kept == [("Hook Tick: next: read more", 7)]


# ── P-HOOKS-06 ───────────────────────────────────────────────────────────────
@seed(SEED)
@pbt
@given(matcher=st.one_of(st.none(), st.just("*"), st.just(""), st.from_regex(r"[a-c_.*]{1,4}", fullmatch=True)),
       subject=st.text(alphabet="abc_", max_size=8))
def test_p_hooks_06_matching(matcher: str | None, subject: str) -> None:
    """P-HOOKS-06: a group runs only for subjects its matcher finds; `*`, empty or absent match all."""
    try:
        cfg = parse_hooks({"hooks": {"ChatReceived": [
            {**({} if matcher is None else {"matcher": matcher}), "hooks": [{"type": "command", "command": "x"}]}]}})
    except HooksError:
        with pytest.raises(re.error):
            re.compile(matcher or "")
        return
    group = cfg.for_event("ChatReceived")[0]
    expected = matcher in (None, "", "*") or re.search(matcher, subject) is not None
    assert matches(group.matcher, subject) == expected
    started: list[str] = []

    async def run(command: str, cwd: Path, stdin: str, timeout: float) -> CommandResult:
        started.append(command)
        return CommandResult(0, "", "", False)

    async def go() -> None:
        eng = HookEngine(cfg, HOME, nous="n", model=lambda: None, remember=lambda t, k: None, run=run)
        eng.fire("ChatReceived", subject, 0, {"message": subject})
        await eng.drain()

    asyncio.run(go())
    assert (started == ["x"]) == expected
