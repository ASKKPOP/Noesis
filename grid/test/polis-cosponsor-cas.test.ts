import { describe, expect, it } from 'vitest';
import Fastify from 'fastify';
import { randomUUID } from 'node:crypto';
import { AuditChain } from '../src/audit/chain.js';
import { InMemoryGovBillStore, MySqlGovBillStore } from '../src/gov/gov-bill-store.js';
import type { Pool } from 'mysql2/promise';
import { registerGovRoutes } from '../src/api/routes/gov.js';
import { registerPolisBillsRoute } from '../src/api/routes/polis-bills.js';
import type { GridServices } from '../src/api/server.js';
import { cosponsorHash, checkCosponsor } from '../src/gov/polis-cosponsor.js';
import fc from 'fast-check';

const ALICE='did:civic:noesis:alice';
const BOB='did:civic:noesis:bob';
const CAROL='did:civic:noesis:carol';
const HUMAN='did:civic:noesis:human';
const active=(did:string)=>({status:'active',frozen:false,existenceDid:did===HUMAN?'did:noesis:human:human':`did:noesis:nous:${did.split(':').at(-1)}`});
const headers=(did:string)=>({'x-test-did':did});
async function fixture(){
    const app=Fastify(),store=new InMemoryGovBillStore('genesis'),audit=new AuditChain();
    const services={gridName:'genesis',govStore:store,audit,currentTick:()=>5,civicDidStore:{get:async(_grid:string,did:string)=>active(did)}} as unknown as GridServices;
    app.addHook('onRequest',async req=>{
        const did=req.headers['x-test-did'] as string|undefined;
        req.didContext=did?{did,tier:'civic_member',operatorDid:active(did).existenceDid}:null;
    });
    await registerGovRoutes(app,services);
    registerPolisBillsRoute(app,services);
    await app.ready();
    const draft=await app.inject({method:'POST',url:'/api/v1/gov/bill/draft',headers:headers(ALICE),payload:{title:'Street repair',body:'A public bill about street repair.',category:'infrastructure'}});
    expect(draft.statusCode).toBe(201);
    return {app,store,audit,id:draft.json().bill_id as string};
}
describe('P-POLISCOS-01/02/03 versioned sponsored bill',()=>{
    it('rejects humans/author, atomically commits exact scope and provides only own immutable receipt',async()=>{
        const {app,store,id}=await fixture();
        try{
            const list=(did:string)=>app.inject({method:'GET',url:'/api/v1/polis/bills?polis_cas=1',headers:headers(did)});
            expect((await list(HUMAN)).statusCode).toBe(403);
            expect((await list(ALICE)).json().count).toBe(0);
            const observed=(await list(BOB)).json().bills[0];
            expect(observed.body_text).toBe('A public bill about street repair.');
            const key=randomUUID(),bad=randomUUID(),body={polis_cas_version:1,operation_key:key,expected_bill_sha256:observed.bill_sha256};
            const post=(did:string,payload:object)=>app.inject({method:'POST',url:`/api/v1/gov/bill/${id}/cosponsor`,headers:headers(did),payload});
            expect((await post(HUMAN,body)).statusCode).toBe(403);
            expect((await post(ALICE,body)).statusCode).toBe(409);
            expect((await post(BOB,{...body,operation_key:bad,expected_bill_sha256:'b'.repeat(64)})).statusCode).toBe(409);
            expect((await store.getBill(id))?.cosponsor_count).toBe(0);
            const results=await Promise.all([post(BOB,body),post(BOB,body)]);
            expect(results.map(r=>r.statusCode).sort()).toEqual([201,409]);
            expect((await store.getBill(id))?.cosponsor_count).toBe(1);
            const first=results.find(r=>r.statusCode===201)!.json().receipt;
            expect(first.bill_sha256).toBe(observed.bill_sha256);
            const receipt=(did:string,k:string)=>app.inject({method:'GET',url:`/api/v1/polis/bills?polis_cas=1&receipt_operation_key=${k}`,headers:headers(did)});
            expect((await receipt(BOB,key)).json().receipt).toEqual(first);
            expect((await receipt(CAROL,key)).statusCode).toBe(404);
            expect((await receipt(BOB,bad)).statusCode).toBe(404);
            expect((await list(BOB)).json().count).toBe(0);
            expect((await post(CAROL,{...body,operation_key:randomUUID()})).statusCode).toBe(201);
            expect((await receipt(BOB,key)).json().receipt).toEqual(first);
            await store.setBillStatus(id,'in_session');
            expect((await list(CAROL)).json().count).toBe(0);
            expect((await list(BOB)).json().count).toBe(0);
        }finally{await app.close();}
    });
    it('P-POLISCOS-03 generated scope and fingerprint',async()=>{
        const {app,store,id}=await fixture();
        const seed=Number(process.env.PBT_SEED??1729),numRuns=Number(process.env.PBT_RUNS??process.env.PBT_CASES??1000);
        console.log(`[P-POLISCOS-03] seed=${seed} cases=${numRuns}`);
        try{
            const bill=(await store.getBill(id))!;
            fc.assert(fc.property(fc.boolean(),fc.boolean(),fc.boolean(),fc.integer({min:0,max:100000}), (self,wrong,closed,tick)=>{
                const row={...bill,status:closed?'in_session' as const:'drafted' as const};
                const input={bill_id:id,civic_did:self?ALICE:BOB,operation_key:randomUUID(),expected_bill_sha256:wrong?'f'.repeat(64):cosponsorHash(row),tick,threshold:2};
                if(self||wrong||closed) expect(()=>checkCosponsor(row,input)).toThrow();
                else expect(checkCosponsor(row,input)).toBe(row);
            }),{seed,numRuns});
        }finally{await app.close();}
    });
});


// P-CASSTANDING-01 / P-POLISCOS-03: the transaction rechecks role after the earlier route projection, closing a freeze race.
it('rejects a caller whose role becomes invalid before the transactional dispatch',async()=>{
    const {app,store,id}=await fixture();
    const bill=(await store.getBill(id))!;
    const seed=Number(process.env.PBT_SEED??1729),numRuns=Number(process.env.PBT_RUNS??1000);
    try{
        await fc.assert(fc.asyncProperty(fc.boolean(),fc.boolean(),fc.boolean(),fc.boolean(),async(frozen,revoked,human,exiled)=>{
            let rolledBack=false,committed=false,insertions=0,isolated=false;
            const conn={
                async beginTransaction(){expect(isolated).toBe(true);},
                async rollback(){rolledBack=true;},
                async commit(){committed=true;},
                release(){},
                async query(sql:string){
                    if(sql==='SET TRANSACTION ISOLATION LEVEL REPEATABLE READ'){isolated=true;return [[],{}];}
                    if(sql.includes('FROM civic_did_registry')){
                        expect(sql).toContain('FOR UPDATE');
                        return [[{existence_did:human?'did:noesis:human:bob':'did:noesis:nous:bob',status:revoked?'revoked':'active',frozen:frozen?1:0}],{}];
                    }
                    if(sql.includes('portal_sanction_register')){
                        expect(sql).toContain('FOR UPDATE');
                        return [[{grid_name:exiled?'GENESIS':'another-grid',kind:'exile'}],{}];
                    }
                    if(sql.includes('SELECT bill_id'))return [[bill],{}];
                    if(sql.includes('INSERT INTO'))insertions++;
                    return [{},{}];
                }
            };
            const pool={getConnection:async()=>conn} as unknown as Pool;
            const realStore=new MySqlGovBillStore(pool,'genesis');
            const input={bill_id:id,civic_did:BOB,operation_key:randomUUID(),expected_bill_sha256:cosponsorHash(bill),tick:5,threshold:2};
            const eligible=!frozen&&!revoked&&!human&&!exiled;
            if(eligible)expect((await realStore.exactCosponsor(input)).civic_did).toBe(BOB);
            else await expect(realStore.exactCosponsor(input)).rejects.toThrow('polis_role_changed');
            expect(committed).toBe(eligible);
            expect(rolledBack).toBe(!eligible);
            expect(insertions).toBe(eligible?2:0);
        }),{seed,numRuns,examples:[[false,true,false,false],[false,false,false,true]]});
    }finally{await app.close();}
});
