"""P-PYAPPEAL-01/02 real local authorization, configured scheduler and scoped receipt."""

import json
import os
import uuid
import httpx
import pytest
from aiohttp.test_utils import TestClient, TestServer
from hypothesis import given, seed, settings, strategies as st
from noesis_brain.configured_appeal import hash_text, exact_scope, exact_receipt, valid_grant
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

SANCTION = "11111111-1111-4111-8111-111111111111"
CHARGE = "22222222-2222-4222-8222-222222222222"
TRIAL = "33333333-3333-4333-8333-333333333333"
LAW = "44444444-4444-4444-8444-444444444444"
APPEAL = "55555555-5555-4555-8555-555555555555"
CASE = "66666666-6666-4666-8666-666666666666"
KEY = "77777777-7777-4777-8777-777777777777"
GROUNDS = "Private owner-reviewed grounds\nFixture only."
SEED = int(os.getenv("PBT_SEED", "1729"))
CASES = int(os.getenv("PBT_CASES", "1000"))


def card(now=50, kind="warning"):
    s = dict(
        sanction_id=SANCTION,
        charge_id=CHARGE,
        trial_case_id=TRIAL,
        sanction_type=kind,
        alleged_law_id=LAW,
        executed_tick=now,
    )
    return dict(sanction=s, sanction_sha256=hash_text(json.dumps(s, separators=(",", ":"))))


def view(rows, now=100, did=ME):
    return dict(
        appeal_cas_version=1, civic_did=did, lifetime_tick=now, sanctions=rows, count=len(rows)
    )


def grant(revision=0, kind="warning"):
    return dict(
        did=VOTER,
        revision=revision,
        operation_key=KEY,
        sanction_id=SANCTION,
        expected_sanction_sha256=card(kind=kind)["sanction_sha256"],
        grounds=GROUNDS,
    )


def receipt(g, now=100):
    return {
        "receipt": dict(
            appeal_cas_version=1,
            grid_name="genesis",
            civic_did=ME,
            operation_key=g["operation_key"],
            sanction_id=g["sanction_id"],
            sanction_sha256=g["expected_sanction_sha256"],
            grounds_sha256=hash_text(g["grounds"]),
            appeal_id=APPEAL,
            case_id=CASE,
            filed_lifetime_tick=now,
            status="pending",
        )
    }


@pytest.fixture(scope="module", autouse=True)
def show_seed(pytestconfig):
    pytestconfig.get_terminal_writer().line(f"[P-PYAPPEAL-01/02] seed={SEED} cases={CASES}")


# P-PYAPPEAL-01
@seed(SEED)
@settings(max_examples=CASES, deadline=None, database=None)
@given(
    st.integers(50, 2**53 - 1), st.booleans(), st.booleans(), st.booleans(), st.text(max_size=20)
)
def test_exact_owner_projection(now, actor, source, grounds_match, grounds):
    g = grant()
    g["grounds"] = grounds if not grounds_match else GROUNDS
    v = view([card()], now, ME if actor else "did:civic:noesis:other")
    if not source:
        v["sanctions"][0]["sanction_sha256"] = "a" * 64
    assert (exact_scope(v, ME, g) == now) == (actor and source)
    assert valid_grant(g) == (
        bool(g["grounds"])
        and g["grounds"].strip() == g["grounds"]
        and not g["grounds"].startswith("\ufeff")
        and not g["grounds"].endswith("\ufeff")
    )


# P-PYAPPEAL-02
@seed(SEED)
@settings(max_examples=CASES, deadline=None, database=None)
@given(st.integers(1, 2**53 - 2), st.booleans(), st.booleans(), st.booleans(), st.booleans())
def test_immutable_receipt(now, actor, key, source, grounds):
    g = grant()
    r = receipt(g, now)
    r["receipt"]["civic_did"] = ME if actor else "did:civic:noesis:other"
    if not key:
        r["receipt"]["operation_key"] = str(uuid.uuid4())
    if not source:
        r["receipt"]["sanction_sha256"] = "a" * 64
    if not grounds:
        r["receipt"]["grounds_sha256"] = "b" * 64
    assert exact_receipt(r, "genesis", ME, g, now) == (actor and key and source and grounds)
    assert not exact_receipt(r, "other-grid", ME, g, now)
    assert not exact_receipt(r, "genesis", ME, g, now + 1)


class AppealGrid(Grid):
    def __init__(self, kind="warning"):
        self.kind = kind
        super().__init__(iou=True)
        self.values["ious"]["i_owe"] = []
        self.eligible = True
        self.active = True
        self.appeal_mode = "ok"
        self.appeal_posts = []
        self.receipt = None
        self.now = 100

    def respond(self, req):
        if req.url.path != "/api/v1/gov/appeal":
            return super().respond(req)
        assert req.headers.get("authorization") == "Bearer fixture"
        if req.method == "GET":
            assert req.url.params["appeal_cas"] == "1"
            if self.appeal_mode == "unavailable":
                return httpx.Response(503, json={"error": "appeal_unavailable"})
            if not self.active:
                return httpx.Response(403, json={"error": "appeal_role_required"})
            if "receipt_operation_key" in req.url.params:
                assert req.url.params["receipt_operation_key"] == KEY
                return (
                    httpx.Response(200, json=self.receipt)
                    if self.receipt
                    else httpx.Response(404, json={"error": "appeal_receipt_not_found"})
                )
            if "sanction_id" in req.url.params:
                assert req.url.params["sanction_id"] == SANCTION
            return (
                httpx.Response(
                    200, json=view([card(kind=self.kind)] if self.eligible else [], self.now)
                )
                if self.eligible or "sanction_id" not in req.url.params
                else httpx.Response(404, json={"error": "unknown_own_sanction"})
            )
        g = json.loads(req.content)
        assert g == {
            "appeal_cas_version": 1,
            **{
                k: grant(kind=self.kind)[k]
                for k in ("operation_key", "sanction_id", "expected_sanction_sha256", "grounds")
            },
        }
        assert self.active and self.eligible and self.receipt is None
        self.appeal_posts.append(g)
        if self.appeal_mode == "pre-fail":
            raise httpx.ConnectError("fixture transport failed")
        self.receipt = receipt(g, self.now)
        self.eligible = False
        if self.appeal_mode == "lost":
            raise httpx.ReadTimeout("fixture lost receipt")
        return httpx.Response(201, json=self.receipt)


async def approve(h, g, kind="warning"):
    async with TestClient(TestServer(BrainHttpServer(h, "fixture-secret", 0)._app)) as c:
        assert (await c.get("/local/autonomy/appeal")).status == 401
        headers = {"X-Brain-Secret": "fixture-secret"}
        review = await c.get("/local/autonomy/appeal", headers=headers)
        assert review.status == 200 and (await review.json())["observation"]["sanctions"] == [
            card(kind=kind)
        ]
        assert (
            await c.post("/local/autonomy/appeal", json={**g, "did": "other"}, headers=headers)
        ).status == 409
        assert (
            await c.post(
                "/local/autonomy/appeal",
                json={**g, "expected_sanction_sha256": "a" * 64},
                headers=headers,
            )
        ).status == 409
        response = await c.post("/local/autonomy/appeal", json=g, headers=headers)
        assert response.status == 200 and (await response.json())["status"] == "ready"


async def step(h, t):
    await h.on_tick({"tick": t})
    await settled(h)
    if h._appeal_task:
        await h._appeal_task


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "case", ["no-applicable-deadline" if c == "near-deadline" else c for c in CASES_REQUIRED]
)
async def test_stage0_appeal_sanction(tmp_path, case):
    grid = AppealGrid()
    h = handler(tmp_path, grid.wire)
    try:
        await approve(h, grant())
        if case == "wrong-role":
            grid.active = False
        elif case in ("unavailable", "alert-delivery"):
            grid.appeal_mode = "unavailable"
        elif case == "pause":
            await local_pause(h, True)
        elif case in ("restart", "reconciliation"):
            grid.appeal_mode = "lost"
        elif case in ("retry", "rollback"):
            grid.appeal_mode = "pre-fail"
        elif case == "expiry":
            grid.eligible = False
        elif case == "no-applicable-deadline":
            grid.now = 10**9
        await step(h, 100)
        if case in ("wrong-role", "unavailable", "alert-delivery", "expiry", "pause"):
            assert not grid.appeal_posts
            if case != "pause":
                assert any(
                    r["task"] == "appeal_sanction" and r["state"] == "blocked"
                    for r in await local_history(h)
                )
        elif case in ("restart", "reconciliation", "retry", "rollback"):
            assert len(grid.appeal_posts) == 1 and h._appeal.load()["phase"] == "sent"
            if case == "restart":
                h = handler(tmp_path, grid.wire)
            if case == "rollback":
                await local_pause(h, True)
                await step(h, 110)
                assert len(grid.appeal_posts) == 1
                h = handler(tmp_path, grid.wire)
                await local_pause(h, False)
                grid.appeal_mode = "ok"
                await step(h, 120)
                assert len(grid.appeal_posts) == 1
                await approve(h, grant(h.civic_autonomy()["revision"]))
            grid.appeal_mode = "ok"
            await step(h, 130)
            assert len(grid.appeal_posts) == (2 if case in ("retry", "rollback") else 1)
            assert h._appeal.load()["phase"] == "done"
        else:
            assert len(grid.appeal_posts) == 1 and h._appeal.load()["phase"] == "done"
        history = await local_history(h)
        assert GROUNDS not in json.dumps(history)
        if h._appeal.load()["phase"] == "done":
            assert GROUNDS not in (tmp_path / "appeal-authority.json").read_text()
        print("NOESIS_STAGE0_FIXTURE_PASS appeal_sanction", case)
    finally:
        await grid.client.aclose()


@pytest.mark.asyncio
async def test_authenticated_frozen_own_appeal(tmp_path):
    grid = AppealGrid(kind="freeze")
    h = handler(tmp_path, grid.wire)
    try:
        await approve(h, grant(kind="freeze"), kind="freeze")
        await step(h, 100)
        assert len(grid.appeal_posts) == 1 and h._appeal.load()["phase"] == "done"
    finally:
        await grid.client.aclose()
