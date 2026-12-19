"""P-GOALREVEAL-01/02 — Python conformance to GoalBallotReveal's reservation model."""
import os
import random

import pytest
from hypothesis import example, given, seed, settings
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
        return CommittedBallot(["yes", "no", "abstain"][n % 3], f"{n:032x}")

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


@seed(SEED)
@settings(max_examples=CASES, deadline=None, database=None)
@given(nonce=st.one_of(st.text(max_size=31), st.text(min_size=33, max_size=48),
                      st.text(alphabet="0123456789abcdef", min_size=31, max_size=31).map(lambda s: s + "A"),
                      st.text(alphabet="0123456789abcdef", min_size=31, max_size=31).map(lambda s: s + "z")))
# Removing the reservation guard shrank to nonce="" at seed 1729.
@example(nonce="")
def test_p_goalbound_02_malformed_saved_nonce_cannot_reserve_or_send(nonce):
    """P-GOALNONCE-01: malformed persisted nonce strings cannot leave the Brain."""
    # A damaged saved ballot might contain private text rather than a generated nonce.
    # It must remain held while the proposal is live and never become outbound data.
    import asyncio
    from types import SimpleNamespace

    from noesis_brain.governance.state import RevealReservation
    from noesis_brain.wire.client import GridWireClient

    state = GovernanceState()
    state.remember(PID, "yes", nonce)
    ballot = state.recall(PID)
    assert ballot is not None
    assert state.reserve_reveal(PID, ballot, "reveal") is None
    wire = GridWireClient(grid_url="https://grid.test",
                          token_manager=SimpleNamespace(get_valid_token=lambda: "token"),
                          brain_did="fixture")
    calls = []

    async def get_client():
        calls.append("transport-requested")
        raise AssertionError("malformed ballot reached transport")

    wire._get_client = get_client
    forged = RevealReservation(PID, ballot)
    assert not asyncio.run(wire.reveal_ballot(state, forged, lambda: True))
    assert calls == []
    assert state.recall(PID) == ballot
