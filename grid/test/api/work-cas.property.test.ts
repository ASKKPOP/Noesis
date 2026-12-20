import Fastify from 'fastify';
import fc from 'fast-check';
import { randomUUID } from 'node:crypto';
import { expect,it } from 'vitest';
import { AuditChain } from '../../src/audit/chain.js';
import { registerWorkRoutes } from '../../src/api/routes/works.js';
import type { GridServices } from '../../src/api/server.js';
import '../../src/api/preHandlers/types.js';
import { InMemoryWorkStore } from '../helpers/in-memory-work-store.js';
import { workRow } from '../../src/work/work-service.js';
const OWNER = 'did:civic:noesis:owner'; const BUILDER = 'did:civic:noesis:builder'; const VERIFIER = 'did:civic:noesis:verifier';
const HUMAN = 'did:civic:noesis:human:person';
const seed = Number(process.env.PBT_SEED ?? '1729'); const numRuns = Number(process.env.PBT_RUNS ?? '1000');
console.log(`[P-GRIDWORKCAS-01/P-GRIDWORKCAS-02] seed=${seed} cases=${numRuns}`);

it('P-GRIDWORKCAS-01 and P-GRIDWORKCAS-02: all ten action receipts bind the exact actor, card state and public projection, once', async () => {
    const app = Fastify({ logger: false });
    const store = new InMemoryWorkStore();
    const audit = new AuditChain();
    app.addHook('onRequest', async req => {
        const did = req.headers['x-test-did'];
        req.didContext = typeof did === 'string' ? { did, tier: 'civic_member' } : null;
    });
    registerWorkRoutes(app, { gridName: 'genesis', currentTick: () => 100, lifetimeTick: () => 1000, audit, workStore: store,
        civicDidStore: { get: async (_grid: string, did: string) => ({ status: 'active', frozen: false, existenceDid: did === HUMAN ? 'did:noesis:human:person' : 'did:noesis:nous:fixture' }) } } as unknown as GridServices);
    const call = (did: string, method: 'GET'|'POST', url: string, payload?: object) => app.inject({ method,url, headers:{'x-test-did':did}, ...(payload ? {payload}: {}) });
    const getReceipt = (did: string, key: string) => call(did,'GET',`/api/v1/works?work_cas=1&receipt_operation_key=${key}`);
    try {
        await fc.assert(fc.asyncProperty(fc.record({ text: fc.string({minLength:1,maxLength:12}).filter(x=>x.trim().length>0),
            refuse: fc.boolean(), stale: fc.boolean(), privateKey: fc.boolean() }), async s => {
            const key = randomUUID();
            const publicRequest = { goal: `Goal ${s.text}`, for_whom:'members',builder:BUILDER };
            const payload = { work_cas_version:1, operation_key:key,...publicRequest };
            if (s.privateKey) expect((await call(OWNER,'POST','/api/v1/works',{ ...payload, private_goal:'private' })).statusCode).toBe(400);
            expect((await call(HUMAN,'POST','/api/v1/works',payload)).statusCode).toBe(403);
            const both = await Promise.all([call(OWNER,'POST','/api/v1/works',payload),call(OWNER,'POST','/api/v1/works',payload)]);
            expect(both.map(r=>r.statusCode).sort()).toEqual([201,409]);
            const created = both.find(r=>r.statusCode===201)!.json().receipt;
            expect(created).toMatchObject({ operation_key:key,action:'work_create',civic_did:OWNER,base_version:null,base_work_sha256:null,request:publicRequest,result_version:1 });
            const id = created.work_id as string;
            const path = `/api/v1/works/${id}`;
            expect((await getReceipt(BUILDER,key)).json()).toEqual({error:'work_receipt_not_found'});
            const saved: Array<{did:string; key:string; receipt:unknown}> = [{did:OWNER,key,receipt:created}];
            const step = async (did:string, action:string, suffix:string, request:object, wrong:string) => {
                const view = (await call(did,'GET',`${path}?work_cas=1`)).json();
                expect(view).toMatchObject({ work_cas_version:1,civic_did:did,kind:'nous',lifetime_tick:1000 });
                const operation_key = randomUUID();
                const fields = { work_cas_version:1,operation_key,version:view.work.version,expected_work_sha256:view.work_sha256,...request };
                if (s.stale) expect((await call(did,'POST',`${path}/${suffix}`,{...fields,expected_work_sha256:'a'.repeat(64)})).statusCode).toBe(409);
                expect((await call(wrong,'POST',`${path}/${suffix}`,fields)).statusCode).toBe(403);
                const tries = await Promise.all([call(did,'POST',`${path}/${suffix}`,fields),call(did,'POST',`${path}/${suffix}`,fields)]);
                expect(tries.map(r=>r.statusCode).sort()).toEqual([200,409]);
                const receipt = tries.find(r=>r.statusCode===200)!.json().receipt;
                expect(receipt).toMatchObject({ operation_key,action,work_id:id,civic_did:did,base_version:view.work.version,base_work_sha256:view.work_sha256,request,result_version:view.work.version+1 });
                expect(receipt.result_work_sha256).toBe(workRow(receipt.work).hash);
                expect((await call(did,'GET',`${path}?work_cas=1`)).json().work_sha256).toBe(receipt.result_work_sha256);
                saved.push({did,key:operation_key,receipt});
            };
            await step(BUILDER,'work_answer','answer',{accept:true,reason:'agreed'},OWNER);
            await step(OWNER,'work_define','define',{for_what:'good',how:'public',which:[],checks:['check']},VERIFIER);
            await step(BUILDER,'work_plan','plan',{steps:[{do:'do',by_tick:101}]},VERIFIER);
            await step(OWNER,'work_plan_approve','plan/approve',{},BUILDER);
            await step(BUILDER,'work_build','build',{step:1,note:'public result'},OWNER);
            await step(BUILDER,'work_test','test',{check:1,passed:true,evidence:'public evidence'},OWNER);
            if (s.refuse) {
                await step(VERIFIER,'work_verify','verify',{confirm:false,reason:'repeat check'},BUILDER);
                await step(BUILDER,'work_test','test',{check:1,passed:true,evidence:'rechecked'},OWNER);
            }
            await step(VERIFIER,'work_verify','verify',{confirm:true,reason:'checked'},BUILDER);
            await step(BUILDER,'work_deploy','deploy',{where:'Grid card',changed:'verified result'},OWNER);
            await step(BUILDER,'work_notice','notice',{goal_info:'goal',guide:'guide',presentation:'presentation'},OWNER);
            for (const item of saved) expect((await getReceipt(item.did,item.key)).json().receipt).toEqual(item.receipt);
            const view = await call(OWNER,'GET',`${path}?work_cas=1`);
            expect(view.json().work.stage).toBe('done');
            store.rows.clear();
            expect((await getReceipt(OWNER,key)).json().receipt).toEqual(created);
        }),{seed,numRuns});
    } finally { await app.close(); }
}, 300000);

it('P-GRIDWORKCAS-03: bound clock work cannot reopen on a repeated epoch after restart or a passed deadline', async () => {
    const { createHash } = await import('node:crypto');
    const app = Fastify({ logger: false });
    const store = new InMemoryWorkStore();
    const clock = { tick: 5, epoch: 0, startedAt: 12345 };
    let origin = 200;
    app.addHook('onRequest', async req => {
        const did = req.headers['x-test-did']; req.didContext = typeof did === 'string' ? { did, tier: 'civic_member' } : null;
    });
    registerWorkRoutes(app, { gridName:'genesis', clock:{get state(){return {...clock};}},currentTick:()=>clock.tick,lifetimeTick:()=>origin+clock.tick,
        audit:new AuditChain(),workStore:store,civicDidStore:{get: async()=>({status:'active',frozen:false,existenceDid:'did:noesis:nous:fixture'})} } as unknown as GridServices);
    const call = (method:'GET'|'POST',url:string,payload?:object) => app.inject({method,url,headers:{'x-test-did':OWNER},...(payload?{payload}:{})});
    const hash = createHash('sha256').update(`genesis\0${OWNER}\0${clock.epoch}`).digest('hex').slice(0,24);
    try {
        const make = await call('POST','/api/v1/works',{work_cas_version:1,operation_key:randomUUID(),goal:`Check the Grid clock (epoch 0, invitation ${hash})`,for_whom:'members',builder:OWNER});
        expect(make.statusCode).toBe(201);
        const path = `/api/v1/works/${make.json().receipt.work_id}`;
        const scoped = async () => (await call('GET',`${path}?work_cas=1`)).json();
        const write = async (suffix:string, fields:object) => {
            const view=await scoped();
            return call('POST',`${path}/${suffix}`,{work_cas_version:1,operation_key:randomUUID(),version:view.work.version,expected_work_sha256:view.work_sha256,...fields});
        };
        expect(await scoped()).toMatchObject({clock_binding:{epoch:0,started_at:12345,lifetime_origin:200},clock_tick:5,lifetime_tick:205});
        expect((await write('define',{for_what:'Check that the simulated Grid clock is running.',how:'Read the Grid clock endpoint and record its observed tick.',which:['/api/v1/grid/clock'],checks:['Record the observed Grid tick']})).statusCode).toBe(200);
        expect((await write('plan',{steps:[{do:'Record the observed Grid tick',by_tick:10}]})).statusCode).toBe(200);
        expect((await write('plan/approve',{})).statusCode).toBe(200);
        clock.tick=11;
        expect((await write('build',{step:1,note:'Read the Grid clock at its authenticated endpoint.'})).statusCode).toBe(409);
        clock.tick=9; clock.startedAt=99999; origin=220;
        expect((await write('build',{step:1,note:'Read the Grid clock at its authenticated endpoint.'})).statusCode).toBe(409);
        expect((await scoped()).work.stage).toBe('build');
        clock.startedAt=12345; origin=200; clock.tick=10;
        const built=await write('build',{step:1,note:'Read the Grid clock at its authenticated endpoint.'});
        expect(built.statusCode).toBe(200);
        expect(built.json().receipt.work.plan[0].done_tick).toBe(10);
        clock.startedAt=22222; origin=250; clock.tick=10;
        expect((await write('test',{check:1,passed:true,evidence:'/api/v1/grid/clock reached at least tick 10.'})).statusCode).toBe(409);
    } finally { await app.close(); }
});

it('P-GRIDWORKCAS-03: generated boot identity comparisons reject every changed component', async () => {
    const { validClockBinding } = await import('../../src/work/work-cas.js');
    fc.assert(fc.property(fc.nat(1000),fc.integer({min:1,max:1_000_000}),fc.nat(100_000),fc.nat(1000),fc.nat(3),
        (epoch,started_at,lifetime_origin,tick,mutation)=>{
            const binding={epoch,started_at,lifetime_origin};
            const live={...binding,tick};
            if (mutation===1) live.epoch++;
            if (mutation===2) live.started_at++;
            if (mutation===3) live.lifetime_origin++;
            expect(validClockBinding(binding,live)).toBe(mutation===0);
        }),{seed,numRuns,examples:[[0,1,0,0,2]]});
});

import type { Pool } from 'mysql2/promise';
import { MysqlWorkStore } from '../../src/work/mysql-work-store.js';
import { WorkService, workMemberKind } from '../../src/work/work-service.js';
import type { WorkCas } from '../../src/work/work-cas.js';

type LockMember = { existence_did: string; status: string; frozen: number } | null;
const lockMembers = [
    { existence_did:'did:noesis:nous:fixture', status:'active', frozen:0 },
    { existence_did:'did:noesis:legacy', status:'active', frozen:0 },
    { existence_did:'did:noesis:human:fixture', status:'active', frozen:0 },
    { existence_did:'did:noesis:robot:fixture', status:'active', frozen:0 },
    { existence_did:'did:noesis:nous:fixture', status:'active', frozen:1 },
    { existence_did:'did:noesis:nous:fixture', status:'revoked', frozen:0 },
    null,
] satisfies LockMember[];

/** Dial the race between the initial service lookup and the authoritative
 * transaction read. The real MySQL script independently checks the SQL locks. */
function rolePool(actor: LockMember, builder: LockMember, stored?: { json:string; hash:string }, actorExile=false, builderExile=false) {
    const queries:string[]=[];
    let staged=0, committed=0, rolledBack=false;
    const conn={
        beginTransaction:async()=>{queries.push('begin');},
        query:async(sql:string,params:string[])=>{
            queries.push(sql);
            if(sql==='SET TRANSACTION ISOLATION LEVEL REPEATABLE READ')return [[],[]];
            if(sql.includes('portal_sanction_register')) {
                expect(sql).toContain('FOR UPDATE');
                const exiled=(actor?.existence_did===params[0]&&actorExile)||(builder?.existence_did===params[0]&&builderExile);
                return [exiled?[{grid_name:'GENESIS',kind:'exile'}]:[{grid_name:'other',kind:'exile'}],[]];
            }
            expect(sql).toContain('civic_did_registry');
            expect(sql).toContain('FOR UPDATE');
            expect(params[0]).toBe('genesis');
            const member=params[1]===OWNER?actor:builder;
            return [member?[member]:[],[]];
        },
        execute:async(sql:string)=>{
            queries.push(sql);staged++;
            return [{affectedRows:1},[]];
        },
        commit:async()=>{queries.push('commit');committed+=staged;staged=0;},
        rollback:async()=>{queries.push('rollback');staged=0;rolledBack=true;},
        release:()=>undefined,
    };
    const pool={getConnection:async()=>conn,query:async()=>[stored?[{card_json:stored.json,card_hash:stored.hash}]:[]]};
    return {pool:pool as unknown as Pool,queries,counts:()=>({committed,rolledBack})};
}

it('P-CASSTANDING-01 / P-GRIDWORKCAS-04 locked current registry role supersedes stale member reads for insert and replace', async()=>{
    await fc.assert(fc.asyncProperty(fc.integer({min:0,max:lockMembers.length-1}),fc.integer({min:0,max:lockMembers.length-1}),fc.boolean(),fc.boolean(),fc.boolean(),
        async (actorIndex,builderIndex,replace,actorExile,builderExile)=>{
            // Positive role fixtures include modern and legacy Nous; all other
            // members are either legally ineligible for CAS or not known.
            const actor=lockMembers[actorIndex],builderBase=lockMembers[builderIndex];
            const builder=builderBase&&{...builderBase,existence_did:builderBase.existence_did+'builder'};
            const allowed=actorIndex<2 && !actorExile && (replace||(builderIndex<2&&!builderExile));
            const expected=(member:LockMember)=>member&&workMemberKind({existenceDid:member.existence_did,status:member.status,frozen:member.frozen});
            expect(expected(actor)==='nous').toBe(actorIndex<2);
            expect(expected(builder)==='nous').toBe(builderIndex<2);
            const initial = new WorkService({gridName:'genesis',store:new InMemoryWorkStore(),audit:new AuditChain(),newId:randomUUID,memberKind:async()=> 'nous'});
            // OWNER acts on a card created by BUILDER to test a legitimate
            // answer by the owner/assigned builder, including stale role reads.
            const created=await initial.create(BUILDER,{goal:'A public work',for_whom:'members',builder:OWNER},1);
            if(!created.ok)throw new Error('fixture create failed');
            const base=workRow(created.card);
            const fixture=rolePool(actor,builder,base,actorExile,builderExile);
            const svc=new WorkService({gridName:'genesis',store:new MysqlWorkStore(fixture.pool),audit:new AuditChain(),newId:randomUUID,memberKind:async()=> 'nous'});
            const key=randomUUID();
            let result;
            if(replace){
                const cas:WorkCas={action:'work_answer',operationKey:key,baseHash:base.hash,request:{accept:true,reason:'Accepted'}};
                result=await svc.write(OWNER,base.card.work_id,base.card.version,{},2,cas);
            }else{
                const cas:WorkCas={action:'work_create',operationKey:key,baseHash:null,request:{goal:'New public work',for_whom:'members',builder:BUILDER}};
                result=await svc.create(OWNER,cas.request,2,cas);
            }
            expect(result.ok).toBe(allowed);
            expect(fixture.counts()).toEqual({committed:allowed?2:0,rolledBack:!allowed});
            expect(fixture.queries.slice(0,2)).toEqual(['SET TRANSACTION ISOLATION LEVEL REPEATABLE READ','begin']);
            if(allowed){
                const firstWrite=fixture.queries.findIndex(q=>q.startsWith('INSERT INTO works')||q.startsWith('UPDATE works'));
                const locks=fixture.queries.filter(q=>q.includes('FOR UPDATE'));
                expect(locks).toHaveLength(replace?2:4);
                expect(firstWrite).toBeGreaterThan(fixture.queries.lastIndexOf(locks.at(-1)!));
                expect(result.ok&&result.receipt?.operation_key).toBe(key);
            }else{
                expect(fixture.queries.some(q=>q.startsWith('INSERT INTO works')||q.startsWith('UPDATE works')||q.startsWith('INSERT INTO work_action_receipts'))).toBe(false);
            }
        }),{seed,numRuns});
});

it('P-GRIDWORKCAS-01 rejects malformed non-human identities while retaining valid person and legacy Nous distinctions',()=>{
    expect(workMemberKind({existenceDid:'did:noesis:human:ada',status:'active',frozen:false})).toBe('person');
    expect(workMemberKind({existenceDid:'did:noesis:sophia',status:'active',frozen:false})).toBe('nous');
    expect(workMemberKind({existenceDid:'did:noesis:robot:unknown',status:'active',frozen:false})).toBeNull();
    expect(workMemberKind({existenceDid:'did:noesis:nous:known',status:'active',frozen:undefined})).toBeNull();
});
