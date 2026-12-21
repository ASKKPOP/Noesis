"""Actual configured civic evidence dispatch and private model fixtures."""
import hashlib
import json
import os
import uuid
import httpx
import pytest
from aiohttp import web
from aiohttp.test_utils import TestClient, TestServer
from hypothesis import given, seed, settings, strategies as st
from noesis_brain.configured_civic_evidence import ACTIONS, ERRORS, SYSTEM, source_view, receipt, sentence
from noesis_brain.http.server import BrainHttpServer
from noesis_brain.llm.ollama import OllamaAdapter
from test.test_configured_civic_duties import CASES_REQUIRED, ME, VOTER, Grid, handler, local_history, local_pause, settled

KEY="77777777-7777-4777-8777-777777777777"
TARGET="11111111-1111-4111-8111-111111111111"
LAW="22222222-2222-4222-8222-222222222222"
OTHER="did:civic:noesis:other"
ACCUSED="did:civic:noesis:accused"
PRIVATE="Exact private case evidence fixture"
SEL=dict(accused_civic_did=ACCUSED,cited_law_id=LAW,evidence_event_ids=[12])
SENT=dict(kind="fine",amount_wei="100",duration_ticks=None)

def source(index):
    complaint=dict(selection=SEL,law=dict(law=dict(id=LAW,status="active",description="Review exact law"),proposal_id=TARGET,law_sha256="a"*64,sentence=SENT),evidence=[dict(id=12,event_type="nous.direct_message",actor_did=ME if index==0 else OTHER,event_hash="a"*64,payload=dict(targetDid=ACCUSED,marker=PRIVATE))],complainant=ME if index==0 else OTHER)
    charge=dict(investigation_id=TARGET,complaint_id=TARGET,officer_law_id=LAW,complaint=complaint,sentence=SENT)
    return [complaint,charge,dict(case_id=TARGET,charge_id=TARGET,kind="trial",deadline=150,charge=charge,appeal_grounds=None),dict(charge_id=TARGET,trial_case_id=TARGET,accused_civic_did=ACCUSED,officer_law_id=LAW,evidence_sha256="a"*64,sentence=SENT,decided_tick=50)][index]

def envelope(index,now=100,did=ME,eligible=True):
    s=json.dumps(source(index),sort_keys=True,separators=(",",":"))
    candidate=dict(source_json=s,source_sha256=hashlib.sha256(s.encode()).hexdigest())
    return dict(civic_cas_version=1,civic_did=did,lifetime_tick=now,**(dict(candidate=candidate) if index==0 else dict(candidates=[candidate] if eligible else [],count=int(eligible))))

def digest(index):
    v=envelope(index);return (v["candidate"] if index==0 else v["candidates"][0])["source_sha256"]

def approval(revision=0):
    return dict(did=VOTER,revision=revision,operation_key=KEY,selection=SEL,expected_source_sha256=digest(0))

class EvidenceGrid(Grid):
    def __init__(self,index):
        self.index=index;super().__init__(iou=True);self.values["ious"]["i_owe"]=[]
        self.active=True;self.eligible=True;self.evidence_mode="ok";self.evidence_posts=[];self.receipt=None;self.now=100;self.expire_after_read=False;self.reads_count=0

    def respond(self,req):
        action=("police_complaint" if req.url.path in ("/api/v1/police/complaints","/api/v1/police/complaint") else "court_vote" if req.url.path.startswith("/api/v1/court/") else "police_execute_sanction" if req.url.path.endswith("/execute-sanction") or req.url.params.get("action")=="police_execute_sanction" else "police_charge" if req.url.params.get("action")=="police_charge" or req.url.path=="/api/v1/police/charge" else None)
        if action is None or (req.method=="GET" and req.url.params.get("civic_cas")!="1"):
            return super().respond(req)
        assert req.headers.get("authorization")=="Bearer fixture"
        if action!=ACTIONS[self.index]:return httpx.Response(403,json={"error":"different_role"})
        if req.method=="GET" or (self.index==0 and json.loads(req.content).get("civic_preview_version")==1):
            if req.method=="POST":assert json.loads(req.content)=={"civic_preview_version":1,"selection":SEL}
            if self.evidence_mode=="unavailable":return httpx.Response(503,json={"error":"unavailable"})
            if not self.active:return httpx.Response(403,json={"error":"wrong-role"})
            if "receipt_operation_key" in req.url.params:
                return httpx.Response(200,json=self.receipt) if self.receipt else httpx.Response(404,json={"error":ERRORS[self.index]})
            self.reads_count+=1
            eligible=self.eligible and not (self.expire_after_read and self.reads_count>=2)
            if self.index==0 and not eligible:return httpx.Response(404,json={"error":"complaint_source_not_found"})
            return httpx.Response(200,json=envelope(self.index,self.now,eligible=eligible))
        body=json.loads(req.content);key=body["operation_key"]
        expected=dict(civic_cas_version=1,operation_key=key,expected_source_sha256=digest(self.index))
        if self.index==0:expected["selection"]=SEL
        elif self.index==1:expected["investigation_id"]=TARGET
        elif self.index==2:expected["vote"]="guilty"
        assert body==expected and self.active and self.eligible and self.receipt is None
        self.evidence_posts.append(body)
        if self.evidence_mode=="pre-fail":raise httpx.ConnectError("fixture offline")
        self.receipt=dict(receipt=dict(civic_cas_version=1,grid_name="genesis",civic_did=ME,action=ACTIONS[self.index],operation_key=key,target_id=key if self.index==0 else TARGET,source_sha256=digest(self.index),result_id=TARGET,lifetime_tick=self.now,choice="guilty" if self.index==2 else "fine" if self.index==3 else None));self.eligible=False
        if self.evidence_mode=="lost":raise httpx.ReadTimeout("fixture lost response")
        return httpx.Response(201,json=self.receipt)

async def approve(h):
    async with TestClient(TestServer(BrainHttpServer(h,"fixture-secret",0)._app)) as c:
        path="/local/autonomy/complaint";headers={"X-Brain-Secret":"fixture-secret"}
        assert (await c.get(path)).status==401
        r=await c.get(path,params={"selected":json.dumps(SEL)},headers=headers);assert r.status==200
        g=approval(h.civic_autonomy()["revision"])
        assert (await c.post(path,json={**g,"expected_source_sha256":"b"*64},headers=headers)).status==409
        assert (await c.post(path,json=g,headers=headers)).status==200

@pytest.mark.asyncio
@pytest.mark.parametrize("case,action",[("no-applicable-deadline" if c=="near-deadline" and a!="court_vote" else c,a) for a in ACTIONS for c in CASES_REQUIRED])
async def test_stage0_civic_evidence(tmp_path,case,action):
    index=ACTIONS.index(action);grid=EvidenceGrid(index);model_calls=[]
    async def show(_):return web.json_response({"model_info":{"general.architecture":"fixture"}})
    async def chat(req):
        body=await req.json();messages=body["messages"]
        if messages[0]["content"]!=SYSTEM:return web.json_response({"message":{"content":'{"choice":"abstain"}'}})
        assert "tools" not in body and len(messages)==2
        assert json.loads(messages[1]["content"])["source"]==source(index)
        model_calls.append(body)
        return web.json_response({"message":{"content":'{"choice":"charge"}' if index==1 else '{"choice":"guilty"}'}})
    app=web.Application();app.router.add_post("/api/show",show);app.router.add_post("/api/chat",chat)
    runner=web.AppRunner(app);await runner.setup();site=web.TCPSite(runner,"127.0.0.1",0);await site.start()
    model=OllamaAdapter(base_url=f"http://127.0.0.1:{runner.addresses[0][1]}");h=handler(tmp_path,grid.wire,model)
    async def step(t):
        await h.on_tick({"tick":t});await settled(h)
        if h._civic_evidence_task:await h._civic_evidence_task
    try:
        if index==0:await approve(h)
        if case=="wrong-role":grid.active=False
        elif case in ("unavailable","alert-delivery"):grid.evidence_mode="unavailable"
        elif case=="pause":await local_pause(h,True)
        elif case in ("restart","reconciliation"):grid.evidence_mode="lost"
        elif case in ("retry","rollback"):grid.evidence_mode="pre-fail"
        elif case=="expiry":
            if index==0:grid.eligible=False
            else:grid.expire_after_read=True
        elif case in ("near-deadline","no-applicable-deadline"):grid.now=149 if index==2 else 10**8
        await step(100)
        if case in ("wrong-role","unavailable","alert-delivery","pause","expiry"):
            assert not grid.evidence_posts
            if case in ("unavailable","alert-delivery"):
                assert any(r["task"]==action and r["state"]=="blocked" for r in await local_history(h))
        elif case in ("restart","reconciliation","retry","rollback"):
            assert len(grid.evidence_posts)==1
            assert any(j["action"]==action and j["state"]=="sent" for j in h._civic_evidence.load())
            if case=="restart":h=handler(tmp_path,grid.wire,model)
            if case=="rollback":
                await local_pause(h,True);await step(110);assert len(grid.evidence_posts)==1
                h=handler(tmp_path,grid.wire,model);await local_pause(h,False);grid.evidence_mode="ok"
                if index==0:
                    await step(120);assert len(grid.evidence_posts)==1;await approve(h)
            grid.evidence_mode="ok";await step(130)
            assert len(grid.evidence_posts)==(2 if case in ("retry","rollback") else 1)
            assert any(j["action"]==action and j["state"]=="done" for j in h._civic_evidence.load())
        else:
            assert len(grid.evidence_posts)==1 and any(j["action"]==action and j["state"]=="done" for j in h._civic_evidence.load())
        assert PRIVATE not in json.dumps(await local_history(h))
        if (tmp_path/"civic-evidence.json").exists(): assert PRIVATE not in (tmp_path/"civic-evidence.json").read_text()
        if index in (1,2) and grid.evidence_posts:assert len(model_calls)==1
        print("NOESIS_STAGE0_FIXTURE_PASS",action,"no-applicable-deadline" if case=="near-deadline" and index!=2 else case)
    finally:
        await grid.client.aclose();await runner.cleanup()


# P-PYCIVICEVIDENCE-01 / P-PYCIVICEVIDENCE-02
@seed(int(os.environ.get("PBT_SEED","1729")))
@settings(max_examples=int(os.environ.get("PBT_CASES","1000")),database=None,deadline=None)
@given(st.integers(0,3),st.booleans(),st.booleans(),st.integers(1,149))
def test_generated_exact_scope(index,correct,source_ok,now):
    v=envelope(index,now,ME if correct else OTHER);candidate=v["candidate"] if index==0 else v["candidates"][0]
    if not source_ok:candidate["source_json"]+=" "
    expected=correct and source_ok and (index!=3 or now>=50)
    assert (source_view(ACTIONS[index],v,ME) is not None)==expected


# P-PYCIVICEVIDENCE-01 / P-PYCIVICEVIDENCE-02
@seed(int(os.environ.get("PBT_SEED","1729")))
@settings(max_examples=int(os.environ.get("PBT_CASES","1000")),database=None,deadline=None)
@given(st.integers(1,2**53-1),st.booleans(),st.booleans(),st.booleans())
def test_generated_sentence_and_receipt(t,authority,exact,key):
    assert sentence(dict(kind="freeze",amount_wei=None,duration_ticks=t))
    assert not sentence(dict(kind="freeze",amount_wei="1",duration_ticks=t))
    j=dict(action=ACTIONS[2],target=TARGET,key=KEY,hash="a"*64,floor=t,choice="guilty")
    r=dict(receipt=dict(civic_cas_version=1,grid_name="genesis",civic_did=ME if authority else OTHER,action=ACTIONS[2],operation_key=KEY if key else str(uuid.uuid4()),target_id=TARGET,source_sha256="a"*64 if exact else "b"*64,result_id=TARGET,lifetime_tick=t,choice="guilty"))
    assert receipt(r,j,"genesis",ME)==(authority and exact and key)
