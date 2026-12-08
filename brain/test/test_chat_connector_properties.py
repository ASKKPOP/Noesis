"""P-CHATCONN-01/02 on the real BrainHandler.local_chat, my_connector_add and my_connector_remove, over
generated conversations with a generated NOUS_HOME/mcp.json:

- P-CHATCONN-01: the two tools are offered on a stream turn only, take exactly a valid input (each
  refusal with its exact text, in the spec's order), change nothing themselves and ask the owner with the
  exact question; a `connector` event is sent only on a stream turn whose message is exactly
  "Yes, change it" and whose previous chat turn asked about that very change; it carries the checked
  change (stripped fields), keys in the spec's order, once, with no model call. A connector ask and a
  setting ask share one slot.
- P-CHATCONN-02: no secret value passes through chat: a secret that is not a variable name is refused,
  and no such value is in any event the Brain makes (the `tool_start` line only echoes the model's own
  call), in the question, the reply or the memory.

Spec: docs/superpowers/specs/2026-12-06-connectors-from-chat-design.md. The model is a stand-in.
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

from noesis_brain.llm.types import LLMResponse, ToolCall

from test.peer_inbox_support import make_handler

SEED = int(os.environ.get("PBT_SEED") or random.SystemRandom().randrange(2**32))
CASES = int(os.environ.get("PBT_CASES") or 1000)
SETTINGS = settings(max_examples=CASES, deadline=None, suppress_health_check=list(HealthCheck))
print(f"[test_chat_connector_properties] PBT_SEED={SEED} PBT_CASES={CASES}")

YES = "Yes, change it"
ASKED = "Asked. Your human's answer comes in their next message; stop here."
NAME_ERR = "name must be 1-32 lowercase letters, digits or dashes, starting with a letter or digit"
ONE_ERR = "give a Python package or a command, not both"
PACKAGE_ERR = "package must be a non-blank text of at most 100 characters"
COMMAND_ERR = "command must be a non-blank text of at most 200 characters"
ARGS_WITH_PACKAGE = "args go with a command"
ARGS_ERR = "args must be at most 20 texts of at most 200 characters"
SECRETS_ERR = "secrets must be at most 10 different variable names: capitals, digits and _ only, starting with a capital or _"
ALLOW_ERR = "allow must be at most 20 different tool-name patterns of at most 64 characters"
REMOVE_ERR = "you have no connector with that name"
ADD_KEYS = ["type", "action", "name", "package", "command", "args", "secrets", "allow"]


# ── the spec, written out on its own ────────────────────────────────────────────────────────────────

def _names(text: str | None) -> list[str]:
    if text is None:
        return []
    try:
        servers = json.loads(text)["mcpServers"]
    except (ValueError, KeyError, TypeError):
        return []
    return sorted(servers) if isinstance(servers, dict) else []


def _field(raw: Any, most: int) -> str | None:
    return raw.strip() if isinstance(raw, str) and raw.strip() and len(raw) <= most else None


def _expect_add(inp: dict, names: list[str]) -> str | dict:
    """The refusal text, or the change the owner is asked about."""
    name = inp.get("name")
    if not isinstance(name, str) or re.fullmatch(r"[a-z0-9][a-z0-9-]{0,31}", name) is None:
        return NAME_ERR
    if name in names:
        return f"you already have a connector named {name}"
    package, command = inp.get("package"), inp.get("command")
    if (package is None) == (command is None):
        return ONE_ERR
    args: list[str] = []
    if package is not None:
        package = _field(package, 100)
        if package is None:
            return PACKAGE_ERR
        if inp.get("args") is not None:
            return ARGS_WITH_PACKAGE
    else:
        command = _field(command, 200)
        if command is None:
            return COMMAND_ERR
        raw = inp.get("args")
        if raw is not None:
            if not isinstance(raw, list) or len(raw) > 20 or any(_field(a, 200) is None for a in raw):
                return ARGS_ERR
            args = [_field(a, 200) for a in raw]
    secrets = inp.get("secrets")
    secrets = [] if secrets is None else secrets
    if (not isinstance(secrets, list) or len(secrets) > 10
            or any(not isinstance(s, str) or re.fullmatch(r"[A-Z_][A-Z0-9_]{0,63}", s) is None for s in secrets)
            or len(set(secrets)) != len(secrets)):
        return SECRETS_ERR
    allow = inp.get("allow")
    allow = [] if allow is None else allow
    if not isinstance(allow, list) or len(allow) > 20 or any(_field(a, 64) is None for a in allow):
        return ALLOW_ERR
    allow = [_field(a, 64) for a in allow]
    if len(set(allow)) != len(allow):
        return ALLOW_ERR
    return {"action": "add", "name": name, "package": package, "command": command,
            "args": args, "secrets": list(secrets), "allow": allow}


def _question(change: dict) -> str:
    if change["action"] == "remove":
        return f"Remove my connector {change['name']}? Its secrets go with it. Your Brain restarts to apply it."
    if change["package"] is not None:
        run = f"Python package {change['package']}"
    else:
        run = f"command {change['command']}" + "".join(f" {a}" for a in change["args"])
    s = change["secrets"]
    secrets_said = "" if not s else (f" You type its secret in the app: {s[0]}." if len(s) == 1
                                     else f" You type its secrets in the app: {', '.join(s)}.")
    allow_said = f" It may use only these tools: {', '.join(change['allow'])}." if change["allow"] else ""
    return f"Add the connector {change['name']} ({run}) for me?{secrets_said}{allow_said} Your Brain restarts to apply it."


def _takes_setting(inp: dict) -> bool:
    s, v = inp["setting"], inp["value"]
    return (s == "provider" and v in ("ollama", "claude")) or (s == "join_grid" and v in ("on", "off")) or (
        s == "model" and isinstance(v, str) and re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._:/-]{0,99}", v) is not None)


# ── generated inputs ────────────────────────────────────────────────────────────────────────────────

_file_name = st.sampled_from(["github", "web-search", "google", "Bad Name", "x_y", "", "é"])
_entry = st.sampled_from([{"command": "uvx"}, {"command": " "}, {}, [], "uvx", {"url": "s3cret"}])
_listed = st.builds(lambda base, more: json.dumps({"mcpServers": {**base, **more}}),
                    st.sampled_from([{}, {"github": {"command": "uvx"}}, {"google": []}]),
                    st.dictionaries(_file_name, _entry, max_size=4))
_file = st.one_of(
    _listed, _listed, _listed,
    st.sampled_from([None, "", "{", "[]", "{}", '{"mcpServers": []}', '{"mcpServers": "x"}']),
)
_name = st.sampled_from(["github", "web-search", "google", "new-one", "a", "0", "x" * 32,
                         "-a", "Bad Name", "x_y", "x" * 33, "", "é", None, 3])
_new_name = st.sampled_from(["new-one", "a", "0", "x" * 32, "slack-2"])
_package = st.sampled_from(["mcp-server-github", "  pkg  ", "p" * 100, " ", "", "p" * 101, 3, []])
_command = st.sampled_from(["/usr/local/bin/x", " npx ", "c" * 200, "", " ", "c" * 201, 3])
_arg = st.sampled_from([" --stdio ", "-v", "a" * 200, "", " ", "a" * 201, 3])
_secret_name = st.sampled_from(["GITHUB_TOKEN", "_X", "A", "API_KEY2", "A" * 64])
_secret_value = st.one_of(
    st.from_regex(r"[a-z0-9]{12,40}", fullmatch=True),
    st.from_regex(r"[a-z]{6,10}_[a-z0-9]{6,10}", fullmatch=True),  # a variable name in lower case
    st.from_regex(r"ghp_[A-Za-z0-9]{8,36}", fullmatch=True),
    st.from_regex(r"[a-z]{4,10} [0-9]{6,10}", fullmatch=True),
    st.from_regex(r"[A-Z_]{3,10}=[A-Za-z0-9]{6,20}", fullmatch=True),
    st.from_regex(r"[A-Z]{2,4}-[A-Z0-9]{8,20}", fullmatch=True),
    st.from_regex(r"9[A-Z0-9_]{8,20}", fullmatch=True),
    st.just("A" * 65),
)
# a lower-case name where a variable name goes, the nearest miss
_lower_name = st.from_regex(r"[a-z_][a-z0-9_]{0,20}", fullmatch=True)
_pattern = st.sampled_from(["read_*", " get ", "p" * 64, "", " ", "p" * 65, 3])


def _list(item: Any, most: int) -> Any:
    """A list of at most ``most`` items, or one item too many."""
    return st.one_of(st.lists(item, max_size=most), st.lists(item, min_size=most + 1, max_size=most + 1))


_lists = {
    "args": st.one_of(st.none(), _list(_arg, 20), st.just("--stdio")),
    "secrets": st.one_of(st.none(), _list(st.one_of(_secret_name, _lower_name, _secret_value, st.just(3)), 10), st.just("TOKEN")),
    "allow": st.one_of(st.none(), _list(_pattern, 20), st.just("read_*")),
}
_any_add = st.fixed_dictionaries({"name": _name}, optional={
    "package": st.one_of(st.none(), _package), "command": st.one_of(st.none(), _command), **_lists})
# an add the tool takes (unless its name is listed): a package, or a command with or without args
_good_add = st.builds(
    lambda name, run, secrets, allow: {"name": name, **run,
                                       **({"secrets": secrets} if secrets else {}), **({"allow": allow} if allow else {})},
    st.one_of(_new_name, _name),
    st.one_of(st.fixed_dictionaries({"package": st.sampled_from(["mcp-server-github", "  pkg  "])}),
              st.fixed_dictionaries({"command": st.sampled_from(["/usr/local/bin/x", " npx "])},
                                    optional={"args": st.lists(st.sampled_from([" --stdio ", "-v", "x"]), max_size=3)})),
    st.lists(_secret_name, max_size=3, unique=True),
    st.lists(st.sampled_from(["read_*", " get ", "list"]), max_size=3, unique_by=str.strip),
)
# a good add with one of its lists generated anyhow: the later refusals
_near_add = st.builds(lambda a, more: {**a, **more}, _good_add,
                      st.one_of(*(st.fixed_dictionaries({k: v}) for k, v in _lists.items()),
                                st.fixed_dictionaries({"secrets": st.lists(st.one_of(_secret_name, _lower_name),
                                                                           min_size=1, max_size=4, unique=True)})))
_call = st.one_of(
    _good_add.map(lambda a: ("my_connector_add", a)),
    _near_add.map(lambda a: ("my_connector_add", a)),
    _any_add.map(lambda a: ("my_connector_add", a)),
    st.sampled_from(["github", "github", "web-search", "google"]).map(lambda n: ("my_connector_remove", {"name": n})),
    st.fixed_dictionaries({}, optional={"name": _name}).map(lambda a: ("my_connector_remove", a)),
    st.sampled_from([("provider", "claude"), ("join_grid", "on"), ("model", "-x"), ("colour", "red")])
    .map(lambda t: ("my_settings_set", {"setting": t[0], "value": t[1]})),
    st.just(("ask_owner", {"question": "Which?", "choices": [YES, "b"]})),
    st.just(("goals_list", {})),
)
_message = st.sampled_from([YES, YES, YES, "yes, change it", " Yes, change it", "Yes, change it.", "No", "hello"])
# one chat turn: the message, streamed or not (mostly streamed), and the tool calls the model then makes
_turn = st.tuples(_message, st.sampled_from([True, True, True, False]), st.lists(_call, max_size=3))


class _Model:
    supports_tools = True

    def __init__(self) -> None:
        self.calls: list = []
        self.asked = 0
        self.offered: list[list[str]] = []

    async def generate_with_tools(self, messages: list[dict], tools: list[Any], opts: Any) -> LLMResponse:
        self.asked += 1
        self.offered.append([t.name for t in tools])
        calls, self.calls = self.calls, []
        if not calls:
            return LLMResponse(text="ok", model="m", provider="mock", usage={}, stop_reason="end_turn")
        return LLMResponse(text="", model="m", provider="mock", usage={}, stop_reason="tool_use",
                           tool_calls=[ToolCall(id=f"c{i}", name=n, input=a) for i, (n, a) in enumerate(calls)])


def _home(text: str | None) -> tempfile.TemporaryDirectory:
    home = tempfile.TemporaryDirectory()
    if text is not None:
        (Path(home.name) / "mcp.json").write_text(text, encoding="utf-8")
    return home


APPLIED = {"add": 0, "remove": 0, "refused": 0}
REFUSED: set[str] = set()  # each refusal class seen

# One conversation that reaches every outcome on every run, whatever the seed: each refusal in the spec's
# order, then an add and a remove the owner confirms. The generated cases still run in full; this only
# makes the coverage check below independent of the seed (a seed once missed PACKAGE_ERR).
_EVERY_OUTCOME_FILE = json.dumps({"mcpServers": {"github": {"command": "uvx"}}})
_EVERY_OUTCOME_TURNS = [
    ("hello", True, [("my_connector_add", call)]) for call in (
        {"name": "Bad Name", "package": "pkg"},                                 # NAME_ERR
        {"name": "github", "package": "pkg"},                                   # already
        {"name": "new-one"},                                                    # ONE_ERR
        {"name": "new-one", "package": " "},                                    # PACKAGE_ERR
        {"name": "new-one", "package": "pkg", "args": ["-v"]},                  # ARGS_WITH_PACKAGE
        {"name": "new-one", "command": " "},                                    # COMMAND_ERR
        {"name": "new-one", "command": "npx", "args": "--stdio"},               # ARGS_ERR
        {"name": "new-one", "package": "pkg", "secrets": ["github_token"]},     # SECRETS_ERR
        {"name": "new-one", "package": "pkg", "allow": [" "]},                  # ALLOW_ERR
    )
] + [
    ("hello", True, [("my_connector_remove", {"name": "nope"})]),              # REMOVE_ERR
    ("hello", True, [("my_connector_add", {"name": "new-one", "package": "pkg"})]),
    (YES, True, []),                                                            # add applied
    ("hello", True, [("my_connector_remove", {"name": "github"})]),
    (YES, True, []),                                                            # remove applied
]


@seed(SEED)
@SETTINGS
@given(_file, st.lists(_turn, min_size=1, max_size=8))
@example(_EVERY_OUTCOME_FILE, _EVERY_OUTCOME_TURNS)
def test_p_chatconn_01_only_the_owner_s_yes_changes_a_connector(text: str | None, turns: list[tuple]) -> None:
    with _home(text) as home:
        names = _names(text)
        h = make_handler("did:noesis:nous:june", nous_home=home)
        model = _Model()
        h.llm = model
        pending: tuple[str, Any] | None = None  # ("setting", (s, v)) or ("connector", change)
        for message, streamed, calls in turns:
            events: list[dict] = []
            model.calls, model.asked, model.offered = list(calls), 0, []
            reply = asyncio.run(h.local_chat(message, [], on_event=events.append if streamed else None))
            shown = [e for e in events if e["type"] in ("connector", "setting")]
            confirm = pending is not None and streamed and message == YES
            before, pending = pending, None
            assert h._pending_setting is None or h._pending_connector is None
            if confirm:
                assert model.asked == 0 and h._last_chat_actions == [] and events == shown and len(shown) == 1
                if before[0] == "connector":
                    change = before[1]
                    APPLIED[change["action"]] += 1
                    assert shown[0] == {"type": "connector", **change}
                    assert list(shown[0]) == (ADD_KEYS if change["action"] == "add" else ADD_KEYS[:3])
                    assert reply == f"I asked the app to {change['action']} the connector {change['name']}."
                else:
                    assert shown == [{"type": "setting", "setting": before[1][0], "value": before[1][1]}]
                assert h.memory.record_event.call_args.kwargs["content"] == f"My human told me: \"{message}\" — I answered: \"{reply}\""
                assert h._pending_setting is None and h._pending_connector is None
                continue
            assert shown == []
            assert model.offered and all(
                ("my_connector_add" in o) == ("my_connector_remove" in o) == streamed for o in model.offered)
            if streamed:
                offered = model.offered[0]
                at = offered.index("my_settings_set")
                assert offered[at + 1:at + 3] == ["my_connector_add", "my_connector_remove"]
            else:
                assert h._pending_setting is None and h._pending_connector is None
                continue
            ends = [e for e in events if e["type"] == "tool_end"]
            # the turn stops at the first question, its own or ask_owner's
            for i, (name, inp) in enumerate(calls):
                if name == "ask_owner":
                    break
                if name == "my_settings_set":
                    if _takes_setting(inp):
                        pending = ("setting", (inp["setting"], inp["value"]))
                        break
                    continue
                if name == "my_connector_add":
                    want = _expect_add(inp, names)
                elif name == "my_connector_remove":
                    n = inp.get("name")
                    want = {"action": "remove", "name": n} if isinstance(n, str) and n in names else REMOVE_ERR
                else:
                    continue
                if isinstance(want, str):
                    APPLIED["refused"] += 1
                    REFUSED.add(want if not want.startswith("you already have") else "already")
                    assert ends[i] == {"type": "tool_end", "tool": name, "error": True, "output": f"tool error: {want}"}
                    continue
                pending = ("connector", want)
                asks = [e for e in events if e["type"] == "ask"]
                assert asks == [{"type": "ask", "question": _question(want), "choices": [YES, "No"]}]
                assert ends[i] == {"type": "tool_end", "tool": name, "error": False, "output": ASKED} and len(ends) == i + 1
                assert reply == asks[0]["question"]
                break
            # nothing is left asked but what the property says (a refused call asks nothing)
            assert h._pending_connector == (pending[1] if pending and pending[0] == "connector" else None)
            assert h._pending_setting == (pending[1] if pending and pending[0] == "setting" else None)


def test_p_chatconn_01_the_runs_above_reached_every_outcome() -> None:
    print(f"[test_chat_connector_properties] reached {APPLIED} {sorted(REFUSED)}")
    assert APPLIED["add"] > 0 and APPLIED["remove"] > 0 and APPLIED["refused"] > 0
    assert REFUSED == {NAME_ERR, "already", ONE_ERR, PACKAGE_ERR, COMMAND_ERR, ARGS_WITH_PACKAGE, ARGS_ERR,
                       SECRETS_ERR, ALLOW_ERR, REMOVE_ERR}


@seed(SEED)
@SETTINGS
@given(
    _new_name,
    st.lists(_secret_name, max_size=4, unique=True),
    st.lists(_secret_value, min_size=1, max_size=3),
    st.randoms(use_true_random=False),
    st.booleans(),
)
def test_p_chatconn_02_no_secret_value_passes(name: str, good: list[str], values: list[str], rnd: random.Random,
                                             confirm_good: bool) -> None:
    with _home(json.dumps({"mcpServers": {"github": {"command": "uvx"}}})) as home:
        h = make_handler("did:noesis:nous:june", nous_home=home)
        model = _Model()
        h.llm = model
        # a value where a variable name goes: refused, and the value is nowhere the Brain writes
        secrets = list(good)
        for v in values:
            secrets.insert(rnd.randrange(len(secrets) + 1), v)
        events: list[dict] = []
        model.calls = [("my_connector_add", {"name": name, "package": "mcp-server-x", "secrets": secrets})]
        reply = asyncio.run(h.local_chat("Add it.", [], on_event=events.append))
        ends = [e for e in events if e["type"] == "tool_end"]
        assert ends[0] == {"type": "tool_end", "tool": "my_connector_add", "error": True, "output": f"tool error: {SECRETS_ERR}"}
        assert h._pending_connector is None and not [e for e in events if e["type"] in ("ask", "connector")]
        written = [json.dumps(e, ensure_ascii=False) for e in events if e["type"] != "tool_start"]
        written += [reply, *(c.kwargs["content"] for c in h.memory.record_event.call_args_list)]
        assert not any(v in w for v in values for w in written)
        if not confirm_good:
            return
        # variable names only: the question names them, the event carries exactly them
        events = []
        model.calls = [("my_connector_add", {"name": name, "package": "mcp-server-x", "secrets": good})]
        reply = asyncio.run(h.local_chat("Add it.", [], on_event=events.append))
        said = "" if not good else (f" You type its secret in the app: {good[0]}." if len(good) == 1
                                    else f" You type its secrets in the app: {', '.join(good)}.")
        assert reply == f"Add the connector {name} (Python package mcp-server-x) for me?{said} Your Brain restarts to apply it."
        events = []
        asyncio.run(h.local_chat(YES, [], on_event=events.append))
        assert events == [{"type": "connector", "action": "add", "name": name, "package": "mcp-server-x",
                           "command": None, "args": [], "secrets": good, "allow": []}]
