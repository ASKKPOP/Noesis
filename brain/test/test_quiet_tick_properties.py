"""Differential property test: a local Nous's quiet tick in the Rust Brain leaves exactly what the
Python Brain leaves (P-QUIETTICK-03; inputs also exercise P-QUIETTICK-04 and -05).

Hypothesis generates a whole Nous and its data folder:
- a configuration (goals, which may hold FTS5 words like OR, unicode, no goals at all);
- memories of every kind and shape;
- scheduled tasks with well-formed and broken payloads;
- lore entries that share words with the goals;
- a tick sequence with gaps.

One data folder is filled through the Python Brain's own stores, then copied. The Python Brain ticks
one copy in-process, and the Rust program `noesis-brain-replay` ticks the other. After every tick
`/local/state` and the four state hashes must match; after the last tick, every row of every table.

Needs the Rust program: NOESIS_BRAIN_RS_REPLAY_BIN=<path to noesis-brain-replay>, else the tests are
skipped (CI builds it). Seed: PBT_SEED (printed). Cases: PBT_CASES (default 1000).
"""
from __future__ import annotations

import asyncio
import json
import logging
import os
import random
import re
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
from noesis_brain.lore.store import LoreStore
from noesis_brain.lore.types import LoreEntry
from noesis_brain.state_hash import compute_pre_deletion_state_hash

SEED = int(os.environ.get("PBT_SEED") or random.SystemRandom().randrange(2**32))
CASES = int(os.environ.get("PBT_CASES") or 1000)
REPLAY = os.environ.get("NOESIS_BRAIN_RS_REPLAY_BIN", "")
NOW_FORM = re.compile(r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{6})?\+00:00")

pytestmark = pytest.mark.skipif(not REPLAY, reason="NOESIS_BRAIN_RS_REPLAY_BIN (the Rust replay program) is not set")

pbt = settings(max_examples=CASES, deadline=None, database=None,
               suppress_health_check=[HealthCheck.too_slow, HealthCheck.data_too_large, HealthCheck.function_scoped_fixture])


@pytest.fixture(scope="module", autouse=True)
def _print_seed(pytestconfig):
    pytestconfig.get_terminal_writer().line(f"\n[pbt] quiet tick differential: seed={SEED} cases={CASES}")
    quiet = [logging.getLogger(n) for n in ("noesis_brain.rpc.handler", "noesis_brain.llm.router")]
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


# ── generators ────────────────────────────────────────────────────────────────

WORDS = ["stars", "garden", "water", "learn", "sky", "night", "OR", "AND", "NOT", "near", "Vega", "rose", "étoile",
         "星", "x_y", "a", "the", "long", "compute-labor", "(note)", "42", "٣",
         # letters with combining vowel signs, and a circled letter: not str.isalnum() in Python
         "सितारे", "দেখা", "Ⓐ"]
# No unassigned code points (Cn): letters new in Unicode 16 are unassigned in CI's Python 3.12,
# where str.isalnum() says no; the Rust Brain reads Unicode 16 as Python 3.14 does.
TEXT = st.text(alphabet=st.characters(blacklist_categories=("Cs", "Cc", "Cn")), max_size=12)


def _q(text: str) -> str:
    return json.dumps(text, ensure_ascii=False)


@st.composite
def goal(draw) -> str:
    words = draw(st.lists(st.one_of(st.sampled_from(WORDS), TEXT.map(lambda t: t.strip() or "w")), min_size=1, max_size=5))
    return " ".join(words)


ECONOMIC_WORDS = "Earn a living through do useful work for other economic"


@st.composite
def configuration(draw) -> tuple[str, list[str]]:
    """The configuration, and every word of its goal list (for lore that matches it)."""
    lines = [f"identity: {{name: Kai, archetype: {_q(draw(TEXT))}}}",
             f"thymos: {{baseline_mood: {_q(draw(st.sampled_from(['calm', 'still', 'joy', ''])))}}}"]
    telos, words = [], ["No", "active"]
    for horizon in ("short_term", "medium_term", "long_term"):
        goals = draw(st.lists(goal(), max_size=3))
        if goals:
            telos.append(f"  {horizon}: [" + ", ".join(_q(g) for g in goals) + "]")
            words += [w for g in goals for w in g.split()]
    earn = draw(st.booleans())
    if not earn:
        telos.append("  earn_money: false")
    else:
        words += ECONOMIC_WORDS.split()
    if telos:
        lines += ["telos:", *telos]
    return "\n".join(lines) + "\n", words


SENTENCE = st.lists(st.one_of(st.sampled_from(WORDS + [".", "!", "?", "\n", "  ", "..."]), TEXT), max_size=14).map(" ".join)


@st.composite
def memories(draw) -> list[tuple]:
    rows = []
    for i in range(draw(st.integers(0, 16))):
        kind = draw(st.sampled_from(["observation", "conversation", "reflection", "event"]))
        content: Any = draw(st.one_of(SENTENCE, st.just(""), st.integers(-3, 3))) if draw(st.integers(0, 19)) == 0 else draw(SENTENCE)
        at = f"2026-11-{draw(st.integers(1, 28)):02d}T{draw(st.integers(0, 23)):02d}:{draw(st.integers(0, 59)):02d}:00+00:00"
        rows.append((kind, content, float(draw(st.integers(0, 10))), "", "", i, at))
    return rows


@st.composite
def payload(draw) -> str:
    kind = draw(st.integers(0, 9))
    if kind == 0:
        return draw(st.sampled_from(['["x"]', '"note"', '7', 'null', '{"note": [1, {"a": true}]}', '{"note": null}',
                                    '{"note": 1.5e300}', '{"note": "x", "due_tick": 2.9}', '{"note": "x", "due_tick": true}',
                                    '{"note": "x", "due_tick": "12"}', '{"note": "x", "due_tick": null}',
                                    '{"note": "x", "due_tick": 1e400}', '{"note": "x", "due_tick": NaN}']))
    if kind == 1:
        return "not json"  # stops every due task while it waits, in both
    body: dict[str, Any] = {"note": draw(st.one_of(TEXT, st.just("  "), st.sampled_from(WORDS)))}
    if draw(st.booleans()):
        body["due_tick"] = draw(st.integers(-5, 3000))
    return json.dumps(body, ensure_ascii=draw(st.booleans()))


@st.composite
def tasks(draw) -> list[tuple]:
    return [(draw(st.sampled_from(["remember", "reminder", "remember", "reminder", "dance", ""])), draw(payload()),
             draw(st.integers(-2, 2500)), draw(st.integers(-1, 3)), draw(st.sampled_from(["pending"] * 6 + ["done", "failed"])), "")
            for _ in range(draw(st.integers(0, 10)))]


def lore(goal_words: list[str]) -> st.SearchStrategy[list[tuple]]:
    return _lore(goal_words)


@st.composite
def _lore(draw, goal_words: list[str]) -> list[tuple]:
    entries = []
    for i in range(draw(st.integers(0, 5))):
        if draw(st.booleans()):  # all of the goal list's words, so the search can find it
            words = goal_words + draw(st.lists(st.sampled_from(WORDS), max_size=3))
        else:
            words = draw(st.lists(st.sampled_from(WORDS), min_size=1, max_size=12))
        entries.append((f"h-{i}", "did:noesis:nous:june", "craft", draw(TEXT), " ".join(words), i))
    return entries


@st.composite
def ticks(draw) -> list[int]:
    out, t = [], 0
    for _ in range(draw(st.integers(1, 14))):
        t += draw(st.one_of(st.integers(1, 3), st.integers(1, 700)))
        out.append(t)
    return out


# ── the two Brains ─────────────────────────────────────────────────────────────

def _rows(path: Path) -> dict[str, Any]:
    conn = sqlite3.connect(path)
    out = {}
    for (t,) in conn.execute("SELECT name FROM sqlite_master WHERE type='table' AND sql NOT LIKE 'CREATE VIRTUAL%' AND "
                             "name NOT LIKE '%_fts%' AND name != 'sqlite_sequence' ORDER BY name"):
        if t.startswith("lore_entries_"):
            continue
        out[t] = [[NOW_FORM.sub("<now>", v) if isinstance(v, str) else v for v in r]
                  for r in conn.execute(f"SELECT * FROM {t} ORDER BY rowid")]
    conn.close()
    return out


async def _python(handler: Any, tick_list: list[int]) -> list[tuple[str, list[str]]]:
    out = []
    for t in tick_list:
        await handler.on_tick({"tick": t, "epoch": 0})
        for _ in range(3):
            pending = [x for x in asyncio.all_tasks() if x is not asyncio.current_task()]
            if not pending:
                break
            await asyncio.gather(*pending, return_exceptions=True)
        h = compute_pre_deletion_state_hash(handler)
        out.append((NOW_FORM.sub("<now>", json.dumps(handler.get_state())),
                    [h["psyche_hash"], h["thymos_hash"], h["telos_hash"], h["memory_stream_hash"]]))
    return out


@seed(SEED)
@pbt
@given(case=configuration().flatmap(lambda c: st.tuples(st.just(c[0]), lore(c[1]))), mems=memories(), task_rows=tasks(),
       tick_list=ticks())
def test_p_quiettick_03_the_rust_tick_leaves_what_python_leaves(case, mems, task_rows, tick_list) -> None:
    config, lore_rows = case
    os.environ.pop("NOUS_DID", None)
    data = yaml.safe_load(config)
    with tempfile.TemporaryDirectory() as tmp:
        py_dir, rs_dir = Path(tmp) / "py", Path(tmp) / "rs"
        app = create_brain_app(nous_name="kai", config_data=data, data_dir=str(py_dir), llm_provider="ollama",
                               ollama_host=_closed_port_url(), small_model_override="qwen3:4b",
                               primary_model_override="qwen3:4b", large_model_override="qwen3:4b")
        handler = app.handler
        safe = handler.did.replace(":", "_")
        conn = sqlite3.connect(py_dir / "nous.db")
        conn.executemany("INSERT INTO memories (memory_type, content, importance, source_did, location, tick, created_at)"
                         " VALUES (?, ?, ?, ?, ?, ?, ?)", mems)
        conn.commit()
        if lore_rows:
            store = LoreStore(conn, capacity=50)
            for row in lore_rows:
                store.add(LoreEntry(*row))
        conn.close()
        conn = sqlite3.connect(py_dir / f"scheduler_{safe}.db")
        conn.executemany("INSERT INTO scheduled_tasks (nous_did, kind, payload, due_tick, priority, status, reason)"
                         " VALUES (?, ?, ?, ?, ?, ?, ?)", [(handler.did, *t) for t in task_rows])
        conn.commit()
        conn.close()
        shutil.copytree(py_dir, rs_dir)
        python = asyncio.run(_python(handler, tick_list))
        request = Path(tmp) / "request.json"
        request.write_text(json.dumps({"yaml": config, "did": handler.did, "data_dir": str(rs_dir), "ticks": tick_list}),
                           encoding="utf-8")
        done = subprocess.run([REPLAY, str(request)], capture_output=True, text=True, timeout=60)
        assert done.returncode == 0, done.stderr
        rust = [(NOW_FORM.sub("<now>", s["state"]), s["hashes"]) for s in json.loads(done.stdout)]
        event(f"synopses: {json.loads(python[-1][0])['synopsis']['count']}")
        event(f"deeds: {min(json.loads(python[-1][0])['praxis']['total_deeds'], 3)}")
        for t, (p, r) in zip(tick_list, zip(python, rust, strict=True)):
            assert r[0] == p[0], f"tick {t}: /local/state\nconfig:\n{config}\npython: {p[0]}\nrust:   {r[0]}"
            assert r[1] == p[1], f"tick {t}: state hashes\npython: {p[1]}\nrust:   {r[1]}"
        for name in ("nous.db", f"scheduler_{safe}.db", f"synopsis_{safe}.db"):
            assert _rows(rs_dir / name) == _rows(py_dir / name), name
