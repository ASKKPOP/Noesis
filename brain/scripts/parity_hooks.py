"""Record the hooks contract (D-MIND-11) for the Rust port: `hooks.json`.

What the Python Brain's hooks (brain/src/noesis_brain/hooks/) decide, as data:

- parse:    a hooks.json text → valid or not, and the hooks it holds (P-HOOKS-01)
- match:    a matcher and a subject → runs or not (P-HOOKS-06)
- schedule: Tick hooks with `every`, ticks with gaps, which hooks are busy → which start (P-HOOKS-02/03)
- decide:   a PreToolUse command outcome or prompt reply → the block reason or none (P-HOOKS-04)
- payload:  an event → the JSON text a command hook reads on stdin
- kept:     a command's exit and output, or a prompt's reply → the memory written (P-HOOKS-05)

Deterministic: a fixed seed, no clock, no processes. Matchers use only the part of Python's regular
expressions the Rust `regex` crate shares (no look-around, no back-references); see parity/README.md.
"""
from __future__ import annotations

import asyncio
import json
import random
from pathlib import Path
from typing import Any

from noesis_brain.hooks.config import EVENTS, HooksError, matches, parse_hooks
from noesis_brain.hooks.engine import BLOCK_EXIT, OUTPUT_MAX, CommandResult, HookEngine

SEED = 20261202


def _config_json(cfg: Any) -> list[Any]:
    return [[event, [{"matcher": g.matcher, "every": g.every,
                      "hooks": [{"type": h.type, "text": h.text, "timeout": h.timeout} for h in g.hooks]}
                     for g in groups]] for event, groups in cfg.groups.items()]


def _docs(rng: random.Random, n: int) -> list[str]:
    texts = ["echo hi", "", "   ", "　", "./note.sh", "think about it", 5, None]
    types = ["command", "prompt", "shell", 3, None]
    timeouts = [1, 30, 0, -1, 300, 300.0, 300.5, 0.25, True, "30", None, 10**30, -(10**30), "NaN"]
    everies = [1, 20, 0, -3, True, "5", None, 10**30, 2.0]
    matchers = ["*", "", "web_.*", "(", "^chat$", "a|b", "[", 7, None, "remind", "\\d+", "x{2,}"]
    events = [*EVENTS, "Nope", "tick"]
    out: list[str] = []
    for _ in range(n):
        groups: dict[str, Any] = {}
        for _ in range(rng.randint(0, 3)):
            event = rng.choice(events)
            gs = []
            for _ in range(rng.randint(0, 2)):
                g: dict[str, Any] = {"hooks": []}
                for _ in range(rng.randint(0, 3)):
                    h: dict[str, Any] = {"type": rng.choice(types)}
                    key = rng.choice(["command", "prompt", "command", "both"])
                    if key == "both":
                        h["command"], h["prompt"] = rng.choice(texts), rng.choice(texts)
                    else:
                        h[key] = rng.choice(texts)
                    if rng.random() < 0.5:
                        h["timeout"] = rng.choice(timeouts)
                    g["hooks"].append(h)
                if rng.random() < 0.15:
                    g["hooks"] = rng.choice([None, "x", {}])
                if rng.random() < 0.5:
                    g["matcher"] = rng.choice(matchers)
                if rng.random() < (0.6 if event == "Tick" else 0.1):
                    g["every"] = rng.choice(everies)
                gs.append(g if rng.random() > 0.05 else rng.choice([None, 1, "g"]))
            groups[event] = gs if rng.random() > 0.05 else {"not": "a list"}
        doc: Any = {"hooks": groups}
        r = rng.random()
        if r < 0.05:
            doc = rng.choice([[], None, "hooks", {"hooks": []}, {"nohooks": {}}])
        text = json.dumps(doc, ensure_ascii=False)
        if r > 0.97:
            text = text[: max(1, len(text) // 2)]  # broken JSON
        if r > 0.93 and "NaN" in text:
            text = text.replace('"NaN"', "NaN")
        out.append(text)
    return out


def _parse_cases(rng: random.Random) -> list[dict[str, Any]]:
    cases = []
    for text in _docs(rng, 600):
        try:
            cfg = parse_hooks(json.loads(text))
            cases.append({"text": text, "valid": True, "config": _config_json(cfg)})
        except (HooksError, ValueError):
            cases.append({"text": text, "valid": False, "config": None})
    return cases


def _match_cases(rng: random.Random) -> list[dict[str, Any]]:
    pats = [None, "", "*", "web_", "^web_fetch$", "fetch|search", "[a-c]+", "\\d", "x{2,}", "^$", "é", "(?i)WEB",
            "run_code", ".", "a.c", "\\w+_\\w+"]
    subjects = ["web_fetch", "web_search", "run_code", "", "abc", "ABC", "xx", "x", "café", "remind me", "42",
                "WEB_FETCH", "a\nc", "a_c"]
    return [{"matcher": p, "subject": s, "result": matches(None if p in (None, "", "*") else p, s)}
            for p in pats for s in subjects]


def _schedule_cases(rng: random.Random) -> list[dict[str, Any]]:
    cases = []
    for _ in range(300):
        everies = [rng.randint(1, 12) for _ in range(rng.randint(1, 3))]
        cfg = parse_hooks({"hooks": {"Tick": [{"every": e, "hooks": [{"type": "command", "command": f"h{i}"}]}
                                              for i, e in enumerate(everies)]}})
        started: list[tuple[str, int, int]] = []
        eng = HookEngine(cfg, Path("/"), nous="n", model=lambda: None, remember=lambda t, k: None)
        eng._launch = lambda key, hook, event, tick, fields: started.append(key)  # type: ignore[method-assign]
        tick = rng.randint(0, 5)
        steps = []
        for _ in range(rng.randint(1, 25)):
            tick += rng.randint(1, 8)
            busy = sorted(i for i in range(len(everies)) if rng.random() < 0.3)
            eng._running = {("Tick", i, 0) for i in busy}
            before = len(started)
            eng.on_tick(tick)
            steps.append({"tick": tick, "busy": busy, "starts": sorted(k[1] for k in started[before:])})
        cases.append({"every": everies, "steps": steps})
    return cases


def _decide_cases(rng: random.Random) -> dict[str, list[dict[str, Any]]]:
    async def by_command(code: int | None, err: str, timed_out: bool) -> str | None:
        async def run(*_a: Any) -> CommandResult:
            return CommandResult(code, "", err, timed_out)
        cfg = parse_hooks({"hooks": {"PreToolUse": [{"hooks": [{"type": "command", "command": "x"}]}]}})
        return await HookEngine(cfg, Path("/"), nous="n", model=lambda: None, remember=lambda t, k: None,
                                run=run).pre_tool("t", {}, 0)

    class Reply:
        def __init__(self, text: str) -> None:
            self.text = text

        async def generate(self, *_a: Any, **_k: Any) -> Any:
            return self

    async def by_prompt(reply: str) -> str | None:
        cfg = parse_hooks({"hooks": {"PreToolUse": [{"hooks": [{"type": "prompt", "prompt": "ok?"}]}]}})
        return await HookEngine(cfg, Path("/"), nous="n", model=lambda: Reply(reply),
                                remember=lambda t, k: None).pre_tool("t", {}, 0)

    errs = ["", "  ", "no fetching\n", " blocked: private site ", "　x　", "é"]
    command = [{"code": c, "stderr": e, "timed_out": False, "reason": asyncio.run(by_command(c, e, False))}
               for c in [None, 0, 1, 2, 3, 127, 255, -9] for e in errs]
    command += [{"code": None, "stderr": "timed out", "timed_out": True,
                 "reason": asyncio.run(by_command(None, "timed out", True))}]
    replies = ['{"ok": false}', '{"ok": false, "reason": "too risky"}', '{"ok": true}', '{"ok": 0}',
               '{"ok": false, "reason": 5}', '{"ok": false, "reason": ""}', '{"ok": null}', "no json here",
               'sure {"ok": false, "reason": "x"} done', '{"ok": false} and {"ok": true}', "{", "}{",
               '[{"ok": false}]', '{"ok": false, "reason": ["a"]}', '{"ok":false,"ok":true}',
               '{"ok":true,"ok":false,"reason":"last wins"}', '{"ok": false, "reason": "é ✓"}', "", "   ",
               '{"ok": NaN}', '{"ok": false, "reason": null}']
    prompt = [{"reply": r, "reason": asyncio.run(by_prompt(r))} for r in replies]
    return {"command": command, "prompt": prompt}


def _payload_cases() -> list[dict[str, Any]]:
    eng = HookEngine(parse_hooks({"hooks": {}}), Path("/"), nous="did:noesis:nous:sophia", model=lambda: None,
                     remember=lambda t, k: None)
    samples = [
        ("BrainStart", 0, {}),
        ("Tick", 120, {}),
        ("ChatReceived", 7, {"message": "remind me — café ✓ \"quoted\" \\ \n tab\t"}),
        ("PreToolUse", 3, {"tool": "web_fetch", "input": {"url": "https://x.example/a?b=1", "n": 2, "f": 1.5,
                                                          "big": 10**25, "flag": True, "none": None,
                                                          "list": [1, "two", 3.0e-7]}}),
        ("PostToolUse", 3, {"tool": "web_search", "input": {}, "output": "result\u0001", "is_error": False}),
        ("ReminderFired", 9, {"note": "water the plants"}),
        ("TaskCompleted", 11, {"task": "read", "goal": "Learn"}),
    ]
    return [{"event": e, "nous": "did:noesis:nous:sophia", "tick": t, "fields": f,
             "text": eng._payload(e, t, f)} for e, t, f in samples]


def _kept_cases() -> list[dict[str, Any]]:
    async def command(event: str, code: int | None, out: str) -> list[str]:
        kept: list[str] = []

        async def run(*_a: Any) -> CommandResult:
            return CommandResult(code, out[:OUTPUT_MAX], "", False)
        cfg = parse_hooks({"hooks": {event: [{"hooks": [{"type": "command", "command": "x"}]}]}})
        eng = HookEngine(cfg, Path("/"), nous="n", model=lambda: None, remember=lambda t, k: kept.append(t), run=run)
        eng.fire(event, "", 1, {})
        await eng.drain()
        return kept

    outs = ["", "  ", "ok", "  ok \n", "x" * 5000, "é" * 4100, "　y　", "line1\nline2"]
    cases = []
    for event in ["ChatReceived", "TaskCompleted"]:
        for code in [0, 1, 2, None]:
            for out in outs:
                kept = asyncio.run(command(event, code, out))
                cases.append({"event": event, "code": code, "stdout": out, "memory": kept[0] if kept else None})
    return cases


def hooks_fixture() -> dict[str, Any]:
    rng = random.Random(SEED)
    return {
        "constants": {"output_max": OUTPUT_MAX, "block_exit": BLOCK_EXIT, "events": list(EVENTS)},
        "parse": _parse_cases(rng),
        "match": _match_cases(rng),
        "schedule": _schedule_cases(rng),
        "decide": _decide_cases(rng),
        "payload": _payload_cases(),
        "kept": _kept_cases(),
    }
