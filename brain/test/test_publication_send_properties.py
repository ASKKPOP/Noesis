from __future__ import annotations

import json
from tempfile import TemporaryDirectory

import httpx
import pytest
from hypothesis import example, given, seed, settings, strategies as st
from noesis_brain.publication_drafts import (
    claim_publication,
    drafts,
    record_publication,
    remote_closure,
)
from noesis_brain.wire.client import GridWireClient
from test.test_publication_closure_properties import (
    BINDING,
    DRAFT,
    KEY,
    POST,
    RECEIPT,
    SCOPE,
    SEED,
    profile,
)


@seed(SEED)
@settings(max_examples=1000, deadline=None, database=None)
@given(
    st.lists(
        st.sampled_from(["claim", "edit", "revoke", "read", "foreign"]), min_size=1, max_size=12
    )
)
def test_durable_one_use(ops):
    """P-GOALPUBSEND-01 actual SQLite exact key claim."""
    with TemporaryDirectory() as folder:
        p = profile(folder)
        spent = False
        current = True
        for op in ops:
            if op == "claim":
                assert claim_publication(p, SCOPE, DRAFT) == (current and not spent)
                spent = spent or current
            elif op == "edit":
                p.change(p.manager.revision, lambda m: setattr(m.all_goals()[0], "priority", 0.99))
                current = False
            elif op == "revoke":
                drafts(p, SCOPE, {"action": "revoke", "did": "fixture", "send_key": KEY})
                current = False
            elif op == "foreign":
                assert not claim_publication(p, ("foreign", SCOPE[1], SCOPE[2]), DRAFT)
            assert drafts(p, SCOPE)["drafts"][0]["send_state"] == ("pending" if spent else "none")
        p.conn.close()


@seed(SEED)
@settings(max_examples=10000, deadline=None, database=None)
@example(False, True, True, True, 1)
@given(
    st.booleans(),
    st.booleans(),
    st.booleans(),
    st.booleans(),
    st.integers(min_value=1, max_value=2**52),
)
def test_remote_status_exactness(sender, key, revision, receipt, other):
    """P-GOALPUBSEND-01 exact approved prior binding and valid historical receipt."""
    status = {
        "consent": {
            **BINDING,
            "sender": SCOPE[2] if sender else "foreign",
            "send_key": KEY if key else POST,
            "approved_tick": 10,
            "revision": 1 if revision else other + 1,
            "state": "approved",
        },
        "receipt": {**RECEIPT, "send_key": KEY if receipt else POST},
    }
    assert (remote_closure(DRAFT, status) is not None) == (sender and key and revision and receipt)


@pytest.mark.asyncio
async def test_authenticated_send_lost_reply_and_pause(tmp_path, monkeypatch):
    import noesis_brain.publication_drafts as publication

    p = profile(tmp_path)
    calls = []
    published = False
    policy = True
    pause_after_status = False

    class Identity:
        _civic_did = SCOPE[2]

        def get_valid_token(self):
            return "fixture-bearer"

    def respond(req):
        nonlocal published, policy
        assert req.method == "POST" and req.url.path == "/api/v1/civic/community-publisher"
        assert req.headers["authorization"] == "Bearer fixture-bearer"
        body = json.loads(req.content)
        calls.append(body)
        if body["action"] == "publish":
            assert body == {**BINDING, "action": "publish", "revision": 1}
            published = True
            raise httpx.ReadTimeout("lost")
        assert body == {"action": "status", "sender": SCOPE[2], "send_key": KEY}
        if pause_after_status:
            policy = False
        return httpx.Response(
            200,
            json={
                "consent": {**BINDING, "state": "approved", "revision": 1, "approved_tick": 10},
                "receipt": RECEIPT if published else None,
            },
        )

    wire = GridWireClient(grid_url=SCOPE[1], token_manager=Identity(), brain_did="fixture")
    wire._independent_client = httpx.AsyncClient(
        transport=httpx.MockTransport(respond), follow_redirects=False
    )
    try:
        assert (
            await wire.configured_publication_tick(p, SCOPE[0], KEY, lambda: policy) == "inactive"
        )
        assert not calls
        monkeypatch.setattr(publication, "signed_publication_readiness", lambda: True)
        pause_after_status = True
        assert await wire.configured_publication_tick(p, SCOPE[0], KEY, lambda: policy) == "held"
        assert drafts(p, SCOPE)["drafts"][0]["send_state"] == "none"
        pause_after_status = False
        policy = True
        assert await wire.configured_publication_tick(p, SCOPE[0], KEY, lambda: policy) == "pending"
        assert drafts(p, SCOPE)["drafts"][0]["send_state"] == "pending"
        p.change(p.manager.revision, lambda m: setattr(m.all_goals()[0], "priority", 0.99))
        assert (
            await wire.configured_publication_tick(p, SCOPE[0], KEY, lambda: policy) == "published"
        )
        assert (
            await wire.configured_publication_tick(p, SCOPE[0], KEY, lambda: policy) == "published"
        )
        result = drafts(p, SCOPE)["drafts"][0]
        assert result["send_receipt"] == RECEIPT
        assert [b["action"] for b in calls] == ["status", "status", "publish", "status"]
        assert not record_publication(
            p,
            SCOPE,
            DRAFT,
            {
                "consent": {**BINDING, "state": "approved", "revision": 1, "approved_tick": 10},
                "receipt": {**RECEIPT, "post_id": KEY},
            },
        )
        assert "private goal" not in str(calls)
    finally:
        await wire.aclose()
        p.conn.close()
