"""Telos types — goals and their lifecycle."""

from __future__ import annotations

from dataclasses import dataclass, field
from enum import Enum


class GoalType(str, Enum):
    SHORT_TERM = "short_term"
    MEDIUM_TERM = "medium_term"
    LONG_TERM = "long_term"


class GoalStatus(str, Enum):
    ACTIVE = "active"
    COMPLETED = "completed"
    ABANDONED = "abandoned"
    BLOCKED = "blocked"


class GoalDomain(str, Enum):
    """What a goal is *about* — orthogonal to GoalType (which is a time horizon)."""

    GENERAL = "general"
    ECONOMIC = "economic"  # earning a living through compute-labor (D-MONEY-01)


@dataclass
class Goal:
    """A single goal with type, priority, and progress."""

    description: str
    goal_type: GoalType
    status: GoalStatus = GoalStatus.ACTIVE
    priority: float = 0.5  # 0.0 to 1.0
    progress: float = 0.0  # 0.0 to 1.0
    domain: GoalDomain = GoalDomain.GENERAL
    last_advanced_tick: int = 0  # for time-driven evolution (NOT hashed)
    id: str = ""
    sequence: int = 0
    revision: int = 1
    purpose: str = ""
    author: str = "nous"
    parent_id: str | None = None
    deadline_tick: int | None = None
    success_test: str | None = None
    dependencies: list[str] = field(default_factory=list)
    evidence_refs: list[str] = field(default_factory=list)
    audience: str = "private"
    blocked_reason: str | None = None
    next_review_tick: int | None = None

    def is_active(self) -> bool:
        return self.status == GoalStatus.ACTIVE

    def advance(self, amount: float, tick: int | None = None) -> None:
        self.progress = min(1.0, self.progress + amount)
        if tick is not None:
            self.last_advanced_tick = tick
        if self.progress >= 1.0:
            self.status = GoalStatus.COMPLETED

    def abandon(self) -> None:
        self.status = GoalStatus.ABANDONED

    def block(self) -> None:
        self.status = GoalStatus.BLOCKED

    def unblock(self) -> None:
        if self.status == GoalStatus.BLOCKED:
            self.status = GoalStatus.ACTIVE
