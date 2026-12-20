"""P-VOTE-05 — the Brain's side of a vote (D-VOTE-01) on the real GovernanceState (on disk),
build_commit_action and BrainHandler._run_reveal_cycle, against a small Grid that keeps the
Grid's rules: lost ballots, an unread list, failed posts, restarts, other doors, and a
proposal opened and voted on while a list is being read.

Seed: set PBT_SEED to repeat a run; it is printed in the test header either way.
"""
import json
import os
import random
import shutil
import tempfile
from collections import Counter
from pathlib import Path
from types import SimpleNamespace

import pytest
from hypothesis import HealthCheck, given, seed, settings
from hypothesis import strategies as st
from hypothesis.stateful import RuleBasedStateMachine, invariant, rule

from noesis_brain.governance.commit_reveal import compute_commit_hash
from noesis_brain.governance.state import CommittedBallot, GovernanceState
from noesis_brain.governance.voter import build_commit_action
from noesis_brain.rpc.handler import BrainHandler

SEED = int(os.environ.get("PBT_SEED") or random.SystemRandom().randrange(2**32))
CASES = int(os.environ.get("PBT_CASES") or 1000)
WINDOW = 120  # the ruling (D-VOTE-01)
ME = "did:noesis:sophia"
CHOICES = ["yes", "no", "abstain"]
SEEN: Counter = Counter()  # that whole votes happen


@pytest.fixture(scope="module", autouse=True)
def _print_seed(pytestconfig):
    pytestconfig.get_terminal_writer().line(f"\n[pbt] vote reveal: seed={SEED} cases={CASES}")


def run(coro):
    """Drive a coroutine whose awaits all finish at once."""
    try:
        coro.send(None)
    except StopIteration as done:
        return done.value
    raise AssertionError("the fake Grid never suspends")


class Grid:
    """The Grid's rules for one voter, as ballot-box.ts and engine.ts apply them."""

    def __init__(self):
        self.tick = 0
        self.deadline: dict[str, int] = {}
        self.tallied: set[str] = set()
        self.hash: dict[str, str] = {}
        self.shown: set[str] = set()
        self.readable = True
        self.takes = True
        self.listed: dict[str, str] = {}  # what the last read answered
        self.posts: list[str] = []
        self.while_reading = None

    def status(self, pid):
        return "open" if self.tick <= self.deadline[pid] else "reveal"

    def step(self):
        self.tick += 1
        for pid, dl in self.deadline.items():
            if pid in self.tallied:
                continue
            if self.tick > dl + WINDOW or (self.tick > dl and (pid not in self.hash or pid in self.shown)):
                self.tallied.add(pid)

    async def fetch_proposal_list(self):
        if not self.readable:
            return None
        listed = [{"proposal_id": p, "status": self.status(p)} for p in self.deadline if p not in self.tallied]
        self.listed = {p["proposal_id"]: p["status"] for p in listed}
        if self.while_reading:  # the world moves on before the answer is used
            act, self.while_reading = self.while_reading, None
            act()
        return listed

    async def reveal_ballot(self, state, reservation, current):
        assert current() and state.consume_reveal(reservation)
        pid, choice, nonce = reservation.proposal_id, reservation.ballot.choice, reservation.ballot.nonce
        # P-VOTE-05: revealed only when the Grid said "reveal", and only the ballot it holds.
        assert self.listed.get(pid) == "reveal", f"posted {pid} listed as {self.listed.get(pid)}"
        if pid in self.hash:
            assert compute_commit_hash(choice, nonce, ME) == self.hash[pid], "not the committed ballot"
        self.posts.append(pid)
        if not self.takes:
            return False
        if pid in self.shown and pid not in self.tallied:
            return True  # 409
        if pid in self.tallied or pid not in self.hash or not self.deadline[pid] < self.tick <= self.deadline[pid] + WINDOW:
            return False
        self.shown.add(pid)
        SEEN["revealed by the Brain"] += 1
        return True


class VoteRevealMachine(RuleBasedStateMachine):
    def __init__(self):
        super().__init__()
        self.dir = Path(tempfile.mkdtemp(prefix="vote-"))
        self.grid = Grid()
        self.made: dict[str, str] = {}  # proposal -> the commit hash of the ballot the Brain made
        self.start()

    def start(self):
        """A Brain process: only the ballot file carries over."""
        self.brain = SimpleNamespace(
            _grid_wire_client=self.grid, _governance_state=GovernanceState(self.dir / "ballots.json"),
            memory=None, did=ME, _configured_civic=False,
        )

    def teardown(self):
        shutil.rmtree(self.dir, ignore_errors=True)

    # ── the world ────────────────────────────────────────────────────────────
    def _open(self, ahead):
        pid = f"prop-{len(self.grid.deadline)}"
        self.grid.deadline[pid] = self.grid.tick + ahead
        return pid

    def _vote(self, pid, choice, sent):
        state = self.brain._governance_state
        open_ = pid not in self.grid.tallied and self.grid.status(pid) == "open"
        if not open_ or state.recall(pid) is not None or pid in self.grid.hash:
            return  # the social cycle offers none of these
        action = build_commit_action(pid, choice, ME, state)
        self.made[pid] = action.metadata["commit_hash"]
        if sent:
            self.grid.hash[pid] = self.made[pid]

    @rule(ahead=st.integers(1, 6))
    def open_proposal(self, ahead):
        if len(self.grid.deadline) < 4:
            self._open(ahead)

    @rule(i=st.integers(0, 3), choice=st.sampled_from(CHOICES), sent=st.integers(0, 5))
    def vote(self, i, choice, sent):
        if self.grid.deadline:
            self._vote(list(self.grid.deadline)[i % len(self.grid.deadline)], choice, sent > 0)

    @rule(by=st.one_of(st.integers(1, 4), st.sampled_from([WINDOW - 1, WINDOW, WINDOW + 1])))
    def clock(self, by):
        for _ in range(by):
            self.grid.step()

    @rule()
    def until_ballots_close(self):
        waiting = [dl for p, dl in self.grid.deadline.items() if self.grid.status(p) == "open"]
        if waiting:
            while self.grid.tick <= min(waiting):
                self.grid.step()

    @rule(i=st.integers(0, 3))
    def revealed_at_another_door(self, i):
        for pid in list(self.grid.hash)[i:i + 1]:
            if pid not in self.grid.tallied and self.grid.status(pid) == "reveal":
                if self.grid.tick <= self.grid.deadline[pid] + WINDOW:
                    self.grid.shown.add(pid)

    @rule()
    def restart(self):
        SEEN["restart holding a ballot"] += bool(self.brain._governance_state.all_committed())
        self.start()

    # ── the cycle ────────────────────────────────────────────────────────────
    @rule(readable=st.integers(0, 4), takes=st.integers(0, 3), meanwhile=st.integers(0, 4),
          choice=st.sampled_from(CHOICES))
    def look(self, readable, takes, meanwhile, choice):
        grid = self.grid
        grid.readable, grid.takes = readable > 0, takes > 0
        if meanwhile == 0 and len(grid.deadline) < 4:
            grid.while_reading = lambda: self._vote(self._open(3), choice, True)
            SEEN["voted during a read"] += 1
        held = self.brain._governance_state.all_committed()
        due = [p for p in held if p not in grid.tallied and p in grid.hash and p not in grid.shown
               and grid.deadline[p] < grid.tick <= grid.deadline[p] + WINDOW]
        run(BrainHandler._run_reveal_cycle(self.brain, grid.tick))
        grid.while_reading = None
        # one good look in the window is enough for the ballot to be counted
        if grid.readable and grid.takes:
            assert set(due) <= grid.shown, f"held and due but not revealed: {set(due) - grid.shown}"

    # ── P-VOTE-05 ────────────────────────────────────────────────────────────
    @invariant()
    def a_ballot_still_of_use_is_still_held(self):
        saved = GovernanceState(self.dir / "ballots.json").all_committed()
        assert saved == self.brain._governance_state.all_committed()
        for pid, commit in self.made.items():
            if pid not in self.grid.tallied and pid not in self.grid.shown:
                assert pid in saved, f"{pid} dropped while still of use"
                assert compute_commit_hash(saved[pid].choice, saved[pid].nonce, ME) == commit


VoteRevealMachine.TestCase.settings = settings(
    max_examples=CASES, stateful_step_count=30, deadline=None, database=None,
    suppress_health_check=[HealthCheck.too_slow, HealthCheck.data_too_large, HealthCheck.filter_too_much],
)
test_p_vote_05_the_brain_over_time = seed(SEED)(VoteRevealMachine.TestCase)


def test_p_vote_05_the_run_above_was_not_vacuous():
    print(dict(SEEN))
    assert len(SEEN) == 3 and all(n > CASES / 20 for n in SEEN.values()), dict(SEEN)


# ── the saved file, whatever is in it ────────────────────────────────────────
entry = st.one_of(
    st.fixed_dictionaries({"choice": st.sampled_from(CHOICES), "nonce": st.text(max_size=34)}),
    st.fixed_dictionaries({}, optional={
        "choice": st.one_of(st.sampled_from(CHOICES), st.text(max_size=4), st.none(), st.integers(), st.lists(st.none(), max_size=1)),
        "nonce": st.one_of(st.text(max_size=4), st.none(), st.integers()),
    }),
    st.none(), st.integers(), st.text(max_size=3),
)
contents = st.one_of(
    st.dictionaries(st.text(max_size=6), entry, max_size=4).map(json.dumps),
    st.text(max_size=40),
    st.recursive(st.none() | st.booleans() | st.integers() | st.text(max_size=3),
                 lambda c: st.lists(c, max_size=3), max_leaves=6).map(json.dumps),
)


@seed(SEED)
@settings(max_examples=CASES, deadline=None, database=None)
@given(text=contents)
def test_p_vote_05_any_saved_file_loads_only_whole_ballots(tmp_path_factory, text):
    path = tmp_path_factory.getbasetemp() / "any-ballots.json"
    path.write_text(text, encoding="utf-8")
    try:
        saved = json.loads(text)
    except ValueError:
        saved = None
    want = {
        pid: CommittedBallot(e["choice"], e["nonce"])
        for pid, e in (saved.items() if isinstance(saved, dict) else [])
        if isinstance(e, dict) and e.get("choice") in CHOICES and isinstance(e.get("nonce"), str)
    }
    assert GovernanceState(path).all_committed() == want
