"""Property test for the property cycle: P-PROPERTY-04, P-PROPERTY-05, P-PROPERTY-06.

Generated sequences of ticks, changes at the Grid (the land, the balance, what is built, how full a
house is), slow model answers, writes the Grid takes, refuses or does not answer, a Nous that has
the cycle switched off, and Grid restarts, run through the real on_tick and _run_property_cycle.
What may be sent is worked out here, apart from the Brain, from what the Grid listed when the
model was asked. The same IDs mark verification/tla/PropertyCycle.tla and
verification/lean/Verification/PropertyCycle.lean; the Rust twin is
brain-rs/server/tests/grid_property_properties.rs.

P-PROPERTY-04: one cycle at a time, a hundred ticks apart, and a cycle sends at most one write, and only one it
  was offered.
P-PROPERTY-05: what the Nous remembers of a write is what the Grid said: done when it took it, a lesson when
  it refused, "no answer, may or may not have happened" when none came; never refused for a lost answer.
P-PROPERTY-06: with the cycle switched off nothing starts, and the model is never asked.

Seed: set PBT_SEED to repeat a run. Cases per property: PBT_CASES (default 1000).
"""
from __future__ import annotations

import asyncio
import json
import os
import random
import re
from collections import Counter
from pathlib import Path
from unittest.mock import AsyncMock, MagicMock

import pytest
import yaml
from hypothesis import HealthCheck, given, seed, settings
from hypothesis import strategies as st

from noesis_brain.llm.types import LLMResponse
from noesis_brain.property_logic import civic_did_hash
from noesis_brain.psyche import load_psyche
from noesis_brain.rpc.handler import BrainHandler
from noesis_brain.rpc.types import ActionType
from noesis_brain.telos import TelosManager
from noesis_brain.thymos import ThymosTracker

pytestmark = pytest.mark.usefixtures("stage0_open")

SEED = int(os.environ.get("PBT_SEED") or random.SystemRandom().randrange(2**32))
CASES = int(os.environ.get("PBT_CASES") or 1000)
_SOPHIA = yaml.safe_load((Path(__file__).parent.parent / "data" / "nous" / "sophia.yaml").read_text())
CIVIC = "did:civic:genesis:0001"
MINE = civic_did_hash(CIVIC)
EVERY = 100
SEEN: Counter = Counter()

#: id → (zone, price): what is for sale. Price plus a tenth of it must fit the balance.
FOR_SALE = {"p0": ("residential", 400), "p1": ("business", 900), "p2": ("shopping", 10**24), "p3": ("civic", 10)}
BALANCES = [0, 439, 440, 989, 990, 5000, 10**25]
TYPES = {"residential": ["home", "venue"], "business": ["shop", "workshop", "venue"]}
KINDS_HOME = ["bed", "closet", "shelf", "kitchen", "bathroom", "decor", "work_desk", "sim_board", "meeting_table",
              "game_table", "task_board", "skill_terminal", "shop_counter"]
KINDS_SHOP = KINDS_HOME[6:]


@pytest.fixture(scope="module", autouse=True)
def _print_seed(pytestconfig):
    out = pytestconfig.get_terminal_writer()
    out.line(f"\n[pbt] property cycle: seed={SEED} cases={CASES}")
    yield
    out.line(f"\n[pbt] property cycle reached: {dict(SEEN)}")


said = st.one_of(
    st.tuples(st.just("buy_parcel"), st.sampled_from(list(FOR_SALE) + ["zz", 7])),
    st.tuples(st.just("build"), st.sampled_from(["home", "shop", "venue", "castle"]),
              st.sampled_from(["Nest", " Stall ", "", "x" * 41, 5]), st.sampled_from(["open", "private", "public"])),
    st.tuples(st.just("furnish"), st.sampled_from(["main", "Main", "a" * 25, "back_1"]),
              st.sampled_from(KINDS_HOME + ["teleporter"])),
    st.tuples(st.just("none")),
    st.tuples(st.just("garbage")),
    st.tuples(st.just("model down")),
)
likely = st.one_of(
    st.tuples(st.just("buy_parcel"), st.sampled_from(["p0", "p1"])),
    st.tuples(st.just("build"), st.sampled_from(["home", "shop"]), st.just("Nest"), st.just("open")),
    st.tuples(st.just("furnish"), st.just("main"), st.sampled_from(["bed", "work_desk"])),
)
answers = st.one_of(likely, said)
outcomes = st.sampled_from(["taken", "refused", "lost"])
lands = st.sampled_from(["market", "market", "bare", "built_home", "built_shop", "full", "none"])
cycle = st.tuples(st.just("cycle"), st.sampled_from([100, 100, 101, 250]), answers, outcomes, lands)
ops = st.one_of(
    cycle, cycle, cycle, cycle, cycle,
    st.tuples(st.just("tick"), st.sampled_from([1, 99, 100, 101, 300])),
    st.tuples(st.just("answer"), answers, outcomes),
    st.tuples(st.just("balance"), st.sampled_from(BALANCES)),
    st.tuples(st.just("land"), st.sampled_from(["market", "bare", "built_home", "built_shop", "full", "none"])),
    st.tuples(st.just("switch"), st.sampled_from([True, True, True, False])),
    st.tuples(st.just("grid restart")).filter(lambda _: True),
)


class _World:
    def __init__(self):
        self.balance = 5000
        self.land = "market"
        self.tick = 1000
        self.waiting: list[asyncio.Future] = []
        self.snapshot = None
        self.asked = 0
        self.looks = 0
        self.writes: list = []
        self.outcome = "taken"
        h = BrainHandler(
            psyche=load_psyche(data=_SOPHIA),
            thymos=ThymosTracker.from_yaml(_SOPHIA.get("thymos", {})),
            telos=TelosManager.from_yaml(_SOPHIA.get("telos", {})),
            llm=AsyncMock(), did="did:noesis:sophia",
        )
        h.memory = MagicMock(recent=MagicMock(return_value=[]))
        h._skill_store = h._lore_store = None
        h._mind_awake = AsyncMock(return_value=True)
        h._property_cycle_enabled = True
        for name in [n for n in dir(h) if n.startswith("_should_run_") and n != "_should_run_property_cycle"]:
            setattr(h, name, lambda tick: False)
        h.llm.generate = self.generate
        h._grid_wire_client = MagicMock(
            civic_did=CIVIC, fetch_parcels=self.parcels, fetch_account=self.account, fetch_interior=self.interior,
            fetch_ious=AsyncMock(return_value={"i_owe": []}), fetch_objects=AsyncMock(return_value=[]),
            post_civic_land_action=self.write,
        )
        self.h = h

    def rows(self):
        mine = {"id": "m0", "zone": "business" if self.land.endswith("shop") or self.land == "bare" else "residential",
                "status": "owned", "owner_civic_did_hash": MINE}
        if self.land == "market":
            return [{"id": i, "zone": z, "status": "available", "price_wei": p} for i, (z, p) in FOR_SALE.items()]
        if self.land == "none":
            return []
        if self.land == "bare":
            return [mine]
        mine["structure"] = {"type": "shop" if self.land == "built_shop" else "home"}
        return [mine]

    async def parcels(self):
        self.looks += 1
        return self.rows()

    async def account(self):
        return {"balance_wei": str(self.balance)}

    async def interior(self, parcel_id):
        n = 12 if self.land == "full" else 1
        return {"areas": [{"name": "main", "objects": [{"kind": "bed"}] * n}]}

    async def write(self, action, parcel_id):
        self.writes.append((action.action_type, dict(action.metadata), parcel_id))
        return {"taken": (True, None), "refused": (False, "zone_mismatch"), "lost": (False, "transport_error")}[self.outcome]

    async def generate(self, prompt, options):
        self.asked += 1
        answer = asyncio.get_running_loop().create_future()
        self.waiting.append(answer)
        text = await answer
        return LLMResponse(text=text, model="m", provider="mock", usage={})

    def look(self, tick):
        """The stage a cycle starting at ``tick`` is in, from what the Grid lists now; None: nothing to ask."""
        land = "built_home" if self.land == "full" else self.land
        if land == "market":
            offered = {i: p for i, (z, p) in FOR_SALE.items() if z != "civic" and p + p * 1000 // 10000 <= self.balance}
            return {"stage": "land", "offered": offered} if offered else None
        if land == "none":
            return None
        if land == "bare":
            return {"stage": "build", "types": TYPES["business"]}
        if self.land == "full":
            return None
        return {"stage": "furnish", "kinds": KINDS_SHOP if land == "built_shop" else KINDS_HOME}


def _expected(said, snap):
    """The one write the Brain may send for this answer, or nothing."""
    if snap["stage"] == "land" and said[0] == "buy_parcel" and said[1] in snap["offered"]:
        return (ActionType.BUY_PARCEL, {"parcel": said[1], "zone": FOR_SALE[said[1]][0], "max_price": FOR_SALE[said[1]][1]}, said[1])
    if snap["stage"] == "build" and said[0] == "build":
        _, kind, name, visibility = said
        if kind in snap["types"] and visibility in ("open", "private") and isinstance(name, str) and 1 <= len(name.strip()) <= 40:
            return (ActionType.BUILD, {"parcel": "m0", "type": kind, "name": name.strip(), "visibility": visibility}, "m0")
    if snap["stage"] == "furnish" and said[0] == "furnish":
        _, area, kind = said
        if kind in snap["kinds"] and re.fullmatch(r"[a-z0-9_]{1,24}", area):
            return (ActionType.EXTEND_INTERIOR, {"area": area, "kind": kind}, "m0")
    return None


def _text(said):
    if said[0] == "buy_parcel":
        return json.dumps({"action": "buy_parcel", "parcel": said[1]})
    if said[0] == "build":
        return json.dumps({"action": "build", "type": said[1], "name": said[2], "visibility": said[3]})
    if said[0] == "furnish":
        return json.dumps({"action": "furnish", "area": said[1], "kind": said[2]})
    return json.dumps({"action": "none"}) if said[0] == "none" else "no idea"


def _memories(h):
    return [c.kwargs["content"] for c in h.memory.record_event.call_args_list]


async def _settle():
    for _ in range(40):
        await asyncio.sleep(0)


async def _run(steps):
    world = _World()
    h = world.h
    started = -10_000  # the tick of the last cycle that started, worked out here
    try:
        flat = []
        for step in steps:  # a "cycle" is a tick and then its answer
            flat += [("land", step[4]), ("tick", step[1]), ("answer", step[2], step[3])] if step[0] == "cycle" else [step]
        for step in flat:
            op = step[0]
            if op == "tick":
                world.tick += step[1]
                busy = bool(world.waiting)
                on = h._property_cycle_enabled
                due = on and not busy and (world.tick < started or world.tick - started >= EVERY)
                looks, asked = world.looks, world.asked
                snap = world.look(world.tick) if due else None
                await h.on_tick({"tick": world.tick})
                await _settle()
                # the cycle's own read of the land is one more than the ambient sight's, which is not counted here
                assert (world.asked - asked) == int(snap is not None), "P-PROPERTY-04/06: the model was asked wrongly"
                if due:
                    started = world.tick
                    assert h._last_property_tick == world.tick
                else:
                    assert world.asked == asked, "P-PROPERTY-04/06: the model was asked outside a cycle"
                if snap is not None:
                    world.snapshot = snap
                SEEN["held_ticks"] += int(busy and on and (world.tick - started >= EVERY))
                SEEN["quiet_cycles"] += int(due and snap is None)
                SEEN["switched_off_ticks"] += int(not on)
                assert h._property_inflight == bool(world.waiting)
                assert len(world.waiting) <= 1
            elif op == "answer" and world.waiting:
                answer_said, outcome = step[1], step[2]
                snap, world.outcome = world.snapshot, outcome
                count, before, failed = len(world.writes), len(_memories(h)), h._failed_since_reflection
                future = world.waiting.pop()
                if answer_said[0] == "model down":
                    future.set_exception(RuntimeError("model down"))
                else:
                    future.set_result(_text(answer_said))
                await _settle()
                assert h._property_inflight is False
                new = world.writes[count:]
                assert len(new) <= 1, "P-PROPERTY-04: more than one write in a cycle"
                want = _expected(answer_said, snap)
                got = (new[0][0], new[0][1], new[0][2]) if new else None
                assert got == want, f"P-PROPERTY-04: {answer_said} over {snap}"
                told = _memories(h)[before:]
                if want is None:
                    assert len(told) <= 1
                    SEEN["nothing_sent"] += 1
                    continue
                assert len(told) == 1, "P-PROPERTY-05: a write must be remembered once"
                if outcome == "taken":
                    assert re.match(r"(Bought parcel|Built a|Placed a) ", told[0]) and "refused" not in told[0]
                    assert h._failed_since_reflection == failed
                elif outcome == "refused":
                    assert told[0].startswith("Lesson: my ") and "was refused by the Grid (zone_mismatch)" in told[0], told[0]
                    assert h._failed_since_reflection == failed + 1
                else:
                    assert "got no answer from the Grid — it may or may not have happened" in told[0], told[0]
                    assert "refused" not in told[0], "P-PROPERTY-05: a lost answer is not a refusal"
                    assert h._failed_since_reflection == failed + 1
                SEEN[want[0].value + "_" + outcome] += 1
            elif op == "balance":
                world.balance = step[1]
            elif op == "land":
                world.land = step[1]
            elif op == "switch":
                h._property_cycle_enabled = step[1]
            elif op == "grid restart":
                world.tick = 0
                started = -10_000
                h.reset_tick_markers()
                SEEN["restarts"] += 1
    finally:
        for future in world.waiting:
            future.cancel()
        await _settle()


@seed(SEED)
@settings(max_examples=CASES, deadline=None, database=None, suppress_health_check=[HealthCheck.too_slow])
@given(steps=st.lists(ops, min_size=8, max_size=24))
def test_p_property_04_to_06_one_cycle_that_sends_only_what_was_offered(steps):
    """P-PROPERTY-04..06: the model is asked only inside a cycle, one cycle at a time a hundred ticks apart,
    and only when switched on; one write at most, exactly what the offer allows; what is remembered is what
    the Grid said."""
    asyncio.run(_run(steps))
