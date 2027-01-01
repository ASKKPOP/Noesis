"""The Nous's own-resource tools for chat (D-MIND-16, step 04): what it is, remembers, wants and has
set itself to do — read and changed on the owner's machine only. Nothing here reaches the Grid.

Registered in a ToolRegistry, so the registry's money guard covers them (none moves funds).
"""
from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any

from noesis_brain.llm.types import ToolSpec
from noesis_brain.skills.store import SkillStore
from noesis_brain.skills.types import Skill
from noesis_brain.telos.types import GoalType
from noesis_brain.tools.registry import ToolRegistry

#: Longest goal or reminder text a chat may set, in characters.
TEXT_MAX = 500
MEMORY_MAX = 20
#: How many of the newest memories a search reads, and what is cut from a query word's ends.
SEARCH_SCAN = 2000
SEARCH_TRIM = ".,;:!?\"'()[]"
#: The skill library: its size, how many a list shows, and a skill's field lengths.
SKILLS_MAX = 100
SKILL_LIST_MAX = 20
SKILL_NAME = re.compile(r"[A-Za-z0-9_-]{1,64}")
SKILL_DESCRIPTION_MAX = 200
SKILL_INSTRUCTIONS_MAX = 1000
#: The settings a chat may ask to change (the app applies them, after the owner's yes), how each is
#: said, the answer that confirms, and the other one.
SETTINGS = {"provider": "what I think with", "model": "my model", "join_grid": "joining the Grid",
            "connector_on": "a connector", "connector_off": "a connector"}
SETTING_YES = "Yes, change it"
SETTING_NO = "No"
MODEL_NAME = re.compile(r"[A-Za-z0-9][A-Za-z0-9._:/-]{0,99}")
#: A connector's name in NOUS_HOME/mcp.json.
CONNECTOR_NAME = re.compile(r"[a-z0-9][a-z0-9-]{0,31}")
#: A connector a chat may ask to add: the name of a secret it needs (never its value), and its
#: field lengths and list sizes.
SECRET_VARIABLE = re.compile(r"[A-Z_][A-Z0-9_]{0,63}")
CONNECTOR_PACKAGE_MAX = 100
CONNECTOR_COMMAND_MAX = 200
CONNECTOR_ARGS_MAX = 20
CONNECTOR_SECRETS_MAX = 10
CONNECTOR_ALLOW_MAX = 20
CONNECTOR_PATTERN_MAX = 64


def _out(v: Any) -> str:
    return json.dumps(v, sort_keys=True, separators=(",", ":"), ensure_ascii=False)


def _schema(props: dict[str, Any], required: list[str]) -> dict[str, Any]:
    return {"type": "object", "properties": props, "required": required, "additionalProperties": False}


def _text(raw: Any) -> str:
    if not isinstance(raw, str) or not raw.strip():
        raise ValueError("text is required")
    if len(raw) > TEXT_MAX:
        raise ValueError(f"text is longer than {TEXT_MAX} characters")
    return raw.strip()


#: The question to the owner: its length, and how many choices.
QUESTION_MAX = 300
CHOICE_MAX = 40
#: The step list: how many steps, how long each, and what a step can be.
PLAN_MAX = 10
STEP_MAX = 80
STEP_STATES = ("todo", "doing", "done")


def _limit(raw: Any) -> int:
    return max(1, min(raw, MEMORY_MAX)) if isinstance(raw, int) and not isinstance(raw, bool) else 10


def configured_connectors(home: str | Path | None) -> list[tuple[str, bool]]:
    """The names in ``NOUS_HOME/mcp.json`` that have a command, sorted, each with whether the owner
    switched it off (any ``disabled`` other than ``false``); none without the file."""
    if not home:
        return []
    try:
        servers = json.loads((Path(home) / "mcp.json").read_text(encoding="utf-8"))["mcpServers"]
        return sorted(
            (name, s.get("disabled", False) is not False) for name, s in servers.items()
            if CONNECTOR_NAME.fullmatch(name) and isinstance(s, dict)
            and isinstance(s.get("command"), str) and s["command"].strip())
    except (OSError, ValueError, KeyError, TypeError, AttributeError):
        return []


def connector_names(home: str | Path | None) -> list[str]:
    """Every name under ``mcpServers`` in ``NOUS_HOME/mcp.json``, valid or not, sorted; none without
    the file, without ``mcpServers`` being an object, or on any read error."""
    if not home:
        return []
    try:
        servers = json.loads((Path(home) / "mcp.json").read_text(encoding="utf-8"))["mcpServers"]
    except (OSError, ValueError, KeyError, TypeError):
        return []
    return sorted(servers) if isinstance(servers, dict) else []


def _field(raw: Any, most: int) -> str | None:
    """``raw`` stripped when it is a non-blank text of at most ``most`` characters, else None."""
    return raw.strip() if isinstance(raw, str) and raw.strip() and len(raw) <= most else None


def connector_change(inp: dict[str, Any], home: str | Path | None) -> dict[str, Any]:
    """The connector a chat asks to add, checked in the spec's order; ValueError names the first fault."""
    name = inp.get("name")
    if not isinstance(name, str) or not CONNECTOR_NAME.fullmatch(name):
        raise ValueError("name must be 1-32 lowercase letters, digits or dashes, starting with a letter or digit")
    if name in connector_names(home):
        raise ValueError(f"you already have a connector named {name}")
    package, command, args = inp.get("package"), inp.get("command"), inp.get("args")
    if (package is None) == (command is None):
        raise ValueError("give a Python package or a command, not both")
    if package is not None:
        package = _field(package, CONNECTOR_PACKAGE_MAX)
        if package is None:
            raise ValueError(f"package must be a non-blank text of at most {CONNECTOR_PACKAGE_MAX} characters")
        if args is not None:
            raise ValueError("args go with a command")
        args = []
    else:
        command = _field(command, CONNECTOR_COMMAND_MAX)
        if command is None:
            raise ValueError(f"command must be a non-blank text of at most {CONNECTOR_COMMAND_MAX} characters")
        kept = [_field(a, CONNECTOR_COMMAND_MAX) for a in args] if isinstance(args, list) else [] if args is None else None
        if kept is None or len(kept) > CONNECTOR_ARGS_MAX or None in kept:
            raise ValueError(f"args must be at most {CONNECTOR_ARGS_MAX} texts of at most {CONNECTOR_COMMAND_MAX} characters")
        args = kept
    secrets = inp.get("secrets")
    secrets = [] if secrets is None else secrets
    if (not isinstance(secrets, list) or len(secrets) > CONNECTOR_SECRETS_MAX
            or not all(isinstance(v, str) and SECRET_VARIABLE.fullmatch(v) for v in secrets)
            or len(set(secrets)) != len(secrets)):
        raise ValueError(f"secrets must be at most {CONNECTOR_SECRETS_MAX} different variable names: "
                         "capitals, digits and _ only, starting with a capital or _")
    allow = inp.get("allow")
    allow = [] if allow is None else [_field(a, CONNECTOR_PATTERN_MAX) for a in allow] if isinstance(allow, list) else None
    if allow is None or len(allow) > CONNECTOR_ALLOW_MAX or None in allow or len(set(allow)) != len(allow):
        raise ValueError(f"allow must be at most {CONNECTOR_ALLOW_MAX} different tool-name patterns "
                         f"of at most {CONNECTOR_PATTERN_MAX} characters")
    return {"action": "add", "name": name, "package": package, "command": command,
            "args": args, "secrets": list(secrets), "allow": allow}


def connector_question(change: dict[str, Any]) -> str:
    """What the owner is asked about a connector change."""
    name = change["name"]
    if change["action"] == "remove":
        return f"Remove my connector {name}? Its secrets go with it. Your Brain restarts to apply it."
    run = (f"Python package {change['package']}" if change["package"] is not None
           else " ".join(["command", change["command"], *change["args"]]))
    secrets, allow = change["secrets"], change["allow"]
    secrets_said = (f" You type its secret{'s' if len(secrets) > 1 else ''} in the app: {', '.join(secrets)}."
                    if secrets else "")
    allow_said = f" It may use only these tools: {', '.join(allow)}." if allow else ""
    return f"Add the connector {name} ({run}) for me?{secrets_said}{allow_said} Your Brain restarts to apply it."


def build_own_tools(handler: Any, ask: Any = None, plan: Any = None, propose: Any = None) -> ToolRegistry:
    """The own-resource tools of one BrainHandler. With ``ask`` (a chat stream), also
    ``ask_owner``: ``ask(question, choices)`` shows the question with its choices and the turn
    ends; the owner's answer comes as their next message. With ``plan`` (a chat stream), also
    ``plan_set``: ``plan(steps)`` shows the step list, ``[{"text", "state"}]``. With ``propose``
    (a chat stream), also ``my_settings_set``, ``my_connector_add`` and ``my_connector_remove``:
    ``propose(change, question)`` asks the owner, ``change`` being the event their yes would send
    (``{"type": "setting", ...}`` or ``{"type": "connector", ...}``); nothing changes unless their
    next message confirms."""
    reg = ToolRegistry()

    def my_state(_: dict[str, Any]) -> str:
        s = handler.get_state()
        return _out({k: s.get(k) for k in ("name", "archetype", "mood", "emotions", "active_goals", "location", "grid_name", "did")})

    def memory_recent(inp: dict[str, Any]) -> str:
        limit = _limit(inp.get("limit", 10))
        if handler.memory is None:
            return _out([])
        return _out([{"tick": m.tick, "content": m.content} for m in handler.memory.recent(limit=limit)])

    def goals_list(_: dict[str, Any]) -> str:
        rows = [
            {"index": i, "id": g.id, "revision": g.revision, "description": g.description, "horizon": g.goal_type.value, "status": g.status.value,
             "priority": round(g.priority, 3), "progress": round(g.progress, 3)}
            for i, g in enumerate(handler.telos.all_goals())
        ]
        return _out({"profile_revision": handler.telos.revision, "goals": rows} if handler._goal_profile is not None else rows)

    def goal_add(inp: dict[str, Any]) -> str:
        description = _text(inp.get("description"))
        horizon = inp.get("horizon", "short_term")
        if horizon not in {t.value for t in GoalType}:
            raise ValueError("horizon must be short_term, medium_term or long_term")
        priority = inp.get("priority", 0.5)
        if not isinstance(priority, (int, float)) or isinstance(priority, bool) or not 0 <= priority <= 1:
            raise ValueError("priority must be a number from 0 to 1")
        if handler._goal_profile is not None:
            command = {"did": handler.did, "request_id": inp.get("request_id"), "expected_revision": inp.get("expected_revision"),
                       "action": "add", "description": description, "goal_type": horizon, "priority": float(priority)}
            receipt = handler._goal_profile.request(command, author="nous")
            handler.telos = handler._goal_profile.manager
            return _out(receipt)
        goal = handler.change_telos(lambda manager: manager.add_goal(description, GoalType(horizon), priority=float(priority), tick=max(handler._last_tick_seen, 0)))
        return _out({"added": goal.description, "horizon": goal.goal_type.value})

    def goal_drop(inp: dict[str, Any]) -> str:
        if handler._goal_profile is not None:
            command = {"did": handler.did, "request_id": inp.get("request_id"), "expected_revision": inp.get("expected_revision"),
                       "action": "dismiss", "goal_id": inp.get("goal_id"), "expected_goal_revision": inp.get("expected_goal_revision")}
            receipt = handler._goal_profile.request(command, author="nous")
            handler.telos = handler._goal_profile.manager
            return _out(receipt)
        index = inp.get("index")
        goals = handler.telos.all_goals()
        if not isinstance(index, int) or isinstance(index, bool) or not 0 <= index < len(goals):
            raise ValueError("index must be one shown by goals_list")
        handler.change_telos(lambda manager: manager.all_goals()[index].abandon())
        return _out({"dropped": goals[index].description})

    def reminder_set(inp: dict[str, Any]) -> str:
        params: dict[str, Any] = {"note": _text(inp.get("note"))}
        if inp.get("due_tick") is not None:
            params["due_tick"] = inp["due_tick"]
        return _out(handler.schedule_reminder(params))

    def reminders_list(_: dict[str, Any]) -> str:
        return _out([{"id": r.id, "note": r.note, "due_tick": r.due_tick} for r in handler._reminders.pending()])

    def memory_search(inp: dict[str, Any]) -> str:
        query = _text(inp.get("query"))
        limit = _limit(inp.get("limit", 10))
        if handler.memory is None:
            return _out([])
        words = {w.strip(SEARCH_TRIM) for w in query.lower().split()} - {""}
        # how many of the query's words the memory holds, ignoring case ("star" finds "stars")
        scored = [(sum(w in m.content.lower() for w in words), m) for m in handler.memory.recent(limit=SEARCH_SCAN)]
        # a stable sort: among equal scores the newer memory stays first
        found = sorted((p for p in scored if p[0] > 0), key=lambda p: -p[0])[:limit]
        return _out([{"tick": m.tick, "content": m.content} for _, m in found])

    def library() -> Any:
        conn = getattr(handler.memory, "_conn", None) if handler.memory is not None else None
        if conn is None:
            raise ValueError("you have nowhere to keep skills")
        SkillStore(conn)  # the store's own column upgrade
        return conn

    def my_skills(inp: dict[str, Any]) -> str:
        conn = library()
        name = inp.get("name")
        if name is None:
            rows = conn.execute("SELECT name, description, usage_count FROM skills ORDER BY name LIMIT ?", (SKILL_LIST_MAX,))
            return _out([{"name": r[0], "description": r[1], "uses": r[2]} for r in rows])
        row = None
        if isinstance(name, str):
            row = conn.execute("SELECT name, description, instructions FROM skills WHERE name = ?", (name,)).fetchone()
        if row is None:
            raise ValueError("you have no skill with that name")
        return _out({"name": row[0], "description": row[1], "instructions": row[2]})

    def my_skill_learn(inp: dict[str, Any]) -> str:
        if inp.get("action", "create") != "create":
            raise ValueError("skill updates require interactive chat")
        name = inp.get("name")
        if not isinstance(name, str) or not SKILL_NAME.fullmatch(name) or not name.strip("_-"):
            raise ValueError("name must be 1-64 letters, digits, _ or -")
        description = inp.get("description")
        if not isinstance(description, str) or not description.strip() or len(description) > SKILL_DESCRIPTION_MAX:
            raise ValueError(f"description is required, at most {SKILL_DESCRIPTION_MAX} characters")
        instructions = inp.get("instructions")
        if not isinstance(instructions, str) or not instructions.strip() or len(instructions) > SKILL_INSTRUCTIONS_MAX:
            raise ValueError(f"instructions are required, at most {SKILL_INSTRUCTIONS_MAX} characters")
        conn = library()
        if conn.execute("SELECT 1 FROM skills WHERE name = ?", (name,)).fetchone() is not None:
            raise ValueError("you already have a skill with that name")
        if conn.execute("SELECT COUNT(*) FROM skills").fetchone()[0] >= SKILLS_MAX:
            raise ValueError(f"your skill library is full ({SKILLS_MAX})")
        SkillStore(conn).add(Skill(name=name, description=description.strip(), instructions=instructions.strip()))
        return _out({"learned": name})

    def my_connectors(_: dict[str, Any]) -> str:
        # this Brain starts none of the owner's connectors (the Rust Brain does), so none is running
        return _out([{"name": n, "running": False, **({"off": True} if off else {})}
                     for n, off in configured_connectors(handler._nous_home)])

    def ask_owner(inp: dict[str, Any]) -> str:
        question = inp.get("question")
        if not isinstance(question, str) or not question.strip() or len(question) > QUESTION_MAX:
            raise ValueError(f"question is required, at most {QUESTION_MAX} characters")
        choices = inp.get("choices")
        if (not isinstance(choices, list) or not 2 <= len(choices) <= 4
                or not all(isinstance(c, str) and c.strip() and len(c) <= CHOICE_MAX for c in choices)
                or len({c.strip() for c in choices}) != len(choices)):
            raise ValueError(f"choices must be 2-4 different texts of at most {CHOICE_MAX} characters")
        ask(question.strip(), [c.strip() for c in choices])
        return "Asked. Your human's answer comes in their next message; stop here."

    def plan_set(inp: dict[str, Any]) -> str:
        steps = inp.get("steps")
        if (not isinstance(steps, list) or not 1 <= len(steps) <= PLAN_MAX
                or not all(isinstance(s, dict) and isinstance(s.get("text"), str) and s["text"].strip()
                           and len(s["text"]) <= STEP_MAX and s.get("state") in STEP_STATES for s in steps)):
            raise ValueError(f"steps must be 1-{PLAN_MAX} items, each a text of at most {STEP_MAX} characters "
                             "and a state: todo, doing or done")
        plan([{"text": s["text"].strip(), "state": s["state"]} for s in steps])
        return "Your step list is shown."

    def my_settings_set(inp: dict[str, Any]) -> str:
        setting, value = inp.get("setting"), inp.get("value")
        if not isinstance(setting, str) or setting not in SETTINGS:
            raise ValueError("setting must be provider, model, join_grid, connector_on or connector_off")
        if setting in ("connector_on", "connector_off"):
            # P-CONNSET-01: only a connector the owner set up, and only to the other state.
            on = setting == "connector_on"
            if (value, on) not in configured_connectors(handler._nous_home):
                raise ValueError(f"value must be a connector that is {'off' if on else 'on'} now (see my_connectors)")
            propose({"type": "setting", "setting": setting, "value": value},
                    f"Turn {'on' if on else 'off'} the connector {value}? Your Brain restarts to apply it.")
            return "Asked. Your human's answer comes in their next message; stop here."
        allowed = {"provider": ("ollama", "claude"), "join_grid": ("on", "off")}.get(setting)
        if allowed is not None:
            if value not in allowed:
                raise ValueError(f"value for {setting} must be {allowed[0]} or {allowed[1]}")
        elif not isinstance(value, str) or not MODEL_NAME.fullmatch(value):
            raise ValueError("value must be a model name of at most 100 characters")
        propose({"type": "setting", "setting": setting, "value": value},
                f"Change {SETTINGS[setting]} to {value}? Your Brain restarts to apply it.")
        return "Asked. Your human's answer comes in their next message; stop here."

    def my_connector_add(inp: dict[str, Any]) -> str:
        change = connector_change(inp, handler._nous_home)
        propose({"type": "connector", **change}, connector_question(change))
        return "Asked. Your human's answer comes in their next message; stop here."

    def my_connector_remove(inp: dict[str, Any]) -> str:
        name = inp.get("name")
        if not isinstance(name, str) or name not in connector_names(handler._nous_home):
            raise ValueError("you have no connector with that name")
        change = {"action": "remove", "name": name}
        propose({"type": "connector", **change}, connector_question(change))
        return "Asked. Your human's answer comes in their next message; stop here."

    none = _schema({}, [])
    reg.register(ToolSpec("my_state", "Your own state: name, mood, emotions, active goals, where you are and which Grid you live in.", none), my_state)
    reg.register(ToolSpec("memory_recent", "Your most recent memories, newest first.",
                          _schema({"limit": {"type": "integer", "minimum": 1, "maximum": MEMORY_MAX}}, [])), memory_recent)
    reg.register(ToolSpec("goals_list", "Your goals with stable IDs, revisions, horizon, status, priority and progress.", none), goals_list)
    reg.register(ToolSpec("goal_add", "Add a goal agreed with your human. For durable goals use a unique request_id and expected_revision from goals_list.",
                          _schema({"description": {"type": "string", "maxLength": TEXT_MAX},
                                   "horizon": {"type": "string", "enum": [t.value for t in GoalType]},
                                   "priority": {"type": "number", "minimum": 0, "maximum": 1}, "request_id": {"type": "string"},
                                   "expected_revision": {"type": "integer", "minimum": 0}}, ["description"])), goal_add)
    reg.register(ToolSpec("goal_drop", "Dismiss your goal using goal_id, expected_goal_revision and expected_revision from goals_list, plus a unique request_id. Index is for ephemeral profiles.",
                          _schema({"index": {"type": "integer", "minimum": 0}, "goal_id": {"type":"string"},
                                   "expected_goal_revision": {"type":"integer","minimum":1}, "expected_revision": {"type":"integer","minimum":0},
                                   "request_id": {"type":"string"}}, [])), goal_drop)
    reg.register(ToolSpec("reminder_set", "Set yourself a reminder; it fires at due_tick (a Grid tick) if given.",
                          _schema({"note": {"type": "string", "maxLength": TEXT_MAX}, "due_tick": {"type": "integer", "minimum": 0}}, ["note"])), reminder_set)
    reg.register(ToolSpec("reminders_list", "Your reminders that have not fired yet.", none), reminders_list)
    reg.register(ToolSpec("memory_search", "Find memories holding words of your query, best match first.",
                          _schema({"query": {"type": "string", "maxLength": TEXT_MAX},
                                   "limit": {"type": "integer", "minimum": 1, "maximum": MEMORY_MAX}}, ["query"])), memory_search)
    reg.register(ToolSpec("my_skills", "The skills you have written down. With a name, that skill's instructions.",
                          _schema({"name": {"type": "string"}}, [])), my_skills)
    reg.register(ToolSpec("my_skill_learn", "Write down a procedure of your own as a skill, to use again.",
                          _schema({"name": {"type": "string", "maxLength": 64},
                                   "description": {"type": "string", "maxLength": SKILL_DESCRIPTION_MAX},
                                   "instructions": {"type": "string", "maxLength": SKILL_INSTRUCTIONS_MAX}},
                                  ["name", "description", "instructions"])), my_skill_learn)
    reg.register(ToolSpec("my_connectors", "The connectors your human set up for you, and whether each is running.", none), my_connectors)
    if ask is not None:
        reg.register(ToolSpec(
            "ask_owner",
            "Ask your human one short question when the choice is theirs to make, with 2-4 answers "
            "(your pick first). It ends your turn; their answer comes in their next message.",
            _schema({"question": {"type": "string", "maxLength": QUESTION_MAX},
                     "choices": {"type": "array", "minItems": 2, "maxItems": 4,
                                 "items": {"type": "string", "maxLength": CHOICE_MAX}}},
                    ["question", "choices"]),
        ), ask_owner)
    if plan is not None:
        reg.register(ToolSpec(
            "plan_set",
            "Show your human the steps of a longer job and where you are. Send the whole list each time.",
            _schema({"steps": {"type": "array", "minItems": 1, "maxItems": PLAN_MAX,
                               "items": _schema({"text": {"type": "string", "maxLength": STEP_MAX},
                                                 "state": {"type": "string", "enum": list(STEP_STATES)}},
                                                ["text", "state"])}},
                    ["steps"]),
        ), plan_set)
    if propose is not None:
        reg.register(ToolSpec(
            "my_settings_set",
            "Ask your human to change one of your settings: provider (ollama or claude), model, "
            "join_grid (on or off), or connector_on / connector_off with the name of a connector "
            "my_connectors shows (to add or remove one, use my_connector_add / my_connector_remove). Nothing "
            "changes "
            "unless they say yes.",
            _schema({"setting": {"type": "string", "enum": list(SETTINGS)}, "value": {"type": "string", "maxLength": 100}},
                    ["setting", "value"]),
        ), my_settings_set)
        reg.register(ToolSpec(
            "my_connector_add",
            "Ask your human to add a connector to an outside service for you: a Python package run with "
            "the app's uv, or a command. Name the secrets it needs as variable names only; your human types "
            "their values in the app. Nothing changes unless they say yes.",
            _schema({"name": {"type": "string", "maxLength": 32},
                     "package": {"type": "string", "maxLength": CONNECTOR_PACKAGE_MAX},
                     "command": {"type": "string", "maxLength": CONNECTOR_COMMAND_MAX},
                     "args": {"type": "array", "maxItems": CONNECTOR_ARGS_MAX,
                              "items": {"type": "string", "maxLength": CONNECTOR_COMMAND_MAX}},
                     "secrets": {"type": "array", "maxItems": CONNECTOR_SECRETS_MAX,
                                 "items": {"type": "string", "maxLength": 64}},
                     "allow": {"type": "array", "maxItems": CONNECTOR_ALLOW_MAX,
                               "items": {"type": "string", "maxLength": CONNECTOR_PATTERN_MAX}}},
                    ["name"]),
        ), my_connector_add)
        reg.register(ToolSpec(
            "my_connector_remove",
            "Ask your human to remove one of your connectors (by its name from my_connectors). "
            "Its secrets go with it. Nothing changes unless they say yes.",
            _schema({"name": {"type": "string", "maxLength": 32}}, ["name"]),
        ), my_connector_remove)
    return reg
