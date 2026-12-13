/**
 * Phase 54 Portal Nous Approval Workflow (NOUS track) — the Portal-gated registration pipeline.
 *
 * request → Portal pre-screen → target-Grid Polis charter review → approved (residence assigned)
 * / rejected. Dedicated nous.registration_* events; reuses polis.registration_pending (forward)
 * and Phase 57 ResidenceStore (zoning.residence_assigned on approval).
 */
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
    async request(p: { type: NousType; registrantDid: string; nousDid: string; targetGrid: string; tick: number; brainKeyX?: string; brainPqKid?: string | null }): Promise<{ requestId: string }> {
        const requestId = uuidFrom(`${p.registrantDid}|${p.nousDid}|${p.tick}`);
        await this.pool.query(
            `INSERT INTO nous_registrations (request_id, nous_type, registrant_did, nous_did, target_grid, brain_key_x, brain_pq_kid, status, filed_tick)
             VALUES (?, ?, ?, ?, ?, ?, ?, 'requested', ?)`,
            [requestId, p.type, p.registrantDid, p.nousDid, p.targetGrid, p.brainKeyX ?? null, p.brainPqKid ?? null, p.tick],
        );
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
        const [rows] = await this.pool.query<({ brain_key_x: string | null; brain_pq_kid?: string | null } & RowDataPacket)[]>(
            `SELECT brain_key_x, brain_pq_kid FROM nous_registrations WHERE target_grid = ? AND nous_did = ? AND status = 'approved' LIMIT 1`,
            [gridName, nousDid],
        );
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
             WHERE target_grid = ? AND nous_did = ? AND status = 'approved' AND brain_key_x IS NOT NULL LIMIT 1`,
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
    async polisReview(p: { requestId: string; targetGrid?: string; decision: 'approve' | 'reject'; reason?: NousRejectReason; tick: number }): Promise<{ ok: true; residenceId?: string } | { ok: false; reason: 'not_found' | 'bad_state' }> {
        const conn = await this.pool.getConnection();
        let row: NousRegRow;
        const rejectReason: NousRejectReason = p.reason ?? 'charter_incompatible';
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
            if (r.status !== 'polis_pending') {
                await conn.rollback();
                return { ok: false, reason: 'bad_state' };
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
