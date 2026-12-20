"""Actual configured scheduler and authenticated local disclosure review."""
import asyncio
import json
import httpx
import pytest
from aiohttp import web
from aiohttp.test_utils import TestClient, TestServer
from noesis_brain.governance.configured_deck_draft import SYSTEM, canonical, digest
from noesis_brain.http.server import BrainHttpServer
from noesis_brain.llm.ollama import OllamaAdapter
from test.test_configured_civic_duties import Grid, ME, handler, local_history

CANDIDATE={"grid_name":"genesis","deck":2,"missing_rooms":["genesis:residential:0025"],"title":"Open crew-built deck 2",
           "body":'{"action":"open_deck","deck":2}',"category":"zoning"}
PROPOSAL={"candidate":CANDIDATE,"candidate_sha256":digest(canonical(CANDIDATE))}
BILL="11111111-1111-4111-8111-111111111111"


class DraftGrid(Grid):
    def __init__(self,case):
        super().__init__(iou=True)
        self.case=case
        self.attempts=[]
        self.receipt=None
        self.expired=False
    def respond(self,req):
        path=req.url.path
        if path not in ("/api/v1/polis/bills","/api/v1/gov/bill/draft"):
            return super().respond(req)
        assert req.headers["authorization"]=="Bearer fixture"
        base={"draft_cas_version":1,"civic_did":ME}
        if req.method=="GET":
            assert req.url.params["draft_cas"]=="1"
            if self.case=="wrong-role":
                return httpx.Response(403,json={})
            if self.case=="unavailable":
                return httpx.Response(503,json={})
            if "receipt_operation_key" in req.url.params:
                assert req.url.params["receipt_operation_key"]==self.attempts[0]["operation_key"]
                return httpx.Response(200,json={**base,"receipt":self.receipt}) if self.receipt else httpx.Response(404,json={"error":"draft_receipt_not_found"})
            return httpx.Response(200,json={**base,"kind":"nous","candidates":[] if self.expired or self.receipt else [PROPOSAL]})
        body=json.loads(req.content)
        assert self.h._deck_drafts.load()[0]["state"]=="pending"
        assert body=={"draft_cas_version":1,"operation_key":body["operation_key"],"expected_candidate_sha256":PROPOSAL["candidate_sha256"],
                      "title":CANDIDATE["title"],"category":CANDIDATE["category"],"body":CANDIDATE["body"]}
        self.attempts.append(body)
        if self.case=="retry":
            return httpx.Response(409,json={})
        if self.case=="ambiguous" and len(self.attempts)==1:
            raise httpx.ConnectError("synthetic failure before effect")
        self.receipt={"action":"bill_draft","bill_id":BILL,"operation_key":body["operation_key"],"civic_did":ME,
                      "candidate_sha256":PROPOSAL["candidate_sha256"],"title_hash":digest(CANDIDATE["title"]),
                      "content_hash":digest(CANDIDATE["body"]),"created_at_tick":5}
        if self.case in ("restart","reconciliation"):
            raise httpx.ReadTimeout("synthetic receipt loss")
        return httpx.Response(201,json={**base,"ok":True,"receipt":self.receipt})


@pytest.mark.parametrize("case",["eligible","wrong-role","unavailable","pause","restart","retry","rollback","alert-delivery","expiry","reconciliation","no-applicable-deadline","ambiguous"])
@pytest.mark.asyncio
async def test_stage0_bill_draft(tmp_path,case):
    grid=DraftGrid(case)
    async def show(_):
        return web.json_response({"model_info":{"general.architecture":"fixture"}})
    async def chat(req):
        payload=await req.json()
        assert payload["messages"][0]["content"]==SYSTEM and "tools" not in payload
        assert json.loads(payload["messages"][1]["content"])==PROPOSAL
        if case=="pause":
            assert grid.h.change_civic_pause(grid.h.did,grid.h._civic_revision,True)
        return web.json_response({"message":{"content":"invalid draft" if case=="alert-delivery" else '{"choice":"draft"}'}})
    app=web.Application();app.router.add_post("/api/show",show);app.router.add_post("/api/chat",chat)
    runner=web.AppRunner(app);await runner.setup();site=web.TCPSite(runner,"127.0.0.1",0);await site.start()
    model=OllamaAdapter(base_url=f"http://127.0.0.1:{runner.addresses[0][1]}")
    grid.h=handler(tmp_path,grid.wire,model)
    async def fire(tick):
        grid.h._last_econ_tick=tick;grid.h._last_social_tick=tick;grid.h._last_reveal_tick=tick
        grid.h._start_configured_civic(tick)
        await asyncio.gather(*(t for t in (grid.h._deck_draft_task,grid.h._procurement_task) if t is not None))
    secret={"X-Brain-Secret":"owner"}
    try:
        await fire(26)
        assert not grid.attempts
        if case in ("wrong-role","unavailable","alert-delivery"):
            assert not grid.h._deck_drafts.load()
            assert any("draft" in r["task"].lower() and r["state"]=="blocked" for r in await local_history(grid.h))
        elif case=="pause":
            assert grid.h._civic_paused and not grid.h._deck_drafts.load()
        else:
            async with TestClient(TestServer(BrainHttpServer(grid.h,"owner",0)._app)) as client:
                path="/local/autonomy/deck-draft"
                assert (await client.get(path)).status==401
                response=await client.get(path,headers=secret)
                assert response.status==200
                review=await response.json()
                assert review["draft"]["state"]=="review"
                command={"did":review["did"],"revision":review["revision"],"operation_key":review["draft"]["operation_key"],
                         "candidate_sha256":review["draft"]["proposal"]["candidate_sha256"],"approve":True}
                assert (await client.post(path,headers=secret,json={**command,"candidate_sha256":"f"*64})).status==409
                assert (await client.post(path,headers=secret,json=command)).status==200
            if case=="rollback":
                assert grid.h.change_civic_pause(grid.h.did,grid.h._civic_revision,True)
                assert grid.h.change_civic_pause(grid.h.did,grid.h._civic_revision,False)
            if case=="expiry":
                grid.expired=True
            await fire(76)
            if case=="rollback":
                assert not grid.attempts
            elif case=="expiry":
                assert not grid.attempts and grid.h._deck_drafts.load()[0]["state"]=="expired"
            else:
                assert len(grid.attempts)==1
                if case in ("restart","reconciliation"):
                    grid.h=handler(tmp_path,grid.wire,model);await fire(126)
                    assert len(grid.attempts)==1 and grid.h._deck_drafts.load()[0]["state"]=="complete"
                elif case=="retry":
                    await fire(126)
                    assert len(grid.attempts)==1 and grid.h._deck_drafts.load()[0]["state"]=="held"
                elif case=="ambiguous":
                    await fire(126)
                    assert len(grid.attempts)==2 and grid.attempts[0]==grid.attempts[1]
                    assert grid.h._deck_drafts.load()[0]["state"]=="complete"
                else:
                    assert grid.h._deck_drafts.load()[0]["state"]=="complete"
        if case!="ambiguous":
            print(f"NOESIS_STAGE0_FIXTURE_PASS bill_draft {case}")
    finally:
        await model._client.aclose();await runner.cleanup();await grid.client.aclose()

import os
from hypothesis import example, given, settings, seed, strategies as st
from noesis_brain.governance.configured_deck_draft import valid, receipt, transition_draft

SEED=int(os.environ.get("PBT_SEED","1729"))
CASES=int(os.environ.get("PBT_CASES","1000"))
@pytest.fixture(scope="module",autouse=True)
def show_seed(pytestconfig):
    pytestconfig.get_terminal_writer().line(f"[P-DECKDRAFT-01/02/03] seed={SEED} cases={CASES}")

# P-DECKDRAFT-01 bounded source; P-DECKDRAFT-02 exact projection; P-DECKDRAFT-03 receipt and state.
@seed(SEED)
@settings(max_examples=CASES,database=None,deadline=None)
@example(body=False,hash_changed=False,caller=True,tick=0,states=["review"])
@given(st.booleans(),st.booleans(),st.booleans(),st.integers(0,100000),st.lists(st.sampled_from(["review","approved","pending","held","complete","declined","expired"]),min_size=1,max_size=20))
def test_generated_deck_draft(body,hash_changed,caller,tick,states):
    p={"candidate":dict(CANDIDATE),"candidate_sha256":PROPOSAL["candidate_sha256"]}
    if body:p["candidate"]["body"]="private write"
    if hash_changed:p["candidate_sha256"]="f"*64
    assert valid(p,"genesis")== (not body and not hash_changed)
    job={"operation_key":"22222222-2222-4222-8222-222222222222","proposal":PROPOSAL,"civic":ME}
    r={"action":"bill_draft","bill_id":BILL,"operation_key":job["operation_key"],"civic_did":"other" if caller else ME,
       "candidate_sha256":PROPOSAL["candidate_sha256"],"title_hash":digest(CANDIDATE["title"]),"content_hash":digest(CANDIDATE["body"]),"created_at_tick":tick}
    assert receipt({"draft_cas_version":1,"civic_did":ME,"receipt":r},job,False)==(not caller)
    state="approved"
    for next_state in states:
        if transition_draft(state,next_state):
            assert state not in ("review","complete","declined","expired")
            if state=="held":assert next_state=="complete"
            state=next_state
