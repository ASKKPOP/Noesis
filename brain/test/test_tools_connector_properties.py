"""Differential property test: the built-in tools reached through the ``noesis-tools`` connector give the
Rust Brain's tool cycle what the Python Brain's own registry gives (P-TOOLCONN-03; the inputs also
exercise P-TOOLCONN-01, 02).

Hypothesis generates the model's tool-loop turns: ``web_fetch`` of URLs the fetcher refuses or cannot
reach (local and private addresses, other schemes, no host, malformed) and of a public URL with
credentials in it, which it fetches; calls to tools that do not exist, and answers in text. The Python Brain runs its tool cycle with its real tool
registry in-process; the Rust program ``noesis-brain-replay`` runs it with the tools served by
``python -m noesis_brain.connectors.tools_server`` as a separate process. Every request each sent to the
model (each kind in order, the tool results included) must match, after every tick the state and its
hashes, and in the end the memories. No request reaches the internet: ``web_search`` is not called, and
both processes are given the fixed web of ``scripts/offline_web.py`` (the public URL went to the real
example.org on each side until 2026-12-07, and the two answers could differ).

Needs NOESIS_BRAIN_RS_REPLAY_BIN (else skipped; CI builds it). Seed: PBT_SEED (printed).
Cases: PBT_CASES (default 1000).
"""
from __future__ import annotations

import asyncio
import json
import os
import random
import socket
import sqlite3
import sys
import tempfile
from pathlib import Path
from typing import Any

import pytest
import yaml
from hypothesis import HealthCheck, event, given, seed, settings
from hypothesis import strategies as st

from noesis_brain.__main__ import create_brain_app
from noesis_brain.aau.config import AAUConfig
from noesis_brain.connectors.tools_server import handle
from noesis_brain.sandbox.executor import docker_available
from noesis_brain.state_hash import compute_pre_deletion_state_hash
from noesis_brain.tools.research import build_research_tools
from scripts.offline_web import MARK, install as install_offline_web
from scripts.parity_chat import _env
from scripts.parity_mind import NOW, NOW_FORM, _settle
from scripts.parity_tool_cycle import ToolStub

SEED = int(os.environ.get("PBT_SEED") or random.SystemRandom().randrange(2**32))
CASES = int(os.environ.get("PBT_CASES") or 1000)
REPLAY = os.environ.get("NOESIS_BRAIN_RS_REPLAY_BIN", "")

needs_replay = pytest.mark.skipif(not REPLAY, reason="NOESIS_BRAIN_RS_REPLAY_BIN (the Rust replay program) is not set")

pbt = settings(max_examples=CASES, deadline=None, database=None,
               suppress_health_check=[HealthCheck.too_slow, HealthCheck.data_too_large])

# Each process asks Docker on its own (`docker info`, 5 s, cached): on a loaded runner the test's
# probe can time out while the connector's succeeds, and then only one side lists `run_code`. The
# connector is told the answer this process got, so both list the same tools.
DOCKER = docker_available()
SERVER = [sys.executable, "-c",
          f"import sys; sys.path.insert(0, {str(Path(__file__).resolve().parents[1])!r}); "
          "from scripts.offline_web import install; install(); "
          "import noesis_brain.sandbox.executor as e; "
          f"e._docker_available = {DOCKER}; "
          "from noesis_brain.connectors.tools_server import main; main()"]
NOUS = "identity: {name: Mo}\ntelos:\n  earn_money: false\n"


@pytest.fixture(scope="module", autouse=True)
def _print_seed(pytestconfig):
    pytestconfig.get_terminal_writer().line(f"\n[pbt] tools connector differential: seed={SEED} cases={CASES}")


# ── the server alone (P-TOOLCONN-01) ──────────────────────────────────────────

class _Registry:
    def __init__(self) -> None:
        from noesis_brain.llm.types import ToolSpec  # noqa: PLC0415
        self._specs = [ToolSpec("echo", "Echo", {"type": "object"}), ToolSpec("boom", "Fails", {"type": "object"})]

    def specs(self):  # noqa: ANN201
        return self._specs

    def has(self, name: str) -> bool:
        return name in ("echo", "boom")

    async def execute(self, name: str, args: dict[str, Any]) -> str:
        if name == "boom":
            raise RuntimeError("it broke")
        return str(args)


@pytest.mark.parametrize("msg,want", [
    ({"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {}},
     {"jsonrpc": "2.0", "id": 1, "result": {"protocolVersion": "2025-06-18", "capabilities": {"tools": {}},
                                             "serverInfo": {"name": "noesis-tools", "version": "1"}}}),
    ({"jsonrpc": "2.0", "method": "notifications/initialized"}, None),
    ({"jsonrpc": "2.0", "id": 2, "method": "tools/list"},
     {"jsonrpc": "2.0", "id": 2, "result": {"tools": [{"name": "echo", "description": "Echo", "inputSchema": {"type": "object"}},
                                                      {"name": "boom", "description": "Fails", "inputSchema": {"type": "object"}}]}}),
    ({"jsonrpc": "2.0", "id": 3, "method": "tools/call", "params": {"name": "echo", "arguments": {"a": 1}}},
     {"jsonrpc": "2.0", "id": 3, "result": {"content": [{"type": "text", "text": "{'a': 1}"}], "isError": False}}),
    ({"jsonrpc": "2.0", "id": 4, "method": "tools/call", "params": {"name": "boom"}},
     {"jsonrpc": "2.0", "id": 4, "result": {"content": [{"type": "text", "text": "it broke"}], "isError": True}}),
    ({"jsonrpc": "2.0", "id": 5, "method": "tools/call", "params": {"name": "nope"}},
     {"jsonrpc": "2.0", "id": 5, "error": {"code": -32602, "message": "unknown tool: 'nope'"}}),
    ({"jsonrpc": "2.0", "id": 6, "method": "resources/list"},
     {"jsonrpc": "2.0", "id": 6, "error": {"code": -32601, "message": "no such method"}}),
])
def test_p_toolconn_01_the_server_answers(msg, want) -> None:
    assert asyncio.run(handle(_Registry(), msg)) == want


# ── both Brains (P-TOOLCONN-03) ───────────────────────────────────────────────


@pytest.fixture
def offline_web():
    restore = install_offline_web()
    yield
    restore()


URL_LIST = [
    "http://127.0.0.1:1/x", "http://localhost/a", "http://10.0.0.1/", "http://192.168.1.1/admin", "http://[::1]/",
    "ftp://example.org/f", "file:///etc/passwd", "http://user:pass@example.org/", "http:///nohost", "not a url",
    "http://169.254.169.254/latest/meta-data", "", "http://0.0.0.0/",
]
PUBLIC_URL = "http://user:pass@example.org/"
URLS = st.sampled_from(URL_LIST)


def test_p_toolconn_03_no_url_opens_a_connection_off_the_machine(offline_web, monkeypatch) -> None:
    """Every URL the property draws, through the real ``web_fetch``: only ``PUBLIC_URL`` is fetched (from the
    fixed web), and no socket is opened to anything but this machine."""
    away: list[Any] = []
    real_connect = socket.socket.connect

    def connect(sock: socket.socket, address: Any) -> None:
        if isinstance(address, tuple) and address[0] not in ("127.0.0.1", "::1", "localhost"):
            away.append(address)
            raise OSError("this test opens no connection off the machine")
        real_connect(sock, address)

    monkeypatch.setattr(socket.socket, "connect", connect)
    fetch = next(t.handler for t in build_research_tools(AAUConfig()) if t.spec.name == "web_fetch")
    got = {url: asyncio.run(fetch({"url": url})) for url in URL_LIST}
    assert [url for url, answer in got.items() if MARK in answer] == [PUBLIC_URL]
    assert away == []


@st.composite
def turn(draw: Any) -> str:
    if draw(st.integers(0, 3)) == 0:
        return json.dumps({"message": {"role": "assistant", "content": draw(st.text(max_size=30))}, "done": True})
    calls = []
    for _ in range(draw(st.integers(1, 2))):
        if draw(st.integers(0, 5)) == 0:
            calls.append({"function": {"name": "teleport", "arguments": {}}})
        else:
            args: dict[str, Any] = {"url": draw(URLS)}
            if draw(st.booleans()):
                args["max_chars"] = draw(st.integers(1, 5000))
            calls.append({"function": {"name": "web_fetch", "arguments": args}})
    return json.dumps({"message": {"role": "assistant", "content": "", "tool_calls": calls}, "done": True})


TICKS = list(range(1, 506))


def _kind(r: dict[str, str]) -> str:
    if '"tools":' in r["body"]:
        return "tools"
    return "probe" if r["path"] == "/api/tags" else "other"


def _memories(path: Path) -> list[list[Any]]:
    conn = sqlite3.connect(path)
    rows = [list(r) for r in conn.execute("SELECT * FROM memories ORDER BY rowid")]
    conn.close()
    for r in rows:
        r[-1] = NOW if NOW_FORM.fullmatch(r[-1]) else r[-1]
    return rows


async def _python(turns: list[str], data_dir: Path):
    stub = ToolStub("ollama", turns)
    url = await stub.start()
    try:
        with _env({"NOUS_DID": None, "NOUS_HOME": None}):
            app = create_brain_app(nous_name="kai", config_data=yaml.safe_load(NOUS), data_dir=str(data_dir),
                                   llm_provider="ollama", ollama_host=url, small_model_override="qwen3:4b",
                                   primary_model_override="qwen3:4b", large_model_override="qwen3:4b")
            handler = app.handler
            assert handler.use_own_clock()
            out = []
            for t in TICKS:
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


async def _rust(did: str, turns: list[str], data_dir: Path, request: Path):
    stub = ToolStub("ollama", turns)
    url = await stub.start()
    try:
        request.write_text(json.dumps({"yaml": NOUS, "did": did, "data_dir": str(data_dir), "ticks": TICKS,
                                       "env": {"LLM_PROVIDER": "ollama", "LLM_MODEL": "qwen3:4b", "OLLAMA_HOST": url},
                                       "tools_command": SERVER}), encoding="utf-8")
        proc = await asyncio.create_subprocess_exec(REPLAY, str(request), stdout=asyncio.subprocess.PIPE,
                                                    stderr=asyncio.subprocess.PIPE)
        out, err = await asyncio.wait_for(proc.communicate(), timeout=120)
        assert proc.returncode == 0, err.decode()
        rust = [(NOW_FORM.sub(NOW, s["state"].replace(url, "{stub}")), s["hashes"]) for s in json.loads(out)]
        return rust, [{**r, "body": r["body"].replace(url, "{stub}")} for r in stub.requests]
    finally:
        await stub.stop()


@needs_replay
@seed(SEED)
@pbt
@given(turns=st.lists(turn(), min_size=1, max_size=6))
def test_p_toolconn_03_the_connectors_tools_answer_as_the_registry_does(turns) -> None:
    with tempfile.TemporaryDirectory() as tmp:
        restore = install_offline_web()  # the connector's process installs its own (SERVER)
        try:
            python, py_sent, did = asyncio.run(_python(turns, Path(tmp) / "py"))
        finally:
            restore()
        rust, rs_sent = asyncio.run(_rust(did, turns, Path(tmp) / "rs", Path(tmp) / "request.json"))
        event(f"the public page was read: {any(MARK in r['body'] for r in py_sent)}")
        event(f"tool-loop turns: {min(sum(1 for r in py_sent if _kind(r) == 'tools'), 6)}")
        for k in ("tools", "probe", "other"):
            assert [r for r in rs_sent if _kind(r) == k] == [r for r in py_sent if _kind(r) == k], f"{k} requests"
        for t, (p, r) in zip(TICKS, zip(python, rust, strict=True)):
            assert r[0] == p[0], f"tick {t}: /local/state"
            assert r[1] == p[1], f"tick {t}: state hashes"
        assert _memories(Path(tmp) / "rs" / "nous.db") == _memories(Path(tmp) / "py" / "nous.db"), "memories"
