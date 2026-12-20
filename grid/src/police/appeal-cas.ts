/** Prospective own-appeal authority. The appeal and a pending jury case commit with its immutable receipt. */
import { createHash, randomUUID } from 'node:crypto';
import type { Pool, PoolConnection, RowDataPacket } from 'mysql2/promise';
import { NOUS_EXISTENCE_DID_RE } from '../util/id-patterns.js';
import { juryTarget } from '../court/court-logic.js';

const sha=(value:string)=>createHash('sha256').update(value).digest('hex');
const uuid=(value:unknown):value is string=>typeof value==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value);
const digest=(value:unknown):value is string=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
const safeTick=(value:number)=>Number.isSafeInteger(value)&&value>=0;
export type AppealCommand={appeal_cas_version:1;operation_key:string;sanction_id:string;expected_sanction_sha256:string;grounds:string};
export function appealCommand(value:unknown):AppealCommand|null{
    if(!value||typeof value!=='object'||Array.isArray(value))return null;
    const v=value as Record<string,unknown>;
    if(Object.keys(v).sort().join(',')!=='appeal_cas_version,expected_sanction_sha256,grounds,operation_key,sanction_id'||
        v.appeal_cas_version!==1||!uuid(v.operation_key)||!uuid(v.sanction_id)||!digest(v.expected_sanction_sha256)||
        typeof v.grounds!=='string'||!v.grounds||v.grounds.trim()!==v.grounds||v.grounds.length>4000)return null;
    return v as AppealCommand;
}
type SanctionProjection={sanction_id:string;charge_id:string;trial_case_id:string;sanction_type:string;alleged_law_id:string;executed_tick:number};
const projection=(row:RowDataPacket):SanctionProjection=>({sanction_id:String(row.sanction_id),charge_id:String(row.charge_id),trial_case_id:String(row.trial_case_id),
    sanction_type:String(row.sanction_type),alleged_law_id:String(row.alleged_law_id),executed_tick:Number(row.executed_at_tick)});
const view=(row:RowDataPacket)=>{const sanction=projection(row);return{sanction,sanction_sha256:sha(JSON.stringify(sanction))};};
const SELECT=`SELECT s.sanction_id,s.charge_id,t.case_id AS trial_case_id,s.sanction_type,c.alleged_law_id,s.executed_at_tick
FROM police_sanctions s JOIN police_charges c ON s.grid_name=c.grid_name AND s.charge_id=c.charge_id
JOIN court_cases t ON c.grid_name=t.grid_name AND c.charge_id=t.charge_id AND t.kind='trial' AND t.subject_id=c.charge_id
WHERE s.grid_name=BINARY ? AND s.accused_civic_did=BINARY ? AND c.accused_civic_did=BINARY ? AND c.status='executed'
AND t.status='decided' AND t.outcome='convicted'
AND NOT EXISTS (SELECT 1 FROM police_appeals a WHERE a.grid_name=s.grid_name AND a.sanction_id=s.sanction_id)`;
type AppealReceipt={appeal_cas_version:1;grid_name:string;civic_did:string;operation_key:string;sanction_id:string;sanction_sha256:string;
grounds_sha256:string;appeal_id:string;case_id:string;filed_lifetime_tick:number;status:'pending'};
async function activeNous(conn:Pool|PoolConnection,grid:string,did:string,lock:boolean){
    const [rows]=await conn.query<RowDataPacket[]>(`SELECT existence_did,status,frozen FROM civic_did_registry WHERE grid_name=BINARY ? AND civic_did=BINARY ? ${lock?'FOR UPDATE':''}`,[grid,did]);
    const row=rows[0];return !!row&&row.status==='active'&&Number(row.frozen)===0&&NOUS_EXISTENCE_DID_RE.test(String(row.existence_did));
}
export class AppealCasStore{
    constructor(private readonly pool:Pool){}
    async scope(grid:string,did:string,target?:string){
        if(!await activeNous(this.pool,grid,did,false))return null;
        const [rows]=await this.pool.query<RowDataPacket[]>(SELECT+(target?' AND s.sanction_id=BINARY ?':'')+' ORDER BY s.executed_at_tick DESC,s.sanction_id LIMIT 100',[grid,did,did,...(target?[target]:[])]);
        return rows.map(view).filter(r=>safeTick(r.sanction.executed_tick));
    }
    async receipt(grid:string,did:string,key:string):Promise<AppealReceipt|null>{
        if(!uuid(key)||!await activeNous(this.pool,grid,did,false))return null;
        const [rows]=await this.pool.query<RowDataPacket[]>(`SELECT receipt_json FROM police_appeal_receipts WHERE grid_name=BINARY ? AND civic_did=BINARY ? AND operation_key=BINARY ?`,[grid,did,key]);
        return rows[0] ? JSON.parse(rows[0].receipt_json) as AppealReceipt : null;
    }
    async file(grid:string,did:string,cmd:AppealCommand,lifetime:()=>number):Promise<AppealReceipt|null>{
        if(!appealCommand(cmd))return null;
        const conn=await this.pool.getConnection();
        try{
            await conn.beginTransaction();
            if(!await activeNous(conn,grid,did,true)){await conn.rollback();return null;}
            const [rows]=await conn.query<RowDataPacket[]>(SELECT+' AND s.sanction_id=BINARY ? FOR UPDATE',[grid,did,did,cmd.sanction_id]);
            if(rows.length!==1){await conn.rollback();return null;}
            const current=view(rows[0]),tick=lifetime();
            if(current.sanction_sha256!==cmd.expected_sanction_sha256||!safeTick(tick)||!safeTick(current.sanction.executed_tick)){
                await conn.rollback();return null;
            }
            const appealId=randomUUID(),caseId=randomUUID();
            const receipt:AppealReceipt={appeal_cas_version:1,grid_name:grid,civic_did:did,operation_key:cmd.operation_key,sanction_id:cmd.sanction_id,
                sanction_sha256:cmd.expected_sanction_sha256,grounds_sha256:sha(cmd.grounds),appeal_id:appealId,case_id:caseId,filed_lifetime_tick:tick,status:'pending'};
            await conn.query(`INSERT INTO police_appeals (appeal_id,grid_name,sanction_id,appellant_civic_did,grounds,status,filed_at_tick)
                VALUES(?,?,?,?,?,'pending',?)`,[appealId,grid,cmd.sanction_id,did,cmd.grounds,tick]);
            await conn.query(`INSERT INTO court_cases (case_id,grid_name,kind,subject_id,charge_id,status,jury_target,opened_tick)
                VALUES(?,?,'appeal',?,?,'jury_pending',?,?)`,[caseId,grid,appealId,current.sanction.charge_id,juryTarget('appeal'),tick]);
            await conn.query(`INSERT INTO police_appeal_receipts (grid_name,civic_did,operation_key,receipt_json) VALUES(?,?,?,?)`,[grid,did,cmd.operation_key,JSON.stringify(receipt)]);
            await conn.commit();return receipt;
        }catch(err){
            try{await conn.rollback();}catch{/* preserve first error */}
            if((err as {code?:string}).code==='ER_DUP_ENTRY')return null;
            throw err;
        }finally{conn.release();}
    }
}
