"""Parity fixture for a local Nous's mind on its own clock (Rust port piece P4L step 2).

``ticks_mind``: a Nous that is not on a Grid, with its own clock and a scripted model server,
given a sequence of ticks. Its mind runs as in the Python Brain:
- **the rest gate**: one probe, only when a cycle is due;
- **the planner**: the top goal's ledger is dry, at least 200 ticks apart;
- **the decision**: every 20 ticks with a goal; work a task, "speak" (a private memory off the
  Grid), move (nothing off the Grid) or rest;
- **reflection**: every 20 ticks, from at least 3 memories;
- one planner or decision step at a time.

After every tick (its background steps finished) it records:
- every request the model server was sent, byte for byte;
- `/local/state` and the four state hashes;
- the rows of the memories table and of the goal ledger.

A memory's wall-clock time is written ``<now>``. In the reflection prompt it appears to the minute,
as ``[<now>]``; a prefilled memory keeps its own time.
"""
from __future__ import annotations

import asyncio
import json
import logging
import re
import sqlite3
import tempfile
from pathlib import Path
from typing import Any

import yaml

from noesis_brain.__main__ import create_brain_app
from noesis_brain.state_hash import compute_pre_deletion_state_hash

from scripts.parity_chat import CLAUDE_KEY, TAGS_OK, Stub, _claude_reply, _env, _ollama_reply, _t
from scripts.parity_local import _rows

NOW = "<now>"
NOW_FORM = re.compile(r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{6})?\+00:00")
# A memory's time in the reflection prompt: "[2026-12-02 14:05]".
MINUTE = re.compile(r"\[(\d{4}-\d{2}-\d{2} \d{2}:\d{2})\]")

KAI = ("identity: {name: Kai, archetype: The Listener}\n"
       "psyche:\n  personality: {openness: high}\n  values: [curiosity, kindness]\n"
       "thymos:\n  baseline_mood: calm\n"
       "telos:\n  short_term: [\"learn the names of the stars\"]\n  long_term: [\"understand the night sky\"]\n")

PRIOR = [  # (memory_type, content, importance, source_did, location, tick, created_at)
    ("observation", "Vega is bright in summer", 6.0, "", "", 1, "2026-12-01T08:00:00+00:00"),
    ("conversation", "June said the stars have names", 5.0, "did:noesis:nous:june", "Agora", 2, "2026-12-01T08:10:00+00:00"),
    ("event", "Lesson: failed 'count the stars' — too many", 7.0, "", "", 3, "2026-12-01T09:00:00+05:30"),
    ("reflection", "Names help me remember the sky.", 8.0, "", "", 4, "2026-12-01 10:00:00"),
]

TASKS = '{"tasks": ["find Vega in the sky", "  ", "find Deneb", "draw the summer triangle"]}'


def _decide(action: dict[str, Any]) -> dict[str, Any]:
    return _ollama_reply(json.dumps(action))


# Kai on consecutive ticks: the planner at 1, decisions at 2, 22, 42 … (20 apart), reflections when
# 20 ticks have been counted (20, 40, 60 …). The replies, in the order the steps ask for them.
_REFLECT = _ollama_reply
KAI_CHAT = [
    _ollama_reply(TASKS),                                                         # 1 planner
    _decide({"action": "work_task", "note": "looked east", "completed": False}),  # 2 decision
    _REFLECT("I keep looking east.\nWIKI_UPDATE: Vega"),                         # 20 reflection
    _decide({"action": "work_task", "note": "found it", "completed": True}),      # 22
    _REFLECT("  Patience pays.  "),                                               # 40
    _decide({"action": "speak", "text": "  The sky is wide  "}),                  # 42
    _t(500, "boom"), _t(500, "boom"),                                             # 60: the reflection fails on both models
    _decide({"action": "rest", "note": "tired eyes"}),                            # 62
    _REFLECT("A plain reflection, no wiki line."),                                # 80
    _ollama_reply("not json at all"),                                             # 82: an unreadable decision
    _REFLECT("WIKI_UPDATE: only a title"),                                        # 100
    _decide({"action": "move", "to": "agora"}),                                   # 102: nowhere to go off the Grid
    _REFLECT(""),                                                                 # 120: an empty reflection
    _decide({"action": "work_task", "note": {"x": 1}, "completed": True}),        # 122
    _REFLECT("Two stars found.\nWIKI_UPDATE: Deneb\nWIKI_UPDATE: twice"),        # 140
    _decide({"action": "rest", "note": ""}),                                      # 142: rest with no note
    _REFLECT("Still the triangle."),                                              # 160
    _decide({"action": "work_task", "note": "again", "completed": "yes"}),        # 162: "yes" is not true
    _decide({"action": "work_task", "completed": False}),                         # 201
    _decide({"action": "work_task", "note": "gave up", "completed": False}),      # 222: third attempt, task fails
    _ollama_reply('{"tasks": ["look again"]}'),                                   # 223 planner: the ledger is dry
]
CLAUDE_UP = _claude_reply("h")   # the rest gate's probe and the router's check are one-token calls

SCENARIOS: list[dict[str, Any]] = [
    {"name": "kai_ollama", "yaml": KAI, "nous_name": "kai", "data_dir": True, "memories": PRIOR,
     "env": {"LLM_PROVIDER": "ollama", "LLM_MODEL": "qwen3:4b"},
     "script": {"GET /api/tags": [TAGS_OK], "POST /api/chat": KAI_CHAT},
     "ticks": [*range(1, 166), 201, 202, 222, 223]},
    {"name": "monk_reflects", "yaml": "identity: {name: Monk}\ntelos:\n  earn_money: false\n", "nous_name": "monk",
     "data_dir": True, "memories": PRIOR, "env": {"LLM_PROVIDER": "ollama", "LLM_MODEL": "gpt-oss:20b"},
     "script": {"GET /api/tags": [TAGS_OK], "POST /api/chat": [_ollama_reply("Stillness.\nWIKI_UPDATE: Silence")]},
     "ticks": list(range(1, 45))},
    {"name": "kai_model_down_then_up", "yaml": KAI, "nous_name": "kai", "data_dir": True, "memories": [],
     "env": {"LLM_PROVIDER": "ollama", "LLM_MODEL": "qwen3:4b"},
     "script": {"GET /api/tags": [_t(500, ""), _t(500, ""), _t(500, ""), TAGS_OK],
                "POST /api/chat": [_ollama_reply('{"tasks": []}'), _decide({"action": "speak", "text": "hello"})]},
     "ticks": [1, 2, 3, 4, 5, 25, 203, 204]},  # 203: 199 ticks after the plan, a decision; 204: the planner again
    {"name": "sky_claude", "yaml": KAI.replace("Kai", "Sky"), "nous_name": "sky", "data_dir": True, "memories": PRIOR,
     "env": {"LLM_PROVIDER": "claude"},
     "script": {"POST /v1/messages": [
         CLAUDE_UP, CLAUDE_UP, _claude_reply(TASKS),
         CLAUDE_UP, CLAUDE_UP, _claude_reply('{"action": "work_task", "note": "seen", "completed": true}'),
         CLAUDE_UP, CLAUDE_UP, _claude_reply("Claude reflects.\nWIKI_UPDATE: Sky"),
     ]},
     "ticks": list(range(1, 21))},
    {"name": "kai_no_data_dir", "yaml": KAI, "nous_name": "kai", "data_dir": False, "memories": [],
     "env": {"LLM_PROVIDER": "ollama", "LLM_MODEL": "qwen3:4b"},
     "script": {"GET /api/tags": [TAGS_OK], "POST /api/chat": [_ollama_reply(TASKS),
                                                              _decide({"action": "work_task", "note": "ok", "completed": True})]},
     "ticks": [1, 2, 3]},
]


def _mask(text: str, url: str, given_minutes: set[str]) -> str:
    text = NOW_FORM.sub(NOW, text.replace(url, "{stub}"))
    return MINUTE.sub(lambda m: m.group(0) if m.group(1) in given_minutes else f"[{NOW}]", text)


def _minute(created_at: str) -> str:
    from datetime import datetime  # noqa: PLC0415

    return datetime.fromisoformat(created_at).strftime("%Y-%m-%d %H:%M")


def _brain_task(task: asyncio.Task) -> bool:
    """A background step the Brain started (planner, decision, reflection, synopsis, lore poll), not
    one of the scripted server's connection tasks, which live as long as a kept-alive connection."""
    name = getattr(task.get_coro(), "__qualname__", "")
    return "BrainHandler" in name or name.endswith("_poll")


async def _settle() -> None:
    """Let the tick's background steps finish (they start once the tick returns)."""
    for _ in range(20):
        await asyncio.sleep(0)
        pending = [t for t in asyncio.all_tasks() if t is not asyncio.current_task() and _brain_task(t)]
        if not pending:
            return
        await asyncio.gather(*pending, return_exceptions=True)
    raise RuntimeError("background steps did not settle")


async def _run(spec: dict[str, Any], data_dir: Path | None) -> dict[str, Any]:
    stub = Stub(spec["script"])
    url = await stub.start()
    env = spec["env"]
    provider = env.get("LLM_PROVIDER", "ollama")
    model = env.get("LLM_MODEL", "qwen3:4b")
    sdk_env = {"ANTHROPIC_API_KEY": CLAUDE_KEY, "ANTHROPIC_BASE_URL": url} if provider != "ollama" else {}
    given = {_minute(m[6]) for m in spec["memories"]}
    with _env({"NOUS_DID": None, **sdk_env}):
        app = create_brain_app(nous_name=spec["nous_name"], config_data=yaml.safe_load(spec["yaml"]) or {},
                               data_dir=str(data_dir) if data_dir else None, llm_provider=provider, ollama_host=url,
                               small_model_override=model, primary_model_override=model, large_model_override=model)
        handler = app.handler
        assert handler.use_own_clock()
        safe = handler.did.replace(":", "_")
        if data_dir is not None and spec["memories"]:
            conn = sqlite3.connect(data_dir / "nous.db")
            conn.executemany("INSERT INTO memories (memory_type, content, importance, source_did, location, tick, created_at)"
                             " VALUES (?, ?, ?, ?, ?, ?, ?)", spec["memories"])
            conn.commit()
            conn.close()
        steps = []
        seen = 0
        try:
            for tick in spec["ticks"]:
                await handler.own_tick({"tick": tick, "epoch": 0})
                await _settle()
                sent = stub.requests[seen:]
                seen = len(stub.requests)
                h = compute_pre_deletion_state_hash(handler)
                step: dict[str, Any] = {
                    "tick": tick,
                    "sent": [{"method": r["method"], "path": r["path"], "body": _mask(r["body"], url, given)} for r in sent],
                    "state": _mask(json.dumps(handler.get_state()), url, given),
                    "hashes": [h["psyche_hash"], h["thymos_hash"], h["telos_hash"], h["memory_stream_hash"]],
                }
                if data_dir is not None:
                    givens = {m[6] for m in spec["memories"]}
                    rows = _rows(data_dir / "nous.db")["memories"]
                    at = rows["columns"].index("created_at")
                    for r in rows["rows"]:
                        if r[at] not in givens:
                            r[at] = NOW if NOW_FORM.fullmatch(r[at]) else r[at]
                    step["memories"] = rows["rows"]
                    step["ledger"] = _rows(data_dir / f"ledger_{safe}.db")["goal_tasks"]["rows"]
                steps.append(step)
        finally:
            await stub.stop()
        env_for_rust = {**env}
        if provider == "ollama":
            env_for_rust["OLLAMA_HOST"] = "{stub}"
        else:
            env_for_rust["ANTHROPIC_API_KEY"] = CLAUDE_KEY
            env_for_rust["ANTHROPIC_BASE_URL"] = "{stub}"
        return {"name": spec["name"], "yaml": spec["yaml"], "nous_name": spec["nous_name"], "did": handler.did,
                "data_dir": spec["data_dir"], "env": env_for_rust, "memories": spec["memories"], "script": spec["script"],
                "steps": steps}


def ticks_mind_fixture() -> dict[str, Any]:
    quiet = [logging.getLogger(n) for n in ("noesis_brain.rpc.handler", "noesis_brain.llm.router", "anthropic")]
    for logger in quiet:
        logger.disabled = True
    try:
        out = []
        for spec in SCENARIOS:
            with tempfile.TemporaryDirectory() as tmp:
                data_dir = Path(tmp) / "brain-data" if spec["data_dir"] else None
                out.append(asyncio.run(_run(spec, data_dir)))
        return {"now_form": NOW_FORM.pattern, "scenarios": out}
    finally:
        for logger in quiet:
            logger.disabled = False
