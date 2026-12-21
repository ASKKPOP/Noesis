from __future__ import annotations

import hashlib
import json
import os
from tempfile import TemporaryDirectory
from pathlib import Path

import httpx
import pytest
import yaml
from hypothesis import example, given, seed, settings, strategies as st

from noesis_brain.publication_drafts import drafts, next_operation
from noesis_brain.rpc.handler import BrainHandler
from noesis_brain.psyche import load_psyche
from noesis_brain.thymos import ThymosTracker
from noesis_brain.telos import TelosManager
from noesis_brain.telos.ledger import GoalLedger
from noesis_brain.telos.profile import GoalProfile
from noesis_brain.wire.client import GridWireClient
from test.test_configured_civic_duties import SOPHIA
from test.test_publication_closure_properties import DRAFT, SCOPE, RECEIPT, BINDING, SEED


def draft_for(i, *, scope=SCOPE):
    key = f"a0000000-0000-0000-0000-{i:012d}"
    work = f"b0000000-0000-0000-0000-{i:012d}"
    content = hashlib.sha256(
        f"Work Card {work} was independently verified and completed (revision 2).".encode()
    ).hexdigest()
    return {
        **DRAFT,
        "send_key": key,
        "work_id": work,
        "content_hash": content,
        "grid_name": scope[0],
        "grid_origin": scope[1],
        "sender": scope[2],
    }


@seed(SEED)
@example(2, [("select", 0), ("select", 0)])
@settings(max_examples=int(os.getenv("PBT_CASES", "1000")), deadline=None, database=None)
@given(
    st.integers(1, 5),
    st.lists(
        st.tuples(st.sampled_from(["select", "revoke", "foreign"]), st.integers(0, 4)),
        min_size=1,
        max_size=12,
    ),
)
def test_per_identity_cursor(n, ops):
    """P-PYGOALPUBSCHED-01: no single held or stale key starves other exact scoped grants."""
    with TemporaryDirectory() as folder:
        ledger = GoalLedger(Path(folder), "fixture")
        p = GoalProfile(
            ledger._conn, "fixture", TelosManager.from_yaml({"short_term": ["private goal"]})
        )
        rows = [draft_for(i) for i in range(n)]
        for row in rows:
            drafts(p, SCOPE, {"action": "save", **row})
        foreign = ("other", SCOPE[1], SCOPE[2])
        drafts(p, foreign, {"action": "save", **draft_for(99, scope=foreign)})
        cursor = -1
        revoked = set()
        for operation, index in ops:
            if operation == "revoke" and index < n:
                drafts(
                    p,
                    SCOPE,
                    {"action": "revoke", "did": "fixture", "send_key": rows[index]["send_key"]},
                )
                revoked.add(index)
            elif operation == "foreign":
                assert next_operation(p, foreign) == (
                    draft_for(99, scope=foreign)["send_key"],
                    "publish",
                )
                cursor = 99
            elif operation == "select":
                cursor = (cursor + 1) % n if cursor < n else 0
                assert next_operation(p, SCOPE) == (
                    rows[cursor]["send_key"],
                    "withdraw" if cursor in revoked else "publish",
                )
        p.conn.close()


@pytest.mark.asyncio
async def test_actual_scheduler_fair_lost_receipt_and_withdrawal(tmp_path):
    data = yaml.safe_load(SOPHIA.read_text())
    h = BrainHandler(
        psyche=load_psyche(data=data),
        thymos=ThymosTracker.from_yaml(data.get("thymos", {})),
        telos=TelosManager.from_yaml({"short_term": ["private goal"]}),
        llm=None,
        did="fixture",
        ledger_db_dir=tmp_path,
        governance_db_dir=tmp_path,
        configured_civic=True,
    )
    p = h._goal_profile
    assert p is not None
    a, b = draft_for(1), draft_for(2)
    drafts(p, SCOPE, {"action": "save", **a})
    drafts(p, SCOPE, {"action": "save", **b})
    binding = {k: b[k] for k in BINDING}
    receipt = {**RECEIPT, "send_key": b["send_key"], "content_hash": b["content_hash"]}
    active = False
    published = False
    revoked = False
    calls = []

    class Identity:
        _civic_did = SCOPE[2]

        def get_valid_token(self):
            return "fixture-bearer"

    def respond(req):
        nonlocal published, revoked
        assert (
            req.url.path == "/api/v1/civic/community-publisher"
            and req.headers["authorization"] == "Bearer fixture-bearer"
        )
        body = json.loads(req.content)
        calls.append(body)
        assert "goal_id" not in body and "did" not in body
        if body["send_key"] == a["send_key"]:
            return httpx.Response(404, json={"error": "no_consent"})
        assert body["send_key"] == b["send_key"]
        if body["action"] == "publish":
            assert (
                body == {"action": "publish", "revision": 1, **binding}
                and not published
                and not revoked
            )
            published = True
            raise httpx.ReadTimeout("lost publish reply")
        if body["action"] == "withdraw":
            assert body == {"action": "withdraw", "revision": 1, **binding}
            revoked = True
            raise httpx.ReadTimeout("lost withdrawal reply")
        return httpx.Response(
            200,
            json={
                "consent": {
                    **binding,
                    "state": "revoked" if revoked else "approved",
                    "revision": 2 if revoked else 1,
                    "approved_tick": 10,
                },
                "receipt": receipt if published else None,
            },
        )

    wire = GridWireClient(grid_url=SCOPE[1], token_manager=Identity(), brain_did="fixture")
    wire._independent_client = httpx.AsyncClient(
        transport=httpx.MockTransport(respond), follow_redirects=False
    )
    h._grid_wire_client = wire

    async def step():
        h.start_configured_publication(wire, h._civic_revision, lambda: active)
        if h._publication_task:
            await h._publication_task

    try:
        await step()
        assert calls == []
        active = True
        await step()
        await step()
        assert published and calls[-1]["action"] == "publish"
        drafts(p, SCOPE, {"action": "revoke", "did": "fixture", "send_key": b["send_key"]})
        await step()
        await step()
        assert revoked
        await step()
        await step()
        row = next(r for r in drafts(p, SCOPE)["drafts"] if r["send_key"] == b["send_key"])
        assert (
            row["closure_state"] == "confirmed"
            and row["send_state"] == "confirmed"
            and row["closure_receipt"] == row["send_receipt"] == receipt
        )
        await step()
        await step()
        assert (
            sum(c["action"] == "publish" for c in calls) == 1
            and sum(c["action"] == "withdraw" for c in calls) == 1
        )
        assert "private goal" not in json.dumps(calls)
    finally:
        await wire.aclose()
        p.conn.close()


def test_closed_receipt_conflict_is_immutable(tmp_path):
    from noesis_brain.publication_drafts import confirm_closure, record_publication
    from test.test_publication_closure_properties import profile

    p = profile(tmp_path)
    revoked = {
        "consent": {**BINDING, "state": "revoked", "revision": 2, "approved_tick": 10},
        "receipt": None,
    }
    assert confirm_closure(p, SCOPE, DRAFT["send_key"], DRAFT, revoked)
    contradictory = {**revoked, "receipt": RECEIPT}
    assert not confirm_closure(p, SCOPE, DRAFT["send_key"], DRAFT, contradictory)
    assert not record_publication(p, SCOPE, DRAFT, contradictory)
    row = drafts(p, SCOPE)["drafts"][0]
    assert (
        row["closure_state"] == "confirmed"
        and row["closure_receipt"] is None
        and row["send_receipt"] is None
    )
    p.conn.close()
