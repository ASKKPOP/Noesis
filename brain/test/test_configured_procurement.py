"""Class A configured procurement, real scheduler, authenticated local owner and wire."""
from __future__ import annotations

import hashlib
import json
import os
import uuid

import httpx
import pytest
from hypothesis import given, seed, settings, strategies as st

from noesis_brain.configured_procurement import (
    advance, design_sha, exact_receipt, own_contracts, project_contract, project_notice, valid_grant,
)
from noesis_brain.http.server import BrainHttpServer
from test.test_configured_civic_duties import (
    CASES_REQUIRED, ME, VOTER, Grid, handler, local_history, local_pause, settled,
)
from aiohttp.test_utils import TestClient, TestServer

SEED = int(os.environ.get("PBT_SEED", "1729"))
CASES = int(os.environ.get("PBT_CASES", "1000"))
NOTICE = "11111111-1111-4111-8111-111111111111"
CONTRACT = "22222222-2222-4222-8222-222222222222"
HASH = "a" * 64
ITEMS = [{"kind": "door", "pos": [1, 2, 3], "size": [1, 2, 1]}]


def grant(action, revision=0):
    common = {"did": VOTER, "action": action, "target_id": NOTICE if action in ("bid", "take") else CONTRACT,
              "operation_key": str(uuid.uuid4()), "revision": revision}
    if action == "bid":
        return {**common, "expected_notice_sha256": HASH, "price_wei": "10", "artifact_spec": "Approved public deliverable"}
    if action == "take":
        return {**common, "expected_notice_sha256": HASH, "wage_wei": "10", "design_items": ITEMS}
    return {**common, "expected_design_sha256": None, "expected_returned_count": 0, "design_items": ITEMS}


def notice(action, current=5, deadline=6):
    return {"procurement_cas_version": 1, "civic_did": ME, "lifetime_tick": current,
            "notice_sha256": HASH, "notice": {"notice_id": NOTICE, "title": "Civic job", "spec": "public work",
            "budget_wei": "10", "zone": "civic", "function_type": "hall", "status": "open",
            "deadline_tick": deadline, "parcel_id": None if action == "bid" else "parcel:1"}}


def contract():
    return {"contract_id": CONTRACT, "notice_id": NOTICE, "title": "Civic job", "parcel_id": "parcel:1",
            "status": "active", "award_wei": "10", "paid_wei": None, "taken_at_s": 0, "built_at_s": None,
            "inspection_note": None, "design_sha256": None, "design_at_s": None, "design_note": None,
            "returned_count": 0, "design_brief": None}


def contracts(rows):
    return {"procurement_cas_version": 1, "civic_did": ME, "lifetime_tick": 5, "contracts": rows, "count": len(rows)}


def receipt(g, **kwargs):
    return {"operation_key": g["operation_key"], "action": "procurement_" + g["action"], "target_id": g["target_id"],
            "civic_did": ME, **kwargs}


def envelope(r):
    return {"procurement_cas_version": 1, "civic_did": ME, "receipt": r}


@pytest.fixture(scope="module", autouse=True)
def print_seed(pytestconfig):
    pytestconfig.get_terminal_writer().line(f"[P-PYPROC-01/02/03] seed={SEED} cases={CASES}")


# P-PYPROC-01
@seed(SEED)
@settings(max_examples=CASES, deadline=None, database=None)
@given(st.sampled_from(["bid", "take"]), st.integers(0, 1_000_000), st.integers(0, 1_000_000),
       st.booleans(), st.booleans(), st.booleans())
def test_owner_projection(action, now, expiry, role, fingerprint, amount):
    g = grant(action)
    view = notice(action, now, expiry)
    view["civic_did"] = ME if role else "did:civic:noesis:other"
    view["notice_sha256"] = HASH if fingerprint else "b" * 64
    view["notice"]["budget_wei"] = "10" if amount else "9"
    assert project_notice(g, view, ME) == (role and fingerprint and amount and now <= expiry)
    g["unexpected"] = "raw write"
    assert not valid_grant(g)


# P-PYPROC-02
@seed(SEED)
@settings(max_examples=CASES, deadline=None, database=None)
@given(st.integers(0, 10000), st.booleans(), st.booleans(), st.booleans())
def test_exact_immutable_receipt(price, exact_price, exact_owner, exact_key):
    g = grant("bid")
    g["price_wei"] = str(price)
    r = receipt(g, notice_sha256=HASH, bid_id="33333333-3333-4333-8333-333333333333", price_wei=str(price if exact_price else price + 1),
                artifact_sha256=hashlib.sha256(g["artifact_spec"].encode()).hexdigest())
    if not exact_owner:
        r["civic_did"] = "did:civic:noesis:other"
    if not exact_key:
        r["operation_key"] = str(uuid.uuid4())
    assert (exact_receipt(g, ME, envelope(r)) is not None) == (exact_price and exact_owner and exact_key)


# P-PYPROC-03
@seed(SEED)
@settings(max_examples=CASES, deadline=None, database=None)
@given(st.integers(0, 1000), st.booleans(), st.booleans(), st.booleans(), st.booleans())
def test_build_exact_design_round(round_, exact_sha, exact_round, active, correct_contract):
    g = grant("design")
    g["expected_returned_count"] = round_
    r = receipt(g, design_sha256=design_sha(ITEMS), returned_count=round_)
    assert exact_receipt(g, ME, envelope(r)) == r
    child = advance({"grant": g, "civic": ME, "phase": "sent", "previous": None}, r)["grant"]
    assert child["action"] == "built" and not valid_grant(child)
    row = contract()
    row["design_sha256"] = r["design_sha256"] if exact_sha else HASH
    row["returned_count"] = round_ if exact_round else round_ + 1
    row["status"] = "active" if active else "built"
    row["contract_id"] = CONTRACT if correct_contract else "44444444-4444-4444-8444-444444444444"
    assert project_contract(child, own_contracts(contracts([row]), ME)) == (exact_sha and exact_round and active and correct_contract)


class ProcurementGrid(Grid):
    def __init__(self, action):
        super().__init__(iou=True)
        self.values["ious"]["i_owe"] = []
        self.proc_posts = []
        self.proc_reads = []
        self.receipts = {}
        self.proc_mode = "ok"
        self.view = notice(action)
        self.contract_tick = 5
        self.rows = [] if action in ("bid", "take") else [contract()]

    def respond(self, request):
        path = request.url.path
        if "/procurement/" not in path:
            return super().respond(request)
        assert request.headers["authorization"] == "Bearer fixture"
        if request.method == "GET":
            self.proc_reads.append((path, dict(request.url.params)))
            assert request.url.params["procurement_cas"] == "1"
            if self.proc_mode == "wrong-role":
                return httpx.Response(403, json={"error": "nous_only"})
            if self.proc_mode == "unavailable":
                return httpx.Response(503, json={"error": "unavailable"})
            if "receipt_operation_key" in request.url.params:
                key = request.url.params["receipt_operation_key"]
                return httpx.Response(200, json=envelope(self.receipts[key])) if key in self.receipts else httpx.Response(404, json={"error": "procurement_receipt_not_found"})
            if path.endswith("/mine"):
                return httpx.Response(200, json={**contracts(self.rows), "lifetime_tick": self.contract_tick})
            return httpx.Response(200, json=self.view)
        data = json.loads(request.content)
        self.proc_posts.append((path, data))
        assert data["procurement_cas_version"] == 1
        if self.proc_mode == "pre-send-fail":
            raise httpx.ConnectError("fixture lost before effect")
        target, operation = path.split("/")[-2:]
        action = "bid" if operation == "bids" else operation
        op = {"operation_key": data["operation_key"], "action": action, "target_id": target}
        assert data["operation_key"] not in self.receipts
        if action in ("bid", "take"):
            assert data["expected_notice_sha256"] == HASH
            if action == "bid":
                r = receipt(op, notice_sha256=HASH, bid_id="33333333-3333-4333-8333-333333333333", price_wei=data["price_wei"],
                            artifact_sha256=hashlib.sha256(data["artifact_spec"].encode()).hexdigest())
            else:
                r = receipt(op, notice_sha256=HASH, contract_id=CONTRACT, wage_wei="10")
                self.rows.append(contract())
        else:
            c = self.rows[0]
            assert c["contract_id"] == target and c["status"] == "active"
            assert data["expected_design_sha256"] == c["design_sha256"]
            assert data["expected_returned_count"] == c["returned_count"]
            if action == "design":
                c["design_sha256"] = design_sha(data["items"])
            else:
                assert c["design_sha256"] is not None
                c["status"] = "built"
            r = receipt(op, design_sha256=c["design_sha256"], returned_count=c["returned_count"])
        self.receipts[r["operation_key"]] = r
        if self.proc_mode == "lost":
            raise httpx.ReadTimeout("fixture lost receipt")
        return httpx.Response(201 if action in ("bid", "take") else 200, json={**envelope(r), "ok": True})


async def approve(h, g):
    async with TestClient(TestServer(BrainHttpServer(h, "fixture-secret", 0)._app)) as client:
        assert (await client.post("/local/autonomy/procurement", json=g)).status == 401
        response = await client.post("/local/autonomy/procurement", json=g, headers={"X-Brain-Secret": "fixture-secret"})
        assert response.status == 200
        assert (await response.json())["status"] == "ready"


async def step(h, t):
    await h.on_tick({"tick": t})
    await settled(h)
    if h._procurement_task:
        await h._procurement_task


@pytest.mark.asyncio
@pytest.mark.parametrize(("case", "action"), [
    ("no-applicable-deadline" if case == "near-deadline" and action in ("design", "built") else case, action)
    for case in CASES_REQUIRED for action in ("bid", "take", "design", "built")
])
async def test_stage0_procurement(tmp_path, action, case):
    grid = ProcurementGrid(action)
    h = handler(tmp_path, grid.wire)
    g = grant("design" if action == "built" else action)
    try:
        await approve(h, g)
        if action == "built":
            await step(h, 10)
            assert len(grid.proc_posts) == 1 and h._procurement.load()["grant"]["action"] == "built"
            grid.proc_posts.clear()
        if case == "pause":
            await local_pause(h, True)
        elif case == "rollback":
            await local_pause(h, True)
            await step(h, 20)
            assert not grid.proc_posts
            h = handler(tmp_path, grid.wire)
            await local_pause(h, False)
            if action != "built":
                g["revision"] = h.civic_autonomy()["revision"]
                await approve(h, g)
        elif case in ("wrong-role", "unavailable", "alert-delivery"):
            grid.proc_mode = "wrong-role" if case == "wrong-role" else "unavailable"
        elif case in ("reconciliation", "restart"):
            grid.proc_mode = "lost"
        elif case == "retry":
            grid.proc_mode = "pre-send-fail"
        elif case == "expiry":
            if action in ("bid", "take"):
                grid.view["lifetime_tick"] = 7
            else:
                grid.rows[0]["status"] = "settled"
        elif case == "near-deadline":
            grid.view["lifetime_tick"] = grid.view["notice"]["deadline_tick"]
        elif case == "no-applicable-deadline":
            # Assigned contracts carry no legal deadline. Large authoritative
            # lifetime tick still permits the exact active contract duty.
            grid.contract_tick = 10**12
            assert "deadline_tick" not in grid.rows[0]
        await step(h, 100 if case != "no-applicable-deadline" else grid.contract_tick)
        if case in ("wrong-role", "unavailable", "alert-delivery", "expiry", "pause"):
            assert grid.proc_posts == []
            alert = "Civic duties paused" if case == "pause" else "Procurement"
            assert any(r["task"].startswith(alert) and r["state"] == "blocked" for r in await local_history(h))
        else:
            assert len(grid.proc_posts) == 1
            path, body = grid.proc_posts[0]
            assert path.endswith("/bids" if action == "bid" else "/" + action)
            expected = h._procurement.load()
            if case in ("restart", "reconciliation", "retry"):
                assert expected["phase"] == "sent"
                if case == "restart":
                    h = handler(tmp_path, grid.wire)
                grid.proc_mode = "ok"
                await step(h, 101)
                assert len(grid.proc_posts) == (2 if case == "retry" else 1)
                if case == "retry":
                    assert grid.proc_posts[0] == grid.proc_posts[1]
                assert h._procurement.load()["phase"] != "sent"
            else:
                assert expected["phase"] in ("ready", "done")
            if action == "take":
                await step(h, 102)
                await step(h, 103)
                assert [p.rsplit("/", 1)[-1] for p, _ in grid.proc_posts] == (["take"] if case == "retry" else []) + ["take", "design", "built"]
            if action == "design":
                await step(h, 102)
                assert [p.rsplit("/", 1)[-1] for p, _ in grid.proc_posts] == (["design"] if case == "retry" else []) + ["design", "built"]
        print(f"NOESIS_STAGE0_FIXTURE_PASS procurement_{action} {case}")
    finally:
        await grid.client.aclose()


@pytest.mark.asyncio
@pytest.mark.parametrize("fault", ["conflict", "bad-receipt", "bad-predecessor"])
async def test_refusal_and_predecessor_cannot_advance(tmp_path, fault):
    grid = ProcurementGrid("design")
    h = handler(tmp_path, grid.wire)
    g = grant("design")
    try:
        await approve(h, g)
        if fault == "bad-predecessor":
            await step(h, 10)
            prior = h._procurement.load()["previous"]
            grid.receipts[prior["operation_key"]] = {**prior, "returned_count": True}
            await step(h, 11)
            assert len(grid.proc_posts) == 1
            assert h._procurement.load()["grant"]["action"] == "built"
            return
        original = grid.respond

        def refused(request):
            if request.method == "POST" and "/procurement/" in request.url.path:
                grid.proc_posts.append((request.url.path, json.loads(request.content)))
                if fault == "conflict":
                    return httpx.Response(409, json={"error": "procurement_operation_conflict"})
                return httpx.Response(200, json={"ok": True})
            return original(request)

        grid.client._transport = httpx.MockTransport(refused)
        await step(h, 10)
        assert h._procurement.load()["phase"] == "sent_hold"
        grid.client._transport = httpx.MockTransport(original)
        await step(h, 11)
        assert len(grid.proc_posts) == 1 and h._procurement.load()["phase"] == "sent_hold"
    finally:
        await grid.client.aclose()


@pytest.mark.asyncio
async def test_owner_review_and_stale_revision(tmp_path):
    grid = ProcurementGrid("take")
    h = handler(tmp_path, grid.wire)
    g = grant("take")
    try:
        async with TestClient(TestServer(BrainHttpServer(h, "fixture-secret", 0)._app)) as client:
            url = f"/local/autonomy/procurement?notice_id={NOTICE}"
            assert (await client.get(url)).status == 401
            response = await client.get(url, headers={"X-Brain-Secret": "fixture-secret"})
            assert response.status == 200
            assert (await response.json()) == {"did": VOTER, "revision": 0, "observation": grid.view}
            assert (await client.get("/local/autonomy/procurement?contracts=1", headers={"X-Brain-Secret": "fixture-secret"})).status == 200
        await approve(h, g)
        await local_pause(h, True)
        await local_pause(h, False)
        await step(h, 30)
        assert grid.proc_posts == []
        g["revision"] = 2
        await approve(h, g)
        await step(h, 31)
        assert len(grid.proc_posts) == 1
    finally:
        await grid.client.aclose()


# P-PYPROC-02/03: a generated sequence of receipt faults, including interleaved
# mismatches and exact evidence, cannot move to a new child without exact evidence.
@seed(SEED)
@settings(max_examples=CASES, deadline=None, database=None)
@given(st.lists(st.sampled_from(["miss", "key", "round", "owner", "exact"]), min_size=1, max_size=16),
       st.integers(0, 10000))
def test_generated_receipt_sequence(events, round_):
    g = grant("design")
    g["expected_returned_count"] = round_
    row = {"grant": g, "civic": ME, "phase": "sent", "previous": None}
    for event in events:
        r = receipt(g, design_sha256=design_sha(ITEMS), returned_count=round_)
        if event == "key":
            r["operation_key"] = str(uuid.uuid4())
        if event == "round":
            r["returned_count"] += 1
        if event == "owner":
            r["civic_did"] = "did:civic:noesis:other"
        matched = exact_receipt(g, ME, None if event == "miss" else envelope(r))
        if matched is not None:
            assert event == "exact"
            row = advance(row, matched)
            break
        assert row["phase"] == "sent" and row["grant"] == g
    if "exact" in events:
        assert row["phase"] == "ready" and row["grant"]["action"] == "built"
        assert row["grant"]["expected_returned_count"] == round_
    else:
        assert row["phase"] == "sent" and row["grant"]["action"] == "design"


@pytest.mark.asyncio
@pytest.mark.parametrize("status", ["active", "built", "fired", "invalid"])
async def test_take_preflight_capacity_and_firing_bar(tmp_path, status):
    grid = ProcurementGrid("take")
    h = handler(tmp_path, grid.wire)
    try:
        grid.rows = [{**contract(), "status": status}]
        await approve(h, grant("take"))
        await step(h, 10)
        assert not grid.proc_posts
        assert any(r["task"].startswith("Procurement") and r["state"] == "blocked" for r in await local_history(h))
    finally:
        await grid.client.aclose()


@pytest.mark.parametrize("reserved", ["procurement_cas", "receipt_operation_key", "procurement_cas_version", "operation_key", "expected_notice_sha256", "expected_design_sha256", "expected_returned_count"])
def test_generic_catalog_cannot_supply_procurement_authority(reserved):
    from noesis_brain.tools.grid_catalog import relay_request
    for method, path in [("GET", "/api/v1/procurement/contracts/mine"), ("POST", "/api/v1/procurement/contracts/:contractId/built")]:
        with pytest.raises(ValueError, match="independent procurement projection"):
            relay_request({"method": method, "path": path}, {"contractId": NOTICE, reserved: "fixture"}, 1)
