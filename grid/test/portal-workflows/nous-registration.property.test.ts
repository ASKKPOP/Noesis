/**
 * P-REGFLOW-04, P-REGFLOW-05, P-REGFLOW-06, P-REGFLOW-07 — Transactional
 * terminal-state immutability, valid transitions, cross-grid target_grid
 * isolation, and concurrent-review single-winner guarantees for the REAL
 * NousRegistrationStore (grid/src/portal-workflows/nous-registration-store.ts).
 *
 * Class A correctness-critical verification:
 *   - 1,000 stateful model-based sequences per seed
 *   - 1,000 concurrent TOCTOU interleaving races per seed
 *   - Run across 10 seeds (20261213..20261222) via FC_SEED
 */
import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import type { Pool, PoolConnection, ResultSetHeader } from 'mysql2/promise';
import { AuditChain } from '../../src/audit/chain.js';
import {
    NousRegistrationConflictError,
    NousRegistrationStore,
    type NousRegStatus,
} from '../../src/portal-workflows/nous-registration-store.js';
import type { NousRejectReason } from '../../src/portal-workflows/nous-registration-types.js';

const SEED = Number(process.env['FC_SEED'] ?? 20261213);
const NUM_RUNS = Number(process.env['FC_RUNS'] ?? 1_000);

console.log(`[P-REGFLOW-04..07] seed=${SEED} numRuns=${NUM_RUNS}`);

const GRIDS = ['genesis', 'commerce'] as const;
type GridId = (typeof GRIDS)[number];

interface StoredRow {
    request_id: string;
    nous_type: string;
    registrant_did: string;
    nous_did: string;
    target_grid: GridId;
    brain_key_x: string | null;
    brain_pq_kid: string | null;
    status: NousRegStatus;
    reason_code: string | null;
    filed_tick: number;
}

interface SqlMockResult {
    pool: Pool;
    rows: Map<string, StoredRow>;
    residences: Map<string, string>;
}

/** Faithful in-memory transactional SQL pool with optional barrier for worst-case TOCTOU interleaving. */
function makeSqlPool(barrierCount = 0): SqlMockResult {
    const rows = new Map<string, StoredRow>();
    const residences = new Map<string, string>();
    let selectBarrierArrivals = 0;
    let releaseBarrier: (() => void) | undefined;
    const barrierPromise = new Promise<void>((resolve) => {
        releaseBarrier = resolve;
    });

    const executeQuery = async (sql: string, params: readonly unknown[] = []): Promise<[unknown, unknown]> => {
        const norm = sql.replace(/\s+/g, ' ').trim();

        if (norm.startsWith('INSERT INTO nous_registrations')) {
            const [request_id, nous_type, registrant_did, nous_did, target_grid, brain_key_x, brain_pq_kid, filed_tick] =
                params as [string, string, string, string, GridId, string | null, string | null, number];
            if (rows.has(request_id)) {
                const err = new Error('Duplicate entry') as Error & { code: string };
                err.code = 'ER_DUP_ENTRY';
                throw err;
            }
            rows.set(request_id, {
                request_id,
                nous_type,
                registrant_did,
                nous_did,
                target_grid,
                brain_key_x,
                brain_pq_kid,
                status: 'requested',
                reason_code: null,
                filed_tick,
            });
            return [[], {}];
        }

        if (norm.startsWith('SELECT request_id, nous_type, registrant_did, nous_did, target_grid, status FROM nous_registrations WHERE request_id = ? AND target_grid = ?')) {
            const [id, grid] = params as [string, GridId];
            const found = rows.get(id);
            const snapshot = found && found.target_grid === grid ? [{ ...found }] : [];
            if (barrierCount > 1 && norm.includes('FOR UPDATE')) {
                selectBarrierArrivals += 1;
                if (selectBarrierArrivals >= barrierCount) {
                    releaseBarrier?.();
                } else {
                    await barrierPromise;
                }
            }
            return [snapshot, {}];
        }

        if (norm.startsWith('SELECT request_id, nous_type, registrant_did, nous_did, target_grid, status FROM nous_registrations WHERE request_id = ?')) {
            const [id] = params as [string];
            const found = rows.get(id);
            return [found ? [{ ...found }] : [], {}];
        }

        if (norm.startsWith("UPDATE nous_registrations SET status = 'polis_pending' WHERE request_id = ? AND target_grid = ? AND status = 'requested'")) {
            const [id, grid] = params as [string, GridId];
            const r = rows.get(id);
            if (r && r.target_grid === grid && r.status === 'requested') {
                r.status = 'polis_pending';
                return [{ affectedRows: 1 } as ResultSetHeader, {}];
            }
            return [{ affectedRows: 0 } as ResultSetHeader, {}];
        }

        if (norm.startsWith("UPDATE nous_registrations SET status = 'approved' WHERE request_id = ? AND target_grid = ? AND status = 'polis_pending'")) {
            const [id, grid] = params as [string, GridId];
            const r = rows.get(id);
            if (r && r.target_grid === grid && r.status === 'polis_pending') {
                r.status = 'approved';
                return [{ affectedRows: 1 } as ResultSetHeader, {}];
            }
            return [{ affectedRows: 0 } as ResultSetHeader, {}];
        }

        if (norm.startsWith("UPDATE nous_registrations SET status = 'rejected', reason_code = ? WHERE request_id = ? AND target_grid = ? AND status = 'requested'")) {
            const [reason, id, grid] = params as [string, string, GridId];
            const r = rows.get(id);
            if (r && r.target_grid === grid && r.status === 'requested') {
                r.status = 'rejected';
                r.reason_code = reason;
                return [{ affectedRows: 1 } as ResultSetHeader, {}];
            }
            return [{ affectedRows: 0 } as ResultSetHeader, {}];
        }

        if (norm.startsWith("UPDATE nous_registrations SET status = 'rejected', reason_code = ? WHERE request_id = ? AND target_grid = ? AND status = 'polis_pending'")) {
            const [reason, id, grid] = params as [string, string, GridId];
            const r = rows.get(id);
            if (r && r.target_grid === grid && r.status === 'polis_pending') {
                r.status = 'rejected';
                r.reason_code = reason;
                return [{ affectedRows: 1 } as ResultSetHeader, {}];
            }
            return [{ affectedRows: 0 } as ResultSetHeader, {}];
        }

        if (norm.startsWith('INSERT INTO residence_assignments')) {
            const [gridName, civicDid, residenceId] = params as [string, string, string];
            residences.set(`${gridName}|${civicDid}`, residenceId);
            return [[], {}];
        }

        throw new Error(`Unexpected SQL in NousRegistration PBT: ${norm}`);
    };

    const makeConn = (): PoolConnection =>
        ({
            query: executeQuery,
            beginTransaction: async () => undefined,
            commit: async () => undefined,
            rollback: async () => undefined,
            release: () => undefined,
        }) as unknown as PoolConnection;

    const pool = {
        query: executeQuery,
        getConnection: async () => makeConn(),
    } as unknown as Pool;

    return { pool, rows, residences };
}

type Op =
    | { kind: 'get'; slot: number; callerGrid: GridId }
    | { kind: 'preScreen'; slot: number; callerGrid: GridId; pass: boolean; reason: NousRejectReason }
    | { kind: 'polisReview'; slot: number; callerGrid: GridId; decision: 'approve' | 'reject'; reason: NousRejectReason };

const gridArb = fc.constantFrom<GridId>('genesis', 'commerce');
const rejectReasonArb = fc.constantFrom<NousRejectReason>(
    'prescreen_oath_invalid',
    'prescreen_sybil',
    'charter_incompatible',
    'grid_not_accepting',
);

const opArb: fc.Arbitrary<Op> = fc.oneof(
    fc.record({ kind: fc.constant('get' as const), slot: fc.integer({ min: 0, max: 2 }), callerGrid: gridArb }),
    fc.record({
        kind: fc.constant('preScreen' as const),
        slot: fc.integer({ min: 0, max: 2 }),
        callerGrid: gridArb,
        pass: fc.boolean(),
        reason: rejectReasonArb,
    }),
    fc.record({
        kind: fc.constant('polisReview' as const),
        slot: fc.integer({ min: 0, max: 2 }),
        callerGrid: gridArb,
        decision: fc.constantFrom<'approve' | 'reject'>('approve', 'reject'),
        reason: rejectReasonArb,
    }),
);

describe('P-REGFLOW-04..07 — NousRegistrationStore transactional & grid-scoped properties', () => {
    it('P-REGFLOW-04/05/06: stateful model-based verification across 2 grids and terminal states', async () => {
        await fc.assert(
            fc.asyncProperty(
                fc.tuple(gridArb, gridArb, gridArb),
                fc.array(opArb, { minLength: 1, maxLength: 18 }),
                async (filingGrids, ops) => {
                    const { pool, rows } = makeSqlPool(0);
                    const audit = new AuditChain();
                    const store = new NousRegistrationStore(pool, audit);

                    const requestIds: string[] = [];
                    const modelStatus: NousRegStatus[] = [];
                    const terminalLocked: Array<NousRegStatus | null> = [];

                    for (let i = 0; i < filingGrids.length; i += 1) {
                        const { requestId } = await store.request({
                            type: 'A',
                            registrantDid: `did:noesis:human:op${i}`,
                            nousDid: `did:noesis:nous:n${i}`,
                            targetGrid: filingGrids[i],
                            tick: i + 1,
                        });
                        requestIds.push(requestId);
                        modelStatus.push('requested');
                        terminalLocked.push(null);
                    }

                    let tick = 10;
                    for (const op of ops) {
                        tick += 1;
                        const id = requestIds[op.slot];
                        const ownerGrid = filingGrids[op.slot];
                        const curStatus = modelStatus[op.slot];
                        const auditBefore = audit.query({}).length;

                        if (op.kind === 'get') {
                            const got = await store.get(id, op.callerGrid);
                            if (op.callerGrid !== ownerGrid) {
                                // P-REGFLOW-06: cross-grid read returns null
                                expect(got).toBeNull();
                            } else {
                                expect(got).not.toBeNull();
                                expect(got?.status).toBe(curStatus);
                                expect(got?.target_grid).toBe(ownerGrid);
                            }
                            expect(audit.query({}).length).toBe(auditBefore);
                        } else if (op.kind === 'preScreen') {
                            const res = await store.preScreen({
                                requestId: id,
                                targetGrid: op.callerGrid,
                                pass: op.pass,
                                reason: op.reason,
                                tick,
                            });
                            if (op.callerGrid !== ownerGrid) {
                                // P-REGFLOW-06: cross-grid mutation rejected with not_found
                                expect(res).toEqual({ ok: false, reason: 'not_found' });
                                expect(audit.query({}).length).toBe(auditBefore);
                            } else if (curStatus !== 'requested') {
                                // P-REGFLOW-04/05: invalid source or terminal state rejected with bad_state
                                expect(res).toEqual({ ok: false, reason: 'bad_state' });
                                expect(audit.query({}).length).toBe(auditBefore);
                            } else {
                                expect(res).toEqual({ ok: true, forwarded: op.pass });
                                const next: NousRegStatus = op.pass ? 'polis_pending' : 'rejected';
                                modelStatus[op.slot] = next;
                                if (next === 'rejected') terminalLocked[op.slot] = 'rejected';
                                expect(audit.query({}).length).toBe(auditBefore + 1);
                            }
                        } else {
                            const res = await store.polisReview({
                                requestId: id,
                                targetGrid: op.callerGrid,
                                decision: op.decision,
                                reason: op.reason,
                                tick,
                            });
                            if (op.callerGrid !== ownerGrid) {
                                // P-REGFLOW-06: cross-grid mutation rejected with not_found
                                expect(res).toEqual({ ok: false, reason: 'not_found' });
                                expect(audit.query({}).length).toBe(auditBefore);
                            } else if (curStatus !== 'polis_pending') {
                                // P-REGFLOW-04/05: invalid source or terminal state rejected with bad_state
                                expect(res).toEqual({ ok: false, reason: 'bad_state' });
                                expect(audit.query({}).length).toBe(auditBefore);
                            } else {
                                expect(res.ok).toBe(true);
                                const next: NousRegStatus = op.decision === 'approve' ? 'approved' : 'rejected';
                                modelStatus[op.slot] = next;
                                terminalLocked[op.slot] = next;
                                expect(audit.query({}).length).toBe(auditBefore + (op.decision === 'approve' ? 2 : 1));
                            }
                        }

                        // P-REGFLOW-04: Terminal immutability invariant holds after every single step
                        for (let s = 0; s < filingGrids.length; s += 1) {
                            const stored = rows.get(requestIds[s]);
                            expect(stored?.status).toBe(modelStatus[s]);
                            if (terminalLocked[s] !== null) {
                                expect(stored?.status).toBe(terminalLocked[s]);
                            }
                        }
                    }
                },
            ),
            { seed: SEED, numRuns: NUM_RUNS },
        );
    });

    it('P-REGFLOW-07/04/06: barrier-interleaved concurrent reviewers yield at most one winner and immutable terminal state', async () => {
        await fc.assert(
            fc.asyncProperty(
                fc.record({
                    stage: fc.constantFrom<'preScreen' | 'polisReview'>('preScreen', 'polisReview'),
                    ownerGrid: gridArb,
                    grid1: gridArb,
                    grid2: gridArb,
                    choice1: fc.boolean(),
                    choice2: fc.boolean(),
                    followUpChoice: fc.boolean(),
                }),
                async ({ stage, ownerGrid, grid1, grid2, choice1, choice2, followUpChoice }) => {
                    const bothOwner = grid1 === ownerGrid && grid2 === ownerGrid;
                    // Use barrierCount = 2 only when both callers will enter FOR UPDATE on the owning grid
                    const { pool, rows } = makeSqlPool(bothOwner ? 2 : 0);
                    const audit = new AuditChain();
                    const store = new NousRegistrationStore(pool, audit);

                    const { requestId } = await store.request({
                        type: 'A',
                        registrantDid: 'did:noesis:human:sponsor',
                        nousDid: 'did:noesis:nous:candidate',
                        targetGrid: ownerGrid,
                        tick: 1,
                    });

                    if (stage === 'polisReview') {
                        // Advance to polis_pending before the concurrent race (bypassing barrier)
                        const row = rows.get(requestId);
                        if (row) row.status = 'polis_pending';
                    }

                    const auditBeforeRace = audit.query({}).length;

                    const runCall = (callerGrid: GridId, choice: boolean, tick: number) =>
                        stage === 'preScreen'
                            ? store.preScreen({ requestId, targetGrid: callerGrid, pass: choice, tick })
                            : store.polisReview({
                                  requestId,
                                  targetGrid: callerGrid,
                                  decision: choice ? 'approve' : 'reject',
                                  tick,
                              });

                    const results = await Promise.allSettled([
                        runCall(grid1, choice1, 20),
                        runCall(grid2, choice2, 21),
                    ]);

                    let winners = 0;
                    let conflicts = 0;
                    let notFounds = 0;

                    for (const r of results) {
                        if (r.status === 'rejected') {
                            expect(r.reason).toBeInstanceOf(NousRegistrationConflictError);
                            conflicts += 1;
                        } else if (r.value.ok) {
                            winners += 1;
                        } else if (r.value.reason === 'not_found') {
                            notFounds += 1;
                        }
                    }

                    const finalRow = rows.get(requestId);
                    expect(finalRow).toBeDefined();

                    if (bothOwner) {
                        // P-REGFLOW-07: exactly one winner, one conflict!
                        expect(winners).toBe(1);
                        expect(conflicts).toBe(1);
                        expect(notFounds).toBe(0);
                    } else if (grid1 === ownerGrid || grid2 === ownerGrid) {
                        // One owner succeeds, one cross-grid caller gets not_found
                        expect(winners).toBe(1);
                        expect(notFounds).toBe(1);
                        expect(conflicts).toBe(0);
                    } else {
                        // Neither caller owns the grid: 0 winners, 2 not_found, status unchanged
                        expect(winners).toBe(0);
                        expect(notFounds).toBe(2);
                        expect(finalRow?.status).toBe(stage === 'preScreen' ? 'requested' : 'polis_pending');
                        expect(audit.query({}).length).toBe(auditBeforeRace);
                    }

                    // Audit events match exact winner count
                    const addedEvents = audit.query({}).length - auditBeforeRace;
                    if (winners === 0) {
                        expect(addedEvents).toBe(0);
                    } else if (finalRow?.status === 'approved') {
                        expect(addedEvents).toBe(2); // nous.registration_approved + zoning.residence_assigned
                    } else {
                        expect(addedEvents).toBe(1);
                    }

                    // P-REGFLOW-04: If terminal, a follow-up call can NEVER mutate it
                    if (finalRow && (finalRow.status === 'approved' || finalRow.status === 'rejected')) {
                        const lockedStatus = finalRow.status;
                        const auditAfterRace = audit.query({}).length;
                        const followUp = await store.polisReview({
                            requestId,
                            targetGrid: ownerGrid,
                            decision: followUpChoice ? 'approve' : 'reject',
                            tick: 30,
                        });
                        expect(followUp).toEqual({ ok: false, reason: 'bad_state' });
                        expect(rows.get(requestId)?.status).toBe(lockedStatus);
                        expect(audit.query({}).length).toBe(auditAfterRace);
                    }
                },
            ),
            { seed: SEED, numRuns: NUM_RUNS },
        );
    });
});
