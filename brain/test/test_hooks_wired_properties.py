"""Differential property test: a Nous's hooks wired into the Rust Brain fire as the Python Brain's do
(P-HOOKWIRE-05; the inputs also exercise P-HOOKWIRE-01 … 04).

Hypothesis generates a home folder's ``hooks.json`` (BrainStart, Tick hooks with any ``every``, or a
ReminderFired hook with a matcher; command hooks that print their event, print a word, print nothing
or fail; sometimes an invalid file), reminders the Nous set itself (scheduled tasks), and a tick run
with gaps. The model is unreachable. One data folder is filled through the Python Brain, then copied;
the Python Brain starts its hooks and ticks one copy in-process, the Rust program
``noesis-brain-replay`` the other. After every tick, ``/local/state`` and the four state hashes must
match, and in the end every memory row.

A case has Tick hooks or a ReminderFired hook, not both: two hook processes ending in one tick would
write in whichever order they end, in Python as in Rust.

Needs NOESIS_BRAIN_RS_REPLAY_BIN (else skipped; CI builds it). Seed: PBT_SEED (printed).
Cases: PBT_CASES (default 1000).
"""
from __future__ import annotations

import asyncio
import json
import logging
import os
import random
import shutil
import socket
import sqlite3
import subprocess
import tempfile
from pathlib import Path
from typing import Any

import pytest
import yaml
from hypothesis import HealthCheck, event, given, seed, settings
from hypothesis import strategies as st

from noesis_brain.__main__ import create_brain_app
from noesis_brain.state_hash import compute_pre_deletion_state_hash
from scripts.parity_chat import _env
from scripts.parity_mind import NOW, NOW_FORM

SEED = int(os.environ.get("PBT_SEED") or random.SystemRandom().randrange(2**32))
CASES = int(os.environ.get("PBT_CASES") or 1000)
REPLAY = os.environ.get("NOESIS_BRAIN_RS_REPLAY_BIN", "")

pytestmark = pytest.mark.skipif(not REPLAY, reason="NOESIS_BRAIN_RS_REPLAY_BIN (the Rust replay program) is not set")

pbt = settings(max_examples=CASES, deadline=None, database=None,
               suppress_health_check=[HealthCheck.too_slow, HealthCheck.data_too_large])

NOUS = "identity: {name: Kai}\ntelos:\n  earn_money: false\n"


@pytest.fixture(scope="module", autouse=True)
def _print_seed(pytestconfig):
    pytestconfig.get_terminal_writer().line(f"\n[pbt] hooks wired differential: seed={SEED} cases={CASES}")
    quiet = [logging.getLogger(n) for n in ("noesis_brain.rpc.handler", "noesis_brain.llm.router",
                                            "noesis_brain.hooks.engine", "noesis_brain.__main__")]
    for logger in quiet:
        logger.disabled = True
    yield
    for logger in quiet:
        logger.disabled = False


def test_the_named_program_exists() -> None:
    assert Path(REPLAY).is_file(), f"NOESIS_BRAIN_RS_REPLAY_BIN={REPLAY} is not a file"


def _closed_port_url() -> str:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return f"http://127.0.0.1:{s.getsockname()[1]}"


COMMANDS = ["cat", "echo hi", "printf ''", "exit 3", "echo  spaced  ", "cat; echo tail"]
NOTES = ["water the roses", "look at the sky", "call June", "星を見る"]


@st.composite
def hooks_file(draw: Any) -> str:
    if draw(st.integers(0, 9)) == 0:
        return draw(st.sampled_from(["not json", '{"hooks": {"Tick": [{"every": 0, "hooks": []}]}}', '{"hooks": {}}']))
    def hook() -> dict[str, Any]:
        return {"type": "command", "command": draw(st.sampled_from(COMMANDS))}
    events: dict[str, Any] = {}
    if draw(st.booleans()):
        events["BrainStart"] = [{"hooks": [hook()]}]
    if draw(st.booleans()):
        events["Tick"] = [{"every": draw(st.integers(1, 6)), "hooks": [hook()]}]
    else:
        events["ReminderFired"] = [{"matcher": draw(st.sampled_from(["", "water", "^look", "星"])), "hooks": [hook()]}]
    return json.dumps({"hooks": events}, ensure_ascii=draw(st.booleans()))


@st.composite
def reminders(draw: Any) -> list[tuple[Any, ...]]:
    out = []
    for _ in range(draw(st.integers(0, 4))):
        task_due = draw(st.integers(1, 20))
        out.append(("reminder", json.dumps({"note": draw(st.sampled_from(NOTES)), "due_tick": task_due + draw(st.integers(0, 5))}),
                    task_due, draw(st.integers(1, 9)), "pending", ""))
    return out


@st.composite
def ticks(draw: Any) -> list[int]:
    out, t = [], 0
    for g in draw(st.lists(st.integers(1, 4), min_size=2, max_size=25)):
        t += g
        out.append(t)
    return out


def _memories(path: Path) -> list[list[Any]]:
    conn = sqlite3.connect(path)
    rows = [list(r) for r in conn.execute("SELECT * FROM memories ORDER BY rowid")]
    conn.close()
    for r in rows:
        r[-1] = NOW if NOW_FORM.fullmatch(r[-1]) else r[-1]
    return rows


async def _python(handler: Any, app: Any, tick_list: list[int]) -> list[tuple[str, list[str]]]:
    async def drain() -> None:
        for _ in range(5):
            pending = [x for x in asyncio.all_tasks() if x is not asyncio.current_task()]
            if not pending:
                break
            await asyncio.gather(*pending, return_exceptions=True)
        if getattr(handler, "_hooks", None) is not None:
            await handler._hooks.drain()

    app._start_hooks()
    await drain()
    out = []
    for t in tick_list:
        await handler.own_tick({"tick": t, "epoch": 0})
        await drain()
        h = compute_pre_deletion_state_hash(handler)
        out.append((NOW_FORM.sub(NOW, json.dumps(handler.get_state())),
                    [h["psyche_hash"], h["thymos_hash"], h["telos_hash"], h["memory_stream_hash"]]))
    if getattr(handler, "_hooks", None) is not None:
        await handler._hooks.close()
    return out


@seed(SEED)
@pbt
@given(hooks=hooks_file(), tasks=reminders(), tick_list=ticks())
def test_p_hookwire_05_the_rust_hooks_fire_as_python_hooks_do(hooks, tasks, tick_list) -> None:
    with tempfile.TemporaryDirectory() as tmp:
        py_dir, rs_dir, home = Path(tmp) / "py", Path(tmp) / "rs", Path(tmp) / "home"
        home.mkdir()
        (home / "hooks.json").write_text(hooks, encoding="utf-8")
        with _env({"NOUS_DID": None, "NOUS_HOME": str(home)}):
            app = create_brain_app(nous_name="kai", config_data=yaml.safe_load(NOUS), data_dir=str(py_dir),
                                   llm_provider="ollama", ollama_host=_closed_port_url(), small_model_override="qwen3:4b",
                                   primary_model_override="qwen3:4b", large_model_override="qwen3:4b")
            handler = app.handler
            safe = handler.did.replace(":", "_")
            conn = sqlite3.connect(py_dir / f"scheduler_{safe}.db")
            conn.executemany("INSERT INTO scheduled_tasks (nous_did, kind, payload, due_tick, priority, status, reason)"
                             " VALUES (?, ?, ?, ?, ?, ?, ?)", [(handler.did, *t) for t in tasks])
            conn.commit()
            conn.close()
            shutil.copytree(py_dir, rs_dir)
            python = asyncio.run(_python(handler, app, tick_list))
        request = Path(tmp) / "request.json"
        request.write_text(json.dumps({"yaml": NOUS, "did": handler.did, "data_dir": str(rs_dir), "ticks": tick_list,
                                       "nous_home": str(home)}), encoding="utf-8")
        done = subprocess.run([REPLAY, str(request)], capture_output=True, text=True, timeout=120)
        assert done.returncode == 0, done.stderr
        rust = [(NOW_FORM.sub(NOW, s["state"]), s["hashes"]) for s in json.loads(done.stdout)]
        hook_memories = sum(1 for r in _memories(py_dir / "nous.db") if str(r[2]).startswith("Hook "))
        event(f"hook memories: {min(hook_memories, 3)}")
        for t, (p, r) in zip(tick_list, zip(python, rust, strict=True)):
            assert r[0] == p[0], f"tick {t}: /local/state\nhooks: {hooks}\npython: {p[0]}\nrust:   {r[0]}"
            assert r[1] == p[1], f"tick {t}: state hashes\nhooks: {hooks}"
        assert _memories(rs_dir / "nous.db") == _memories(py_dir / "nous.db"), f"memories\nhooks: {hooks}"
