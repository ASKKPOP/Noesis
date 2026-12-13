/**
 * Phase 53 Portal Grid Approval Workflow — request + reviewer-panel decision.
 *
 * Grid-side implementation of the Portal pipeline (same pattern as the Phase 54 human track).
 * v3.0 ships the workflow but instantiates no Grid (only Genesis exists). Approvals are
 * rate-limited to ≤2 per quarter.
 */
import { createHash } from 'node:crypto';
import type { Pool, PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import type { AuditChain } from '../audit/chain.js';
import { appendPortalGridCreationRequested } from '../audit/append-portal-grid-creation-requested.js';
import { appendPortalGridCreationApproved } from '../audit/append-portal-grid-creation-approved.js';
import { appendPortalGridCreationRejected } from '../audit/append-portal-grid-creation-rejected.js';
import { GRID_QUARTER_TICKS, GRID_QUARTER_APPROVAL_LIMIT, type GridRejectReason } from './grid-approval-types.js';

const sha256Hex = (s: string): string => createHash('sha256').update(s).digest('hex');

export interface GridRequestRow { request_id: string; proposed_name: string; requester_did: string; status: string; }

export type GridRequestResult =
    | { ok: true; requestId: string }
    | { ok: false; reason: 'duplicate'; requestId: string };

export type GridDecisionResult =
    | { ok: true }
    | { ok: false; reason: 'not_found' | 'bad_state' | 'quarter_limit' };

type Queryable = Pick<Pool, 'query'>;

function isDuplicateEntryError(err: unknown): boolean {
    if (typeof err !== 'object' || err === null) return false;
    const rec = err as { code?: unknown; errno?: unknown };
    return rec.code === 'ER_DUP_ENTRY' || rec.errno === 1062;
}

function getAffectedRows(result: unknown): number | undefined {
    if (typeof result !== 'object' || result === null || Array.isArray(result)) return undefined;
    const rows = (result as { affectedRows?: unknown }).affectedRows;
    return typeof rows === 'number' ? rows : undefined;
}

export class GridApprovalStore {
    constructor(private readonly pool: Pool, private readonly audit: AuditChain) {}

    /** File a Grid-creation request → portal.grid_creation_requested. Duplicate request_id is refused cleanly. */
    async request(p: { proposedName: string; requesterDid: string; foundingCapital: number; tick: number }): Promise<GridRequestResult> {
        const requestId = sha256Hex(`${p.requesterDid}|${p.proposedName}|${p.tick}`).slice(0, 32);
        try {
            const [res] = await this.pool.query<ResultSetHeader>(
                `INSERT IGNORE INTO grid_creation_requests (request_id, proposed_name, requester_did, status, founding_capital, filed_tick)
                 VALUES (?, ?, ?, 'pending_review', ?, ?)`,
                [requestId, p.proposedName, p.requesterDid, p.foundingCapital, p.tick],
            );
            if (getAffectedRows(res) === 0) {
                return { ok: false, reason: 'duplicate', requestId };
            }
        } catch (err) {
            if (isDuplicateEntryError(err)) {
                return { ok: false, reason: 'duplicate', requestId };
            }
            throw err;
        }
        appendPortalGridCreationRequested(this.audit, { proposed_name: p.proposedName, request_id: requestId, requester_did_hash: sha256Hex(p.requesterDid), tick: p.tick });
        return { ok: true, requestId };
    }

    private async getOn(db: Queryable, requestId: string, forUpdate: boolean): Promise<GridRequestRow | null> {
        const suffix = forUpdate ? ' FOR UPDATE' : '';
        const [rows] = await db.query<(GridRequestRow & RowDataPacket)[]>(
            `SELECT request_id, proposed_name, requester_did, status FROM grid_creation_requests WHERE request_id = ? LIMIT 1${suffix}`,
            [requestId],
        );
        return rows[0] ?? null;
    }

    async approvalsThisQuarter(tick: number): Promise<number> {
        return this.approvalsThisQuarterOn(this.pool, tick, false);
    }

    private async approvalsThisQuarterOn(db: Queryable, tick: number, forUpdate: boolean): Promise<number> {
        const suffix = forUpdate ? ' FOR UPDATE' : '';
        const [rows] = await db.query<({ n: number } & RowDataPacket)[]>(
            `SELECT COUNT(*) AS n FROM grid_creation_requests WHERE status = 'approved' AND decided_tick >= ?${suffix}`,
            [tick - GRID_QUARTER_TICKS],
        );
        return Number(rows[0]?.n ?? 0);
    }

    /** Reviewer-panel decision. Approve is rate-limited ≤2/quarter. Atomic via transaction; emits audit post-commit. */
    async decide(p: { requestId: string; reviewerDid: string; decision: 'approve' | 'reject'; reason?: GridRejectReason; tick: number }): Promise<GridDecisionResult> {
        const reason: GridRejectReason = p.reason ?? 'other';
        const runDecision = async (db: Queryable, forUpdate: boolean): Promise<GridDecisionResult> => {
            const r = await this.getOn(db, p.requestId, forUpdate);
            if (!r) return { ok: false, reason: 'not_found' };
            if (r.status !== 'pending_review') return { ok: false, reason: 'bad_state' };
            if (p.decision === 'approve') {
                if (await this.approvalsThisQuarterOn(db, p.tick, forUpdate) >= GRID_QUARTER_APPROVAL_LIMIT) {
                    return { ok: false, reason: 'quarter_limit' };
                }
                const [res] = await db.query<ResultSetHeader>(
                    `UPDATE grid_creation_requests SET status = 'approved', decided_tick = ? WHERE request_id = ? AND status = 'pending_review'`,
                    [p.tick, p.requestId],
                );
                if (getAffectedRows(res) === 0) return { ok: false, reason: 'bad_state' };
                return { ok: true };
            }
            const [res] = await db.query<ResultSetHeader>(
                `UPDATE grid_creation_requests SET status = 'rejected', reason = ?, decided_tick = ? WHERE request_id = ? AND status = 'pending_review'`,
                [reason, p.tick, p.requestId],
            );
            if (getAffectedRows(res) === 0) return { ok: false, reason: 'bad_state' };
            return { ok: true };
        };

        let result: GridDecisionResult;
        const poolWithConn = this.pool as { getConnection?: () => Promise<PoolConnection> };
        if (typeof poolWithConn.getConnection === 'function') {
            const conn = await poolWithConn.getConnection();
            try {
                await conn.beginTransaction();
                result = await runDecision(conn, true);
                if (result.ok) {
                    await conn.commit();
                } else {
                    await conn.rollback();
                }
            } catch (err) {
                try { await conn.rollback(); } catch { /* ignore rollback error */ }
                throw err;
            } finally {
                conn.release();
            }
        } else {
            result = await runDecision(this.pool, false);
        }

        if (!result.ok) return result;

        // Emit audit strictly post-commit (1:1 on committed transition, zero on refusal).
        if (p.decision === 'approve') {
            appendPortalGridCreationApproved(this.audit, { request_id: p.requestId, reviewer_did_hash: sha256Hex(p.reviewerDid), tick: p.tick });
        } else {
            appendPortalGridCreationRejected(this.audit, { reason, request_id: p.requestId, reviewer_did_hash: sha256Hex(p.reviewerDid), tick: p.tick });
        }
        return { ok: true };
    }
}
