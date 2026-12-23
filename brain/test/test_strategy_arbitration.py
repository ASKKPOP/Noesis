"""P-ARB-01. Only strategy history ranks matched alternatives."""
from dataclasses import replace

from hypothesis import given, settings, strategies as st

from noesis_brain.activity_weighting import (
    Candidate, Eligibility, MethodHistory, Receipt, Signal, Turn, compare,
)


@settings(max_examples=1000, deadline=None)
@given(st.integers(1, 10000), st.integers(1, 10000), st.booleans())
def test_matched_strategy_switch(left: int, right: int, reverse: bool) -> None:
    h = MethodHistory()
    methods = ("act_move", "physics_check")
    for i, method in enumerate(methods):
        h.observe_for_goal(str(i), "g", method, Receipt.VERIFIED_SUCCESS if i else Receipt.VERIFIED_FAILURE)
    for step in range(3):
        def plan(method: str, score: int) -> Candidate:
            raw = (Signal(method, 10000, 1),)
            return Candidate(method, "g", 10000, 10000, raw, score, 1, None, (),
                             Eligibility(True, True, True, True, True),
                             h.strategy_input(method, raw))

        a, b = plan(methods[0], left), plan(methods[1], right)
        result = compare(Turn(), (b, a) if reverse else (a, b))
        assert result.decision_basis == "strategy_reliability"
        assert result.chosen == methods[int(step == 0)]
        assert compare(Turn(), (a, replace(b, goal_id="other"))).decision_basis == "score"
        assert compare(Turn(completed_discretionary_slots=9), (a, b)).decision_basis == "reserved_turn"
        h.observe_for_goal(f"win{step}", "g", methods[0], Receipt.VERIFIED_SUCCESS)
        h.observe_for_goal(f"loss{step}", "g", methods[1], Receipt.VERIFIED_FAILURE)
