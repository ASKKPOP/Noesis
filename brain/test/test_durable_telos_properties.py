"""Actual persisted Telos profile, including legacy migration and concurrent writers."""
import os
from pathlib import Path
from tempfile import TemporaryDirectory
from hypothesis import given, settings, seed, strategies as st
import pytest
from noesis_brain.telos.ledger import GoalLedger
from noesis_brain.telos.manager import TelosManager
from noesis_brain.telos.profile import GoalProfile
from noesis_brain.telos.types import GoalType

SEED = int(os.getenv("PBT_SEED", "1729"))
CASES = int(os.getenv("PBT_CASES", "1000"))
print(f"P-DURTELOS-01 P-DURTELOS-02 P-DURTELOS-03 seed={SEED} cases={CASES}")

@seed(SEED)
@settings(max_examples=CASES, deadline=None, database=None)
@given(st.lists(st.tuples(st.integers(0, 2), st.text(min_size=1,max_size=24,alphabet=st.characters(exclude_categories=("Cs",)))),min_size=1,max_size=10))
def test_restart_preserves_order_and_concurrency(ops):
    with TemporaryDirectory() as folder:
        ledger = GoalLedger(Path(folder), "test")
        config = TelosManager.from_yaml({"short_term":["same", "same", "unique"]})
        ledger.add_tasks("same", ["ambiguous"])
        ledger.add_tasks("unique", ["bound"])
        profile = GoalProfile(ledger._conn, "test", config)
        assert ledger.pending_count("g-1") == 0 and ledger.pending_count("g-2") == 0
        assert ledger.pending_count("g-3") == 1
        assert ledger.pending_count("legacy-task-1") == 1
        for op, text in ops:
            revision = profile.manager.revision
            def mutate(manager, op=op, text=text):
                if op == 0:
                    manager.add_goal(text, GoalType.SHORT_TERM)
                elif op == 1:
                    manager.all_goals()[0].abandon()
                else:
                    manager.all_goals()[0].description = text
            profile.change(revision, mutate)
            other = GoalLedger(Path(folder), "test")
            reloaded = GoalProfile(other._conn, "test", TelosManager.from_yaml({"long_term":["Do not reseed"]}))
            assert reloaded.manager.all_goals() == profile.manager.all_goals()
            assert reloaded.manager.revision == profile.manager.revision
            assert [g.sequence for g in reloaded.manager.all_goals()] == list(range(1,len(reloaded.manager.all_goals())+1))
            with pytest.raises(ValueError):
                reloaded.change(reloaded.manager.revision + 1, mutate)
            other._conn.close()
        revision = profile.manager.revision
        command = {"did":"test", "expected_revision":revision, "request_id":"one", "action":"add", "description":"new", "goal_type":"short_term", "priority":0.5}
        result = profile.request(command)
        other = GoalLedger(Path(folder), "test")
        reopened = GoalProfile(other._conn, "test", config)
        assert reopened.request(command) == result
        with pytest.raises(ValueError):
            reopened.request({**command, "description":"changed"})
        assert reopened.manager.revision == revision + 1
        replacement = [{"description":"replacement B", "goal_type":"long_term", "priority":0.2},
                       {"description":"replacement A", "goal_type":"short_term", "priority":0.8}]
        result = reopened.request({"did":"test","request_id":"replace","expected_revision":revision+1,"action":"replace","goals":replacement})
        assert result["telos_hash_before"] != result["telos_hash_after"]
        assert [g.description for g in reopened.manager.active_goals()] == ["replacement B","replacement A"]
        assert reopened.manager.all_goals()[0].status.value == "abandoned"
        other._conn.close()
        ledger._conn.close()


def test_legacy_profile_requires_explicit_local_activation():
    with TemporaryDirectory() as folder:
        ledger = GoalLedger(Path(folder), "legacy")
        config = TelosManager.from_yaml({"short_term":["Uncertain old goal"]})
        profile = GoalProfile(ledger._conn, "legacy", config, legacy_profile=True)
        assert not profile.manager.active_goals()
        goal = profile.manager.all_goals()[0]
        assert goal.blocked_reason == "legacy_profile_requires_review"
        with pytest.raises(ValueError):
            profile.request({"did":"legacy","request_id":"stale","expected_revision":9,"action":"activate","goal_id":goal.id,"expected_goal_revision":goal.revision})
        profile.request({"did":"legacy","request_id":"reviewed","expected_revision":0,"action":"activate","goal_id":goal.id,"expected_goal_revision":goal.revision})
        assert profile.manager.active_goals()[0].id == goal.id
        ledger._conn.close()

@pytest.mark.asyncio
async def test_local_owner_and_existing_operator_rpc_boundaries(tmp_path):
    from aiohttp.test_utils import TestClient, TestServer
    from test.peer_inbox_support import make_handler
    from noesis_brain.http.server import BrainHttpServer
    from noesis_brain.tools.own import build_own_tools
    import json

    did = "did:noesis:nous:profile-fixture"
    handler = make_handler(did, ledger_db_dir=tmp_path)
    router = BrainHttpServer(handler, "fixture-secret", 0)
    headers = {"X-Brain-Secret": "fixture-secret"}
    async with TestClient(TestServer(router._app)) as client:
        assert (await client.get("/local/telos")).status == 401
        assert (await client.get("/local/telos?did=other", headers=headers)).status == 403
        profile = await (await client.get("/local/telos", headers=headers)).json()
        cmd = {"did":did,"request_id":"add-owner","expected_revision":profile["revision"],"action":"add",
               "description":"New private goal","goal_type":"short_term","priority":0.5}
        first = await client.post("/local/telos", headers=headers, json=cmd)
        assert first.status == 200
        receipt = await first.json()
        assert await (await client.post("/local/telos", headers=headers,json=cmd)).json() == receipt
        assert (await client.post("/local/telos",headers=headers,json={**cmd,"description":"changed"})).status == 409
        assert (await client.post("/local/telos",headers=headers,json={"did":did,"request_id":"forbidden","expected_revision":receipt["revision"],"action":"replace","goals":[]})).status == 403
    own = build_own_tools(handler)
    goals = json.loads(await own.execute("goals_list", {}))
    assert goals["profile_revision"] == receipt["revision"]
    with pytest.raises(ValueError):
        await own.execute("goal_drop", {"index":0})
    command = {"goal_id":receipt["goal_id"],"expected_revision":goals["profile_revision"],"expected_goal_revision":1,"request_id":"nous-drop"}
    drop = json.loads(await own.execute("goal_drop", command))
    assert json.loads(await own.execute("goal_drop",command)) == drop
    params = {"new_telos":{"long_term":["Operator reviewed replacement"]},"expected_revision":drop["revision"],"request_id":"h4-force","target_did":did}
    result = await handler.force_telos(params)
    assert set(result) == {"telos_hash_before","telos_hash_after"}
    assert await handler.force_telos(params) == result
    assert handler.telos.revision == drop["revision"] + 1
    assert [g.description for g in handler.telos.active_goals()] == ["Operator reviewed replacement"]
