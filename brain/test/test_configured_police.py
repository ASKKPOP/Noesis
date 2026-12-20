"""Real configured Police dispatcher, P-POLCONFIG-01/02."""
import json
import os
import uuid
import httpx
import pytest
from hypothesis import given, seed, settings, strategies as st
from noesis_brain.configured_police import ACTIONS, candidate, exact_receipt, snapshot
from test.test_configured_civic_duties import CASES_REQUIRED, ME, Grid, handler, local_history, local_pause, settled

TARGET = '11111111-1111-4111-8111-111111111111'
LAW = '22222222-2222-4222-8222-222222222222'
RESULT = '33333333-3333-4333-8333-333333333333'
KEY = '44444444-4444-4444-8444-444444444444'
SEED=int(os.getenv('PBT_SEED','1729'))
CASES=int(os.getenv('PBT_CASES','1000'))


def row(action):
    return dict(action=action,target_id=TARGET,officer_law_id=LAW,source_sha256='a'*64,
                sanction_type='warning' if action==ACTIONS[0] else None)


def view(rows, now=100):
    return dict(police_cas_version=1,civic_did=ME,lifetime_tick=now,candidates=rows,count=len(rows))


def envelope(r):
    return dict(police_cas_version=1,civic_did=ME,receipt=r)


@pytest.fixture(scope='module', autouse=True)
def show_seed(pytestconfig):
    pytestconfig.get_terminal_writer().line(f'[P-POLCONFIG-01/02] seed={SEED} cases={CASES}')


# P-POLCONFIG-01
@seed(SEED)
@settings(max_examples=CASES, deadline=None, database=None)
@given(st.sampled_from(ACTIONS),st.integers(0,2**53-1),st.booleans(),st.booleans(),st.booleans())
def test_projection(action,now,role,shape,authority):
    r=row(action)
    if not authority: r['officer_law_id']='unknown'
    if not shape: r['source_sha256']='synthetic'
    v=view([r],now)
    if not role: v['civic_did']='did:civic:noesis:other'
    assert (snapshot(v,ME) is not None)==(role and shape and authority)


# P-POLCONFIG-02
@seed(SEED)
@settings(max_examples=CASES, deadline=None, database=None)
@given(st.sampled_from(ACTIONS),st.integers(1,2**53-2),st.booleans(),st.booleans(),st.booleans())
def test_receipt(action,floor,same_actor,same_key,same_source):
    r=row(action)
    result={**r,'operation_key':KEY if same_key else str(uuid.uuid4()),'civic_did':ME if same_actor else 'did:civic:noesis:other',
            'result_id':RESULT,'executed_lifetime_tick':floor}
    if not same_source: result['source_sha256']='b'*64
    assert exact_receipt(envelope(result),ME,r,KEY,floor)==(same_actor and same_key and same_source)
    result['executed_lifetime_tick']=floor-1
    assert not exact_receipt(envelope(result),ME,r,KEY,floor)


class PoliceGrid(Grid):
    def __init__(self,action):
        super().__init__(iou=True)
        self.values['ious']['i_owe']=[]
        self.row=row(action)
        self.active=True
        self.eligible=True
        self.now=100
        self.police_mode='ok'
        self.police_posts=[]
        self.receipts={}

    def respond(self,req):
        path=req.url.path
        if not path.startswith('/api/v1/police/'):
            return super().respond(req)
        assert req.headers.get('authorization')=='Bearer fixture'
        if req.method=='GET':
            assert path.endswith('/officers') and req.url.params.get('police_cas')=='1'
            if self.police_mode=='unavailable': return httpx.Response(503,json={'error':'police_unavailable'})
            key=req.url.params.get('receipt_operation_key')
            if key:
                return httpx.Response(200,json=envelope(self.receipts[key])) if key in self.receipts else httpx.Response(404,json={'error':'police_receipt_not_found'})
            if not self.active: return httpx.Response(403,json={'error':'police_officer_required'})
            return httpx.Response(200,json=view([self.row] if self.eligible else [],self.now))
        data=json.loads(req.content)
        key=data['operation_key']
        assert data['police_cas_version']==1 and data['expected_source_sha256']==self.row['source_sha256'] and data['expected_officer_law_id']==LAW
        if self.row['action']==ACTIONS[2]:
            assert path=='/api/v1/police/investigate' and data.pop('source_ref')==TARGET and data.pop('source_type')=='marketplace_dispute'
        else:
            assert path.endswith(f'/{TARGET}/'+('execute-sanction' if self.row['action']==ACTIONS[0] else 'investigate'))
        assert set(data)=={'police_cas_version','operation_key','expected_source_sha256','expected_officer_law_id'}
        self.police_posts.append(key)
        assert self.active and self.eligible
        if self.police_mode=='pre-fail': raise httpx.ConnectError('fixture unavailable before effect')
        assert key not in self.receipts
        self.receipts[key]={**self.row,'operation_key':key,'civic_did':ME,'result_id':RESULT,'executed_lifetime_tick':self.now}
        self.eligible=False
        if self.police_mode=='lost': raise httpx.ReadTimeout('fixture lost response')
        return httpx.Response(201,json=envelope(self.receipts[key]))


async def step(h,t):
    await h.on_tick({'tick':t})
    await settled(h)
    if h._police_task: await h._police_task


@pytest.mark.asyncio
@pytest.mark.parametrize(('case','action'),[(('no-applicable-deadline' if c=='near-deadline' else c),a) for c in CASES_REQUIRED for a in ACTIONS])
async def test_stage0_police(tmp_path,case,action):
    grid=PoliceGrid(action)
    h=handler(tmp_path,grid.wire)
    try:
        if case=='wrong-role': grid.active=False
        elif case=='unavailable': grid.police_mode='unavailable'
        elif case=='pause': await local_pause(h,True)
        elif case=='no-applicable-deadline': grid.now=10**9
        elif case in ('restart','reconciliation'): grid.police_mode='lost'
        elif case in ('retry','rollback','alert-delivery','expiry'): grid.police_mode='pre-fail'
        await step(h,100)
        if case in ('wrong-role','unavailable','pause'):
            assert not grid.police_posts
        elif case in ('restart','reconciliation','retry','rollback','alert-delivery','expiry'):
            assert len(grid.police_posts)==1
            if case=='restart': h=handler(tmp_path,grid.wire)
            if case=='rollback':
                await local_pause(h,True)
                await step(h,110)
                assert len(grid.police_posts)==1
                h=handler(tmp_path,grid.wire)
                await local_pause(h,False)
            grid.police_mode='unavailable' if case=='alert-delivery' else 'ok'
            if case=='expiry': grid.eligible=False
            await step(h,120)
            if case in ('retry','rollback'):
                assert grid.police_posts==[grid.police_posts[0]]*2 and len(grid.receipts)==1
            else: assert len(grid.police_posts)==1
            history=await local_history(h)
            state='blocked' if case in ('alert-delivery','expiry') else 'done'
            assert any(r['task']==action and r['state']==state for r in history)
        else:
            assert len(grid.police_posts)==1 and len(grid.receipts)==1
            assert any(r['task']==action and r['state']=='done' for r in await local_history(h))
        print('NOESIS_STAGE0_FIXTURE_PASS',action,case)
    finally: await grid.client.aclose()
