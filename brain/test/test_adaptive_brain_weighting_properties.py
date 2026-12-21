"""P-BRAINWEIGHT-01..04 against receipt replay, weighting, and real scheduler inputs."""
import os
from collections import Counter
from tempfile import TemporaryDirectory
from pathlib import Path

from hypothesis import given, seed, settings, strategies as st

from noesis_brain.activity_weighting import (
    BlockReason, Candidate, Eligibility, MethodHistory, Receipt, Signal, Turn, Update,
    compare, support, strategy,
)
from noesis_brain.activity_comparison import ComparisonJournal, VerifiedReceipt
from noesis_brain.telos.ledger import GoalLedger
from noesis_brain.telos.manager import TelosManager
from noesis_brain.telos.types import GoalType

SEED = int(os.getenv("PBT_SEED", "1729"))
CASES = int(os.getenv("PBT_CASES", os.getenv("PBT_RUNS", "1000")))
print(f"P-BRAINWEIGHT-01..04 seed={SEED} cases={CASES}")
METHODS = ("review_plan", "act_move", "parcel_join", "physics_check")
VERIFIED = (Receipt.VERIFIED_SUCCESS, Receipt.VERIFIED_FAILURE)


@seed(SEED)
@settings(max_examples=CASES, deadline=None, database=None)
@given(st.integers(0, 10000), st.integers(1, 2**32 - 1), st.lists(st.sampled_from(VERIFIED), max_size=12))
def test_p_brainweight_01_precision_prior(value, precision, outcomes):
    h = MethodHistory()
    for i, receipt in enumerate(outcomes):
        h.observe_for_goal(str(i), "g-1", "act_move", receipt)
    signal = Signal("observed", value, precision)
    calibrated = h.calibrated_signals("g-1", "act_move", (signal, signal))
    weight = min(2**32 - 1, precision * (1 + h.estimate("act_move") // 2500))
    prior_weight = 1 + min(len(outcomes), 4)
    assert support(calibrated) == (value * weight + h.association("g-1", "act_move") * prior_weight) // (weight + prior_weight)
    for raw in ((), (Signal("", value, precision),), (Signal("zero", value, 0),),
                (signal, Signal("observed", (value + 1) % 10001, precision)),
                (Signal("history-prior:g-1:act_move", value, precision),)):
        assert support(h.calibrated_signals("g-1", "act_move", raw)) is None
    assert h.calibrated_signals("g-1", "act_move", (Signal("history-prior:reserved", value, 0),)) == ()


@seed(SEED)
@settings(max_examples=CASES, deadline=None, database=None)
@given(st.integers(0, 10000), st.integers(0, 10000), st.lists(st.sampled_from(VERIFIED), max_size=12), st.booleans())
def test_p_brainweight_02_strategy_uncertainty(low, high, outcomes, allowed):
    low, high = sorted((low, high))
    h = MethodHistory()
    for i, receipt in enumerate(outcomes):
        for method in ("act_move", "review_plan"):
            h.observe_for_goal(f"{i}:{method}", "g-1", method, receipt)
    for method in ("act_move", "review_plan"):
        a, b = (h.strategy_score("g-1", method, (Signal("o", v, 1),)) for v in (low, high))
        base = (h.estimate(method) + h.association("g-1", method) + h.strategy_estimate(strategy(method))) // 3
        if method == "act_move":
            assert 0 <= a <= b <= 10000
            assert a == base * low // 10000
        else:
            assert 0 <= b <= a <= 10000
            assert a == base + (10000 - base) * (10000 - low) // 20000
        candidate = Candidate(method, "g-1", 10000, 10000, (), a, 0, None, (),
                              Eligibility(allowed, True, True, True, False))
        assert compare(Turn(), (candidate,)).assessments[0].result is (
            BlockReason.UNKNOWN_EVIDENCE if allowed else BlockReason.UNAUTHORIZED
        )


def toward(old, target):
    return old + ((target - old + 9) // 10 if old < target else -((old - target + 9) // 10))


@seed(SEED)
@settings(max_examples=CASES, deadline=None, database=None)
@given(st.lists(st.tuples(st.integers(0, 6), st.integers(1, 3), st.sampled_from(METHODS), st.sampled_from(tuple(Receipt))), max_size=40))
def test_p_brainweight_03_04_receipt_sequence(ops):
    h = MethodHistory()
    seen = {}
    associations = {}
    strategies = {}
    counts = Counter()
    for receipt_id, goal, method, receipt in ops:
        goal, receipt_id = f"g-{goal}", str(receipt_id)
        mode = "habitual" if method in ("act_move", "parcel_join") else "deliberate"
        if receipt_id in seen:
            expected = Update.DUPLICATE if seen[receipt_id] == (goal, method, receipt) else Update.CONFLICT
        elif receipt is Receipt.PENDING:
            expected = Update.PENDING
        else:
            expected = Update.APPLIED
            seen[receipt_id] = (goal, method, receipt)
            target = 10000 if receipt is Receipt.VERIFIED_SUCCESS else 0
            strategies[mode] = toward(strategies.get(mode, 5000), target)
            for key in tuple(associations):
                if key[0] == goal and key[1] != method:
                    associations[key] = toward(associations[key], 5000)
            associations[(goal, method)] = toward(associations.get((goal, method), 5000), target)
            path = (f"goal:{goal}", f"strategy:{mode}", f"method:{method}",
                    "outcome:success" if target else "outcome:failure")
            counts.update(zip(path, path[1:], strict=False))
        assert h.observe_for_goal(receipt_id, goal, method, receipt) is expected
        assert h.associations() == [{"goal_id": g, "method": m, "weight": w} for (g, m), w in sorted(associations.items())]
        assert h.strategies() == {m: strategies.get(m, 5000) for m in ("habitual", "deliberate")}
        totals = Counter()
        for (a, _), count in counts.items():
            totals[a] += count
        assert h.network() == [{"from": a, "to": b, "count": c, "weight": c * 10000 // totals[a]}
                               for (a, b), c in sorted(counts.items())]
        assert sum(r["count"] for r in h.network()) == 3 * len(seen)


@seed(SEED)
@settings(max_examples=CASES, deadline=None, database=None)
@given(st.lists(st.sampled_from(VERIFIED), min_size=1, max_size=8), st.integers(1, 500))
def test_p_brainweight_03_04_durable_journal_and_candidate(outcomes, tick):
    with TemporaryDirectory() as directory:
        ledger = GoalLedger(Path(directory), "test-adaptive")
        goals = TelosManager()
        goal = goals.add_goal("private", GoalType.LONG_TERM, 0.8)
        ledger.add_tasks(goal.id, ["private action"])
        journal = ComparisonJournal(ledger._conn, "test-adaptive")
        receipts = tuple(VerifiedReceipt(f"r:{i}", goal.id, goal.revision, f"plan:{i}",
                                         "review_plan", tick, outcome) for i, outcome in enumerate(outcomes))
        result = journal.observe("own", Turn(tick=tick), goals, receipts + receipts)
        reference = MethodHistory()
        for r in receipts:
            reference.observe_for_goal(r.id, r.goal_id, r.method, r.outcome)
        assert result["network"] == reference.network()
        assert result["strategies"] == reference.strategies()
        assert result["associations"] == reference.associations()
        row = result["latest"]["assessments"][0]
        expected = reference.calibrated_signals(goal.id, "review_plan", (Signal("ledger-task:1", 10000, 1),))
        assert row["components"]["evidence"] == support(expected)
        assert row["components"]["method_success"] == reference.strategy_score(goal.id, "review_plan", expected)
        ledger._conn.close()
        reopened = GoalLedger(Path(directory), "test-adaptive")
        assert ComparisonJournal(reopened._conn, "test-adaptive").snapshot() == result
        reopened._conn.close()


def test_mutation_counterexample_unknown_evidence_suppresses_habit():
    # P-BRAINWEIGHT-02, seed 1729 shrunk the no-attenuation mutant to zero evidence.
    assert MethodHistory().strategy_score("g-1", "act_move", (Signal("o", 0, 1),)) == 0
