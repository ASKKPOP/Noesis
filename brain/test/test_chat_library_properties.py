"""P-CHATLIB-01..03 on the real build_own_tools over a real BrainHandler with a real MemoryStore:

- P-CHATLIB-01: memory_search returns only memories that hold a word of the query (ignoring case, the
  word's end punctuation cut), most words first and newer first among equals, at most `limit`.
- P-CHATLIB-02: the skill library changes only by a my_skill_learn that is accepted: it takes exactly a
  valid, new name while there are fewer than 100 skills; a refusal changes nothing; no skill is ever
  replaced or removed; what is read back is what was learned.
- P-CHATLIB-03: my_connectors names exactly the servers of NOUS_HOME/mcp.json that have a valid name and
  a command, sorted, each not running, and nothing else of the file.

Same rules as verification/tla/ChatLibrary.tla and verification/lean/Verification/ChatLibrary.lean.
Seed PBT_SEED; cases PBT_CASES (default 1000).
"""
from __future__ import annotations

import asyncio
import json
import os
import random
import re
import tempfile
from pathlib import Path
from typing import Any

from hypothesis import HealthCheck, example, given, seed, settings
from hypothesis import strategies as st

from noesis_brain.memory.sqlite_store import MemoryStore
from noesis_brain.memory.stream import MemoryStream
from noesis_brain.skills.store import SkillStore
from noesis_brain.tools import own
from noesis_brain.tools.own import build_own_tools

from test.peer_inbox_support import make_handler

SEED = int(os.environ.get("PBT_SEED") or random.SystemRandom().randrange(2**32))
CASES = int(os.environ.get("PBT_CASES") or 1000)
SETTINGS = settings(max_examples=CASES, deadline=None, suppress_health_check=list(HealthCheck))
print(f"[test_chat_library_properties] PBT_SEED={SEED} PBT_CASES={CASES}")


def _handler(**kwargs: Any) -> Any:
    return make_handler("did:noesis:nous:june", memory=MemoryStream(MemoryStore(":memory:")), **kwargs)


def _run(tools: Any, name: str, inp: dict) -> tuple[bool, Any]:
    try:
        return True, json.loads(asyncio.run(tools.execute(name, inp)))
    except ValueError as e:
        return False, str(e)


_word = st.sampled_from(["blue", "Blue", "garden", "star", "stars", "été", "ÉTÉ", "r-07", "a"])
_token = st.tuples(st.sampled_from(["", "\"", "("]), _word, st.sampled_from(["", ".", "?", "\"", ")", "s"])).map("".join)
_content = st.lists(_token, min_size=1, max_size=5).map(" ".join)
_query = st.lists(_token, min_size=1, max_size=4).map(" ".join)


@seed(SEED)
@SETTINGS
@given(st.lists(_content, max_size=12), _query, st.one_of(st.none(), st.integers(-3, 30)))
def test_p_chatlib_01_search(contents: list[str], query: str, limit: int | None) -> None:
    h = _handler()
    for i, c in enumerate(contents):
        h.memory.record_event(content=c, source_did="did:noesis:nous:june", tick=i)
    ok, found = _run(build_own_tools(h), "memory_search", {"query": query} | ({} if limit is None else {"limit": limit}))
    assert ok
    words = {w.strip(".,;:!?\"'()[]") for w in query.lower().split()} - {""}
    score = [sum(w in c.lower() for w in words) for c in contents]
    # newest first, then by score: the property said on its own
    want = sorted((i for i in range(len(contents)) if score[i]), key=lambda i: (-score[i], -i))
    want = want[: 10 if limit is None else max(1, min(limit, 20))]
    assert [(m["tick"], m["content"]) for m in found] == [(i, contents[i]) for i in want]


_name = st.one_of(st.sampled_from(["a", "b", "A", "water_garden", "x-1", "___", "-", "", "café", "a b", "a\n", "b" * 64, "b" * 65]), st.integers(), st.none())
_text = st.one_of(st.sampled_from(["do it", "  pad  ", "", " ", "d" * 200, "d" * 201, "i" * 1000, "i" * 1001, "é" * 200]), st.integers(), st.none())
_learn = st.fixed_dictionaries({"name": _name, "description": _text, "instructions": _text})
_good = st.fixed_dictionaries({"name": st.sampled_from(["a", "b", "c", "d", "e"]), "description": st.just("d"), "instructions": st.sampled_from(["one", "two"])})
_step = st.one_of(
    st.tuples(st.just("my_skill_learn"), _good), st.tuples(st.just("my_skill_learn"), _learn),
    st.tuples(st.just("my_skills"), st.just({})), st.tuples(st.just("my_skills"), st.fixed_dictionaries({"name": _name})),
)


def _valid(inp: dict) -> bool:
    name, d, i = inp["name"], inp["description"], inp["instructions"]
    return (isinstance(name, str) and re.fullmatch(r"[A-Za-z0-9_-]{1,64}", name) is not None and re.search(r"[A-Za-z0-9]", name) is not None
            and isinstance(d, str) and d.strip() != "" and len(d) <= 200
            and isinstance(i, str) and i.strip() != "" and len(i) <= 1000)


@seed(SEED)
@SETTINGS
@given(st.lists(_step, min_size=1, max_size=12), st.sampled_from([2, 3, 100]))
def test_p_chatlib_02_skill_library(steps: list[tuple[str, dict]], cap: int) -> None:
    h = _handler()
    tools = build_own_tools(h)
    kept: dict[str, tuple[str, str]] = {}
    old, own.SKILLS_MAX = own.SKILLS_MAX, cap
    try:
        for name, inp in steps:
            ok, out = _run(tools, name, inp)
            if name == "my_skill_learn":
                assert ok == (_valid(inp) and inp["name"] not in kept and len(kept) < cap), (inp, out)
                if ok:
                    assert out == {"learned": inp["name"]}
                    kept[inp["name"]] = (inp["description"].strip(), inp["instructions"].strip())
            elif "name" in inp and inp["name"] is not None:
                assert ok == (isinstance(inp["name"], str) and inp["name"] in kept)
                if ok:
                    assert (out["description"], out["instructions"]) == kept[inp["name"]]
            else:
                assert ok
                assert out == [{"name": n, "description": kept[n][0], "uses": 0} for n in sorted(kept)][:20]
            rows = h.memory._conn.execute("SELECT name, description, instructions FROM skills").fetchall()
            assert {r[0]: (r[1], r[2]) for r in rows} == kept
    finally:
        own.SKILLS_MAX = old


_server_name = st.sampled_from(["web-search", "google", "a", "0", "-a", "Bad", "a_b", "x" * 32, "x" * 33, ""])
_command = st.sampled_from(["uvx", " ", "", 3, None])
_server = st.one_of(
    st.fixed_dictionaries({"command": _command, "env": st.just({"TOKEN": "s3cret"})}),
    st.fixed_dictionaries({"url": st.just("s3cret")}), st.just([]), st.just("uvx"),
)
_file = st.one_of(
    st.dictionaries(_server_name, _server, max_size=6).map(lambda s: json.dumps({"mcpServers": s})),
    st.sampled_from(["", "{", "[]", "{}", '{"mcpServers": []}', '"mcpServers"', None]),
)


@seed(SEED)
@SETTINGS
@given(_file)
def test_p_chatlib_03_connectors(text: str | None) -> None:
    with tempfile.TemporaryDirectory() as home:
        if text is not None:
            (Path(home) / "mcp.json").write_text(text, encoding="utf-8")
        ok, out = _run(build_own_tools(_handler(nous_home=home)), "my_connectors", {})
    want: list[str] = []
    try:
        servers = json.loads(text or "")["mcpServers"]
        want = sorted(n for n, s in servers.items() if re.fullmatch(r"[a-z0-9][a-z0-9-]{0,31}", n)
                      and isinstance(s, dict) and isinstance(s.get("command"), str) and s["command"].strip())
    except (ValueError, KeyError, TypeError, AttributeError):
        pass
    assert ok and out == [{"name": n, "running": False} for n in want]


# P-SKSAFE-01. Python's own skill tool supports creates only.
@seed(SEED)
@SETTINGS
@given(st.lists(st.tuples(
    st.sampled_from(["", "<think>", "< / THInk >", "</THINK>", "</think>", "<analysis>", "</reasoning>", "<think attr='x'>"]),
    st.sampled_from(["description", "instructions"]), st.booleans(), st.text(alphabet="abc가나다", max_size=10),
), min_size=1, max_size=6))
@example([("<think>", "description", False, "")])  # Seed 20270101.
def test_p_sksafe_01(steps: list[tuple[str, str, bool, str]]) -> None:
    tools = build_own_tools(_handler())
    kept = None
    for marker, field, explicit, text in steps:
        args = {"name": "s", "description": "d", "instructions": "count"}
        args[field] = f"{text}{marker}53"
        if explicit:
            args["action"] = "create"
        ok, _ = _run(tools, "my_skill_learn", args)
        assert ok == (not marker and kept is None)
        if ok:
            kept = {k: v for k, v in args.items() if k != "action"}
        found, row = _run(tools, "my_skills", {"name": "s"})
        assert found == (kept is not None)
        if found:
            assert row == kept


def test_legacy_reasoning_does_not_block_reading_the_library() -> None:
    h = _handler()
    db = h.memory._conn
    db.execute("INSERT INTO skills(name,description,instructions) VALUES ('old','d','private</think>53')")
    tools = build_own_tools(h)
    args = {"name": "new", "description": "d", "instructions": "count 53 tiles"}
    assert not _run(tools, "my_skill_learn", dict(args, action="revise"))[0]
    assert _run(tools, "my_skill_learn", args)[0]
    assert {s.name: s.instructions for s in SkillStore(db).list_all()} == {
        "old": "private</think>53", "new": "count 53 tiles",
    }
