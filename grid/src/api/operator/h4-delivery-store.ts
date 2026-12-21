/** P-H4QUEUE-01/02/03: private H4 one-use delivery and conservative audit correlation. */
import { randomUUID } from 'node:crypto';
import type { Pool, PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import type { GridServices } from '../server.js';
import type { DIDContext } from '../preHandlers/types.js';
import { resolveOperator } from '../preHandlers/operatorAuth.js';
import { beginConfiguredStandingTransaction, hasCurrentGridExile } from '../../portal-identity/configured-standing.js';
import { NOUS_EXISTENCE_DID_RE, CIVIC_DID_RE, CIVIC_HUMAN_DID_PREFIX_RE, HUMAN_DID_RE } from '../../util/id-patterns.js';
import { logger } from '../../util/logger.js';
import { PersistentAuditChain } from '../../db/persistent-chain.js';
import { appendOperatorEvent } from '../../audit/operator-events.js';
import { H4_MAGIC, P2P_V2_MIN_BYTES } from '../../whisper/hybrid.js';
import { H4_WINDOW_SECONDS, exactH4Receipt, h4Hash, h4Issuer, h4Recipient, h4Receipt, h4Sha, h4Uint, h4Uuid,
    sealH4Claim, sealH4Command, type H4Claim, type H4Issuer, type H4Receipt, type H4Request } from './h4-delivery-contract.js';

type Source='env'|'db';
type State='queued'|'claimed'|'audit_reserved'|'audit_linked'|'completed'|'cancelled';
interface Issuer {did:string; scope:H4Issuer; source:Source}
interface Row extends RowDataPacket {
    grid_name:string;target_did:string;request_id:string;civic_did:string;issuer_did:string;operator_id:string;
    tier:4|5;issuer_source:Source;expected_revision:number;key_sha256:string;command_sha256:string;
    command_ciphertext:Buffer|null;state:State;claim_id:string|null;claimed_at:number|null;claim_expires_at:number|null;
    receipt_json:string|null;audit_event_id:number|null;audit_event_hash:string|null;audit_correlation_sha256:string|null;
}
export interface H4Result {status:number;body?:Record<string,unknown>}
const unavailable=():H4Result=>({status:503,body:{error:'h4_delivery_unavailable'}});
const refused=():H4Result=>({status:403,body:{error:'h4_scope_unavailable'}});
const conflict=():H4Result=>({status:409,body:{error:'h4_request_conflict'}});
const inFlight=():H4Result=>({status:409,body:{error:'h4_delivery_in_flight'}});
const notFound=():H4Result=>({status:404,body:{error:'h4_request_not_found'}});
const pending=(id:string):H4Result=>({status:202,body:{force_telos_version:1,request_id:id,status:'audit_pending'}});
const completed=(id:string,hash:string):H4Result=>({status:200,body:{force_telos_version:1,request_id:id,status:'completed',audit_event_hash:hash}});
const none=():H4Result=>({status:204});
const COLUMNS='grid_name,target_did,request_id,civic_did,issuer_did,operator_id,tier,issuer_source,expected_revision,key_sha256,command_sha256,command_ciphertext,state,claim_id,claimed_at,claim_expires_at,receipt_json,audit_event_id,audit_event_hash,audit_correlation_sha256';
const record=(v:unknown):Record<string,unknown>|null=>{
    if(typeof v==='string'){try{v=JSON.parse(v);}catch{return null;}}
    return typeof v==='object'&&v!==null&&!Array.isArray(v)?v as Record<string,unknown>:null;
};
const booleanZero=(v:unknown)=>v===0||v==='0';

export function operatorIssuer(services:GridServices,ctx:DIDContext|null|undefined,target:string):Issuer|null{
    if(!ctx?.operatorDid||!HUMAN_DID_RE.test(ctx.operatorDid)||!ctx.operatorId||!ctx.operatorTier||!services.operatorAllowlist)return null;
    const held=resolveOperator(ctx.operatorDid,services.operatorAllowlist);
    const scope=h4Issuer(services.gridName,target,ctx.operatorId,ctx.operatorTier);
    return scope&&held?.operatorId===scope.operator_id&&held.tier===scope.tier&&
        (held.source==='db'||held.source==='env')?{did:ctx.operatorDid,scope,source:held.source}:null;
}
function brainActor(ctx:DIDContext|null|undefined):{did:string;civic:string}|null{
    return ctx?.tier==='civic_member'&&typeof ctx.operatorDid==='string'&&NOUS_EXISTENCE_DID_RE.test(ctx.operatorDid)&&
        CIVIC_DID_RE.test(ctx.did)?{did:ctx.operatorDid,civic:ctx.did}:null;
}
function claimOf(row:Row):H4Claim|null{
    if(!h4Uuid(row.claim_id)||!h4Uint(row.claimed_at)||!h4Uint(row.claim_expires_at)||
        row.claim_expires_at!==row.claimed_at+H4_WINDOW_SECONDS||!h4Uuid(row.request_id)||!h4Uint(row.expected_revision)||
        !h4Hash(row.command_sha256)||!h4Hash(row.key_sha256)||!h4Issuer(row.grid_name,row.target_did,row.operator_id,row.tier))return null;
    return {force_telos_version:1,grid_name:row.grid_name,target_did:row.target_did,civic_did:row.civic_did,
        operator_id:row.operator_id,tier:row.tier,request_id:row.request_id,expected_revision:row.expected_revision,
        key_sha256:row.key_sha256,command_sha256:row.command_sha256,claim_id:row.claim_id,
        claimed_at:row.claimed_at,claim_expires_at:row.claim_expires_at};
}
function exactStoredReceipt(row:Row,receipt:H4Receipt):boolean{
    const saved=h4Receipt(record(row.receipt_json));
    return saved!==null&&JSON.stringify(saved)===JSON.stringify(receipt);
}
const correlationFor=(row:Pick<Row,'grid_name'|'target_did'|'request_id'>):string=>h4Sha(Buffer.from(JSON.stringify(['noesis-h4-audit-v1',row.grid_name,row.target_did,row.request_id]),'utf8'));
const auditPayload=(row:Row,receipt:H4Receipt)=>({tier:'H4' as const,action:'force_telos',operator_id:row.operator_id,
    target_did:row.target_did,telos_hash_before:receipt.telos_hash_before,telos_hash_after:receipt.telos_hash_after});

export class H4DeliveryStore {
    private recoveryAfter:[string,string]|null=null;
    constructor(private readonly pool:Pool,private readonly services:GridServices){}
    private async tx<T>(fn:(conn:PoolConnection)=>Promise<T>):Promise<T>{
        const conn=await this.pool.getConnection();
        try{await beginConfiguredStandingTransaction(conn);const result=await fn(conn);await conn.commit();return result;}
        catch(error){await conn.rollback();throw error;}finally{conn.release();}
    }
    private async enabled():Promise<boolean>{
        try{return this.services.h4DeliveryAuthorized?await this.services.h4DeliveryAuthorized():this.services.h4DeliveryEnabled===true;}
        catch{return false;}
    }
    private async now(conn:PoolConnection):Promise<number>{
        const [rows]=await conn.query<RowDataPacket[]>('SELECT UNIX_TIMESTAMP() AS now_seconds');
        const value=rows[0]?.now_seconds;
        const n=typeof value==='number'||(typeof value==='string'&&/^[1-9][0-9]*$/.test(value))?Number(value):0;
        if(!h4Uint(n)||n===0||n>Number.MAX_SAFE_INTEGER-H4_WINDOW_SECONDS)throw new Error('invalid_h4_clock');
        return n;
    }
    private async currentIssuer(conn:PoolConnection,issuer:Issuer):Promise<boolean>{
        const allowlist=this.services.operatorAllowlist;
        const held=allowlist&&resolveOperator(issuer.did,allowlist);
        if(held?.operatorId!==issuer.scope.operator_id||held.tier!==issuer.scope.tier||held.source!==issuer.source)return false;
        const [humans]=await conn.query<RowDataPacket[]>(
            'SELECT did,banned,frozen FROM human_users WHERE grid_name=BINARY ? AND did=BINARY ? FOR UPDATE',
            [this.services.gridName,issuer.did]);
        if(!humans[0]||humans[0].did!==issuer.did||!booleanZero(humans[0].banned)||!booleanZero(humans[0].frozen))return false;
        if(issuer.source==='env')return true;
        const [rows]=await conn.query<RowDataPacket[]>(
            'SELECT did,operator_id,tier FROM system_operators WHERE grid_name=BINARY ? AND did=BINARY ? FOR UPDATE',
            [this.services.gridName,issuer.did]);
        const r=rows[0];
        return !!r&&r.did===issuer.did&&r.operator_id===issuer.scope.operator_id&&Number(r.tier)===issuer.scope.tier;
    }
    private async recipient(conn:PoolConnection,did:string,expectedCivic?:string){
        if(!NOUS_EXISTENCE_DID_RE.test(did))return null;
        const [civics]=await conn.query<RowDataPacket[]>(
            'SELECT civic_did,existence_did,status,frozen FROM civic_did_registry WHERE grid_name=BINARY ? AND existence_did=BINARY ? FOR UPDATE',
            [this.services.gridName,did]);
        const civic=civics[0];
        if(!civic||civic.existence_did!==did||civic.status!=='active'||!booleanZero(civic.frozen)||
            typeof civic.civic_did!=='string'||!CIVIC_DID_RE.test(civic.civic_did)||CIVIC_HUMAN_DID_PREFIX_RE.test(civic.civic_did)||
            (expectedCivic!==undefined&&expectedCivic!==civic.civic_did)||
            await hasCurrentGridExile(conn,this.services.gridName,did,true))return null;
        const [nous]=await conn.query<RowDataPacket[]>('SELECT status FROM nous_registry WHERE grid_name=BINARY ? AND did=BINARY ? FOR UPDATE',[this.services.gridName,did]);
        if(nous[0]?.status==='deleted'||this.services.registry?.get(did)?.status==='deleted')return null;
        const [tokens]=await conn.query<RowDataPacket[]>(
            'SELECT brain_did,public_key_jwk,kem_public_key_jwk,pq_rebind_kid,revoked,expires_at FROM brain_tokens WHERE grid_name=BINARY ? AND brain_did=BINARY ? FOR UPDATE',
            [this.services.gridName,did]);
        const token=tokens[0];if(!token||token.brain_did!==did||!booleanZero(token.revoked)||token.pq_rebind_kid!==null||
            !h4Uint(Number(token.expires_at))||Number(token.expires_at)<=await this.now(conn))return null;
        const ed=record(token.public_key_jwk),kem=record(token.kem_public_key_jwk);
        return ed&&kem?h4Recipient(civic.civic_did,ed,kem):null;
    }
    private async row(conn:Pool|PoolConnection,did:string,id:string,lock=false):Promise<Row|null>{
        const [rows]=await conn.query<Row[]>(`SELECT ${COLUMNS} FROM h4_delivery WHERE grid_name=BINARY ? AND target_did=BINARY ? AND request_id=BINARY ?${lock?' FOR UPDATE':''}`,[this.services.gridName,did,id]);
        return rows[0]??null;
    }
    private async outstanding(conn:PoolConnection,did:string):Promise<Row[]>{
        const [rows]=await conn.query<Row[]>(`SELECT ${COLUMNS} FROM h4_delivery WHERE grid_name=BINARY ? AND target_did=BINARY ? AND state IN ('queued','claimed','audit_reserved','audit_linked') FOR UPDATE`,[this.services.gridName,did]);
        return rows;
    }
    async enqueue(ctx:DIDContext|null|undefined,target:string,request:H4Request):Promise<H4Result>{
        if(!await this.enabled())return unavailable();
        const issuer=operatorIssuer(this.services,ctx,target);if(!issuer)return refused();
        return this.tx(async conn=>{
            const recipient=await this.recipient(conn,target);
            if(!recipient||!await this.currentIssuer(conn,issuer))return refused();
            if(await this.row(conn,target,request.request_id,true))return conflict();
            if((await this.outstanding(conn,target)).length)return inFlight();
            const command=sealH4Command(issuer.scope,recipient,request),hash=h4Sha(command);
            if(!await this.enabled())return unavailable();
            try{await conn.query(`INSERT INTO h4_delivery
                (grid_name,target_did,request_id,civic_did,issuer_did,operator_id,tier,issuer_source,expected_revision,key_sha256,command_sha256,command_ciphertext,state)
                VALUES (?,?,?,?,?,?,?,?,?,?,?,?,'queued')`,[this.services.gridName,target,request.request_id,recipient.civic_did,issuer.did,
                issuer.scope.operator_id,issuer.scope.tier,issuer.source,request.expected_revision,recipient.key_sha256,hash,command]);}
            catch(error){if((error as {code?:string}).code==='ER_DUP_ENTRY')return conflict();throw error;}
            return {status:202,body:{force_telos_version:1,grid_name:this.services.gridName,target_did:target,request_id:request.request_id,status:'queued'}};
        });
    }
    async claim(ctx:DIDContext|null|undefined):Promise<H4Result>{
        if(!await this.enabled())return unavailable();
        const actor=brainActor(ctx);if(!actor)return refused();
        return this.tx(async conn=>{
            const recipient=await this.recipient(conn,actor.did,actor.civic);
            if(!recipient)return refused();
            const rows=await this.outstanding(conn,actor.did);
            if(!rows.length)return none();
            if(rows.length!==1||rows[0]!.state!=='queued')return inFlight();
            const row=rows[0]!;
            const issuer=h4Issuer(row.grid_name,row.target_did,row.operator_id,row.tier);
            if(!issuer||row.civic_did!==actor.civic||row.key_sha256!==recipient.key_sha256||!h4Uuid(row.request_id)||
                !h4Uint(row.expected_revision)||!Buffer.isBuffer(row.command_ciphertext)||
                row.command_ciphertext.length<P2P_V2_MIN_BYTES||!row.command_ciphertext.subarray(0,4).equals(H4_MAGIC)||
                h4Sha(row.command_ciphertext)!==row.command_sha256||
                !await this.currentIssuer(conn,{did:row.issuer_did,source:row.issuer_source,scope:issuer})){
                // Revoked or changed before authorization. Never deliver the old ciphertext to the changed key/role.
                await conn.query("UPDATE h4_delivery SET state='cancelled',command_ciphertext=NULL WHERE grid_name=BINARY ? AND target_did=BINARY ? AND request_id=BINARY ? AND state='queued'",[this.services.gridName,actor.did,row.request_id]);
                return none();
            }
            const claimedAt=await this.now(conn),claimId=randomUUID();
            // A backwards authoritative clock must never reopen or extend a prior handoff.
            const [past]=await conn.query<RowDataPacket[]>(
                'SELECT claimed_at FROM h4_delivery WHERE grid_name=BINARY ? AND target_did=BINARY ? AND claimed_at IS NOT NULL ORDER BY claimed_at DESC LIMIT 1 FOR UPDATE',
                [this.services.gridName,actor.did]);
            if(past[0]&&(!h4Uint(Number(past[0].claimed_at))||Number(past[0].claimed_at)>claimedAt))return unavailable();
            if(!await this.enabled())return unavailable();
            const claim:H4Claim={force_telos_version:1,grid_name:row.grid_name,target_did:actor.did,civic_did:actor.civic,
                operator_id:row.operator_id,tier:row.tier,request_id:row.request_id,expected_revision:row.expected_revision,
                key_sha256:recipient.key_sha256,command_sha256:row.command_sha256,claim_id:claimId,claimed_at:claimedAt,claim_expires_at:claimedAt+H4_WINDOW_SECONDS};
            const authorization=sealH4Claim(claim,recipient);
            const encryptedCommand=row.command_ciphertext.toString('base64url');
            const [result]=await conn.query<ResultSetHeader>(
                "UPDATE h4_delivery SET state='claimed',claim_id=?,claimed_at=?,claim_expires_at=?,command_ciphertext=NULL WHERE grid_name=BINARY ? AND target_did=BINARY ? AND request_id=BINARY ? AND state='queued'",
                [claimId,claimedAt,claim.claim_expires_at,this.services.gridName,actor.did,row.request_id]);
            if(result.affectedRows!==1)return inFlight();
            // Commit first; the authorization is returned once. Lost reply remains held; no ciphertext is retransmitted.
            return {status:200,body:{...claim,command_ciphertext:encryptedCommand,
                authorization_ciphertext:authorization.toString('base64url')}};
        });
    }
    async status(ctx:DIDContext|null|undefined,target:string,id:string):Promise<H4Result>{
        const issuer=operatorIssuer(this.services,ctx,target);if(!issuer)return refused();
        return this.tx(async conn=>{
            if(!await this.currentIssuer(conn,issuer))return refused();
            const row=await this.row(conn,target,id,true);
            if(!row||row.issuer_did!==issuer.did||row.operator_id!==issuer.scope.operator_id||row.tier!==issuer.scope.tier||
                row.issuer_source!==issuer.source)return notFound();
            const receipt=h4Receipt(record(row.receipt_json));
            const complete=row.state==='completed'&&receipt&&(await this.verifyPersistedAudit(conn,row,receipt)).status===200;
            const status=row.state==='audit_reserved'||row.state==='audit_linked'||(row.state==='completed'&&!complete)?'audit_pending':
                row.state==='claimed'&&row.claim_expires_at!==null&&row.claim_expires_at<await this.now(conn)?'expired_hold':row.state;
            const base={force_telos_version:1,grid_name:row.grid_name,target_did:target,request_id:id,status};
            return {status:200,body:status==='completed'&&receipt&&h4Hash(row.audit_event_hash)?{...base,
                telos_hash_before:receipt.telos_hash_before,telos_hash_after:receipt.telos_hash_after,audit_event_hash:row.audit_event_hash}:base};
        });
    }
    async receipt(ctx:DIDContext|null|undefined,id:string,receipt:H4Receipt):Promise<H4Result>{
        const actor=brainActor(ctx);
        if(!actor||receipt.request_id!==id||receipt.target_did!==actor.did||receipt.grid_name!==this.services.gridName)return refused();
        const response=await this.tx(async conn=>{
            const recipient=await this.recipient(conn,actor.did,actor.civic);if(!recipient)return refused();
            const row=await this.row(conn,actor.did,id,true);
            if(!row||row.civic_did!==actor.civic||row.key_sha256!==recipient.key_sha256)return notFound();
            const claim=claimOf(row);
            if(!claim||!exactH4Receipt(claim,receipt)||receipt.applied_at>await this.now(conn))return conflict();
            if(row.state==='completed'||row.state==='audit_linked'){
                return exactStoredReceipt(row,receipt)?await this.verifyPersistedAudit(conn,row,receipt):conflict();
            }
            if(row.state==='audit_reserved')return exactStoredReceipt(row,receipt)?pending(id):conflict();
            if(row.state!=='claimed')return conflict();
            const [reserved]=await conn.query<ResultSetHeader>(
                "UPDATE h4_delivery SET state='audit_reserved',receipt_json=?,audit_correlation_sha256=? WHERE grid_name=BINARY ? AND target_did=BINARY ? AND request_id=BINARY ? AND state='claimed'",
                [JSON.stringify(receipt),correlationFor(row),this.services.gridName,actor.did,id]);
            return reserved.affectedRows===1?pending(id):conflict();
        });
        // Receipt reservation is already durable. A losing race or crash can only recover
        // this exact accepted effect; it has no path back to command authorization.
        return response.status===202?this.recoverReserved(actor.did,id):response;
    }
    /** Only a completely persisted, verified current head can receive a new correlated append. */
    private async durableHead(conn:PoolConnection):Promise<boolean>{
        const audit=this.services.audit;
        const [rows]=await conn.query<RowDataPacket[]>('SELECT COUNT(*) AS count,COALESCE(MAX(id),0) AS max_id FROM audit_trail WHERE grid_name=BINARY ?',[this.services.gridName]);
        const count=Number(rows[0]?.count),max=Number(rows[0]?.max_id);
        if(!h4Uint(count)||!h4Uint(max)||count!==max||max!==audit.length)return false;
        if(max===0)return audit.verify().valid;
        const [tail]=await conn.query<RowDataPacket[]>('SELECT event_hash FROM audit_trail WHERE grid_name=BINARY ? AND id=?',[this.services.gridName,max]);
        return max===audit.length&&tail[0]?.event_hash===audit.head&&audit.verify().valid;
    }
    /** Validate and recover the durable audit outbox, including a process crash before or after append. */
    async recoverReserved(target:string,id:string):Promise<H4Result>{
        try{return await this.tx(async conn=>{
            const row=await this.row(conn,target,id,true);
            if(!row)return notFound();
            const receipt=h4Receipt(record(row.receipt_json)),claim=claimOf(row);
            if(!receipt||!claim||!exactH4Receipt(claim,receipt))return conflict();
            if(row.state==='audit_linked'||row.state==='completed')return this.verifyPersistedAudit(conn,row,receipt);
            if(row.state!=='audit_reserved')return conflict();
            const correlation=correlationFor(row);
            // An earlier legacy reservation cannot unambiguously establish whether it emitted an event.
            if(row.audit_correlation_sha256!==correlation)return pending(id);
            const [events]=await conn.query<RowDataPacket[]>('SELECT id,event_type,actor_did,target_did,event_hash,payload FROM audit_trail WHERE grid_name=BINARY ? AND h4_correlation_sha256=BINARY ?',[this.services.gridName,correlation]);
            const memory=this.services.audit.h4CorrelatedEvent(correlation);
            if(events.length){
                const event=events[0],eventId=Number(event.id);
                if(events.length!==1||!h4Uint(eventId)||!h4Hash(event.event_hash)||!this.exactAudit(event,row,receipt))return pending(id);
                if(memory&&(memory.id!==eventId||memory.eventHash!==event.event_hash))return pending(id);
                if(memory&&this.services.audit instanceof PersistentAuditChain)this.services.audit.acknowledgeH4Persisted(memory,correlation);
                const [linked]=await conn.query<ResultSetHeader>(
                    "UPDATE h4_delivery SET state='audit_linked',audit_event_id=?,audit_event_hash=? WHERE grid_name=BINARY ? AND target_did=BINARY ? AND request_id=BINARY ? AND state='audit_reserved' AND audit_correlation_sha256=BINARY ?",
                    [eventId,event.event_hash,this.services.gridName,row.target_did,id,correlation]);
                if(linked.affectedRows!==1)return pending(id);
                return this.verifyPersistedAudit(conn,{...row,state:'audit_linked',audit_event_id:eventId,audit_event_hash:event.event_hash},receipt);
            }
            if(memory){
                if(this.services.audit instanceof PersistentAuditChain)this.services.audit.retryH4Correlation(correlation);
                return pending(id);
            }
            if(!await this.durableHead(conn))return pending(id);
            // AuditChain is the single writer for this Grid. Its synchronous private index is
            // installed before listener fan-out, and the SQL record commits event + correlation together.
            appendOperatorEvent(this.services.audit,'operator.telos_forced',row.operator_id,auditPayload(row,receipt),row.target_did,correlation);
            return pending(id);
        });}catch{return pending(id);}
    }
    async recoverPending():Promise<void>{
        const after=this.recoveryAfter;
        const [rows]=await this.pool.query<RowDataPacket[]>("SELECT target_did,request_id FROM h4_delivery WHERE grid_name=BINARY ? AND (state='audit_linked' OR (state='audit_reserved' AND audit_correlation_sha256 IS NOT NULL))"+
            (after?" AND (target_did>BINARY ? OR (target_did=BINARY ? AND request_id>BINARY ?))":"")+" ORDER BY target_did,request_id LIMIT 16",[this.services.gridName,...after?[after[0],after[0],after[1]]:[]]);
        for(const row of rows){this.recoveryAfter=[String(row.target_did),String(row.request_id)];await this.recoverReserved(...this.recoveryAfter);}
        if(rows.length<16)this.recoveryAfter=null;
    }
    private exactAudit(event:RowDataPacket,row:Row,receipt:H4Receipt):boolean{
        const expected=auditPayload(row,receipt),payload=record(event?.payload);
        return !!event&&event.event_type==='operator.telos_forced'&&event.actor_did===row.operator_id&&event.target_did===row.target_did&&
            !!payload&&Object.keys(payload).length===Object.keys(expected).length&&Object.entries(expected).every(([k,v])=>payload[k]===v);
    }
    private async verifyPersistedAudit(conn:PoolConnection,row:Row,receipt:H4Receipt):Promise<H4Result>{
        if(!h4Uint(row.audit_event_id)||!h4Hash(row.audit_event_hash))return pending(row.request_id);
        const [rows]=await conn.query<RowDataPacket[]>(
            'SELECT event_type,actor_did,target_did,event_hash,payload,h4_correlation_sha256 FROM audit_trail WHERE grid_name=BINARY ? AND id=?',
            [this.services.gridName,row.audit_event_id]);
        const event=rows[0];
        if(!event||!this.exactAudit(event,row,receipt)||event.event_hash!==row.audit_event_hash||
            (row.audit_correlation_sha256!==null&&(row.audit_correlation_sha256!==correlationFor(row)||event.h4_correlation_sha256!==row.audit_correlation_sha256)))return pending(row.request_id);
        if(row.state==='completed')return completed(row.request_id,row.audit_event_hash);
        const [updated]=await conn.query<ResultSetHeader>(
            "UPDATE h4_delivery SET state='completed' WHERE grid_name=BINARY ? AND target_did=BINARY ? AND request_id=BINARY ? AND state='audit_linked' AND audit_event_hash=BINARY ?",
            [this.services.gridName,row.target_did,row.request_id,row.audit_event_hash]);
        return updated.affectedRows===1?completed(row.request_id,row.audit_event_hash):pending(row.request_id);
    }
}
export function h4DeliveryStore(services:GridServices):H4DeliveryStore|null{
    return services.pool&&services.operatorAllowlist&&services.brainTokenStore&&services.civicDidStore?new H4DeliveryStore(services.pool,services):null;
}
export {unavailable as h4Unavailable};

/** Production background recovery performs no command claim or new private effect. */
export function startH4AuditRecovery(services:GridServices):()=>Promise<void>{
    const store=h4DeliveryStore(services);let running:Promise<void>|null=null;
    if(!store)return async()=>{};
    const run=()=>{
        if(running)return;
        running=store.recoverPending().catch(()=>{logger.warn({event:'h4_audit_recovery_pending'},'H4 audit recovery will retry');}).finally(()=>{running=null;});
    };
    const timer=setInterval(run,10000);timer.unref();run();
    return async()=>{clearInterval(timer);await running;};
}
