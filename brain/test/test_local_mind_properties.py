"""Differential property test: a local Nous's mind on its own clock in the Rust Brain does what the
Python Brain does (P-LOCALMIND-05; the inputs also exercise P-LOCALMIND-01 … 04).

Hypothesis generates a Nous (goals, or none), its first memories, and what the model answers:
- whether it is up, call by call;
- the planner's task lists (blank, padded, long, unicode tasks; replies that are not task lists);
- the decisions (every action, texts and notes of every shape and length, `completed` of every
  type);
- the reflections (with and without `WIKI_UPDATE:` lines).
It also generates a tick sequence with gaps.

The Python Brain runs in-process; the Rust program `noesis-brain-replay` runs the same ticks against
its own copy of the scripted model server. After every tick `/local/state` and the four state hashes
must match. Every request each Brain sent to the model must match. After the last tick, every row of
the memories table and of the goal ledger must match.

The model server answers each kind of request (planner, decision, reflection) from its own list, in
order, and holds a reflection's answer for 40 ms. Python's planner or decision step and its
reflection run side by side, so this holding keeps their memories in one order in both Brains.

Needs NOESIS_BRAIN_RS_REPLAY_BIN (else skipped; CI builds it). Seed: PBT_SEED (printed).
Cases: PBT_CASES (default 1000).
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
from aiohttp import web
from hypothesis import HealthCheck, event, example, given, seed, settings
from hypothesis import strategies as st

from noesis_brain.__main__ import create_brain_app
from noesis_brain.state_hash import compute_pre_deletion_state_hash
from scripts.parity_chat import _env
from scripts.parity_mind import NOW, NOW_FORM, _mask, _minute, _settle

SEED = int(os.environ.get("PBT_SEED") or random.SystemRandom().randrange(2**32))
CASES = int(os.environ.get("PBT_CASES") or 1000)
REPLAY = os.environ.get("NOESIS_BRAIN_RS_REPLAY_BIN", "")

pytestmark = pytest.mark.skipif(not REPLAY, reason="NOESIS_BRAIN_RS_REPLAY_BIN (the Rust replay program) is not set")

pbt = settings(max_examples=CASES, deadline=None, database=None,
               suppress_health_check=[HealthCheck.too_slow, HealthCheck.data_too_large])

REFLECTION_HOLD = 0.04


@pytest.fixture(scope="module", autouse=True)
def _print_seed(pytestconfig):
    pytestconfig.get_terminal_writer().line(f"\n[pbt] local mind differential: seed={SEED} cases={CASES}")
    quiet = [logging.getLogger(n) for n in ("noesis_brain.rpc.handler", "noesis_brain.llm.router", "aiohttp.access")]
    for logger in quiet:
        logger.disabled = True
    yield
    for logger in quiet:
        logger.disabled = False


def test_the_named_program_exists() -> None:
    assert Path(REPLAY).is_file(), f"NOESIS_BRAIN_RS_REPLAY_BIN={REPLAY} is not a file"


# ── the scripted model server ────────────────────────────────────────────────

def _kind(body: str) -> str:
    if "You are planning how to pursue" in body:
        return "plan"
    if "Decide what to do right now" in body:
        return "decide"
    if "Review these recent experiences" in body:
        return "reflect"
    return "other"


class KindStub:
    """Answers `/api/tags` from one list and `/api/chat` from one list per kind of step, each in order
    (the last answer repeats). Records every request."""

    def __init__(self, up: list[bool], replies: dict[str, list[str]]) -> None:
        self.up = up
        self.replies = replies
        self.used: dict[str, int] = {}
        self.requests: list[dict[str, str]] = []
        self.runner: web.AppRunner | None = None
        self.url = ""

    def _next(self, key: str, items: list[Any]) -> Any:
        n = self.used.get(key, 0)
        self.used[key] = n + 1
        return items[min(n, len(items) - 1)]

    async def _handle(self, request: web.Request) -> web.Response:
        body = (await request.read()).decode("utf-8")
        self.requests.append({"method": request.method, "path": request.raw_path, "body": body})
        if request.path == "/api/tags":
            if self._next("tags", self.up):
                return web.json_response({"models": [{"name": "qwen3:4b"}]})
            return web.Response(status=500, text="down")
        kind = _kind(body)
        if kind == "reflect":
            await asyncio.sleep(REFLECTION_HOLD)
        content = self._next(kind, self.replies.get(kind) or ["{}"])
        return web.json_response({"message": {"role": "assistant", "content": content}, "done": True})

    async def start(self) -> str:
        app = web.Application()
        app.router.add_route("*", "/{tail:.*}", self._handle)
        self.runner = web.AppRunner(app, access_log=None)
        await self.runner.setup()
        site = web.TCPSite(self.runner, "127.0.0.1", 0)
        await site.start()
        self.url = f"http://127.0.0.1:{site._server.sockets[0].getsockname()[1]}"  # type: ignore[union-attr]
        return self.url

    async def stop(self) -> None:
        if self.runner is not None:
            await self.runner.cleanup()


# ── generators ────────────────────────────────────────────────────────────────

WORDS = ["stars", "Vega", "garden", "learn", "the", "sky", "étoile", "星", "x_y", "(note)", "42", "Lesson:", "'quoted'",
         "कि", "á"]
SPACE = st.sampled_from(["", " ", "  ", "\t", "\n", "　", " ", "\x1c", " "])


@st.composite
def phrase(draw: Any, max_words: int = 6) -> str:
    words = draw(st.lists(st.sampled_from(WORDS), min_size=1, max_size=max_words))
    return draw(SPACE) + " ".join(words) + draw(SPACE)


def text_value() -> st.SearchStrategy[Any]:
    """What a model may put where text belongs: text of any length and shape, or not text at all."""
    return st.one_of(
        phrase(),
        st.just(""), SPACE,
        st.text(alphabet=st.characters(blacklist_categories=("Cs",)), max_size=40),
        st.builds(lambda w, n, s: s + w * n + s, st.sampled_from(["ab ", "星", "x"]), st.integers(150, 260), SPACE),
        st.none(), st.integers(-5, 5), st.booleans(), st.floats(allow_nan=False, allow_infinity=False, width=32),
        st.just({"x": 1}), st.just(["a", 2]),
    )


@st.composite
def decision(draw: Any) -> str:
    action = draw(st.sampled_from(["work_task", "work_task", "speak", "rest", "move", "dance"]))
    out: dict[str, Any] = {"action": action}
    for key in ("note", "text", "to"):
        if draw(st.booleans()):
            out[key] = draw(text_value())
    if draw(st.booleans()):
        out["completed"] = draw(st.sampled_from([True, False, "yes", 1, 0, None, "true"]))
    body = json.dumps(out, ensure_ascii=draw(st.booleans()))
    return draw(st.sampled_from([body, body, "Sure: " + body + " ok", "not json", "{" + body]))


@st.composite
def task_list(draw: Any) -> str:
    tasks = draw(st.lists(st.one_of(phrase(), SPACE, text_value()), max_size=5))
    body = json.dumps({"tasks": tasks}, ensure_ascii=draw(st.booleans()))
    return draw(st.sampled_from([body, body, "```json\n" + body + "\n```", "no tasks", json.dumps({"tasks": "one"})]))


@st.composite
def reflection(draw: Any) -> str:
    text = draw(st.one_of(phrase(12), st.just(""), SPACE, st.text(max_size=60)))
    if draw(st.booleans()):
        text += draw(SPACE) + "\nWIKI_UPDATE: " + draw(phrase())
        if draw(st.booleans()):
            text += "\nWIKI_UPDATE: twice"
    return text


@st.composite
def nous(draw: Any) -> str:
    if draw(st.integers(0, 4)) == 0:
        return "identity: {name: Mo}\ntelos:\n  earn_money: false\n"
    short = draw(st.lists(phrase(4).map(str.strip).filter(bool), min_size=1, max_size=2, unique=True))
    return ("identity: {name: Kai}\ntelos:\n"
            f"  short_term: {json.dumps(short, ensure_ascii=False)}\n"
            + ("  earn_money: false\n" if draw(st.booleans()) else ""))


TIMES = ["2026-12-01T08:00:00+00:00", "2026-12-01T09:00:00+05:30", "2026-12-01 10:00:00", "2026-11-30T23:59:59.123456+00:00"]


@st.composite
def memories(draw: Any) -> list[list[Any]]:
    rows = []
    for i in range(draw(st.integers(0, 5))):
        content = draw(st.one_of(phrase(), st.builds(lambda p: f"Lesson: failed '{p}' — too hard", phrase(3))))
        rows.append([draw(st.sampled_from(["observation", "conversation", "event", "reflection"])), content,
                     float(draw(st.integers(1, 10))), draw(st.sampled_from(["", "did:noesis:nous:june"])), "",
                     i + 1, draw(st.sampled_from(TIMES))])
    return rows


@st.composite
def ticks(draw: Any) -> list[int]:
    # often past 20 ticks, so reflections come due; gaps reach past the 20-tick decision cooldown
    gaps = draw(st.lists(st.integers(1, 25), min_size=draw(st.sampled_from([3, 20, 22])), max_size=45))
    out, t = [], 0
    for g in gaps:
        t += g
        out.append(t)
    return out


# ── the two Brains ────────────────────────────────────────────────────────────

def _rows(path: Path, table: str, givens: set[str]) -> list[list[Any]]:
    if not path.exists():
        return []
    conn = sqlite3.connect(path)
    cur = conn.execute(f"SELECT * FROM {table} ORDER BY rowid")
    cols = [d[0] for d in cur.description]
    rows = [list(r) for r in cur.fetchall()]
    conn.close()
    if "created_at" in cols:
        at = cols.index("created_at")
        for r in rows:
            if r[at] not in givens and NOW_FORM.fullmatch(r[at]):
                r[at] = NOW
    return rows


def _requests(stub: KindStub, given: set[str]) -> list[list[str]]:
    return [[r["method"], r["path"], _mask(r["body"], stub.url, given)] for r in stub.requests]


async def _python(config: str, mems: list[list[Any]], up: list[bool], replies: dict[str, list[str]],
                  tick_list: list[int], data_dir: Path) -> tuple[list[tuple[str, list[str]]], list[list[str]], str]:
    stub = KindStub(up, replies)
    url = await stub.start()
    given = {_minute(m[6]) for m in mems}
    try:
        with _env({"NOUS_DID": None}):
            app = create_brain_app(nous_name="kai", config_data=yaml.safe_load(config) or {}, data_dir=str(data_dir),
                                   llm_provider="ollama", ollama_host=url, small_model_override="qwen3:4b",
                                   primary_model_override="qwen3:4b", large_model_override="qwen3:4b")
            handler = app.handler
            assert handler.use_own_clock()
            if mems:
                conn = sqlite3.connect(data_dir / "nous.db")
                conn.executemany("INSERT INTO memories (memory_type, content, importance, source_did, location, tick,"
                                 " created_at) VALUES (?, ?, ?, ?, ?, ?, ?)", mems)
                conn.commit()
                conn.close()
            out = []
            for t in tick_list:
                await handler.own_tick({"tick": t, "epoch": 0})
                await _settle()
                h = compute_pre_deletion_state_hash(handler)
                out.append((_mask(json.dumps(handler.get_state()), url, given),
                            [h["psyche_hash"], h["thymos_hash"], h["telos_hash"], h["memory_stream_hash"]]))
            return out, _requests(stub, given), handler.did
    finally:
        await stub.stop()


async def _rust(config: str, did: str, mems: list[list[Any]], up: list[bool], replies: dict[str, list[str]],
                tick_list: list[int], data_dir: Path, request: Path) -> tuple[list[tuple[str, list[str]]], list[list[str]]]:
    stub = KindStub(up, replies)
    url = await stub.start()
    given = {_minute(m[6]) for m in mems}
    try:
        request.write_text(json.dumps({
            "yaml": config, "did": did, "data_dir": str(data_dir), "ticks": tick_list, "memories": mems,
            "env": {"LLM_PROVIDER": "ollama", "LLM_MODEL": "qwen3:4b", "OLLAMA_HOST": url},
        }), encoding="utf-8")
        proc = await asyncio.create_subprocess_exec(REPLAY, str(request), stdout=asyncio.subprocess.PIPE,
                                                    stderr=asyncio.subprocess.PIPE)
        stdout, stderr = await asyncio.wait_for(proc.communicate(), timeout=120)
        assert proc.returncode == 0, stderr.decode()
        out = [(_mask(s["state"], url, given), s["hashes"]) for s in json.loads(stdout)]
        return out, _requests(stub, given)
    finally:
        await stub.stop()


@example(config='identity: {name: Kai}\ntelos:\n  short_term: ["stars"]\n', mems=[], up=[True, True],
         plans=['{"tasks": ["stars", "stars"]}'], decisions=['{"action": "work_task"}'],
         reflections=[], tick_list=[1, 2, 3, 4, 5, 22, 42, 62])
@seed(SEED)
@pbt
@given(config=nous(), mems=memories(), up=st.lists(st.booleans(), min_size=1, max_size=8).map(lambda u: u + [True]),
       plans=st.lists(task_list(), max_size=3), decisions=st.lists(decision(), max_size=8),
       reflections=st.lists(reflection(), max_size=3), tick_list=ticks())
def test_p_localmind_05_the_rust_mind_does_what_python_does(config, mems, up, plans, decisions, reflections,
                                                            tick_list) -> None:
    replies = {"plan": plans, "decide": decisions, "reflect": reflections}
    with tempfile.TemporaryDirectory() as tmp:
        py_dir, rs_dir = Path(tmp) / "py", Path(tmp) / "rs"
        py_dir.mkdir()
        rs_dir.mkdir()
        python, py_sent, did = asyncio.run(_python(config, mems, up, replies, tick_list, py_dir))
        rust, rs_sent = asyncio.run(_rust(config, did, mems, up, replies, tick_list, rs_dir, Path(tmp) / "request.json"))
        kinds = {_kind(b) for _, p, b in py_sent if p == "/api/chat"}
        for k in sorted(kinds):
            event(f"asked: {k}")
        # A planner or decision step and a reflection run side by side, so the order of their
        # requests may interleave; each kind's requests, in order, and the probes must match.
        for k in ("plan", "decide", "reflect", "other"):
            assert ([b for _, p, b in rs_sent if p == "/api/chat" and _kind(b) == k]
                    == [b for _, p, b in py_sent if p == "/api/chat" and _kind(b) == k]), f"{k} requests\nconfig:\n{config}"
        assert sorted(map(tuple, rs_sent)) == sorted(map(tuple, py_sent)), f"requests to the model\nconfig:\n{config}"
        for t, (p, r) in zip(tick_list, zip(python, rust, strict=True), strict=True):
            assert r[0] == p[0], f"tick {t}: /local/state\nconfig:\n{config}\npython: {p[0]}\nrust:   {r[0]}"
            assert r[1] == p[1], f"tick {t}: state hashes\npython: {p[1]}\nrust:   {r[1]}"
        givens = {m[6] for m in mems}
        safe = did.replace(":", "_")
        assert _rows(rs_dir / "nous.db", "memories", givens) == _rows(py_dir / "nous.db", "memories", givens)
        assert (_rows(rs_dir / f"ledger_{safe}.db", "goal_tasks", givens)
                == _rows(py_dir / f"ledger_{safe}.db", "goal_tasks", givens))
