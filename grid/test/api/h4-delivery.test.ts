import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import Fastify from 'fastify';
import type { Pool } from 'mysql2/promise';
import { Writable } from 'node:stream';
import type { GridServices } from '../../src/api/server.js';
import { registerTelosForceRoute } from '../../src/api/operator/telos-force.js';
import { AuditChain } from '../../src/audit/chain.js';
import type { AuditEntry } from '../../src/audit/types.js';
import { initSodium } from '../../src/whisper/crypto.js';
import { kemKeyFromSeed, kemPublicJwk } from '../../src/crypto/suite.js';
import { h4Open, p2pOpen } from '../../src/whisper/hybrid.js';
import { H4_WINDOW_SECONDS, exactH4Receipt, h4Receipt, h4Request, h4Sha, type H4Claim, type H4Receipt } from '../../src/api/operator/h4-delivery-contract.js';
import { H4DeliveryStore } from '../../src/api/operator/h4-delivery-store.js';
import { CATALOG, NOT_FOR_NOUS } from '../../src/api/brain-catalog/index.js';

const DID='did:noesis:nous:h4-fixture',CIVIC='did:civic:noesis:h4-fixture',GRID='genesis';
const OP_DID='did:noesis:human:fixture',OTHER_OP='did:noesis:human:other';
const OP_ID='op:22222222-2222-4222-8222-222222222222',OTHER_ID='op:44444444-4444-4444-8444-444444444444';
const REQUEST='11111111-1111-4111-8111-111111111111',SECOND='33333333-3333-4333-8333-333333333333';
const PRIVATE='Private reviewed replacement fixture';
const request=(id=REQUEST)=>({force_telos_version:1,request_id:id,expected_revision:0,new_telos:{short_term:[PRIVATE],medium_term:[],long_term:[]}});
const receipt=(claim:H4Claim,applied=claim.claimed_at):H4Receipt=>({force_telos_version:1,grid_name:GRID,target_did:DID,request_id:claim.request_id,
    claim_id:claim.claim_id,command_sha256:claim.command_sha256,expected_revision:claim.expected_revision,applied_at:applied,revision:claim.expected_revision+1,
    telos_hash_before:'a'.repeat(64),telos_hash_after:'b'.repeat(64)});
type DBRow=Record<string,unknown>;

async function fixture(){
    const sodium=await initSodium();
    const ed=sodium.crypto_sign_seed_keypair(Buffer.alloc(32,9));
    const recipient={x25519Secret:Buffer.from(sodium.crypto_sign_ed25519_sk_to_curve25519(ed.privateKey)),kemSeed:Buffer.alloc(64,8)};
    const edJwk={kty:'OKP',crv:'Ed25519',alg:'EdDSA',x:Buffer.from(ed.publicKey).toString('base64url')};
    const kemJwk=kemPublicJwk(kemKeyFromSeed(recipient.kemSeed).publicBytes);
    let audit=new AuditChain();const rows=new Map<string,DBRow>(),auditRows=new Map<number,AuditEntry>();
    let now=1000,issuerValid=true,banned=false,frozen=false,civicActive=true,brainRevoked=false,changedKey=false,failLink=false,persistAudit=true;
    let appended=0,lastAudit:AuditEntry|undefined;
    const listen=()=>audit.onAppend(event=>{appended++;lastAudit=event;if(persistAudit&&event.id!==undefined)auditRows.set(event.id,event);});listen();
    let tail=Promise.resolve();
    const query=async(sql:string,p:unknown[]=[])=>{
        if(sql.startsWith('SET TRANSACTION'))return [[],[]];
        if(sql.startsWith('SELECT UNIX_TIMESTAMP'))return [[{now_seconds:now}],[]];
        if(sql.includes('FROM civic_did_registry'))return [[{civic_did:CIVIC,existence_did:DID,status:civicActive?'active':'revoked',frozen:0}],[]];
        if(sql.includes('FROM portal_sanction_register'))return [[],[]];
        if(sql.includes('FROM nous_registry'))return [[{status:'active'}],[]];
        if(sql.includes('FROM brain_tokens'))return [[{brain_did:DID,public_key_jwk:edJwk,
            kem_public_key_jwk:changedKey?kemPublicJwk(kemKeyFromSeed(Buffer.alloc(64,7)).publicBytes):kemJwk,
            pq_rebind_kid:null,revoked:brainRevoked?1:0,expires_at:100000}],[]];
        if(sql.includes('FROM human_users'))return [[{did:p[1],banned:banned?1:0,frozen:frozen?1:0}],[]];
        if(sql.includes('FROM system_operators'))return [issuerValid?[{did:p[1],operator_id:p[1]===OTHER_OP?OTHER_ID:OP_ID,tier:4}]:[],[]];
        if(sql.startsWith('SELECT claimed_at FROM h4_delivery'))return [[...rows.values()].filter(r=>r.claimed_at!==null).sort((a,b)=>Number(b.claimed_at)-Number(a.claimed_at)).slice(0,1),[]];
        if(sql.includes('FROM h4_delivery')){
            if(sql.includes("state IN"))return [[...rows.values()].filter(r=>['queued','claimed','audit_reserved','audit_linked'].includes(String(r.state))),[]];
            const r=rows.get(String(p[2]));return [r?[{...r}]:[],[]];
        }
        if(sql.startsWith('INSERT INTO h4_delivery')){
            if(rows.has(String(p[2])))throw Object.assign(new Error('duplicate'),{code:'ER_DUP_ENTRY'});
            const row:DBRow={grid_name:p[0],target_did:p[1],request_id:p[2],civic_did:p[3],issuer_did:p[4],operator_id:p[5],tier:p[6],issuer_source:p[7],expected_revision:p[8],key_sha256:p[9],command_sha256:p[10],command_ciphertext:p[11],state:'queued',
                claim_id:null,claimed_at:null,claim_expires_at:null,receipt_json:null,audit_event_id:null,audit_event_hash:null,audit_correlation_sha256:null};
            rows.set(String(p[2]),row);return [{affectedRows:1},[]];
        }
        if(sql.includes("SET state='cancelled'")){const r=rows.get(String(p[2]))!;if(r.state!=='queued')return [{affectedRows:0},[]];r.state='cancelled';r.command_ciphertext=null;return [{affectedRows:1},[]];}
        if(sql.includes("SET state='claimed'")){const r=rows.get(String(p[5]))!;if(r.state!=='queued')return [{affectedRows:0},[]];
            Object.assign(r,{state:'claimed',claim_id:p[0],claimed_at:p[1],claim_expires_at:p[2],command_ciphertext:null});return [{affectedRows:1},[]];}
        if(sql.includes("SET state='audit_reserved'")){const r=rows.get(String(p[4]))!;if(r.state!=='claimed')return [{affectedRows:0},[]];Object.assign(r,{state:'audit_reserved',receipt_json:p[0],audit_correlation_sha256:p[1]});return [{affectedRows:1},[]];}
        if(sql.includes("SET state='audit_linked'")){
            if(failLink)throw new Error('injected correlation loss');
            const r=rows.get(String(p[4]))!;if(r.state!=='audit_reserved')return [{affectedRows:0},[]];Object.assign(r,{state:'audit_linked',audit_event_id:p[0],audit_event_hash:p[1]});return [{affectedRows:1},[]];}
        if(sql.includes("SET state='completed'")){const r=rows.get(String(p[2]))!;if(r.state!=='audit_linked'||r.audit_event_hash!==p[3])return [{affectedRows:0},[]];r.state='completed';return [{affectedRows:1},[]];}
        if(sql.startsWith('SELECT COUNT(*) AS count'))return [[{count:auditRows.size,max_id:Math.max(0,...auditRows.keys())}],[]];
        if(sql.includes('FROM audit_trail')){
            const event=sql.includes('AND h4_correlation_sha256=')?[...auditRows.values()].find(e=>audit.h4CorrelationOf(e.id!)===p[1]):auditRows.get(Number(p[1]));
            return [event?[{id:event.id,event_type:event.eventType,actor_did:event.actorDid,target_did:event.targetDid,event_hash:event.eventHash,payload:event.payload,h4_correlation_sha256:audit.h4CorrelationOf(event.id!)??null}]:[],[]];
        }
        throw new Error('unexpected fixture SQL');
    };
    const pool={query,getConnection:async()=>{
        let unlock:()=>void=()=>{};
        return {query,beginTransaction:async()=>{const prev=tail;tail=new Promise<void>(r=>unlock=r);await prev;},commit:async()=>unlock(),rollback:async()=>unlock(),release:()=>{}};
    }} as unknown as Pool;
    const services={pool,audit,gridName:GRID,h4DeliveryEnabled:true,operatorAllowlist:new Map([[OP_DID,{operatorId:OP_ID,tier:4,source:'db'}],[OTHER_OP,{operatorId:OTHER_ID,tier:4,source:'db'}]]),
        brainTokenStore:{},civicDidStore:{}} as GridServices;
    const output:string[]=[];
    const stream=new Writable({write(chunk,_encoding,callback){output.push(String(chunk));callback();}});
    const app=Fastify({logger:{level:'warn',stream}});
    app.addHook('onRequest',async req=>{
        const role=req.headers['x-fixture-role'];
        if(role==='brain')req.didContext={did:CIVIC,tier:'civic_member',operatorDid:DID};
        else if(role==='other-brain')req.didContext={did:CIVIC,tier:'civic_member',operatorDid:'did:noesis:nous:other'};
        else if(role==='operator')req.didContext={did:OP_DID,tier:'human_visitor',operatorDid:OP_DID,operatorId:OP_ID,operatorTier:4};
        else if(role==='other-operator')req.didContext={did:OTHER_OP,tier:'human_visitor',operatorDid:OTHER_OP,operatorId:OTHER_ID,operatorTier:4};
    });
    registerTelosForceRoute(app,services);await app.ready();
    const post=(url:string,body:unknown,role:string)=>app.inject({method:'POST',url,headers:{'x-fixture-role':role},payload:body as object});
    const enqueue=(id=REQUEST)=>post(`/api/v1/operator/nous/${DID}/telos/force`,request(id),'operator');
    const claim=(role='brain')=>post('/api/v1/brain/h4-delivery/claim',{force_telos_version:1},role);
    const ack=(r:H4Receipt)=>post(`/api/v1/brain/h4-delivery/${r.request_id}/receipt`,r,'brain');
    return {resetAudit:()=>{audit=new AuditChain();services.audit=audit;listen();auditRows.clear();lastAudit=undefined;},app,audit,rows,auditRows,services,output,recipient,enqueue,claim,ack,
        setNow:(n:number)=>now=n,revokeIssuer:()=>issuerValid=false,ban:()=>banned=true,freeze:()=>frozen=true,
        revokeBrain:()=>brainRevoked=true,revokeCivic:()=>civicActive=false,rotate:()=>changedKey=true,
        failLink:()=>failLink=true,linkFailure:(v:boolean)=>failLink=v,persist:(v:boolean)=>persistAudit=v,
        auditCount:()=>appended,lastAudit:()=>lastAudit,keySha:h4Sha(JSON.stringify([edJwk.x,kemJwk.pub]))};
}

describe('P-H4QUEUE-01/02/03 private configured H4 delivery',()=>{
    it('actual single claim, exact encrypted command/authorization, receipt-only rollback and durable audit',async()=>{
        const f=await fixture();try{
            f.services.h4DeliveryEnabled=false;expect((await f.enqueue()).statusCode).toBe(503);expect((await f.claim()).statusCode).toBe(503);expect(f.rows.size).toBe(0);
            f.services.h4DeliveryEnabled=true;expect((await f.enqueue()).statusCode).toBe(202);
            expect(JSON.stringify([...f.rows.values()])).not.toContain(PRIVATE);
            expect((await f.enqueue()).statusCode).toBe(409);
            const responses=await Promise.all([f.claim(),f.claim()]);
            expect(responses.map(r=>r.statusCode).sort()).toEqual([200,409]);
            const response=responses.find(r=>r.statusCode===200)!;expect(response.headers['cache-control']).toBe('private, no-store');
            const c=response.json();expect(c.claim_expires_at-c.claimed_at).toBe(H4_WINDOW_SECONDS);expect(f.rows.get(REQUEST)?.command_ciphertext).toBeNull();
            const command=Buffer.from(c.command_ciphertext,'base64url'),authorization=Buffer.from(c.authorization_ciphertext,'base64url');
            expect(h4Sha(command)).toBe(c.command_sha256);expect(()=>p2pOpen(f.recipient,command)).toThrow();
            expect(JSON.parse(h4Open(f.recipient,command).toString('utf8'))).toEqual({purpose:'noesis-h4-telos-command-v1',
                issuer:{grid_name:GRID,target_did:DID,operator_id:OP_ID,tier:4},recipient:{civic_did:CIVIC,key_sha256:c.key_sha256},
                command:{grid_name:GRID,target_did:DID,...request()}});
            const {force_telos_version,command_ciphertext,authorization_ciphertext,...scope}=c;
            expect(JSON.parse(h4Open(f.recipient,authorization).toString('utf8'))).toEqual({purpose:'noesis-h4-telos-claim-v1',...scope});
            expect((await f.claim('other-brain')).statusCode).toBe(403);
            expect((await f.app.inject({method:'GET',url:`/api/v1/operator/nous/${DID}/telos/force?request_id=${REQUEST}`,headers:{'x-fixture-role':'other-operator'}})).statusCode).toBe(404);
            f.setNow(1040);expect((await f.ack(receipt(c,1031))).statusCode).toBe(409);
            f.services.h4DeliveryEnabled=false;f.revokeIssuer();f.persist(false);
            expect((await f.enqueue(SECOND)).statusCode).toBe(503);expect((await f.claim()).statusCode).toBe(503);
            const r=receipt(c,1010);
            const attempts=await Promise.all([f.ack(r),f.ack(r)]);expect(attempts.map(x=>x.statusCode)).toEqual([202,202]);
            expect(f.audit.query({eventType:'operator.telos_forced'})).toHaveLength(1);
            const event=f.audit.query({eventType:'operator.telos_forced'})[0]!;
            expect(event.payload).toEqual({tier:'H4',action:'force_telos',operator_id:OP_ID,target_did:DID,telos_hash_before:r.telos_hash_before,telos_hash_after:r.telos_hash_after});
            expect((await f.ack({...r,telos_hash_after:'c'.repeat(64)})).statusCode).toBe(409);
            expect((await f.ack(r)).statusCode).toBe(202);f.auditRows.set(event.id!,event);
            expect((await f.ack(r)).json()).toEqual({force_telos_version:1,request_id:REQUEST,status:'completed',audit_event_hash:event.eventHash});
            expect((await f.ack(r)).statusCode).toBe(200);
            expect(f.audit.query({eventType:'operator.telos_forced'})).toHaveLength(1);
            expect(JSON.stringify(f.output)).not.toContain(PRIVATE);
        }finally{await f.app.close();}
    });
    it('authoritative revocation before claim and changed encryption key cancel without delivery',async()=>{
        for(const reason of ['issuer','ban','freeze','key'] as const){const f=await fixture();try{
            expect((await f.enqueue()).statusCode).toBe(202);
            if(reason==='issuer')f.revokeIssuer();else if(reason==='ban')f.ban();else if(reason==='freeze')f.freeze();else f.rotate();
            expect((await f.claim()).statusCode).toBe(204);expect(f.rows.get(REQUEST)?.state).toBe('cancelled');
            expect(f.rows.get(REQUEST)?.command_ciphertext).toBeNull();expect(f.audit.query({eventType:'operator.telos_forced'})).toHaveLength(0);
        }finally{await f.app.close();}}
    });
    it('ambiguous audit link failure never re-emits and holds subsequent deliveries',async()=>{
        const f=await fixture();try{
            expect((await f.enqueue()).statusCode).toBe(202);const c=(await f.claim()).json();f.failLink();
            expect((await f.ack(receipt(c))).statusCode).toBe(202);expect(f.rows.get(REQUEST)?.state).toBe('audit_reserved');
            expect((await f.ack(receipt(c))).statusCode).toBe(202);expect((await f.claim()).statusCode).toBe(409);
            expect((await f.enqueue(SECOND)).statusCode).toBe(409);expect(f.audit.query({eventType:'operator.telos_forced'})).toHaveLength(1);
            f.linkFailure(false);expect((await f.ack(receipt(c))).statusCode).toBe(200);expect(f.audit.query({eventType:'operator.telos_forced'})).toHaveLength(1);
        }finally{await f.app.close();}
    });
    it('clock regression cannot extend or regenerate a prior claim',async()=>{
        const f=await fixture();try{
            await f.enqueue();const c=(await f.claim()).json();const r=receipt(c);
            expect((await f.ack(r)).statusCode).toBe(202);expect((await f.ack(r)).statusCode).toBe(200);
            expect((await f.enqueue(SECOND)).statusCode).toBe(202);
            f.setNow(999);expect((await f.claim()).statusCode).toBe(503);expect(f.rows.get(SECOND)?.state).toBe('queued');
            f.setNow(1001);const next=await f.claim();expect(next.statusCode).toBe(200);expect(next.json().request_id).toBe(SECOND);
            expect(next.json().claimed_at).toBe(1001);expect((await f.claim()).statusCode).toBe(409);
        }finally{await f.app.close();}
    });
    it('P-H4QUEUE-03 generated actual store sequences retain one receipt and at most one audit event',async()=>{
        const seed=Number(process.env.PBT_SEED??1729),numRuns=Number(process.env.PBT_RUNS??10000);
        console.log(`P-H4QUEUE-03 seed=${seed} runs=${numRuns}`);
        const f=await fixture();
        const store=new H4DeliveryStore(f.services.pool!,f.services);
        const ctx={did:CIVIC,tier:'civic_member' as const,operatorDid:DID};
        f.services.h4DeliveryEnabled=false;
        try{
            await fc.assert(fc.asyncProperty(fc.boolean(),fc.boolean(),fc.array(fc.constantFrom('exact','wrong','persist'),{minLength:1,maxLength:8}),
                async(failLink,persistFirst,ops)=>{
                    f.rows.clear();f.resetAudit();f.setNow(1040);f.linkFailure(failLink);f.persist(persistFirst);
                    const c:H4Claim={force_telos_version:1,grid_name:GRID,target_did:DID,civic_did:CIVIC,operator_id:OP_ID,tier:4,
                        request_id:REQUEST,expected_revision:0,key_sha256:f.keySha,command_sha256:'d'.repeat(64),
                        claim_id:SECOND,claimed_at:1000,claim_expires_at:1030};
                    f.rows.set(REQUEST,{...c,issuer_did:OP_DID,issuer_source:'db',command_ciphertext:null,
                        state:'claimed',receipt_json:null,audit_event_id:null,audit_event_hash:null,audit_correlation_sha256:null});
                    const before=f.auditCount();let accepted=false,persisted=false;
                    for(const op of ops){
                        if(op==='persist'){
                            if(accepted){const event=f.lastAudit()!;f.auditRows.set(event.id!,event);persisted=true;}
                        }else if(op==='wrong'){
                            expect((await store.receipt(ctx,REQUEST,{...receipt(c,1005),applied_at:1031})).status).toBe(409);
                        }else{
                            const expected=!accepted||failLink||!persisted?202:200;
                            const result=await store.receipt(ctx,REQUEST,receipt(c,1005));expect(result.status).toBe(expected);
                            if(!accepted){accepted=true;persisted=persistFirst;}
                        }
                        expect(f.auditCount()-before).toBe(accepted?1:0);
                    }
                }),{seed,numRuns});
        }finally{await f.app.close();}
    },120000);
    it('excludes the private H4 paths from all model catalog tools',()=>{
        for(const route of ['POST /api/v1/brain/h4-delivery/claim','POST /api/v1/brain/h4-delivery/:requestId/receipt']){
            expect(CATALOG.some(row=>row.route===route)).toBe(false);expect(NOT_FOR_NOUS[route]).toBeTruthy();
        }
    });
    it('P-H4QUEUE-01 and P-H4QUEUE-02 generated exact bounded input and claim receipt',()=>{
        const seed=Number(process.env.PBT_SEED??1729),numRuns=Number(process.env.PBT_RUNS??10000);
        console.log(`P-H4QUEUE-01 P-H4QUEUE-02 seed=${seed} runs=${numRuns}`);
        fc.assert(fc.property(fc.integer({min:1,max:1000000000}),fc.integer({min:-1,max:31}),fc.boolean(),fc.boolean(),fc.boolean(),fc.boolean(),
            (now,offset,target,claimKey,hash,revision)=>{
                const c:H4Claim={force_telos_version:1,grid_name:GRID,target_did:DID,civic_did:CIVIC,operator_id:OP_ID,tier:4,request_id:REQUEST,
                    expected_revision:now,key_sha256:'d'.repeat(64),command_sha256:'e'.repeat(64),claim_id:SECOND,claimed_at:now,claim_expires_at:now+30};
                const r={...receipt(c,now+offset),target_did:target?DID:'did:noesis:nous:other',claim_id:claimKey?SECOND:REQUEST,
                    command_sha256:hash?c.command_sha256:'f'.repeat(64),expected_revision:revision?now:now-1,revision:revision?now+1:now};
                const parsed=h4Receipt(r);
                expect(parsed!==null&&exactH4Receipt(c,parsed)).toBe(offset>=0&&offset<=30&&target&&claimKey&&hash&&revision);
                const body=request();
                expect(h4Request({...body,expected_revision:now})!==null).toBe(true);
                expect(h4Request({...body,new_telos:{...body.new_telos,arbitrary:[PRIVATE]}})).toBeNull();
            }),{seed,numRuns});
    });
});
