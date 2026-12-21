import {expect,it,vi} from 'vitest';
import fc from 'fast-check';
import type {Pool} from 'mysql2/promise';
import type {GridServices} from '../../src/api/server.js';
import type {IAuditStore} from '../../src/db/types.js';
import type {AuditEntry} from '../../src/audit/types.js';
import {AuditChain} from '../../src/audit/chain.js';
import {PersistentAuditChain} from '../../src/db/persistent-chain.js';
import {appendOperatorEvent} from '../../src/audit/operator-events.js';
import {H4DeliveryStore} from '../../src/api/operator/h4-delivery-store.js';
import {h4Sha,type H4Receipt} from '../../src/api/operator/h4-delivery-contract.js';
const GRID='genesis',DID='did:noesis:nous:target',CIVIC='did:civic:noesis:target',OP='op:22222222-2222-4222-8222-222222222222';
const REQUEST='11111111-1111-4111-8111-111111111111',CLAIM='33333333-3333-4333-8333-333333333333';
const correlation=h4Sha(Buffer.from(JSON.stringify(['noesis-h4-audit-v1',GRID,DID,REQUEST])));
const receipt:H4Receipt={force_telos_version:1,grid_name:GRID,target_did:DID,request_id:REQUEST,claim_id:CLAIM,command_sha256:'c'.repeat(64),expected_revision:0,applied_at:101,revision:1,telos_hash_before:'a'.repeat(64),telos_hash_after:'b'.repeat(64)};
const payload={tier:'H4' as const,action:'force_telos',operator_id:OP,target_did:DID,telos_hash_before:receipt.telos_hash_before,telos_hash_after:receipt.telos_hash_after};
const rowBase=()=>({grid_name:GRID,target_did:DID,request_id:REQUEST,civic_did:CIVIC,issuer_did:'did:noesis:human:owner',operator_id:OP,tier:4,issuer_source:'db',expected_revision:0,key_sha256:'d'.repeat(64),command_sha256:receipt.command_sha256,command_ciphertext:null,state:'audit_reserved',claim_id:CLAIM,claimed_at:100,claim_expires_at:130,receipt_json:JSON.stringify(receipt),audit_event_id:null as number|null,audit_event_hash:null as string|null,audit_correlation_sha256:correlation as string|null});
type Persisted={entry:AuditEntry;correlation?:string};
const next=()=>new Promise<void>(resolve=>setImmediate(resolve));
function rig(){
    const records=new Map<number,Persisted>();let fail=false,failLink=false,authorized=true;
    const saved:IAuditStore={async append(_grid,entry,hash){
        if(hash&&fail)throw Object.assign(new Error('fixture persist failed'),{code:'FIXTURE'});
        if(hash&&[...records.values()].some(r=>r.correlation===hash&&r.entry.id!==entry.id))throw Error('correlation conflict');
        const prior=records.get(entry.id!);if(prior){if(prior.entry.eventHash!==entry.eventHash||hash&&prior.correlation!==hash)throw Error('id conflict');return;}
        records.set(entry.id!,{entry,correlation:hash});
    },async loadAll(){return [...records.values()].sort((a,b)=>a.entry.id!-b.entry.id!).map(r=>r.entry);}};
    let row=rowBase(),audit=new PersistentAuditChain(saved,GRID);
    const query=async(sql:string,p:unknown[]=[])=>{
        if(sql.startsWith('SET TRANSACTION'))return [[],[]];
        if(sql.includes('FROM h4_delivery'))return [[{...row}],[]];
        if(sql.startsWith("UPDATE h4_delivery SET state='audit_linked'")){
            if(failLink)throw Error('injected link failure');if(row.state!=='audit_reserved'||p[5]!==row.audit_correlation_sha256)return [{affectedRows:0},[]];
            row.state='audit_linked';row.audit_event_id=Number(p[0]);row.audit_event_hash=String(p[1]);return [{affectedRows:1},[]];
        }
        if(sql.startsWith("UPDATE h4_delivery SET state='completed'")){if(row.state!=='audit_linked'||p[3]!==row.audit_event_hash)return [{affectedRows:0},[]];row.state='completed';return [{affectedRows:1},[]];}
        if(sql.startsWith('SELECT COUNT(*) AS count'))return [[{count:records.size,max_id:Math.max(0,...records.keys())}],[]];
        if(sql.includes('FROM audit_trail')){
            const matched=sql.includes('AND h4_correlation_sha256=')?[...records.values()].find(r=>r.correlation===p[1]):records.get(Number(p[1]));
            if(!matched)return [[],[]];const e=matched.entry;
            return [[{id:e.id,event_type:e.eventType,actor_did:e.actorDid,target_did:e.targetDid,event_hash:e.eventHash,payload:e.payload,h4_correlation_sha256:matched.correlation??null}],[]];
        }
        throw Error('unexpected fixture SQL');
    };
    let tail=Promise.resolve();const pool={query,getConnection:async()=>{let unlock=()=>{};let snapshot=row;return {query,async beginTransaction(){const pending=tail;tail=new Promise<void>(resolve=>{unlock=resolve;});await pending;snapshot={...row};},async commit(){unlock();},async rollback(){row=snapshot;unlock();},release(){}};}} as unknown as Pool;
    const services={pool,audit,gridName:GRID,h4DeliveryEnabled:true,h4DeliveryAuthorized:async()=>authorized} as GridServices;
    return {records,saved,services,get row(){return row;},get audit(){return audit;},setFail(v:boolean){fail=v;},setLinkFailure(v:boolean){failLink=v;},setAuthorized(v:boolean){authorized=v;},legacy(){row.audit_correlation_sha256=null;},
        async restart(){audit=new PersistentAuditChain(saved,GRID);audit.loadEntries(await saved.loadAll(GRID));services.audit=audit;},store:new H4DeliveryStore(pool,services)};
}
it('P-H4AUDIT-01 recovers after durable correlation and process restart or lost link; legacy opaque reservation stays held',async()=>{
    const f=rig();f.setLinkFailure(true);
    expect((await f.store.recoverReserved(DID,REQUEST)).status).toBe(202);await next();expect(f.records.size).toBe(1);
    expect((await f.store.recoverReserved(DID,REQUEST)).status).toBe(202);expect(f.row.state).toBe('audit_reserved');
    const event=f.records.get(1)!;expect(event.correlation).toBe(correlation);expect(event.entry.payload).toEqual(payload);
    expect(JSON.stringify(event.entry)).not.toContain(correlation);await f.restart();f.setLinkFailure(false);
    const responses=await Promise.all([f.store.recoverReserved(DID,REQUEST),f.store.recoverReserved(DID,REQUEST)]);
    expect(responses.every(r=>r.status===200&&r.body?.audit_event_hash===event.entry.eventHash)).toBe(true);
    expect(f.audit.length).toBe(1);expect(f.records.size).toBe(1);expect(f.row.state).toBe('completed');
    const legacy=rig();legacy.legacy();expect((await legacy.store.recoverReserved(DID,REQUEST)).status).toBe(202);expect(legacy.records.size).toBe(0);
});
it('P-H4AUDIT-02 rejects overtaking durable writes even from reentrant listeners, and reconciles the same correlation',async()=>{
    const f=rig();f.setFail(true);let seen:number[]=[];
    f.audit.onAppend(e=>{seen.push(e.id!);if(e.eventType==='operator.telos_forced')f.audit.append('tick','grid',{tick:1});});
    expect((await f.store.recoverReserved(DID,REQUEST)).status).toBe(202);await next();
    expect(f.audit.length).toBe(2);expect(seen).toEqual([1,2]);expect(f.records.size).toBe(0);expect(f.audit.verify().valid).toBe(true);
    f.setFail(false);expect((await f.store.recoverReserved(DID,REQUEST)).status).toBe(202);await next();await next();
    expect([...f.records.keys()]).toEqual([1,2]);expect(f.records.get(1)!.correlation).toBe(correlation);
    expect((await f.store.recoverReserved(DID,REQUEST)).status).toBe(200);expect(f.audit.length).toBe(2);
});
it('P-H4AUDIT-01 simulated crash before event persistence discards only nondurable events and emits one on restored valid head',async()=>{
    const f=rig();f.setFail(true);expect((await f.store.recoverReserved(DID,REQUEST)).status).toBe(202);
    f.audit.append('tick','grid',{tick:2});await next();expect(f.records.size).toBe(0);
    await f.restart();f.setFail(false);expect(f.audit.length).toBe(0);
    expect((await f.store.recoverReserved(DID,REQUEST)).status).toBe(202);await next();
    expect((await f.store.recoverReserved(DID,REQUEST)).status).toBe(200);expect(f.records.size).toBe(1);expect(f.audit.verify().valid).toBe(true);
});
it('P-H4AUDIT-03 proof provider overrides fixture flag and recovery remains possible when disabled',async()=>{
    const f=rig();f.setAuthorized(false);
    expect((await f.store.enqueue(undefined,DID,{} as never)).status).toBe(503);
    expect((await f.store.claim(undefined)).status).toBe(503);
    expect((await f.store.recoverReserved(DID,REQUEST)).status).toBe(202);await next();
    expect((await f.store.recoverReserved(DID,REQUEST)).status).toBe(200);expect(f.records.size).toBe(1);
});
it('P-H4AUDIT-02 private correlation preserves zero-diff public event hash and listener order for generated payloads',()=>{
    const seed=Number(process.env.PBT_SEED??1729),numRuns=Number(process.env.PBT_RUNS??1000);console.log(`[P-H4AUDIT-01/02/03] seed=${seed} runs=${numRuns}`);
    fc.assert(fc.property(fc.integer({min:1,max:10**8}),fc.uint8Array({minLength:32,maxLength:32}).map(b=>Buffer.from(b).toString('hex')),fc.boolean(),(time,corr,includeTail)=>{
        const clock=vi.spyOn(Date,'now').mockReturnValue(time);
        try{
            const plain=new AuditChain(),privateChain=new AuditChain();const plainSeen:AuditEntry[]=[],privateSeen:AuditEntry[]=[];
            plain.onAppend(e=>plainSeen.push(e));privateChain.onAppend(e=>privateSeen.push(e));
            appendOperatorEvent(plain,'operator.telos_forced',OP,payload,DID);
            appendOperatorEvent(privateChain,'operator.telos_forced',OP,payload,DID,corr);
            if(includeTail){plain.append('tick','grid',{tick:1});privateChain.append('tick','grid',{tick:1});}
            expect(privateSeen).toEqual(plainSeen);expect(privateChain.all()).toEqual(plain.all());expect(privateChain.verify().valid).toBe(true);
            expect(privateChain.h4CorrelationOf(1)).toBe(corr);
            expect(()=>appendOperatorEvent(privateChain,'operator.telos_forced',OP,payload,DID,corr)).toThrow();
        }finally{clock.mockRestore();}
    }),{seed,numRuns});
});
it('P-H4AUDIT-01 generated restart and link-failure sequences converge to exactly one durable event',async()=>{
    const seed=Number(process.env.PBT_SEED??1729),numRuns=Number(process.env.PBT_RUNS??1000);
    await fc.assert(fc.asyncProperty(fc.array(fc.constantFrom('recover','restart','failLink','restoreLink','disable','enable'),{minLength:1,maxLength:12}),async ops=>{
        const f=rig();let linked=true;
        for(const op of ops){
            if(op==='restart')await f.restart();
            else if(op==='failLink'){linked=false;f.setLinkFailure(true);}
            else if(op==='restoreLink'){linked=true;f.setLinkFailure(false);}
            else if(op==='disable')f.setAuthorized(false);
            else if(op==='enable')f.setAuthorized(true);
            else{
                const result=await f.store.recoverReserved(DID,REQUEST);
                expect(result.status===200||result.status===202).toBe(true);
                if(result.status===200)expect(f.row.state).toBe('completed');
            }
            expect(f.records.size).toBeLessThanOrEqual(1);
            if(f.row.state==='completed')expect(f.records.size).toBe(1);
            if(!linked&&f.row.state==='audit_reserved'&&f.records.size===1)expect(f.audit.length).toBe(1);
        }
        f.setLinkFailure(false);
        await f.store.recoverReserved(DID,REQUEST);
        expect((await f.store.recoverReserved(DID,REQUEST)).status).toBe(200);
        expect(f.records.size).toBe(1);expect(f.audit.verify().valid).toBe(true);
    }),{seed,numRuns});
},120000);
