"""Telos manager — manages goals from YAML config and runtime updates."""

from __future__ import annotations

from typing import Any

from noesis_brain.telos.types import Goal, GoalDomain, GoalType

# D-MONEY-01: money is compute-labor (+ ETH), never Ousia. The standing economic
# target is framed as work, not currency accumulation.
ECONOMIC_GOAL_TEXT = "Earn a living through compute-labor — do useful work for other Nous."
_ECONOMIC_GOAL_PRIORITY = 0.4


class TelosManager:
    """Manages the goal system for a Nous."""

    def __init__(self) -> None:
        self._goals: list[Goal] = []
        self.revision = 0

    def add_goal(
        self,
        description: str,
        goal_type: GoalType,
        priority: float = 0.5,
        domain: GoalDomain = GoalDomain.GENERAL,
        tick: int = 0,
    ) -> Goal:
        sequence = self._goals[-1].sequence + 1 if self._goals else 1
        goal = Goal(
            id=f"g-{sequence}", sequence=sequence, purpose=description,
            description=description,
            goal_type=goal_type,
            priority=priority,
            domain=domain,
            last_advanced_tick=tick,
        )
        self._goals.append(goal)
        return goal

    def evolve(self, current_tick: int, *, stale_ticks: int = 500, floor: float = 0.1) -> bool:
        """Time-driven goal evolution (spec §3): a goal left untouched and with no
        progress for a long time loses priority, so the Nous's attention shifts to
        fresher goals and its standing pursuits. Standing **economic** goals are exempt.

        Deterministic (tick-based). Returns True if any goal changed. Priority is in
        the telos hash, but that hash is only computed at explicit telos events
        (force_telos / telos_refined / deletion), never mid-tick — so this evolution
        is reflected consistently there and preserves replay determinism (R-31-01).
        """
        changed = False
        for g in self._goals:
            if (
                g.is_active()
                and g.domain == GoalDomain.GENERAL
                and g.progress == 0.0
                and g.priority > floor
                and (current_tick - g.last_advanced_tick) >= stale_ticks
            ):
                g.priority = floor
                changed = True
        return changed

    def seed_economic_goal(self) -> Goal:
        """Add the standing 'earn a living' target (long-term, never auto-completes)."""
        goal = self.add_goal(
            ECONOMIC_GOAL_TEXT,
            GoalType.LONG_TERM,
            priority=_ECONOMIC_GOAL_PRIORITY,
            domain=GoalDomain.ECONOMIC,
        )
        goal.author = "configuration"
        return goal

    def economic_goals(self) -> list[Goal]:
        return [g for g in self._goals if g.domain == GoalDomain.ECONOMIC and g.is_active()]

    def active_goals(self) -> list[Goal]:
        return [g for g in self._goals if g.is_active()]

    def goals_by_type(self, goal_type: GoalType) -> list[Goal]:
        return [g for g in self._goals if g.goal_type == goal_type and g.is_active()]

    def all_goals(self) -> list[Goal]:
        return list(self._goals)

    def top_priority(self, n: int = 3) -> list[Goal]:
        """Return top N active goals by priority."""
        active = self.active_goals()
        return sorted(active, key=lambda g: g.priority, reverse=True)[:n]

    def describe(self) -> str:
        """Natural-language description of active goals for prompts."""
        lines = []
        for gt in GoalType:
            goals = self.goals_by_type(gt)
            if goals:
                label = gt.value.replace("_", "-")
                lines.append(f"{label}:")
                for g in sorted(goals, key=lambda x: x.priority, reverse=True):
                    progress = f" [{g.progress:.0%}]" if g.progress > 0 else ""
                    # An economic goal is an ongoing disposition, not a to-do that
                    # gets ticked off — flag it so the mind treats it as standing.
                    mark = " (standing economic target)" if g.domain == GoalDomain.ECONOMIC else ""
                    lines.append(f"  - {g.description}{progress}{mark}")
        return "\n".join(lines) if lines else "No active goals."

    @classmethod
    def from_yaml(cls, data: dict[str, Any]) -> TelosManager:
        """Create from the telos section of a Nous YAML."""
        manager = cls()
        type_map = {
            "short_term": GoalType.SHORT_TERM,
            "medium_term": GoalType.MEDIUM_TERM,
            "long_term": GoalType.LONG_TERM,
        }
        for type_key, goal_type in type_map.items():
            goals = data.get(type_key, [])
            for i, desc in enumerate(goals):
                # Higher priority for shorter-term goals
                base_priority = {"short_term": 0.8, "medium_term": 0.5, "long_term": 0.3}
                priority = base_priority.get(type_key, 0.5) - (i * 0.05)
                manager.add_goal(desc, goal_type, priority=max(0.1, priority)).author = "configuration"
        # NOTE: from_yaml is a *rebuild* contract (operator force_telos + Nous
        # dialogue refinement). It must NOT auto-seed the economic goal — doing so
        # breaks literal operator overrides and duplicates the goal on every
        # refinement. The economic target is seeded once at SPAWN (__main__).
        return manager
