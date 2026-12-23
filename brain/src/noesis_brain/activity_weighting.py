"""Local discretionary plan comparison; eligibility is supplied by trusted runtime code.

Scores use the same 10,000-unit scale as the Rust Brain. This module does not
execute a plan or grant permission, and comparison never consumes a slot.
"""

from dataclasses import dataclass, field, replace
from collections import Counter
from enum import Enum

SCALE = 10_000


def _unit(value: int) -> int:
    if type(value) is not int or not 0 <= value <= SCALE:
        raise ValueError("normalized input must be an integer in 0..10000")
    return value


def _nonnegative(value: int) -> int:
    if type(value) is not int or not 0 <= value <= 2**64 - 1:
        raise ValueError("expected a nonnegative uint64")
    return value


@dataclass(frozen=True)
class Signal:
    source: str
    value: int
    precision: int

    def __post_init__(self) -> None:
        _unit(self.value)
        if type(self.precision) is not int or not 0 <= self.precision <= 2**32 - 1:
            raise ValueError("precision must be a uint32")


def support(signals: tuple[Signal, ...]) -> int | None:
    """P-ACTWEIGHT-03: count exact source retransmissions once; reject ambiguity."""
    unique: dict[str, tuple[int, int]] = {}
    for signal in signals:
        if not isinstance(signal.source, str) or not signal.source:
            return None
        datum = (signal.value, signal.precision)
        if signal.source in unique and unique[signal.source] != datum:
            return None
        unique[signal.source] = datum
    precision = sum(weight for _, weight in unique.values())
    if precision == 0:
        return None
    return sum(value * weight for value, weight in unique.values()) // precision


@dataclass(frozen=True)
class Turn:
    paused: bool = False
    foreground_busy: bool = False
    mandatory_busy: bool = False
    completed_discretionary_slots: int = 0
    tick: int = 0

    def __post_init__(self) -> None:
        _nonnegative(self.completed_discretionary_slots)
        _nonnegative(self.tick)


@dataclass(frozen=True)
class Eligibility:
    authorized: bool
    dependencies_ready: bool
    cooldown_ready: bool
    commitments_clear: bool
    safe_information: bool


@dataclass(frozen=True)
class Resource:
    required: int
    remaining: int

    def __post_init__(self) -> None:
        _nonnegative(self.required)
        _nonnegative(self.remaining)


@dataclass(frozen=True)
class StrategyInput:
    strategy: str
    reliability: int
    raw: Signal


@dataclass(frozen=True)
class Candidate:
    id: str
    goal_id: str
    priority: int
    relevance: int
    signals: tuple[Signal, ...]
    method_success: int
    eligible_wait: int
    deadline_tick: int | None
    resources: tuple[Resource, ...]
    eligibility: Eligibility
    strategy_input: StrategyInput | None = None

    def __post_init__(self) -> None:
        for value in (self.priority, self.relevance, self.method_success):
            _unit(value)
        _nonnegative(self.eligible_wait)
        if self.deadline_tick is not None:
            _nonnegative(self.deadline_tick)


class BlockReason(str, Enum):
    PAUSED = "paused"
    BUSY = "busy"
    INVALID_IDENTITY = "invalid_identity"
    UNAUTHORIZED = "unauthorized"
    DEPENDENCY = "dependency"
    COOLDOWN = "cooldown"
    COMMITMENT = "commitment"
    EXPIRED = "expired"
    RESOURCE = "resource"
    UNKNOWN_EVIDENCE = "unknown_evidence"


@dataclass(frozen=True)
class Components:
    goal_fit: int
    evidence: int
    evidence_known: bool
    urgency: int
    method_success: int
    queue_age: int
    resource_cost: int

    @property
    def score(self) -> int:
        return (35 * self.goal_fit + 25 * self.evidence + 20 * self.urgency
                + 10 * self.method_success + 10 * self.queue_age - 10 * self.resource_cost)


def evaluate(turn: Turn, candidate: Candidate) -> Components | BlockReason:
    """P-ACTWEIGHT-01: hard rejection precedes scoring."""
    if turn.paused:
        return BlockReason.PAUSED
    if turn.foreground_busy or turn.mandatory_busy:
        return BlockReason.BUSY
    if not candidate.id or not candidate.goal_id:
        return BlockReason.INVALID_IDENTITY
    gate = candidate.eligibility
    if not gate.authorized:
        return BlockReason.UNAUTHORIZED
    if not gate.dependencies_ready:
        return BlockReason.DEPENDENCY
    if not gate.cooldown_ready:
        return BlockReason.COOLDOWN
    if not gate.commitments_clear:
        return BlockReason.COMMITMENT
    deadline = candidate.deadline_tick
    if deadline is not None and deadline <= turn.tick:
        return BlockReason.EXPIRED
    urgency = 0 if deadline is None else (100 - min(100, deadline - turn.tick)) * 100
    if any(resource.required > resource.remaining for resource in candidate.resources):
        return BlockReason.RESOURCE
    cost = max((resource.required * SCALE // resource.remaining for resource in candidate.resources
                if resource.required), default=0)
    evidence = support(candidate.signals)
    if evidence is None and not gate.safe_information:
        return BlockReason.UNKNOWN_EVIDENCE
    return Components(candidate.priority * candidate.relevance // SCALE, evidence or 0,
                      evidence is not None, urgency, candidate.method_success,
                      min(100, candidate.eligible_wait) * 100, cost)


@dataclass(frozen=True)
class Assessment:
    id: str
    goal_id: str
    eligible_wait: int
    result: Components | BlockReason

    @property
    def selection_score(self) -> int:
        return self.result.score if isinstance(self.result, Components) else 0


@dataclass(frozen=True)
class Comparison:
    chosen: str | None
    strongest_alternative: str | None
    reserved_turn: bool
    assessments: tuple[Assessment, ...]
    decision_basis: str = "none"


def compare(turn: Turn, candidates: tuple[Candidate, ...]) -> Comparison:
    """P-ACTWEIGHT-02: choose scores or the tenth-slot oldest plan, without executing."""
    seen: set[str] = set()
    duplicates: set[str] = set()
    for candidate in candidates:
        if candidate.id in seen:
            duplicates.add(candidate.id)
        seen.add(candidate.id)
    assessments = tuple(sorted((Assessment(c.id, c.goal_id, c.eligible_wait,
                                          BlockReason.INVALID_IDENTITY if c.id in duplicates
                                          else evaluate(turn, c)) for c in candidates), key=lambda a: a.id))
    eligible = sorted((a for a in assessments if a.selection_score > 0),
                      key=lambda a: (-a.selection_score, -a.eligible_wait, a.id))
    reserved = turn.completed_discretionary_slots % 10 == 9 and bool(eligible)
    if not eligible:
        return Comparison(None, None, False, assessments)
    chosen = min(eligible, key=lambda a: (-a.eligible_wait, a.id)) if reserved else eligible[0]
    basis = "reserved_turn" if reserved else "sole_eligible" if len(eligible) == 1 else "score"
    # P-ARB-01. Only the learned strategy estimates order a matched pair.
    if not reserved and len(eligible) == 2:
        a, b = eligible
        x, y = a.result, b.result
        inputs = {c.id: c.strategy_input for c in candidates}
        u, v = inputs[a.id], inputs[b.id]
        if (isinstance(x, Components) and isinstance(y, Components)
                and a.goal_id == b.goal_id and x.evidence_known and y.evidence_known
                and (x.goal_fit, x.urgency, x.queue_age, x.resource_cost)
                == (y.goal_fit, y.urgency, y.queue_age, y.resource_cost)
                and u and v and u.strategy != v.strategy and u.reliability != v.reliability
                and (u.raw.value, u.raw.precision) == (v.raw.value, v.raw.precision)):
            chosen = a if u.reliability > v.reliability else b
            basis = "strategy_reliability"
    alternative = next((a.id for a in eligible if a.id != chosen.id), None)
    return Comparison(chosen.id, alternative, reserved, assessments, basis)


class Receipt(str, Enum):
    PENDING = "pending"
    VERIFIED_SUCCESS = "verified_success"
    VERIFIED_FAILURE = "verified_failure"


class Update(str, Enum):
    APPLIED = "applied"
    PENDING = "pending"
    DUPLICATE = "duplicate"
    CONFLICT = "conflict"


def _toward(old: int, target: int) -> int:
    step = (abs(old - target) + 9) // 10
    return old + step if old < target else old - step


def strategy(method: str) -> str:
    return "habitual" if method in ("act_move", "parcel_join", "parcel_leave") else "deliberate"


@dataclass
class MethodHistory:
    """Private method, strategy, associative and network weights, replayed from exact receipts."""
    _estimates: dict[str, int] = field(default_factory=dict, init=False)
    _receipts: dict[str, tuple[str | None, str, Receipt]] = field(default_factory=dict, init=False)
    _method_counts: Counter[str] = field(default_factory=Counter, init=False)
    _strategies: dict[str, int] = field(default_factory=dict, init=False)
    _associations: dict[str, dict[str, int]] = field(default_factory=dict, init=False)
    _edges: Counter[tuple[str, str]] = field(default_factory=Counter, init=False)

    def estimate(self, method: str) -> int:
        return self._estimates.get(method, 5000)

    def association(self, goal: str, method: str) -> int:
        return self._associations.get(goal, {}).get(method, 5000)

    def strategy_estimate(self, mode: str) -> int:
        return self._strategies.get(mode, 5000)

    def observe(self, receipt_id: str, method: str, receipt: Receipt) -> Update:
        return self._observe(receipt_id, None, method, receipt)

    def observe_for_goal(self, receipt_id: str, goal: str, method: str, receipt: Receipt) -> Update:
        if not goal:
            return Update.CONFLICT
        return self._observe(receipt_id, goal, method, receipt)

    def _observe(self, receipt_id: str, goal: str | None, method: str, receipt: Receipt) -> Update:
        # P-BRAINWEIGHT-03, 04: verify the complete receipt identity before learning.
        if not receipt_id or not method or not isinstance(receipt, Receipt):
            return Update.CONFLICT
        identity = (goal, method, receipt)
        if receipt_id in self._receipts:
            return Update.DUPLICATE if self._receipts[receipt_id] == identity else Update.CONFLICT
        if receipt is Receipt.PENDING:
            return Update.PENDING
        target = SCALE if receipt is Receipt.VERIFIED_SUCCESS else 0
        self._estimates[method] = _toward(self.estimate(method), target)
        self._method_counts[method] += 1
        mode = strategy(method)
        self._strategies[mode] = _toward(self.strategy_estimate(mode), target)
        self._receipts[receipt_id] = identity
        if goal is not None:
            associations = self._associations.setdefault(goal, {})
            for other, weight in associations.items():
                if other != method:
                    associations[other] = _toward(weight, 5000)
            associations[method] = _toward(self.association(goal, method), target)
            path = (f"goal:{goal}", f"strategy:{mode}", f"method:{method}",
                    "outcome:success" if target else "outcome:failure")
            self._edges.update(zip(path, path[1:], strict=False))
        return Update.APPLIED

    def calibrated_signals(self, goal: str, method: str, raw: tuple[Signal, ...]) -> tuple[Signal, ...]:
        """P-BRAINWEIGHT-01: experience refines an existing observation, never supplies one."""
        if any(isinstance(signal.source, str) and signal.source.startswith("history-prior:") for signal in raw):
            return ()
        if support(raw) is None:
            return raw
        multiplier = 1 + self.estimate(method) // 2500
        current = tuple(replace(signal, precision=min(2**32 - 1, signal.precision * multiplier))
                        for signal in raw)
        return current + (Signal(f"history-prior:{goal}:{method}", self.association(goal, method),
                                 1 + min(self._method_counts[method], 4)),)

    def strategy_input(self, method: str, raw: tuple[Signal, ...]) -> StrategyInput | None:
        mode = strategy(method)
        if (mode not in self._strategies or len(raw) != 1 or not raw[0].source
                or raw[0].source.startswith("history-prior:") or not raw[0].precision):
            return None
        return StrategyInput(mode, self._strategies[mode], raw[0])

    def strategy_score(self, goal: str, method: str, signals: tuple[Signal, ...]) -> int:
        """P-BRAINWEIGHT-02: uncertainty favors deliberation over habitual activity."""
        mode = strategy(method)
        base = (self.estimate(method) + self.association(goal, method) + self.strategy_estimate(mode)) // 3
        evidence = support(signals) or 0
        if mode == "habitual":
            return base * evidence // SCALE
        return base + (SCALE - base) * (SCALE - evidence) // (2 * SCALE)

    def associations(self) -> list[dict[str, str | int]]:
        return [{"goal_id": goal, "method": method, "weight": weight}
                for goal, methods in sorted(self._associations.items())
                for method, weight in sorted(methods.items())]

    def strategies(self) -> dict[str, int]:
        return {mode: self.strategy_estimate(mode) for mode in ("habitual", "deliberate")}

    def network(self) -> list[dict[str, str | int]]:
        totals: Counter[str] = Counter()
        for (source, _), count in self._edges.items():
            totals[source] += count
        return [{"from": source, "to": target, "count": count, "weight": count * SCALE // totals[source]}
                for (source, target), count in sorted(self._edges.items())]

    def decay(self, method: str) -> int:
        value = _toward(self.estimate(method), 5000)
        if method in self._estimates:
            self._estimates[method] = value
        return value
