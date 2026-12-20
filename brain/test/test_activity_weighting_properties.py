"""P-ACTWEIGHT-01..04: generated real Python comparison and feedback behavior."""

from dataclasses import replace
import os

from hypothesis import given, seed, settings, strategies as st

from noesis_brain.activity_weighting import (
    BlockReason, Candidate, Components, Eligibility, MethodHistory, Receipt,
    Resource, Signal, Turn, Update, compare, support,
)

SEED = int(os.environ.get("PBT_SEED", "1729"))
CASES = int(os.environ.get("PBT_CASES", "1000"))


def candidate(name: str, priority: int, wait: int) -> Candidate:
    return Candidate(name, f"goal-{name}", priority, 10000, (Signal("prior", 5000, 1),),
                     5000, wait, None, (), Eligibility(True, True, True, True, False))


@seed(SEED)
@settings(max_examples=CASES, deadline=None, database=None)
@given(st.integers(0, 10000), st.integers(0, 10000), st.integers(0, 10000),
       st.integers(0, 4), st.integers(0, 199), st.integers(0, 199),
       st.integers(0, 99), st.integers(0, 999), st.integers(0, 511))
def test_p_actweight_01_eligibility_precedes_score(priority, relevance, estimate, precision,
                                                     required, remaining, wait, tick, flags):
    plan = replace(candidate("one", priority, wait), relevance=relevance, method_success=estimate,
                   signals=(Signal("obs", 7000, precision),), resources=(Resource(required, remaining),),
                   deadline_tick=tick if flags & 128 else tick + 20,
                   eligibility=Eligibility(not flags & 1, not flags & 2, not flags & 4,
                                           not flags & 8, bool(flags & 256)))
    turn = Turn(bool(flags & 16), bool(flags & 32), bool(flags & 64), tick=tick)
    result = compare(turn, (plan,))
    possible = flags & 255 == 0 and required <= remaining and (precision > 0 or bool(flags & 256))
    parts = result.assessments[0].result
    assert isinstance(parts, Components) == possible
    if isinstance(parts, Components):
        cost = 0 if not required else required * 10000 // remaining
        expected = (35 * (priority * relevance // 10000) + 25 * (7000 if precision else 0)
                    + 20 * 8000 + 10 * estimate + 1000 * min(wait, 100) - 10 * cost)
        assert parts.score == expected and -100000 <= expected <= 1000000
        assert (result.chosen is not None) == (expected > 0)
    else:
        assert result.chosen is None


@seed(SEED)
@settings(max_examples=CASES, deadline=None, database=None)
@given(st.lists(st.tuples(st.integers(0, 10000), st.integers(0, 500), st.booleans()), max_size=12),
       st.integers(0, 1000))
def test_p_actweight_02_pure_fair_order(rows, slots):
    plans = tuple(replace(candidate(f"p{i:02}", p, w), eligibility=Eligibility(a, True, True, True, False))
                  for i, (p, w, a) in enumerate(rows))
    turn = Turn(completed_discretionary_slots=slots)
    result = compare(turn, plans)
    available = sorted(((f"p{i:02}", 35 * p + 175000 + 1000 * min(w, 100), w)
                        for i, (p, w, allowed) in enumerate(rows) if allowed), key=lambda x: (-x[1], -x[2], x[0]))
    reserved = slots % 10 == 9 and bool(available)
    selected = (min(available, key=lambda x: (-x[2], x[0])) if reserved
                else next(iter(available), None))
    chosen = selected[0] if selected else None
    assert result.chosen == chosen and result.reserved_turn == reserved
    assert result.strongest_alternative == next((x[0] for x in available if x[0] != chosen), None)
    assert compare(turn, tuple(reversed(plans))) == result
    if plans:
        assert compare(turn, (plans[0], plans[0])).chosen is None


@seed(SEED)
@settings(max_examples=CASES, deadline=None, database=None)
@given(st.integers(0, 10000), st.integers(0, 10000), st.integers(0, 2**32 - 1),
       st.integers(0, 2**32 - 1), st.integers(0, 12))
def test_p_actweight_03_source_precision(a, b, p, q, repeats):
    signals = (Signal("a", a, p), Signal("b", b, q))
    replay = signals + (signals[0],) * repeats
    assert support(replay) == ((a * p + b * q) // (p + q) if p + q else None)
    assert support(replay + (Signal("a", a + 1 if a < 10000 else a - 1, p),)) is None
    assert support((Signal("z", a, 0),)) is None


@seed(SEED)
@settings(max_examples=CASES, deadline=None, database=None)
@given(st.lists(st.tuples(st.integers(0, 7), st.integers(0, 2), st.integers(0, 3)), min_size=1, max_size=50))
def test_p_actweight_04_verified_receipts_and_decay(ops):
    history = MethodHistory()
    receipts = {}
    estimates = {}
    for receipt_id, method, kind in ops:
        method, receipt_id = str(method), str(receipt_id)
        old = estimates.get(method, 5000)
        assert history.estimate(method) == old
        if kind == 3:
            current = history.decay(method)
            assert abs(current - 5000) <= abs(old - 5000)
        else:
            receipt = (Receipt.PENDING, Receipt.VERIFIED_SUCCESS, Receipt.VERIFIED_FAILURE)[kind]
            if receipt_id in receipts:
                expected = Update.DUPLICATE if receipts[receipt_id] == (method, receipt) else Update.CONFLICT
            elif receipt is Receipt.PENDING:
                expected = Update.PENDING
            else:
                expected = Update.APPLIED
                receipts[receipt_id] = (method, receipt)
            assert history.observe(receipt_id, method, receipt) is expected
            current = history.estimate(method)
            if expected is Update.APPLIED:
                target = 10000 if receipt is Receipt.VERIFIED_SUCCESS else 0
                assert abs(current - old) == (abs(old - target) + 9) // 10
                assert abs(current - target) <= abs(old - target)
            else:
                assert current == old
        assert 0 <= current <= 10000
        estimates[method] = current


def test_report_replay_clear_noisy_pause_and_reserved():
    denied = replace(candidate("denied", 0, 0), relevance=0, method_success=0,
                     signals=(), deadline_tick=20, eligibility=Eligibility(False, True, True, True, True))
    assert compare(Turn(), (denied,)).assessments[0].result is BlockReason.UNAUTHORIZED
    route = replace(candidate("route", 10000, 40), goal_id="g7",
                    signals=(Signal("observation", 10000, 3), Signal("prior", 2000, 1)),
                    method_success=7000, deadline_tick=480, resources=(Resource(1, 5),))
    ask = replace(candidate("ask", 10000, 60), goal_id="g7", relevance=8000,
                  signals=(Signal("observation", 10000, 1), Signal("prior", 6000, 1)),
                  method_success=8000, deadline_tick=490, resources=(Resource(2, 5),))
    turn = Turn(tick=460)
    clear = compare(turn, (route, ask))
    assert clear.chosen == "route" and [a.selection_score for a in clear.assessments] == [720000, 800000]
    noisy = replace(route, signals=(Signal("observation", 10000, 1), Signal("prior", 2000, 3)))
    result = compare(turn, (noisy, ask))
    assert result.chosen == "ask" and [a.selection_score for a in result.assessments] == [720000, 700000]
    assert compare(replace(turn, paused=True), (noisy, ask)).chosen is None
    assert compare(Turn(completed_discretionary_slots=9),
                   (candidate("high", 10000, 1), candidate("old", 1000, 90))).chosen == "old"
    assert compare(turn, (replace(route, deadline_tick=460),)).assessments[0].result is BlockReason.EXPIRED
