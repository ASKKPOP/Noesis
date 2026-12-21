"""P-PYMARKET-01 real local authorization, configured scheduler and scoped receipt."""

import json
import os
import httpx
import pytest
from aiohttp.test_utils import TestClient, TestServer
from hypothesis import given, seed, settings, strategies as st
from noesis_brain.configured_market import sale_hash, exact_scope, exact_receipt, body
from noesis_brain.http.server import BrainHttpServer
from test.test_configured_civic_duties import (
    CASES_REQUIRED,
    ME,
    VOTER,
    Grid,
    handler,
    local_history,
    local_pause,
    settled,
)

LISTING = "11111111-1111-4111-8111-111111111111"
CHARGE = "22222222-2222-4222-8222-222222222222"
TRIAL = "33333333-3333-4333-8333-333333333333"
LAW = "44444444-4444-4444-8444-444444444444"
APPEAL = "55555555-5555-4555-8555-555555555555"
CASE = "66666666-6666-4666-8666-666666666666"
KEY = "77777777-7777-4777-8777-777777777777"
PRIVATE = "Private owner-reviewed grounds\nFixture only."
SEED = int(os.getenv("PBT_SEED", "1729"))
CASES = int(os.getenv("PBT_CASES", "1000"))


def action(kind):
    return "market_dispute" if kind == "sale_disputed" else "market_confirm_settlement"


def card(now=50, kind="delivery_confirmed"):
    s = dict(
        listing_id=LISTING,
        escrow_id=CHARGE,
        bid_id=TRIAL,
        title=PRIVATE,
        description="reviewed exact terms",
        buyer_civic_did=ME,
        seller_civic_did="did:civic:noesis:other",
        seller_business_did="did:biz:noesis:seller",
        party="buyer",
        amount_wei="1000",
        accepted_at_tick=now,
        buyer_confirmed=False,
        seller_confirmed=True,
        irs_fee_bps=200,
        settlement_timeout_ticks=70,
        zone_parcel_id=None,
        zone_tax_bps=0,
        zone_tax_wei="0",
    )
    return dict(sale=s, sale_sha256=sale_hash(s))


def view(rows, now=100, did=ME):
    return dict(market_cas_version=1, civic_did=did, lifetime_tick=now, sales=rows, count=len(rows))


def grant(revision=0, kind="delivery_confirmed"):
    c = card(kind=kind)
    return dict(
        did=VOTER,
        revision=revision,
        operation_key=KEY,
        listing_id=LISTING,
        expected_sale_sha256=c["sale_sha256"],
        declaration=kind,
        sale=c["sale"],
    )


def receipt(g, now=100):
    dispute = g["declaration"] == "sale_disputed"
    return {
        "receipt": dict(
            market_cas_version=1,
            grid_name="genesis",
            civic_did=ME,
            operation_key=g["operation_key"],
            action=action(g["declaration"]),
            listing_id=LISTING,
            sale_sha256=g["expected_sale_sha256"],
            party="buyer",
            declaration=g["declaration"],
            applied_lifetime_tick=now,
            status="disputed" if dispute else "settled",
            seller_payout_wei="0" if dispute else "980",
            irs_fee_wei="0" if dispute else "20",
            zone_tax_wei="0",
            dispute_id=APPEAL if dispute else None,
            investigation_id=CASE if dispute else None,
        )
    }


@pytest.fixture(scope="module", autouse=True)
def show_seed(pytestconfig):
    pytestconfig.get_terminal_writer().line(f"[P-PYMARKET-01] seed={SEED} cases={CASES}")


# P-PYMARKET-01
@seed(SEED)
@settings(max_examples=CASES, deadline=None, database=None)
@given(
    st.integers(0, 200),
    st.booleans(),
    st.booleans(),
    st.sampled_from(["delivery_confirmed", "sale_disputed"]),
)
def test_generated_market(now, actor, source, kind):
    g = grant(kind=kind)
    v = view([card()], now, ME if actor else "did:civic:noesis:other")
    if not source:
        v["sales"][0]["sale_sha256"] = "a" * 64
    assert (exact_scope(v, ME, g) == now) == (actor and source and 50 <= now <= 120)
    assert exact_receipt(receipt(g, now), "genesis", ME, g, 50) == (50 <= now <= 120)
    assert not exact_receipt(receipt(g, now), "other-grid", ME, g, 50)


class MarketGrid(Grid):
    def __init__(self, kind="delivery_confirmed"):
        self.kind = kind
        super().__init__(iou=True)
        self.values["ious"]["i_owe"] = []
        self.eligible = True
        self.active = True
        self.market_mode = "ok"
        self.market_posts = []
        self.receipt = None
        self.now = 100

    def respond(self, req):
        if req.url.path not in (
            "/api/v1/market/settlement/mine",
            f"/api/v1/market/listing/{LISTING}/confirm-settlement",
            f"/api/v1/market/listing/{LISTING}/dispute",
        ):
            return super().respond(req)
        assert req.headers.get("authorization") == "Bearer fixture"
        if req.method == "GET":
            assert req.url.params["market_cas"] == "1"
            if self.market_mode == "unavailable":
                return httpx.Response(503, json={"error": "market_unavailable"})
            if not self.active:
                return httpx.Response(403, json={"error": "market_role_required"})
            if "receipt_operation_key" in req.url.params:
                assert req.url.params["receipt_operation_key"] == KEY
                return (
                    httpx.Response(200, json=self.receipt)
                    if self.receipt
                    else httpx.Response(404, json={"error": "market_receipt_not_found"})
                )
            if "listing_id" in req.url.params:
                assert req.url.params["listing_id"] == LISTING
            return (
                httpx.Response(
                    200, json=view([card(kind=self.kind)] if self.eligible else [], self.now)
                )
                if self.eligible or "listing_id" not in req.url.params
                else httpx.Response(404, json={"error": "unknown_own_sanction"})
            )
        g = json.loads(req.content)
        assert g == body(grant(kind=self.kind))
        assert req.url.path.endswith(
            "dispute" if self.kind == "sale_disputed" else "confirm-settlement"
        )
        assert self.active and self.eligible and self.receipt is None
        self.market_posts.append(g)
        if self.market_mode == "pre-fail":
            raise httpx.ConnectError("fixture transport failed")
        self.receipt = receipt(grant(kind=self.kind), self.now)
        self.eligible = False
        if self.market_mode == "lost":
            raise httpx.ReadTimeout("fixture lost receipt")
        return httpx.Response(201, json=self.receipt)


async def approve(h, g, kind="delivery_confirmed"):
    async with TestClient(TestServer(BrainHttpServer(h, "fixture-secret", 0)._app)) as c:
        assert (await c.get("/local/autonomy/market")).status == 401
        headers = {"X-Brain-Secret": "fixture-secret"}
        review = await c.get("/local/autonomy/market", headers=headers)
        assert review.status == 200 and (await review.json())["observation"]["sales"] == [
            card(kind=kind)
        ]
        assert (
            await c.post("/local/autonomy/market", json={**g, "did": "other"}, headers=headers)
        ).status == 409
        assert (
            await c.post(
                "/local/autonomy/market",
                json={**g, "expected_sale_sha256": "a" * 64},
                headers=headers,
            )
        ).status == 409
        response = await c.post("/local/autonomy/market", json=g, headers=headers)
        assert response.status == 200 and (await response.json())["status"] == "ready"


async def step(h, t):
    await h.on_tick({"tick": t})
    await settled(h)
    if h._market_task:
        await h._market_task


@pytest.mark.asyncio
@pytest.mark.parametrize("case", [c for c in CASES_REQUIRED])
@pytest.mark.parametrize("kind", ["delivery_confirmed", "sale_disputed"])
async def test_stage0_market(tmp_path, case, kind):
    grid = MarketGrid(kind)
    h = handler(tmp_path, grid.wire)
    try:
        await approve(h, grant(kind=kind), kind)
        if case == "wrong-role":
            grid.active = False
        elif case in ("unavailable", "alert-delivery"):
            grid.market_mode = "unavailable"
        elif case == "pause":
            await local_pause(h, True)
        elif case in ("restart", "reconciliation"):
            grid.market_mode = "lost"
        elif case in ("retry", "rollback"):
            grid.market_mode = "pre-fail"
        elif case == "expiry":
            grid.now = 121
        elif case == "near-deadline":
            grid.now = 120
        await step(h, 100)
        if case in ("wrong-role", "unavailable", "alert-delivery", "expiry", "pause"):
            assert not grid.market_posts
            if case != "pause":
                assert any(
                    r["task"] == action(kind) and r["state"] == "blocked"
                    for r in await local_history(h)
                )
        elif case in ("restart", "reconciliation", "retry", "rollback"):
            assert len(grid.market_posts) == 1 and h._market.load()["phase"] == "sent"
            if case == "restart":
                h = handler(tmp_path, grid.wire)
            if case == "rollback":
                await local_pause(h, True)
                await step(h, 110)
                assert len(grid.market_posts) == 1
                h = handler(tmp_path, grid.wire)
                await local_pause(h, False)
                grid.market_mode = "ok"
                await step(h, 120)
                assert len(grid.market_posts) == 1
                await approve(h, grant(h.civic_autonomy()["revision"], kind), kind)
            grid.market_mode = "ok"
            await step(h, 130)
            assert len(grid.market_posts) == (2 if case in ("retry", "rollback") else 1)
            assert h._market.load()["phase"] == "done"
        else:
            assert len(grid.market_posts) == 1 and h._market.load()["phase"] == "done"
        history = await local_history(h)
        assert PRIVATE not in json.dumps(history)
        if h._market.load()["phase"] == "done":
            assert PRIVATE not in (tmp_path / "market-authority.json").read_text()
        print("NOESIS_STAGE0_FIXTURE_PASS", action(kind), case)
    finally:
        await grid.client.aclose()
