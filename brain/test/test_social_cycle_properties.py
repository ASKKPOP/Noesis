"""Property test for the social cycle as a whole (P-SOCIAL-05/06).

Generated sequences of ticks, slow model answers, proposals leaving their open
phase and Brain restarts, run through the real on_tick and _run_social_cycle with
the ballots in a real file. The same IDs mark verification/tla/SocialCycle.tla and
verification/lean/Verification/SocialCycle.lean; the Rust twin is
brain-rs/server/tests/grid_social_properties.rs.

Seed: set PBT_SEED to repeat a run. Cases per property: PBT_CASES (default 1000).
"""
from __future__ import annotations

import asyncio
import json
import os
import random
import tempfile
from collections import Counter
from pathlib import Path
from unittest.mock import AsyncMock, MagicMock

import pytest
import yaml
from hypothesis import HealthCheck, given, seed, settings
from hypothesis import strategies as st

import noesis_brain.rpc.handler as handler_module
from noesis_brain.governance.commit_reveal import compute_commit_hash
from noesis_brain.governance.state import GovernanceState
from noesis_brain.llm.types import LLMResponse
from noesis_brain.psyche import load_psyche
from noesis_brain.rpc.handler import BrainHandler
from noesis_brain.rpc.types import ActionType
from noesis_brain.telos import TelosManager
from noesis_brain.thymos import ThymosTracker

pytestmark = pytest.mark.usefixtures("stage0_open")

SEED = int(os.environ.get("PBT_SEED") or random.SystemRandom().randrange(2**32))
CASES = int(os.environ.get("PBT_CASES") or 1000)
SELF = "did:noesis:sophia"
PEER = "did:noesis:n1"
_SOPHIA = yaml.safe_load((Path(__file__).parent.parent / "data" / "nous" / "sophia.yaml").read_text())
# 7 is a numeric id: the Grid never issues one, and it must never be committed.
PIDS = ["p", "q", 7]
GIDS = ["g", "h"]
SEEN: Counter = Counter()
# The cycle catches every exception, so a check made inside it is noted here and
# asserted outside.
BROKEN: list[str] = []


def _check(ok: bool, what: str):
    if not ok:
        BROKEN.append(what)


@pytest.fixture(scope="module", autouse=True)
def _print_seed(pytestconfig):
    out = pytestconfig.get_terminal_writer()
    out.line(f"\n[pbt] social cycle: seed={SEED} cases={CASES}")
    yield
    out.line(f"\n[pbt] social cycle reached: {dict(SEEN)}")


ANSWERS = (
    [{"action": "vote", "proposal_id": p, "choice": c} for p in PIDS for c in ("yes", "no", "abstain")]
    + [{"action": "vote", "proposal_id": "p", "choice": "maybe"}, {"action": "vote", "proposal_id": "zz", "choice": "yes"}]
    + [{"action": "join_group", "group_id": g} for g in GIDS]
    + [{"action": "message_peer", "peer_did": PEER, "text": "hello"}, {"action": "none"}]
)
ops = st.one_of(
    st.tuples(st.just("tick"), st.sampled_from([1, 30, 59, 60, 61, 200])),
    st.tuples(st.just("answer"), st.sampled_from(ANSWERS)),
    st.tuples(st.just("answer"), st.just("model down")),
    st.tuples(st.just("reveal"), st.sampled_from(PIDS)),
    st.tuples(st.just("restart"), st.none()),
)


class _Queue(list):
    """The pending actions: a commit may only arrive once its ballot is on disk."""

    def __init__(self, path: Path, added: list):
        super().__init__()
        self.path, self.added = path, added

    def append(self, action):
        if action.action_type == ActionType.VOTE_COMMIT:
            pid = action.metadata["proposal_id"]
            saved = GovernanceState(self.path).recall(pid)
            _check(saved is not None and action.metadata["commit_hash"]
                   == compute_commit_hash(saved.choice, saved.nonce, SELF),
                   "commit queued before its ballot was saved")
        self.added.append(action)
        super().append(action)


class _World:
    def __init__(self, path: Path):
        self.path = path
        self.open = set(PIDS)
        self.tick = 100
        self.waiting: list[asyncio.Future] = []
        self.offered: tuple[list, list] = ([], [])
        self.added: list = []
        self.boot()

    def boot(self):
        """A Brain from nothing but the ballot file."""
        h = BrainHandler(
            psyche=load_psyche(data=_SOPHIA),
            thymos=ThymosTracker.from_yaml(_SOPHIA.get("thymos", {})),
            telos=TelosManager.from_yaml(_SOPHIA.get("telos", {})),
            llm=AsyncMock(), did=SELF,
        )
        h.memory = MagicMock(recent=MagicMock(return_value=[]))
        h._skill_store = h._lore_store = None
        h._governance_state = GovernanceState(self.path)
        h._pending_actions = _Queue(self.path, self.added)
        h._mind_awake = AsyncMock(return_value=True)
        for name in [n for n in dir(h) if n.startswith("_should_run_") and n != "_should_run_social_cycle"]:
            setattr(h, name, lambda tick: False)
        h.llm.generate = self.generate

        async def proposals():
            return [{"proposal_id": p, "status": "open" if p in self.open else "reveal",
                     "deadline_tick": 10**9, "body_text": str(p)} for p in PIDS]

        h._grid_wire_client = MagicMock(
            fetch_open_proposals=proposals,
            fetch_relationships=AsyncMock(return_value=[{"counterparty_did": PEER, "warmth_bucket": "hot"}]),
            fetch_groups_list=AsyncMock(return_value=[{"group_id": g, "display_name": g} for g in GIDS]),
        )
        self.h = h
        self.joined: set = set()

    async def generate(self, prompt, options):
        _check(not self.waiting, "P-SOCIAL-05: a second social cycle while one runs")
        answer = asyncio.get_running_loop().create_future()
        self.waiting.append(answer)
        return LLMResponse(text=await answer, model="m", provider="mock", usage={})


async def _settle():
    for _ in range(20):
        await asyncio.sleep(0)


async def _run(steps, path: Path):
    world = _World(path)
    real_prompt = handler_module.build_social_prompt

    def spy(peers, skills, open_props, groups):
        held = set(world.h._governance_state.all_committed())
        offered = [p["proposal_id"] for p in open_props]
        _check(not held & {str(p) for p in offered}, "P-SOCIAL-06: a held proposal was offered")
        _check(set(offered) == {p for p in world.open if str(p) not in held}, "an open proposal was not offered")
        _check({g["group_id"] for g in groups} == set(GIDS) - world.joined, "P-SOCIAL-05: wrong Groups offered")
        world.offered = (offered, [g["group_id"] for g in groups])
        return real_prompt(peers, skills, open_props, groups)

    handler_module.build_social_prompt = spy
    BROKEN.clear()
    try:
        for op, arg in steps:
            h = world.h
            if op == "tick":
                world.tick += arg
                due = world.tick - h._last_social_tick >= h._SOCIAL_COOLDOWN_TICKS
                if world.waiting and due:
                    SEEN["held_ticks"] += 1
                await h.on_tick({"tick": world.tick})
                await _settle()
                assert len(world.waiting) <= 1
                assert h._social_inflight == bool(world.waiting)
            elif op == "answer" and world.waiting:
                held_before = h._governance_state.all_committed()
                count = len(world.added)
                future = world.waiting.pop()
                if arg == "model down":
                    future.set_exception(RuntimeError("model down"))
                else:
                    future.set_result(json.dumps(arg))
                await _settle()
                new = world.added[count:]
                assert len(new) <= 1, "P-SOCIAL-05: more than one act in one cycle"
                assert h._social_inflight is False
                offered_props, offered_groups = world.offered
                held_after = h._governance_state.all_committed()
                for action in new:
                    if action.action_type == ActionType.VOTE_COMMIT:
                        pid = action.metadata["proposal_id"]
                        assert isinstance(pid, str) and pid in offered_props
                        assert pid not in held_before, "P-SOCIAL-06: second commit for a held ballot"
                        SEEN["commits"] += 1
                    elif action.action_type == ActionType.JOIN_GROUP:
                        gid = action.metadata["group_id"]
                        assert gid in offered_groups and gid not in world.joined
                        world.joined.add(gid)
                        SEEN["joins"] += 1
                    else:
                        SEEN["messages"] += 1
                # No ballot changes or appears without its commit.
                committed = {a.metadata["proposal_id"] for a in new if a.action_type == ActionType.VOTE_COMMIT}
                assert set(held_after) == set(held_before) | committed
                assert all(held_after[p] == held_before[p] for p in held_before)
            elif op == "reveal":
                # The proposal leaves its open phase; the reveal cycle may then drop the ballot.
                world.open.discard(arg)
                h._governance_state.forget(str(arg))
            elif op == "restart":
                if h._governance_state.all_committed():
                    SEEN["restarts_with_ballots"] += 1
                for future in world.waiting:
                    future.cancel()
                world.waiting.clear()
                await _settle()
                before = h._governance_state.all_committed()
                world.boot()
                assert world.h._governance_state.all_committed() == before
            assert not BROKEN, BROKEN
    finally:
        handler_module.build_social_prompt = real_prompt
        for future in world.waiting:
            future.cancel()
        await _settle()


@seed(SEED)
@settings(max_examples=CASES, deadline=None, database=None, suppress_health_check=[HealthCheck.too_slow])
@given(steps=st.lists(ops, max_size=24))
def test_p_social_05_06_one_cycle_one_act_one_commit_a_ballot(steps):
    """P-SOCIAL-05/06: one cycle at a time with one act at most and a Group asked
    once while the Brain runs; a commit only for an offered proposal, its ballot
    saved first, and no second commit while the ballot is held."""
    with tempfile.TemporaryDirectory() as folder:
        asyncio.run(_run(steps, Path(folder) / "ballots.json"))
