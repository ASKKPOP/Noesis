"""Differential property test: tool use on the wire in the Rust Brain is Python's (P-TOOLWIRE-04; the
inputs also exercise P-TOOLWIRE-01 … 03).

Hypothesis generates a tool-use call and what the model server answers:
- the loop's messages (text, ``tool_use`` and ``tool_result`` blocks, odd shapes the loop never makes);
- the tools and options;
- the replies (tool calls of every shape, text that is not text, errors, garbage).
The Ollama and Claude clients and the router make the call in Python, and the Rust program
``noesis-brain-replay`` (``"mode": "tools"``) makes it against its own copy of the scripted server.
What each sent (method, path, the headers a model server reads, the body byte for byte) and how each
read the outcome must match.

Needs NOESIS_BRAIN_RS_REPLAY_BIN (else skipped; CI builds it). Seed: PBT_SEED (printed).
Cases: PBT_CASES (default 1000).
"""
from __future__ import annotations

import asyncio
import json
import os
import random
import tempfile
from pathlib import Path
from typing import Any

import pytest
from hypothesis import HealthCheck, event, given, seed, settings
from hypothesis import strategies as st

from noesis_brain.llm.claude import ClaudeAdapter
from noesis_brain.llm.ollama import OllamaAdapter
from noesis_brain.llm.router import ModelRouter
from noesis_brain.llm.types import GenerateOptions, LLMConfig, ModelTier
from scripts.parity_chat import CLAUDE_KEY, Stub, _env, _j, _t
from scripts.parity_tools import _options, _outcome, _specs

SEED = int(os.environ.get("PBT_SEED") or random.SystemRandom().randrange(2**32))
CASES = int(os.environ.get("PBT_CASES") or 1000)
REPLAY = os.environ.get("NOESIS_BRAIN_RS_REPLAY_BIN", "")

pytestmark = pytest.mark.skipif(not REPLAY, reason="NOESIS_BRAIN_RS_REPLAY_BIN (the Rust replay program) is not set")

pbt = settings(max_examples=CASES, deadline=None, database=None,
               suppress_health_check=[HealthCheck.too_slow, HealthCheck.data_too_large])


@pytest.fixture(scope="module", autouse=True)
def _print_seed(pytestconfig):
    pytestconfig.get_terminal_writer().line(f"\n[pbt] tool use on the wire differential: seed={SEED} cases={CASES}")


def test_the_named_program_exists() -> None:
    assert Path(REPLAY).is_file(), f"NOESIS_BRAIN_RS_REPLAY_BIN={REPLAY} is not a file"


# no unassigned code points: Python escapes those in an error repr from its Unicode database, the Rust
# repr does not (a known difference, brain/parity/README.md)
TEXT = st.text(alphabet=st.characters(blacklist_categories=("Cs", "Cn")), max_size=12)
SCALAR = st.one_of(TEXT, st.integers(-3, 3), st.booleans(), st.none(), st.floats(allow_nan=False, allow_infinity=False, width=32))
JSONISH = st.recursive(SCALAR, lambda inner: st.one_of(st.lists(inner, max_size=3),
                                                       st.dictionaries(TEXT, inner, max_size=3)), max_leaves=6)


@st.composite
def block(draw: Any) -> dict[str, Any]:
    kind = draw(st.sampled_from(["text", "tool_use", "tool_result", "image"]))
    b: dict[str, Any] = {"type": kind}
    if kind == "text" and draw(st.integers(0, 5)):
        b["text"] = draw(TEXT)
    if kind == "tool_use":
        b["id"] = "call_" + draw(st.sampled_from(["1", "2"]))
        b["name"] = draw(st.sampled_from(["web_search", "web_fetch", "x"]))
        if draw(st.booleans()):
            b["input"] = draw(st.dictionaries(TEXT, SCALAR, max_size=2))
    if kind == "tool_result":
        b["tool_use_id"] = "call_1"
        if draw(st.integers(0, 4)):
            b["content"] = draw(st.one_of(TEXT, JSONISH))
    return b


@st.composite
def messages(draw: Any) -> list[dict[str, Any]]:
    out = []
    for _ in range(draw(st.integers(1, 4))):
        m: dict[str, Any] = {}
        if draw(st.integers(0, 6)):
            m["role"] = draw(st.sampled_from(["user", "assistant", "system"]))
        if draw(st.integers(0, 6)):
            m["content"] = draw(st.one_of(TEXT, st.lists(block(), max_size=3)))
        out.append(m)
    return out


TOOLS = st.lists(st.builds(lambda n, d, s: {"name": n, "description": d, "input_schema": s},
                           st.sampled_from(["web_search", "web_fetch", "ünï"]), TEXT,
                           st.dictionaries(TEXT, SCALAR, max_size=2)), max_size=3)
OPTIONS = st.one_of(st.none(), st.fixed_dictionaries({}, optional={
    "system_prompt": TEXT, "temperature": st.sampled_from([0.0, 0.3, 0.7, 1.0]), "max_tokens": st.integers(1, 4096)}))


@st.composite
def ollama_reply(draw: Any) -> dict[str, Any]:
    kind = draw(st.sampled_from(["ok", "ok", "ok", "status", "garbage"]))
    if kind == "status":
        return _t(draw(st.sampled_from([400, 404, 500, 503])), draw(TEXT))
    if kind == "garbage":
        return _t(200, draw(st.sampled_from(["", "nope", "[1]", "{\"message\": 3}"])))
    msg: dict[str, Any] = {}
    if draw(st.integers(0, 5)):
        msg["content"] = draw(st.one_of(TEXT, JSONISH))
    if draw(st.booleans()):
        calls = []
        for _ in range(draw(st.integers(0, 3))):
            fn: dict[str, Any] = {}
            if draw(st.integers(0, 5)):
                fn["name"] = draw(st.sampled_from(["web_search", "web_fetch", ""]))
            if draw(st.integers(0, 5)):
                fn["arguments"] = draw(st.one_of(st.dictionaries(TEXT, SCALAR, max_size=2), TEXT,
                                                 st.builds(json.dumps, st.dictionaries(TEXT, SCALAR, max_size=2))))
            calls.append({"function": fn} if draw(st.integers(0, 8)) else draw(st.sampled_from([{}, {"function": {}}])))
        msg["tool_calls"] = calls if draw(st.integers(0, 3)) else draw(st.sampled_from([None, [], {}, {"a": 1}, "xy"]))
    data: dict[str, Any] = {"message": msg}
    if draw(st.booleans()):
        data["prompt_eval_count"] = draw(st.integers(0, 99))
        data["eval_count"] = draw(st.integers(0, 99))
    return _j(200, json.dumps(data, ensure_ascii=draw(st.booleans())))


@st.composite
def claude_reply(draw: Any) -> dict[str, Any]:
    if draw(st.integers(0, 5)) == 0:
        return _j(draw(st.sampled_from([400, 404, 401])),
                  json.dumps({"type": "error", "error": {"type": "invalid_request_error", "message": draw(TEXT)}}))
    content = []
    for _ in range(draw(st.integers(0, 3))):
        kind = draw(st.sampled_from(["text", "tool_use", "thinking"]))
        if kind == "text":
            content.append({"type": "text", "text": draw(TEXT) if draw(st.integers(0, 6)) else draw(st.sampled_from([3, None, ["a"]]))})
        elif kind == "tool_use":
            content.append({"type": "tool_use", "id": "toolu_" + draw(st.sampled_from(["a", "b"])),
                            "name": draw(st.sampled_from(["web_search", "web_fetch"])),
                            "input": draw(st.dictionaries(TEXT, SCALAR, max_size=2))})
        else:
            content.append({"type": "thinking", "thinking": draw(TEXT), "signature": "s"})
    body = {"id": "msg_1", "type": "message", "role": "assistant", "model": "claude-sonnet-4-6", "content": content,
            "stop_reason": draw(st.sampled_from(["end_turn", "tool_use", "max_tokens", None])), "stop_sequence": None,
            "usage": {"input_tokens": draw(st.integers(0, 50)), "output_tokens": draw(st.integers(0, 50))}}
    return _j(200, json.dumps(body))


async def _python(provider: str, script: dict[str, Any], msgs: Any, tools: Any, options: Any) -> tuple[Any, list[Any]]:
    stub = Stub(script)
    url = await stub.start()
    try:
        specs, opts = _specs(tools), _options(options)
        if provider == "ollama":
            adapter = OllamaAdapter(model="qwen3:4b", base_url=url)
            result = await _outcome(adapter.generate_with_tools(msgs, specs, opts), url)
            await adapter.close()
        elif provider == "claude":
            with _env({"ANTHROPIC_BASE_URL": url}):
                adapter = ClaudeAdapter(model="claude-sonnet-4-6", api_key=CLAUDE_KEY)
                result = await _outcome(adapter.generate_with_tools(msgs, specs, opts), url)
                await adapter.close()
        else:
            router = ModelRouter(LLMConfig(provider="ollama"))
            for tier in ModelTier:
                router.register_tier(tier, OllamaAdapter(model="qwen3:4b", base_url=url))
            result = await _outcome(router.generate_with_tools(msgs, specs, opts or GenerateOptions()), url)
            await router.close()
        return result, stub.requests
    finally:
        await stub.stop()


async def _rust(provider: str, script: dict[str, Any], msgs: Any, tools: Any, options: Any) -> tuple[Any, list[Any]]:
    stub = Stub(script)
    url = await stub.start()
    try:
        with tempfile.TemporaryDirectory() as tmp:
            request = Path(tmp) / "request.json"
            request.write_text(json.dumps({"mode": "tools", "provider": provider, "url": url, "key": CLAUDE_KEY,
                                           "messages": msgs, "tools": tools, "options": options}), encoding="utf-8")
            proc = await asyncio.create_subprocess_exec(REPLAY, str(request), stdout=asyncio.subprocess.PIPE,
                                                        stderr=asyncio.subprocess.PIPE)
            out, err = await asyncio.wait_for(proc.communicate(), timeout=60)
            assert proc.returncode == 0, err.decode()
        return json.loads(out), stub.requests
    finally:
        await stub.stop()


@seed(SEED)
@pbt
@given(provider=st.sampled_from(["ollama", "ollama", "claude", "router"]), msgs=messages(), tools=TOOLS, options=OPTIONS,
       ollama=st.lists(ollama_reply(), min_size=1, max_size=2), claude=claude_reply(),
       tags=st.lists(st.booleans(), min_size=1, max_size=2))
def test_p_toolwire_04_the_rust_clients_send_and_read_as_python_does(provider, msgs, tools, options, ollama, claude,
                                                                      tags) -> None:
    if provider == "claude":
        script = {"POST /v1/messages": [claude]}
    else:
        script = {"POST /api/chat": ollama,
                  "GET /api/tags": [_j(200, "{\"models\": []}") if up else _t(500, "") for up in tags]}
    if provider == "router" and options is None:
        options = {}
    python, py_sent = asyncio.run(_python(provider, script, msgs, tools, options))
    rust, rs_sent = asyncio.run(_rust(provider, script, msgs, tools, options))
    event(f"{provider}: {next(iter(python))}")
    assert rust == json.loads(json.dumps(python)), f"outcome\nmessages: {msgs}\nscript: {script}"
    assert [(r["method"], r["path"], r["headers"], r["body"]) for r in rs_sent] == \
           [(r["method"], r["path"], r["headers"], r["body"]) for r in py_sent], f"requests\nmessages: {msgs}"
