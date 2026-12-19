"""P-GOALREVEAL-01/02 — Python conformance to GoalBallotReveal's reservation model."""
import os
import random

import pytest
from hypothesis import given, seed, settings
from hypothesis import strategies as st

from noesis_brain.governance.state import CommittedBallot, GovernanceState

SEED = int(os.environ.get("PBT_SEED") or random.SystemRandom().randrange(2**32))
CASES = int(os.environ.get("PBT_CASES") or 1000)
PID = "proposal"


@pytest.fixture(scope="module", autouse=True)
def print_seed(pytestconfig):
    pytestconfig.get_terminal_writer().line(f"\n[pbt] goal reveal reservation: seed={SEED} cases={CASES}")


@seed(SEED)
@settings(max_examples=CASES, deadline=None, database=None)
@given(
    initial=st.integers(0, 4),
    observed=st.integers(0, 4),
    phase=st.sampled_from(["open", "reveal", None]),
    replacement=st.integers(0, 4),
    operations=st.lists(st.sampled_from(["reserve", "ack", "absence", "release", "replace"]), min_size=1, max_size=10),
)
def test_p_goalreveal_01_02_reservation_model(initial, observed, phase, replacement, operations):
    def ballot(n):
        return CommittedBallot(["yes", "no", "abstain"][n % 3], str(n))

    state = GovernanceState()
    current = ballot(initial)
    state.remember(PID, current.choice, current.nonce)
    snapshot = ballot(observed)
    replacement_ballot = ballot(replacement)
    receipts = []
    owner = None
    for op in operations:
        if op == "replace":
            current = replacement_ballot
            state.remember(PID, current.choice, current.nonce)
        elif op == "reserve":
            receipt = state.reserve_reveal(PID, snapshot, phase)
            allowed = owner is None and current == snapshot and phase == "reveal"
            assert (receipt is not None) == allowed
            if allowed:
                owner = len(receipts)
                receipts.append(receipt)
        elif op == "absence":
            state.forget_absent(PID, snapshot)
            if owner is None and current == snapshot:
                current = None
        elif op == "ack" and receipts:
            expected = owner == 0 and current == snapshot
            assert state.acknowledge_reveal(receipts[0]) == expected
            if expected:
                current = None
        elif op == "release" and receipts:
            state.release_reveal(receipts[-1])
            if owner == len(receipts) - 1:
                owner = None
        assert state.recall(PID) == current


@seed(SEED)
@settings(max_examples=CASES, deadline=None, database=None)
@given(rows=st.lists(st.tuples(st.integers(0, 6), st.integers(0, 4), st.integers(0, 4)), max_size=11))
def test_p_goallist_01_malformed_or_ambiguous_snapshot(rows):
    from noesis_brain.governance.state import proposal_statuses

    wire = []
    expected = {}
    valid = True
    for identifier, phase, shape in rows:
        name, status = f"p-{identifier}", "open" if phase == 0 else "reveal"
        if shape < 2:
            wire.append({"proposal_id": name, "status": status if phase < 2 else "unknown"})
        elif shape == 2:
            wire.append({"proposal_id": identifier, "status": status})
        elif shape == 3:
            wire.append({"status": status})
        else:
            wire.append([name, status])
        if shape < 2 and phase < 2 and name not in expected:
            expected[name] = status
        else:
            valid = False
    assert proposal_statuses(wire) == (expected if valid else None)
