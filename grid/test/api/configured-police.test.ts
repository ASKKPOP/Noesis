import { createHash,randomUUID } from 'node:crypto';
import { describe,it,expect } from 'vitest';
import fc from 'fast-check';
import Fastify from 'fastify';
import { AuditChain } from '../../src/audit/chain.js';
import { registerPoliceRoutes } from '../../src/api/routes/police.js';
import { registerMarketRoutes } from '../../src/api/routes/market.js';
import type { GridServices } from '../../src/api/server.js';
import { policeBody, type PoliceAction } from '../../src/police/configured-police.js';
import { makePoliceDb } from '../helpers/police-db.js';
const OFFICER='did:civic:noesis:alice', OTHER='did:civic:noesis:carol', ACCUSED='did:civic:noesis:bob';
const LAW='11111111-1111-4111-8111-111111111111', COMPLAINT='22222222-2222-4222-8222-222222222222', DISPUTE='33333333-3333-4333-8333-333333333333', INV='44444444-4444-4444-8444-444444444444', CHARGE='55555555-5555-4555-8555-555555555555', CASE='66666666-6666-4666-8666-666666666666';
const read='/api/v1/police/officers?police_cas=1';
async function setup(){
    const db=makePoliceDb();let caller=OFFICER;
    for(const did of [OFFICER,OTHER]){db.seedOfficer(did);db.seedCitizen(did);db.officers.get(`genesis|${did}`)!.law_id=LAW;}
    db.seedCitizen(ACCUSED);
    db.seedComplaint({complaint_id:COMPLAINT,accused:ACCUSED});
    db.seedDispute({dispute_id:DISPUTE,buyer:ACCUSED,seller:OTHER,complainant_hash:createHash('sha256').update(OTHER).digest('hex')});
    db.seedInvestigation({investigation_id:INV,source_type:'marketplace_dispute',source_ref:DISPUTE,status:'pending'});
    db.seedCharge({charge_id:CHARGE,accused:ACCUSED,sanction:'warning',status:'convicted'});db.charges.get(CHARGE)!.gov_session_id=CASE;
    db.cases.set(CASE,{case_id:CASE,grid_name:'genesis',kind:'trial',subject_id:CHARGE,charge_id:CHARGE,status:'decided',outcome:'convicted',votes_cast:3,votes_for:2,decided_tick:50});
    const audit=new AuditChain(),app=Fastify();app.addHook('onRequest',async req=>{req.didContext={did:caller,tier:'civic_member'};});
    const services={pool:db.pool,audit,gridName:'genesis',currentTick:()=>100,lifetimeTick:()=>100} as GridServices;
    registerPoliceRoutes(app,services);await registerMarketRoutes(app,services);await app.ready();
    const post=(candidate:any,key=randomUUID(),override={})=>{
        const payload={police_cas_version:1,operation_key:key,expected_officer_law_id:candidate.officer_law_id,expected_source_sha256:candidate.source_sha256,...override};
        const action=candidate.action as PoliceAction;
        if(action==='police_investigate_dispute')return app.inject({method:'POST',url:'/api/v1/police/investigate',payload:{...payload,source_type:'marketplace_dispute',source_ref:DISPUTE}});
        return app.inject({method:'POST',url:action==='police_investigate_complaint'?`/api/v1/police/complaint/${COMPLAINT}/investigate`:`/api/v1/police/charge/${CHARGE}/execute-sanction`,payload});
    };
    return {db,app,post,setCaller:(did:string)=>caller=did,audit};
}
describe('P-POLCONFIG-01/02 configured Police authoritative API',()=>{
    it('exact three actions use actual rows and atomically acknowledge each once; receipts stay actor scoped',async()=>{
        const {db,app,post,setCaller}=await setup();
        try{const result=await app.inject(read);expect(result.statusCode).toBe(200);const cs=result.json().candidates;expect(cs).toHaveLength(3);
            for(const c of cs){const key=randomUUID();const good=await post(c,key);expect(good.statusCode).toBe(201);expect(good.json().receipt).toMatchObject({...c,operation_key:key,civic_did:OFFICER,executed_lifetime_tick:100});expect((await post(c,key)).statusCode).toBe(409);
                expect((await app.inject(`${read}&receipt_operation_key=${key}`)).json()).toEqual(good.json());setCaller(OTHER);expect((await app.inject(`${read}&receipt_operation_key=${key}`)).statusCode).toBe(404);setCaller(OFFICER);}
            expect(db.complaints.get(COMPLAINT)?.status).toBe('investigating');expect(db.investigations.get(INV)?.status).toBe('open');expect(db.investigations.size).toBe(2);expect(db.sanctions.size).toBe(1);expect((await app.inject(read)).json().count).toBe(0);
        }finally{await app.close();}
    });
    it('holds no jury conviction, missing fine amount or freeze duration, wrong or removed officer, changed snapshot and duplicate concurrent intake',async()=>{
        const {db,app,post,setCaller}=await setup();
        try{let cs=(await app.inject(read)).json().candidates;const sanction=cs.find((c:any)=>c.action==='police_execute_sanction');db.cases.get(CASE)!.votes_for=1;expect((await post(sanction)).statusCode).toBe(409);db.cases.get(CASE)!.votes_for=2;db.charges.get(CHARGE)!.recommended_sanction='fine';expect((await post(sanction)).statusCode).toBe(409);db.charges.get(CHARGE)!.recommended_sanction='freeze';expect((await post(sanction)).statusCode).toBe(409);expect((await app.inject(read)).json().candidates.every((r:any)=>r.action!=='police_execute_sanction')).toBe(true);
            const complaint=cs.find((c:any)=>c.action==='police_investigate_complaint');db.officers.get(`genesis|${OFFICER}`)!.status='removed';expect((await app.inject(read)).statusCode).toBe(403);expect((await post(complaint)).statusCode).toBe(409);db.officers.get(`genesis|${OFFICER}`)!.status='active';
            db.seedCitizen(OFFICER,{existenceDid:'did:noesis:human:alice'});expect((await app.inject(read)).statusCode).toBe(403);expect((await post(complaint)).statusCode).toBe(409);db.seedCitizen(OFFICER);
            db.register.set('did:noesis:nous:alice|GENESIS',{existence_did:'did:noesis:nous:alice',grid_name:'GENESIS',kind:'exile'});
            expect((await app.inject(read)).statusCode).toBe(403);expect((await post(complaint)).statusCode).toBe(409);
            db.register.delete('did:noesis:nous:alice|GENESIS');
            expect((await post(complaint,randomUUID(),{unexpected:'raw'})).statusCode).toBe(400);expect((await post(complaint,randomUUID(),{expected_source_sha256:'b'.repeat(64)})).statusCode).toBe(409);
            const results=await Promise.all([post(complaint),post(complaint)]);expect(results.map(r=>r.statusCode).sort()).toEqual([201,409]);expect(db.investigations.size).toBe(2);
            setCaller('did:civic:noesis:human:x');expect((await app.inject(read)).statusCode).toBe(403);expect(db.sanctions.size).toBe(0);
        }finally{await app.close();}
    });
    it.each(['exile'] as const)('applies exactly the convicted %s effect and own receipt in one transaction',async kind=>{
        const {db,app,post}=await setup();
        try {
            db.charges.get(CHARGE)!.recommended_sanction=kind;
            db.existence.set(ACCUSED,'did:noesis:nous:bob');
            const c=(await app.inject(read)).json().candidates.find((r:any)=>r.action==='police_execute_sanction');
            expect(c.sanction_type).toBe(kind);
            const response=await post(c);expect(response.statusCode).toBe(201);expect(response.json().receipt.sanction_type).toBe(kind);
            expect(db.sanctions.size).toBe(1);
            expect(db.register.get('did:noesis:nous:bob|genesis')).toBeTruthy();
        }finally{await app.close();}
    });
    it('duplicate operation key rolls back unrelated state including material exile',async()=>{
        const {db,app,post}=await setup();
        try {
            db.charges.get(CHARGE)!.recommended_sanction='exile';db.existence.set(ACCUSED,'did:noesis:nous:bob');
            const cs=(await app.inject(read)).json().candidates;
            const key=randomUUID(),complaint=cs.find((r:any)=>r.action==='police_investigate_complaint'),charge=cs.find((r:any)=>r.action==='police_execute_sanction');
            expect((await post(complaint,key)).statusCode).toBe(201);
            expect((await post(charge,key)).statusCode).toBe(409);
            expect(db.register.get('did:noesis:nous:bob|genesis')).toBeUndefined();expect(db.charges.get(CHARGE)?.status).toBe('convicted');expect(db.sanctions.size).toBe(0);
            expect((await app.inject(`${read}&receipt_operation_key=${key}`)).json().receipt.action).toBe('police_investigate_complaint');
        }finally{await app.close();}
    });
    it('P-POLCONFIG-01 generated exact body guard rejects altered version, operation key, role or source hash',()=>{
        const seed=Number(process.env.PBT_SEED??1729),numRuns=Number(process.env.PBT_RUNS??1000);console.log(`[P-POLCONFIG-01] seed=${seed} runs=${numRuns}`);
        fc.assert(fc.property(fc.boolean(),fc.boolean(),fc.boolean(),fc.boolean(),(version,key,role,source)=>{
            expect(policeBody({police_cas_version:version?1:0,operation_key:key?'77777777-7777-4777-8777-777777777777':'bad',expected_officer_law_id:role?LAW:'bad',expected_source_sha256:source?'a'.repeat(64):'bad'})).toBe(version&&key&&role&&source);
        }),{seed,numRuns});
    });
});
