"""Parity fixture for a Nous's hooks wired into its Brain (Rust port piece P4L step 4, D-MIND-11).

``hooks_wired``: a Nous on its own clock with a home folder (``NOUS_HOME``) holding ``hooks.json``. The
Brain starts its hooks as ``__main__._start_hooks`` does (BrainStart fired once), then ticks; the hooks
fire where the Python Brain fires them: Tick at the head of a tick, ReminderFired after a reminder's
memory, TaskCompleted after a finished task's memory, ChatReceived when a chat message has stirred the
mood. Command hooks run ``cat`` (the memory is the event JSON the hook was given) or ``echo``; prompt
hooks ask the Nous's model (a scripted server).

After the hooks start and after every tick or chat (background steps and hooks finished) it records
every request the model server was sent, ``/local/state``, the four state hashes and the memory rows.
Hooks are scheduled so that no two memories are written side by side in one tick (Python's own order
would then depend on which process ends first).
"""
from __future__ import annotations

import asyncio
import json
import logging
import sqlite3
import tempfile
from pathlib import Path
from typing import Any

import yaml

from noesis_brain.__main__ import create_brain_app
from noesis_brain.llm.base import LLMError
from noesis_brain.state_hash import compute_pre_deletion_state_hash

from scripts.parity_chat import TAGS_OK, Stub, _env, _ollama_reply, _t
from scripts.parity_local import _rows
from scripts.parity_mind import KAI, NOW, NOW_FORM, _mask, _settle

CAT = {"type": "command", "command": "cat"}

QUIET_HOOKS = {"hooks": {
    "BrainStart": [{"hooks": [{"type": "command", "command": "echo started"}]}],
    "Tick": [{"every": 5, "hooks": [CAT]}],
    "ReminderFired": [{"matcher": "water", "hooks": [CAT]}],
    "ChatReceived": [{"hooks": [CAT, {"type": "command", "command": "exit 1"}]}],
}}
# reminders the Nous set itself: due at ticks 3 and 8 (the Tick hook runs at 1, 6, 11 …); one the
# ReminderFired matcher does not take
REMINDERS = [("reminder", json.dumps({"note": "water the roses", "due_tick": 3}), 2, 5, "pending", ""),
             ("reminder", json.dumps({"note": "look at the sky", "due_tick": 8}), 7, 5, "pending", "")]

PROMPT_HOOKS = {"hooks": {
    "BrainStart": [{"hooks": [{"type": "prompt", "prompt": "You just woke up. Say one word."}]}],
    "Tick": [{"every": 4, "hooks": [{"type": "prompt", "prompt": "Note the time.", "timeout": 20}]}],
}}

MIND_HOOKS = {"hooks": {"TaskCompleted": [{"matcher": "Vega", "hooks": [CAT]}]}}
TASKS = '{"tasks": ["find Vega in the sky", "find Deneb"]}'
DONE = '{"action": "work_task", "note": "there it is", "completed": true}'

NO_GOALS = "identity: {name: Mo}\ntelos:\n  earn_money: false\n"

SCENARIOS: list[dict[str, Any]] = [
    {"name": "quiet_hooks", "yaml": KAI, "nous_name": "kai", "hooks": QUIET_HOOKS, "tasks": REMINDERS,
     "env": {"LLM_PROVIDER": "ollama", "LLM_MODEL": "qwen3:4b"},
     "script": {"GET /api/tags": [_t(500, "down")], "POST /api/chat": [_t(500, "down")]},
     # a chat after tick 4: the model is down, the ChatReceived hook still runs
     "steps": [*range(1, 5), "chat:Hello, are you there?", *range(5, 13)]},
    {"name": "prompt_hooks", "yaml": NO_GOALS, "nous_name": "mo", "hooks": PROMPT_HOOKS, "tasks": [],
     "env": {"LLM_PROVIDER": "ollama", "LLM_MODEL": "qwen3:4b"},
     "script": {"GET /api/tags": [TAGS_OK], "POST /api/chat": [_ollama_reply("  Awake.  "), _ollama_reply("It is late.")]},
     "steps": list(range(1, 10))},
    {"name": "task_completed", "yaml": KAI, "nous_name": "kai", "hooks": MIND_HOOKS, "tasks": [],
     "env": {"LLM_PROVIDER": "ollama", "LLM_MODEL": "qwen3:4b"},
     "script": {"GET /api/tags": [TAGS_OK], "POST /api/chat": [_ollama_reply(TASKS), _ollama_reply(DONE)]},
     "steps": [1, 2, 22]},
    {"name": "invalid_hooks", "yaml": KAI, "nous_name": "kai", "hooks": {"hooks": {"Tick": [{"every": 0, "hooks": [CAT]}]}},
     "tasks": [], "env": {"LLM_PROVIDER": "ollama", "LLM_MODEL": "qwen3:4b"},
     "script": {"GET /api/tags": [_t(500, "down")]}, "steps": [1, 2, 3]},
]


DRAIN_LIMIT = 60.0


async def _drain(handler: Any) -> None:
    await _settle()
    hooks = getattr(handler, "_hooks", None)
    if hooks is None:
        return
    # Every hook has its own timeout, so the hooks end; wait in slices (never cancelling them) and, past
    # the limit, fail saying what is left instead of hanging. A CI run once spun in `HookEngine.drain`.
    loop = asyncio.get_running_loop()
    deadline = loop.time() + DRAIN_LIMIT
    seen = 0
    while hooks._tasks:
        seen += 1
        if loop.time() > deadline:
            left = [(t.get_name(), t.done(), getattr(t.get_coro(), "__qualname__", "?")) for t in list(hooks._tasks)]
            raise RuntimeError(f"hooks not drained after {DRAIN_LIMIT}s ({seen} rounds): running={sorted(hooks.running)} "
                               f"tasks={left}")
        await asyncio.wait(list(hooks._tasks), timeout=1.0)
        await asyncio.sleep(0)  # let finished tasks' callbacks take them out of the set


async def _run(spec: dict[str, Any], tmp: Path) -> dict[str, Any]:
    stub = Stub(spec["script"])
    url = await stub.start()
    data_dir, home = tmp / "brain-data", tmp / "home"
    home.mkdir()
    (home / "hooks.json").write_text(json.dumps(spec["hooks"]), encoding="utf-8")
    try:
        with _env({"NOUS_DID": None, "NOUS_HOME": str(home)}):
            app = create_brain_app(nous_name=spec["nous_name"], config_data=yaml.safe_load(spec["yaml"]) or {},
                                   data_dir=str(data_dir), llm_provider="ollama", ollama_host=url,
                                   small_model_override="qwen3:4b", primary_model_override="qwen3:4b",
                                   large_model_override="qwen3:4b")
            handler = app.handler
            assert handler.use_own_clock()
            safe = handler.did.replace(":", "_")
            if spec["tasks"]:
                conn = sqlite3.connect(data_dir / f"scheduler_{safe}.db")
                conn.executemany("INSERT INTO scheduled_tasks (nous_did, kind, payload, due_tick, priority, status, reason)"
                                 " VALUES (?, ?, ?, ?, ?, ?, ?)", [(handler.did, *t) for t in spec["tasks"]])
                conn.commit()
                conn.close()
            app._start_hooks()
            await _drain(handler)
            steps = []
            seen = 0

            def record(step: Any) -> dict[str, Any]:
                nonlocal seen
                sent = stub.requests[seen:]
                seen = len(stub.requests)
                h = compute_pre_deletion_state_hash(handler)
                rows = _rows(data_dir / "nous.db")["memories"]
                at = rows["columns"].index("created_at")
                for r in rows["rows"]:
                    r[at] = NOW if NOW_FORM.fullmatch(r[at]) else r[at]
                return {"step": step,
                        "sent": [{"method": r["method"], "path": r["path"], "body": _mask(r["body"], url, set())} for r in sent],
                        "state": _mask(json.dumps(handler.get_state()), url, set()),
                        "hashes": [h["psyche_hash"], h["thymos_hash"], h["telos_hash"], h["memory_stream_hash"]],
                        "memories": rows["rows"]}

            steps.append(record("start"))
            for step in spec["steps"]:
                if isinstance(step, str):
                    try:
                        await handler.local_chat(step.removeprefix("chat:"), [])
                    except LLMError:
                        pass
                else:
                    await handler.own_tick({"tick": step, "epoch": 0})
                await _drain(handler)
                steps.append(record(step))
            if getattr(handler, "_hooks", None) is not None:
                await handler._hooks.close()
    finally:
        await stub.stop()
    return {"name": spec["name"], "yaml": spec["yaml"], "nous_name": spec["nous_name"], "did": handler.did,
            "hooks": spec["hooks"], "tasks": [list(t) for t in spec["tasks"]],
            "env": {**spec["env"], "OLLAMA_HOST": "{stub}"}, "script": spec["script"], "steps": steps}


def hooks_wired_fixture() -> dict[str, Any]:
    quiet = [logging.getLogger(n) for n in ("noesis_brain.rpc.handler", "noesis_brain.llm.router", "noesis_brain.hooks.engine")]
    for logger in quiet:
        logger.disabled = True
    try:
        out = []
        for spec in SCENARIOS:
            with tempfile.TemporaryDirectory() as tmp:
                out.append(asyncio.run(_run(spec, Path(tmp))))
        return {"now_form": NOW_FORM.pattern, "scenarios": out}
    finally:
        for logger in quiet:
            logger.disabled = False
