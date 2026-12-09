"""Property test for the economic cycle: P-ECON-01, P-ECON-02, P-ECON-03, P-ECON-04, P-ECON-05, P-ECON-06, P-ECON-07, P-ECON-08, P-ECON-09.

Generated sequences of ticks, changes at the Grid (balance, due, notices, debts), slow model
answers, refused payments, build jobs (notices naming a parcel), the Nous's own contracts (its
live job, or none, or unreadable), whether the Grid's tools can be had, and Grid restarts, run through the real on_tick and
_run_economic_cycle. What may be sent is worked out here, apart from the Brain, from what the
Grid listed when the model was asked. The same IDs mark verification/tla/EconomicCycle.tla and
verification/lean/Verification/EconomicCycle.lean; the Rust twins are
brain-rs/server/tests/grid_economic_properties.rs and brain-rs/tests/economic_properties.rs.

Seed: set PBT_SEED to repeat a run. Cases per property: PBT_CASES (default 1000).
"""
from __future__ import annotations

import asyncio
import json
import logging
import os
import random
from collections import Counter
from pathlib import Path
from unittest.mock import AsyncMock, MagicMock

import pytest
import yaml
from hypothesis import HealthCheck, given, seed, settings
from hypothesis import strategies as st

from noesis_brain.llm.types import LLMResponse
from noesis_brain.psyche import load_psyche
from noesis_brain.rpc.handler import BrainHandler
from noesis_brain.rpc.types import ActionType
from noesis_brain.telos import TelosManager
from noesis_brain.thymos import ThymosTracker

SEED = int(os.environ.get("PBT_SEED") or random.SystemRandom().randrange(2**32))
CASES = int(os.environ.get("PBT_CASES") or 1000)
_SOPHIA = yaml.safe_load((Path(__file__).parent.parent / "data" / "nous" / "sophia.yaml").read_text())
NOTICES = ["n0", "n1", "n2", "n3", "n4"]
DEBTS = ["i0", "i1", "i2"]
HUGE = 10**24  # wei beyond 64 bits
AMOUNTS = [0, 1, 100, 1000, HUGE]
RETRY = 500
ABSENT = object()  # a notice with no parcel_id key
# what a notice's parcel_id may be: absent or null is a request for proposals, anything else a build job
PARCELS = [ABSENT, None, "genesis:infrastructure:0001", "", 0]
JOBS_OFFERED = 3
# its own contracts: None when they cannot be read, else (status, parcel_id) per contract
MINE = [None, (), (("active", "p1"),), (("built", "p1"),), (("settled", "p1"), ("fired", "p2")), (("active", None),),
        (("settled", "p1"), ("active", "p2"))]
SEEN: Counter = Counter()


@pytest.fixture(scope="module", autouse=True)
def _print_seed(pytestconfig):
    out = pytestconfig.get_terminal_writer()
    out.line(f"\n[pbt] economic cycle: seed={SEED} cases={CASES}")
    yield
    out.line(f"\n[pbt] economic cycle reached: {dict(SEEN)}")


amounts = st.sampled_from(AMOUNTS)
prices = st.one_of(amounts.map(str), st.sampled_from(["-1", "1.5", "", "１", "²", "01"]), st.just(100))
said = st.one_of(
    st.tuples(st.just("pay_due"), st.sampled_from(["wei", "labor", "gold"])),
    st.tuples(st.just("pay_iou"), st.sampled_from(DEBTS + ["zz"])),
    st.tuples(st.just("bid_rfp"), st.sampled_from(NOTICES + ["zz"]), prices),
    st.tuples(st.just("take_job"), st.sampled_from(NOTICES + ["zz"])),
    st.tuples(st.just("none")),
    # replies the cycle cannot read (P-ECON-07): no JSON object with a known action
    st.tuples(st.just("garbage"), st.sampled_from(["no idea", "", "  \n ", '{"action": "build", "notice_id": "n2"}',
                                                    '{"action": "pay_due", "method": "labor"', "[1, 2]", '{"method": "wei"}'])),
    st.tuples(st.just("model down")),
)
# answers that usually name something listed, so payments and bids really happen
likely = st.one_of(
    st.sampled_from([("pay_due", "labor"), ("pay_due", "wei"), ("pay_iou", "i0"), ("pay_iou", "i1")]),
    st.tuples(st.just("bid_rfp"), st.sampled_from(NOTICES), st.sampled_from(["1", "100", "1000"])),
    st.tuples(st.just("take_job"), st.sampled_from(NOTICES)),
)
answers = st.one_of(likely, said)
cycle = st.tuples(st.just("cycle"), st.sampled_from([50, 50, 60, 500]), answers, st.booleans())
ops = st.one_of(
    cycle,
    cycle,
    cycle,
    st.tuples(st.just("tick"), st.sampled_from([1, 49, 50, 51, 200, 500])),
    st.tuples(st.just("answer"), answers, st.booleans()),
    st.tuples(st.just("nothing listed")),
    st.tuples(st.just("balance"), amounts),
    st.tuples(st.just("due"), st.one_of(st.none(), st.tuples(st.sampled_from(["assessed", "paid"]), amounts))),
    st.tuples(st.just("notice"), st.sampled_from(NOTICES), st.one_of(st.none(), amounts), st.sampled_from(PARCELS)),
    st.tuples(st.just("debt"), st.sampled_from(DEBTS), st.one_of(st.none(), amounts)),
    st.tuples(st.just("mine"), st.sampled_from(MINE)),
    st.tuples(st.just("tools"), st.booleans()),
    st.tuples(st.just("grid restart")),
)


class _World:
    def __init__(self):
        self.balance = 1000
        self.due = ("assessed", 100)
        self.notices = {"n0": 100, "n1": 1000, "n2": 300, "n3": 200, "n4": 200}
        self.parcels: dict = {"n2": "genesis:infrastructure:0001", "n3": "p3", "n4": "p4"}  # notice -> its parcel_id, when the key is there
        self.debts = {"i0": 100, "i1": 1000}
        self.mine = ()
        self.tools = True
        self.worked: list = []  # the goals the work step set out for (P-ECON-09)
        self.prompts: list[str] = []
        self.tick = 100
        self.waiting: list[asyncio.Future] = []
        self.snapshot = None
        self.asked = 0
        self.cycles = 0
        self.posts: list = []
        self.post_ok = True
        # what the Brain has to remember, worked out here
        self.bid: set = set()
        self.refused: dict = {}
        h = BrainHandler(
            psyche=load_psyche(data=_SOPHIA),
            thymos=ThymosTracker.from_yaml(_SOPHIA.get("thymos", {})),
            telos=TelosManager.from_yaml(_SOPHIA.get("telos", {})),
            llm=AsyncMock(), did="did:noesis:sophia",
        )
        h.memory = MagicMock(recent=MagicMock(return_value=[]))
        h._skill_store = h._lore_store = None
        h._mind_awake = AsyncMock(return_value=True)
        for name in [n for n in dir(h) if n.startswith("_should_run_") and n != "_should_run_economic_cycle"]:
            setattr(h, name, lambda tick: False)
        h.llm.generate = self.generate
        h._chat_grid_tools = self.grid_tools
        h._use_grid = self.use_grid
        h._grid_wire_client = MagicMock(
            fetch_dues=self.dues, fetch_open_rfps=self.rfps, fetch_ious=self.ious, fetch_account=self.account,
            fetch_my_contracts=self.contracts,
            fetch_grids=AsyncMock(return_value=[]), fetch_grid_recommendations=AsyncMock(return_value=[]),
            fetch_parcels=AsyncMock(return_value=[]), fetch_objects=AsyncMock(return_value=[]),
            post_economic_action=self.post,
        )
        self.h = h

    async def dues(self):
        self.cycles += 1
        return [] if self.due is None else [{"due_id": "d", "status": self.due[0], "amount_wei": str(self.due[1])}]

    async def rfps(self):
        return [{"notice_id": n, "status": "open", "budget_wei": str(b),
                 **({"parcel_id": self.parcels[n]} if n in self.parcels else {})}
                for n, b in sorted(self.notices.items())]

    async def contracts(self):
        if self.mine is None:
            return None
        return [{"contract_id": f"c{i}", "title": f"Hall {i}", "status": st_, "parcel_id": parcel}
                for i, (st_, parcel) in enumerate(self.mine)]

    async def grid_tools(self):
        return "grid tools" if self.tools else None

    async def use_grid(self, tick, grid_tools, system_prompt, goal, note):
        assert grid_tools == "grid tools"
        self.worked.append(goal)

    def held(self):
        """The active build job the work step is for, or None (P-ECON-09)."""
        return next((f"c{i}" for i, (st_, parcel) in enumerate(self.mine or ()) if st_ == "active" and parcel is not None), None)

    async def ious(self):
        return {"i_owe": [{"iou_id": i, "amount_wei": a} for i, a in sorted(self.debts.items())]}

    async def account(self):
        return {"balance_wei": str(self.balance)}

    async def post(self, action):
        self.posts.append(action)
        return self.post_ok

    async def generate(self, prompt, options):
        self.asked += 1
        self.prompts.append(prompt)
        answer = asyncio.get_running_loop().create_future()
        self.waiting.append(answer)
        text = await answer
        return LLMResponse(text=text, model="m", provider="mock", usage={})

    def look(self, tick):
        """What a cycle starting at ``tick`` may offer, from what the Grid lists now."""
        due = self.due[1] if self.due and self.due[0] == "assessed" else None
        self.bid &= set(self.notices)
        jobs = {n for n in self.notices if self.parcels.get(n) is not None}
        notices = {n: b for n, b in self.notices.items() if n not in self.bid and n not in jobs}
        live = self.mine is None or any(st_ in ("active", "built") for st_, _ in self.mine)
        takeable = [] if live else [n for n in sorted(jobs) if n not in self.bid][:JOBS_OFFERED]
        if due is None and not notices and not takeable and not self.debts:
            return None
        payable = {i: a for i, a in self.debts.items() if 0 < a <= self.balance}
        self.refused = {i: t for i, t in self.refused.items() if i in payable and 0 <= tick - t < RETRY}
        debts = {i: a for i, a in payable.items() if i not in self.refused}
        if due is None and not notices and not takeable and not debts:
            return None
        return {"tick": tick, "due": due, "balance": self.balance, "notices": notices, "debts": debts, "jobs": jobs,
                "takeable": takeable}


def _expected(said, snap):
    """The one thing the Brain may send for this answer, or nothing."""
    if said[0] == "pay_due":
        due, method = snap["due"], said[1]
        if due is not None and (method == "labor" or (method == "wei" and snap["balance"] >= due)):
            return (ActionType.PAY_DUE, {"due_id": "d", "method": method})
    if said[0] == "pay_iou" and said[1] in snap["debts"]:
        return (ActionType.PAY_IOU, {"iou_id": said[1]})
    if said[0] == "take_job" and said[1] in snap["takeable"]:
        return (ActionType.TAKE_JOB, {"notice_id": said[1]})
    if said[0] == "bid_rfp":
        notice, price = said[1], said[2]
        if (notice in snap["notices"] and isinstance(price, str) and price and set(price) <= set("0123456789")
                and int(price) <= snap["notices"][notice]):
            return (ActionType.BID_RFP,
                    {"notice_id": notice, "price_wei": price, "artifact_spec": "Build per the RFP specification."})
    return None


def _text(said):
    if said[0] == "pay_due":
        return json.dumps({"action": "pay_due", "method": said[1]})
    if said[0] == "pay_iou":
        return json.dumps({"action": "pay_iou", "iou_id": said[1]})
    if said[0] == "bid_rfp":
        return json.dumps({"action": "bid_rfp", "notice_id": said[1], "price_wei": said[2]})
    if said[0] == "take_job":
        return json.dumps({"action": "take_job", "notice_id": said[1]})
    if said[0] == "garbage":
        return said[1]
    return json.dumps({"action": "none"}) if said[0] == "none" else "no idea"


async def _settle():
    for _ in range(30):
        await asyncio.sleep(0)


class _Lines(logging.Handler):
    def __init__(self):
        super().__init__()
        self.lines: list[str] = []

    def emit(self, record):
        self.lines.append(record.getMessage())


async def _run(steps):
    world = _World()
    h = world.h
    lines = _Lines()
    logger = logging.getLogger("noesis_brain.rpc.handler")
    logger.addHandler(lines)
    logger.setLevel(logging.INFO)
    try:
        flat = []
        for step in steps:  # a "cycle" is a tick and then its answer
            flat += [("tick", step[1]), ("answer", step[2], step[3])] if step[0] == "cycle" else [step]
        for step in flat:
            op = step[0]
            if op == "tick":
                world.tick += step[1]
                busy = bool(world.waiting)
                due = world.tick - h._last_econ_tick >= h._ECON_COOLDOWN_TICKS
                cycles, asked, worked = world.cycles, world.asked, len(world.worked)
                held = world.held() if due and not busy and world.tools else None
                snap = None if busy or not due else world.look(world.tick)
                await h.on_tick({"tick": world.tick})
                await _settle()
                assert world.cycles - cycles == int(due and not busy), "P-ECON-04: cycles started"
                assert world.asked - asked == int(snap is not None), "P-ECON-01: the model was asked wrongly"
                # P-ECON-09: an active build job is worked on, once, in a cycle that runs; else never
                assert world.worked[worked:] == ([] if held is None else [h._job_goal({"title": f"Hall {held[1:]}", "contract_id": held})]), \
                    "P-ECON-09: the work step"
                SEEN["worked_on_job"] += int(held is not None)
                if snap is not None:
                    world.snapshot = snap
                    # P-ECON-08: the jobs put to the model are exactly the takeable ones, at most three
                    offered = [line.split(":")[0][len("  - job "):] for line in world.prompts[-1].splitlines() if line.startswith("  - job ")]
                    assert offered == snap["takeable"], "P-ECON-08: the jobs offered"
                    SEEN["jobs_offered"] += int(bool(offered))
                SEEN["held_ticks"] += int(busy and due)
                SEEN["quiet_cycles"] += int(due and not busy and snap is None)
                assert h._econ_inflight == bool(world.waiting)
                assert len(world.waiting) <= 1
            elif op == "answer" and world.waiting:
                answer_said, ok = step[1], step[2]
                snap, world.post_ok = world.snapshot, ok
                count = len(world.posts)
                logged, remembered = len(lines.lines), h.memory.record_event.call_count
                future = world.waiting.pop()
                if answer_said[0] == "model down":
                    future.set_exception(RuntimeError("model down"))
                else:
                    future.set_result(_text(answer_said))
                await _settle()
                assert h._econ_inflight is False
                new = world.posts[count:]
                assert len(new) <= 1, "P-ECON-04: more than one payment in a cycle"
                dropped = [x for x in lines.lines[logged:] if x.startswith("[Brain] economic reply not understood")]
                if answer_said[0] == "garbage":
                    assert dropped == [BrainHandler._dropped_reply_line(answer_said[1])], "P-ECON-07: the line"
                    assert not new and h.memory.record_event.call_count == remembered, "P-ECON-07: sent or kept"
                    SEEN["dropped_logged"] += 1
                else:
                    assert dropped == [], "P-ECON-07: a line for a reply that was read"
                want = _expected(answer_said, snap)
                got = (new[0].action_type, new[0].metadata) if new else None
                if new and got[0] == ActionType.BID_RFP:
                    assert got[1]["notice_id"] not in snap["jobs"], "P-ECON-06: a bid on a build job"
                if answer_said[0] == "bid_rfp" and answer_said[1] in snap["jobs"]:
                    SEEN["bid_on_job_dropped"] += 1
                assert got == want, f"P-ECON-02/03: {answer_said} over {snap}"
                if want is None:
                    continue
                SEEN[want[0].value + ("" if ok else "_refused")] += 1
                if want[0] == ActionType.PAY_IOU:
                    iou = want[1]["iou_id"]
                    assert iou not in world.refused, "P-ECON-05: a refused debt paid again too soon"
                    if not ok:
                        world.refused[iou] = snap["tick"]
                if want[0] == ActionType.BID_RFP and ok:
                    world.bid.add(want[1]["notice_id"])
                if want[0] == ActionType.TAKE_JOB:  # taken or refused, it is not put again
                    world.bid.add(want[1]["notice_id"])
            elif op == "nothing listed":
                world.due, world.notices, world.debts = None, {}, {}
            elif op == "balance":
                world.balance = step[1]
            elif op == "due":
                world.due = step[1]
            elif op in ("notice", "debt"):
                table = world.notices if op == "notice" else world.debts
                if step[2] is None:
                    table.pop(step[1], None)
                else:
                    table[step[1]] = step[2]
                if op == "notice":
                    world.parcels.pop(step[1], None)
                    if step[3] is not ABSENT:
                        world.parcels[step[1]] = step[3]
            elif op == "mine":
                world.mine = step[1]
            elif op == "tools":
                world.tools = step[1]
            elif op == "grid restart":
                world.tick = 0
                h.reset_tick_markers()
                SEEN["restarts"] += 1
    finally:
        logger.removeHandler(lines)
        for future in world.waiting:
            future.cancel()
        await _settle()


@seed(SEED)
@settings(max_examples=CASES, deadline=None, database=None, suppress_health_check=[HealthCheck.too_slow])
@given(steps=st.lists(ops, min_size=8, max_size=24))
def test_p_econ_01_to_09_one_cycle_that_sends_only_what_was_offered(steps):
    """P-ECON-01..06, 08, 09: the model is asked only with something to decide; what is sent is
    exactly what the offer allows; one cycle and one send at a time; a refused debt waits; a build
    job is never bid on; it is offered for taking only while the Nous holds no live job, at most
    three, never one already tried; an active build job is worked on once a cycle."""
    asyncio.run(_run(steps))


@seed(SEED)
@settings(max_examples=CASES, deadline=None, database=None)
@given(reply=st.one_of(st.text(), st.text(alphabet=" \t\n\r\x1c\x85\u3000ab{}\"\\", max_size=600)))
def test_p_econ_07_the_line_is_one_line_with_the_reply(reply):
    """P-ECON-07: the log line is one line holding at most 300 characters of the reply, spacing collapsed."""
    line = BrainHandler._dropped_reply_line(reply)
    prefix = "[Brain] economic reply not understood, nothing sent: "
    assert line.startswith(prefix) and "\n" not in line and "\r" not in line
    shown = json.loads(line[len(prefix):])
    assert shown == " ".join(reply.split())[:300]
