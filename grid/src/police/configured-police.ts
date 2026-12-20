/** P-POLCONFIG-01/02: current officer, actual source, exact CAS and atomic scoped receipt. */
import { createHash, randomUUID } from 'node:crypto';
import type { Pool, PoolConnection, RowDataPacket, ResultSetHeader } from 'mysql2/promise';
import type { AuditChain } from '../audit/chain.js';
import { appendPoliceInvestigationOpened } from '../audit/append-police-investigation-opened.js';
import { appendPoliceSanctionExecuted } from '../audit/append-police-sanction-executed.js';
import { recordSanctionOnRegister } from '../portal-identity/register.js';
import { isHumanDid } from '../civic/roles.js';
import { CIVIC_DID_RE, GOVERNANCE_DID_RE } from '../util/id-patterns.js';
import { disputeAccused, type DisputeRow } from './police-store.js';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const sha = /^[0-9a-f]{64}$/;
const operation = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const digest = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex');
export type PoliceAction = 'police_investigate_complaint' | 'police_investigate_dispute' | 'police_execute_sanction';
type Kind = 'warning' | 'exile' | 'freeze';
type Db = Pool | PoolConnection;
interface Appointment {law: string; appointed: string}
interface Candidate { action: PoliceAction; target_id: string; officer_law_id: string; source_sha256: string; sanction_type: Kind | null }
interface Source { candidate: Candidate; accused: string; pendingId?: string }
export interface PoliceReceipt extends Candidate { operation_key: string; civic_did: string; result_id: string; executed_lifetime_tick: number }
interface Body { police_cas_version: 1; operation_key: string; expected_officer_law_id: string; expected_source_sha256: string }
export const policeBody = (value: unknown): value is Body => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
    const v = value as Record<string, unknown>;
    return Object.keys(v).sort().join(',') === 'expected_officer_law_id,expected_source_sha256,operation_key,police_cas_version'
        && v.police_cas_version === 1 && typeof v.operation_key === 'string' && operation.test(v.operation_key)
        && typeof v.expected_officer_law_id === 'string' && uuid.test(v.expected_officer_law_id)
        && typeof v.expected_source_sha256 === 'string' && sha.test(v.expected_source_sha256);
};
export const policeOperationKey = (v: unknown): v is string => typeof v === 'string' && operation.test(v);
export class PoliceCasError extends Error {}
async function officer(db: Db, grid: string, did: string, lock: boolean): Promise<Appointment | null> {
    if (!CIVIC_DID_RE.test(did) || isHumanDid(did)) return null;
    const [rows] = await db.query<RowDataPacket[]>(`SELECT o.law_id,o.appointed_at_tick,c.existence_did FROM police_officers o JOIN civic_did_registry c
        ON c.grid_name=o.grid_name AND c.civic_did=o.officer_civic_did
        WHERE o.grid_name=? AND o.officer_civic_did=? AND o.status='active' AND c.status='active' AND c.frozen=0${lock ? ' FOR UPDATE' : ''}`, [grid, did]);
    const law = rows[0]?.law_id;
    const appointed = String(rows[0]?.appointed_at_tick);
    return GOVERNANCE_DID_RE.test(String(rows[0]?.existence_did)) && typeof law === 'string' && uuid.test(law) && /^(0|[1-9][0-9]*)$/.test(appointed) ? {law,appointed} : null;
}
async function source(db: Db, grid: string, appointment: Appointment, action: PoliceAction, id: string, lock: boolean): Promise<Source | null> {
    if (!uuid.test(id)) return null;
    const suffix = lock ? ' FOR UPDATE' : '';
    let row: RowDataPacket | undefined;
    let accused: string;
    let pendingId: string | undefined;
    let kind: Kind | null = null;
    let projection: unknown;
    if (action === 'police_investigate_complaint') {
        const [rows] = await db.query<RowDataPacket[]>(`SELECT accused_civic_did,cited_law_id,evidence_chain_hash,complainant_civic_did,status
          FROM police_complaints WHERE grid_name=? AND complaint_id=?${suffix}`, [grid,id]);
        row = rows[0];
        if (!row || row.status !== 'filed') return null;
        const [existing] = await db.query<RowDataPacket[]>(`SELECT investigation_id FROM police_investigations WHERE grid_name=? AND source_type='complaint' AND source_ref=?${suffix}`, [grid,id]);
        if (existing.length !== 0) return null;
        accused = row.accused_civic_did;
        projection = [row.accused_civic_did,row.cited_law_id,row.evidence_chain_hash,row.complainant_civic_did,row.status];
    } else if (action === 'police_investigate_dispute') {
        const [rows] = await db.query<RowDataPacket[]>(`SELECT d.dispute_status,d.complainant_civic_did_hash,e.buyer_civic_did,e.seller_civic_did,e.escrow_status
          FROM marketplace_disputes d JOIN marketplace_escrow e ON e.listing_id=d.listing_id AND e.grid_name=d.grid_name
          WHERE d.grid_name=? AND d.dispute_id=?${suffix}`, [grid,id]);
        row = rows[0];
        if (!row || row.dispute_status !== 'pending_police' || row.escrow_status !== 'frozen') return null;
        const party = disputeAccused(row as RowDataPacket & DisputeRow);
        if (!party) return null;
        accused = party;
        const [inv] = await db.query<RowDataPacket[]>(`SELECT investigation_id,status FROM police_investigations
          WHERE grid_name=? AND source_type='marketplace_dispute' AND source_ref=?${suffix}`, [grid,id]);
        if (inv.length !== 1 || inv[0]?.status !== 'pending' || !uuid.test(inv[0].investigation_id)) return null;
        pendingId = inv[0].investigation_id;
        projection = [row.dispute_status,row.complainant_civic_did_hash,row.buyer_civic_did,row.seller_civic_did,row.escrow_status,pendingId];
    } else {
        const [rows] = await db.query<RowDataPacket[]>(`SELECT q.accused_civic_did,q.recommended_sanction,q.investigation_id,q.alleged_law_id,q.evidence_summary_hash,
          c.case_id,c.votes_cast,c.votes_for,c.decided_tick FROM police_charges q JOIN court_cases c
          ON c.grid_name=q.grid_name AND c.case_id=q.gov_session_id AND c.subject_id=q.charge_id AND c.charge_id=q.charge_id
          WHERE q.grid_name=? AND q.charge_id=? AND q.status='convicted' AND c.kind='trial' AND c.status='decided' AND c.outcome='convicted'${suffix}`, [grid,id]);
        row = rows[0];
        if (!row || !['warning','freeze','exile'].includes(row.recommended_sanction)) return null;
        const [existing] = await db.query<RowDataPacket[]>(`SELECT sanction_id FROM police_sanctions WHERE grid_name=? AND charge_id=?${suffix}`, [grid,id]);
        if (existing.length !== 0) return null;
        const cast = Number(row.votes_cast), guilty = Number(row.votes_for);
        if (!Number.isSafeInteger(cast) || !Number.isSafeInteger(guilty) || cast < 3 || guilty > cast || 3*guilty < 2*cast || row.decided_tick == null) return null;
        accused = row.accused_civic_did;
        kind = row.recommended_sanction;
        projection = [accused,kind,row.investigation_id,row.alleged_law_id,row.evidence_summary_hash,row.case_id,cast,guilty,String(row.decided_tick)];
    }
    if (!CIVIC_DID_RE.test(accused)) return null;
    return { candidate: { action,target_id:id,officer_law_id:appointment.law,source_sha256:digest([appointment.appointed,projection]),sanction_type:kind }, accused, pendingId };
}
export async function policeCandidates(pool: Pool, grid: string, did: string): Promise<Candidate[] | null> {
    const law = await officer(pool,grid,did,false);
    if (!law) return null;
    const result: Candidate[] = [];
    const specs: [PoliceAction,string][] = [
        ['police_execute_sanction',"SELECT charge_id id FROM police_charges WHERE grid_name=? AND status='convicted' AND recommended_sanction<>'fine' ORDER BY charge_id LIMIT 100"],
        ['police_investigate_complaint',"SELECT complaint_id id FROM police_complaints WHERE grid_name=? AND status='filed' ORDER BY complaint_id LIMIT 100"],
        ['police_investigate_dispute',"SELECT d.dispute_id id FROM marketplace_disputes d JOIN police_investigations i ON i.grid_name=d.grid_name AND i.source_ref=d.dispute_id AND i.source_type='marketplace_dispute' AND i.status='pending' WHERE d.grid_name=? AND d.dispute_status='pending_police' ORDER BY d.dispute_id LIMIT 100"],
    ];
    for (const [act,sql] of specs) {
        const [rows] = await pool.query<RowDataPacket[]>(sql,[grid]);
        for (const r of rows) {
            const item = await source(pool,grid,law,act,r.id,false);
            if (item && item.accused !== did) result.push(item.candidate);
        }
    }
    return result;
}
export async function policeReceipt(pool: Pool, grid: string, did: string, key: string): Promise<PoliceReceipt | null> {
    const [rows] = await pool.query<RowDataPacket[]>('SELECT receipt_json FROM police_action_receipts WHERE grid_name=? AND civic_did=? AND operation_key=?',[grid,did,key]);
    return rows[0] ? JSON.parse(rows[0].receipt_json) : null;
}
export async function executePolice(pool: Pool,audit: AuditChain,grid: string,did: string,action: PoliceAction,id: string,body: Body,tick: number): Promise<PoliceReceipt> {
    const conn = await pool.getConnection();
    let receipt: PoliceReceipt;
    let accused: string;
    try {
        await conn.beginTransaction();
        const law = await officer(conn,grid,did,true);
        if (!law || law.law !== body.expected_officer_law_id) throw new PoliceCasError('officer_changed');
        const src = await source(conn,grid,law,action,id,true);
        if (!src || src.accused === did || src.candidate.source_sha256 !== body.expected_source_sha256) throw new PoliceCasError('source_changed');
        accused = src.accused;
        const result = src.pendingId ?? randomUUID();
        if (action === 'police_execute_sanction') {
            const kind = src.candidate.sanction_type!;
            if (kind === 'freeze') {
                const [frozen] = await conn.query<ResultSetHeader>("UPDATE civic_did_registry SET frozen=1,presence_status='presumed_departed',last_seen_tick=? WHERE grid_name=? AND civic_did=?",[tick,grid,accused]);
                if (!frozen.affectedRows) throw new PoliceCasError('accused_not_registered');
            }
            await conn.query("UPDATE police_charges SET status='executed',resolved_at_tick=? WHERE grid_name=? AND charge_id=?",[tick,grid,id]);
            await conn.query('INSERT INTO police_sanctions (sanction_id,grid_name,charge_id,accused_civic_did,sanction_type,duration_ticks,community_id,amount_wei,executed_at_tick) VALUES (?,?,?,?,?,NULL,NULL,NULL,?)',[result,grid,id,accused,kind,tick]);
            const registered = await recordSanctionOnRegister(conn,{gridName:grid,accusedDid:accused,sanctionType:kind,tick});
            if (kind === 'exile' && !registered) throw new PoliceCasError('accused_not_registered');
        } else if (action === 'police_investigate_complaint') {
            await conn.query("UPDATE police_complaints SET status='investigating' WHERE grid_name=? AND complaint_id=?",[grid,id]);
            await conn.query("INSERT INTO police_investigations (investigation_id,grid_name,source_type,source_ref,status,opened_at_tick) VALUES (?,?,'complaint',?,'open',?)",[result,grid,id,tick]);
        } else {
            await conn.query("UPDATE police_investigations SET status='open',opened_at_tick=? WHERE investigation_id=? AND grid_name=?",[tick,result,grid]);
        }
        receipt = {...src.candidate,operation_key:body.operation_key,civic_did:did,result_id:result,executed_lifetime_tick:tick};
        await conn.query('INSERT INTO police_action_receipts (grid_name,civic_did,operation_key,receipt_json) VALUES (?,?,?,?)',[grid,did,body.operation_key,JSON.stringify(receipt)]);
        await conn.commit();
    } catch (err) {
        await conn.rollback();
        if ((err as {code?:string}).code === 'ER_DUP_ENTRY') throw new PoliceCasError('operation_conflict');
        throw err;
    } finally { conn.release(); }
    if (action === 'police_execute_sanction') appendPoliceSanctionExecuted(audit,{accused_did_hash:createHash('sha256').update(accused).digest('hex'),charge_id:id,sanction_id:receipt.result_id,sanction_type:receipt.sanction_type!,tick});
    else appendPoliceInvestigationOpened(audit,{complaint_id:action==='police_investigate_complaint'?id:null,dispute_id:action==='police_investigate_dispute'?id:null,investigation_id:receipt.result_id,tick});
    return receipt;
}
