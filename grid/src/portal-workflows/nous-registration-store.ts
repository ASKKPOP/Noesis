/**
 * Phase 54 Portal Nous Approval Workflow (NOUS track) — the Portal-gated registration pipeline.
 *
 * request → Portal pre-screen → target-Grid Polis charter review → approved (residence assigned)
 * / rejected. Dedicated nous.registration_* events; reuses polis.registration_pending (forward)
 * and Phase 57 ResidenceStore (zoning.residence_assigned on approval).
 */
import { ownCeremony } from '../typeb/configured-finalization.js';
import { beginConfiguredStandingTransaction } from '../portal-identity/configured-standing.js';
import { createHash } from 'node:crypto';
import type { Pool, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import type { AuditChain } from '../audit/chain.js';
import { appendNousRegistrationRequested } from '../audit/append-nous-registration-requested.js';
import { appendNousRegistrationApproved } from '../audit/append-nous-registration-approved.js';
import { appendNousRegistrationRejected } from '../audit/append-nous-registration-rejected.js';
import { appendPolisRegistrationPending } from '../audit/append-polis-registration-pending.js';
import { ResidenceStore } from '../zoning/residence-store.js';
import type { NousType, NousRejectReason } from './nous-registration-types.js';

const sha256Hex = (s: string): string => createHash('sha256').update(s).digest('hex');
/** Deterministic UUID-format id (so polis.registration_pending's APPLICATION_ID_RE accepts it). */
function uuidFrom(seed: string): string {
    const h = sha256Hex(seed);
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
}

export type NousRegStatus = 'requested' | 'polis_pending' | 'approved' | 'rejected';
export interface NousRegListRow extends NousRegRow { reason_code: string | null; filed_tick: number; }
export interface NousRegRow { request_id: string; nous_type: string; registrant_did: string; nous_did: string; target_grid: string; status: string; }

/** Thrown when a guarded state transition UPDATE affects 0 rows (concurrent state mutation). */
export class NousRegistrationConflictError extends Error {
    readonly code = 'nous_registration_conflict';
    constructor(
        readonly requestId: string,
        readonly expectedStatus: NousRegStatus,
        readonly targetGrid?: string,
    ) {
        super(`Nous registration ${requestId} could not transition from ${expectedStatus}${targetGrid ? ` on grid ${targetGrid}` : ''}`);
        this.name = 'NousRegistrationConflictError';
    }
}

export class NousRegistrationStore {
    constructor(private readonly pool: Pool, private readonly audit: AuditChain) {}

    /** A Nous registration enters the Portal pipeline → nous.registration_requested. */
    async request(p: { type: NousType; registrantDid: string; nousDid: string; targetGrid: string; tick: number; brainKeyX?: string; brainPqKid?: string | null; typeBSponsor?:string }): Promise<{ requestId: string }> {
        const requestId = uuidFrom(`${p.registrantDid}|${p.nousDid}|${p.tick}`);
        const sql=`INSERT INTO nous_registrations (request_id, nous_type, registrant_did, nous_did, target_grid, brain_key_x, brain_pq_kid, status, filed_tick)
             VALUES (?, ?, ?, ?, ?, ?, ?, 'requested', ?)`;
        const args=[requestId,p.type,p.registrantDid,p.nousDid,p.targetGrid,p.brainKeyX??null,p.brainPqKid??null,p.tick];
        if(p.type==='B'&&p.typeBSponsor){
            const conn=await this.pool.getConnection();
            try{
                await beginConfiguredStandingTransaction(conn);
                const ceremony=await ownCeremony(conn,p.targetGrid,p.typeBSponsor,p.registrantDid,true);
                if(!ceremony||ceremony.type_b_did!==p.nousDid||!p.brainKeyX)throw new NousRegistrationConflictError(requestId,'requested',p.targetGrid);
                const [existing]=await conn.query<RowDataPacket[]>(`SELECT request_id FROM nous_registrations WHERE target_grid=BINARY ? AND nous_did=BINARY ? AND status<>'rejected' FOR UPDATE`,[p.targetGrid,p.nousDid]);
                if(existing.length!==0)throw new NousRegistrationConflictError(requestId,'requested',p.targetGrid);
                await conn.query(sql,args);await conn.commit();
            }catch(err){try{await conn.rollback();}catch{/* preserve original */}throw err;}finally{conn.release();}
        }else await this.pool.query(sql,args);
        appendNousRegistrationRequested(this.audit, { registrant_did_hash: sha256Hex(p.registrantDid), request_id: requestId, target_grid: p.targetGrid, tick: p.tick, type: p.type });
        return { requestId };
    }

    async get(requestId: string, targetGrid?: string): Promise<NousRegRow | null> {
        const sql = targetGrid !== undefined
            ? `SELECT request_id, nous_type, registrant_did, nous_did, target_grid, status FROM nous_registrations WHERE request_id = ? AND target_grid = ? LIMIT 1`
            : `SELECT request_id, nous_type, registrant_did, nous_did, target_grid, status FROM nous_registrations WHERE request_id = ? LIMIT 1`;
        const params = targetGrid !== undefined ? [requestId, targetGrid] : [requestId];
        const [rows] = await this.pool.query<(NousRegRow & RowDataPacket)[]>(sql, params);
        return rows[0] ?? null;
    }

    /**
     * The live (not rejected) registration for a Nous on a Grid, or null. One Nous may
     * hold at most one live registration — the filing route refuses a second.
     */
    async liveForNous(gridName: string, nousDid: string): Promise<NousRegRow | null> {
        const [rows] = await this.pool.query<(NousRegRow & RowDataPacket)[]>(
            `SELECT request_id, nous_type, registrant_did, nous_did, target_grid, \`status\` FROM nous_registrations
             WHERE target_grid = ? AND nous_did = ? AND \`status\` <> 'rejected' LIMIT 1`,
            [gridName, nousDid],
        );
        return rows[0] ?? null;
    }

    /** The Portal reviewer queue for a Grid, newest first, optionally one status. */
    async listForReview(gridName: string, status?: NousRegStatus): Promise<NousRegListRow[]> {
        const [rows] = await this.pool.query<(NousRegListRow & RowDataPacket)[]>(
            `SELECT request_id, nous_type, registrant_did, nous_did, target_grid, \`status\`, reason_code, filed_tick FROM nous_registrations
             WHERE target_grid = ?${status ? ' AND `status` = ?' : ''} ORDER BY filed_tick DESC LIMIT 200`,
            status ? [gridName, status] : [gridName],
        );
        return rows;
    }

    /**
     * D-V3-33 issuance gate: the Civic-DID issuance route requires a Portal→Polis-
     * **approved** registration, so no Civic-DID is issued outside the pipeline.
     * Returns the Brain key (Ed25519 public key, base64url `x`) bound to this Nous's
     * APPROVED registration: `undefined` when there is no approved registration, `null` when the
     * approved registration is unbound (filed through the older civic route).
     */
    async approvedBrainKey(gridName: string, nousDid: string): Promise<string | null | undefined> {
        return (await this.approvedBrainKeys(gridName, nousDid))?.x;
    }

    /**
     * D-PQC-07: the keys bound to this Nous's APPROVED registration — the Ed25519 `x` (null when
     * filed through the older civic route) and the ML-DSA-44 thumbprint (null when filed with the
     * Ed25519 key alone) — or `undefined` when there is no approved registration.
     */
    async approvedBrainKeys(gridName: string, nousDid: string): Promise<{ x: string | null; pqKid: string | null } | undefined> {
        const [rows] = await this.pool.query<({ brain_key_x: string | null; brain_pq_kid?: string | null; nous_type?:string; registrant_did?:string; request_id?:string } & RowDataPacket)[]>(
            `SELECT brain_key_x, brain_pq_kid,nous_type,registrant_did,request_id FROM nous_registrations WHERE target_grid = ? AND nous_did = ? AND status = 'approved' LIMIT 1`,
            [gridName, nousDid],
        );
        if(rows[0]?.nous_type==='B'){
            const [ceremonies]=await this.pool.query<RowDataPacket[]>(`SELECT request_id FROM type_b_registry WHERE grid_name=BINARY ? AND request_id=BINARY ? AND type_b_did=BINARY ? AND status='issued' AND (ceremony<>'beta' OR approved_registration_id=BINARY ?)`,[gridName,rows[0].registrant_did,nousDid,rows[0].request_id]);
            if(ceremonies.length!==1)return undefined;
        }
        return rows.length ? { x: rows[0].brain_key_x ?? null, pqKid: rows[0].brain_pq_kid ?? null } : undefined;
    }

    /**
     * The sponsor of this Nous's approved, key-bound registration (filed under a Portal
     * session), or null. Older civic-route filings carry an unverified registrant string,
     * so they never name a sponsor here.
     */
    async approvedSponsor(gridName: string, nousDid: string): Promise<string | null> {
        const [rows] = await this.pool.query<({ registrant_did?: string } & RowDataPacket)[]>(
            `SELECT registrant_did FROM nous_registrations
             WHERE target_grid = ? AND nous_did = ? AND status = 'approved' AND nous_type = 'A' AND brain_key_x IS NOT NULL LIMIT 1`,
            [gridName, nousDid],
        );
        return rows.length ? (rows[0].registrant_did ?? null) : null;
    }

    /** Portal pre-screen. Pass → forward to Polis (polis.registration_pending). Fail → rejected. */
    async preScreen(p: { requestId: string; targetGrid?: string; pass: boolean; reason?: NousRejectReason; tick: number }): Promise<{ ok: true; forwarded: boolean } | { ok: false; reason: 'not_found' | 'bad_state' }> {
        const conn = await this.pool.getConnection();
        let row: NousRegRow;
        const rejectReason: NousRejectReason = p.reason ?? 'prescreen_oath_invalid';
        try {
            await conn.beginTransaction();
            const selectSql = p.targetGrid !== undefined
                ? `SELECT request_id, nous_type, registrant_did, nous_did, target_grid, status FROM nous_registrations WHERE request_id = ? AND target_grid = ? LIMIT 1 FOR UPDATE`
                : `SELECT request_id, nous_type, registrant_did, nous_did, target_grid, status FROM nous_registrations WHERE request_id = ? LIMIT 1 FOR UPDATE`;
            const selectParams = p.targetGrid !== undefined ? [p.requestId, p.targetGrid] : [p.requestId];
            const [rows] = await conn.query<(NousRegRow & RowDataPacket)[]>(selectSql, selectParams);
            const r = rows[0];
            if (!r) {
                await conn.rollback();
                return { ok: false, reason: 'not_found' };
            }
            if (r.status !== 'requested') {
                await conn.rollback();
                return { ok: false, reason: 'bad_state' };
            }
            const [result] = p.pass
                ? await conn.query<ResultSetHeader>(
                    `UPDATE nous_registrations SET status = 'polis_pending' WHERE request_id = ? AND target_grid = ? AND status = 'requested'`,
                    [p.requestId, r.target_grid],
                )
                : await conn.query<ResultSetHeader>(
                    `UPDATE nous_registrations SET status = 'rejected', reason_code = ? WHERE request_id = ? AND target_grid = ? AND status = 'requested'`,
                    [rejectReason, p.requestId, r.target_grid],
                );
            if (result?.affectedRows !== 1) {
                await conn.rollback();
                throw new NousRegistrationConflictError(p.requestId, 'requested', p.targetGrid ?? r.target_grid);
            }
            await conn.commit();
            row = r;
        } catch (err) {
            try { await conn.rollback(); } catch { /* ignore rollback error */ }
            throw err;
        } finally {
            conn.release();
        }
        if (p.pass) {
            appendPolisRegistrationPending(this.audit, { application_id: p.requestId, forwarded_at_tick: p.tick, grid_name: row.target_grid });
            return { ok: true, forwarded: true };
        }
        appendNousRegistrationRejected(this.audit, { reason_code: rejectReason, request_id: p.requestId, tick: p.tick });
        return { ok: true, forwarded: false };
    }

    /** Polis charter review. Approve → nous.registration_approved + residence assigned. Reject → rejected. */
    async polisReview(p: { requestId: string; targetGrid?: string; decision: 'approve' | 'reject'; reason?: NousRejectReason; tick: number; typeBApproval?:{sponsor:string;lifetime:()=>number} }): Promise<{ ok: true; residenceId?: string } | { ok: false; reason: 'not_found' | 'bad_state' }> {
        const conn = await this.pool.getConnection();
        let row: NousRegRow;
        const rejectReason: NousRejectReason = p.reason ?? 'charter_incompatible';
        try {
            if(p.typeBApproval)await beginConfiguredStandingTransaction(conn);else await conn.beginTransaction();
            const selectSql = p.targetGrid !== undefined
                ? `SELECT request_id, nous_type, registrant_did, nous_did, target_grid, status FROM nous_registrations WHERE request_id = ? AND target_grid = ? LIMIT 1 FOR UPDATE`
                : `SELECT request_id, nous_type, registrant_did, nous_did, target_grid, status FROM nous_registrations WHERE request_id = ? LIMIT 1 FOR UPDATE`;
            const selectParams = p.targetGrid !== undefined ? [p.requestId, p.targetGrid] : [p.requestId];
            const [rows] = await conn.query<(NousRegRow & RowDataPacket)[]>(selectSql, selectParams);
            const r = rows[0];
            if (!r) {
                await conn.rollback();
                return { ok: false, reason: 'not_found' };
            }
            if (r.status !== 'polis_pending') {
                await conn.rollback();
                return { ok: false, reason: 'bad_state' };
            }
            if(r.nous_type==='B'&&p.decision==='approve'){
                const authorization=p.typeBApproval;
                if(!authorization||p.targetGrid!==r.target_grid){await conn.rollback();return {ok:false,reason:'bad_state'};}
                const ceremony=await ownCeremony(conn,r.target_grid,authorization.sponsor,r.registrant_did,true),now=authorization.lifetime();
                const [keyRows]=await conn.query<RowDataPacket[]>('SELECT brain_key_x FROM nous_registrations WHERE request_id=BINARY ? AND target_grid=BINARY ? FOR UPDATE',[r.request_id,r.target_grid]);
                const [existing]=await conn.query<RowDataPacket[]>('SELECT civic_did FROM civic_did_registry WHERE grid_name=BINARY ? AND existence_did=BINARY ? FOR UPDATE',[r.target_grid,r.nous_did]);
                if(!ceremony||ceremony.type_b_did!==r.nous_did||ceremony.approved_registration_id!==null||!keyRows[0]?.brain_key_x||existing.length!==0||!Number.isSafeInteger(now)||now<Number(ceremony.eligible_lifetime_tick)){await conn.rollback();return {ok:false,reason:'bad_state'};}
                await conn.query('UPDATE type_b_registry SET approved_registration_id=?,approval_lifetime_tick=? WHERE grid_name=BINARY ? AND request_id=BINARY ?',[r.request_id,now,r.target_grid,r.registrant_did]);
            }
            const [result] = p.decision === 'approve'
                ? await conn.query<ResultSetHeader>(
                    `UPDATE nous_registrations SET status = 'approved' WHERE request_id = ? AND target_grid = ? AND status = 'polis_pending'`,
                    [p.requestId, r.target_grid],
                )
                : await conn.query<ResultSetHeader>(
                    `UPDATE nous_registrations SET status = 'rejected', reason_code = ? WHERE request_id = ? AND target_grid = ? AND status = 'polis_pending'`,
                    [rejectReason, p.requestId, r.target_grid],
                );
            if (result?.affectedRows !== 1) {
                await conn.rollback();
                throw new NousRegistrationConflictError(p.requestId, 'polis_pending', p.targetGrid ?? r.target_grid);
            }
            await conn.commit();
            row = r;
        } catch (err) {
            try { await conn.rollback(); } catch { /* ignore rollback error */ }
            throw err;
        } finally {
            conn.release();
        }
        if (p.decision === 'approve') {
            appendNousRegistrationApproved(this.audit, { registrant_did_hash: sha256Hex(row.registrant_did), request_id: p.requestId, tick: p.tick });
            const { residenceId } = await new ResidenceStore(this.pool, this.audit).assignResidence({ gridName: row.target_grid, civicDid: row.nous_did, tick: p.tick });
            return { ok: true, residenceId };
        }
        appendNousRegistrationRejected(this.audit, { reason_code: rejectReason, request_id: p.requestId, tick: p.tick });
        return { ok: true };
    }
}
