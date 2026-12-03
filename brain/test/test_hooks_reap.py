"""A killed hook process whose exit the event loop never hears of must not hold the Brain: the reap in
`hooks.engine._kill` is bounded (it hung the brain CI job to its timeout, 2026-12-03)."""
from __future__ import annotations

import asyncio
import os
import time

import pytest

from noesis_brain.hooks import engine


class _LostExit:
    """A process that is gone but whose exit is never reported."""

    pid = os.getpid() + 10_000_000  # no such process group: killpg raises ProcessLookupError

    async def wait(self) -> int:
        await asyncio.sleep(3600)
        return -9


def test_kill_returns_when_the_exit_is_never_reported(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(engine, "REAP_LIMIT", 0.2)
    start = time.monotonic()
    asyncio.run(engine._kill(_LostExit()))  # type: ignore[arg-type]
    assert time.monotonic() - start < 2


def test_a_real_kill_still_reaps() -> None:
    async def go() -> int | None:
        proc = await asyncio.create_subprocess_shell("sleep 30", start_new_session=True)
        await engine._kill(proc)
        return proc.returncode

    assert asyncio.run(go()) is not None
