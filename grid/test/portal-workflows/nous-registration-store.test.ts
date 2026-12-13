/**
 * Phase 54 Portal Nous Approval (NOUS track) — NousRegistrationStore.
 * request → pre-screen (forward/reject) → Polis review (approve+residence / reject).
 */
import { describe, it, expect, vi } from 'vitest';
import type { Pool, PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { NousRegistrationConflictError, NousRegistrationStore } from '../../src/portal-workflows/nous-registration-store.js';
import { AuditChain } from '../../src/audit/chain.js';

function pool(rows: unknown[] = [], affectedRows = 1): Pool {
    const query = vi.fn(async (sql: string) => {
        if (/^\s*UPDATE\b/i.test(sql)) {
            return [{ affectedRows } as ResultSetHeader, {}];
        }
        return [rows as RowDataPacket[], {}];
    });
    const conn = {
        query,
        beginTransaction: vi.fn().mockResolvedValue(undefined),
        commit: vi.fn().mockResolvedValue(undefined),
        rollback: vi.fn().mockResolvedValue(undefined),
        release: vi.fn(),
    } as unknown as PoolConnection;
    return { query, getConnection: vi.fn().mockResolvedValue(conn) } as unknown as Pool;
}
const OPERATOR = 'did:noesis:human:op';
const NOUS = 'did:civic:noesis:nous:sophia';
const RID = '0a1b2c3d-4e5f-6071-8293-a4b5c6d7e8f9'; // UUID format (polis.registration_pending requires it)
const requested = (status = 'requested') => [{ request_id: RID, nous_type: 'A', registrant_did: OPERATOR, nous_did: NOUS, target_grid: 'genesis', status }];

describe('NousRegistrationStore.request', () => {
    it('files a request + emits nous.registration_requested (hashed registrant, UUID id)', async () => {
        const p = pool(); const audit = new AuditChain();
        const r = await new NousRegistrationStore(p, audit).request({ type: 'A', registrantDid: OPERATOR, nousDid: NOUS, targetGrid: 'genesis', tick: 5 });
        expect(r.requestId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
        const ev = audit.query({ eventType: 'nous.registration_requested' });
        expect(ev).toHaveLength(1);
        expect((ev[0].payload as Record<string, unknown>).type).toBe('A');
        expect(JSON.stringify(ev[0].payload)).not.toContain(OPERATOR);
    });
});

describe('NousRegistrationStore.preScreen', () => {
    it('pass → forwards to Polis (polis.registration_pending)', async () => {
        const audit = new AuditChain();
        const r = await new NousRegistrationStore(pool(requested()), audit).preScreen({ requestId: RID, pass: true, tick: 6 });
        expect(r).toEqual({ ok: true, forwarded: true });
        expect(audit.query({ eventType: 'polis.registration_pending' })).toHaveLength(1);
    });
    it('fail → nous.registration_rejected with a closed-enum reason', async () => {
        const audit = new AuditChain();
        const r = await new NousRegistrationStore(pool(requested()), audit).preScreen({ requestId: RID, pass: false, reason: 'prescreen_sybil', tick: 6 });
        expect(r).toEqual({ ok: true, forwarded: false });
        const ev = audit.query({ eventType: 'nous.registration_rejected' });
        expect((ev[0].payload as Record<string, unknown>).reason_code).toBe('prescreen_sybil');
    });
});

describe('NousRegistrationStore.polisReview', () => {
    it('approve → nous.registration_approved + zoning.residence_assigned', async () => {
        const audit = new AuditChain();
        const r = await new NousRegistrationStore(pool(requested('polis_pending')), audit).polisReview({ requestId: RID, decision: 'approve', tick: 7 });
        expect(r.ok).toBe(true);
        if (r.ok) expect(r.residenceId).toMatch(/^res-/);
        expect(audit.query({ eventType: 'nous.registration_approved' })).toHaveLength(1);
        expect(audit.query({ eventType: 'zoning.residence_assigned' })).toHaveLength(1);
    });
    it('reject → nous.registration_rejected', async () => {
        const audit = new AuditChain();
        const r = await new NousRegistrationStore(pool(requested('polis_pending')), audit).polisReview({ requestId: RID, decision: 'reject', reason: 'charter_incompatible', tick: 7 });
        expect(r.ok).toBe(true);
        expect(audit.query({ eventType: 'nous.registration_rejected' })).toHaveLength(1);
    });
    it('bad_state when not polis_pending', async () => {
        const r = await new NousRegistrationStore(pool(requested('requested')), new AuditChain()).polisReview({ requestId: RID, decision: 'approve', tick: 7 });
        expect(r).toEqual({ ok: false, reason: 'bad_state' });
    });
});

describe('NousRegistrationStore — TOCTOU, affectedRows guard, and target_grid scope', () => {
    it('throws NousRegistrationConflictError and rolls back when preScreen UPDATE affects 0 rows', async () => {
        const audit = new AuditChain();
        const p = pool(requested('requested'), 0);
        await expect(
            new NousRegistrationStore(p, audit).preScreen({ requestId: RID, targetGrid: 'genesis', pass: true, tick: 6 }),
        ).rejects.toBeInstanceOf(NousRegistrationConflictError);
        expect(audit.query({})).toHaveLength(0);
    });

    it('throws NousRegistrationConflictError and rolls back when polisReview UPDATE affects 0 rows', async () => {
        const audit = new AuditChain();
        const p = pool(requested('polis_pending'), 0);
        await expect(
            new NousRegistrationStore(p, audit).polisReview({ requestId: RID, targetGrid: 'genesis', decision: 'approve', tick: 7 }),
        ).rejects.toBeInstanceOf(NousRegistrationConflictError);
        expect(audit.query({})).toHaveLength(0);
    });

    it('scopes get, preScreen, and polisReview by targetGrid so Grid B cannot read or mutate Grid A filings', async () => {
        const rows = new Map<string, { request_id: string; nous_type: string; registrant_did: string; nous_did: string; target_grid: string; status: string; reason_code: string | null }>([
            [RID, { request_id: RID, nous_type: 'A', registrant_did: OPERATOR, nous_did: NOUS, target_grid: 'genesis', status: 'requested', reason_code: null }],
        ]);
        const runQuery = async (sql: string, params: unknown[] = []): Promise<[unknown, unknown]> => {
            const norm = sql.replace(/\s+/g, ' ').trim();
            if (norm.startsWith('SELECT') && norm.includes('WHERE request_id = ? AND target_grid = ?')) {
                const [id, g] = params as [string, string];
                const r = rows.get(id);
                return [r && r.target_grid === g ? [{ ...r }] : [], {}];
            }
            if (norm.startsWith("UPDATE nous_registrations SET status = 'polis_pending'")) {
                const [id, g] = params as [string, string];
                const r = rows.get(id);
                if (r && r.target_grid === g && r.status === 'requested') {
                    r.status = 'polis_pending';
                    return [{ affectedRows: 1 }, {}];
                }
                return [{ affectedRows: 0 }, {}];
            }
            if (norm.startsWith("UPDATE nous_registrations SET status = 'approved'")) {
                const [id, g] = params as [string, string];
                const r = rows.get(id);
                if (r && r.target_grid === g && r.status === 'polis_pending') {
                    r.status = 'approved';
                    return [{ affectedRows: 1 }, {}];
                }
                return [{ affectedRows: 0 }, {}];
            }
            if (norm.startsWith('INSERT INTO residence_assignments')) return [[], {}];
            throw new Error(`Unexpected SQL: ${norm}`);
        };
        const conn = {
            query: vi.fn(runQuery),
            beginTransaction: vi.fn().mockResolvedValue(undefined),
            commit: vi.fn().mockResolvedValue(undefined),
            rollback: vi.fn().mockResolvedValue(undefined),
            release: vi.fn(),
        } as unknown as PoolConnection;
        const p = { query: vi.fn(runQuery), getConnection: vi.fn().mockResolvedValue(conn) } as unknown as Pool;
        const audit = new AuditChain();
        const store = new NousRegistrationStore(p, audit);

        expect(await store.get(RID, 'commerce')).toBeNull();
        expect(await store.preScreen({ requestId: RID, targetGrid: 'commerce', pass: true, tick: 6 })).toEqual({ ok: false, reason: 'not_found' });
        expect(rows.get(RID)?.status).toBe('requested');

        expect(await store.preScreen({ requestId: RID, targetGrid: 'genesis', pass: true, tick: 6 })).toEqual({ ok: true, forwarded: true });
        expect(await store.polisReview({ requestId: RID, targetGrid: 'commerce', decision: 'approve', tick: 7 })).toEqual({ ok: false, reason: 'not_found' });
        expect(rows.get(RID)?.status).toBe('polis_pending');

        const approved = await store.polisReview({ requestId: RID, targetGrid: 'genesis', decision: 'approve', tick: 7 });
        expect(approved.ok).toBe(true);
        expect(rows.get(RID)?.status).toBe('approved');
    });

    it('interleaved concurrent polisReview(approve) vs polisReview(reject) yields exactly one winner and immutable terminal state', async () => {
        const row = { request_id: RID, nous_type: 'A', registrant_did: OPERATOR, nous_did: NOUS, target_grid: 'genesis', status: 'polis_pending', reason_code: null as string | null };
        // Simulate two connections reading BEFORE either updates (worst-case TOCTOU without row lock serialization)
        let selectCount = 0;
        let releaseSecondSelect!: () => void;
        const bothSelected = new Promise<void>((res) => { releaseSecondSelect = res; });

        const makeConn = (): PoolConnection => ({
            query: vi.fn(async (sql: string, params: unknown[] = []) => {
                const norm = sql.replace(/\s+/g, ' ').trim();
                if (norm.startsWith('SELECT')) {
                    const snapshot = { ...row };
                    selectCount += 1;
                    if (selectCount === 2) releaseSecondSelect();
                    else await bothSelected;
                    return [[snapshot], {}];
                }
                if (norm.startsWith("UPDATE nous_registrations SET status = 'approved'")) {
                    const [id, g] = params as [string, string];
                    if (row.request_id === id && row.target_grid === g && row.status === 'polis_pending') {
                        row.status = 'approved';
                        return [{ affectedRows: 1 }, {}];
                    }
                    return [{ affectedRows: 0 }, {}];
                }
                if (norm.startsWith("UPDATE nous_registrations SET status = 'rejected'")) {
                    const [reason, id, g] = params as [string, string, string];
                    if (row.request_id === id && row.target_grid === g && row.status === 'polis_pending') {
                        row.status = 'rejected';
                        row.reason_code = reason;
                        return [{ affectedRows: 1 }, {}];
                    }
                    return [{ affectedRows: 0 }, {}];
                }
                return [[], {}];
            }),
            beginTransaction: vi.fn().mockResolvedValue(undefined),
            commit: vi.fn().mockResolvedValue(undefined),
            rollback: vi.fn().mockResolvedValue(undefined),
            release: vi.fn(),
        } as unknown as PoolConnection);

        const p = {
            query: vi.fn().mockResolvedValue([[], {}]),
            getConnection: vi.fn(async () => makeConn()),
        } as unknown as Pool;
        const audit = new AuditChain();
        const store = new NousRegistrationStore(p, audit);

        const [r1, r2] = await Promise.allSettled([
            store.polisReview({ requestId: RID, targetGrid: 'genesis', decision: 'approve', tick: 7 }),
            store.polisReview({ requestId: RID, targetGrid: 'genesis', decision: 'reject', reason: 'charter_incompatible', tick: 7 }),
        ]);

        const fulfilled = [r1, r2].filter((r) => r.status === 'fulfilled');
        const rejected = [r1, r2].filter((r) => r.status === 'rejected');
        expect(fulfilled).toHaveLength(1);
        expect(rejected).toHaveLength(1);
        expect((rejected[0] as PromiseRejectedResult).reason).toBeInstanceOf(NousRegistrationConflictError);
        expect(['approved', 'rejected']).toContain(row.status);
        const approvedEvents = audit.query({ eventType: 'nous.registration_approved' }).length;
        const rejectedEvents = audit.query({ eventType: 'nous.registration_rejected' }).length;
        expect(approvedEvents + rejectedEvents).toBe(1);
        expect(row.status === 'approved' ? approvedEvents : rejectedEvents).toBe(1);
    });
});
