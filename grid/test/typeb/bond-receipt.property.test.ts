import fc from 'fast-check';
import Fastify from 'fastify';
import { expect,it } from 'vitest';
import { AuditChain } from '../../src/audit/chain.js';
import { registerRegistryTypeBRoutes } from '../../src/api/routes/registry-type-b.js';
import type { GridServices } from '../../src/api/server.js';
import '../../src/api/preHandlers/types.js';
import { makeTypeBRegistryPool } from '../helpers/type-b-registry-pool.js';
import { REFUND_ELIGIBLE_TICKS } from '../../src/typeb/registry-types.js';
import { TypeBRegistryStore } from '../../src/typeb/type-b-registry-store.js';
const G='genesis';const SPONSOR='did:civic:noesis:sponsor';const OTHER='did:civic:noesis:other';const TYPEB='did:noesis:nous:typeb:0123456789abcdef';const ID='1234567890abcdef1234567890abcdef';
const seed=Number(process.env.PBT_SEED??1729);const numRuns=Number(process.env.PBT_RUNS??1000);
console.log(`[P-BONDRECEIPT-01/P-BONDRECEIPT-02] seed=${seed} cases=${numRuns}`);
it('P-BONDRECEIPT-01 and P-BONDRECEIPT-02: exact own approved direct refund is atomic, slash/legacy zero never proves payment',async()=>{
    await fc.assert(fc.asyncProperty(fc.record({amount:fc.integer({min:1,max:50000}),funded:fc.boolean(),met:fc.boolean(),mature:fc.boolean(),
        mismatch:fc.boolean(),other:fc.boolean(),slash:fc.boolean(),historic:fc.boolean()}),async s=>{
        const db=makeTypeBRegistryPool();const audit=new AuditChain();const app=Fastify({logger:false});
        const roleKey=`${G}::${SPONSOR}`,existence='did:noesis:nous:sponsor',role={existence_did:existence,status:'active',frozen:0};
        db.sponsorRoles.set(roleKey,role);
        db.sponsorRoles.set(`${G}::${OTHER}`,{existence_did:'did:noesis:nous:other',status:'active',frozen:0});

        const issued=10;const now=issued+REFUND_ELIGIBLE_TICKS-(s.mature?0:1);
        db.seedRow({grid_name:G,request_id:ID,ceremony:'beta',status:'issued',type_b_did:TYPEB,sponsor_did:SPONSOR,purpose:'private purpose',bond_amount:s.historic?0:s.amount,filed_tick:0,eligible_tick:0,issued_lifetime_tick:issued});
        db.seedTreasury(s.funded?s.amount:0);db.seedAccount(SPONSOR,1);
        app.addHook('onRequest',async req=>{const did=req.headers['x-test-did'];req.didContext=typeof did==='string'?{did,tier:'civic_member'}:null;});
        registerRegistryTypeBRoutes(app,{gridName:G,pool:db.pool,audit,currentTick:()=>1,lifetimeTick:()=>now} as unknown as GridServices,async()=>s.met&&s.mature?'met':!s.mature?'too_early':'unmet');
        const request=(method:'GET'|'POST',url:string,did:string,payload?:object)=>app.inject({method,url,headers:{'x-test-did':did},...(payload?{payload}:{})});
        const mine='/api/v1/registry/type-b/sponsor/mine?bond_cas=1';const receipt=`${mine}&receipt_request_id=${ID}`;
        try{
            const list=await request('GET',mine,SPONSOR);expect(list.statusCode).toBe(200);
            expect(list.json()).toEqual({bond_receipt_version:1,sponsor_civic_did:SPONSOR,lifetime_tick:now,bonds:s.mature&&!s.historic?[{request_id:ID,type_b_did:TYPEB,amount_wei:String(s.amount),issued_lifetime_tick:issued}]:[],count:s.mature&&!s.historic?1:0});
            expect((await request('GET',mine,OTHER)).json().bonds).toEqual([]);
            expect((await request('GET',receipt,SPONSOR)).statusCode).toBe(404);
            if(s.slash&&!s.historic) await new TypeBRegistryStore(db.pool,audit).slashBond({gridName:G,requestId:ID,tick:now});
            const payload={bond_cas_version:1,expected_amount_wei:String(s.amount+(s.mismatch?1:0)),expected_type_b_did:TYPEB};
            const path=`/api/v1/registry/type-b/${ID}/bond-refund`;
            // P-BONDRECEIPT-03: a normal member read may be stale by the time
            // the refund enters its transaction; no payout or evidence may commit.
            const variants=[{...role,frozen:1},{...role,status:'revoked'},{...role,existence_did:'did:noesis:human:sponsor'},
                {...role,existence_did:'did:noesis:robot:unknown'},null];
            const which=s.amount%6;
            const before=db.snapshot(),balance=db.balanceOf(SPONSOR),treasury=db.treasuryOf();
            if(which===5){
                db.sponsorExiles.add(`${G.toUpperCase()}::${existence}`);
                expect((await request('GET',mine,SPONSOR)).statusCode).toBe(403);
                db.sponsorExiles.clear();
                db.lockedSponsorExiles.add(`${G.toUpperCase()}::${existence}`);
            }else{
                const invalid=variants[which];
                if(invalid)db.sponsorRoles.set(roleKey,invalid);else db.sponsorRoles.delete(roleKey);
                expect((await request('GET',mine,SPONSOR)).statusCode).toBe(403);
                db.sponsorRoles.set(roleKey,role);
                db.lockedSponsorRoles.set(roleKey,invalid);
            }
            expect((await request('POST',path,SPONSOR,payload)).statusCode).toBe(403);
            expect(db.snapshot()).toBe(before);expect(db.balanceOf(SPONSOR)).toBe(balance);expect(db.treasuryOf()).toBe(treasury);
            db.lockedSponsorRoles.clear();db.lockedSponsorExiles.clear();
            expect((await request('GET',receipt,SPONSOR)).statusCode).toBe(404);

            const responses=await Promise.all([request('POST',path,s.other?OTHER:SPONSOR,payload),request('POST',path,s.other?OTHER:SPONSOR,payload)]);
            const allowed=s.funded&&s.met&&s.mature&&!s.mismatch&&!s.other&&!s.slash&&!s.historic;
            expect(responses.filter(r=>r.statusCode===201).length).toBe(allowed?1:0);
            expect(db.balanceOf(SPONSOR)).toBe(BigInt(1+(allowed?s.amount:0)));
            expect(db.treasuryOf()).toBe(BigInt(s.funded&&!allowed?s.amount:0));
            const own=await request('GET',receipt,SPONSOR);const foreign=await request('GET',receipt,OTHER);
            expect(foreign.statusCode).toBe(404);
            if(allowed){const expected={bond_receipt_version:1,request_id:ID,sponsor_civic_did:SPONSOR,type_b_did:TYPEB,amount_wei:String(s.amount),refund_lifetime_tick:now,status:'bond_refunded'};expect(own.json()).toEqual(expected);expect(responses.find(r=>r.statusCode===201)!.json()).toEqual(expected);}else expect(own.statusCode).toBe(404);
        }finally{await app.close();}
    }),{seed,numRuns});
}, 60000);
