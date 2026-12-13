/**
 * P-GRIDAPP-01..03 — Phase 53 Portal Grid Approval Workflow (Class A, correctness-critical).
 *
 *   - P-GRIDAPP-01: Rolling-quarter approval cap (<= 2 per GRID_QUARTER_TICKS), including under
 *     concurrent reviewer-panel decisions.
 *   - P-GRIDAPP-02: Terminal monotonicity & single decision (pending_review -> approved | rejected
 *     at most once; duplicate request_id refused cleanly without overwrite).
 *   - P-GRIDAPP-03: Strictly post-commit 1:1 audit correspondence (zero audit events on refusal or
 *     rollback) + Government-tier reviewer gate on HTTP decision route.
 *
 * Exercises the REAL:
 *   - GridApprovalStore (grid/src/portal-workflows/grid-approval-store.ts)
 *   - registerPortalGridApprovalRoutes (grid/src/api/routes/portal-grid-approval.ts)
 *   - AuditChain (grid/src/audit/chain.ts)
 *
 * Verified across 10 seeds (Class A, >= 1,000 sequences/cases per seed).
 */
import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import Fastify from 'fastify';
import type { Pool, PoolConnection } from 'mysql2/promise';
import { AuditChain } from '../../src/audit/chain.js';
import { GridApprovalStore } from '../../src/portal-workflows/grid-approval-store.js';
import {
    GRID_QUARTER_APPROVAL_LIMIT,
    GRID_QUARTER_TICKS,
    GRID_REJECT_REASONS,
    type GridRejectReason,
} from '../../src/portal-workflows/grid-approval-types.js';
import { registerPortalGridApprovalRoutes } from '../../src/api/routes/portal-grid-approval.js';
import type { GridServices } from '../../src/api/server.js';
import type { DIDContext } from '../../src/api/preHandlers/types.js';

const SEED = Number(process.env.FC_SEED ?? 20261213);
const SEQ_RUNS = Number(process.env.FC_SEQ_RUNS ?? 1_000);
const ROUTE_RUNS = Number(process.env.FC_ROUTE_RUNS ?? 1_000);

console.log(`[P-GRIDAPP-01..03] seed=${SEED} seqRuns=${SEQ_RUNS} routeRuns=${ROUTE_RUNS}`);

interface StoredGridRequest {
    request_id: string;
    proposed_name: string;
    requester_did: string;
    status: 'pending_review' | 'approved' | 'rejected';
    founding_capital: number;
    reason: GridRejectReason | null;
    filed_tick: number;
    decided_tick: number | null;
}

/**
 * Faithful in-memory transactional SQL interpreter for `grid_creation_requests`.
 * Models InnoDB `BEGIN` / `SELECT ... FOR UPDATE` / `COMMIT` / `ROLLBACK` serialization
 * via an async FIFO lock, plus optional async yields between SELECT and UPDATE to expose
 * TOCTOU concurrency races whenever a caller omits transactional locking.
 */
function makeTransactionalGridPool(opts: { yieldOnSelect?: boolean; failCommit?: boolean } = {}) {
    let committed = new Map<string, StoredGridRequest>();
    let locked = false;
    const waiters: Array<() => void> = [];

    const acquireLock = async (): Promise<void> => {
        if (!locked) {
            locked = true;
            return;
        }
        await new Promise<void>((resolve) => {
            waiters.push(resolve);
        });
    };

    const releaseLock = (): void => {
        const next = waiters.shift();
        if (next) {
            next();
        } else {
            locked = false;
        }
    };

    const cloneMap = (m: Map<string, StoredGridRequest>): Map<string, StoredGridRequest> => {
        const out = new Map<string, StoredGridRequest>();
        for (const [k, v] of m.entries()) {
            out.set(k, { ...v });
        }
        return out;
    };

    const execQuery = async (
        table: Map<string, StoredGridRequest>,
        sql: string,
        params: unknown[] = [],
    ): Promise<[unknown, unknown]> => {
        const norm = sql.replace(/\s+/g, ' ').trim();

        if (norm.startsWith('INSERT IGNORE INTO grid_creation_requests')) {
            const [request_id, proposed_name, requester_did, founding_capital, filed_tick] =
                params as [string, string, string, number, number];
            if (table.has(request_id)) {
                return [{ affectedRows: 0 }, {}];
            }
            table.set(request_id, {
                request_id,
                proposed_name,
                requester_did,
                status: 'pending_review',
                founding_capital,
                reason: null,
                filed_tick,
                decided_tick: null,
            });
            return [{ affectedRows: 1 }, {}];
        }

        if (norm.startsWith('INSERT INTO grid_creation_requests')) {
            const [request_id, proposed_name, requester_did, founding_capital, filed_tick] =
                params as [string, string, string, number, number];
            if (table.has(request_id)) {
                const err = new Error(`Duplicate entry '${request_id}'`) as Error & { code: string; errno: number };
                err.code = 'ER_DUP_ENTRY';
                err.errno = 1062;
                throw err;
            }
            table.set(request_id, {
                request_id,
                proposed_name,
                requester_did,
                status: 'pending_review',
                founding_capital,
                reason: null,
                filed_tick,
                decided_tick: null,
            });
            return [{ affectedRows: 1 }, {}];
        }

        if (norm.startsWith('SELECT request_id, proposed_name, requester_did, status FROM grid_creation_requests WHERE request_id = ?')) {
            const [id] = params as [string];
            const row = table.get(id);
            if (opts.yieldOnSelect) {
                await Promise.resolve();
                await new Promise<void>((resolve) => setImmediate(resolve));
            }
            return [row ? [{ ...row }] : [], {}];
        }

        if (norm.startsWith("SELECT COUNT(*) AS n FROM grid_creation_requests WHERE status = 'approved' AND decided_tick >= ?")) {
            const [cutoff] = params as [number];
            let n = 0;
            for (const row of table.values()) {
                if (row.status === 'approved' && row.decided_tick !== null && row.decided_tick >= cutoff) {
                    n += 1;
                }
            }
            if (opts.yieldOnSelect) {
                await Promise.resolve();
                await new Promise<void>((resolve) => setImmediate(resolve));
            }
            return [[{ n }], {}];
        }

        if (norm.startsWith("UPDATE grid_creation_requests SET status = 'approved', decided_tick = ? WHERE request_id = ?")) {
            const [tick, id] = params as [number, string];
            const row = table.get(id);
            const guarded = norm.includes("AND status = 'pending_review'");
            if (!row || (guarded && row.status !== 'pending_review')) {
                return [{ affectedRows: 0 }, {}];
            }
            row.status = 'approved';
            row.decided_tick = tick;
            return [{ affectedRows: 1 }, {}];
        }

        if (norm.startsWith("UPDATE grid_creation_requests SET status = 'rejected', reason = ?, decided_tick = ? WHERE request_id = ?")) {
            const [reason, tick, id] = params as [GridRejectReason, number, string];
            const row = table.get(id);
            const guarded = norm.includes("AND status = 'pending_review'");
            if (!row || (guarded && row.status !== 'pending_review')) {
                return [{ affectedRows: 0 }, {}];
            }
            row.status = 'rejected';
            row.reason = reason;
            row.decided_tick = tick;
            return [{ affectedRows: 1 }, {}];
        }

        throw new Error(`Unhandled SQL in GridApproval PBT pool: ${norm}`);
    };

    const getConnection = async (): Promise<PoolConnection> => {
        let inTx = false;
        let working: Map<string, StoredGridRequest> | null = null;

        const conn = {
            beginTransaction: async (): Promise<void> => {
                await acquireLock();
                inTx = true;
                working = cloneMap(committed);
            },
            query: async (sql: string, params: unknown[] = []): Promise<[unknown, unknown]> => {
                const target = inTx && working ? working : committed;
                return execQuery(target, sql, params);
            },
            commit: async (): Promise<void> => {
                if (!inTx || !working) return;
                if (opts.failCommit) {
                    throw new Error('simulated_commit_failure');
                }
                committed = working;
                working = null;
                inTx = false;
                releaseLock();
            },
            rollback: async (): Promise<void> => {
                if (!inTx) return;
                working = null;
                inTx = false;
                releaseLock();
            },
            release: (): void => {
                if (inTx) {
                    working = null;
                    inTx = false;
                    releaseLock();
                }
            },
        };
        return conn as unknown as PoolConnection;
    };

    const pool = {
        query: async (sql: string, params: unknown[] = []): Promise<[unknown, unknown]> =>
            execQuery(committed, sql, params),
        getConnection,
    } as unknown as Pool;

    return {
        pool,
        getRows: (): Map<string, StoredGridRequest> => committed,
    };
}

const REQUESTERS = [
    'did:noesis:nous:founder-a',
    'did:noesis:nous:founder-b',
    'did:noesis:nous:founder-c',
] as const;

const GRID_NAMES = ['Commerce', 'Atelier', 'Commons', 'Harbor'] as const;

const REVIEWERS = [
    'did:gov:noesis:panel-1',
    'did:gov:noesis:panel-2',
] as const;

type Action =
    | { kind: 'file'; requesterIdx: number; nameIdx: number; capital: number }
    | { kind: 'decide'; targetIdx: number; reviewerIdx: number; decision: 'approve' | 'reject'; reason: GridRejectReason }
    | { kind: 'concurrent_approve'; idxA: number; idxB: number }
    | { kind: 'concurrent_mixed'; targetIdx: number; reason: GridRejectReason }
    | { kind: 'advance_tick'; delta: number };

const actionArb: fc.Arbitrary<Action> = fc.oneof(
    {
        weight: 4,
        arbitrary: fc.record({
            kind: fc.constant('file' as const),
            requesterIdx: fc.integer({ min: 0, max: REQUESTERS.length - 1 }),
            nameIdx: fc.integer({ min: 0, max: GRID_NAMES.length - 1 }),
            capital: fc.integer({ min: 0, max: 1_000_000 }),
        }),
    },
    {
        weight: 4,
        arbitrary: fc.record({
            kind: fc.constant('decide' as const),
            targetIdx: fc.integer({ min: 0, max: 5 }),
            reviewerIdx: fc.integer({ min: 0, max: REVIEWERS.length - 1 }),
            decision: fc.constantFrom('approve' as const, 'reject' as const),
            reason: fc.constantFrom(...GRID_REJECT_REASONS),
        }),
    },
    {
        weight: 3,
        arbitrary: fc.record({
            kind: fc.constant('concurrent_approve' as const),
            idxA: fc.integer({ min: 0, max: 4 }),
            idxB: fc.integer({ min: 0, max: 4 }),
        }),
    },
    {
        weight: 2,
        arbitrary: fc.record({
            kind: fc.constant('concurrent_mixed' as const),
            targetIdx: fc.integer({ min: 0, max: 4 }),
            reason: fc.constantFrom(...GRID_REJECT_REASONS),
        }),
    },
    {
        weight: 2,
        arbitrary: fc.record({
            kind: fc.constant('advance_tick' as const),
            delta: fc.oneof(
                fc.integer({ min: 0, max: 10_000 }),
                fc.integer({ min: GRID_QUARTER_TICKS + 1, max: GRID_QUARTER_TICKS + 50_000 }),
            ),
        }),
    },
);

describe('P-GRIDAPP-01..03 — Portal Grid Approval Workflow (Class A)', () => {
    it(`stateful & concurrent sequences preserve quarter cap, terminal immutability, and 1:1 audit (${SEQ_RUNS} sequences)`, async () => {
        await fc.assert(
            fc.asyncProperty(
                fc.integer({ min: 0, max: 500_000 }),
                fc.array(actionArb, { minLength: 4, maxLength: 14 }),
                async (initialTick, actions) => {
                    const { pool, getRows } = makeTransactionalGridPool({ yieldOnSelect: true });
                    const audit = new AuditChain();
                    const store = new GridApprovalStore(pool, audit);
                    let tick = initialTick;
                    const knownIds: string[] = [];
                    const terminalSnapshot = new Map<string, { status: 'approved' | 'rejected'; decided_tick: number; reason: GridRejectReason | null }>();

                    const pickId = (idx: number): string => {
                        if (knownIds.length === 0 || idx >= knownIds.length) {
                            return `missing-${idx}`;
                        }
                        return knownIds[idx];
                    };

                    for (const act of actions) {
                        if (act.kind === 'advance_tick') {
                            tick += act.delta;
                        } else if (act.kind === 'file') {
                            const requesterDid = REQUESTERS[act.requesterIdx];
                            const proposedName = GRID_NAMES[act.nameIdx];
                            const hadBefore = getRows().size;
                            const res = await store.request({
                                proposedName,
                                requesterDid,
                                foundingCapital: act.capital,
                                tick,
                            });
                            if (res.ok) {
                                expect(getRows().size).toBe(hadBefore + 1);
                                if (!knownIds.includes(res.requestId)) knownIds.push(res.requestId);
                            } else {
                                expect(res.reason).toBe('duplicate');
                                expect(getRows().size).toBe(hadBefore);
                            }
                        } else if (act.kind === 'decide') {
                            const requestId = pickId(act.targetIdx);
                            const reviewerDid = REVIEWERS[act.reviewerIdx];
                            const res = await store.decide({
                                requestId,
                                reviewerDid,
                                decision: act.decision,
                                reason: act.reason,
                                tick,
                            });
                            if (terminalSnapshot.has(requestId)) {
                                expect(res).toEqual({ ok: false, reason: 'bad_state' });
                            }
                        } else if (act.kind === 'concurrent_approve') {
                            const idA = pickId(act.idxA);
                            const idB = pickId(act.idxB);
                            await Promise.all([
                                store.decide({ requestId: idA, reviewerDid: REVIEWERS[0], decision: 'approve', tick }),
                                store.decide({ requestId: idB, reviewerDid: REVIEWERS[1], decision: 'approve', tick }),
                            ]);
                        } else if (act.kind === 'concurrent_mixed') {
                            const id = pickId(act.targetIdx);
                            const [rA, rB] = await Promise.all([
                                store.decide({ requestId: id, reviewerDid: REVIEWERS[0], decision: 'approve', tick }),
                                store.decide({ requestId: id, reviewerDid: REVIEWERS[1], decision: 'reject', reason: act.reason, tick }),
                            ]);
                            // At most one of the two concurrent decisions on the same request may succeed.
                            expect(Number(rA.ok) + Number(rB.ok)).toBeLessThanOrEqual(1);
                        }

                        // Check P-GRIDAPP-01: rolling-quarter approval cap <= 2.
                        const rows = getRows();
                        const cutoff = tick - GRID_QUARTER_TICKS;
                        let quarterApprovals = 0;
                        let totalApproved = 0;
                        let totalRejected = 0;
                        for (const row of rows.values()) {
                            if (row.status === 'approved') {
                                totalApproved += 1;
                                if (row.decided_tick !== null && row.decided_tick >= cutoff) {
                                    quarterApprovals += 1;
                                }
                            } else if (row.status === 'rejected') {
                                totalRejected += 1;
                            }

                            // Check P-GRIDAPP-02: terminal immutability.
                            const prev = terminalSnapshot.get(row.request_id);
                            if (prev) {
                                expect(row.status).toBe(prev.status);
                                expect(row.decided_tick).toBe(prev.decided_tick);
                                expect(row.reason).toBe(prev.reason);
                            } else if (row.status === 'approved' || row.status === 'rejected') {
                                expect(row.decided_tick).not.toBeNull();
                                terminalSnapshot.set(row.request_id, {
                                    status: row.status,
                                    decided_tick: row.decided_tick ?? -1,
                                    reason: row.reason,
                                });
                            }
                        }
                        expect(quarterApprovals).toBeLessThanOrEqual(GRID_QUARTER_APPROVAL_LIMIT);
                        expect(await store.approvalsThisQuarter(tick)).toBe(quarterApprovals);

                        // Check P-GRIDAPP-03: 1:1 post-commit audit correspondence + hash chain integrity.
                        expect(audit.query({ eventType: 'portal.grid_creation_requested' })).toHaveLength(rows.size);
                        expect(audit.query({ eventType: 'portal.grid_creation_approved' })).toHaveLength(totalApproved);
                        expect(audit.query({ eventType: 'portal.grid_creation_rejected' })).toHaveLength(totalRejected);
                        expect(audit.verify().valid).toBe(true);
                    }
                },
            ),
            { seed: SEED, numRuns: SEQ_RUNS },
        );
    }, 30_000);

    it(`HTTP route enforces government reviewer gate, 409 duplicate, and 429 quarter limit (${ROUTE_RUNS} cases)`, async () => {
        const { pool, getRows } = makeTransactionalGridPool();
        const audit = new AuditChain();
        let currentTick = 100;
        let activeCtx: DIDContext | undefined = undefined;
        const app = Fastify({ logger: false });
        app.addHook('onRequest', async (req) => {
            req.didContext = activeCtx;
        });
        const services = {
            gridName: 'genesis',
            currentTick: () => currentTick,
            pool,
            audit,
        } as unknown as GridServices;
        registerPortalGridApprovalRoutes(app, services);

        try {
            await fc.assert(
                fc.asyncProperty(
                    fc.constantFrom<'none' | 'civic' | 'gov'>('none', 'civic', 'gov'),
                    fc.constantFrom<'approve' | 'reject'>('approve', 'reject'),
                    fc.constantFrom(...GRID_REJECT_REASONS),
                    fc.integer({ min: 0, max: 3 }),
                    async (role, decision, reason, nameIdx) => {
                        // Reset state per case via fresh tick jump so each case is independent.
                        currentTick += GRID_QUARTER_TICKS + 10;
                        const name = GRID_NAMES[nameIdx];
                        const reqCountBefore = audit.query({ eventType: 'portal.grid_creation_requested' }).length;

                        // File as civic member -> 201.
                        activeCtx = { did: REQUESTERS[0], tier: 'civic_member' };
                        const fileRes = await app.inject({
                            method: 'POST',
                            url: '/portal/api/v1/grid/request',
                            payload: { proposed_name: name, founding_capital: 1000 },
                        });
                        expect(fileRes.statusCode).toBe(201);
                        const requestId = (fileRes.json() as { request_id: string }).request_id;
                        expect(audit.query({ eventType: 'portal.grid_creation_requested' })).toHaveLength(reqCountBefore + 1);

                        // Duplicate filing at the same tick -> 409, zero extra audit event.
                        const dupRes = await app.inject({
                            method: 'POST',
                            url: '/portal/api/v1/grid/request',
                            payload: { proposed_name: name, founding_capital: 9999 },
                        });
                        expect(dupRes.statusCode).toBe(409);
                        expect((dupRes.json() as { error: string }).error).toBe('duplicate');
                        expect(audit.query({ eventType: 'portal.grid_creation_requested' })).toHaveLength(reqCountBefore + 1);

                        // Attempt decision under generated role.
                        activeCtx =
                            role === 'none'
                                ? undefined
                                : role === 'civic'
                                    ? { did: REQUESTERS[1], tier: 'civic_member' }
                                    : { did: REVIEWERS[0], tier: 'government' };
                        const appBefore = audit.query({ eventType: 'portal.grid_creation_approved' }).length;
                        const rejBefore = audit.query({ eventType: 'portal.grid_creation_rejected' }).length;

                        const decRes = await app.inject({
                            method: 'POST',
                            url: `/portal/api/v1/grid/${requestId}/decision`,
                            payload: { decision, reason },
                        });

                        if (role !== 'gov') {
                            expect(decRes.statusCode).toBe(403);
                            expect(getRows().get(requestId)?.status).toBe('pending_review');
                            expect(audit.query({ eventType: 'portal.grid_creation_approved' })).toHaveLength(appBefore);
                            expect(audit.query({ eventType: 'portal.grid_creation_rejected' })).toHaveLength(rejBefore);
                        } else {
                            expect(decRes.statusCode).toBe(201);
                            const expectedStatus = decision === 'approve' ? 'approved' : 'rejected';
                            expect(getRows().get(requestId)?.status).toBe(expectedStatus);
                            expect(audit.query({ eventType: 'portal.grid_creation_approved' })).toHaveLength(
                                appBefore + (decision === 'approve' ? 1 : 0),
                            );
                            expect(audit.query({ eventType: 'portal.grid_creation_rejected' })).toHaveLength(
                                rejBefore + (decision === 'reject' ? 1 : 0),
                            );

                            // Second decision on the same terminal request -> 409 bad_state, zero extra audit.
                            const reDec = await app.inject({
                                method: 'POST',
                                url: `/portal/api/v1/grid/${requestId}/decision`,
                                payload: { decision: decision === 'approve' ? 'reject' : 'approve', reason },
                            });
                            expect(reDec.statusCode).toBe(409);
                            expect((reDec.json() as { error: string }).error).toBe('bad_state');
                            expect(getRows().get(requestId)?.status).toBe(expectedStatus);
                        }
                    },
                ),
                { seed: SEED + 1, numRuns: ROUTE_RUNS },
            );
        } finally {
            await app.close();
        }
    }, 30_000);

    it('regression: concurrent approvals cannot exceed GRID_QUARTER_APPROVAL_LIMIT (2/quarter TOCTOU)', async () => {
        const { pool, getRows } = makeTransactionalGridPool({ yieldOnSelect: true });
        const audit = new AuditChain();
        const store = new GridApprovalStore(pool, audit);

        const r1 = await store.request({ proposedName: 'GridOne', requesterDid: REQUESTERS[0], foundingCapital: 1000, tick: 10 });
        const r2 = await store.request({ proposedName: 'GridTwo', requesterDid: REQUESTERS[1], foundingCapital: 1000, tick: 11 });
        const r3 = await store.request({ proposedName: 'GridThree', requesterDid: REQUESTERS[2], foundingCapital: 1000, tick: 12 });
        expect(r1.ok && r2.ok && r3.ok).toBe(true);

        // First approval commits cleanly (1/2 used).
        const d1 = await store.decide({ requestId: r1.requestId, reviewerDid: REVIEWERS[0], decision: 'approve', tick: 20 });
        expect(d1).toEqual({ ok: true });

        // Two concurrent approvals race for the final slot in the quarter.
        const [d2, d3] = await Promise.all([
            store.decide({ requestId: r2.requestId, reviewerDid: REVIEWERS[0], decision: 'approve', tick: 21 }),
            store.decide({ requestId: r3.requestId, reviewerDid: REVIEWERS[1], decision: 'approve', tick: 21 }),
        ]);

        const okCount = Number(d2.ok) + Number(d3.ok);
        expect(okCount).toBe(1);
        const refused = d2.ok ? d3 : d2;
        expect(refused).toEqual({ ok: false, reason: 'quarter_limit' });

        expect(await store.approvalsThisQuarter(21)).toBe(GRID_QUARTER_APPROVAL_LIMIT);
        expect(audit.query({ eventType: 'portal.grid_creation_approved' })).toHaveLength(GRID_QUARTER_APPROVAL_LIMIT);

        // After a full rolling quarter elapses, the remaining pending request can be approved.
        const remainingId = d2.ok ? r3.requestId : r2.requestId;
        const dLater = await store.decide({
            requestId: remainingId,
            reviewerDid: REVIEWERS[0],
            decision: 'approve',
            tick: 21 + GRID_QUARTER_TICKS + 1,
        });
        expect(dLater).toEqual({ ok: true });
        expect(getRows().get(remainingId)?.status).toBe('approved');
        expect(audit.query({ eventType: 'portal.grid_creation_approved' })).toHaveLength(3);
    });

    it('regression: concurrent decisions on the same request decide at most once (double-decision TOCTOU)', async () => {
        const { pool } = makeTransactionalGridPool({ yieldOnSelect: true });
        const audit = new AuditChain();
        const store = new GridApprovalStore(pool, audit);

        const req = await store.request({ proposedName: 'Singleton', requesterDid: REQUESTERS[0], foundingCapital: 500, tick: 10 });
        expect(req.ok).toBe(true);

        const results = await Promise.all([
            store.decide({ requestId: req.requestId, reviewerDid: REVIEWERS[0], decision: 'approve', tick: 20 }),
            store.decide({ requestId: req.requestId, reviewerDid: REVIEWERS[1], decision: 'reject', reason: 'panel_declined', tick: 20 }),
            store.decide({ requestId: req.requestId, reviewerDid: REVIEWERS[0], decision: 'approve', tick: 20 }),
        ]);

        const successes = results.filter((r) => r.ok);
        const refusals = results.filter((r) => !r.ok);
        expect(successes).toHaveLength(1);
        expect(refusals).toHaveLength(2);
        for (const r of refusals) {
            expect(r).toEqual({ ok: false, reason: 'bad_state' });
        }

        const totalDecisionAudits =
            audit.query({ eventType: 'portal.grid_creation_approved' }).length +
            audit.query({ eventType: 'portal.grid_creation_rejected' }).length;
        expect(totalDecisionAudits).toBe(1);
    });

    it('regression: commit failure emits zero audit events (post-commit guarantee)', async () => {
        const { pool, getRows } = makeTransactionalGridPool({ failCommit: true });
        const audit = new AuditChain();
        const store = new GridApprovalStore(pool, audit);

        const req = await store.request({ proposedName: 'RollbackGrid', requesterDid: REQUESTERS[0], foundingCapital: 500, tick: 10 });
        expect(req.ok).toBe(true);

        await expect(
            store.decide({ requestId: req.requestId, reviewerDid: REVIEWERS[0], decision: 'approve', tick: 20 }),
        ).rejects.toThrow('simulated_commit_failure');

        expect(getRows().get(req.requestId)?.status).toBe('pending_review');
        expect(audit.query({ eventType: 'portal.grid_creation_approved' })).toHaveLength(0);
    });
});
