import type { Pool } from 'mysql2/promise';
import fc from 'fast-check';
import { expect,it } from 'vitest';
import { AuditChain } from '../../src/audit/chain.js';
import { CivicEvidenceStore, canonical, evidenceFor, sentence } from '../../src/police/civic-evidence.js';
const GRID='genesis',DID='did:civic:noesis:complainant',OTHER='did:civic:noesis:other',ACCUSED='did:civic:noesis:accused';
const LAW='11111111-1111-4111-8111-111111111111', KEY='22222222-2222-4222-8222-222222222222';
const SEL={accused_civic_did:ACCUSED,cited_law_id:LAW,evidence_event_ids:[1]};
const activeLaw={id:LAW,title:'Evidence law',description:'Exact fixture',status:'active',severity:'warning',ruleLogic:{condition:{type:'true'},action:'deny',sanction_on_violation:'warning'},sentencing:{kind:'warning',amount_wei:null,duration_ticks:null}};
const seed=Number(process.env.PBT_SEED??1729),numRuns=Number(process.env.PBT_RUNS??1000);
console.log('[P-CIVICEVIDENCE-01/02/03] seed=%d runs=%d',seed,numRuns);
function rig(f:{active:boolean;visible:boolean;enacted:boolean;exact:boolean;fail:number}){
    const audit=new AuditChain();
    audit.append('nous.direct_message',f.visible?DID:OTHER,{targetDid:ACCUSED,channel:'direct',tick:1},ACCUSED);
    const complaints:unknown[][]=[],evidence:unknown[][]=[],receipts:unknown[][]=[];
    let snapshot=[0,0,0];
    const conn={
        async beginTransaction(){snapshot=[complaints.length,evidence.length,receipts.length];},
        async commit(){},async rollback(){complaints.length=snapshot[0];evidence.length=snapshot[1];receipts.length=snapshot[2];},release(){},
        async query(sql:string,params:unknown[]){
            if(sql.startsWith('SET TRANSACTION'))return [];
            if(sql.includes('SELECT existence_did,status,frozen FROM civic_did_registry'))return [params[1]===DID&&f.active?[{existence_did:'did:noesis:nous:complainant',status:'active',frozen:0}]:[],{}];
            if(sql.includes('SELECT civic_did,existence_did FROM civic_did_registry'))return [[{civic_did:DID,existence_did:'did:noesis:nous:complainant'},{civic_did:ACCUSED,existence_did:'did:noesis:nous:accused'}],{}];
            if(sql.includes('FROM portal_sanction_register'))return [[],{}];
            if(sql.includes('FROM grid_laws'))return [[{law:activeLaw}],{}];
            if(sql.includes('FROM governance_proposals'))return [f.enacted?[{proposal_id:LAW,body_text:canonical(activeLaw)}]:[],{}];
            if(sql.includes('INSERT INTO police_complaints')){if(f.fail===1)throw new Error('injected');complaints.push(params);return [{}];}
            if(sql.includes('INSERT INTO configured_complaint_evidence')){if(f.fail===2)throw new Error('injected');evidence.push(params);return [{}];}
            if(sql.includes('INSERT INTO configured_civic_receipts')){if(f.fail===3)throw new Error('injected');if(receipts.some(r=>r[0]===params[0]&&r[1]===params[1]&&r[2]===params[2]))throw Object.assign(new Error('duplicate'),{code:'ER_DUP_ENTRY'});receipts.push(params);return [{}];}
            if(sql.includes('FROM configured_civic_receipts')){const r=receipts.find(r=>r[0]===params[0]&&r[1]===params[1]&&r[2]===params[2]);return [r?[{receipt_json:r[5]}]:[],{}];}
            throw new Error('unknown query');
        }
    };
    const pool={query:conn.query.bind(conn),getConnection:async()=>conn} as unknown as Pool;
    return {audit,complaints,evidence,receipts,store:new CivicEvidenceStore(pool,audit)};
}
it('P-CIVICEVIDENCE-01/P-CIVICEVIDENCE-02 complaint effect and receipt require actual active exact own evidence and enacted law',async()=>{
    await fc.assert(fc.asyncProperty(fc.record({active:fc.boolean(),visible:fc.boolean(),enacted:fc.boolean(),exact:fc.boolean(),fail:fc.integer({min:0,max:3})}),async(f)=>{
        const r=rig(f),review=await r.store.preview(GRID,DID,SEL);
        const eligible=f.active&&f.visible&&f.enacted;
        expect(!!review).toBe(eligible);
        expect(await r.store.preview(GRID,OTHER,SEL)).toBeNull();
        const cmd={civic_cas_version:1 as const,operation_key:KEY,expected_source_sha256:f.exact&&review?review.source_sha256:'f'.repeat(64)};
        const result=await r.store.fileComplaint(GRID,DID,cmd,SEL,()=>50).catch(()=>null);
        const ok=eligible&&f.exact&&f.fail===0;
        expect(!!result).toBe(ok);
        expect(r.complaints.length).toBe(Number(ok));expect(r.evidence.length).toBe(Number(ok));expect(r.receipts.length).toBe(Number(ok));
        expect(r.audit.query({eventType:'police.complaint_filed'}).length).toBe(Number(ok));
        expect(await r.store.ownReceipt(GRID,OTHER,KEY)).toBeNull();
        if(ok){expect(await r.store.ownReceipt(GRID,DID,KEY)).toEqual(result);await expect(r.store.fileComplaint(GRID,DID,cmd,SEL,()=>60)).rejects.toThrow();expect(r.complaints.length).toBe(1);expect(r.receipts.length).toBe(1);}
    }),{seed,numRuns});
});
it('P-CIVICEVIDENCE-01 actual audit ACL and counterpart tested with generated event relationships',()=>{
    fc.assert(fc.property(fc.constantFrom(DID,ACCUSED,OTHER),fc.constantFrom(DID,ACCUSED,OTHER),fc.boolean(),(actor,target,allowed)=>{
        const audit=new AuditChain(),e=audit.append(allowed?'nous.direct_message':'private.fixture',actor,{targetDid:target,channel:'direct',tick:1},target);
        expect(evidenceFor(e,DID,ACCUSED)!==null).toBe(allowed&&((actor===DID&&target===ACCUSED)||(actor===ACCUSED&&target===DID)));
    }),{seed,numRuns});
});
it('P-CIVICEVIDENCE-03 only exact positive canonical law sentence parameters may authorize a material sanction',()=>{
    fc.assert(fc.property(fc.constantFrom('warning','exile','freeze','fine'),fc.bigInt({min:0n,max:10n**65n}),fc.integer({min:0,max:Number.MAX_SAFE_INTEGER}),fc.boolean(),(kind,amount,duration,expected)=>{
        const value={kind,amount_wei:kind==='fine'?amount.toString():expected?null:'1',duration_ticks:kind==='freeze'?duration:expected?null:5};
        const allow=expected&&(kind!=='fine'||amount>0n&&amount<10n**65n)&&(kind!=='freeze'||duration>0);
        expect(!!sentence(value)).toBe(allow);
    }),{seed,numRuns});
});
