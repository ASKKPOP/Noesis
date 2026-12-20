from __future__ import annotations

import hashlib
import os
from pathlib import Path
from tempfile import TemporaryDirectory
import httpx
import pytest
from hypothesis import example, given, seed, settings, strategies as st

from noesis_brain.publication_drafts import drafts, closure_draft, remote_closure
from noesis_brain.telos.ledger import GoalLedger
from noesis_brain.telos.manager import TelosManager
from noesis_brain.telos.profile import GoalProfile
from noesis_brain.wire.client import GridWireClient

SEED = int(os.getenv("PBT_SEED", "1729"))
SCOPE = ("genesis", "https://example.invalid", "did:civic:noesis:fixture")
WORK = "a0000000-0000-0000-0000-000000000001"
KEY = "a0000000-0000-0000-0000-000000000002"
COMM = "a0000000-0000-0000-0000-000000000003"
POST = "a0000000-0000-0000-0000-000000000004"
CONTENT = hashlib.sha256(
    f"Work Card {WORK} was independently verified and completed (revision 2).".encode()
).hexdigest()
BINDING = {
    "sender": SCOPE[2],
    "community_id": COMM,
    "work_id": WORK,
    "work_revision": 2,
    "send_key": KEY,
    "content_hash": CONTENT,
    "charter_hash": "0" * 64,
    "policy": "work-completion-v1",
    "expiry_tick": 500,
}
DRAFT = {
    **BINDING,
    "did": "fixture",
    "goal_id": "g-1",
    "goal_revision": 1,
    "grid_name": SCOPE[0],
    "grid_origin": SCOPE[1],
}
RECEIPT = {"send_key": KEY, "post_id": POST, "posted_tick": 20, "content_hash": CONTENT}


def profile(folder):
    ledger = GoalLedger(Path(folder), "fixture")
    p = GoalProfile(
        ledger._conn, "fixture", TelosManager.from_yaml({"short_term": ["private goal"]})
    )
    drafts(p, SCOPE, {"action": "save", **DRAFT})
    return p


@seed(SEED)
@settings(max_examples=1000, deadline=None, database=None)
@given(
    st.lists(
        st.sampled_from(["edit", "revoke", "foreign", "restart", "read"]), min_size=1, max_size=10
    )
)
def test_durable_goal_closure(ops):
    """P-GOALPUBCLOSE-02 durable stale or revoked draft obligation."""
    with TemporaryDirectory() as folder:
        p = profile(folder)
        stale = False
        for op in ops:
            if op == "edit":
                p.change(p.manager.revision, lambda m: setattr(m.all_goals()[0], "priority", 0.99))
                stale = True
            elif op == "revoke":
                drafts(p, SCOPE, {"action": "revoke", "did": "fixture", "send_key": KEY})
                stale = True
            elif op == "foreign":
                assert closure_draft(p, ("other", SCOPE[1], SCOPE[2]), KEY) is None
            elif op == "restart":
                p.conn.close()
                ledger = GoalLedger(Path(folder), "fixture")
                p = GoalProfile(
                    ledger._conn, "fixture", TelosManager.from_yaml({"short_term": ["different"]})
                )
            result = drafts(p, SCOPE)
            assert result["drafts"][0]["closure_state"] == ("pending" if stale else "none")
            assert (closure_draft(p, SCOPE, KEY) is not None) == stale
        p.conn.close()


@seed(SEED)
@settings(max_examples=10000, deadline=None, database=None)
@example(False, True, True, True, True, 501)
@given(st.booleans(), st.booleans(), st.booleans(), st.booleans(), st.booleans(), st.integers(min_value=500, max_value=2**52))
def test_exact_remote_closure(sender, key, revision, content, time, expired_tick):
    """P-GOALPUBCLOSE-02 no mismatched status or receipt can acknowledge closure."""
    response = {
        "consent": {
            **BINDING,
            "sender": SCOPE[2] if sender else "foreign",
            "send_key": KEY if key else POST,
            "approved_tick": 10,
            "revision": 2 if revision else 3,
            "state": "revoked",
        },
        "receipt": {
            **RECEIPT,
            "content_hash": CONTENT if content else "changed",
            "posted_tick": 20 if time else expired_tick,
        },
    }
    assert (remote_closure(DRAFT, response) is not None) == (
        sender and key and revision and content and time
    )


@pytest.mark.asyncio
async def test_actual_auth_withdraw_lost_reply_and_prior_receipt(tmp_path):
    p = profile(tmp_path)
    calls = []
    revoked = False

    class Identity:
        _civic_did = SCOPE[2]

        def get_valid_token(self):
            return "fixture-bearer"

    def respond(req):
        nonlocal revoked
        import json

        assert req.method == "POST" and req.url.path == "/api/v1/civic/community-publisher"
        assert req.headers.get("authorization") == "Bearer fixture-bearer"
        b = json.loads(req.content)
        calls.append(b)
        assert b["action"] in {"status", "withdraw"}
        if b["action"] == "withdraw":
            assert b == {**BINDING, "action": "withdraw", "revision": 1}
            revoked = True
            raise httpx.ReadTimeout("reply lost")
        return httpx.Response(
            200,
            json={
                "consent": {
                    **BINDING,
                    "approved_tick": 10,
                    "revision": 2 if revoked else 1,
                    "state": "revoked" if revoked else "approved",
                },
                "receipt": RECEIPT,
            },
        )

    wire = GridWireClient(grid_url=SCOPE[1], token_manager=Identity(), brain_did="fixture")
    wire._independent_client = httpx.AsyncClient(
        transport=httpx.MockTransport(respond), follow_redirects=False
    )
    try:
        assert await wire.reconcile_publication_closure(p, SCOPE[0], KEY, activated=True) == "held"
        p.change(p.manager.revision, lambda m: setattr(m.all_goals()[0], "priority", 0.99))
        assert (
            await wire.reconcile_publication_closure(p, SCOPE[0], KEY, activated=False)
            == "inactive"
        )
        assert not calls
        assert (
            await wire.reconcile_publication_closure(p, SCOPE[0], KEY, activated=True) == "pending"
        )
        assert (
            await wire.reconcile_publication_closure(p, SCOPE[0], KEY, activated=True) == "revoked"
        )
        assert (
            await wire.reconcile_publication_closure(p, SCOPE[0], KEY, activated=True) == "revoked"
        )
        result = drafts(p, SCOPE)["drafts"][0]
        assert result["closure_state"] == "confirmed" and result["closure_receipt"] == RECEIPT
        assert [b["action"] for b in calls] == ["status", "withdraw", "status"]
        assert "private goal" not in str(calls) and "g-1" not in str(calls)
    finally:
        await wire.aclose()
        p.conn.close()
