"""W3b — GridWireClient economic sight + dispatch.

The Brain gains economic perception (read its balance / dues / open RFPs) and a
real dispatch method for economic actions (the W3 route table had no POSTer).
All reads are non-fatal: any error returns an empty value, never raises.
"""
from __future__ import annotations

from unittest.mock import AsyncMock, MagicMock

import httpx
import pytest

from noesis_brain.rpc.types import ActionType, build_economic_action

pytestmark = pytest.mark.usefixtures("stage0_open")


def _make_client(*, get_status=200, get_json=None, post_status=200, raise_exc=None):
    from noesis_brain.wire.client import GridWireClient

    token_mgr = MagicMock()
    token_mgr.get_valid_token.return_value = "test-jwt-token"
    wire = GridWireClient(
        grid_url="https://grid.noesis.test",
        token_manager=token_mgr,
        brain_did="did:noesis:nous:test",
    )
    mock_http = AsyncMock()
    if raise_exc is not None:
        mock_http.get = AsyncMock(side_effect=raise_exc)
        mock_http.post = AsyncMock(side_effect=raise_exc)
    else:
        get_resp = MagicMock(); get_resp.status_code = get_status; get_resp.json.return_value = get_json or {}
        post_resp = MagicMock(); post_resp.status_code = post_status; post_resp.json.return_value = {}
        mock_http.get = AsyncMock(return_value=get_resp)
        mock_http.post = AsyncMock(return_value=post_resp)
    wire._client = mock_http
    return wire, mock_http


# ── Reads ────────────────────────────────────────────────────────────────────
@pytest.mark.asyncio
async def test_fetch_account_returns_balance_dict():
    wire, http = _make_client(get_json={"civic_did": "did:civic:noesis:a", "balance_wei": "1000"})
    out = await wire.fetch_account()
    assert out == {"civic_did": "did:civic:noesis:a", "balance_wei": "1000"}
    url = http.get.call_args[0][0]
    assert url.endswith("/api/v1/civic/account")
    assert http.get.call_args.kwargs["headers"]["Authorization"] == "Bearer test-jwt-token"


@pytest.mark.asyncio
async def test_fetch_dues_returns_list():
    wire, _ = _make_client(get_json={"dues": [{"due_id": "d1", "amount_wei": "500", "status": "assessed"}], "count": 1})
    out = await wire.fetch_dues()
    assert isinstance(out, list) and out[0]["due_id"] == "d1"


@pytest.mark.asyncio
async def test_fetch_open_rfps_returns_list():
    wire, http = _make_client(get_json={"notices": [{"notice_id": "n1", "budget_wei": "400", "status": "open"}], "count": 1})
    out = await wire.fetch_open_rfps()
    assert out[0]["notice_id"] == "n1"
    assert http.get.call_args[0][0].endswith("/api/v1/procurement/notices")


@pytest.mark.asyncio
async def test_fetch_grids_returns_join_list():
    wire, http = _make_client(get_json={"grids": [
        {"grid_id": "genesis", "name": "Genesis", "polis": "Genesis Polis", "status": "active", "celestial_body": "Earth-orbit"},
    ], "count": 1})
    out = await wire.fetch_grids()
    assert out[0]["name"] == "Genesis" and out[0]["polis"] == "Genesis Polis"
    assert http.get.call_args[0][0].endswith("/api/v1/portal/grids")


@pytest.mark.asyncio
async def test_fetch_parcels_returns_world_model():
    wire, http = _make_client(get_json={"parcels": [
        {"zone": "business", "ring": 2, "status": "unsold", "owner_civic_did_hash": None, "structure": None},
    ], "count": 1})
    out = await wire.fetch_parcels()
    assert out[0]["zone"] == "business"
    assert http.get.call_args[0][0].endswith("/api/v1/civic/parcels")


@pytest.mark.asyncio
async def test_fetch_objects_returns_built_world():
    wire, http = _make_client(get_json={"objects": [
        {"object_id": "o1", "function_type": "energy", "zone": "infrastructure", "status": "active"},
    ], "count": 1})
    out = await wire.fetch_objects()
    assert out[0]["object_id"] == "o1" and out[0]["function_type"] == "energy"
    assert http.get.call_args[0][0].endswith("/api/v1/orbital/objects")


@pytest.mark.asyncio
async def test_fetch_grid_recommendations_returns_grid_ids():
    wire, http = _make_client(get_json={"grid_ids": ["moon", "genesis"], "count": 2})
    out = await wire.fetch_grid_recommendations()
    assert out == ["moon", "genesis"]
    assert http.get.call_args[0][0].endswith("/api/v1/civic/grid-recommendations")


@pytest.mark.asyncio
async def test_reads_are_non_fatal_on_transport_error():
    wire, _ = _make_client(raise_exc=httpx.ConnectError("boom"))
    assert await wire.fetch_account() == {}
    assert await wire.fetch_dues() == []
    assert await wire.fetch_open_rfps() == []
    assert await wire.fetch_grids() == []
    assert await wire.fetch_parcels() == []
    assert await wire.fetch_objects() == []
    assert await wire.fetch_grid_recommendations() == []


@pytest.mark.asyncio
async def test_reads_are_non_fatal_on_non_2xx():
    wire, _ = _make_client(get_status=503)
    assert await wire.fetch_account() == {}
    assert await wire.fetch_dues() == []


# ── Dispatch ─────────────────────────────────────────────────────────────────
@pytest.mark.asyncio
async def test_post_economic_action_pay_due_posts_to_route_with_method_body():
    wire, http = _make_client(post_status=200)
    action = build_economic_action(ActionType.PAY_DUE, due_id="11111111-1111-4111-8111-111111111111", method="wei")
    ok = await wire.post_economic_action(action)
    assert ok is True
    url = http.post.call_args[0][0]
    assert url.endswith("/api/v1/civic/dues/11111111-1111-4111-8111-111111111111/pay")
    # due_id is a PATH param → must NOT be in the JSON body; method IS the body.
    body = http.post.call_args.kwargs["json"]
    assert body == {"method": "wei"}
    assert http.post.call_args.kwargs["headers"]["Authorization"] == "Bearer test-jwt-token"


@pytest.mark.asyncio
async def test_post_economic_action_bid_rfp_posts_price_and_spec_body():
    wire, http = _make_client(post_status=200)
    action = build_economic_action(
        ActionType.BID_RFP, notice_id="22222222-2222-4222-8222-222222222222",
        price_wei="300", artifact_spec="solar array",
    )
    ok = await wire.post_economic_action(action)
    assert ok is True
    url = http.post.call_args[0][0]
    assert url.endswith("/api/v1/procurement/notices/22222222-2222-4222-8222-222222222222/bids")
    body = http.post.call_args.kwargs["json"]
    assert body == {"price_wei": "300", "artifact_spec": "solar array"}


@pytest.mark.asyncio
async def test_post_economic_action_returns_false_on_non_2xx():
    wire, _ = _make_client(post_status=402)
    action = build_economic_action(ActionType.PAY_DUE, due_id="11111111-1111-4111-8111-111111111111", method="wei")
    assert await wire.post_economic_action(action) is False


@pytest.mark.asyncio
async def test_post_economic_action_non_fatal_on_transport_error():
    wire, _ = _make_client(raise_exc=httpx.ConnectError("boom"))
    action = build_economic_action(ActionType.PAY_DUE, due_id="11111111-1111-4111-8111-111111111111", method="wei")
    assert await wire.post_economic_action(action) is False


# ── Brain inbox ──────────────────────────────────────────────────────────────
@pytest.mark.asyncio
async def test_fetch_conversation_inbox_returns_threads():
    threads = [{"human_did": "did:noesis:human:0xabc", "messages": [{"sender": "human", "text": "hi", "tick": 1}]}]
    wire, http = _make_client(get_json={"threads": threads, "count": 1})
    assert await wire.fetch_conversation_inbox() == threads
    assert http.get.call_args[0][0].endswith("/api/v1/civic/conversation-inbox")


@pytest.mark.asyncio
async def test_post_conversation_reply_posts_body_and_is_non_fatal():
    wire, http = _make_client(post_status=200)
    assert await wire.post_conversation_reply("did:noesis:human:0xabc", "hello") is True
    assert http.post.call_args[0][0].endswith("/api/v1/civic/conversation-inbox/reply")
    assert http.post.call_args.kwargs["json"] == {"human_did": "did:noesis:human:0xabc", "text": "hello"}

    wire, _ = _make_client(raise_exc=httpx.ConnectError("boom"))
    assert await wire.fetch_conversation_inbox() == []
    assert await wire.post_conversation_reply("did:noesis:human:0xabc", "hello") is False


# ── Skill rehearsal referee (physics gate) ───────────────────────────────────
@pytest.mark.asyncio
async def test_physics_environments_and_check():
    wire, http = _make_client(get_json={"environments": [{"name": "Moon", "min_stable_altitude_km": 15}]})
    assert await wire.fetch_physics_environments() == [{"name": "Moon", "min_stable_altitude_km": 15}]
    assert http.get.call_args[0][0].endswith("/api/v1/physics/environments")

    http.post.return_value.json.return_value = {"ok": False, "violations": ["thermal"], "env": "Moon"}
    out = await wire.check_physics({"mass_kg": 1}, "Moon")
    assert out == {"ok": False, "violations": ["thermal"], "env": "Moon"}
    assert http.post.call_args[0][0].endswith("/api/v1/physics/check")
    assert http.post.call_args.kwargs["json"] == {"spec": {"mass_kg": 1}, "env": "Moon"}


@pytest.mark.asyncio
async def test_physics_check_is_none_when_the_grid_is_unreachable():
    wire, _ = _make_client(raise_exc=httpx.ConnectError("down"))
    assert await wire.check_physics({}, "Mars") is None
    assert await wire.fetch_physics_environments() == []


@pytest.mark.asyncio
async def test_fetch_relationships_reads_the_public_ties_route():
    edge = {"counterparty_did": "did:noesis:hermes", "warmth_bucket": "warm", "recency_tick": 9, "edge_hash": "h"}
    wire, http = _make_client(get_json={"edges": [edge]})
    out = await wire.fetch_relationships("did:noesis:sophia")
    assert out == [edge]
    assert http.get.call_args[0][0].endswith("/api/v1/nous/did:noesis:sophia/relationships")


@pytest.mark.asyncio
async def test_fetch_relationships_is_empty_on_error():
    wire, _ = _make_client(get_status=400, get_json={"error": "invalid_did"})
    assert await wire.fetch_relationships("did:civic:noesis:x") == []
    wire, _ = _make_client(raise_exc=httpx.ConnectError("down"))
    assert await wire.fetch_relationships("did:noesis:sophia") == []
