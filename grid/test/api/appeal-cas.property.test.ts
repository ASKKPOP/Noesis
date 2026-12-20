import { createHash } from 'node:crypto';
import type { Pool } from 'mysql2/promise';
import fc from 'fast-check';
import Fastify from 'fastify';
import { expect, it } from 'vitest';
import { registerPoliceRoutes } from '../../src/api/routes/police.js';
import type { GridServices } from '../../src/api/server.js';
import { AuditChain } from '../../src/audit/chain.js';
import '../../src/api/preHandlers/types.js';

const G='genesis', ME='did:civic:noesis:appellant', OTHER='did:civic:noesis:other';
const S='11111111-1111-4111-8111-111111111111', C='22222222-2222-4222-8222-222222222222';
const LAW='33333333-3333-4333-8333-333333333333', TRIAL='44444444-4444-4444-8444-444444444444', KEY='55555555-5555-4555-8555-555555555555';
const sha=(s:string)=>createHash('sha256').update(s).digest('hex');
const seed=Number(process.env.PBT_SEED??1729), numRuns=Number(process.env.PBT_RUNS??1000);
console.log('[P-APPEALCAS-01/P-APPEALCAS-02] seed=%d cases=%d',seed,numRuns);
type Fixture={active:boolean;convicted:boolean;foreign:boolean;valid:boolean;fail:number;frozen?:boolean};
function rig(f:Fixture) {
    const appeals:unknown[][]=[], cases:unknown[][]=[], receipts:unknown[][]=[];
    const stored={sanction_id:S,charge_id:C,trial_case_id:TRIAL,sanction_type:'warning',alleged_law_id:LAW,executed_at_tick:7};
    let snapshot=[0,0,0];
    const conn={
        async beginTransaction(){snapshot=[appeals.length,cases.length,receipts.length];},
        async commit(){},
        async rollback(){appeals.length=snapshot[0];cases.length=snapshot[1];receipts.length=snapshot[2];},
        release(){},
        async query(sql:string,params:unknown[]){
            if(sql.includes('FROM civic_did_registry')) {
                return [params[0]===G&&params[1]===ME&&f.active?[{existence_did:'did:noesis:nous:appellant',status:'active',frozen:f.frozen?1:0}]:[],{}];
            }
            if(sql.includes('FROM police_sanctions s')) {
                const authorized=params[0]===G&&params[1]===ME&&params[2]===ME&&(!params[3]||params[3]===S);
                return [authorized&&f.convicted&&!appeals.length?[stored]:[],{}];
            }
            if(sql.includes('FROM police_appeal_receipts')){
                const r=receipts.find(row=>row[0]===params[0]&&row[1]===params[1]&&row[2]===params[2]);
                return [r?[{receipt_json:r[3]}]:[],{}];
            }
            if(sql.includes('INSERT INTO police_appeals')){
                if(f.fail===1) throw new Error('injected');
                appeals.push(params);return [{},{}];
            }
            if(sql.includes('INSERT INTO court_cases')){
                if(f.fail===2) throw new Error('injected');
                cases.push(params);return [{},{}];
            }
            if(sql.includes('INSERT INTO police_appeal_receipts')){
                if(f.fail===3) throw new Error('injected');
                receipts.push(params);return [{},{}];
            }
            throw new Error('unexpected SQL');
        }
    };
    const pool={query:conn.query.bind(conn),getConnection:async()=>conn} as unknown as Pool;
    const app=Fastify({logger:false});app.addHook('onRequest',async req=>{
        const did=req.headers['x-test-did'];if(typeof did==='string')req.didContext={did,tier:'civic_member'};
    });
    registerPoliceRoutes(app,{gridName:G,pool,audit:new AuditChain(),currentTick:()=>1,lifetimeTick:()=>10,court:{}} as unknown as GridServices);
    return {app,appeals,cases,receipts,stored};
}
it('P-APPEALCAS-01 and P-APPEALCAS-02: actual route exact own convicted sanction, atomic grounds and case/receipt, no duplicate',async()=>{
    await fc.assert(fc.asyncProperty(fc.record({active:fc.boolean(),frozen:fc.boolean(),convicted:fc.boolean(),foreign:fc.boolean(),valid:fc.boolean(),fail:fc.integer({min:0,max:3})}),
        fc.string({minLength:1,maxLength:50}).filter(s=>s.trim()===s),async(f,grounds)=>{
        const r=rig(f);
        const call=(method:'GET'|'POST',path:string,did:string,payload?:object)=>r.app.inject({method,url:path,headers:{'x-test-did':did},...(payload?{payload}:{})});
        const base='/api/v1/gov/appeal',scope=base+'?appeal_cas=1';
        try{
            const review=await call('GET',scope,ME);
            const projection={sanction_id:S,charge_id:C,trial_case_id:TRIAL,sanction_type:'warning',alleged_law_id:LAW,executed_tick:7};
            const fingerprint=sha(JSON.stringify(projection));
            if(f.active)expect(review.json().sanctions).toEqual(f.convicted?[{sanction:projection,sanction_sha256:fingerprint}]:[]);
            else expect(review.statusCode).toBe(403);
            const command={appeal_cas_version:1,operation_key:KEY,sanction_id:S,expected_sanction_sha256:f.valid?fingerprint:'a'.repeat(64),grounds};
            const res=await call('POST',base,f.foreign?OTHER:ME,command);
            const allowed=f.active&&f.convicted&&!f.foreign&&f.valid&&f.fail===0;
            expect(res.statusCode===201).toBe(allowed);
            expect(r.appeals.length).toBe(Number(allowed));
            expect(r.cases.length).toBe(Number(allowed));
            expect(r.receipts.length).toBe(Number(allowed));
            const own=await call('GET',scope+'&receipt_operation_key='+KEY,ME),other=await call('GET',scope+'&receipt_operation_key='+KEY,OTHER);
            expect(other.statusCode).toBe(404);
            if(allowed){
                const receipt=res.json().receipt;
                expect(own.json()).toEqual({receipt});
                expect(receipt.grounds_sha256).toBe(sha(grounds));
                expect(r.appeals[0][4]).toBe(grounds);
                expect(r.cases[0][2]).toBe(receipt.appeal_id);
                expect(r.cases[0][4]).toBe(7);
                expect((await call('POST',base,ME,command)).statusCode).toBe(409);
            }else expect(own.statusCode).toBe(404);
        } finally {await r.app.close();}
    }),{seed,numRuns});
});

it('retains the inactive-actor counterexample as a deterministic regression',async()=>{
    const r=rig({active:false,convicted:true,foreign:false,valid:true,fail:0});
    try{
        const projection={sanction_id:S,charge_id:C,trial_case_id:TRIAL,sanction_type:'warning',alleged_law_id:LAW,executed_tick:7};
        const response=await r.app.inject({method:'POST',url:'/api/v1/gov/appeal',headers:{'x-test-did':ME},payload:{
            appeal_cas_version:1,operation_key:KEY,sanction_id:S,expected_sanction_sha256:sha(JSON.stringify(projection)),grounds:'!'
        }});
        expect(response.statusCode).toBe(409);
        expect(r.appeals).toEqual([]);
        expect(r.cases).toEqual([]);
        expect(r.receipts).toEqual([]);
    }finally{await r.app.close();}
});


it('P-APPEAL-01: an active registered frozen Nous can file and reconcile its exact own appeal',async()=>{
    const r=rig({active:true,frozen:true,convicted:true,foreign:false,valid:true,fail:0});
    const base='/api/v1/gov/appeal';
    try{
        const review=await r.app.inject({method:'GET',url:base+'?appeal_cas=1',headers:{'x-test-did':ME}});
        expect(review.statusCode).toBe(200);
        const command={appeal_cas_version:1,operation_key:KEY,sanction_id:S,expected_sanction_sha256:review.json().sanctions[0].sanction_sha256,grounds:'Appeal grounds'};
        const response=await r.app.inject({method:'POST',url:base,headers:{'x-test-did':ME},payload:command});
        expect(response.statusCode).toBe(201);
        expect((await r.app.inject({method:'GET',url:base+'?appeal_cas=1&receipt_operation_key='+KEY,headers:{'x-test-did':ME}})).json()).toEqual(response.json());
    }finally{await r.app.close();}
});
