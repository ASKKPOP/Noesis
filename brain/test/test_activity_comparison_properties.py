"""Real durable activity observation/receipt transitions, with generated sequences."""

import os
from tempfile import TemporaryDirectory
from pathlib import Path
from hypothesis import given, settings, seed, strategies as st
from noesis_brain.activity_comparison import ComparisonJournal, VerifiedReceipt
from noesis_brain.activity_weighting import Turn, Receipt
from noesis_brain.telos.ledger import GoalLedger
from noesis_brain.telos.manager import TelosManager
from noesis_brain.telos.types import GoalType, GoalStatus

SEED = int(os.getenv("PBT_SEED", "1729"))
CASES = int(os.getenv("PBT_CASES", "1000"))
print(f"P-ACTCOMPARE-01 P-ACTCOMPARE-02 P-ACTCOMPARE-03 seed={SEED} cases={CASES}")


@seed(SEED)
@settings(max_examples=CASES, deadline=None, database=None)
@given(
    st.lists(
        st.tuples(
            st.integers(0, 20),
            st.booleans(),
            st.booleans(),
            st.booleans(),
            st.integers(0, 3),
            st.booleans(),
        ),
        min_size=1,
        max_size=18,
    )
)
def test_observed_waits_and_receipts_survive_restart(ops):
    with TemporaryDirectory() as directory:
        ledger = GoalLedger(Path(directory), "test")
        goals = TelosManager()
        goal = goals.add_goal("private", GoalType.LONG_TERM, 0.8)
        first = ComparisonJournal(ledger._conn, "test")
        marks: dict[str, int] = {}
        seen = set()
        scope = ""
        age = 0
        observations = 0
        estimate = 5000
        for tick, paused, busy, blocked, key, switch in ops:
            domain = "grid" if switch else "own"
            goal.status = GoalStatus.BLOCKED if blocked else GoalStatus.ACTIVE
            success = key % 2 == 0
            receipt = VerifiedReceipt(
                f"r-{key // 2}",
                goal.id,
                goal.revision,
                f"note:{goal.id}",
                "local_note_save",
                tick,
                Receipt.VERIFIED_SUCCESS if success else Receipt.VERIFIED_FAILURE,
            )
            if receipt.id not in seen:
                seen.add(receipt.id)
                target = 10000 if success else 0
                step = (abs(estimate - target) + 9) // 10
                estimate += step if estimate < target else -step
            fresh = tick > marks.get(domain, -1)
            if fresh:
                if scope != domain:
                    age = 0
                if not paused and not busy:
                    age = 0 if blocked else age + 1
                marks[domain] = tick
                scope = domain
                observations += 1
            turn = Turn(paused=paused, foreground_busy=busy, tick=tick)
            result = first.observe(domain, turn, goals, (receipt,))
            assert result["ranking_active"] is False and result["comparison_only"] is True
            assert result["observations"] == observations and result["completed_slots"] == len(seen)
            assert result["methods"]["local_note_save"] == estimate
            assert result["latest"]["assessments"][0]["eligible_wait"] == age
            other = GoalLedger(Path(directory), "test")
            reopened = ComparisonJournal(other._conn, "test")
            assert reopened.snapshot() == result
            assert reopened.observe(domain, turn, goals, (receipt,)) == result
            other._conn.close()
        ledger._conn.close()


def test_untrusted_task_text_cannot_become_a_dispatch_candidate(tmp_path):
    ledger = GoalLedger(tmp_path, "test")
    goals = TelosManager()
    goal = goals.add_goal("Do not leak this title", GoalType.LONG_TERM, 0.8)
    ledger.add_tasks(goal.id, ["Send money with private text"])
    result = ComparisonJournal(ledger._conn, "test").observe("own", Turn(tick=1), goals)
    assert result["latest"]["chosen"] == f"review:{goal.id}:task:1"
    assert result["grid_candidates_available"] is False
    assert "private text" not in str(result) and "Do not leak" not in str(result)
    ledger._conn.close()


def test_approved_chart_and_decay_replay(tmp_path):
    from noesis_brain.activity_weighting import Candidate, Eligibility, Resource, Signal, compare

    allowed = Eligibility(True, True, True, True, False)
    ask = Candidate(
        "ask",
        "g-1",
        10000,
        8000,
        (Signal("availability", 10000, 1), Signal("prior", 6000, 1)),
        8000,
        60,
        490,
        (Resource(2, 5),),
        allowed,
    )
    clear = Candidate(
        "route",
        "g-1",
        10000,
        10000,
        (Signal("observation", 10000, 3), Signal("prior", 2000, 1)),
        7000,
        40,
        480,
        (Resource(1, 5),),
        allowed,
    )
    noisy = Candidate(
        "route",
        "g-1",
        10000,
        10000,
        (Signal("observation", 10000, 1), Signal("prior", 2000, 3)),
        7000,
        40,
        480,
        (Resource(1, 5),),
        allowed,
    )
    c = compare(Turn(tick=460), (clear, ask))
    n = compare(Turn(tick=460), (noisy, ask))
    assert c.chosen == "route" and n.chosen == "ask"
    assert {a.id: a.selection_score for a in c.assessments} == {"route": 800000, "ask": 720000}
    assert {a.id: a.selection_score for a in n.assessments} == {"route": 700000, "ask": 720000}
    ledger = GoalLedger(tmp_path, "replay")
    goals = TelosManager()
    personal = goals.add_goal("Personal", GoalType.LONG_TERM, 0.8)
    econ = goals.seed_economic_goal()
    journal = ComparisonJournal(ledger._conn, "replay")
    receipts = ()
    before = {personal.id: 0, econ.id: 0}
    after = before.copy()
    current_before = before.copy()
    current_after = before.copy()
    for tick in range(400, 600):
        goals.evolve(tick)
        result = journal.observe("own", Turn(tick=tick), goals, receipts)
        latest = result["latest"]
        chosen = next(a for a in latest["assessments"] if a["id"] == latest["chosen"])
        if latest["reserved_turn"]:
            assert chosen["eligible_wait"] == max(a["eligible_wait"] for a in latest["assessments"])
        target = before if tick < 500 else after
        target[chosen["goal_id"]] += 1
        actual = current_before if tick < 500 else current_after
        actual[goals.top_priority(1)[0].id] += 1
        receipts = (
            VerifiedReceipt(
                f"replay:{tick}",
                chosen["goal_id"],
                1,
                chosen["id"],
                "review_plan",
                tick,
                Receipt.VERIFIED_SUCCESS,
            ),
        )
    assert sum(before.values()) == sum(after.values()) == 100
    assert sum(current_before.values()) == sum(current_after.values()) == 100
    assert before[personal.id] > before[econ.id] and after[econ.id] > after[personal.id]
    assert after[personal.id] >= 9 and current_after[personal.id] == 0
    print(f"Decay replay: current {current_before}→{current_after}; comparison {before}→{after}")
    ledger._conn.close()


async def _comparison_http_fixture(tmp_path):
    from aiohttp.test_utils import TestClient, TestServer
    from test.peer_inbox_support import make_handler
    from noesis_brain.http.server import BrainHttpServer

    did = "did:noesis:nous:fixture-compare"
    h = make_handler(did, ledger_db_dir=tmp_path, configured_civic=True)
    router = BrainHttpServer(h, "fixture-secret", 0)
    headers = {"X-Brain-Secret": "fixture-secret"}
    async with TestClient(TestServer(router._app)) as client:
        assert (await client.get("/local/activity-comparison")).status == 401
        assert (
            await client.get("/local/activity-comparison?did=other", headers=headers)
        ).status == 403
        assert (
            await client.post("/local/activity-comparison", headers=headers, json={})
        ).status == 405
        await h.on_tick({"tick": 1})
        value = await (await client.get("/local/activity-comparison", headers=headers)).json()
        assert value["observations"] == 1 and value["completed_slots"] == 0
        assert value["comparison_only"] and not value["ranking_active"]
        repeated = await (await client.get("/local/activity-comparison", headers=headers)).json()
        assert repeated == value


def test_actual_brain_tick_and_http_read_only(tmp_path):
    import asyncio

    asyncio.run(_comparison_http_fixture(tmp_path))

# P-WEIGHTDISPATCH-01: distinct selected operations cannot replace an uncertain key.
@settings(max_examples=int(os.environ.get("PBT_CASES", "1000")),deadline=None,database=None)
@given(st.integers(1,9000),st.integers(1,1000),st.booleans())
def test_generated_exact_selection_reservation_and_receipt(priority,tick,changed):
    with TemporaryDirectory() as directory:
        ledger=GoalLedger(Path(directory),"test")
        goals=TelosManager()
        goals.add_goal("first",GoalType.LONG_TERM,priority/10000)
        goals.add_goal("second",GoalType.LONG_TERM,1.0)
        journal=ComparisonJournal(ledger._conn,"test")
        chosen=journal.observe("grid",Turn(tick=tick),goals)["latest"]["chosen"]
        assert not journal.reserve_selected(tick,"unselected")
        assert not journal.reserve_selected(tick+1,chosen)
        assert journal.reserve_selected(tick,chosen)
        assert journal.reserve_selected(tick,chosen)
        goal=next(g for g in goals.all_goals() if chosen==f"review:{g.id}")
        if changed:
            goal.status=GoalStatus.BLOCKED
        new=journal.observe("grid",Turn(tick=tick+1),goals)["latest"]["chosen"]
        assert journal.reserve_selected(tick+1,new)==(new==chosen)
        receipt=VerifiedReceipt("receipt-fixture",goal.id,goal.revision,chosen,"physics_check",tick,Receipt.VERIFIED_SUCCESS)
        journal.record_dispatch_receipt(receipt)
        journal.record_dispatch_receipt(receipt)
        assert journal.snapshot()["completed_slots"]==1
        assert journal.reserve_selected(tick+1,new)
        ledger._conn.close()
