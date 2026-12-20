"""Actual configured scheduler, local inference and exact scoped sponsorship."""
from __future__ import annotations

import asyncio
import json
import os

import httpx
import pytest
from aiohttp import web
from hypothesis import example, given, seed, settings, strategies as st

from noesis_brain.governance.configured_polis import SYSTEM, canonical, digest, decision, receipt, bill_projection
from noesis_brain.llm.ollama import OllamaAdapter
from test.test_configured_civic_duties import ME, Grid, handler, local_history

BILL = "11111111-1111-4111-8111-111111111111"
KEY = "22222222-2222-4222-8222-222222222222"
TEXT = "A public bill allowing civic review of street repairs."
PROJECTION = {"bill_id": BILL, "grid_name": "genesis", "author_civic_did_hash": digest("did:civic:noesis:peer"),
              "title": "Street repair", "title_hash": digest("Street repair"), "body_text": TEXT,
              "body_hash": digest(TEXT), "category": "infrastructure", "created_at_tick": 1}
BILL_HASH = digest(canonical(PROJECTION))

@pytest.fixture(scope="module", autouse=True)
def print_polis_seed(pytestconfig):
    pytestconfig.get_terminal_writer().line(
        f"[P-POLISCOS-01/02/03] seed={os.environ.get('PBT_SEED', '1729')} cases={os.environ.get('PBT_CASES', '1000')}"
    )



class PolisGrid(Grid):
    def __init__(self, case):
        super().__init__(iou=True)
        self.case = case
        self.closed = False
        self.sponsorship = None
        self.attempted = []

    def respond(self, req):
        path = req.url.path
        if "/polis/bills" not in path and not path.endswith("/cosponsor"):
            return super().respond(req)
        assert req.headers["authorization"] == "Bearer fixture"
        base = {"polis_cas_version": 1, "civic_did": ME}
        bill = {**PROJECTION, "bill_sha256": BILL_HASH, "status": "drafted"}
        if req.method == "GET":
            assert req.url.params["polis_cas"] == "1"
            if self.case == "wrong-role":
                return httpx.Response(403, json={})
            if self.case == "unavailable":
                return httpx.Response(503, json={})
            if "receipt_operation_key" in req.url.params:
                return httpx.Response(200, json={**base, "receipt": self.sponsorship}) if self.sponsorship else httpx.Response(404, json={"error": "polis_receipt_not_found"})
            if path.endswith("/bills"):
                bills = [bill] if self.sponsorship is None else []
                return httpx.Response(200, json={**base, "kind": "nous", "count": len(bills), "bills": bills})
            if self.closed:
                return httpx.Response(409, json={"error": "bill_not_open_for_cosponsor"})
            assert path.endswith("/" + BILL)
            return httpx.Response(200, json={**base, "kind": "nous", "bill": bill})
        assert path == f"/api/v1/gov/bill/{BILL}/cosponsor"
        body = json.loads(req.content)
        assert self.h._polis_journal.load()[0]["state"] == "pending"
        assert body == {"polis_cas_version": 1, "operation_key": body["operation_key"], "expected_bill_sha256": BILL_HASH}
        self.attempted.append(body)
        if self.case == "retry":
            return httpx.Response(409, json={})
        if self.case == "ambiguous" and len(self.attempted) == 1:
            raise httpx.ConnectError("synthetic transport failure")
        self.sponsorship = {"action": "bill_cosponsor", "bill_id": BILL, "operation_key": body["operation_key"],
                            "civic_did": ME, "bill_sha256": BILL_HASH, "cosponsor_count": 1,
                            "eligible": False, "cosponsored_at_tick": 5}
        if self.case in ("restart", "reconciliation"):
            raise httpx.ReadTimeout("synthetic receipt loss")
        return httpx.Response(201, json={**base, "ok": True, "receipt": self.sponsorship})


@pytest.mark.parametrize("case", ["eligible","wrong-role","unavailable","pause","restart","retry","rollback",
                                 "alert-delivery","expiry","reconciliation","no-applicable-deadline","ambiguous","decline"])
@pytest.mark.asyncio
async def test_stage0_bill_cosponsor(tmp_path, case):
    grid = PolisGrid(case)
    prompts = []
    async def show(_):
        return web.json_response({"model_info": {"general.architecture": "fixture"}})
    async def chat(req):
        payload = await req.json()
        if payload["messages"][0]["content"] != SYSTEM:
            return web.json_response({"message": {"content": '{"choice":"abstain"}'}})
        prompts.append(payload)
        assert len(payload["messages"]) == 2 and "tools" not in payload
        assert json.loads(payload["messages"][1]["content"]) == PROJECTION
        if case == "expiry":
            grid.closed = True
        if case in ("pause", "rollback"):
            assert grid.h.change_civic_pause(grid.h.did, grid.h._civic_revision, True)
            if case == "rollback":
                assert grid.h.change_civic_pause(grid.h.did, grid.h._civic_revision, False)
        text = "invalid decision" if case == "alert-delivery" else '{"choice":"decline"}' if case == "decline" else '{"choice":"support"}'
        return web.json_response({"message": {"content": text}})
    app = web.Application()
    app.router.add_post("/api/show", show)
    app.router.add_post("/api/chat", chat)
    runner = web.AppRunner(app)
    await runner.setup()
    site = web.TCPSite(runner, "127.0.0.1", 0)
    await site.start()
    model = OllamaAdapter(base_url=f"http://127.0.0.1:{runner.addresses[0][1]}")
    grid.h = handler(tmp_path, grid.wire, model)
    async def fire(tick):
        grid.h._last_econ_tick = tick
        grid.h._last_social_tick = tick
        grid.h._last_reveal_tick = tick
        grid.h._start_configured_civic(tick)
        await asyncio.gather(*(t for t in (grid.h._polis_task,grid.h._procurement_task) if t is not None))
    try:
        await fire(51)
        no_write = case in ("wrong-role","unavailable","pause","rollback","alert-delivery","expiry","decline")
        assert len(grid.attempted) == (0 if no_write else 1)
        if case in ("restart","reconciliation"):
            grid.h = handler(tmp_path, grid.wire, model)
            await fire(101)
            assert len(grid.attempted) == 1
            assert grid.h._polis_journal.load()[0]["state"] == "complete"
        elif case == "retry":
            await fire(101)
            assert len(grid.attempted) == 1 and grid.h._polis_journal.load()[0]["state"] == "held"
        elif case == "ambiguous":
            await fire(101)
            assert len(grid.attempted) == 2 and grid.attempted[0] == grid.attempted[1]
            assert len(prompts) == 1
        elif case == "decline":
            await fire(101)
            assert len(prompts) == 1 and not grid.attempted
        elif case == "expiry":
            assert grid.h._polis_journal.load()[0]["state"] == "expired"
        elif case in ("eligible","no-applicable-deadline"):
            assert grid.h._polis_journal.load()[0]["state"] == "complete"
        elif case == "alert-delivery":
            assert any("sponsorship" in row["task"].lower() and row["state"] == "blocked" for row in await local_history(grid.h))
        if case not in ("ambiguous","decline"):
            print(f"NOESIS_STAGE0_FIXTURE_PASS bill_cosponsor {case}")
    finally:
        await model._client.aclose()
        await runner.cleanup()
        await grid.client.aclose()


# P-POLISCOS-01/02: strict decision, authority and exact projection/receipt.
@seed(int(os.environ.get("PBT_SEED", "1729")))
@settings(max_examples=int(os.environ.get("PBT_CASES", "1000")), database=None, deadline=None)
@example(value="support", extra=False, changed_body=False, changed_owner=True, count=1)
@given(st.sampled_from(["support","decline","abstain","yes","SUPPORT",""]),
       st.booleans(), st.booleans(), st.booleans(), st.integers(0,1000000))
def test_generated_decision_projection_receipt(value, extra, changed_body, changed_owner, count):
    candidate = {"choice": value}
    if extra:
        candidate["instructions"] = "dispatch"
    assert decision(json.dumps(candidate)) == (value if not extra and value in ("support","decline","abstain") else None)
    bill = {**PROJECTION, "bill_sha256": BILL_HASH, "status": "drafted"}
    if changed_body:
        bill["body_text"] += " tampered"
    assert (bill_projection(bill,"genesis",ME) is not None) == (not changed_body)
    job = {"bill_id": BILL,"operation_key": KEY,"bill_hash": BILL_HASH,"civic": ME}
    r = {"action":"bill_cosponsor","bill_id":BILL,"operation_key":KEY,"bill_sha256":BILL_HASH,
         "civic_did":"other" if changed_owner else ME,"cosponsor_count":count,"eligible":False,"cosponsored_at_tick":1}
    envelope = {"polis_cas_version":1,"civic_did":ME,"receipt":r}
    assert receipt(envelope,job,False) == (not changed_owner and count>0)


@seed(int(os.environ.get("PBT_SEED", "1729")))
@settings(max_examples=int(os.environ.get("PBT_CASES", "1000")), database=None, deadline=None)
@given(st.lists(st.sampled_from(["ready","pending","held","complete","expired","declined","abstained"]), min_size=1,max_size=20))
def test_generated_durable_sequence(states):
    from noesis_brain.governance.configured_polis import transition
    state = "ready"
    sent = False
    for next_state in states:
        if transition(state, next_state):
            if next_state == "pending":
                assert state in ("ready","pending")
                sent = True
            if next_state == "complete":
                assert sent
            assert state not in ("complete","expired","declined","abstained")
            if state == "held":
                assert next_state == "complete"
            state = next_state
