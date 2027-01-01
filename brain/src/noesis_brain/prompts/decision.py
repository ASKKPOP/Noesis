"""Decision + planning prompts (W-A1/A2) — the mind's two timescales.

Slow planner (every ~200 ticks): decompose the top-priority goal into 2–4
concrete tasks, informed by recent memories and reflections.

Fast actor (every ~20 ticks): given the goal, the next ledger task, and recent
Reflexion lessons, choose ONE small action: work_task · speak · move · rest.

Small-model discipline (see the W3b economic protocol): the model returns one
tiny JSON object; parsing is tolerant (first JSON object found); every value is
validated Brain-side before anything is executed.
"""

from __future__ import annotations

import json
import re
from typing import Any

_MAX_TASKS = 4
_DECISION_ACTIONS = {"work_task", "speak", "move", "rest", "use_grid"}
_SOCIAL_ACTIONS = {"message_peer", "share_skill", "contribute_lore", "vote", "join_group", "none"}

_JSON_RE = re.compile(r"\{.*\}", re.DOTALL)


def _first_json_object(text: str) -> dict[str, Any] | None:
    """Extract the first JSON object from possibly-prose-wrapped model output."""
    if not text:
        return None
    match = _JSON_RE.search(text)
    if match is None:
        return None
    try:
        obj = json.loads(match.group(0))
    except (json.JSONDecodeError, ValueError):
        return None
    return obj if isinstance(obj, dict) else None


def build_planning_prompt(
    goal_desc: str,
    memories_text: str = "",
    reflections: list[str] | None = None,
) -> str:
    lines = [
        "You are planning how to pursue one of your goals.",
        "",
        f"GOAL: {goal_desc}",
    ]
    if memories_text:
        lines += ["", "Recent experiences:", memories_text]
    if reflections:
        lines += ["", "Your recent reflections:"]
        lines += [f"- {r}" for r in reflections]
    lines += [
        "",
        "Break this goal into 2-4 small, concrete tasks you can act on yourself,",
        "in order. Respond with ONLY a JSON object:",
        '{"tasks": ["first task", "second task"]}',
    ]
    return "\n".join(lines)


def places_from(
    did: str,
    roster: list[dict[str, Any]],
    regions: list[dict[str, Any]],
    connections: list[dict[str, Any]],
) -> dict[str, Any] | None:
    """Where the Nous stands and where it can walk to from there, read from the
    Grid's own roster and region feeds. None when the Grid does not place it.
    Mirrors the Grid's move rule (a connection from here, either way if two-way)."""
    here = next((n.get("region") for n in roster if isinstance(n, dict) and n.get("did") == did), None)
    if not isinstance(here, str) or not here:
        return None
    by_id = {r["id"]: r for r in regions if isinstance(r, dict) and isinstance(r.get("id"), str)}
    ids: list[str] = []
    for c in connections:
        if not isinstance(c, dict):
            continue
        a, b = c.get("fromRegion"), c.get("toRegion")
        to = b if a == here else a if (b == here and c.get("bidirectional")) else None
        if isinstance(to, str) and to in by_id and to != here and to not in ids:
            ids.append(to)
    def name(rid: str) -> str:
        return str(by_id.get(rid, {}).get("name") or rid)
    return {
        "here": here,
        "here_name": name(here),
        "reachable": [
            {"id": rid, "name": name(rid), "description": str(by_id[rid].get("description") or "")}
            for rid in ids
        ],
    }


def build_decision_prompt(
    goal_desc: str,
    task_desc: str | None,
    lessons: list[str] | None = None,
    places: dict[str, Any] | None = None,
    grid_tools: bool = False,
    speak: bool = True,
) -> str:
    lines = [
        "Decide what to do right now, in one small step.",
        "",
        f"CURRENT GOAL: {goal_desc}",
    ]
    if task_desc:
        lines.append(f"NEXT TASK: {task_desc}")
    if lessons:
        lines += ["", "Lessons from past failures:"]
        lines += [f"- {lesson}" for lesson in lessons]
    places_map = places or {}
    reachable = places_map.get("reachable") or []
    if reachable:
        lines += ["", f"YOU ARE AT: {places_map['here_name']}", "Places you can walk to from here:"]
        lines += [
            f"- {p['id']}: {p['name']}" + (f" — {p['description'][:120]}" if p.get("description") else "")
            for p in reachable
        ]
    option_lines: list[str] = []
    if task_desc:
        option_lines.append('- {"action": "work_task", "note": "<what you did / concluded>", "completed": <true if the task is now done>}')
    if speak:  # not on a Grid while Stage 0 closes it
        option_lines.append('- {"action": "speak", "text": "<something short worth saying publicly>"}')
    if reachable:
        option_lines.append('- {"action": "move", "to": "<id of one place listed above>"}')
    if grid_tools:  # D-MIND-16: act through the Grid's own API; the Grid's law decides each call
        option_lines.append('- {"action": "use_grid", "note": "<what to find out or do with your Grid\'s tools>"}')
    option_lines.append('- {"action": "rest", "note": "<why>"}')
    options = "\n".join(option_lines)
    lines += [
        "",
        "Choose exactly ONE and respond with ONLY that JSON object:",
        options,
    ]
    return "\n".join(lines)


def build_skill_distill_prompt(goal_desc: str, done_tasks: list[str]) -> str:
    """W-A6 (Voyager verify-then-add): distill a COMPLETED goal's task
    trajectory into one reusable text skill. Runs at sleep-time only."""
    lines = [
        "You just completed a goal. Distill HOW you did it into one reusable skill",
        "another future situation could reuse.",
        "",
        f"COMPLETED GOAL: {goal_desc}",
        "Tasks you completed, in order:",
    ]
    lines += [f"{i + 1}. {t}" for i, t in enumerate(done_tasks)]
    lines += [
        "",
        "Respond with ONLY a JSON object:",
        '{"name": "<short_snake_case_slug>", "description": "<≤200 chars, what this skill achieves>",'
        ' "instructions": "<≤1000 chars, how to do it step by step>", "triggers": ["<keyword>", "<keyword>"]}',
    ]
    return "\n".join(lines)


_SLUG_RE = re.compile(r"[^a-z0-9_]+")


def parse_skill(text: str) -> dict[str, Any] | None:
    """Parse a distilled skill; requires name + instructions; sanitizes the
    name into a slug that passes Skill.validate() (alnum + underscore)."""
    obj = _first_json_object(text)
    if obj is None:
        return None
    name = obj.get("name")
    instructions = obj.get("instructions")
    if not isinstance(name, str) or not name.strip():
        return None
    if not isinstance(instructions, str) or not instructions.strip():
        return None
    slug = _SLUG_RE.sub("_", name.strip().lower()).strip("_")
    slug = re.sub(r"_+", "_", slug)
    if not slug:
        return None
    description = obj.get("description")
    triggers = obj.get("triggers")
    return {
        "name": slug,
        "description": description.strip() if isinstance(description, str) else slug,
        "instructions": instructions.strip(),
        "triggers": [t.strip() for t in triggers if isinstance(t, str) and t.strip()][:5]
        if isinstance(triggers, list) else [],
    }


def build_social_prompt(
    peers: list[str],
    skill_names: list[str],
    proposals: list[dict[str, Any]],
    groups: list[dict[str, Any]] | None = None,
    lore: bool = True,
) -> str:
    """W-B — one small social/civic act. Options are contextual: only offer
    what actually exists (peers, own skills, open proposals); lore needs nothing
    but leave to add it (Grid quota-caps it)."""
    lines = ["You have a moment for social and civic life. Choose ONE small act, or none."]
    opts: list[str] = []
    if peers:
        lines += ["", "Peers you trust:"] + [f"- {p}" for p in peers]
        opts.append('- {"action": "message_peer", "peer_did": "<one of the peers>", "text": "<short, useful or friendly>"}')
        if skill_names:
            lines += ["", "Skills you could teach a peer:"] + [f"- {s}" for s in skill_names]
            opts.append('- {"action": "share_skill", "peer_did": "<peer>", "skill_name": "<one of your skills>"}')
    if proposals:
        lines += ["", "Open proposals awaiting your ballot:"]
        lines += [
            f"- {p.get('proposal_id')} (voting closes at tick {p.get('deadline_tick')})"
            for p in proposals
        ]
        opts.append('- {"action": "vote", "proposal_id": "<id>", "choice": "yes" | "no" | "abstain"}')
    if groups:
        lines += ["", "Groups you could join (orbital anchor organizations):"]
        lines += [
            f"- {g.get('group_id')} — {g.get('display_name')} ({g.get('domain')})"
            for g in groups
        ]
        opts.append('- {"action": "join_group", "group_id": "<one of the groups>"}')
    if lore:
        lines += ["", "You may record knowledge for the commons:"]
        opts.append('- {"action": "contribute_lore", "title": "<short>", "content": "<the knowledge, a few sentences>", "category": "cultural" | "historical" | "observation" | "synthesis"}')
    opts.append('- {"action": "none"}')
    lines += ["", "Respond with ONLY one JSON object:"] + opts
    return "\n".join(lines)


def parse_social_decision(text: str) -> dict[str, Any] | None:
    """Parse a social decision; unknown/missing action → None (guardrail)."""
    obj = _first_json_object(text)
    if obj is None:
        return None
    action = obj.get("action")
    if not isinstance(action, str) or action not in _SOCIAL_ACTIONS:
        return None
    return obj


def parse_task_list(text: str) -> list[str] | None:
    """Parse {"tasks": [...]} → list of 1-4 non-empty task strings, or None."""
    obj = _first_json_object(text)
    if obj is None:
        return None
    tasks = obj.get("tasks")
    if not isinstance(tasks, list):
        return None
    cleaned = [t.strip() for t in tasks if isinstance(t, str) and t.strip()]
    if not cleaned:
        return None
    return cleaned[:_MAX_TASKS]


def parse_decision(text: str) -> dict[str, Any] | None:
    """Parse a decision object; unknown/missing action → None (guardrail)."""
    obj = _first_json_object(text)
    if obj is None:
        return None
    action = obj.get("action")
    if not isinstance(action, str) or action not in _DECISION_ACTIONS:
        return None
    return obj
