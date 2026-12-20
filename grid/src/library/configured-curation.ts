/** Prospective, term-bound curation. Legacy curator rows cannot establish lifetime authority. */
import { beginConfiguredStandingTransaction, hasCurrentGridExile } from '../portal-identity/configured-standing.js';
import { createHash } from 'node:crypto';
import type { Pool, PoolConnection, RowDataPacket } from 'mysql2/promise';
import type { AuditChain } from '../audit/chain.js';
import { appendLibraryEntryCurated } from '../audit/append-library-entry-curated.js';
import { VALID_LORE_CATEGORIES } from '../lore/types.js';
import { NOUS_EXISTENCE_DID_RE } from '../util/id-patterns.js';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const hash = /^[0-9a-f]{64}$/;
const sha = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const tick = (x: unknown): x is number => typeof x === 'number' && Number.isSafeInteger(x) && x >= 0;
type DB = Pool | PoolConnection;
export interface CurationTerm { term_key: string; start_lifetime_tick: number; end_lifetime_tick: number }
export interface CurationEntry { entry_id:string; content_hash:string; title:string; body:string; category:string; status:string; pinned:boolean }
export interface CurationGrant {
    curation_cas_version:1; operation_key:string; term_key:string; expected_entry_sha256:string;
    action:'pin'|'flag'|'categorize'|'link'; category:string|null; related_entry_id:string|null; expected_related_sha256:string|null;
}
export interface CurationReceipt extends CurationGrant {
    civic_did:string; entry_id:string; applied_lifetime_tick:number; result_entry_sha256:string;
}
export function curationGrant(raw: unknown): CurationGrant|null {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const x = raw as Record<string, unknown>;
    const keys=['curation_cas_version','operation_key','term_key','expected_entry_sha256','action','category','related_entry_id','expected_related_sha256'];
    if(Object.keys(x).length!==keys.length||!keys.every(k=>Object.hasOwn(x,k))||x.curation_cas_version!==1||
        typeof x.operation_key!=='string'||!uuid.test(x.operation_key)||typeof x.term_key!=='string'||!uuid.test(x.term_key)||
        typeof x.expected_entry_sha256!=='string'||!hash.test(x.expected_entry_sha256)) return null;
    const core={curation_cas_version:1 as const,operation_key:x.operation_key,term_key:x.term_key,expected_entry_sha256:x.expected_entry_sha256};
    if(x.action==='categorize'){
        if(typeof x.category!=='string'||!VALID_LORE_CATEGORIES.has(x.category)||x.related_entry_id!==null||x.expected_related_sha256!==null)return null;
        return {...core,action:x.action,category:x.category,related_entry_id:null,expected_related_sha256:null};
    }else if(x.action==='link'){
        if(x.category!==null||typeof x.related_entry_id!=='string'||!uuid.test(x.related_entry_id)||typeof x.expected_related_sha256!=='string'||!hash.test(x.expected_related_sha256))return null;
        return {...core,action:x.action,category:null,related_entry_id:x.related_entry_id,expected_related_sha256:x.expected_related_sha256};
    }else if(x.action==='pin'||x.action==='flag'){
        if(x.category!==null||x.related_entry_id!==null||x.expected_related_sha256!==null)return null;
        return {...core,action:x.action,category:null,related_entry_id:null,expected_related_sha256:null};
    }else return null;
}
export async function curationTerm(db:DB,grid:string,me:string,now:number,locked=false):Promise<CurationTerm|null>{
    const [members]=await db.query<RowDataPacket[]>(`SELECT existence_did,status,frozen FROM civic_did_registry WHERE grid_name=BINARY ? AND civic_did=BINARY ?${locked?' FOR UPDATE':''}`,[grid,me]);
    const member=members[0];
    if(!member||member.status!=='active'||Number(member.frozen)!==0||!NOUS_EXISTENCE_DID_RE.test(String(member.existence_did))||
        await hasCurrentGridExile(db,grid,member.existence_did,locked))return null;
    const [rows]=await db.query<RowDataPacket[]>(`SELECT term_key,term_start_lifetime_tick,term_end_lifetime_tick,status FROM library_curators WHERE grid_name=BINARY ? AND curator_civic_did=BINARY ?${locked?' FOR UPDATE':''}`,[grid,me]);
    const r=rows[0];
    if(!r||r.status!=='active'||typeof r.term_key!=='string'||!uuid.test(r.term_key)||r.term_start_lifetime_tick==null||r.term_end_lifetime_tick==null)return null;
    const start=Number(r.term_start_lifetime_tick),end=Number(r.term_end_lifetime_tick);
    return tick(now)&&tick(start)&&tick(end)&&start<=now&&now<end?{term_key:r.term_key,start_lifetime_tick:start,end_lifetime_tick:end}:null;
}
export async function curationEntry(db:DB,grid:string,id:string,locked=false):Promise<CurationEntry|null>{
    if(!uuid.test(id))return null;
    const [rows]=await db.query<RowDataPacket[]>(`SELECT entry_id,content_hash,title,body,category,status,pinned FROM library_entries WHERE grid_name=BINARY ? AND entry_id=BINARY ?${locked?' FOR UPDATE':''}`,[grid,id]);
    const r=rows[0];
    if(!r||r.entry_id!==id||r.status!=='published'||typeof r.title!=='string'||typeof r.body!=='string'||!VALID_LORE_CATEGORIES.has(r.category)||
        ![0,1].includes(Number(r.pinned))||typeof r.content_hash!=='string'||createHash('sha256').update(r.title+'\n'+r.body).digest('hex')!==r.content_hash)return null;
    return {entry_id:id,content_hash:r.content_hash,title:r.title,body:r.body,category:r.category,status:r.status,pinned:Number(r.pinned)===1};
}
export const entryHash=sha;
export async function curationReceipt(pool:Pool,grid:string,me:string,key:string):Promise<CurationReceipt|null>{
    if(!uuid.test(key))return null;
    const [rows]=await pool.query<RowDataPacket[]>('SELECT receipt_json FROM library_curation_receipts WHERE grid_name=BINARY ? AND civic_did=BINARY ? AND operation_key=BINARY ?',[grid,me,key]);
    if(!rows[0])return null;
    const r=JSON.parse(String(rows[0].receipt_json)) as CurationReceipt;
    if(r.operation_key!==key||r.civic_did!==me||!tick(r.applied_lifetime_tick)||!hash.test(r.result_entry_sha256))throw new Error('curation_receipt_corrupt');
    return r;
}
export async function applyCuration(pool:Pool,audit:AuditChain,grid:string,me:string,id:string,g:CurationGrant,clock:()=>number):Promise<CurationReceipt>{
    const conn=await pool.getConnection();
    let receipt:CurationReceipt;
    try{
        await beginConfiguredStandingTransaction(conn);
        const now=clock();
        const term=await curationTerm(conn,grid,me,now,true);
        if(!term||term.term_key!==g.term_key)throw new Error('curation_term_changed');
        if(g.related_entry_id===id)throw new Error('curation_projection_changed');
        // Stable lock order prevents a pair of reversed links from deadlocking.
        const ids=[id,...(g.related_entry_id?[g.related_entry_id]:[])].sort();
        const entries=new Map<string,CurationEntry>();
        for(const key of ids){const entry=await curationEntry(conn,grid,key,true);if(!entry)throw new Error('curation_projection_changed');entries.set(key,entry);}
        const entry=entries.get(id)!;
        if(sha(entry)!==g.expected_entry_sha256)throw new Error('curation_projection_changed');
        const result:CurationEntry={...entry};
        if(g.action==='pin'){
            if(entry.pinned)throw new Error('curation_projection_changed');
            await conn.execute('UPDATE library_entries SET pinned=1 WHERE grid_name=BINARY ? AND entry_id=BINARY ?',[grid,id]);result.pinned=true;
        }else if(g.action==='flag'){
            await conn.execute("UPDATE library_entries SET status='flagged' WHERE grid_name=BINARY ? AND entry_id=BINARY ?",[grid,id]);result.status='flagged';
        }else if(g.action==='categorize'){
            if(entry.category===g.category)throw new Error('curation_projection_changed');
            await conn.execute('UPDATE library_entries SET category=? WHERE grid_name=BINARY ? AND entry_id=BINARY ?',[g.category,grid,id]);result.category=g.category!;
        }else{
            if(sha(entries.get(g.related_entry_id!)!)!==g.expected_related_sha256)throw new Error('curation_projection_changed');
            await conn.execute('INSERT INTO library_entry_links(grid_name,entry_id,related_entry_id,linked_by_did,linked_at_tick) VALUES(?,?,?,?,?)',[grid,id,g.related_entry_id,me,now]);
        }
        const applied=clock();
        if(!tick(applied)||applied<now||applied>=term.end_lifetime_tick)throw new Error('curation_term_changed');
        receipt={...g,civic_did:me,entry_id:id,applied_lifetime_tick:applied,result_entry_sha256:sha(result)};
        await conn.execute('INSERT INTO library_curation_receipts(grid_name,civic_did,operation_key,receipt_json) VALUES(?,?,?,?)',[grid,me,g.operation_key,JSON.stringify(receipt)]);
        const final=clock();
        if(!tick(final)||final<applied||final>=term.end_lifetime_tick)throw new Error('curation_term_changed');
        await conn.commit();
    }catch(error){await conn.rollback();if((error as {code?:string}).code==='ER_DUP_ENTRY')throw new Error('curation_projection_changed');throw error;}finally{conn.release();}
    appendLibraryEntryCurated(audit,{action:g.action,curator_did_hash:createHash('sha256').update(me).digest('hex'),entry_id:id,tick:receipt.applied_lifetime_tick});
    return receipt;
}
