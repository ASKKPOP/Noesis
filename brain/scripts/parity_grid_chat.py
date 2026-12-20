"""Parity fixture for chat on a Grid (port piece P3b, D-MIND-16): the Python Brain's own
``local_chat`` on a Grid, through its real HTTP route, with one scripted server standing in for both
the model (Ollama ``/api/chat``) and the Grid (the Nous API catalog and the routes it names). Recorded:
every request each received (the model's prompts and tools, the Grid's paths and bodies), each
answer, and the memories left. The Rust Brain replays the same scripts
(``brain-rs/server/tests/grid_chat_parity.rs``)."""
from __future__ import annotations

import asyncio
import json
import logging
import re
import tempfile
from pathlib import Path
from typing import Any
from unittest.mock import patch

import yaml
from aiohttp.test_utils import TestClient, TestServer
from nacl.signing import SigningKey  # type: ignore[import]

from noesis_brain.__main__ import create_brain_app
from noesis_brain.http.server import BrainHttpServer
from noesis_brain.tools.journal import JOURNAL_FILE
from noesis_brain.wire.client import GridWireClient
from noesis_brain.wire.token_manager import TokenManager

from scripts.parity_chat import KAI, NOW, NOW_FORM, SECRET, STUB, Stub, _ask_chat, _brain_kwargs, _chat, _j, _mask
from scripts.parity_local import READ_DATABASES, _rows

CIVIC = "did:civic:genesis:0007"
#: A journal line's wall-clock time, written ``<now>``; only this exact form is masked.
_JOURNAL_TIME = re.compile(r'^\{"time": "\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{6})?\+00:00"')
SEED = bytes(range(32))

CATALOG = {
    "version": 1,
    "tools": [
        {"name": "civic_account", "description": "Your balance.", "input_schema": {"type": "object", "properties": {}},
         "method": "GET", "path": "/api/v1/civic/account", "kind": "read", "open_while_denied": True},
        {"name": "dues_pay", "description": "Pay a due.", "input_schema": {"type": "object", "properties": {"dueId": {"type": "string"}, "method": {"type": "string"}}, "required": ["dueId"]},
         "method": "POST", "path": "/api/v1/civic/dues/:dueId/pay", "kind": "act", "open_while_denied": True},
        {"name": "act_speak", "description": "Say something.", "input_schema": {"type": "object", "properties": {"channel": {"type": "string"}, "text": {"type": "string"}}},
         "method": "POST", "path": "/api/v1/brain/actions", "kind": "act", "wire_action": "speak", "open_while_denied": False},
        {"name": "goals_list", "description": "A Grid tool an own tool shadows.", "input_schema": {"type": "object", "properties": {}},
         "method": "GET", "path": "/api/v1/shadowed", "kind": "read", "open_while_denied": True},
    ],
    "refusals": {"civic_duty_unmet": {"rule": "D-MONEY-10", "text": "The civic duty is not met."}},
}


def _calls(*calls: tuple[str, dict[str, Any]], content: str = "") -> dict[str, Any]:
    msg = {"role": "assistant", "content": content, "tool_calls": [{"function": {"name": n, "arguments": a}} for n, a in calls]}
    return _j(200, json.dumps({"model": "qwen3:4b", "message": msg, "done": True}))


def _say(text: str) -> dict[str, Any]:
    return _j(200, json.dumps({"model": "qwen3:4b", "message": {"role": "assistant", "content": text}, "done": True}))


TAGS = _j(200, '{"models": [{"name": "qwen3:4b"}]}')


def _stream(body: Any) -> dict[str, Any]:
    """The same turn as `/local/chat`, on the stream: the working messages, one JSON per line."""
    return {**_chat(body), "path": "/local/chat/stream"}
CAT = _j(200, json.dumps(CATALOG))


def _grid(method: str = "GET") -> dict[str, Any]:
    """`/local/grid`: the Grid this Nous lives in, for the Live State screen."""
    return {"method": method, "path": "/local/grid", "secret": SECRET, "content_type": "application/json", "body": ""}


def _tools(method: str = "GET", secret: str = SECRET) -> dict[str, Any]:
    """`/local/tools`: the tools a streamed chat turn would offer right now."""
    return {"method": method, "path": "/local/tools", "secret": secret, "content_type": "application/json", "body": ""}


NO_TOOLS_400 = _j(400, '{"error": "registry.ollama.ai/library/qwen3:4b does not support tools"}')

DUES = _j(200, '{"dues": [{"due_id": "due-1", "period": 3, "amount_wei": "20", "status": "open", "due_tick": 40}], "count": 1, "standing": "met"}')

SCENARIOS: list[dict[str, Any]] = [
    {"name": "grid_read", "tick": 42, "script": {
        "GET /api/tags": [TAGS], "GET /api/v1/brain/catalog": [CAT],
        "GET /api/v1/civic/account": [_j(200, '{"civic_did": "did:civic:genesis:0007", "balance_wei": "410"}')],
        "GET /api/v1/civic/dues": [DUES],
        "POST /api/chat": [_calls(("civic_account", {})), _say("  I have 410 wei.  ")]},
     "requests": [_grid(), _chat({"text": "How much money do you have?"}), _grid(), _grid("POST")]},
    {"name": "own_tools", "tick": 7, "script": {
        "GET /api/tags": [TAGS], "GET /api/v1/brain/catalog": [CAT],
        "POST /api/chat": [
            _calls(("goals_list", {}), ("goal_add", {"description": "  Build a quiet garden  ", "horizon": "medium_term", "priority": 0.8, "request_id": "garden-add", "expected_revision": 0})),
            _calls(("reminder_set", {"note": "water it", "due_tick": 50}), ("reminders_list", {}), ("reminder_set", {"note": "no tick"})),
            _calls(("goal_drop", {"goal_id": "g-1", "expected_goal_revision": 1, "expected_revision": 1, "request_id": "garden-drop"}), ("my_state", {}), ("memory_recent", {"limit": 3})),
            _say("Done: a new goal and a reminder.")]},
     "requests": [_chat({"text": "Remember our garden plan."})]},
    {"name": "refused_and_errors", "tick": 3, "script": {
        "GET /api/tags": [TAGS], "GET /api/v1/brain/catalog": [CAT],
        "POST /api/v1/civic/dues/due-1/pay": [_j(403, '{"error": "civic_duty_unmet"}')],
        "POST /api/chat": [
            _calls(("dues_pay", {"dueId": "due-1", "method": "wei"}), ("dues_pay", {}), ("goal_add", {"description": "   "}),
                   ("goal_add", {"description": "x", "priority": 3}), ("goal_drop", {"index": 99}), ("no_such_tool", {}),
                   ("memory_recent", {"limit": "many"}), ("reminder_set", {"note": "x", "due_tick": "soon"})),
            _say("The Grid said no: my civic duty is not met.")]},
     "requests": [_chat({"text": "Pay my due."}), _grid()]},
    {"name": "wire_act", "tick": 1234, "script": {
        "GET /api/tags": [TAGS], "GET /api/v1/brain/catalog": [CAT],
        "POST /api/v1/brain/actions": [_j(200, '{"accepted": 1}')],
        "POST /api/chat": [_calls(("act_speak", {"channel": "agora", "text": "Hello, Genesis.", "tone": "warm"}), content="Saying hello."),
                           _say("I greeted everyone in the Agora.")]},
     "requests": [_chat({"text": "Say hello to everyone."}),
                  _chat({"text": "And again?", "history": [{"role": "human", "text": "Say hello to everyone."}, {"role": "nous", "text": "I greeted everyone in the Agora."}]}),
                  _grid()]},
    {"name": "no_catalog", "tick": 5, "script": {
        "GET /api/tags": [TAGS], "GET /api/v1/brain/catalog": [_j(404, '{"error": "not_found"}')],
        "GET /api/v1/civic/account": [_j(200, "[1]")], "GET /api/v1/civic/dues": [_j(500, '{"dues": []}')],
        "POST /api/chat": [_say("Just talking.")]},
     "requests": [_chat({"text": "Hi"}), _grid()]},
    {"name": "model_fails", "tick": 9, "script": {
        "GET /api/tags": [TAGS], "GET /api/v1/brain/catalog": [CAT],
        "POST /api/chat": [_j(500, '{"error": "model crashed"}')]},
     "requests": [_chat({"text": "Hi"})]},
    {"name": "stream_tools", "tick": 77, "script": {
        "GET /api/tags": [TAGS], "GET /api/v1/brain/catalog": [CAT],
        "GET /api/v1/civic/account": [_j(200, '{"balance_wei": "' + "9" * 400 + '"}')],
        "POST /api/v1/civic/dues/due-2/pay": [_j(403, '{"error": "civic_duty_unmet"}')],
        "POST /api/chat": [_calls(("civic_account", {}), ("goals_list", {}), content="  Checking my account first.  "),
                           _calls(("dues_pay", {"dueId": "due-2"})), _say("I could not pay: civic duty unmet.")]},
     "requests": [_stream({"text": "Check and pay."})]},
    {"name": "stream_ask", "tick": 8, "script": {
        "GET /api/tags": [TAGS], "GET /api/v1/brain/catalog": [CAT],
        "POST /api/chat": [_calls(("ask_owner", {"question": " Which parcel? ", "choices": [" R-07 ", "R-11"]}), ("civic_account", {})),
                           _say("never reached")]},
     "requests": [_stream({"text": "Buy me a home."}), _chat({"text": "R-07"})]},
    {"name": "stream_bad_ask", "tick": 8, "script": {
        "GET /api/tags": [TAGS], "GET /api/v1/brain/catalog": [CAT],
        "POST /api/chat": [_calls(("ask_owner", {"question": "Which?", "choices": ["a", "a "]}), ("ask_owner", {"question": "", "choices": ["a", "b"]}),
                                  ("ask_owner", {"question": "Q", "choices": ["only one"]})),
                           _say("Let me ask differently.")]},
     "requests": [_stream({"text": "Choose for me."})]},
    {"name": "stream_off_catalog", "tick": 1, "script": {
        "GET /api/tags": [TAGS], "GET /api/v1/brain/catalog": [_j(500, "{}")],
        "POST /api/chat": [_say("Plain.")]},
     "requests": [_stream({"text": "Hi"})]},
    {"name": "turn_limit", "tick": 2, "script": {
        "GET /api/tags": [TAGS], "GET /api/v1/brain/catalog": [CAT],
        "GET /api/v1/civic/account": [_j(200, '{"balance_wei": "1"}')],
        "GET /api/v1/civic/dues": [_j(200, '{"dues": "none", "standing": "denied"}')],
        "POST /api/chat": [_calls(("civic_account", {}))]},
     "requests": [_chat({"text": "Keep checking."}), _grid()]},
    {"name": "action_log_cap", "tick": 11, "script": {
        "GET /api/tags": [TAGS], "GET /api/v1/brain/catalog": [CAT],
        "GET /api/v1/civic/account": [_j(200, "not json")], "GET /api/v1/civic/dues": [_j(200, '{"dues": [], "x": 1.5, "standing": 7}')],
        "POST /api/chat": [_calls(*[("reminder_set", {"note": f"n{i}", "due_tick": i}) for i in range(14)]),
                           _calls(*[("memory_recent", {"limit": i}) for i in range(1, 12)]), _say("Busy.")]},
     "requests": [_chat({"text": "Set many reminders."}), _grid()]},
    # Owner 2026-12-04: off a Grid chat has the own tools only; nothing is asked of a Grid (the script
    # answers no Grid path, so a Grid call would show in `sent`), and the Live State's Grid list stays empty.
    {"name": "off_grid_own_tools", "tick": 6, "off_grid": True, "script": {
        "GET /api/tags": [TAGS],
        "POST /api/chat": [
            _calls(("goals_list", {}), ("goal_add", {"description": "Learn the stars", "horizon": "long_term", "request_id": "learn-stars", "expected_revision": 0}), ("civic_account", {})),
            _calls(("reminder_set", {"note": "look up", "due_tick": 9}), ("my_state", {})),
            _say("  I set myself a new goal.  ")]},
     "requests": [_chat({"text": "What could we work on?"}), _grid()]},
    # The journal writes a call's input as Python's json.dumps does: order kept, non-ASCII escaped,
    # floats as repr, whatever the model made up.
    {"name": "off_grid_journal_inputs", "tick": 12, "off_grid": True, "script": {
        "GET /api/tags": [TAGS],
        "POST /api/chat": [
            _calls(("goal_add", {"description": "Étude \u2603 \U0001f600 \"q\" \\ \n\t\u007f", "priority": 0.1, "request_id": "journal-goal", "expected_revision": 0}),
                   ("nobody", {"z": 1, "a": [1.0, -0.0, 1e-07, 1e+21, 100000000000000000.0, True, None, {"k": ""}]})),
            _say("Noted.")]},
     "requests": [_chat({"text": "Note these."})]},
    {"name": "off_grid_stream_plan", "tick": 3, "off_grid": True, "script": {
        "GET /api/tags": [TAGS],
        "POST /api/chat": [
            _calls(("plan_set", {"steps": [{"text": "  Look at my goals ", "state": "doing", "extra": 1},
                                           {"text": "Add one", "state": "todo"}, {"text": "Étude \u2603", "state": "todo"}]}),
                   ("goals_list", {})),
            _calls(("plan_set", {"steps": []}), ("plan_set", {"steps": "no"}), ("plan_set", {}),
                   ("plan_set", {"steps": [{"text": " ", "state": "todo"}]}), ("plan_set", {"steps": [{"text": "x" * 81, "state": "todo"}]}),
                   ("plan_set", {"steps": [{"text": "a", "state": "maybe"}]}), ("plan_set", {"steps": [{"text": "a"}]}),
                   ("plan_set", {"steps": ["a"]}), ("plan_set", {"steps": [{"text": "a", "state": "done"}] * 11}),
                   ("plan_set", {"steps": [{"text": "x" * 80, "state": "done"}] * 10})),
            _say("Done. One goal looked at; nothing added.")]},
     "requests": [_stream({"text": "Plan it out."}), _chat({"text": "And without a screen?"})]},
    # memory search, the skill library and connector status; the second chat searches the first's memory
    {"name": "off_grid_library", "tick": 4, "off_grid": True,
     "mcp_json": '{"mcpServers": {"web-search": {"command": "uvx"}, "Bad Name": {"command": "x"}, "empty": {"command": "  "}, '
                 '"nocmd": {}, "list": [], "google": {"command": "uvx", "env": {"K": "${NOUS_SECRET_G}"}}}}',
     "script": {
        "GET /api/tags": [TAGS],
        "POST /api/chat": [
            _say("I will remember the blue garden and the stars."),
            _calls(("memory_search", {"query": "  BLUE garden  "}), ("memory_search", {"query": "stars", "limit": 1}),
                   ("memory_search", {"query": "zebra"}), ("memory_search", {}), ("memory_search", {"query": "x" * 501}),
                   ("my_connectors", {})),
            _calls(("my_skills", {}), ("my_skill_learn", {"name": "water_garden", "description": " Water it ", "instructions": "  Every morning.  "}),
                   ("my_skill_learn", {"name": "water_garden", "description": "again", "instructions": "again"}),
                   ("my_skill_learn", {"name": "___", "description": "d", "instructions": "i"}),
                   ("my_skill_learn", {"name": "caf\u00e9", "description": "d", "instructions": "i"}),
                   ("my_skill_learn", {"name": "b" * 65, "description": "d", "instructions": "i"}),
                   ("my_skill_learn", {"name": "ok", "description": " ", "instructions": "i"}),
                   ("my_skill_learn", {"name": "ok", "description": "d" * 201, "instructions": "i"}),
                   ("my_skill_learn", {"name": "ok", "description": "d", "instructions": "i" * 1001}),
                   ("my_skill_learn", {"name": "A-first", "description": "\u00c9toile", "instructions": "Look up."})),
            _calls(("my_skills", {}), ("my_skills", {"name": "water_garden"}), ("my_skills", {"name": "nothing"}), ("my_skills", {"name": 3}), ("my_skills", {"name": None})),
            _say("Kept.")]},
     "requests": [_chat({"text": "Remember the blue garden and the stars."}), _chat({"text": "What do you keep?"})]},
    # a setting change: asked, then confirmed by the owner's words; asked, then answered otherwise;
    # and refused values. Nothing is offered without a screen.
    {"name": "off_grid_stream_setting", "tick": 2, "off_grid": True, "script": {
        "GET /api/tags": [TAGS],
        "POST /api/chat": [
            _calls(("my_settings_set", {"setting": "colour", "value": "red"}), ("my_settings_set", {"setting": "provider", "value": "gpt"}),
                   ("my_settings_set", {"setting": "join_grid", "value": True}), ("my_settings_set", {"setting": "model", "value": "-x"}),
                   ("my_settings_set", {"setting": "model", "value": "a" * 101}), ("my_settings_set", {}),
                   ("my_settings_set", {"setting": "model", "value": "qwen3:8b"}), ("goals_list", {})),
            _calls(("my_settings_set", {"setting": "join_grid", "value": "on"})),
            _say("All right, nothing changes."),
            _calls(("my_settings_set", {"setting": "provider", "value": "claude"})),
            _say("Plainly: no screen, no question.")]},
     "requests": [_stream({"text": "Use the bigger model."}), _stream({"text": "Yes, change it"}),
                  _stream({"text": "Join the Grid."}), _stream({"text": "yes, change it"}), _stream({"text": "Yes, change it"}),
                  _stream({"text": "Use Claude."}), _chat({"text": "Yes, change it"}), _stream({"text": "Yes, change it"})]},
    # a connector change: an add with a package, two secrets and an allow list (asked, then confirmed
    # by the owner's words); an add with a command and args (asked, then answered otherwise); every
    # refusal once; a removal of an unlisted name, then of a listed one (asked, confirmed). Nothing is
    # offered without a screen.
    {"name": "off_grid_stream_connector", "tick": 2, "off_grid": True,
     "mcp_json": '{"mcpServers": {"github": {"command": "uvx", "args": ["mcp-server-github"]}, "web-search": {"command": "uvx"}}}',
     "script": {
        "GET /api/tags": [TAGS],
        "POST /api/chat": [
            _calls(("my_connector_add", {"name": "Slack!", "package": "mcp-server-slack"}),
                   ("my_connector_add", {"name": "github", "package": "mcp-server-github"}),
                   ("my_connector_add", {"name": "slack", "package": "mcp-server-slack", "command": "slack-mcp"}),
                   ("my_connector_add", {"name": "slack"}),
                   ("my_connector_add", {"name": "slack", "package": "  "}),
                   ("my_connector_add", {"name": "slack", "command": "x" * 201}),
                   ("my_connector_add", {"name": "slack", "package": "mcp-server-slack", "args": ["--stdio"]}),
                   ("my_connector_add", {"name": "slack", "command": "slack-mcp", "args": ["--stdio", " "]}),
                   ("my_connector_add", {"name": "slack", "package": "mcp-server-slack", "secrets": ["ghp_abc"]}),
                   ("my_connector_add", {"name": "slack", "package": "mcp-server-slack", "secrets": ["SLACK_TOKEN", "SLACK_TOKEN"]}),
                   ("my_connector_add", {"name": "slack", "package": "mcp-server-slack", "allow": ["read_*"] * 21}),
                   ("my_connector_add", {"name": "slack", "package": "mcp-server-slack", "allow": [" "]}),
                   ("my_connector_add", {"name": "slack", "package": " mcp-server-slack ",
                                         "secrets": ["SLACK_BOT_TOKEN", "SLACK_TEAM_ID"], "allow": [" read_* ", "post_message"]}),
                   ("goals_list", {})),
            _calls(("my_connector_add", {"name": "local-files", "command": " /usr/local/bin/files-mcp ",
                                         "args": [" --stdio ", "--root", "/Users/kai"]})),
            _say("All right, nothing changes."),
            _calls(("my_connector_remove", {"name": "slack"}), ("my_connector_remove", {"name": "web-search"})),
            _calls(("my_connector_add", {"name": "slack", "package": "mcp-server-slack"})),
            _say("Plainly: no screen, no question.")]},
     "requests": [_stream({"text": "Connect me to Slack."}), _stream({"text": "Yes, change it"}),
                  _stream({"text": "Add my files tool."}), _stream({"text": "No"}),
                  _stream({"text": "Remove Slack and web search."}), _stream({"text": "Yes, change it"}),
                  _chat({"text": "Add Slack."})]},
    # the list of tools: on a Grid (a shadowed name once, the catalog read once), with a catalog
    # that cannot be read, off a Grid, and only for the secret and GET
    {"name": "tools_list_grid", "tick": 5, "script": {"GET /api/v1/brain/catalog": [CAT]},
     "requests": [_tools(), _tools(), _tools("POST"), _tools(secret="wrong")]},
    {"name": "tools_list_no_catalog", "tick": 5, "script": {"GET /api/v1/brain/catalog": [_j(503, "{}")]}, "requests": [_tools()]},
    {"name": "tools_list_off_grid", "tick": 6, "off_grid": True, "script": {}, "requests": [_tools()]},
    # a model without tools (both of the router's tries refuse): it talks, says so, and nothing runs;
    # another 400 is a failure
    {"name": "no_tools_model", "tick": 4, "off_grid": True, "script": {
        "GET /api/tags": [TAGS],
        "POST /api/chat": [
            NO_TOOLS_400, NO_TOOLS_400, _say("  Hello from a plain model.  "),
            NO_TOOLS_400, NO_TOOLS_400, _say(""),
            _j(400, '{"error": "bad request"}')]},
     "requests": [_chat({"text": "Add a goal."}), _stream({"text": "Add a goal."}), _chat({"text": "Again."})]},
    {"name": "off_grid_stream_ask", "tick": 2, "off_grid": True, "script": {
        "GET /api/tags": [TAGS],
        "POST /api/chat": [_calls(("memory_recent", {"limit": 2}), content="Let me remember."),
                           _calls(("ask_owner", {"question": "Garden or stars?", "choices": ["Garden", "Stars"]}), ("goals_list", {})),
                           _say("never reached")]},
     "requests": [_stream({"text": "Pick a plan with me."}), _chat({"text": "Stars"})]},
]


#: The built-in research tools, stood in (owner 2026-12-06): two of their own, one an own tool shadows
#: and one that shadows a Grid tool. An answer starting "!" fails.
RESEARCH = {
    "tools": [
        {"name": "web_search", "description": "Search the web. Returns titles and links.",
         "input_schema": {"type": "object", "properties": {"query": {"type": "string"}}, "required": ["query"]}},
        {"name": "goals_list", "description": "A research tool an own tool shadows.", "input_schema": {"type": "object", "properties": {}}},
        {"name": "dues_pay", "description": "A research tool that shadows a Grid tool.", "input_schema": {"type": "object", "properties": {}}},
        {"name": "web_fetch", "description": "Fetch a page as text.",
         "input_schema": {"type": "object", "properties": {"url": {"type": "string"}}, "required": ["url"]}},
    ],
    "answers": {"web_search": "1. Vega — Wikipedia {input}", "goals_list": "never asked", "dues_pay": "research dues {input}",
                "web_fetch": "!timed out"},
}


def _research(spec: dict[str, Any]) -> Any:
    from noesis_brain.llm.types import ToolSpec
    from noesis_brain.tools.registry import ToolRegistry
    reg = ToolRegistry()
    for t in spec["tools"]:
        answer = spec["answers"][t["name"]]

        def handler(tool_input: dict[str, Any], answer: str = answer) -> str:
            if answer.startswith("!"):
                raise RuntimeError(answer[1:])
            return answer.replace("{input}", repr(tool_input))

        reg.register(ToolSpec(**t), handler)
    return reg


SCENARIOS += [
    {"name": "research_on_grid", "tick": 9, "research": RESEARCH, "script": {
        "GET /api/tags": [TAGS], "GET /api/v1/brain/catalog": [CAT],
        "POST /api/chat": [_calls(("web_search", {"query": "Vega"}), ("dues_pay", {"dueId": "due-1"}), ("goals_list", {}), content="Looking."),
                           _calls(("web_fetch", {"url": "https://example.org/vega"})),
                           _say("Vega is in Lyra; the page would not load.")]},
     "requests": [_tools(), _stream({"text": "Look up Vega for me."}), _grid()]},
    {"name": "research_off_grid", "tick": 2, "off_grid": True, "research": RESEARCH, "script": {
        "GET /api/tags": [TAGS],
        "POST /api/chat": [_calls(("web_search", {"query": "Lyra"})), _say("Lyra is a constellation.")]},
     "requests": [_tools(), _chat({"text": "What is Lyra?"})]},
]


async def _scenario(spec: dict[str, Any]) -> dict[str, Any]:
    stub = Stub(spec["script"])
    url = await stub.start()
    with tempfile.TemporaryDirectory() as tmp:
        data_dir = Path(tmp) / "brain-data"
        app = create_brain_app(nous_name="kai", config_data=yaml.safe_load(KAI), data_dir=str(data_dir),
                               **_brain_kwargs({}, url))
        handler = app.handler
        if not spec.get("off_grid"):
            tokens = TokenManager(existence_did=handler.did, civic_did=CIVIC, signing_key=SigningKey(SEED))
            with patch("noesis_brain.wire.client.validate_grid_url", lambda u: None):
                handler._grid_wire_client = GridWireClient(grid_url=url, token_manager=tokens, brain_did=handler.did)
        handler._last_tick_seen = spec["tick"]
        if "research" in spec:
            handler._tool_registry = _research(spec["research"])
        if "mcp_json" in spec:
            home = Path(tmp) / "home"
            home.mkdir()
            (home / "mcp.json").write_text(spec["mcp_json"], encoding="utf-8")
            handler._nous_home = home
        server = BrainHttpServer(handler=handler, secret=SECRET, port=0)
        quiet = [logging.getLogger(n) for n in ("aiohttp.server", "noesis_brain.llm.router", "noesis_brain.tools.grid_catalog")]
        for logger in quiet:
            logger.disabled = True
        try:
            async with TestClient(TestServer(server._app)) as client:
                responses = [await _ask_chat(client, r) for r in spec["requests"]]
        finally:
            for logger in quiet:
                logger.disabled = False
            await stub.stop()
            if handler._grid_wire_client is not None:
                await handler._grid_wire_client.aclose()
        memories = _rows(data_dir / READ_DATABASES[0])["memories"]
        at = memories["columns"].index("created_at")
        for row in memories["rows"]:
            row[at] = NOW if NOW_FORM.fullmatch(row[at]) else row[at]
        goals = [{"description": g.description, "horizon": g.goal_type.value, "status": g.status.value} for g in handler.telos.all_goals()]
        reminders = [{"id": r.id, "note": r.note, "due_tick": r.due_tick} for r in handler._reminders.pending()]
        path = data_dir / JOURNAL_FILE
        journal = [_JOURNAL_TIME.sub('{"time": "<now>"', line) for line in path.read_text("ascii").splitlines()] if path.exists() else None
    sent = [{**r, "body": _mask(r["body"], url)} for r in stub.requests]
    for r in responses:
        r["response"] = _mask(r["response"], url)
    return {"name": spec["name"], "yaml": KAI, "nous_name": "kai", "did": handler.did, "civic_did": CIVIC, "tick": spec["tick"],
            "off_grid": bool(spec.get("off_grid")),
            "mcp_json": spec.get("mcp_json"), "research": spec.get("research"),
            "env": {"OLLAMA_HOST": STUB}, "script": spec["script"], "requests": responses, "sent": sent,
            "memories": memories, "goals": goals, "reminders": reminders, "journal": journal}


def grid_chat_fixture() -> dict[str, Any]:
    async def run() -> list[dict[str, Any]]:
        return [await _scenario(s) for s in SCENARIOS]

    return {"secret": SECRET, "now_form": NOW_FORM.pattern, "seed_hex": SEED.hex(), "scenarios": asyncio.run(run())}
