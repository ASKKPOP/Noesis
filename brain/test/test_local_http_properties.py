"""Differential property test: the Rust Brain answers the Mac app's routes exactly as the
Python Brain does — the read routes (P-LOCALRS-06; inputs also cover P-LOCALRS-01…04) and the
chat and local-AI routes (P-LOCALCHAT-06; inputs also cover P-LOCALCHAT-01…05).

Both Brains run for real on 127.0.0.1 over the same data folder: the Python Brain's aiohttp
server in a thread, the Rust Brain as its program (`brain-rs/server`, binary `noesis-brain`).
Hypothesis generates requests (method, path, query, secret header), stored rows (memories and
wiki pages with every timestamp form the Brain writes) and whole configurations; status,
Content-Type, Allow and the body text must be byte-identical. Both Brains ask one scripted
model server (each on its own path). The requests match after accounting for the Rust desktop
chat instructions. The mood and memories kept must also match.

Needs the Rust program: NOESIS_BRAIN_RS_BIN=<path to noesis-brain>, else the tests are
skipped (CI builds it first, see .github/workflows/tests.yml).

Seed: set PBT_SEED to repeat a run; it is printed in the test header either way.
Cases per property: PBT_CASES (default 1000).
"""
from __future__ import annotations

import asyncio
import http.client
import json
import os
import random
import re
import socket
import sqlite3
import subprocess
import tempfile
import threading
import time
from datetime import datetime, timedelta, timezone
from functools import cache
from pathlib import Path
from typing import Any
from urllib.parse import quote, unquote

import pytest
import yaml
from aiohttp import web
from hypothesis import HealthCheck, event, example, given, seed, settings
from hypothesis import strategies as st

from noesis_brain.__main__ import create_brain_app
from noesis_brain.http.server import BrainHttpServer
from noesis_brain.rpc.handler import CHAT_RECAP_NOTE

SEED = int(os.environ.get("PBT_SEED") or random.SystemRandom().randrange(2**32))
CASES = int(os.environ.get("PBT_CASES") or 1000)
RS_BIN = os.environ.get("NOESIS_BRAIN_RS_BIN", "")
SECRET = "diff-secret-7c1e"

# Skipped only when no program is named; a named program that is missing fails (CI names it).
pytestmark = pytest.mark.skipif(not RS_BIN, reason="NOESIS_BRAIN_RS_BIN (the Rust Brain program) is not set")


def test_the_named_program_exists() -> None:
    assert Path(RS_BIN).is_file(), f"NOESIS_BRAIN_RS_BIN={RS_BIN} is not a file"

pbt = settings(
    max_examples=CASES, deadline=None, database=None,
    suppress_health_check=[HealthCheck.too_slow, HealthCheck.data_too_large, HealthCheck.function_scoped_fixture],
)

CONFIG = (
    "identity: {name: June, archetype: \"The Gardener — 정원사\"}\n"
    "psyche:\n  personality: {openness: high, resilience: low}\n  values: [care]\n"
    "thymos: {baseline_mood: content}\n"
    "telos:\n  short_term: [\"water the plants\"]\n"
    "bridge: {enabled: yes, grants: [sim_use, notebook], nous_type: A}\n"
)


@pytest.fixture(scope="module", autouse=True)
def _print_seed(pytestconfig):
    pytestconfig.get_terminal_writer().line(f"\n[pbt] local http differential: seed={SEED} cases={CASES}")


def _free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def _wait(port: int, proc: subprocess.Popen | None = None) -> None:
    for _ in range(400):
        if proc is not None and proc.poll() is not None:
            raise RuntimeError(f"the Rust Brain exited: {proc.stderr.read().decode() if proc.stderr else ''}")
        try:
            socket.create_connection(("127.0.0.1", port), timeout=0.2).close()
            return
        except OSError:
            time.sleep(0.01)
    raise RuntimeError(f"nothing listens on {port}")


def _start_rust(config_path: Path, port: int, data_dir: Path | None, name: str = "june",
                extra: dict[str, str] | None = None) -> subprocess.Popen:
    # NOUS_CONTEXT_TOKENS=0 disables Rust-only context compaction (D-MIND-15) for wire parity.
    env = {"PATH": os.environ.get("PATH", ""), "HOME": os.environ.get("HOME", ""), "BRAIN_HTTP_SECRET": SECRET,
           "BRAIN_HTTP_PORT": str(port), "NOUS_CONFIG": str(config_path), "NOUS_NAME": name,
           "NOUS_CONTEXT_TOKENS": "0", **(extra or {})}
    if data_dir is not None:
        env["BRAIN_DATA_DIR"] = str(data_dir)
    proc = subprocess.Popen([RS_BIN], env=env, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
    _wait(port, proc)
    return proc


class _PythonServer:
    """The Python Brain, built and served on its own event loop in one thread (its SQLite
    connections belong to the thread that made them)."""

    def __init__(self, make_handler: Any, port: int) -> None:
        self.loop = asyncio.new_event_loop()
        self.runner: web.AppRunner | None = None
        self.port = port
        threading.Thread(target=self.loop.run_forever, daemon=True).start()
        asyncio.run_coroutine_threadsafe(self._start(make_handler), self.loop).result(30)
        _wait(port)

    async def _start(self, make_handler: Any) -> None:
        server = BrainHttpServer(handler=make_handler(), secret=SECRET, port=self.port)
        self.runner = web.AppRunner(server._app)
        await self.runner.setup()
        await web.TCPSite(self.runner, "127.0.0.1", self.port).start()

    def close(self) -> None:
        if self.runner is not None:
            asyncio.run_coroutine_threadsafe(self.runner.cleanup(), self.loop).result(10)
        self.loop.call_soon_threadsafe(self.loop.stop)


_CONNECTIONS: dict[int, http.client.HTTPConnection] = {}


def _ask(port: int, method: str, target: str, secret: str | None, body: bytes | None = None) -> tuple[Any, ...]:
    """One request on a kept-alive connection per server (thousands of requests would
    otherwise use up the local ports)."""
    for attempt in (1, 2):
        conn = _CONNECTIONS.get(port)
        if conn is None:
            conn = _CONNECTIONS[port] = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
        try:
            conn.putrequest(method, target, skip_accept_encoding=True)
            if secret is not None:
                conn.putheader("X-Brain-Secret", secret)
            if body is not None:
                conn.putheader("Content-Type", "application/json")
                conn.putheader("Content-Length", str(len(body)))
            conn.endheaders(body)
            res = conn.getresponse()
            out = (res.status, res.getheader("Content-Type", ""), res.getheader("Allow"), res.read().decode("utf-8"))
            if res.will_close:
                conn.close()
                _CONNECTIONS.pop(port, None)
            return out
        except (http.client.HTTPException, ConnectionError):
            conn.close()
            _CONNECTIONS.pop(port, None)
            if attempt == 2:
                raise
    raise AssertionError("unreachable")


class _ModelServer:
    """A scripted Ollama for both Brains: the Python Brain asks it under /py, the Rust Brain
    under /rs. Each case sets how it answers (`mode`); what each Brain sent is kept per path."""

    def __init__(self) -> None:
        self.loop = asyncio.new_event_loop()
        threading.Thread(target=self.loop.run_forever, daemon=True).start()
        self.mode: dict[str, Any] = {"kind": "reply", "text": "Hello."}
        self.sent: dict[str, list[str]] = {"py": [], "rs": []}
        self.calls: dict[str, int] = {"py": 0, "rs": 0}
        self.port = _free_port()
        asyncio.run_coroutine_threadsafe(self._start(), self.loop).result(30)
        _wait(self.port)

    def reset(self, mode: dict[str, Any]) -> None:
        self.mode = mode
        self.sent = {"py": [], "rs": []}
        self.calls = {"py": 0, "rs": 0}

    async def _start(self) -> None:
        app = web.Application()
        app.router.add_route("*", "/{who}/api/{what}", self._handle)
        self.runner = web.AppRunner(app)
        await self.runner.setup()
        await web.TCPSite(self.runner, "127.0.0.1", self.port).start()

    async def _handle(self, request: web.Request) -> web.Response:
        who, what = request.match_info["who"], request.match_info["what"]
        body = (await request.read()).decode("utf-8")
        self.sent[who].append(f"{request.method} /api/{what} {body}")
        kind = self.mode["kind"]
        if what == "tags":
            if kind == "down":
                return web.Response(status=500)
            if kind == "tags_odd":
                return web.json_response({"models": [{"name": 7}, {"model": "nameless"}]})
            return web.json_response({"models": [{"name": "qwen3:4b"}, {"name": "모델"}]})
        self.calls[who] += 1
        first = self.calls[who] == 1
        if kind == "fail" or (kind == "fail_then_reply" and first):
            return web.Response(status=500, text="boom")
        if kind == "not_found":
            return web.json_response({"error": "no such model"}, status=404)
        if kind == "no_tools" and "tools" in json.loads(body):
            return web.json_response({"error": "model does not support tools"}, status=400)
        if kind == "number":
            return web.json_response({"message": {"content": 42}})
        if kind == "garbage":
            return web.Response(text="<html>")
        return web.json_response({"message": {"role": "assistant", "content": self.mode["text"]}, "done": True})

    def url(self, who: str) -> str:
        return f"http://127.0.0.1:{self.port}/{who}"

    def close(self) -> None:
        asyncio.run_coroutine_threadsafe(self.runner.cleanup(), self.loop).result(10)
        self.loop.call_soon_threadsafe(self.loop.stop)


@pytest.fixture(scope="module")
def model():
    server = _ModelServer()
    yield server
    server.close()


def _ollama_brain(nous: str, config: str, data_dir: Path | None, host: str) -> Any:
    """`create_brain_app_from_env` for a Nous off the Grid on Ollama: LLM_MODEL on every tier."""
    return create_brain_app(nous_name=nous, config_data=yaml.safe_load(config), data_dir=str(data_dir) if data_dir else None,
                            llm_provider="ollama", ollama_host=host, small_model_override="qwen3:4b",
                            primary_model_override="qwen3:4b", large_model_override="qwen3:4b").handler


@pytest.fixture(scope="module")
def pair(model):
    """Both Brains over one data folder, prefilled through the Python Brain's own stores."""
    with tempfile.TemporaryDirectory() as tmp:
        data = Path(tmp) / "data"
        config = Path(tmp) / "june.yaml"
        config.write_text(CONFIG, encoding="utf-8")
        os.environ.pop("NOUS_DID", None)
        py = _PythonServer(lambda: _ollama_brain("june", CONFIG, data, model.url("py")), _free_port())
        rs_port = _free_port()
        rs = _start_rust(config, rs_port, data, extra={"OLLAMA_HOST": model.url("rs")})
        try:
            yield {"py": py.port, "rs": rs_port, "db": data / "nous.db"}
        finally:
            rs.terminate()
            rs.wait(10)
            py.close()


# Python routes that are later pieces of the port: with the right secret the Rust Brain says
# so (501) where the Python Brain answers; everything before that (routing, secret) is alike.
# Since step 2 every route the Mac app uses is served, so none of the generated paths is here.
LATER: tuple[str, ...] = ()


def _same(pair: dict, method: str, target: str, secret: str | None) -> None:
    py = _ask(pair["py"], method, target, secret)
    rs = _ask(pair["rs"], method, target, secret)
    if secret is not None and secret != SECRET and secret.strip(" \t") == SECRET and py[0] == 401:
        # The one known difference (parity/README.md): trailing spaces are not part of a
        # header value for the Rust Brain (RFC 9110); aiohttp keeps them and refuses. The
        # Rust answer is the Python Brain's answer to the trimmed secret.
        secret = secret.strip(" \t")
        py = _ask(pair["py"], method, target, secret)
    if rs[0] == 501:
        assert secret is not None and secret.strip(" \t") == SECRET and py[0] not in (401, 404, 405), f"{method} {target}: python {py!r}"
        assert any(unquote(target.split("?")[0]) == p for p in LATER), target
        return
    assert rs == py, f"{method} {target} secret={secret!r}\npython: {py!r}\nrust:   {rs!r}"


# ── generators ────────────────────────────────────────────────────────────────

ROUTES = ["/local/state", "/local/memory/recent", "/local/wiki/pages", "/local/grid"]
CATS = ["nous", "concept", "place", "skill", "belief", "self_model", "learned", "research"]


@st.composite
def paths(draw) -> str:
    route = draw(st.sampled_from(ROUTES + ["/local", "/", "/local/nothing", "/local/chat", "/local-ai/models"]))
    # percent-encode some letters, which aiohttp decodes before routing
    out = "".join(f"%{ord(c):02X}" if c.isalpha() and draw(st.booleans()) and draw(st.booleans()) else c for c in route)
    return out + draw(st.sampled_from(["", "", "", "/", "%2F", "x", "%20"]))


LIMIT_CHARS = list("0123456789+-_ .x") + ["٣", "５", "४", " ", " ", "　", "²", "\x00"]


@st.composite
def queries(draw) -> str:
    parts = []
    for _ in range(draw(st.integers(0, 3))):
        key = draw(st.sampled_from(["limit", "category", "LIMIT", "other", ""]))
        if key == "category":
            raw = draw(st.one_of(st.sampled_from(CATS + ["", "Concept", "bogus"]), st.text(max_size=6)))
        else:
            raw = draw(st.text(alphabet=st.sampled_from(LIMIT_CHARS), max_size=8))
        style = draw(st.sampled_from(["all", "plus", "raw-ascii"]))
        if style == "all":
            value = quote(raw, safe="")
        elif style == "plus":
            value = quote(raw, safe="").replace("%20", "+")
        else:
            value = quote(raw, safe="+")
        if draw(st.integers(0, 9)) == 0:
            value = draw(st.sampled_from(["%FF", "%E2%80", "%", "%G1", "%C3%A5%FF", "%2B4"]))
        parts.append(f"{key}={value}" if draw(st.integers(0, 9)) else key)
    return "&".join(parts)


SECRETS = st.one_of(
    st.none(), st.just(SECRET), st.just(SECRET + " "), st.just(" " + SECRET), st.just(SECRET[:-1]),
    st.just(SECRET.upper()), st.just(""), st.text(alphabet=st.characters(min_codepoint=0x21, max_codepoint=0x7E), max_size=20),
)


@seed(SEED)
@pbt
@given(method=st.sampled_from(["GET", "GET", "GET", "POST", "PUT", "DELETE"]), path=paths(), query=queries(),
       secret=SECRETS)
def test_p_localrs_06_every_request_answered_alike(pair, method, path, query, secret) -> None:
    """P-LOCALRS-06 (and the gate of -01, the limit of -02 and -04, the category of -03)."""
    target = path + (f"?{query}" if query else "")
    _same(pair, method, target, secret)


# ── stored rows ───────────────────────────────────────────────────────────────

UTC = timezone.utc


# The forms the Rust Brain reads (brain-rs/src/isotime.rs). Python's fromisoformat reads more
# (`T09:30`, `+0530`, any separator, week dates; `T24:00` since 3.14); the Rust Brain refuses
# those — the documented narrowing, pinned by test_known_difference_other_timestamp_forms.
STORED_FORM = re.compile(
    r"\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}:\d{2}(:\d{2}(\.\d{1,6})?)?)?)?", re.ASCII)


def _python_reads(text: str) -> bool:
    try:
        datetime.fromisoformat(text)
        return True
    except ValueError:
        return False


@st.composite
def stored_timestamps(draw) -> str:
    """Timestamps in the forms the Brain writes, now and then a text both refuse."""
    if draw(st.integers(0, 19)) == 0:
        text = draw(st.one_of(st.sampled_from(["", "yesterday", "2026-02-30T00:00:00", "2026-12-01T25:00:00"]),
                              st.text(max_size=12)))
        if _python_reads(text) and not (STORED_FORM.fullmatch(text) and "T24:" not in text and " 24:" not in text):
            text = "yesterday"  # a form only Python reads: covered by the known-difference test
        return text
    dt = draw(st.datetimes(min_value=datetime(1, 1, 2), max_value=datetime(9999, 12, 30)))
    form = draw(st.sampled_from(["iso", "iso-tz", "space", "z", "date", "frac"]))
    if form == "iso-tz":
        off = timedelta(seconds=draw(st.integers(-86399, 86399)), microseconds=draw(st.sampled_from([0, 0, 1, 500000])))
        if abs(off) >= timedelta(days=1):
            off = timedelta(0)
        return dt.replace(tzinfo=timezone(off)).isoformat()
    if form == "space":
        return dt.strftime("%Y-%m-%d %H:%M:%S")
    if form == "z":
        return dt.strftime("%Y-%m-%dT%H:%M:%S") + "Z"
    if form == "date":
        return dt.strftime("%Y-%m-%d")
    if form == "frac":
        digits = draw(st.integers(1, 6))
        return dt.strftime("%Y-%m-%dT%H:%M:%S.") + f"{dt.microsecond:06d}"[:digits]
    return dt.isoformat()


SQL_TEXT = st.text(alphabet=st.characters(blacklist_categories=("Cs",)), max_size=20)
SQL_VALUE = st.one_of(SQL_TEXT, st.integers(-(2**63), 2**63 - 1), st.floats(allow_nan=False, width=64))  # content is NOT NULL


@st.composite
def memories(draw) -> list[tuple]:
    rows = []
    for _ in range(draw(st.integers(0, 12))):
        kind = draw(st.one_of(st.sampled_from(["observation", "conversation", "reflection", "event"]),
                              st.sampled_from(["dream", "Event", ""])) if draw(st.integers(0, 29)) == 0
                    else st.sampled_from(["observation", "conversation", "reflection", "event"]))
        rows.append((kind, draw(SQL_VALUE), draw(st.one_of(st.floats(-1e9, 1e9, allow_nan=False), st.integers(-5, 50))),
                     draw(st.one_of(SQL_TEXT, st.none())), draw(SQL_TEXT), draw(st.integers(-(2**62), 2**62)),
                     draw(stored_timestamps())))
    return rows


@st.composite
def pages(draw) -> list[tuple]:
    rows, titles = [], set()
    for _ in range(draw(st.integers(0, 8))):
        title = draw(SQL_TEXT)
        if title in titles:
            continue
        titles.add(title)
        category = draw(st.sampled_from(CATS)) if draw(st.integers(0, 29)) else draw(st.sampled_from(["Nous", "", "x"]))
        rows.append((title, category, draw(SQL_TEXT), draw(st.floats(0, 1)), draw(SQL_TEXT), draw(st.integers(1, 9)),
                     draw(stored_timestamps()), draw(stored_timestamps())))
    return rows


@seed(SEED)
@pbt
@given(mems=memories(), wiki=pages(), limit=st.integers(-3, 210), cat=st.sampled_from([""] + CATS))
def test_p_localrs_06_stored_rows_read_alike(pair, mems, wiki, limit, cat) -> None:
    """P-LOCALRS-06 over generated rows (and -02, -03, -04: order, filter, timestamps, unreadable rows)."""
    conn = sqlite3.connect(pair["db"])
    try:
        conn.execute("DELETE FROM memories")
        conn.execute("DELETE FROM wiki_pages")
        conn.executemany("INSERT INTO memories (memory_type, content, importance, source_did, location, tick, created_at)"
                         " VALUES (?, ?, ?, ?, ?, ?, ?)", mems)
        conn.executemany("INSERT INTO wiki_pages (title, category, content, confidence, source, version, updated_at,"
                         " created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)", wiki)
        conn.commit()
    finally:
        conn.close()
    for target in (f"/local/memory/recent?limit={limit}", "/local/wiki/pages",
                   f"/local/wiki/pages?category={cat}", "/local/state"):
        _same(pair, "GET", target, SECRET)


@seed(SEED)
@pbt
@given(title=SQL_TEXT, content=SQL_TEXT)
@example(title="", content="")  # Seed 53101 shrank the original HTTP 500 to this row.
def test_p_localrs_03_saved_research_is_readable_in_both_engines(pair, title, content) -> None:
    conn = sqlite3.connect(pair["db"])
    try:
        conn.execute("DELETE FROM wiki_pages")
        conn.execute(
            "INSERT INTO wiki_pages (title, category, content, source, updated_at, created_at)"
            " VALUES (?, 'research', ?, 'genesis-evidence', '2026-12-17', '2026-12-17')",
            (title, content),
        )
        conn.commit()
    finally:
        conn.close()
    for target in ("/local/wiki/pages", "/local/wiki/pages?category=research"):
        _same(pair, "GET", target, SECRET)
        status, _, _, body = _ask(pair["rs"], "GET", target, SECRET)
        assert status == 200
        (page,) = json.loads(body)["pages"]
        assert (page["title"], page["category"], page["content"]) == (title, "research", content)


OTHER_FORMS = ["2026-12-01T09:30", "2026-12-01T09", "2026-12-01T09:30:00+0530", "2026-12-01x09:30:00",
               "20261201", "2026-W48-2", "2026-12-01T09:30:00.1234567", "2026-12-01T09:30:00,5"]


def test_known_difference_other_timestamp_forms(pair) -> None:
    """The documented narrowing (parity/README.md): a stored timestamp in a form no Brain
    writes, which Python's fromisoformat still reads, is refused by the Rust Brain — the
    request fails (500) where Python answers, and /local/state shows no highlights."""
    for form in OTHER_FORMS:
        assert _python_reads(form) and not STORED_FORM.fullmatch(form), form
        conn = sqlite3.connect(pair["db"])
        conn.execute("DELETE FROM memories")
        conn.execute("INSERT INTO memories (memory_type, content, created_at) VALUES ('event', 'x', ?)", (form,))
        conn.commit()
        conn.close()
        py = _ask(pair["py"], "GET", "/local/memory/recent", SECRET)
        rs = _ask(pair["rs"], "GET", "/local/memory/recent", SECRET)
        assert py[0] == 200 and rs[0] == 500, (form, py, rs)
        state = json.loads(_ask(pair["rs"], "GET", "/local/state", SECRET)[3])
        assert state["memory_highlights"] == [], form


# ── whole configurations ──────────────────────────────────────────────────────

SCALARS = ["yes", "no", "on", "off", "true", "False", "'no'", "\"yes\"", "1", "0", "~", "null", "010", "1e3", "0.5",
           "1:30", "abc", "''"]
LEVELS = ["low", "medium", "high", "extreme", "'high'", "1", "~"]


def _q(text: str) -> str:
    return json.dumps(text, ensure_ascii=False)  # a YAML double-quoted string


TEXT = st.text(alphabet=st.characters(blacklist_categories=("Cc", "Cs", "Co", "Cn")), max_size=12)


@st.composite
def configurations(draw) -> str:
    lines = [f"identity: {{name: {_q(draw(TEXT.filter(bool)))}, archetype: {_q(draw(TEXT))}}}"]
    personality = {d: draw(st.sampled_from(LEVELS)) for d in draw(st.lists(st.sampled_from(
        ["openness", "conscientiousness", "extraversion", "agreeableness", "resilience", "ambition", "other"]), max_size=7))}
    lines.append("psyche:")
    lines.append("  personality: {" + ", ".join(f"{k}: {v}" for k, v in personality.items()) + "}")
    lines.append("  values: [" + ", ".join(_q(v) for v in draw(st.lists(TEXT, max_size=3))) + "]")
    lines.append(f"  communication_style: {draw(st.sampled_from(['warm', 'direct', 'sarcastic', 'playful']))}")
    lines.append(f"thymos: {{baseline_mood: {_q(draw(TEXT))}, emotional_intensity: "
                 f"{draw(st.sampled_from(['low', 'medium', 'high', 'x']))}}}")
    telos = []
    for horizon in ("short_term", "medium_term", "long_term"):
        goals = draw(st.lists(TEXT.filter(bool), max_size=3))
        if goals:
            telos.append(f"  {horizon}: [" + ", ".join(_q(g) for g in goals) + "]")
    if draw(st.booleans()):
        telos.append(f"  earn_money: {draw(st.sampled_from(SCALARS))}")
    if telos:  # an empty `telos:` section stops the Python Brain (None.get)
        lines += ["telos:", *telos]
    if draw(st.booleans()):
        grants = draw(st.lists(st.sampled_from(["notebook", "supervision", "sim_use", "x", "SIM_USE"]), max_size=4))
        lines.append("bridge:")
        lines.append(f"  enabled: {draw(st.sampled_from(SCALARS))}")
        lines.append(f"  grants: [{', '.join(grants)}]")
        lines.append(f"  sim_use_live: {draw(st.sampled_from(SCALARS))}")
        lines.append(f"  nous_type: {draw(st.sampled_from(['A', 'B', '1', 'yes', '~']))}")
    return "\n".join(lines) + "\n"


@seed(SEED)
@settings(parent=pbt, max_examples=max(1, CASES // 4))
@given(text=configurations(), name=st.sampled_from(["june", "Sophia", "hermes", "Ünïcode Nous"]))
def test_p_localrs_06_any_configuration_reports_alike(text, name) -> None:
    """P-LOCALRS-06 for /local/state across generated configurations (YAML 1.1 scalars included).
    Each case starts the Rust program, so a quarter of PBT_CASES run (≥ 250 at the default)."""
    os.environ.pop("NOUS_DID", None)
    try:
        data = yaml.safe_load(text)
        handler = create_brain_app(nous_name=name.lower(), config_data=data, data_dir=None).handler
        want = json.dumps(handler.get_state())
    except Exception:  # noqa: BLE001 - a configuration the Python Brain cannot start with
        event("python refused the configuration")
        return
    event("compared")
    with tempfile.TemporaryDirectory() as tmp:
        config = Path(tmp) / "nous.yaml"
        config.write_text(text, encoding="utf-8")
        port = _free_port()
        rs = _start_rust(config, port, None, name.lower())
        try:
            status, ctype, _, body = _ask(port, "GET", "/local/state", SECRET)
        finally:
            conn = _CONNECTIONS.pop(port, None)
            if conn is not None:
                conn.close()
            rs.terminate()
            rs.wait(10)
    assert (status, ctype) == (200, "application/json; charset=utf-8")
    assert body == want, f"config:\n{text}\npython: {want}\nrust:   {body}"


# ── the chat and the local-AI routes ─────────────────────────────────────────

CHAT_CONFIG = (
    "identity: {name: Kai, archetype: The Listener}\n"
    "psyche:\n  personality: {openness: high}\n  values: [curiosity]\n"
    "thymos:\n  baseline_mood: calm\n  emotional_intensity: high\n"
    "  triggers:\n    joy: [garden, Sun]\n    fear: [storm]\n    anger: [unfair]\n    sadness: [loss]\n"
    "telos:\n  short_term: [\"learn the names of the stars\"]\n"
)

NOW_FORM = re.compile(r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{6})?\+00:00")


@pytest.fixture(scope="module")
def chat_pair(model):
    """Both Brains as one Nous, each with its own data folder (each keeps its own memories)."""
    with tempfile.TemporaryDirectory() as tmp:
        config = Path(tmp) / "kai.yaml"
        config.write_text(CHAT_CONFIG, encoding="utf-8")
        os.environ.pop("NOUS_DID", None)
        py = _PythonServer(lambda: _ollama_brain("kai", CHAT_CONFIG, Path(tmp) / "py", model.url("py")), _free_port())
        rs_port = _free_port()
        rs = _start_rust(config, rs_port, Path(tmp) / "rs", "kai", extra={"OLLAMA_HOST": model.url("rs")})
        try:
            yield {"py": py.port, "rs": rs_port, "model": model}
        finally:
            rs.terminate()
            rs.wait(10)
            py.close()


# Text without lone surrogates: no app can send one (a documented difference, parity/README.md).
CHAT_TEXT = st.text(alphabet=st.characters(blacklist_categories=("Cs",)), max_size=24)
WORDS = st.sampled_from(["garden", "Sun", "SUN", "storm", "unfair", "loss", "  ", "\t", "\u3000", "__", "hello", "é", "🌱",
                         "\"", "\\", "\n"])


@st.composite
def chat_text(draw) -> Any:
    kind = draw(st.integers(0, 19))
    if kind == 0:
        return draw(st.sampled_from([None, 5, ["hi"], {"t": 1}, True, 1.5]))
    if kind == 1:
        return "x" * draw(st.sampled_from([3999, 4000, 4001]))
    if kind == 2:
        return draw(st.sampled_from(["", " ", "\t\n", "\u3000"]))
    return draw(st.sampled_from(["Hi", "  Hello  ", "Say"])) + "".join(draw(st.lists(st.one_of(WORDS, CHAT_TEXT), max_size=5)))


@st.composite
def history(draw) -> Any:
    kind = draw(st.integers(0, 29))
    if kind == 0:
        return draw(st.sampled_from(["nope", {"role": "human"}, 3]))
    items = []
    for _ in range(draw(st.integers(0, 24))):
        if draw(st.integers(0, 299)) == 0:
            items.append(draw(st.sampled_from([None, "human", {"role": "robot", "text": "x"}, {"role": "nous"},
                                               {"role": "human", "text": 1}, {"role": "nous", "text": "y" * 4001}])))
        else:
            items.append({"role": draw(st.sampled_from(["human", "nous"])), "text": draw(CHAT_TEXT)})
    return items


@st.composite
def chat_bodies(draw) -> bytes:
    kind = draw(st.integers(0, 29))
    if kind == 0:
        return draw(st.sampled_from([b"", b"not json", b"[1]", b'"text"', b"{", b'{"text": NaN}', b"\xef\xbb\xbf{}",
                                     b'{"text": "a\xff"}']))
    body: dict[str, Any] = {}
    if draw(st.integers(0, 29)):
        body["text"] = draw(chat_text())
    if draw(st.booleans()):
        body["history"] = draw(history())
    if draw(st.integers(0, 9)) == 0:
        body["other"] = 1
    return json.dumps(body, ensure_ascii=draw(st.booleans())).encode("utf-8")


MODES = st.integers(0, 9).flatmap(lambda n: (
    st.builds(lambda t: {"kind": "reply", "text": t}, st.one_of(CHAT_TEXT, st.sampled_from(["  padded  ", " ", "", "\n"])))
    if n < 6 else
    st.sampled_from([{"kind": k} for k in ("fail", "fail_then_reply", "not_found", "down", "number", "garbage", "tags_odd")])
)).map(lambda m: {"text": "Fine.", **m})


@cache
def _rust_chat_instructions() -> tuple[str, str]:
    source = Path(__file__).resolve().parents[2] / "brain-rs/server/src/chat.rs"
    text = source.read_text(encoding="utf-8")

    def literal(name: str) -> str:
        value = text.split(f"pub const {name}: &str = ", 1)[1]
        if value.startswith('r#"'):
            return value[3:].split('"#;', 1)[0]
        return json.JSONDecoder().raw_decode(value)[0]

    return f"{literal('REPLY_STYLE')}\n\n{literal('VISUAL_REPLY_NOTE')}", literal("RECAP_NOTE")


def _with_rust_desktop_prompt(record: str) -> str:
    """Edit exactly the desktop instructions in the recorded Python wire request."""
    prefix = "POST /api/chat "
    if not record.startswith(prefix):
        return record

    messages = json.loads(record[len(prefix):])["messages"]
    user = next(m for m in messages if m["role"] == "user")
    old_prose = "Plain prose, 1-4 sentences. Give only your reply."
    if not user["content"].startswith("Your human is talking with you privately, on their own machine. "):
        return record

    reply, recap = _rust_chat_instructions()

    def replace_content(message: dict[str, Any], content: str) -> None:
        nonlocal record
        role = json.dumps(message["role"], ensure_ascii=False)
        prior = f'"role":{role},"content":' + json.dumps(message["content"], ensure_ascii=False)
        current = f'"role":{role},"content":' + json.dumps(content, ensure_ascii=False)
        assert prior in record, "the desktop prompt text is not where the model server received it"
        record = record.replace(prior, current, 1)

    assert user["content"].endswith(old_prose), "the Python desktop chat instructions changed"
    replace_content(user, user["content"].removesuffix(old_prose) + reply)
    system = next(m for m in messages if m["role"] == "system")
    before, old_recap, after = system["content"].rpartition(CHAT_RECAP_NOTE)
    if old_recap:
        replace_content(system, before + recap + after)
    return record


def _masked(answer: tuple[Any, ...], model: _ModelServer) -> tuple[Any, ...]:
    status, ctype, allow, body = answer
    for who in ("py", "rs"):
        body = body.replace(model.url(who), "{model}")
    return status, ctype, allow, NOW_FORM.sub("<now>", body)


@seed(SEED)
@pbt
@example(action="chat", body=json.dumps({"text": "x" * 3999}).encode(), mode={"text": "", "kind": "reply"}, secret=SECRET)
@example(action="stream", body=b'{"text":"Please call my_skill_learn with a new skill"}',
         mode={"text": "Saved.", "kind": "reply"}, secret=SECRET)
@example(action="chat", body=b'{"text":"Use my_skill_learn for this skill"}',
         mode={"text": "Saved.", "kind": "no_tools"}, secret=SECRET)
@example(action="chat", body=b'{"text":"Answer"}', mode={"text": "private</think>answer", "kind": "reply"}, secret=SECRET)
@given(action=st.sampled_from(["chat", "chat", "chat", "chat", "stream", "stream", "stop", "models", "status"]), body=chat_bodies(), mode=MODES,
       secret=st.integers(0, 19).flatmap(lambda n: st.just(SECRET) if n else st.sampled_from([None, "wrong", ""])))
def test_p_localchat_06_chat_and_local_ai_alike(chat_pair, action, body, mode, secret) -> None:
    """P-LOCALCHAT-06 (and -01 the gate, -02 one memory per answered turn, -03 the request
    checks and history, -04 the router's order, -05 the mood): the same request to both Brains
    gets the same answer and sends equivalent model requests with the expected instructions.
    Afterwards both report the same mood and keep the same memories. The cases run as one
    sequence, so mood and memories carry over from case to case."""
    model = chat_pair["model"]
    model.reset(mode)
    if action == "chat":
        method, target, payload = "POST", "/local/chat", body
    elif action == "stream":  # D-MIND-16: the same turn as one JSON event per line (off the Grid: reply, done)
        method, target, payload = "POST", "/local/chat/stream", body
    elif action == "stop":
        method, target, payload = "POST", "/local/chat/stop", body
    else:
        method, target, payload = "GET", f"/local-ai/{action}", None
    py = _masked(_ask(chat_pair["py"], method, target, secret, payload), model)
    rs = _masked(_ask(chat_pair["rs"], method, target, secret, payload), model)
    event(f"{action} → {py[0]}")
    assert rs == py, f"{method} {target} {payload!r} mode={mode}\npython: {py!r}\nrust:   {rs!r}"
    expected = [_with_rust_desktop_prompt(r) for r in model.sent["py"]]
    assert model.sent["rs"] == expected, f"{payload!r} mode={mode}: the model server was sent different requests"
    for check in ("/local/state", "/local/memory/recent?limit=5"):
        py = _masked(_ask(chat_pair["py"], "GET", check, SECRET), model)
        rs = _masked(_ask(chat_pair["rs"], "GET", check, SECRET), model)
        assert rs == py, f"after {payload!r} mode={mode}: {check}\npython: {py!r}\nrust:   {rs!r}"


def test_stream_answers_every_model_failure_alike(chat_pair) -> None:
    """D-MIND-16: /local/chat/stream off the Grid, for every way the model server can fail (the
    generated run may not land a stream on each), answers alike: the error event, then done."""
    model = chat_pair["model"]
    body = json.dumps({"text": "hello"}).encode("utf-8")
    for kind in ("fail", "fail_then_reply", "not_found", "down", "number", "garbage", "tags_odd"):
        model.reset({"text": "Fine.", "kind": kind})
        py = _masked(_ask(chat_pair["py"], "POST", "/local/chat/stream", SECRET, body), model)
        rs = _masked(_ask(chat_pair["rs"], "POST", "/local/chat/stream", SECRET, body), model)
        assert rs == py, f"mode={kind}\npython: {py!r}\nrust:   {rs!r}"
        assert model.sent["rs"] == [_with_rust_desktop_prompt(r) for r in model.sent["py"]], kind
        assert py[3].endswith('{"type": "done"}\n'), py
