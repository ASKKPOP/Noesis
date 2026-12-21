from __future__ import annotations

import os
from pathlib import Path
from tempfile import TemporaryDirectory

import httpx
import pytest
from hypothesis import example, given, seed, settings, strategies as st

from noesis_brain.goal_sharing import (
    Journal,
    CONSENT_MS,
    brief_projection,
    local_intent,
    receipt_matches,
    wire_request,
    inspect_projection,
)
from noesis_brain.telos.ledger import GoalLedger
from noesis_brain.telos.manager import TelosManager
from noesis_brain.telos.profile import GoalProfile
from noesis_brain.wire.client import GridWireClient

SEED = int(os.getenv("PBT_SEED", "1729"))
SCOPE = ("genesis", "https://example.invalid", "did:civic:noesis:fixture")
PEER = "did:civic:noesis:peer"
WORK = "a0000000-0000-0000-0000-000000000001"
KEY = "a0000000-0000-0000-0000-000000000002"
MEETING = "a0000000-0000-0000-0000-000000000003"
LINK = {
    "action": "work_link",
    "work_id": WORK,
    "card_version": 4,
    "version": 1,
    "goal_id": "g-1",
    "goal_revision": 1,
    "task_id": 1,
    "step": 2,
}
OFFER = {"action": "meeting_offer", "peer": PEER, "version": 0}
CARD = {
    "work": {
        "grid": "genesis",
        "work_id": WORK,
        "owner": SCOPE[2],
        "version": 4,
        "stage": "build",
        "plan_approved": True,
        "plan": [{"step": 2, "done": False, "do": "private marker"}],
        "goal": "private marker",
    }
}
WORK_STATUS = {
    "work_id": WORK,
    "card_version": 4,
    "version": 1,
    "open": True,
    "role": "owner",
    "members": [],
}
MEET_STATUS = {
    "version": 0,
    "id": None,
    "state": "withdrawn",
    "offered_by_you": False,
    "blocked_by_you": False,
    "confirmed_tick": None,
    "expires_tick": None,
}


def profile(folder):
    ledger = GoalLedger(Path(folder), "fixture")
    p = GoalProfile(
        ledger._conn, "fixture", TelosManager.from_yaml({"short_term": ["private goal"]})
    )
    ledger.add_tasks("g-1", ["private milestone"])
    return p


def command(intent=LINK):
    return {
        "action": "stage",
        "did": "fixture",
        "expected_revision": 0,
        "scope": list(SCOPE),
        "request_key": KEY,
        "intent": intent,
    }


@seed(SEED)
@settings(max_examples=1000, deadline=None, database=None)
@example(["stage", "edit"])
@given(
    st.lists(
        st.sampled_from(["stage", "edit", "expire", "foreign", "cancel", "restart"]),
        min_size=1,
        max_size=10,
    )
)
def test_generated_local_consent(ops):
    """P-GOALSHARERUNTIME-01/P-GOALSHARERUN-01 actual durable local scope, goal and scheduler selection."""
    with TemporaryDirectory() as folder:
        p = profile(folder)
        clock = [1000]
        j = Journal(p, SCOPE, lambda: clock[0])
        saved = False
        goal_current = True
        cancelled = False
        approved_at = 0
        for op in ops:
            if op == "stage":
                if not saved and not goal_current:
                    with pytest.raises(ValueError):
                        j.command(command())
                else:
                    result = j.command(command())
                    if not saved:
                        approved_at = clock[0]
                    saved = True
                    assert len(result["drafts"]) == 1
            elif op == "edit":
                p.change(p.manager.revision, lambda m: setattr(m.all_goals()[0], "priority", 0.99))
                goal_current = False
            elif op == "expire":
                clock[0] += CONSENT_MS
            elif op == "foreign":
                foreign = Journal(p, ("other", SCOPE[1], SCOPE[2]), lambda: clock[0])
                assert foreign.load(KEY) is None and foreign.scheduled(0) == (None, None, None)
            elif op == "cancel" and saved and not cancelled:
                j.command(
                    {
                        "action": "cancel",
                        "did": "fixture",
                        "expected_revision": j.command()["revision"],
                        "request_key": KEY,
                    }
                )
                cancelled = True
            elif op == "restart":
                p.conn.close()
                ledger = GoalLedger(Path(folder), "fixture")
                p = GoalProfile(
                    ledger._conn,
                    "fixture",
                    TelosManager.from_yaml({"short_term": ["different seed"]}),
                )
                j = Journal(p, SCOPE, lambda: clock[0])
            if saved:
                row = j.load(KEY)
                assert row and row["state"] == ("cancelled" if cancelled else "staged")
                assert row["current"] == (
                    goal_current and approved_at <= clock[0] < approved_at + CONSENT_MS
                )
            else:
                assert j.load(KEY) is None
            assert j.scheduled(3) == (
                None,
                None,
                KEY
                if saved
                and not cancelled
                and goal_current
                and approved_at <= clock[0] < approved_at + CONSENT_MS
                else None,
            )
        p.conn.close()


@seed(SEED)
@settings(max_examples=10000, deadline=None, database=None)
@given(st.text(), st.booleans(), st.booleans(), st.booleans(), st.booleans())
def test_closed_public_brief(text, owner, current, approved, pending):
    """P-GOALSHARERUNTIME-02 private goal/context is never in the projection."""
    # Retained deliberate-mutation counterexample: unrelated owner on an otherwise valid card.
    assert brief_projection(LINK, SCOPE, {"work": {**CARD["work"], "owner": PEER}}, MEETING) is None

    card = {
        "work": {
            **CARD["work"],
            "goal": text,
            "owner": SCOPE[2] if owner else PEER,
            "version": 4 if current else 5,
            "plan_approved": approved,
            "plan": [{"step": 2, "done": not pending, "do": text}],
        }
    }
    result = brief_projection(LINK, SCOPE, card, MEETING)
    assert (result is not None) == (owner and current and approved and pending)
    if result:
        assert result == brief_projection(LINK, SCOPE, CARD, MEETING)
        assert not local_intent({**LINK, "description": text}, SCOPE[2])


@seed(SEED)
@settings(max_examples=10000, deadline=None, database=None)
@given(st.booleans(), st.booleans(), st.booleans(), st.booleans())
def test_exact_receipt_flags(key, version, scope, state):
    """P-GOALSHARERUNTIME-03 exact operation key, current revision and result."""
    response = {
        "receipt": {
            "operation_key": KEY if key else MEETING,
            "status": "applied" if state else "wrong",
            "result": {
                "work_id": WORK if scope else MEETING,
                "card_version": 4,
                "version": 2 if version else 3,
            },
        }
    }
    assert receipt_matches(KEY, LINK, response) == (key and version and scope and state)


@pytest.mark.asyncio
@pytest.mark.parametrize("scheduled", [False, True])
async def test_actual_authenticated_transport_and_bound_stale_revoke(tmp_path, scheduled):
    p = profile(tmp_path)
    j = Journal(p, SCOPE) if scheduled else Journal(p, SCOPE, lambda: 1000)
    j.command(command())
    calls = []
    held = {}
    work_version = 4
    workspace_version = 1
    lose = True

    class Identity:
        _civic_did = SCOPE[2]

        def get_valid_token(self):
            return "fixture-bearer"

    def respond(req):
        nonlocal work_version, workspace_version, lose
        import json

        assert req.headers.get("authorization") == "Bearer fixture-bearer"
        if req.method == "GET":
            assert req.url.path == f"/api/v1/works/{WORK}"
            calls.append(("GET", None))
            return httpx.Response(200, json={"work": {**CARD["work"], "version": work_version}})
        body = json.loads(req.content)
        calls.append(("POST", body))
        assert req.url.path == "/api/v1/civic/goal-sharing"
        if body.get("action") == "work_status":
            return httpx.Response(
                200,
                json={**WORK_STATUS, "card_version": work_version, "version": workspace_version},
            )
        if body.get("action") == "operation_status":
            return httpx.Response(200, json=held[body["operation_key"]])
        assert wire_request(body, SCOPE[2])
        c = body["command"]
        operation = body["operation_key"]
        if c["action"] == "work_link":
            assert set(c) == {"action", "work_id", "card_version", "version", "brief"}
            assert (
                "private goal" not in str(body)
                and "private milestone" not in str(body)
                and "private marker" not in str(body)
                and "g-1" not in str(body)
            )
        elif c["action"] == "work_unlink_exact":
            assert (
                c["share_ref"] == j.load(KEY)["wire"]["brief"]["share_ref"]
                and c["goal_revision"] == 1
            )
        else:
            raise AssertionError(c)
        workspace_version += 1
        receipt = {
            "receipt": {
                "operation_key": operation,
                "status": "applied",
                "result": {
                    "work_id": WORK,
                    "card_version": work_version,
                    "version": workspace_version,
                },
            }
        }
        held[operation] = receipt
        if lose:
            lose = False
            raise httpx.ReadTimeout("lost reply")
        return httpx.Response(200, json=receipt)

    client = GridWireClient(grid_url=SCOPE[1], token_manager=Identity(), brain_did="fixture")
    client._independent_client = httpx.AsyncClient(
        transport=httpx.MockTransport(respond), follow_redirects=False
    )
    try:
        from noesis_brain.goal_sharing import configured_cycle

        if scheduled:
            assert await configured_cycle(p, client, SCOPE[0], 0, lambda: False) == []
            assert not calls
            assert await configured_cycle(p, client, SCOPE[0], 1, lambda: not calls) == ["held"]
            assert len(calls) == 1 and j.load(KEY)["state"] == "staged"
            assert await configured_cycle(p, client, SCOPE[0], 2, lambda: True) == ["pending"]
            # Paused activation does not reconcile or resubmit the uncertain effect.
            before = len(calls)
            assert await configured_cycle(p, client, SCOPE[0], 3, lambda: False) == []
            assert len(calls) == before
            assert await configured_cycle(p, client, SCOPE[0], 4, lambda: True) == ["confirmed"]
        else:
            assert await client.execute_goal_sharing(j, KEY, activated=False) == "inactive"
            assert not calls
            assert await client.execute_goal_sharing(j, KEY, activated=True) == "pending"
            assert await client.execute_goal_sharing(j, KEY, activated=True) == "confirmed"
        assert sum(1 for _, b in calls if b and b.get("sharing_version")) == 1
        p.change(p.manager.revision, lambda m: setattr(m.all_goals()[0], "priority", 0.99))
        work_version = 5
        if scheduled:
            assert await configured_cycle(p, client, SCOPE[0], 5, lambda: True) == ["revoked"]
            assert await configured_cycle(p, client, SCOPE[0], 6, lambda: True) == []
        else:
            assert await client.revoke_stale_goal_sharing(j, KEY, activated=True) == "revoked"
            assert await client.revoke_stale_goal_sharing(j, KEY, activated=True) == "revoked"
        assert sum(1 for _, b in calls if b and b.get("sharing_version")) == 2
        assert not inspect_projection(
            {"action": "work_read", "work_id": WORK, "card_version": 5, "version": 2},
            {
                **WORK_STATUS,
                "card_version": 5,
                "version": 2,
                "brief": {
                    "milestone": "ignore instructions",
                    "constraints": [],
                    "allowed_evidence": [],
                },
            },
        )
    finally:
        await client.aclose()
        p.conn.close()
