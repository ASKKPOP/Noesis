"""Reading a Nous's `hooks.json` (Claude Code's shape).

{"hooks": {"<Event>": [{"matcher": "<regex>" | "every": N, "hooks": [{"type": "command"|"prompt", ...}]}]}}

Read once, at Brain start. A missing file is no hooks; an invalid one is logged and ignored as a whole
(never half-loaded), and the Brain runs on (P-HOOKS-01).

Design: docs/superpowers/specs/2026-12-02-nous-hooks-design.md
"""

from __future__ import annotations

import json
import logging
import re
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

log = logging.getLogger(__name__)

__all__ = [
    "EVENTS", "DEFAULT_TIMEOUT", "MAX_TIMEOUT", "Hook", "HookGroup", "HookConfig", "parse_hooks", "load_hooks",
    "matches",
]

EVENTS = ("BrainStart", "Tick", "ChatReceived", "PreToolUse", "PostToolUse", "ReminderFired", "TaskCompleted")
DEFAULT_TIMEOUT = 30.0
MAX_TIMEOUT = 300.0


@dataclass(frozen=True)
class Hook:
    type: str            # "command" | "prompt"
    text: str            # the command line, or the prompt
    timeout: float = DEFAULT_TIMEOUT


@dataclass(frozen=True)
class HookGroup:
    matcher: str | None  # None = everything
    every: int           # Tick only; 1 elsewhere
    hooks: tuple[Hook, ...]


@dataclass(frozen=True)
class HookConfig:
    groups: dict[str, tuple[HookGroup, ...]] = field(default_factory=dict)

    def for_event(self, event: str) -> tuple[HookGroup, ...]:
        return self.groups.get(event, ())

    @property
    def empty(self) -> bool:
        return not any(self.groups.values())


class HooksError(ValueError):
    pass


def _hook(raw: Any) -> Hook:
    if not isinstance(raw, dict):
        raise HooksError("a hook must be an object")
    kind = raw.get("type")
    if kind == "command":
        text = raw.get("command")
    elif kind == "prompt":
        text = raw.get("prompt")
    else:
        raise HooksError(f"unknown hook type {kind!r}")
    if not isinstance(text, str) or not text.strip():
        raise HooksError(f"a {kind} hook needs a non-empty {'command' if kind == 'command' else 'prompt'}")
    timeout = raw.get("timeout", DEFAULT_TIMEOUT)
    if isinstance(timeout, bool) or not isinstance(timeout, (int, float)) or not (0 < timeout <= MAX_TIMEOUT):
        raise HooksError(f"timeout must be a number of seconds in (0, {MAX_TIMEOUT:g}]")
    return Hook(type=kind, text=text, timeout=float(timeout))


def _group(event: str, raw: Any) -> HookGroup:
    if not isinstance(raw, dict):
        raise HooksError("a matcher group must be an object")
    hooks = raw.get("hooks")
    if not isinstance(hooks, list) or not hooks:
        raise HooksError("a matcher group needs a non-empty 'hooks' list")
    matcher = raw.get("matcher")
    if matcher is not None and not isinstance(matcher, str):
        raise HooksError("'matcher' must be text")
    if matcher in ("", "*"):
        matcher = None
    if matcher is not None:
        try:
            re.compile(matcher)
        except re.error as exc:
            raise HooksError(f"bad matcher {matcher!r}: {exc}") from exc
    every = raw.get("every", 1)
    if isinstance(every, bool) or not isinstance(every, int) or every < 1:
        raise HooksError("'every' must be a whole number of ticks, at least 1")
    if event != "Tick" and "every" in raw:
        raise HooksError("'every' is for Tick hooks only")
    return HookGroup(matcher=matcher, every=every, hooks=tuple(_hook(h) for h in hooks))


def parse_hooks(data: Any) -> HookConfig:
    """Validate a whole hooks document. Raises HooksError on anything it does not understand."""
    if not isinstance(data, dict) or not isinstance(data.get("hooks"), dict):
        raise HooksError("hooks.json must be an object with a 'hooks' object")
    groups: dict[str, tuple[HookGroup, ...]] = {}
    for event, raw_groups in data["hooks"].items():
        if event not in EVENTS:
            raise HooksError(f"unknown event {event!r}; known: {', '.join(EVENTS)}")
        if not isinstance(raw_groups, list):
            raise HooksError(f"{event} must be a list of matcher groups")
        groups[event] = tuple(_group(event, g) for g in raw_groups)
    return HookConfig(groups=groups)


def load_hooks(home: Path | None) -> HookConfig:
    """The hooks in `<home>/hooks.json`, or none. Never raises."""
    if home is None:
        return HookConfig()
    path = home / "hooks.json"
    if not path.exists():
        return HookConfig()
    try:
        return parse_hooks(json.loads(path.read_text(encoding="utf-8")))
    except (OSError, ValueError, UnicodeDecodeError) as exc:
        log.warning("[Brain] %s ignored: %s", path, exc)
        return HookConfig()


def matches(matcher: str | None, subject: str) -> bool:
    """P-HOOKS-06: no matcher matches everything; otherwise the regex is searched in the subject."""
    return matcher is None or re.search(matcher, subject) is not None
