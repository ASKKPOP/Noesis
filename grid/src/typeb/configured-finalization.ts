import { createHash } from 'node:crypto';
import type { Pool,PoolConnection,RowDataPacket } from 'mysql2/promise';
import type { AuditChain } from '../audit/chain.js';
import { appendRegistryTypeBSponsored } from '../audit/append-registry-type-b-sponsored.js';
import { CIVIC_DID_RE, HUMAN_DID_RE } from '../util/id-patterns.js';
import { beginConfiguredStandingTransaction,hasCurrentGridExile } from '../portal-identity/configured-standing.js';
import { bondSponsorNous } from './type-b-registry-store.js';
import { SPONSOR_COMMENT_TICKS } from './registry-types.js';

const sha=(s:string)=>createHash('sha256').update(s).digest('hex');
export const ceremonyId=(v:unknown):v is string=>typeof v==='string'&&/^[0-9a-f]{32}$/.test(v);
const uuid=(v:unknown):v is string=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);
const safeTick=(v:number)=>Number.isSafeInteger(v)&&v>=0;
export interface FinalizationCommand {finalization_cas_version:1;operation_key:string;expected_approval_sha256:string}
export function finalizationCommand(v:unknown):FinalizationCommand|null{
    if(!v||typeof v!=='object'||Array.isArray(v))return null;
    const o=v as Record<string,unknown>;
    return Object.keys(o).sort().join(',')==='expected_approval_sha256,finalization_cas_version,operation_key'&&o.finalization_cas_version===1&&uuid(o.operation_key)&&typeof o.expected_approval_sha256==='string'&&/^[0-9a-f]{64}$/.test(o.expected_approval_sha256)?{finalization_cas_version:1,operation_key:o.operation_key,expected_approval_sha256:o.expected_approval_sha256}:null;
}
async function sponsorStanding(db:Pool|PoolConnection,grid:string,sponsor:string,locked:boolean,nousOnly:boolean){
    if(await bondSponsorNous(db,grid,sponsor,locked))return true;
    if(nousOnly||!CIVIC_DID_RE.test(sponsor))return false;
    const [members]=await db.query<RowDataPacket[]>(`SELECT existence_did,status,frozen FROM civic_did_registry WHERE grid_name=BINARY ? AND civic_did=BINARY ?${locked?' FOR UPDATE':''}`,[grid,sponsor]);
    const member=members[0];
    if(!member||member.status!=='active'||![false,0,'0'].includes(member.frozen)||!HUMAN_DID_RE.test(String(member.existence_did)))return false;
    const [human]=await db.query<RowDataPacket[]>(`SELECT frozen,banned FROM human_users WHERE did=BINARY ?${locked?' FOR UPDATE':''}`,[member.existence_did]);
    return human.length===1&&[false,0,'0'].includes(human[0].frozen)&&[false,0,'0'].includes(human[0].banned)&&!await hasCurrentGridExile(db,grid,member.existence_did,locked);
}
export async function ownCeremony(db:Pool|PoolConnection,grid:string,sponsor:string,id:string,locked=false){
    if(!ceremonyId(id)||!await sponsorStanding(db,grid,sponsor,locked,false))return null;
    const [rows]=await db.query<RowDataPacket[]>(`SELECT * FROM type_b_registry WHERE grid_name=BINARY ? AND request_id=BINARY ? AND sponsor_did=BINARY ? AND ceremony='beta' AND status='comment_window' AND bond_amount>0${locked?' FOR UPDATE':''}`,[grid,id,sponsor]);
    const r=rows[0];if(!r||r.filed_lifetime_tick===null||r.eligible_lifetime_tick===null||!safeTick(Number(r.filed_lifetime_tick))||!safeTick(Number(r.eligible_lifetime_tick))||Number(r.eligible_lifetime_tick)-Number(r.filed_lifetime_tick)!==SPONSOR_COMMENT_TICKS)return null;return r;
}
const SELECT=`SELECT r.request_id,r.type_b_did,r.sponsor_did,r.filed_lifetime_tick,r.eligible_lifetime_tick,r.bond_amount,r.approval_lifetime_tick,n.request_id AS portal_approval_id,n.brain_key_x,n.brain_pq_kid
FROM type_b_registry r JOIN nous_registrations n ON n.target_grid=BINARY r.grid_name AND n.registrant_did=BINARY r.request_id AND n.nous_did=BINARY r.type_b_did AND n.nous_type='B' AND n.status='approved' AND n.brain_key_x IS NOT NULL AND n.request_id=BINARY r.approved_registration_id
WHERE r.grid_name=BINARY ? AND r.sponsor_did=BINARY ? AND r.ceremony='beta' AND r.status='comment_window' AND r.bond_amount>0`;
function projection(r:RowDataPacket,now:number){
    const filed=Number(r.filed_lifetime_tick),eligible=Number(r.eligible_lifetime_tick),approval=Number(r.approval_lifetime_tick),bond=Number(r.bond_amount);
    if(r.filed_lifetime_tick===null||r.eligible_lifetime_tick===null||r.approval_lifetime_tick===null||!ceremonyId(r.request_id)||!uuid(r.portal_approval_id)||typeof r.brain_key_x!=='string'||!r.brain_key_x||!/^did:noesis:nous:typeb:[a-f0-9]{16}$/.test(r.type_b_did)||!safeTick(filed)||!safeTick(eligible)||!safeTick(approval)||!safeTick(bond)||bond===0||eligible-filed!==SPONSOR_COMMENT_TICKS||approval<eligible||now<approval)return null;
    const decision={request_id:String(r.request_id),type_b_did:String(r.type_b_did),sponsor_civic_did:String(r.sponsor_did),portal_approval_id:String(r.portal_approval_id),brain_key_sha256:sha(r.brain_key_x),pq_key_sha256:typeof r.brain_pq_kid==='string'?sha(r.brain_pq_kid):null,filed_lifetime_tick:filed,eligible_lifetime_tick:eligible,approval_lifetime_tick:approval,bond_amount_wei:String(bond)};
    return{decision,approval_sha256:sha(JSON.stringify(decision))};
}
export class TypeBFinalizationStore{
    constructor(private pool:Pool,private audit:AuditChain){}
    async scope(grid:string,sponsor:string,now:number,id?:string,nousOnly=true){
        if(!safeTick(now)||!await sponsorStanding(this.pool,grid,sponsor,false,nousOnly))return null;
        const [rows]=await this.pool.query<RowDataPacket[]>(SELECT+(id?' AND r.request_id=BINARY ?':'')+' ORDER BY r.request_id LIMIT 100',[grid,sponsor,...(id?[id]:[])]);
        return rows.map(row=>projection(row,now)).filter(row=>row!==null);
    }
    async receipt(grid:string,sponsor:string,key:string){
        if(!uuid(key)||!await bondSponsorNous(this.pool,grid,sponsor))return null;
        const [rows]=await this.pool.query<RowDataPacket[]>(`SELECT receipt_json FROM type_b_finalize_receipts WHERE grid_name=BINARY ? AND sponsor_did=BINARY ? AND operation_key=BINARY ?`,[grid,sponsor,key]);
        return rows[0]?JSON.parse(rows[0].receipt_json):null;
    }
    async finalize(grid:string,sponsor:string,id:string,cmd:FinalizationCommand,lifetime:()=>number,nousOnly=true){
        if(!ceremonyId(id)||!finalizationCommand(cmd))return null;
        const conn=await this.pool.getConnection();
        try{
            await beginConfiguredStandingTransaction(conn);
            if(!await sponsorStanding(conn,grid,sponsor,true,nousOnly)){await conn.rollback();return null;}
            const [rows]=await conn.query<RowDataPacket[]>(SELECT+' AND r.request_id=BINARY ? FOR UPDATE',[grid,sponsor,id]);
            const now=lifetime(),v=rows.length===1&&safeTick(now)?projection(rows[0],now):null;
            if(!v||v.approval_sha256!==cmd.expected_approval_sha256){await conn.rollback();return null;}
            const d=v.decision;
            await conn.query(`UPDATE type_b_registry SET status='issued' WHERE grid_name=BINARY ? AND request_id=BINARY ? AND status='comment_window'`,[grid,id]);
            const receipt={finalization_cas_version:1,grid_name:grid,sponsor_civic_did:sponsor,operation_key:cmd.operation_key,request_id:id,type_b_did:d.type_b_did,portal_approval_id:d.portal_approval_id,approval_sha256:v.approval_sha256,finalized_lifetime_tick:now,status:'sponsored'};
            await conn.query(`INSERT INTO type_b_finalize_receipts(grid_name,sponsor_did,operation_key,receipt_json) VALUES(?,?,?,?)`,[grid,sponsor,cmd.operation_key,JSON.stringify(receipt)]);
            if(lifetime()!==now){await conn.rollback();return null;}
            await conn.commit();
            appendRegistryTypeBSponsored(this.audit,{sponsor_did_hash:sha(sponsor),type_b_did_hash:sha(d.type_b_did),tick:now});return receipt;
        }catch(error){try{await conn.rollback();}catch{/* preserve first error */}if((error as {code?:string}).code==='ER_DUP_ENTRY')return null;throw error;}finally{conn.release();}
    }
}
