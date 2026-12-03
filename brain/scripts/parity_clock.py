"""Parity fixture for a Nous's own clock (`own_clock.py`, D-MIND-10; Rust port piece P4L step 1).

``own_clock``: how the switch and the period are read, when a tick is due, how `clock.json` is read
(including damaged files) and written, the wait between looks, and whole runs of `run_own_clock` with
an injected clock: the ticks delivered and the file after every look.
"""
from __future__ import annotations

import asyncio
import logging
import tempfile
from pathlib import Path
from typing import Any

from noesis_brain.own_clock import (
    ClockState, load_state, look_wait, next_due, own_clock_enabled, parse_period, run_own_clock, save_state,
)

ENABLED = [None, "", "on", "ON", " on ", "\ton\n", "On", "off", "1", "yes", "onn", "o n"]
PERIODS = [None, "", "   ", "30", "5", "4.99", "3600", "3600.5", "1e3", " 60 ", "nan", "inf", "-5", "abc", "1_0",
           "١٢", "0x10", "12.5", "　45　", "1__0", "_10", "+7", "5.", ".5e2"]
NEXT_DUE = [  # (state or None, now, period)
    (None, 0.0, 30.0), (None, 1e12, 5.0),
    ((1, 1000.0), 1000.0, 30.0), ((1, 1000.0), 1029.999, 30.0), ((1, 1000.0), 1030.0, 30.0),
    ((1, 1000.0), 1089.5, 30.0), ((1, 1000.0), 999.0, 30.0), ((7, 1000.0), 1000.0 + 3600 * 24, 30.0),
    ((0, 5.5), 10.5, 5.0), ((3, 100.0), 103.5, 3.5), ((5, 1.0), 2.0, 3600.0),
]
FILES = [  # file text, or None for no file
    None, "", "not json", "[1, 2]", "{}", '{"tick": 4, "at": 900.25}', '{"tick": 4, "at": 900}', '{"tick": 4}',
    '{"tick": -1, "at": 5}', '{"tick": true, "at": 5}', '{"tick": 4.0, "at": 5}', '{"tick": 4, "at": "5"}',
    '{"tick": 4, "at": NaN}', '{"tick": 4, "at": Infinity}', '{"tick": 4, "at": false}', '{"tick": 99999999999, "at": 1.5}',
    '{"tick": 2, "at": 3, "extra": 1}', '{"at": 3}', 'null', '{"tick": 3, "tick": 8, "at": 1}', "﻿{}",
]
SAVES = [(1, 1764700000.123456), (2, 0.0), (7, 1e-7), (12, 1e22), (3, -5.5), (40, 1764700030.0)]
WAITS = [5.0, 30.0, 3600.0, 4.0, 61.0, 59.999, 2.0]
RUNS = [  # (initial file text or None, period, the wall time at each look)
    (None, 30.0, [1000.0, 1007.5, 1030.0, 1030.0, 1061.0, 1500.0, 1499.0, 1530.0, 9999.0]),
    ('{"tick": 10, "at": 2000.0}', 5.0, [2000.0, 2004.9, 2005.0, 1990.0, 2010.0, 2010.0, 2016.0]),
    ("garbage", 30.0, [100.0, 129.0, 130.0, 160.0]),
    ('{"tick": 5}', 30.0, [500.0, 530.0, 531.0]),
]


class _Stop(Exception):
    pass


async def _run(text: str | None, period: float, walls: list[float]) -> dict[str, Any]:
    with tempfile.TemporaryDirectory() as tmp:
        path = Path(tmp) / "clock.json"
        if text is not None:
            path.write_text(text, encoding="utf-8")
        looks: list[dict[str, Any]] = []
        clock = iter(walls)
        delivered: list[int] = []
        state = {"i": 0}

        def now() -> float:
            return walls[min(state["i"], len(walls) - 1)]

        async def deliver(params: dict[str, Any]) -> None:
            delivered.append(params["tick"])

        async def sleep(seconds: float) -> None:
            looks.append({"wall": now(), "delivered": list(delivered), "file": path.read_text(encoding="utf-8") if path.exists() else None,
                          "wait": seconds})
            state["i"] += 1
            if state["i"] >= len(walls):
                raise _Stop

        del clock
        try:
            await run_own_clock(deliver, path, period, now=now, sleep=sleep)
        except _Stop:
            pass
        return {"file": text, "period": period, "walls": walls, "looks": looks}


def own_clock_fixture() -> dict[str, Any]:
    logging.getLogger("noesis_brain.own_clock").disabled = True
    try:
        files = []
        for text in FILES:
            with tempfile.TemporaryDirectory() as tmp:
                path = Path(tmp) / "clock.json"
                if text is not None:
                    path.write_text(text, encoding="utf-8")
                s = load_state(path, 1000.5)
            files.append({"file": text, "now": 1000.5, "state": None if s is None else [s.tick, s.at]})
        saves = []
        for tick, at in SAVES:
            with tempfile.TemporaryDirectory() as tmp:
                path = Path(tmp) / "clock.json"
                save_state(path, ClockState(tick, at))
                saves.append({"tick": tick, "at": at, "text": path.read_text(encoding="utf-8")})
        return {
            "enabled": [{"raw": r, "on": own_clock_enabled(r)} for r in ENABLED],
            "periods": [{"raw": r, "period": parse_period(r)} for r in PERIODS],
            "next_due": [{"state": None if s is None else list(s), "now": n, "period": p,
                          "due": next_due(None if s is None else ClockState(*s), n, p)} for s, n, p in NEXT_DUE],
            "files": files,
            "saves": saves,
            "waits": [{"period": p, "wait": look_wait(p)} for p in WAITS],
            "runs": [asyncio.run(_run(*r)) for r in RUNS],
        }
    finally:
        logging.getLogger("noesis_brain.own_clock").disabled = False
