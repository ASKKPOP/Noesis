from __future__ import annotations

import hashlib
import os
from pathlib import Path
from tempfile import TemporaryDirectory

import pytest
from hypothesis import given, seed, settings, strategies as st

from noesis_brain.publication_drafts import drafts
from noesis_brain.telos.ledger import GoalLedger
from noesis_brain.telos.manager import TelosManager
from noesis_brain.telos.profile import GoalProfile

SEED = int(os.environ.get("PBT_SEED", "1729"))
CASES = int(os.environ.get("PBT_CASES", "1000"))
SCOPE = ("genesis", "https://example.invalid", "did:civic:noesis:fixture")
WORK = "a0000000-0000-0000-0000-000000000001"
KEY = "a0000000-0000-0000-0000-000000000002"
COMMUNITY = "a0000000-0000-0000-0000-000000000003"


def command():
    content = hashlib.sha256(
        f"Work Card {WORK} was independently verified and completed (revision 2).".encode()
    ).hexdigest()
    return {
        "action": "save",
        "did": "fixture",
        "goal_id": "g-1",
        "goal_revision": 1,
        "grid_name": SCOPE[0],
        "grid_origin": SCOPE[1],
        "sender": SCOPE[2],
        "community_id": COMMUNITY,
        "work_id": WORK,
        "work_revision": 2,
        "send_key": KEY,
        "content_hash": content,
        "charter_hash": "0" * 64,
        "policy": "work-completion-v1",
        "expiry_tick": 480,
    }


@seed(SEED)
@settings(max_examples=CASES, deadline=None, database=None)
@given(
    st.lists(
        st.sampled_from(["save", "edit", "revoke", "foreign", "changed", "dismiss", "restart"]),
        min_size=1,
        max_size=12,
    )
)
def test_owner_draft_sequences(ops):
    """P-GOALPUBLISH-03: actual SQLite draft state and current profile revision."""
    with TemporaryDirectory() as folder:
        config = TelosManager.from_yaml({"short_term": ["private goal"]})
        ledger = GoalLedger(Path(folder), "fixture")
        profile = GoalProfile(ledger._conn, "fixture", config)
        saved = False
        revoked = False
        current = True
        for op in ops:
            if op == "save":
                if not current:
                    with pytest.raises(ValueError):
                        drafts(profile, SCOPE, command())
                else:
                    drafts(profile, SCOPE, command())
                    saved = True
            elif op == "foreign":
                with pytest.raises(ValueError):
                    drafts(profile, ("foreign", SCOPE[1], SCOPE[2]), command())
            elif op == "changed":
                with pytest.raises(ValueError):
                    drafts(profile, SCOPE, {**command(), "content_hash": "1" * 64})
            elif op == "revoke" and saved:
                drafts(profile, SCOPE, {"action": "revoke", "did": "fixture", "send_key": KEY})
                revoked = True
            elif op == "edit" or op == "dismiss":

                def change(manager, op=op):
                    g = manager.all_goals()[0]
                    if op == "edit":
                        g.priority = 0.99
                    else:
                        g.abandon()

                profile.change(profile.manager.revision, change)
                current = False
            elif op == "restart":
                ledger._conn.close()
                ledger = GoalLedger(Path(folder), "fixture")
                profile = GoalProfile(ledger._conn, "fixture", config)
            result = drafts(profile, SCOPE)
            assert result["publication_active"] is False
            assert len(result["drafts"]) == int(saved)
            if saved:
                assert result["drafts"][0]["state"] == (
                    "revoked" if revoked else "draft" if current else "held"
                )
        ledger._conn.close()


@pytest.mark.asyncio
async def test_owner_http_draft_stays_local(tmp_path):
    from aiohttp.test_utils import TestClient, TestServer
    from test.peer_inbox_support import make_handler
    from noesis_brain.http.server import BrainHttpServer

    handler = make_handler("fixture", ledger_db_dir=tmp_path)
    server = BrainHttpServer(handler, "fixture-secret", 0)
    async with TestClient(TestServer(server._app)) as client:
        assert (await client.get("/local/publication-drafts")).status == 401
        headers = {"X-Brain-Secret": "fixture-secret"}
        response = await client.get("/local/publication-drafts", headers=headers)
        assert response.status == 200
        assert (await response.json())["publication_active"] is False
        assert (
            await client.post("/local/publication-drafts", headers=headers, json=command())
        ).status == 409
        response = await client.get("/local/publication-drafts", headers=headers)
        assert (await response.json())["drafts"] == []
