"""Differential property test: a local Nous's tool cycle in the Rust Brain does what the Python Brain's
does (P-TOOLLOOP-04; the inputs also exercise P-TOOLLOOP-01 … 03).

Hypothesis generates a Nous (a goal or none), stand-in tools with fixed answers (long ones, failing
ones), the model's tool-loop turns (calls to known and unknown tools with any input, texts of any
length and shape, loops that never end) and a tick run that reaches past curiosity 0.6 (about tick
500) with gaps after it. The Python Brain runs in-process with its tool registry replaced by the same
stand-ins; the Rust program ``noesis-brain-replay`` runs with them as its tools. After every tick,
``/local/state`` and the four state hashes must match; each kind of request to the model must match in
order; in the end every memory row.

Needs NOESIS_BRAIN_RS_REPLAY_BIN (else skipped; CI builds it). Seed: PBT_SEED (printed).
Cases: PBT_CASES (default 1000). A reflection's answer is held 40 ms (see ``HeldStub``).
"""
from __future__ import annotations

import asyncio
import json
import logging
import os
import random
import sqlite3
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
from scripts.parity_mind import NOW, NOW_FORM, _settle
from scripts.parity_tool_cycle import TOOLS, ToolStub, registry

SEED = int(os.environ.get("PBT_SEED") or random.SystemRandom().randrange(2**32))
CASES = int(os.environ.get("PBT_CASES") or 1000)
REPLAY = os.environ.get("NOESIS_BRAIN_RS_REPLAY_BIN", "")

pytestmark = pytest.mark.skipif(not REPLAY, reason="NOESIS_BRAIN_RS_REPLAY_BIN (the Rust replay program) is not set")

pbt = settings(max_examples=CASES, deadline=None, database=None,
               suppress_health_check=[HealthCheck.too_slow, HealthCheck.data_too_large])


@pytest.fixture(scope="module", autouse=True)
def _print_seed(pytestconfig):
    pytestconfig.get_terminal_writer().line(f"\n[pbt] tool cycle differential: seed={SEED} cases={CASES}")
    quiet = [logging.getLogger(n) for n in ("noesis_brain.rpc.handler", "noesis_brain.llm.router", "aiohttp.access")]
    for logger in quiet:
        logger.disabled = True
    yield
    for logger in quiet:
        logger.disabled = False


def test_the_named_program_exists() -> None:
    assert Path(REPLAY).is_file(), f"NOESIS_BRAIN_RS_REPLAY_BIN={REPLAY} is not a file"


TEXT = st.text(alphabet=st.characters(blacklist_categories=("Cs", "Cn")), max_size=20)
LONG = st.builds(lambda w, n: w * n, st.sampled_from(["ab ", "星", "x"]), st.integers(300, 1200))


@st.composite
def answers(draw: Any) -> dict[str, str]:
    def one() -> str:
        a = draw(st.one_of(TEXT, LONG, st.just("found {input}")))
        return ("!" + a) if draw(st.integers(0, 4)) == 0 else a
    return {"web_search": one(), "web_fetch": one()}


@st.composite
def turn(draw: Any) -> str:
    if draw(st.integers(0, 2)) == 0:
        content = draw(st.one_of(TEXT, LONG, st.just(""), st.just(["a"]), st.just(3)))
        return json.dumps({"message": {"role": "assistant", "content": content}, "done": True})
    calls = []
    for _ in range(draw(st.integers(1, 3))):
        name = draw(st.sampled_from(["web_search", "web_fetch", "dance", "web_search"]))
        args = draw(st.one_of(st.dictionaries(st.sampled_from(["query", "url", "x"]), TEXT, max_size=2), TEXT))
        calls.append({"function": {"name": name, "arguments": args}})
    return json.dumps({"message": {"role": "assistant", "content": draw(TEXT), "tool_calls": calls}, "done": True})


@st.composite
def ticks(draw: Any) -> list[int]:
    # curiosity reaches 0.6 at about the 502nd tick; the gaps after it reach past the 50-tick cooldown
    out = list(range(1, 501))
    t = 500
    for g in draw(st.lists(st.integers(1, 30), min_size=5, max_size=12)):
        t += g
        out.append(t)
    return out


NOUS = "identity: {name: Kai}\ntelos:\n  short_term: [\"learn the names of the stars\"]\n  earn_money: false\n"
NO_GOALS = "identity: {name: Mo}\ntelos:\n  earn_money: false\n"


class HeldStub(ToolStub):
    """The recorder's server, holding a reflection's answer 40 ms: a reflection and a tool cycle may run
    side by side, and the hold keeps their memories in one order in both Brains."""

    async def _handle(self, request):  # type: ignore[no-untyped-def]
        body = await request.read()
        if b"Review these recent experiences" in body:
            await asyncio.sleep(0.04)
        request._read_bytes = body  # aiohttp keeps the body it read
        return await super()._handle(request)


def _memories(path: Path) -> list[list[Any]]:
    conn = sqlite3.connect(path)
    rows = [list(r) for r in conn.execute("SELECT * FROM memories ORDER BY rowid")]
    conn.close()
    for r in rows:
        r[-1] = NOW if NOW_FORM.fullmatch(r[-1]) else r[-1]
    return rows


def _kind(r: dict[str, str]) -> str:
    if '"tools":' in r["body"]:
        return "tools"
    return "probe" if r["path"] == "/api/tags" else "other"


async def _python(config: str, ans: dict[str, str], turns: list[str], tick_list: list[int], data_dir: Path):
    stub = HeldStub("ollama", turns)
    url = await stub.start()
    try:
        with _env({"NOUS_DID": None, "NOUS_HOME": None}):
            app = create_brain_app(nous_name="kai", config_data=yaml.safe_load(config), data_dir=str(data_dir),
                                   llm_provider="ollama", ollama_host=url, small_model_override="qwen3:4b",
                                   primary_model_override="qwen3:4b", large_model_override="qwen3:4b")
            handler = app.handler
            assert handler.use_own_clock()  # switches the handler to its own clock, as the Brain does at start
            handler._tool_registry = registry(ans)
            out = []
            for t in tick_list:
                await handler.own_tick({"tick": t, "epoch": 0})
                await _settle()
                for _ in range(5):
                    pending = [x for x in asyncio.all_tasks() if x is not asyncio.current_task()
                               and "BrainHandler" in getattr(x.get_coro(), "__qualname__", "")]
                    if not pending:
                        break
                    await asyncio.gather(*pending, return_exceptions=True)
                h = compute_pre_deletion_state_hash(handler)
                out.append((NOW_FORM.sub(NOW, json.dumps(handler.get_state()).replace(url, "{stub}")),
                            [h["psyche_hash"], h["thymos_hash"], h["telos_hash"], h["memory_stream_hash"]]))
            return out, [{**r, "body": r["body"].replace(url, "{stub}")} for r in stub.requests], handler.did
    finally:
        await stub.stop()


async def _rust(config: str, did: str, ans: dict[str, str], turns: list[str], tick_list: list[int], data_dir: Path,
                request: Path):
    stub = HeldStub("ollama", turns)
    url = await stub.start()
    try:
        request.write_text(json.dumps({"yaml": config, "did": did, "data_dir": str(data_dir), "ticks": tick_list,
                                       "env": {"LLM_PROVIDER": "ollama", "LLM_MODEL": "qwen3:4b", "OLLAMA_HOST": url},
                                       "tool_specs": TOOLS, "tool_answers": ans}), encoding="utf-8")
        proc = await asyncio.create_subprocess_exec(REPLAY, str(request), stdout=asyncio.subprocess.PIPE,
                                                    stderr=asyncio.subprocess.PIPE)
        out, err = await asyncio.wait_for(proc.communicate(), timeout=120)
        assert proc.returncode == 0, err.decode()
        rust = [(NOW_FORM.sub(NOW, s["state"].replace(url, "{stub}")), s["hashes"]) for s in json.loads(out)]
        return rust, [{**r, "body": r["body"].replace(url, "{stub}")} for r in stub.requests]
    finally:
        await stub.stop()


@seed(SEED)
@pbt
@given(config=st.sampled_from([NOUS, NO_GOALS]), ans=answers(), turns=st.lists(turn(), min_size=1, max_size=8),
       tick_list=ticks())
def test_p_toolloop_04_the_rust_tool_cycle_does_what_python_does(config, ans, turns, tick_list) -> None:
    with tempfile.TemporaryDirectory() as tmp:
        py_dir, rs_dir = Path(tmp) / "py", Path(tmp) / "rs"
        python, py_sent, did = asyncio.run(_python(config, ans, turns, tick_list, py_dir))
        rust, rs_sent = asyncio.run(_rust(config, did, ans, turns, tick_list, rs_dir, Path(tmp) / "request.json"))
        cycles = sum(1 for r in py_sent if _kind(r) == "tools")
        event(f"tool-loop turns: {min(cycles, 6)}")
        for k in ("tools", "probe", "other"):
            assert [r for r in rs_sent if _kind(r) == k] == [r for r in py_sent if _kind(r) == k], f"{k} requests"
        for t, (p, r) in zip(tick_list, zip(python, rust, strict=True)):
            assert r[0] == p[0], f"tick {t}: /local/state\npython: {p[0]}\nrust:   {r[0]}"
            assert r[1] == p[1], f"tick {t}: state hashes"
        assert _memories(rs_dir / "nous.db") == _memories(py_dir / "nous.db"), "memories"
