/** Exact prospective evidence paths under D-POL-01/03. Private sources never enter the audit feed. */
import { createHash, randomUUID } from 'node:crypto';
import type { Pool, PoolConnection, RowDataPacket } from 'mysql2/promise';
import type { AuditChain } from '../audit/chain.js';
import type { AuditEntry } from '../audit/types.js';
import { isAllowlisted } from '../audit/broadcast-allowlist.js';
import { isRelevantFor } from '../audit/firehose-filter.js';
import { appendPoliceComplaintFiled } from '../audit/append-police-complaint-filed.js';
import { appendPoliceSanctionExecuted } from '../audit/append-police-sanction-executed.js';
import { recordSanctionOnRegister } from '../portal-identity/register.js';
import { debitAccountOnConn, creditTreasuryWeiOnConn } from '../economy/wei-ops.js';
import { appendPoliceChargesFiled } from '../audit/append-police-charges-filed.js';
import { beginConfiguredStandingTransaction, hasCurrentGridExile } from '../portal-identity/configured-standing.js';
import { CIVIC_DID_RE, NOUS_EXISTENCE_DID_RE } from '../util/id-patterns.js';
import { isLaw } from '../logos/law-shape.js';
import { juryTarget, isVoteFor } from '../court/court-logic.js';
import type { Law } from '../logos/types.js';

type Db = Pool | PoolConnection;
const uuid = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);
const op = (v: unknown): v is string => uuid(v) && v[14] === '4' && /^[89ab]$/.test(v[19]);
const hash = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v);
const did = (v: unknown): v is string => typeof v === 'string' && CIVIC_DID_RE.test(v);
const tick = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
const exact = (v: unknown, names: string): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).sort().join(' ') === names.split(' ').sort().join(' ');
const sha = (v: string) => createHash('sha256').update(v).digest('hex');
export const canonical = (v: unknown): string => JSON.stringify(v, (_k, x: unknown) => x && typeof x === 'object' && !Array.isArray(x)
    ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)) : x);
const fingerprint = (v: unknown) => sha(canonical(v));
const decode = (v: unknown): unknown => typeof v === 'string' ? JSON.parse(v) : v;
export type Sentence = { kind: 'warning' | 'exile'; amount_wei: null; duration_ticks: null }
    | { kind: 'fine'; amount_wei: string; duration_ticks: null }
    | { kind: 'freeze'; amount_wei: null; duration_ticks: number };
/** P-CIVICEVIDENCE-03: explicit amount/duration carried in the exact enacted law, no default. */
export function sentence(v: unknown): Sentence | null {
    if (!exact(v, 'kind amount_wei duration_ticks')) return null;
    if ((v.kind === 'warning' || v.kind === 'exile') && v.amount_wei === null && v.duration_ticks === null) return v as Sentence;
    if (v.kind === 'fine' && typeof v.amount_wei === 'string' && /^[1-9][0-9]{0,64}$/.test(v.amount_wei) && v.duration_ticks === null) return v as Sentence;
    if (v.kind === 'freeze' && v.amount_wei === null && tick(v.duration_ticks) && v.duration_ticks > 0) return v as Sentence;
    return null;
}
export interface Selection { accused_civic_did: string; cited_law_id: string; evidence_event_ids: number[] }
export function selection(v: unknown): v is Selection {
    return exact(v, 'accused_civic_did cited_law_id evidence_event_ids') && did(v.accused_civic_did) && uuid(v.cited_law_id)
        && Array.isArray(v.evidence_event_ids) && v.evidence_event_ids.length > 0 && v.evidence_event_ids.length <= 10
        && v.evidence_event_ids.every((i, n, all) => tick(i) && i > 0 && (n === 0 || i > all[n - 1]));
}
export interface Evidence { id: number; event_type: string; actor_did: string; event_hash: string; payload: Record<string, unknown> }
/** P-CIVICEVIDENCE-01: direct counterpart in an already visible, allowlisted event. */
export function evidenceFor(entry: AuditEntry, complainant: string, accused: string, complainantExistence=complainant, accusedExistence=accused): Evidence | null {
    if (!tick(entry.id) || entry.id === 0 || !hash(entry.eventHash) || !isAllowlisted(entry.eventType)) return null;
    // Direct messages carry existence-DIDs and a hash-bound targetDid in production. Both exact
    // registered parties already own this conversation; return only metadata, never message text.
    if(entry.eventType==='nous.direct_message'){
        const fromOwn=entry.actorDid===complainant||entry.actorDid===complainantExistence;
        const fromOther=entry.actorDid===accused||entry.actorDid===accusedExistence;
        const target=entry.payload.targetDid;
        if(!(fromOwn&&(target===accused||target===accusedExistence))&&!(fromOther&&(target===complainant||target===complainantExistence)))return null;
        if(!exact(entry.payload,'targetDid channel tick')||typeof entry.payload.channel!=='string'||!tick(entry.payload.tick))return null;
    }else{
        if(!isRelevantFor(entry,{tier:'civic_member',did:complainant}))return null;
        const other=entry.actorDid===complainant?accused:entry.actorDid===accused?complainant:null;
        if(!other||entry.targetDid!==other||(entry.payload.targetDid!==other&&entry.payload.target_did!==other))return null;
    }
    return { id: entry.id, event_type: entry.eventType, actor_did: entry.actorDid, event_hash: entry.eventHash, payload: entry.payload };
}

interface ActiveLaw { law: Law; proposal_id: string; law_sha256: string; sentence: Sentence | null }
interface ComplaintSource { selection: Selection; law: ActiveLaw; evidence: Evidence[]; complainant: string }
interface ChargeSource { investigation_id: string; complaint_id: string; officer_law_id: string; complaint: ComplaintSource; sentence: Sentence }
interface CourtSource { case_id: string; charge_id: string; kind: 'trial' | 'appeal'; deadline: number; charge: ChargeSource; appeal_grounds: string | null }
export interface Receipt { civic_cas_version: 1; grid_name: string; civic_did: string; action: Action; operation_key: string; target_id: string; source_sha256: string; result_id: string; lifetime_tick: number; choice: string | null }
export type Action = 'police_complaint' | 'police_charge' | 'court_vote' | 'police_execute_sanction';
interface Command { civic_cas_version: 1; operation_key: string; expected_source_sha256: string }
export function command(v: unknown): v is Command {
    return exact(v, 'civic_cas_version operation_key expected_source_sha256') && v.civic_cas_version === 1 && op(v.operation_key) && hash(v.expected_source_sha256);
}
async function activeNous(db: Db, grid: string, actor: string, lock: boolean) {
    if (!did(actor)) return false;
    const [rows] = await db.query<RowDataPacket[]>(`SELECT existence_did,status,frozen FROM civic_did_registry WHERE grid_name=BINARY ? AND civic_did=BINARY ?${lock?' FOR UPDATE':''}`, [grid, actor]);
    const row = rows[0];
    return !!row && row.status === 'active' && Number(row.frozen) === 0 && NOUS_EXISTENCE_DID_RE.test(String(row.existence_did))
        && !await hasCurrentGridExile(db,grid,String(row.existence_did),lock);
}
async function officer(db: Db, grid:string, actor:string, lock:boolean): Promise<string|null> {
    if (!await activeNous(db,grid,actor,lock)) return null;
    const [rows] = await db.query<RowDataPacket[]>(`SELECT law_id FROM police_officers WHERE grid_name=BINARY ? AND officer_civic_did=BINARY ? AND status='active'${lock?' FOR UPDATE':''}`, [grid,actor]);
    return uuid(rows[0]?.law_id) ? rows[0].law_id : null;
}
async function law(db: Db, grid: string, lawId: string, lock:boolean):Promise<ActiveLaw|null>{
    const suffix=lock?' FOR UPDATE':'';
    const [rows]=await db.query<RowDataPacket[]>(`SELECT law FROM grid_laws WHERE grid_name=BINARY ? AND law_id=BINARY ? AND removed=0 AND superseded=0${suffix}`, [grid,lawId]);
    const item=decode(rows[0]?.law);
    if(!isLaw(item)||item.status!=='active'||item.id!==lawId)return null;
    // The exact current record must match an actual completed, passed proposal. A similar law or an operator amendment is not sufficient.
    const [votes]=await db.query<RowDataPacket[]>(`SELECT proposal_id,body_text FROM governance_proposals WHERE grid_name=BINARY ? AND status='tallied' AND outcome='passed' ORDER BY tallied_at_tick DESC,proposal_id${suffix}`,[grid]);
    const current=canonical(item);
    for(const vote of votes){
        let proposed:unknown;
        try{proposed=decode(vote.body_text);}catch{continue;}
        if(uuid(vote.proposal_id)&&canonical(proposed)===current){
            return {law:item,proposal_id:vote.proposal_id,law_sha256:sha(current),sentence:sentence((item as unknown as Record<string,unknown>).sentencing)};
        }
    }
    return null;
}
export async function configuredChargeLawCurrent(db:Db,grid:string,charge:string,lock:boolean):Promise<boolean>{
    const [rows]=await db.query<RowDataPacket[]>(`SELECT source_json FROM configured_charge_evidence WHERE grid_name=BINARY ? AND charge_id=BINARY ?${lock?' FOR UPDATE':''}`,[grid,charge]);
    if(!rows[0])return true; // legacy unconfigured charge
    const stored=JSON.parse(rows[0].source_json) as ChargeSource;
    const active=await law(db,grid,stored.complaint.selection.cited_law_id,lock);
    return !!active?.sentence&&active.law_sha256===stored.complaint.law.law_sha256&&canonical(active.sentence)===canonical(stored.sentence);
}
interface SanctionSource { charge_id:string; trial_case_id:string; accused_civic_did:string; officer_law_id:string; evidence_sha256:string; sentence:Sentence; decided_tick:number }
export class CivicEvidenceConflict extends Error {}
export class CivicEvidenceStore {
    constructor(private readonly pool:Pool,private readonly audit:AuditChain){}
    private async complaintSource(db:Db,grid:string,actor:string,sel:Selection,lock:boolean):Promise<ComplaintSource|null>{
        if(!selection(sel)||actor===sel.accused_civic_did||!await activeNous(db,grid,actor,lock))return null;
        const [parties]=await db.query<RowDataPacket[]>(`SELECT civic_did,existence_did FROM civic_did_registry WHERE grid_name=BINARY ? AND civic_did IN (?,?)${lock?' FOR UPDATE':''}`,[grid,actor,sel.accused_civic_did]);
        const own=parties.find(r=>r.civic_did===actor),accused=parties.find(r=>r.civic_did===sel.accused_civic_did);
        if(!own||!accused||!NOUS_EXISTENCE_DID_RE.test(String(own.existence_did))||!NOUS_EXISTENCE_DID_RE.test(String(accused.existence_did)))return null;
        const l=await law(db,grid,sel.cited_law_id,lock);
        if(!l)return null;
        const found=new Map<number,Evidence>();
        // Preserve the ordinary audit-reader window. Evidence is never exposed merely by guessing an ID.
        let count=0;
        for(let i=this.audit.length-1;i>=0&&count<1000;i--){
            const e=this.audit.at(i);
            if(!e||!isAllowlisted(e.eventType))continue;
            count++;
            if(e.id&&sel.evidence_event_ids.includes(e.id)){
                const visible=evidenceFor(e,actor,sel.accused_civic_did,String(own.existence_did),String(accused.existence_did));
                if(visible)found.set(visible.id,visible);
            }
        }
        const evidence=sel.evidence_event_ids.map(id=>found.get(id));
        if(evidence.some(e=>!e))return null;
        return {selection:sel,law:l,evidence:evidence as Evidence[],complainant:actor};
    }
    async preview(grid:string,actor:string,sel:Selection){
        return this.tx(async conn=>{
            const source=await this.complaintSource(conn,grid,actor,sel,true);
            return source?{source_json:canonical(source),source_sha256:fingerprint(source)}:null;
        });
    }
    async ownReceipt(grid:string,actor:string,key:string):Promise<Receipt|null>{
        if(!op(key)||!did(actor))return null;
        const [rows]=await this.pool.query<RowDataPacket[]>('SELECT receipt_json FROM configured_civic_receipts WHERE grid_name=BINARY ? AND civic_did=BINARY ? AND operation_key=BINARY ?',[grid,actor,key]);
        return rows[0]?JSON.parse(rows[0].receipt_json):null;
    }
    private async tx<T>(fn:(conn:PoolConnection)=>Promise<T>):Promise<T>{
        const conn=await this.pool.getConnection();
        try{await beginConfiguredStandingTransaction(conn);const result=await fn(conn);await conn.commit();return result;}
        catch(e){await conn.rollback();if((e as {code?:string}).code==='ER_DUP_ENTRY')throw new CivicEvidenceConflict();throw e;}
        finally{conn.release();}
    }
    private async receipt(conn:PoolConnection,grid:string,actor:string,action:Action,cmd:Command,target:string,result:string,now:number,choice:string|null):Promise<Receipt>{
        if(!tick(now))throw new CivicEvidenceConflict();
        const receipt:Receipt={civic_cas_version:1,grid_name:grid,civic_did:actor,action,operation_key:cmd.operation_key,target_id:target,source_sha256:cmd.expected_source_sha256,result_id:result,lifetime_tick:now,choice};
        await conn.query('INSERT INTO configured_civic_receipts (grid_name,civic_did,operation_key,action,target_id,receipt_json) VALUES(?,?,?,?,?,?)',[grid,actor,cmd.operation_key,action,target,JSON.stringify(receipt)]);
        return receipt;
    }
    async fileComplaint(grid:string,actor:string,cmd:Command,sel:Selection,now:()=>number){
        if(!command(cmd)||!selection(sel))throw new CivicEvidenceConflict();
        const result=await this.tx(async conn=>{
            const source=await this.complaintSource(conn,grid,actor,sel,true);
            if(!source||fingerprint(source)!==cmd.expected_source_sha256)throw new CivicEvidenceConflict();
            const time=now(),id=randomUUID(),evidenceHash=fingerprint(source.evidence);
            await conn.query("INSERT INTO police_complaints (complaint_id,grid_name,complainant_civic_did,accused_civic_did,cited_law_id,evidence_chain_hash,status,filed_at_tick) VALUES(?,?,?,?,?,?,'filed',?)",[id,grid,actor,sel.accused_civic_did,sel.cited_law_id,evidenceHash,time]);
            await conn.query('INSERT INTO configured_complaint_evidence (grid_name,complaint_id,source_json) VALUES(?,?,?)',[grid,id,canonical(source)]);
            return {receipt:await this.receipt(conn,grid,actor,'police_complaint',cmd,cmd.operation_key,id,time,null),evidenceHash};
        });
        appendPoliceComplaintFiled(this.audit,{accused_did_hash:sha(sel.accused_civic_did),cited_law_id:sel.cited_law_id,complainant_did_hash:sha(actor),complaint_id:result.receipt.result_id,evidence_chain_hash:result.evidenceHash,tick:result.receipt.lifetime_tick});
        return result.receipt;
    }
    private async chargeSource(db:Db,grid:string,actor:string,investigation:string,lock:boolean):Promise<ChargeSource|null>{
        if(!uuid(investigation))return null;
        const appointment=await officer(db,grid,actor,lock);
        if(!appointment)return null;
        const suffix=lock?' FOR UPDATE':'';
        // An exact configured intake receipt is the prospective assignment. Historic intake has no reliable officer association.
        const [assigned]=await db.query<RowDataPacket[]>(`SELECT receipt_json FROM police_action_receipts WHERE grid_name=BINARY ? AND civic_did=BINARY ?${suffix}`,[grid,actor]);
        const accepted=assigned.some(r=>{const receipt=JSON.parse(r.receipt_json);return receipt.action==='police_investigate_complaint'&&receipt.result_id===investigation&&receipt.officer_law_id===appointment;});
        if(!accepted)return null;
        const [rows]=await db.query<RowDataPacket[]>(`SELECT p.complaint_id,p.complainant_civic_did,p.accused_civic_did,p.cited_law_id,p.evidence_chain_hash,x.source_json
            FROM police_investigations i JOIN police_complaints p ON p.grid_name=i.grid_name AND p.complaint_id=i.source_ref
            JOIN configured_complaint_evidence x ON x.grid_name=p.grid_name AND x.complaint_id=p.complaint_id
            WHERE i.grid_name=BINARY ? AND i.investigation_id=BINARY ? AND i.source_type='complaint' AND i.status='open' AND p.status='investigating'${suffix}`,[grid,investigation]);
        const row=rows[0];if(!row||row.complainant_civic_did===actor||row.accused_civic_did===actor)return null;
        const source=JSON.parse(row.source_json) as ComplaintSource;
        if(source.complainant!==row.complainant_civic_did||source.selection.accused_civic_did!==row.accused_civic_did||source.selection.cited_law_id!==row.cited_law_id||fingerprint(source.evidence)!==row.evidence_chain_hash)return null;
        const current=await law(db,grid,row.cited_law_id,lock);
        if(!current?.sentence||current.law_sha256!==source.law.law_sha256)return null;
        return {investigation_id:investigation,complaint_id:row.complaint_id,officer_law_id:appointment,complaint:source,sentence:current.sentence};
    }
    async charges(grid:string,actor:string,target?:string){
        return this.tx(async conn=>{
        if(!await officer(conn,grid,actor,true))return null;
        const [rows]=await conn.query<RowDataPacket[]>(`SELECT investigation_id FROM police_investigations WHERE grid_name=BINARY ? AND status='open' AND source_type='complaint'${target?' AND investigation_id=BINARY ?':''} ORDER BY investigation_id LIMIT 100`,[grid,...target?[target]:[]]);
        const candidates=[];
        for(const row of rows){const source=await this.chargeSource(conn,grid,actor,row.investigation_id,true);if(source)candidates.push({source_json:canonical(source),source_sha256:fingerprint(source)});}
        return candidates;
        });
    }
    async fileCharge(grid:string,actor:string,cmd:Command,investigation:string,now:()=>number){
        if(!command(cmd))throw new CivicEvidenceConflict();
        const result=await this.tx(async conn=>{
            const source=await this.chargeSource(conn,grid,actor,investigation,true);
            if(!source||fingerprint(source)!==cmd.expected_source_sha256)throw new CivicEvidenceConflict();
            const id=randomUUID(),caseId=randomUUID(),time=now(),accused=source.complaint.selection.accused_civic_did,cited=source.complaint.selection.cited_law_id,evidenceHash=fingerprint(source);
            await conn.query("UPDATE police_investigations SET status='closed',closed_at_tick=? WHERE grid_name=BINARY ? AND investigation_id=BINARY ?",[time,grid,investigation]);
            await conn.query("UPDATE police_complaints SET status='charged' WHERE grid_name=BINARY ? AND complaint_id=BINARY ?",[grid,source.complaint_id]);
            await conn.query("INSERT INTO police_charges (charge_id,grid_name,investigation_id,accused_civic_did,alleged_law_id,evidence_summary_hash,recommended_sanction,status,filed_at_tick) VALUES(?,?,?,?,?,?,?,'filed',?)",[id,grid,investigation,accused,cited,evidenceHash,source.sentence.kind,time]);
            await conn.query('INSERT INTO configured_charge_evidence(grid_name,charge_id,source_json) VALUES(?,?,?)',[grid,id,canonical(source)]);
            await conn.query("INSERT INTO court_cases (case_id,grid_name,kind,subject_id,charge_id,status,jury_target,opened_tick) VALUES(?,?,'trial',?,?,'jury_pending',?,?)",[caseId,grid,id,id,juryTarget('trial'),time]);
            return {receipt:await this.receipt(conn,grid,actor,'police_charge',cmd,investigation,id,time,null),source,evidenceHash};
        });
        appendPoliceChargesFiled(this.audit,{accused_did_hash:sha(result.source.complaint.selection.accused_civic_did),alleged_law_id:result.source.complaint.selection.cited_law_id,charge_id:result.receipt.result_id,evidence_summary_hash:result.evidenceHash,investigation_id:investigation,recommended_sanction:result.source.sentence.kind,tick:result.receipt.lifetime_tick});
        return result.receipt;
    }
    private async courtSource(db:Db,grid:string,actor:string,caseId:string,lock:boolean,now:number):Promise<CourtSource|null>{
        if(!uuid(caseId)||!await activeNous(db,grid,actor,lock)||await officer(db,grid,actor,lock))return null;
        const suffix=lock?' FOR UPDATE':'';
        const [rows]=await db.query<RowDataPacket[]>(`SELECT c.kind,c.subject_id,c.charge_id,c.vote_deadline,x.source_json,q.evidence_summary_hash,q.recommended_sanction,q.status AS charge_status
            FROM court_cases c JOIN court_jurors j ON j.case_id=c.case_id JOIN police_charges q ON q.grid_name=c.grid_name AND q.charge_id=c.charge_id
            JOIN configured_charge_evidence x ON x.grid_name=q.grid_name AND x.charge_id=q.charge_id
            WHERE c.grid_name=BINARY ? AND c.case_id=BINARY ? AND j.juror_civic_did=BINARY ? AND j.vote IS NULL AND c.status='voting'${suffix}`,[grid,caseId,actor]);
        const row=rows[0],deadline=Number(row?.vote_deadline);
        if(!row||!tick(deadline)||deadline<=now||!['trial','appeal'].includes(row.kind))return null;
        const source=JSON.parse(row.source_json) as ChargeSource;
        if(fingerprint(source)!==row.evidence_summary_hash||source.sentence.kind!==row.recommended_sanction||source.complaint.complainant===actor||source.complaint.selection.accused_civic_did===actor)return null;
        let grounds:null|string=null;
        if(row.kind==='trial'){
            if(row.subject_id!==row.charge_id||row.charge_status!=='filed'||!await configuredChargeLawCurrent(db,grid,row.charge_id,lock))return null;
        }else{
            if(row.charge_status!=='executed')return null;
            const [appeals]=await db.query<RowDataPacket[]>(`SELECT a.grounds FROM police_appeals a JOIN police_sanctions s ON s.grid_name=a.grid_name AND s.sanction_id=a.sanction_id WHERE a.grid_name=BINARY ? AND a.appeal_id=BINARY ? AND a.status='pending' AND s.charge_id=BINARY ?${suffix}`,[grid,row.subject_id,row.charge_id]);
            if(typeof appeals[0]?.grounds!=='string'||!appeals[0].grounds)return null;grounds=appeals[0].grounds;
            const [trial]=await db.query<RowDataPacket[]>(`SELECT j.juror_civic_did FROM court_cases c JOIN court_jurors j ON c.case_id=j.case_id WHERE c.grid_name=BINARY ? AND c.charge_id=BINARY ? AND c.kind='trial' AND j.juror_civic_did=BINARY ?${suffix}`,[grid,row.charge_id,actor]);
            if(trial.length)return null;
        }
        return {case_id:caseId,charge_id:row.charge_id,kind:row.kind,deadline,charge:source,appeal_grounds:grounds};
    }
    async duties(grid:string,actor:string,now:number,target?:string){
        return this.tx(async conn=>{
        if(!await activeNous(conn,grid,actor,true))return null;
        const [rows]=await conn.query<RowDataPacket[]>(`SELECT c.case_id FROM court_cases c JOIN court_jurors j ON c.case_id=j.case_id WHERE c.grid_name=BINARY ? AND j.juror_civic_did=BINARY ? AND c.status='voting' AND j.vote IS NULL${target?' AND c.case_id=BINARY ?':''} ORDER BY c.vote_deadline,c.case_id LIMIT 100`,[grid,actor,...target?[target]:[]]);
        const candidates=[];
        for(const row of rows){const source=await this.courtSource(conn,grid,actor,row.case_id,true,now);if(source)candidates.push({source_json:canonical(source),source_sha256:fingerprint(source)});}
        return candidates;
        });
    }
    async vote(grid:string,actor:string,cmd:Command,caseId:string,choice:unknown,now:()=>number){
        if(!command(cmd))throw new CivicEvidenceConflict();
        return this.tx(async conn=>{
            const source=await this.courtSource(conn,grid,actor,caseId,true,now());
            const time=now();
            if(!source||!isVoteFor(source.kind,choice)||fingerprint(source)!==cmd.expected_source_sha256||time>=source.deadline)throw new CivicEvidenceConflict();
            await conn.query('UPDATE court_jurors SET vote=?,voted_tick=? WHERE case_id=BINARY ? AND juror_civic_did=BINARY ?',[choice,time,caseId,actor]);
            return this.receipt(conn,grid,actor,'court_vote',cmd,caseId,caseId,time,choice);
        });
    }
    private async sanctionSource(db:Db,grid:string,actor:string,charge:string,lock:boolean):Promise<SanctionSource|null>{
        if(!uuid(charge))return null;
        const appointment=await officer(db,grid,actor,lock);if(!appointment)return null;
        const suffix=lock?' FOR UPDATE':'';
        const [rows]=await db.query<RowDataPacket[]>(`SELECT q.accused_civic_did,q.recommended_sanction,q.evidence_summary_hash,x.source_json,c.case_id,c.decided_tick,c.votes_cast,c.votes_for
          FROM police_charges q JOIN configured_charge_evidence x ON q.grid_name=x.grid_name AND q.charge_id=x.charge_id
          JOIN court_cases c ON c.grid_name=q.grid_name AND c.case_id=q.gov_session_id AND c.subject_id=q.charge_id AND c.charge_id=q.charge_id
          WHERE q.grid_name=BINARY ? AND q.charge_id=BINARY ? AND q.status='convicted' AND c.kind='trial' AND c.status='decided' AND c.outcome='convicted'${suffix}`,[grid,charge]);
        const row=rows[0];if(!row||actor===row.accused_civic_did||row.decided_tick==null)return null;
        const cast=Number(row.votes_cast),votes=Number(row.votes_for),decided=Number(row.decided_tick);
        if(!tick(cast)||!tick(votes)||!tick(decided)||cast<3||votes>cast||3*votes<2*cast)return null;
        const source=JSON.parse(row.source_json) as ChargeSource;
        if(fingerprint(source)!==row.evidence_summary_hash||source.complaint.selection.accused_civic_did!==row.accused_civic_did||source.sentence.kind!==row.recommended_sanction||!sentence(source.sentence))return null;
        const [existing]=await db.query<RowDataPacket[]>(`SELECT sanction_id FROM police_sanctions WHERE grid_name=BINARY ? AND charge_id=BINARY ?${suffix}`,[grid,charge]);
        if(existing.length)return null;
        return {charge_id:charge,trial_case_id:row.case_id,accused_civic_did:row.accused_civic_did,officer_law_id:appointment,evidence_sha256:row.evidence_summary_hash,sentence:source.sentence,decided_tick:decided};
    }
    async sanctions(grid:string,actor:string,target?:string){
        return this.tx(async conn=>{
        if(!await officer(conn,grid,actor,true))return null;
        const [rows]=await conn.query<RowDataPacket[]>(`SELECT charge_id FROM police_charges WHERE grid_name=BINARY ? AND status='convicted'${target?' AND charge_id=BINARY ?':''} ORDER BY charge_id LIMIT 100`,[grid,...target?[target]:[]]);
        const candidates=[];for(const row of rows){const source=await this.sanctionSource(conn,grid,actor,row.charge_id,true);if(source)candidates.push({source_json:canonical(source),source_sha256:fingerprint(source)});}
        return candidates;
        });
    }
    async executeSanction(grid:string,actor:string,cmd:Command,charge:string,now:()=>number){
        if(!command(cmd))throw new CivicEvidenceConflict();
        const result=await this.tx(async conn=>{
            const source=await this.sanctionSource(conn,grid,actor,charge,true),time=now();
            if(!source||fingerprint(source)!==cmd.expected_source_sha256||!tick(time)||time<source.decided_tick)throw new CivicEvidenceConflict();
            const id=randomUUID(),sent=source.sentence,accused=source.accused_civic_did;
            if(sent.kind==='fine'){
                try{await debitAccountOnConn(conn,{gridName:grid,civicDid:accused,amountWei:BigInt(sent.amount_wei),currentTick:time});}
                catch(err){if((err as Error).message==='insufficient_balance')throw new CivicEvidenceConflict();throw err;}
                await creditTreasuryWeiOnConn(conn,{gridName:grid,amountWei:BigInt(sent.amount_wei),currentTick:time});
            }
            if(sent.kind==='freeze'){
                const expiry=time+sent.duration_ticks;if(!tick(expiry))throw new CivicEvidenceConflict();
                const [rows]=await conn.query<RowDataPacket[]>('SELECT frozen,configured_police_freeze_owned FROM civic_did_registry WHERE grid_name=BINARY ? AND civic_did=BINARY ? FOR UPDATE',[grid,accused]);
                if(rows.length!==1)throw new CivicEvidenceConflict();
                // A pre-existing independent frozen state must survive the new sentence.
                const owned=Number(rows[0].frozen)===0||Number(rows[0].configured_police_freeze_owned)===1;
                await conn.query("UPDATE civic_did_registry SET frozen=1, configured_police_freeze_owned=? WHERE grid_name=BINARY ? AND civic_did=BINARY ?",[owned?1:0,grid,accused]);
                await conn.query('INSERT INTO configured_freeze_sentences(grid_name,sanction_id,accused_civic_did,expires_lifetime_tick) VALUES(?,?,?,?)',[grid,id,accused,expiry]);
            }
            if(sent.kind==='exile'&&!await recordSanctionOnRegister(conn,{gridName:grid,accusedDid:accused,sanctionType:sent.kind,tick:time}))throw new CivicEvidenceConflict();
            await conn.query("UPDATE police_charges SET status='executed',resolved_at_tick=? WHERE grid_name=BINARY ? AND charge_id=BINARY ?",[time,grid,charge]);
            await conn.query('INSERT INTO police_sanctions(sanction_id,grid_name,charge_id,accused_civic_did,sanction_type,duration_ticks,community_id,amount_wei,executed_at_tick) VALUES(?,?,?,?,?,?,NULL,?,?)',[id,grid,charge,accused,sent.kind,sent.duration_ticks,sent.amount_wei,time]);
            return {source,receipt:await this.receipt(conn,grid,actor,'police_execute_sanction',cmd,charge,id,time,sent.kind)};
        });
        appendPoliceSanctionExecuted(this.audit,{accused_did_hash:sha(result.source.accused_civic_did),charge_id:charge,sanction_id:result.receipt.result_id,sanction_type:result.source.sentence.kind,tick:result.receipt.lifetime_tick});
        return result.receipt;
    }

}
