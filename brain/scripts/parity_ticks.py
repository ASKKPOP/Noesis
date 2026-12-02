"""Parity fixture for a local Nous's quiet tick (Rust port piece P4L step 1).

``ticks_quiet``: a Nous that is not on a Grid, with its model unreachable, given a sequence of
ticks. Everything a tick does without the model, in the handler's order: the mood decays, one
due scheduled task runs, due reminders fire, goals evolve, drives and needs step, the reflection
counter advances, a synopsis is written every 120 ticks, lore is retrieved for the top goal, and
praxis journals the deeds. After every tick it records:
- what ``GET /local/state`` answers;
- the four state hashes;
- the drive and need values;
- the reminders still pending;
- every row of the memories, scheduled-task, synopsis and lore tables.

The data folder starts from raw rows (memories, scheduled tasks, lore), which the Rust side writes
back the same way. A memory written during a tick carries the wall clock: written ``<now>`` (its
order among the others is still recorded, by id).
"""
from __future__ import annotations

import asyncio
import json
import logging
import re
import socket
import sqlite3
import tempfile
from pathlib import Path
from typing import Any

import yaml

from noesis_brain.__main__ import create_brain_app
from noesis_brain.lore.store import LoreStore
from noesis_brain.lore.types import LoreEntry
from noesis_brain.state_hash import compute_pre_deletion_state_hash

from scripts.parity_local import _env, _rows

NOW = "<now>"
NOW_FORM = re.compile(r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{6})?\+00:00")

# Ticks as the own clock delivers them: increasing, with gaps (a sleeping Mac skips ticks).
TICKS = [1, 2, 3, 5, 8, 20, 21, 40, 119, 120, 121, 240, 241, 360, 499, 500, 501, 502, 620, 1000, 1001, 1003, 2000]


def _closed_port_url() -> str:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return f"http://127.0.0.1:{s.getsockname()[1]}"


KAI = ("identity: {name: Kai, archetype: The Listener}\n"
       "psyche:\n  personality: {openness: high, resilience: medium}\n  values: [curiosity, kindness]\n"
       "thymos:\n  baseline_mood: calm\n  emotional_intensity: high\n"
       "telos:\n  short_term: [\"learn the names of the stars\", \"water the garden\"]\n"
       "  long_term: [\"understand the night sky\"]\n")

MEMORIES = [  # (memory_type, content, importance, source_did, location, tick, created_at)
    ("observation", "The garden needs water today. The roses look dry.", 4.0, "", "", 1, "2026-12-01T08:00:00+00:00"),
    ("event", "I learned that Vega is bright in summer. The sky was clear!", 6.0, "", "", 2, "2026-12-01T08:05:00+00:00"),
    ("conversation", "My human said: \"Vega is bright in summer.\" We watched the sky", 6.0, "did:noesis:nous:june",
     "Agora", 3, "2026-12-01T08:10:00+00:00"),
    ("reflection", "Patience helps with stars?\nThe roses look dry. Short.", 8.0, "", "", 4, "2026-12-01T08:20:00.500000+00:00"),
    ("observation", "ok.", 1.0, "", "", 5, "2026-12-01T08:30:00+00:00"),
    ("observation", "  ÉTOILES brillent fort ce soir  ! Les roses aussi.", 2.0, "", "", 6, "2026-12-01T08:40:00+00:00"),
]

TASKS = [  # (kind, payload text, due_tick, priority, status, reason)
    ("remember", '{"note": "check the roses"}', 2, 0, "pending", ""),
    ("remember", '{"note": "urgent: look up"}', 2, 5, "pending", ""),
    ("reminder", '{"note": "watch for Vega", "due_tick": 21}', 3, 0, "pending", ""),
    ("reminder", '{"note": "a reminder due at once"}', 5, 0, "pending", ""),
    ("remember", '{"note": "   "}', 8, 0, "pending", ""),
    ("dance", '{"note": "x"}', 8, 0, "pending", ""),
    ("remember", '["not", "an object"]', 20, 0, "pending", ""),
    ("reminder", '{"note": "bad tick", "due_tick": "soon"}', 40, 0, "pending", ""),
    ("remember", '{"note": 42}', 119, 0, "pending", ""),
    ("remember", '{"note": "already done"}', 1, 0, "done", ""),
    ("remember", '{"note": "far future"}', 100000, 0, "pending", ""),
    ("reminder", '{"note": "fires at 1000", "due_tick": 1000}', 620, 1, "pending", ""),
]

LORE = [  # (content_hash, contributor_did, category_tag, title, content, received_tick)
    ("h-stars", "did:noesis:nous:june", "astronomy", "Names of the stars", "Vega, Deneb and Altair make a triangle in the night sky", 10),
    ("h-garden", "did:noesis:hermes", "craft", "Watering a garden", "Water roses in the morning, never at noon", 11),
    ("h-other", "did:noesis:themis", "law", "The founding law", "Every Nous owes its Polis a fifth", 12),
    # every word of Kai's goal list, so the search finds it (a lore_cited deed each tick)
    ("h-all", "did:noesis:nous:june", "astronomy", "A whole night",
     "To learn the names of the stars, water the garden and understand the night sky: "
     "Earn a living through useful economic work, and do it for other Nous", 13),
    ("h-also", "did:noesis:nous:june", "craft", "Second match",
     "learn the names of the stars water the garden understand the night sky Earn a living through do useful work for other economic", 14),
]
MONK_LORE = [("h-none", "did:noesis:nous:june", "self", "Stillness", "No goal is active here; no one is in a hurry", 3)]

SCENARIOS: list[dict[str, Any]] = [
    {"name": "kai_lived_in", "yaml": KAI, "nous_name": "kai", "data_dir": True,
     "memories": MEMORIES, "tasks": TASKS, "lore": LORE},
    {"name": "kai_fresh", "yaml": KAI, "nous_name": "kai", "data_dir": True, "memories": [], "tasks": [], "lore": []},
    {"name": "monk_no_goals", "yaml": "identity: {name: Monk}\ntelos:\n  earn_money: false\nthymos: {baseline_mood: still}\n",
     "nous_name": "monk", "data_dir": True, "memories": MEMORIES[:3], "tasks": TASKS[:2], "lore": MONK_LORE},
    {"name": "hermes_no_data_dir", "yaml": None, "config": "hermes.yaml", "nous_name": "hermes", "data_dir": False,
     "memories": [], "tasks": [], "lore": []},
]


def _masked_rows(path: Path, given: set[str]) -> dict[str, Any]:
    """Every row; a wall-clock time written during the run (not one of the `given` ones) as <now>."""
    out = {}
    for table, content in _rows(path).items():
        if table.startswith("lore_entries_") or table == "memories_fts":
            continue
        rows = [[NOW if isinstance(v, str) and NOW_FORM.fullmatch(v) and v not in given else v for v in r]
                for r in content["rows"]]
        out[table] = {"columns": content["columns"], "rows": rows}
    return out


def _fill(data_dir: Path, did_safe: str, spec: dict[str, Any], handler: Any) -> None:
    conn = sqlite3.connect(data_dir / "nous.db")
    conn.executemany("INSERT INTO memories (memory_type, content, importance, source_did, location, tick, created_at)"
                     " VALUES (?, ?, ?, ?, ?, ?, ?)", spec["memories"])
    conn.commit()
    conn.close()
    if spec["lore"]:
        store = LoreStore(sqlite3.connect(data_dir / "nous.db"), capacity=50)
        for row in spec["lore"]:
            store.add(LoreEntry(*row))
    conn = sqlite3.connect(data_dir / f"scheduler_{did_safe}.db")
    conn.executemany("INSERT INTO scheduled_tasks (nous_did, kind, payload, due_tick, priority, status, reason)"
                     " VALUES (?, ?, ?, ?, ?, ?, ?)", [(handler.did, *t) for t in spec["tasks"]])
    conn.commit()
    conn.close()


def _drives(handler: Any) -> dict[str, Any]:
    a = handler._get_or_create_ananke(handler.did).state
    b = handler._get_or_create_bios(handler.did).state
    return {
        "drives": {k.value: [a.values[k], a.levels[k].value] for k in a.values},
        "needs": {k.value: [b.values[k], b.levels[k].value] for k in b.values},
    }


async def _settle() -> None:
    """Let the tick's background tasks (the synopsis) finish before recording."""
    for _ in range(3):
        pending = [t for t in asyncio.all_tasks() if t is not asyncio.current_task()]
        if not pending:
            return
        await asyncio.gather(*pending, return_exceptions=True)


async def _run(spec: dict[str, Any], data_dir: Path | None, model: str) -> dict[str, Any]:
    yaml_text = spec["yaml"] or (Path(__file__).resolve().parent.parent / "data" / "nous" / spec["config"]).read_text(encoding="utf-8")
    app = create_brain_app(nous_name=spec["nous_name"], config_data=yaml.safe_load(yaml_text) or {},
                           data_dir=str(data_dir) if data_dir else None, llm_provider="ollama", ollama_host=model,
                           small_model_override="qwen3:4b", primary_model_override="qwen3:4b", large_model_override="qwen3:4b")
    handler = app.handler
    did_safe = handler.did.replace(":", "_")
    if data_dir is not None:
        _fill(data_dir, did_safe, spec, handler)
    steps = []
    for tick in TICKS:
        await handler.on_tick({"tick": tick, "epoch": 0})
        await _settle()
        step: dict[str, Any] = {
            "tick": tick,
            "state": NOW_FORM.sub(NOW, json.dumps(handler.get_state())),
            "hashes": compute_pre_deletion_state_hash(handler),
            **_drives(handler),
            "reminders": [[r.note, r.due_tick] for r in handler._reminders.pending()],
        }
        if data_dir is not None:
            given = {m[6] for m in spec["memories"]}
            step["nous_db"] = _masked_rows(data_dir / "nous.db", given)
            step["scheduler_db"] = _masked_rows(data_dir / f"scheduler_{did_safe}.db", given)
            step["synopsis_db"] = _masked_rows(data_dir / f"synopsis_{did_safe}.db", given)
        steps.append(step)
    return {"name": spec["name"], "yaml": yaml_text, "nous_name": spec["nous_name"], "did": handler.did,
            "data_dir": spec["data_dir"], "memories": spec["memories"], "tasks": spec["tasks"], "lore": spec["lore"],
            "steps": steps}


def ticks_quiet_fixture() -> dict[str, Any]:
    quiet = [logging.getLogger(n) for n in ("noesis_brain.rpc.handler", "noesis_brain.llm.router")]
    for logger in quiet:
        logger.disabled = True
    try:
        out = []
        for spec in SCENARIOS:
            with tempfile.TemporaryDirectory() as tmp, _env({}):
                data_dir = Path(tmp) / "brain-data" if spec["data_dir"] else None
                out.append(asyncio.run(_run(spec, data_dir, _closed_port_url())))
        return {"now_form": NOW_FORM.pattern, "ticks": TICKS, "scenarios": out}
    finally:
        for logger in quiet:
            logger.disabled = False
