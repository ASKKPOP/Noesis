"""P-MOVPLAN-01/02: three current host-authorized projections, shared budget and actual receipts."""

import json
import os
import httpx
import pytest
from aiohttp.test_utils import TestClient, TestServer
from hypothesis import example, given, seed, settings, strategies as st
from noesis_brain.activity_movement_candidates import (
    ACTIONS,
    Plan,
    projection_hash,
    approved_projection,
    exact_receipt,
)
from noesis_brain.http.server import BrainHttpServer
from test.peer_inbox_support import make_handler
from test.test_configured_civic_duties import Grid, ME, VOTER, settled

SEED = int(os.getenv("PBT_SEED", "1729"))
CASES = int(os.getenv("PBT_CASES", "1000"))
KEYS = {a: f"{i + 1:08d}-1111-4111-8111-111111111111" for i, a in enumerate(ACTIONS)}
TARGETS = {
    "act_move": "library",
    "parcel_join": "genesis:residential:0001",
    "parcel_leave": "genesis:residential:0002",
}


def projection(a, eligible=True, hidden=False):
    return dict(
        action=a,
        target=TARGETS[a],
        origin_region="agora" if a == "act_move" else None,
        hidden=hidden,
        eligible=eligible,
        permission={"act_move": "public_region", "parcel_join": "open", "parcel_leave": "present"}[
            a
        ],
        structure_visibility=None if a == "act_move" else "open",
        present=a == "parcel_leave",
        travel_cost_ticks=2.0 if a == "act_move" else 0,
        travel_budget_ticks=2 if a == "act_move" else 0,
        cost_wei="0",
    )


def view(a, eligible=True, hidden=False):
    p = projection(a, eligible, hidden)
    return dict(
        movement_cas_version=1,
        grid_name="genesis",
        civic_did=ME,
        lifetime_tick=100,
        clock_tick=5,
        projection=p,
        projection_sha256=projection_hash(p),
    )


def grant(a, goal="g-1", rev=1, task=1):
    return dict(
        did=VOTER,
        policy_revision=0,
        goal_id=goal,
        goal_revision=rev,
        task_id=task,
        plan_id=KEYS[a],
        action=a,
        target=TARGETS[a],
        expected_projection_sha256=projection_hash(projection(a)),
        move_budget=5,
        travel_tick_budget=10,
        relevance=8000,
        visibility_consent=True,
    )


def receipt(g):
    return {
        "receipt": dict(
            movement_cas_version=1,
            grid_name="genesis",
            civic_did=ME,
            operation_key=g["plan_id"],
            action=g["action"],
            target=g["target"],
            projection_sha256=g["expected_projection_sha256"],
            executed_lifetime_tick=101,
            travel_budget_ticks=2 if g["action"] == "act_move" else 0,
            cost_wei="0",
            status="completed",
            audit_event_hash="a" * 64,
        )
    }


# P-MOVPLAN-01 and P-MOVPLAN-02
@seed(SEED)
@settings(max_examples=CASES, deadline=None, database=None)
@given(
    st.sampled_from(ACTIONS),
    st.booleans(),
    st.booleans(),
    st.booleans(),
    st.booleans(),
    st.integers(min_value=1, max_value=1000000000),
)
def test_generated_current_consent_receipt(a, consent, actor, key, exact, issued):
    g = grant(a)
    g["visibility_consent"] = consent
    assert approved_projection(g, 5) == consent
    r = receipt(g)
    r["receipt"]["executed_lifetime_tick"] = issued
    if not actor:
        r["receipt"]["civic_did"] = "other"
    if not key:
        r["receipt"]["operation_key"] = "bad"
    if not exact:
        r["receipt"]["projection_sha256"] = "b" * 64
    p = Plan(g, "genesis", ME, "https://grid.test", issued, 0, 2 if a == "act_move" else 0, True)
    assert (exact_receipt(r, p) is not None) == (consent and actor and key and exact)


class MovementGrid(Grid):
    def __init__(self):
        super().__init__(iou=True)
        self.values["ious"]["i_owe"] = []
        self.outcomes = {}
        self.movement_posts = 0
        self.hidden = False

    def respond(self, request):
        if request.method == "POST" and (
            request.url.path.endswith("/join")
            or request.url.path.endswith("/leave")
            or ("brain/actions" in request.url.path and '"move"' in request.content.decode())
        ):
            self.movement_posts += 1
            raise AssertionError("comparison dispatched movement")
        if request.url.path == "/api/v1/grid/regions" and "movement_cas" in request.url.params:
            assert (
                request.method == "GET" and request.headers.get("authorization") == "Bearer fixture"
            )
            key = request.url.params.get("receipt_operation_key")
            if key:
                value = self.outcomes.get(key)
                if value == "pending":
                    return httpx.Response(409, json={"error": "movement_receipt_pending"})
                return (
                    httpx.Response(200, json=value)
                    if value
                    else httpx.Response(404, json={"error": "movement_receipt_not_found"})
                )
            action = request.url.params["action"]
            assert request.url.params["target"] == TARGETS[action]
            return httpx.Response(200, json=view(action, hidden=self.hidden))
        return super().respond(request)


@pytest.mark.asyncio
@pytest.mark.parametrize("failed", [False, True])
async def test_actual_three_shadow_candidates_shared_budget_pending_and_receipt(tmp_path, failed):
    grid = MovementGrid()
    h = make_handler(
        VOTER, ledger_db_dir=tmp_path, governance_db_dir=tmp_path, configured_civic=True
    )
    h._grid_wire_client = grid.wire
    goal = h.telos.active_goals()[0]
    h._goal_ledger.add_tasks(goal.id, ["private movement task"])
    task = h._goal_ledger.next_task(goal.id).task_id
    grants = {a: grant(a, goal.id, goal.revision, task) for a in ACTIONS}
    try:
        async with TestClient(TestServer(BrainHttpServer(h, "fixture-secret", 0)._app)) as client:
            headers = {"X-Brain-Secret": "fixture-secret"}
            path = "/local/activity-comparison/movement"
            assert (await client.get(path)).status == 401
            for a, g in grants.items():
                response = await client.get(
                    path, headers=headers, params={"action": a, "target": g["target"]}
                )
                assert response.status == 200
                reviewed_goal = next(
                    row for row in (await response.json())["goals"] if row["goal_id"] == goal.id
                )
                assert reviewed_goal["deadline_tick"] == goal.deadline_tick
                assert (
                    await client.post(
                        path, headers=headers, json={**g, "visibility_consent": False}
                    )
                ).status == 409
                assert (await client.post(path, headers=headers, json=g)).status == 200
            await h.on_tick({"tick": 1})
            await settled(h)
            r = h._activity_comparison.snapshot()
            assert r["comparison_only"] and not r["ranking_active"] and r["completed_slots"] == 0
            result = {a["method"]: a for a in r["latest"]["assessments"] if a["method"] in ACTIONS}
            assert len(result) == 3 and all(a["blocked"] is None for a in result.values())
            assert (
                result["act_move"]["components"]["resource_cost"] == 2000
                and grid.movement_posts == 0
            )
            grid.hidden = True
            await h.on_tick({"tick": 2})
            await settled(h)
            assert all(
                a["blocked"] == "unauthorized"
                for a in h._activity_comparison.snapshot()["latest"]["assessments"]
                if a["method"] in ACTIONS
            )
            grid.hidden = False
            grid.outcomes[KEYS["act_move"]] = "pending"
            grid.outcomes[KEYS["parcel_join"]] = receipt(grants["parcel_join"])
            await h.on_tick({"tick": 3})
            await settled(h)
            r = h._activity_comparison.snapshot()
            assert r["completed_slots"] == 1 and r["methods"]["parcel_join"] == 5500
            results = {a["method"]: a for a in r["latest"]["assessments"] if a["method"] in ACTIONS}
            assert (
                results["act_move"]["blocked"] == "unauthorized"
                and results["parcel_leave"]["components"]["resource_cost"] == 2500
            )
            previous = r["strategies"]["habitual"]
            grid.outcomes[KEYS["act_move"]] = (capacity_failure if failed else receipt)(grants["act_move"])
            await h.on_tick({"tick": 4})
            await settled(h)
            r = h._activity_comparison.snapshot()
            assert (
                r["completed_slots"] == 2
                and r["methods"]["act_move"] == (4500 if failed else 5500)
                and grid.movement_posts == 0
            )
            assert (r["strategies"]["habitual"] < previous) == failed
            await h.on_tick({"tick": 5})
            await settled(h)
            replay = h._activity_comparison.snapshot()
            assert replay["completed_slots"] == 2
            assert replay["strategies"] == r["strategies"]
            assert "private movement task" not in json.dumps(r)
    finally:
        await grid.client.aclose()


@pytest.mark.asyncio
async def test_move_requires_time_before_deadline_and_current_clock_origin(tmp_path):
    grid = MovementGrid()
    h = make_handler(
        VOTER, ledger_db_dir=tmp_path, governance_db_dir=tmp_path, configured_civic=True
    )
    h._grid_wire_client = grid.wire
    h.change_telos(lambda goals: setattr(goals.active_goals()[0], "deadline_tick", 6))
    goal = h.telos.active_goals()[0]
    h._goal_ledger.add_tasks(goal.id, ["deadline task"])
    g = grant("act_move", goal.id, goal.revision, h._goal_ledger.next_task(goal.id).task_id)
    try:
        review = await h.movement_comparison_review("act_move", g["target"])
        assert review is not None and review["goals"][0]["deadline_tick"] == 6
        assert not await h.approve_movement_comparison({**g, "arrive_by_lifetime_tick": 102})
        assert await h.approve_movement_comparison(g)
        await h.on_tick({"tick": 5})
        await settled(h)
        r = h._activity_comparison.snapshot()
        assert (
            next(a for a in r["latest"]["assessments"] if a["method"] == "act_move")["blocked"]
            == "resource"
        )
        assert not r["grid_candidates_available"] and grid.movement_posts == 0
    finally:
        await grid.client.aclose()


def capacity_failure(g):
    r = receipt(g)
    body = r["receipt"]
    del body["audit_event_hash"]
    body.update(status="failed", failure_reason="destination_full")
    return r


# P-HFAIL-01
@seed(SEED)
@settings(max_examples=CASES, deadline=None, database=None)
@example(1, "act_move", ["valid", "valid"])
@given(st.integers(1, 10**9), st.sampled_from(ACTIONS),
       st.lists(st.sampled_from(["valid", "pending", "denied", "stale", "wrong_key", "mixed"]),
                min_size=1, max_size=12))
def test_failure_receipt_history(issued, action, attempts):
    from noesis_brain.activity_weighting import MethodHistory, Receipt

    g = grant(action)
    plan = Plan(g, "genesis", ME, "https://grid.test", issued, 0, 2 if action == "act_move" else 0, True)
    history = MethodHistory()
    learned = False
    for attempt in attempts:
        result = capacity_failure(g)
        body = result["receipt"]
        body["executed_lifetime_tick"] = issued
        if attempt == "pending":
            body["status"] = "pending"
        elif attempt == "denied":
            body["failure_reason"] = "not_permitted"
        elif attempt == "stale":
            body["executed_lifetime_tick"] -= 1
        elif attempt == "wrong_key":
            body["operation_key"] = "other"
        elif attempt == "mixed":
            body["audit_event_hash"] = "a" * 64
        accepted = exact_receipt(result, plan)
        if action == "act_move" and attempt == "valid":
            assert accepted == (issued, Receipt.VERIFIED_FAILURE)
            history.observe_for_goal(g["plan_id"], g["goal_id"], action, accepted[1])
            learned = True
        else:
            assert accepted is None
        assert history.strategy_estimate("habitual") == (4500 if learned else 5000)


# P-MDEAD-01
@seed(SEED)
@settings(max_examples=CASES, deadline=None, database=None)
@example(100, 2, [2, 3])
@example(100, 2, [3, 3])
@given(st.integers(1, 10**9), st.integers(2, 200),
       st.lists(st.integers(-1, 201), min_size=1, max_size=8))
def test_arrival_deadline(issued, window, offsets):
    from noesis_brain.activity_weighting import MethodHistory, Receipt

    g = grant("act_move")
    g["arrive_by_lifetime_tick"] = issued + window
    plan = Plan(g, "genesis", ME, "https://grid.test", issued, 0, 2, True)
    history = MethodHistory()
    rating = 5000
    for offset in offsets:
        body = receipt(g)
        body["receipt"]["executed_lifetime_tick"] = issued + offset
        result = exact_receipt(body, plan)
        if offset < 0:
            assert result is None
            continue
        missed = offset > window
        assert result == (issued + offset, Receipt.VERIFIED_FAILURE if missed else Receipt.VERIFIED_SUCCESS)
        history.observe_for_goal(g["plan_id"], g["goal_id"], "act_move", result[1])
        if rating == 5000:
            rating = 4500 if missed else 5500
        assert history.strategy_estimate("habitual") == rating


@pytest.mark.asyncio
@pytest.mark.parametrize("execution,missed", [(102, False), (103, True)])
async def test_recovered_movement_timing(tmp_path, execution, missed):
    grid = MovementGrid()
    h = make_handler(VOTER, ledger_db_dir=tmp_path, governance_db_dir=tmp_path, configured_civic=True)
    h._grid_wire_client = grid.wire
    goal = h.telos.active_goals()[0]
    h._goal_ledger.add_tasks(goal.id, ["timed movement"])
    g = grant("act_move", goal.id, goal.revision, h._goal_ledger.next_task(goal.id).task_id)
    try:
        for invalid in (True, None, 0, 99, 100, 101, 102.0, 2**53):
            assert not await h.approve_movement_comparison({**g, "arrive_by_lifetime_tick": invalid})
        g["arrive_by_lifetime_tick"] = 102
        assert await h.approve_movement_comparison(g)
        assert not await h.approve_movement_comparison({**g, "arrive_by_lifetime_tick": 103})
        grid.outcomes[g["plan_id"]] = "pending"
        await h.on_tick({"tick": 10})
        await settled(h)
        assert h._activity_comparison.snapshot()["latest_movement_timing"] is None
        body = receipt(g)
        body["receipt"]["executed_lifetime_tick"] = execution
        grid.outcomes[g["plan_id"]] = body
        for tick in (11, 12):
            await h.on_tick({"tick": tick})
            await settled(h)
            s = h._activity_comparison.snapshot()
            assert s["completed_slots"] == 1
            assert s["strategies"]["habitual"] == (4500 if missed else 5500)
            assert s["latest_movement_timing"] == dict(
                plan_id=g["plan_id"], arrive_by_lifetime_tick=102,
                executed_lifetime_tick=execution, missed=missed)
    finally:
        await grid.client.aclose()
