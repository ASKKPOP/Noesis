"""P-GRIDPLAN-01/02: actual owner local API + configured comparison; no dispatch."""

import os
import json
from hypothesis import given, settings, seed, strategies as st
import httpx
import pytest
from aiohttp.test_utils import TestClient, TestServer
from noesis_brain.activity_grid_candidates import (
    SPEC_KEYS,
    ENV_KEYS,
    hash_numbers,
    spec_hash,
    approved_projection,
    Plan,
    exact_receipt,
)
from noesis_brain.http.server import BrainHttpServer
from test.peer_inbox_support import make_handler
from test.test_configured_civic_duties import Grid, ME, VOTER, settled

KEY = "11111111-1111-4111-8111-111111111111"
SPEC = dict(
    zip(SPEC_KEYS, [1000, 1000, 900, 5000, 4000, 100, 300, 50, 80, 200, 150, 420], strict=True)
)
ENV = dict(zip(("name", *ENV_KEYS), ["Earth-orbit", 9.81, 1361, 6371, 0, 160], strict=True))
ENV_SHA = hash_numbers([ENV[k] for k in ENV_KEYS], b"Earth-orbit\0")
SEED = int(os.environ.get("PBT_SEED", "1729"))
CASES = int(os.environ.get("PBT_CASES", "1000"))


def view(eligible=True):
    return dict(
        comparison_cas_version=1,
        grid_name="genesis",
        civic_did=ME,
        lifetime_tick=100,
        eligible=eligible,
        environments=[dict(environment=ENV, environment_sha256=ENV_SHA)],
        count=1,
    )


def grant(goal="g-1", revision=1, task=1):
    return dict(
        did=VOTER,
        policy_revision=0,
        goal_id=goal,
        goal_revision=revision,
        task_id=task,
        plan_id=KEY,
        env="Earth-orbit",
        expected_environment_sha256=ENV_SHA,
        spec=SPEC,
        check_budget=5,
        relevance=8000,
        public_spec=True,
    )


def receipt(g):
    return {
        "receipt": dict(
            comparison_cas_version=1,
            grid_name="genesis",
            civic_did=ME,
            operation_key=g["plan_id"],
            environment_sha256=ENV_SHA,
            spec_sha256=spec_hash(SPEC),
            env="Earth-orbit",
            checked_lifetime_tick=101,
            ok=True,
            violations=[],
        )
    }


# P-GRIDPLAN-01 and P-GRIDPLAN-02
@seed(SEED)
@settings(max_examples=CASES, deadline=None, database=None)
@given(st.integers(0, 100000), st.booleans(), st.booleans(), st.booleans(), st.booleans())
def test_generated_exact_projection_receipt(n, public, role, key, payload):
    g = grant()
    g["public_spec"] = public
    g["spec"] = {**SPEC, "mass_kg": n}
    assert approved_projection(g) == public
    r = receipt(g)
    r["receipt"]["spec_sha256"] = spec_hash(g["spec"]) if payload else "a" * 64
    if not role:
        r["receipt"]["civic_did"] = "other"
    if not key:
        r["receipt"]["operation_key"] = "bad"
    p = Plan(g, "genesis", ME, "https://grid.test", 100, True)
    assert (exact_receipt(r, p) is not None) == (public and role and key and payload)


class PhysicsGrid(Grid):
    def __init__(self):
        super().__init__(iou=True)
        self.values["ious"]["i_owe"] = []
        self.physics_posts = 0
        self.physics_receipt = None
        self.physics_eligible = True

    def respond(self, request):
        if request.url.path == "/api/v1/physics/check":
            self.physics_posts += 1
            raise AssertionError("comparison dispatched")
        if request.url.path == "/api/v1/physics/environments":
            assert request.method == "GET" and request.url.params["comparison_cas"] == "1"
            if "receipt_operation_key" in request.url.params:
                assert request.url.params["receipt_operation_key"] == KEY
                return (
                    httpx.Response(200, json=self.physics_receipt)
                    if self.physics_receipt
                    else httpx.Response(404, json={"error": "physics_receipt_not_found"})
                )
            return httpx.Response(200, json=view(self.physics_eligible))
        return super().respond(request)


@pytest.mark.asyncio
async def test_owner_physics_comparison_and_receipts(tmp_path):
    grid = PhysicsGrid()
    h = make_handler(
        VOTER, ledger_db_dir=tmp_path, governance_db_dir=tmp_path, configured_civic=True
    )
    h._grid_wire_client = grid.wire
    goal = h.telos.active_goals()[0]
    h._goal_ledger.add_tasks(goal.id, ["private goal task"])
    task = h._goal_ledger.next_task(goal.id).task_id
    g = grant(goal.id, goal.revision, task)
    try:
        async with TestClient(TestServer(BrainHttpServer(h, "fixture-secret", 0)._app)) as client:
            headers = {"X-Brain-Secret": "fixture-secret"}
            path = "/local/activity-comparison/physics"
            assert (await client.get(path)).status == 401
            review = await client.get(path, headers=headers)
            assert review.status == 200
            reviewed_goal = next(
                row for row in (await review.json())["goals"] if row["goal_id"] == goal.id
            )
            assert reviewed_goal["deadline_tick"] == goal.deadline_tick
            assert (
                await client.post(
                    path, headers=headers, json={**g, "spec": {**SPEC, "secret": "private"}}
                )
            ).status == 409
            assert (await client.post(path, headers=headers, json=g)).status == 200
            await h.on_tick({"tick": 1})
            await settled(h)
            result = h._activity_comparison.snapshot()
            assert (
                result["comparison_only"]
                and not result["ranking_active"]
                and result["completed_slots"] == 0
            )
            candidates = [
                a for a in result["latest"]["assessments"] if a["method"] == "physics_check"
            ]
            assert len(candidates) == 1 and candidates[0]["components"]["resource_cost"] == 2000
            assert result["grid_candidates_available"] and grid.physics_posts == 0
            grid.physics_eligible = False
            await h.on_tick({"tick": 2})
            await settled(h)
            assert not h._activity_comparison.snapshot()["grid_candidates_available"]
            grid.physics_eligible = True
            grid.physics_receipt = receipt(g)
            await h.on_tick({"tick": 3})
            await settled(h)
            result = h._activity_comparison.snapshot()
            assert (
                result["completed_slots"] == 1
                and not result["grid_candidates_available"]
                and result["methods"]["physics_check"] == 5500
            )
            await h.on_tick({"tick": 4})
            await settled(h)
            assert (
                h._activity_comparison.snapshot()["completed_slots"] == 1
                and grid.physics_posts == 0
            )
            assert "private goal task" not in json.dumps(result)
    finally:
        await grid.client.aclose()


@pytest.mark.asyncio
async def test_exhausted_owner_budget_and_policy_revision_hold(tmp_path):
    grid = PhysicsGrid()
    h = make_handler(
        VOTER, ledger_db_dir=tmp_path, governance_db_dir=tmp_path, configured_civic=True
    )
    h._grid_wire_client = grid.wire
    goal = h.telos.active_goals()[0]
    h._goal_ledger.add_tasks(goal.id, ["private budgeted task"])
    g = grant(goal.id, goal.revision, h._goal_ledger.next_task(goal.id).task_id)
    g["check_budget"] = 0
    try:
        assert await h.approve_physics_comparison(g)
        await h.on_tick({"tick": 1})
        await settled(h)
        result = h._activity_comparison.snapshot()
        assert (
            next(a for a in result["latest"]["assessments"] if a["method"] == "physics_check")[
                "blocked"
            ]
            == "resource"
        )
        assert not result["grid_candidates_available"] and grid.physics_posts == 0
        assert h.change_civic_pause(VOTER, 0, True)
        await h.on_tick({"tick": 2})
        await settled(h)
        assert not h._activity_comparison.snapshot()["grid_candidates_available"]
        assert h.change_civic_pause(VOTER, 1, False)
        await h.on_tick({"tick": 3})
        await settled(h)
        assert (
            not h._activity_comparison.snapshot()["grid_candidates_available"]
            and grid.physics_posts == 0
        )
    finally:
        await grid.client.aclose()
