"""Property test: ``HookEngine.drain`` returns, and only once no hook is running (P-HOOKS-07).

Same ID: the TLA+ spec verification/tla/HookDrain.tla and the Lean theorems ``hooks_07_*`` in
verification/lean/Verification/Hooks.lean.

Hypothesis generates sequences of operations on the real engine: fire the hooks (each a command
hook whose fake run takes a generated number of event-loop steps, 0 = done at once), let the loop
take some steps, drain. A hook that has just finished, its callback still queued, used to keep drain
spinning without ever yielding on Python 3.12+ (the loop never ran the callback), so each case runs on
its own loop in a thread with a time limit: a drain that never returns fails the case.

Seed: PBT_SEED (printed). Cases: PBT_CASES (default 1000).
"""
from __future__ import annotations

import asyncio
import os
import random
import tempfile
import threading
from pathlib import Path
from typing import Any

from hypothesis import HealthCheck, given, seed, settings
from hypothesis import strategies as st

from noesis_brain.hooks.config import Hook, HookConfig, HookGroup
from noesis_brain.hooks.engine import CommandResult, HookEngine

SEED = int(os.environ.get("PBT_SEED") or random.SystemRandom().randrange(2**32))
CASES = int(os.environ.get("PBT_CASES") or 1000)
print(f"[hooks drain] PBT_SEED={SEED} PBT_CASES={CASES}")

pbt = settings(max_examples=CASES, deadline=None, database=None, suppress_health_check=[HealthCheck.too_slow])
LIMIT = 5.0

ops = st.lists(st.one_of(st.just(("fire",)), st.tuples(st.just("step"), st.integers(0, 4)), st.just(("drain",))),
               min_size=1, max_size=12)


async def _case(steps: list[int], plan: list[tuple[Any, ...]]) -> None:
    async def run(cmd: str, home: Path, stdin: str, timeout: float) -> CommandResult:
        for _ in range(int(cmd)):
            await asyncio.sleep(0)
        return CommandResult(0, "", "", False)

    cfg = HookConfig({"PostToolUse": tuple(HookGroup(None, 1, (Hook("command", str(n)),)) for n in steps)})
    eng = HookEngine(cfg, Path(tempfile.gettempdir()), nous="n", model=lambda: None, remember=lambda t, k: None, run=run)
    launched: list[asyncio.Task[None]] = []
    for op in [*plan, ("drain",)]:
        if op[0] == "fire":
            before = set(eng._tasks)
            eng.fire("PostToolUse", "tool", 1, {})
            launched += [t for t in eng._tasks if t not in before]
        elif op[0] == "step":
            for _ in range(op[1]):
                await asyncio.sleep(0)
        else:
            await eng.drain()
            assert eng.running == frozenset(), f"drain returned with hooks running: {sorted(eng.running)}"
            assert all(t.done() for t in launched), "drain returned with a hook task not done"


@seed(SEED)
@pbt
@given(steps=st.lists(st.integers(0, 3), min_size=1, max_size=4), plan=ops)
def test_p_hooks_07_drain_returns_once_no_hook_runs(steps, plan) -> None:
    errors: list[BaseException] = []

    def body() -> None:
        try:
            asyncio.run(_case(steps, plan))
        except BaseException as exc:  # reported by the test thread
            errors.append(exc)

    worker = threading.Thread(target=body, daemon=True)
    worker.start()
    worker.join(LIMIT)
    assert not worker.is_alive(), f"drain did not return within {LIMIT}s (steps={steps}, plan={plan})"
    if errors:
        raise errors[0]
