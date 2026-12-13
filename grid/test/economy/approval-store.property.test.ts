/**
 * P-APPROVAL-01..05 — Human-in-the-loop approval gate (O2a / O2b / W).
 *
 * Class A (correctness-critical human authorization & expiry gate):
 *   - 1,000 multi-step stateful ApprovalStore + AuditChain sequences per seed
 *   - 1,000 HTTP route cases (POST /approvals, /:id/approve, /:id/reject) per seed
 *   - Explicit regression tests for Bug 1 (deadline_tick expiry), Bug 2 (store-level
 *     human_did AuthZ inside FOR UPDATE tx), Bug 3 (deadline_tick validation &
 *     parameterized SQL without template interpolation), and P-APPROVAL-05
 *     (no self-approval on request or FOR UPDATE resolve)
 *   - Verified across 10 seeds (FC_SEED env var)
 */
import { createHash } from 'node:crypto';
import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import Fastify from 'fastify';
import type { Pool, PoolConnection, RowDataPacket } from 'mysql2/promise';
import { ApprovalStore, type PendingApprovalRow } from '../../src/economy/approval-store.js';
import { AuditChain } from '../../src/audit/chain.js';
import { registerApprovalRoutes } from '../../src/api/routes/approvals.js';
import type { GridServices } from '../../src/api/server.js';

const SEED = Number(process.env.FC_SEED ?? 20261213);
const SEQ_RUNS = Number(process.env.FC_SEQ_RUNS ?? 1_000);
const HTTP_RUNS = Number(process.env.FC_HTTP_RUNS ?? 1_000);

console.log(`[P-APPROVAL-01..05] seed=${SEED} seqRuns=${SEQ_RUNS} httpRuns=${HTTP_RUNS}`);

const GRID = 'genesis';
const NOUS_DID = 'did:civic:noesis:nous-alpha';
const HUMAN_ALICE = 'did:civic:noesis:human-alice';
const HUMAN_BOB = 'did:civic:noesis:human-bob';
const CANDIDATE_HUMANS = [HUMAN_ALICE, HUMAN_BOB, NOUS_DID] as const;

function sha256Hex(input: string): string {
    return createHash('sha256').update(input).digest('hex');
}

interface StoredApprovalRow extends PendingApprovalRow {
    created_at: number;
    updated_at: number;
}

interface SqlRecord {
    sql: string;
    params: unknown[];
}

/**
 * Faithful transactional in-memory SQL interpreter for `pending_approvals`.
 * Enforces:
 *   - `BEGIN` / `COMMIT` / `ROLLBACK` isolation (staged copy committed only on `commit()`)
 *   - `SELECT ... FOR UPDATE` inside a transaction
 *   - Parameterized `UPDATE pending_approvals SET status = ?` (rejects interpolated status literals)
 */
function makeInMemoryApprovalPool(): {
    pool: Pool;
    rows: Map<string, StoredApprovalRow>;
    sqlLog: SqlRecord[];
} {
    const committed = new Map<string, StoredApprovalRow>();
    const sqlLog: SqlRecord[] = [];

    function execQuery(
        table: Map<string, StoredApprovalRow>,
        sql: string,
        params: unknown[] = [],
    ): [unknown[], unknown] {
        const norm = sql.replace(/\s+/g, ' ').trim();
        sqlLog.push({ sql: norm, params: [...params] });

        if (norm.startsWith('INSERT INTO pending_approvals')) {
            const [
                approval_id,
                grid_name,
                nous_did,
                human_did,
                kind,
                summary,
                payload,
                created_tick,
                deadline_tick,
                created_at,
                updated_at,
            ] = params as [
                string,
                string,
                string,
                string,
                string,
                string,
                string,
                number,
                number,
                number,
                number,
            ];
            if (table.has(approval_id)) {
                throw new Error('ER_DUP_ENTRY');
            }
            table.set(approval_id, {
                approval_id,
                grid_name,
                nous_did,
                human_did,
                kind,
                summary,
                payload,
                status: 'pending',
                created_tick,
                deadline_tick,
                resolved_tick: null,
                created_at,
                updated_at,
            });
            return [[], {}];
        }

        if (norm.includes('FROM pending_approvals WHERE grid_name = ? AND human_did = ? AND status = \'pending\'')) {
            const [grid_name, human_did] = params as [string, string];
            const found = [...table.values()]
                .filter((r) => r.grid_name === grid_name && r.human_did === human_did && r.status === 'pending')
                .sort((a, b) => a.created_tick - b.created_tick)
                .slice(0, 200)
                .map((r) => ({ ...r }));
            return [found, {}];
        }

        if (norm.includes('FROM pending_approvals WHERE grid_name = ? AND approval_id = ?')) {
            const [grid_name, approval_id] = params as [string, string];
            const row = table.get(approval_id);
            if (!row || row.grid_name !== grid_name) return [[], {}];
            return [[{ ...row }], {}];
        }

        if (norm.includes('FROM pending_approvals WHERE approval_id = ? AND grid_name = ? FOR UPDATE')) {
            const [approval_id, grid_name] = params as [string, string];
            const row = table.get(approval_id);
            if (!row || row.grid_name !== grid_name) return [[], {}];
            return [[{ status: row.status, nous_did: row.nous_did, human_did: row.human_did, deadline_tick: row.deadline_tick }], {}];
        }

        if (norm.startsWith('UPDATE pending_approvals')) {
            // Bug 3 invariant: status MUST be passed as a bound `?` parameter, never interpolated.
            if (!norm.includes('SET status = ?')) {
                throw new Error(`unparameterized_status_sql: ${norm}`);
            }
            if (/status\s*=\s*'(approved|rejected|expired|pending)'/.test(norm)) {
                throw new Error(`interpolated_status_literal: ${norm}`);
            }
            const [status, resolved_tick, updated_at, approval_id, grid_name] = params as [
                string,
                number,
                number,
                string,
                string,
            ];
            const row = table.get(approval_id);
            if (row && row.grid_name === grid_name) {
                row.status = status;
                row.resolved_tick = resolved_tick;
                row.updated_at = updated_at;
            }
            return [[], {}];
        }

        throw new Error(`unexpected_sql: ${norm}`);
    }

    const pool = {
        query: async (sql: string, params?: unknown[]): Promise<[RowDataPacket[], unknown]> => {
            const [rows, meta] = execQuery(committed, sql, params);
            return [rows as RowDataPacket[], meta];
        },
        getConnection: async (): Promise<PoolConnection> => {
            let staged: Map<string, StoredApprovalRow> | null = null;
            let inTx = false;
            const conn = {
                beginTransaction: async () => {
                    staged = new Map<string, StoredApprovalRow>();
                    for (const [k, v] of committed.entries()) staged.set(k, { ...v });
                    inTx = true;
                },
                commit: async () => {
                    if (inTx && staged) {
                        committed.clear();
                        for (const [k, v] of staged.entries()) committed.set(k, { ...v });
                    }
                    inTx = false;
                    staged = null;
                },
                rollback: async () => {
                    inTx = false;
                    staged = null;
                },
                release: () => {
                    inTx = false;
                    staged = null;
                },
                query: async (sql: string, params?: unknown[]): Promise<[RowDataPacket[], unknown]> => {
                    const target = inTx && staged ? staged : committed;
                    const [rows, meta] = execQuery(target, sql, params);
                    return [rows as RowDataPacket[], meta];
                },
            };
            return conn as unknown as PoolConnection;
        },
    } as unknown as Pool;

    return { pool, rows: committed, sqlLog };
}

type Action =
    | { type: 'request'; slot: number; humanIdx: number; deadlineDelta: number }
    | { type: 'approve'; slot: number; actorIdx: number }
    | { type: 'reject'; slot: number; actorIdx: number }
    | { type: 'tick'; delta: number };

const actionArb: fc.Arbitrary<Action> = fc.oneof(
    fc.record({
        type: fc.constant('request' as const),
        slot: fc.integer({ min: 0, max: 2 }),
        humanIdx: fc.integer({ min: 0, max: 2 }),
        deadlineDelta: fc.integer({ min: -3, max: 6 }),
    }),
    fc.record({
        type: fc.constant('approve' as const),
        slot: fc.integer({ min: 0, max: 2 }),
        actorIdx: fc.integer({ min: 0, max: 2 }),
    }),
    fc.record({
        type: fc.constant('reject' as const),
        slot: fc.integer({ min: 0, max: 2 }),
        actorIdx: fc.integer({ min: 0, max: 2 }),
    }),
    fc.record({
        type: fc.constant('tick' as const),
        delta: fc.integer({ min: 1, max: 4 }),
    }),
);

describe('P-APPROVAL-01..05 — ApprovalStore stateful properties', () => {
    it('enforces resolve-once, deadline expiry, store-level AuthZ, valid deadline, audit correspondence & no self-approval', async () => {
        await fc.assert(
            fc.asyncProperty(fc.array(actionArb, { minLength: 1, maxLength: 14 }), async (actions) => {
                const { pool, rows, sqlLog } = makeInMemoryApprovalPool();
                const audit = new AuditChain();
                const store = new ApprovalStore(pool, audit);

                let currentTick = 10;
                const createdIds = new Set<string>();
                const terminalSnapshot = new Map<string, StoredApprovalRow>();

                for (const act of actions) {
                    if (act.type === 'tick') {
                        currentTick += act.delta;
                        continue;
                    }

                    const approvalId = `00000000-0000-4000-8000-00000000000${act.slot}`;

                    if (act.type === 'request') {
                        if (createdIds.has(approvalId)) continue;
                        const humanDid = CANDIDATE_HUMANS[act.humanIdx];
                        const deadlineTick = currentTick + act.deadlineDelta;
                        const auditBefore = audit.all().length;

                        if (humanDid === NOUS_DID) {
                            // P-APPROVAL-05: self-approval request refused with zero DB/audit writes.
                            await expect(
                                store.requestApproval({
                                    gridName: GRID,
                                    approvalId,
                                    nousDid: NOUS_DID,
                                    humanDid,
                                    kind: 'trade',
                                    summary: 'test',
                                    payload: { amount: 1 },
                                    deadlineTick,
                                    currentTick,
                                }),
                            ).rejects.toThrow('cannot_self_approve');
                            expect(rows.has(approvalId)).toBe(false);
                            expect(audit.all().length).toBe(auditBefore);
                        } else if (deadlineTick <= currentTick) {
                            // P-APPROVAL-04: invalid deadline refused with zero DB/audit writes.
                            await expect(
                                store.requestApproval({
                                    gridName: GRID,
                                    approvalId,
                                    nousDid: NOUS_DID,
                                    humanDid,
                                    kind: 'trade',
                                    summary: 'test',
                                    payload: { amount: 1 },
                                    deadlineTick,
                                    currentTick,
                                }),
                            ).rejects.toThrow('invalid_deadline_tick');
                            expect(rows.has(approvalId)).toBe(false);
                            expect(audit.all().length).toBe(auditBefore);
                        } else {
                            await store.requestApproval({
                                gridName: GRID,
                                approvalId,
                                nousDid: NOUS_DID,
                                humanDid,
                                kind: 'trade',
                                summary: 'test',
                                payload: { amount: 1 },
                                deadlineTick,
                                currentTick,
                            });
                            createdIds.add(approvalId);
                            const row = rows.get(approvalId);
                            expect(row).toBeDefined();
                            expect(row!.status).toBe('pending');
                            expect(row!.human_did).not.toBe(row!.nous_did);
                            expect(row!.deadline_tick).toBe(deadlineTick);
                            expect(row!.deadline_tick).toBeGreaterThan(row!.created_tick);
                            expect(audit.all().length).toBe(auditBefore + 1);
                        }
                        continue;
                    }

                    const actor = CANDIDATE_HUMANS[act.actorIdx];
                    const beforeRow = rows.get(approvalId) ? { ...rows.get(approvalId)! } : undefined;
                    const auditBefore = audit.all().length;
                    const call = () =>
                        act.type === 'approve'
                            ? store.approve({ gridName: GRID, approvalId, humanDid: actor, currentTick })
                            : store.reject({ gridName: GRID, approvalId, humanDid: actor, currentTick });

                    if (!beforeRow || beforeRow.status !== 'pending') {
                        // P-APPROVAL-01: terminal or missing row refuses without mutation or audit.
                        await expect(call()).rejects.toThrow('approval_not_pending');
                        expect(rows.get(approvalId)).toEqual(beforeRow);
                        expect(audit.all().length).toBe(auditBefore);
                    } else if (actor !== beforeRow.human_did) {
                        // P-APPROVAL-03: wrong human refused inside FOR UPDATE before expiry check.
                        await expect(call()).rejects.toThrow('not_your_approval');
                        expect(rows.get(approvalId)).toEqual(beforeRow);
                        expect(audit.all().length).toBe(auditBefore);
                    } else if (currentTick > beforeRow.deadline_tick) {
                        // P-APPROVAL-02: late authorized call transitions to expired with zero audit.
                        await expect(call()).rejects.toThrow('approval_expired');
                        const afterRow = rows.get(approvalId)!;
                        expect(afterRow.status).toBe('expired');
                        expect(afterRow.resolved_tick).toBe(currentTick);
                        expect(audit.all().length).toBe(auditBefore);
                        terminalSnapshot.set(approvalId, { ...afterRow });
                    } else {
                        // Valid within-deadline resolution by owner.
                        await call();
                        const afterRow = rows.get(approvalId)!;
                        const expectedStatus = act.type === 'approve' ? 'approved' : 'rejected';
                        expect(afterRow.status).toBe(expectedStatus);
                        expect(afterRow.resolved_tick).toBe(currentTick);
                        expect(afterRow.resolved_tick!).toBeLessThanOrEqual(afterRow.deadline_tick);
                        expect(audit.all().length).toBe(auditBefore + 1);
                        terminalSnapshot.set(approvalId, { ...afterRow });
                    }

                    // P-APPROVAL-01: every previously terminal approval remained completely immutable.
                    for (const [id, snap] of terminalSnapshot.entries()) {
                        expect(rows.get(id)).toEqual(snap);
                    }
                }

                // P-APPROVAL-04: global audit-status correspondence + chain integrity + hashed DIDs.
                const entries = audit.all();
                expect(audit.verify().valid).toBe(true);

                for (const [id, row] of rows.entries()) {
                    const reqEvents = entries.filter(
                        (e) => e.eventType === 'human.approval_requested' && (e.payload as { approval_id?: string }).approval_id === id,
                    );
                    const grantEvents = entries.filter(
                        (e) => e.eventType === 'human.approval_granted' && (e.payload as { approval_id?: string }).approval_id === id,
                    );
                    const denyEvents = entries.filter(
                        (e) => e.eventType === 'human.approval_denied' && (e.payload as { approval_id?: string }).approval_id === id,
                    );

                    expect(reqEvents).toHaveLength(1);
                    expect(row.human_did).not.toBe(row.nous_did);
                    expect(row.deadline_tick).toBeGreaterThan(row.created_tick);
                    expect(grantEvents.length + denyEvents.length).toBeLessThanOrEqual(1);

                    if (row.status === 'approved') {
                        expect(grantEvents).toHaveLength(1);
                        expect(denyEvents).toHaveLength(0);
                        expect(row.resolved_tick!).toBeLessThanOrEqual(row.deadline_tick);
                        expect(grantEvents[0].actorDid).toBe(sha256Hex(row.human_did));
                    } else if (row.status === 'rejected') {
                        expect(grantEvents).toHaveLength(0);
                        expect(denyEvents).toHaveLength(1);
                        expect(row.resolved_tick!).toBeLessThanOrEqual(row.deadline_tick);
                        expect(denyEvents[0].actorDid).toBe(sha256Hex(row.human_did));
                    } else if (row.status === 'expired') {
                        expect(grantEvents).toHaveLength(0);
                        expect(denyEvents).toHaveLength(0);
                        expect(row.resolved_tick!).toBeGreaterThan(row.deadline_tick);
                    } else {
                        expect(row.status).toBe('pending');
                        expect(grantEvents).toHaveLength(0);
                        expect(denyEvents).toHaveLength(0);
                        expect(row.resolved_tick).toBeNull();
                    }
                }

                // Bug 3: every UPDATE in sqlLog used bound `?` parameters.
                for (const rec of sqlLog) {
                    if (rec.sql.startsWith('UPDATE pending_approvals')) {
                        expect(rec.sql).toContain('SET status = ?');
                        expect(rec.sql).not.toMatch(/status\s*=\s*'(approved|rejected|expired|pending)'/);
                    }
                }
            }),
            { seed: SEED, numRuns: SEQ_RUNS },
        );
    });
});

describe('P-APPROVAL-01..05 — Fastify approval routes properties', () => {
    it('validates deadline_tick, blocks self-approval, enforces ownership and expiry over HTTP', async () => {
        let nowTick = 100;
        const { pool, rows } = makeInMemoryApprovalPool();
        const audit = new AuditChain();
        const app = Fastify();
        app.addHook('onRequest', async (req) => {
            const did = req.headers['x-test-did'];
            if (typeof did === 'string') {
                req.didContext = { did, tier: 'civic_member', verified: true };
            }
        });
        registerApprovalRoutes(app, {
            pool,
            audit,
            gridName: GRID,
            currentTick: () => nowTick,
        } as unknown as GridServices);
        await app.ready();

        try {
            await fc.assert(
                fc.asyncProperty(
                    fc.oneof(
                        fc.constant(undefined),
                        fc.integer({ min: -50, max: 250 }),
                        fc.double({ min: 100.1, max: 200.9, noNaN: true }).filter((n) => !Number.isInteger(n)),
                        fc.constant('200'),
                        fc.constant(null),
                    ),
                    fc.integer({ min: 0, max: 200 }),
                    fc.boolean(),
                    fc.boolean(),
                    fc.boolean(),
                    async (rawDeadline, resolveTickOffset, isSelfApproval, isOwner, isApprove) => {
                        nowTick = 100;
                        const rowsBefore = rows.size;
                        const createPayload: Record<string, unknown> = {
                            human_did: isSelfApproval ? NOUS_DID : HUMAN_ALICE,
                            kind: 'large_trade',
                            summary: 'test',
                            payload: { wei: '100' },
                        };
                        if (rawDeadline !== undefined) {
                            createPayload.deadline_tick = rawDeadline;
                        }

                        const createRes = await app.inject({
                            method: 'POST',
                            url: '/api/v1/civic/approvals',
                            headers: { 'x-test-did': NOUS_DID },
                            payload: createPayload,
                        });

                        if (isSelfApproval) {
                            // P-APPROVAL-05: self-approval rejected with HTTP 400 and zero DB writes.
                            expect(createRes.statusCode).toBe(400);
                            expect(createRes.json().error).toBe('cannot_self_approve');
                            expect(rows.size).toBe(rowsBefore);
                            return;
                        }

                        const validDeadline =
                            rawDeadline === undefined ||
                            (typeof rawDeadline === 'number' && Number.isSafeInteger(rawDeadline) && rawDeadline > nowTick);

                        if (!validDeadline) {
                            expect(createRes.statusCode).toBe(400);
                            expect(createRes.json().error).toBe('invalid_deadline_tick');
                            expect(rows.size).toBe(rowsBefore);
                            return;
                        }

                        expect(createRes.statusCode).toBe(201);
                        const approvalId = createRes.json().approval_id as string;
                        const expectedDeadline = rawDeadline === undefined ? nowTick + 100 : (rawDeadline as number);
                        expect(rows.get(approvalId)?.deadline_tick).toBe(expectedDeadline);

                        nowTick = 100 + resolveTickOffset;
                        const actionPath = isApprove ? 'approve' : 'reject';
                        const res = await app.inject({
                            method: 'POST',
                            url: `/api/v1/civic/approvals/${approvalId}/${actionPath}`,
                            headers: { 'x-test-did': isOwner ? HUMAN_ALICE : HUMAN_BOB },
                        });

                        if (!isOwner) {
                            expect(res.statusCode).toBe(403);
                            expect(res.json().error).toBe('not_your_approval');
                            expect(rows.get(approvalId)?.status).toBe('pending');
                        } else if (nowTick > expectedDeadline) {
                            expect(res.statusCode).toBe(409);
                            expect(res.json().error).toBe('approval_expired');
                            expect(rows.get(approvalId)?.status).toBe('expired');
                        } else {
                            expect(res.statusCode).toBe(200);
                            expect(rows.get(approvalId)?.status).toBe(isApprove ? 'approved' : 'rejected');
                        }
                    },
                ),
                { seed: SEED, numRuns: HTTP_RUNS },
            );
        } finally {
            await app.close();
        }
    });
});

describe('P-APPROVAL-01..05 — Regression tests for Bugs 1, 2, 3 & self-approval', () => {
    it('Bug 1: refuses late approval after deadline_tick, marks row expired, emits zero audit, blocks retry', async () => {
        const { pool, rows } = makeInMemoryApprovalPool();
        const audit = new AuditChain();
        const store = new ApprovalStore(pool, audit);
        const id = '11111111-1111-4111-8111-111111111111';

        await store.requestApproval({
            gridName: GRID,
            approvalId: id,
            nousDid: NOUS_DID,
            humanDid: HUMAN_ALICE,
            kind: 'trade',
            summary: 'buy parcel',
            payload: { amount: 50 },
            deadlineTick: 50,
            currentTick: 10,
        });
        expect(audit.all()).toHaveLength(1);

        // At tick 51 (> 50): approval must fail with approval_expired and persist status='expired'
        await expect(
            store.approve({ gridName: GRID, approvalId: id, humanDid: HUMAN_ALICE, currentTick: 51 }),
        ).rejects.toThrow('approval_expired');

        const row = rows.get(id)!;
        expect(row.status).toBe('expired');
        expect(row.resolved_tick).toBe(51);
        expect(audit.all()).toHaveLength(1); // no human.approval_granted emitted

        // Second attempt (even if tick were <= 50) sees terminal 'expired' -> approval_not_pending
        await expect(
            store.approve({ gridName: GRID, approvalId: id, humanDid: HUMAN_ALICE, currentTick: 40 }),
        ).rejects.toThrow('approval_not_pending');
        expect(rows.get(id)!.status).toBe('expired');
        expect(audit.all()).toHaveLength(1);
    });

    it('Bug 2: enforces human_did ownership directly inside ApprovalStore FOR UPDATE tx (even past deadline)', async () => {
        const { pool, rows } = makeInMemoryApprovalPool();
        const audit = new AuditChain();
        const store = new ApprovalStore(pool, audit);
        const id = '22222222-2222-4222-8222-222222222222';

        await store.requestApproval({
            gridName: GRID,
            approvalId: id,
            nousDid: NOUS_DID,
            humanDid: HUMAN_ALICE,
            kind: 'trade',
            summary: 'sell compute',
            payload: { amount: 5 },
            deadlineTick: 50,
            currentTick: 10,
        });

        // Bob tries to approve before deadline -> refused, row untouched
        await expect(
            store.approve({ gridName: GRID, approvalId: id, humanDid: HUMAN_BOB, currentTick: 20 }),
        ).rejects.toThrow('not_your_approval');
        expect(rows.get(id)!.status).toBe('pending');
        expect(audit.all()).toHaveLength(1);

        // Bob tries to reject AFTER deadline -> still refused with not_your_approval, row NOT mutated to expired
        await expect(
            store.reject({ gridName: GRID, approvalId: id, humanDid: HUMAN_BOB, currentTick: 99 }),
        ).rejects.toThrow('not_your_approval');
        expect(rows.get(id)!.status).toBe('pending');
        expect(rows.get(id)!.resolved_tick).toBeNull();
        expect(audit.all()).toHaveLength(1);
    });

    it('Bug 3: rejects invalid deadline_tick values (<= tick, float, NaN, Infinity) and never interpolates SQL', async () => {
        const { pool, rows, sqlLog } = makeInMemoryApprovalPool();
        const audit = new AuditChain();
        const store = new ApprovalStore(pool, audit);

        for (const badDeadline of [10, 9, 0, -5, 10.5, Number.NaN, Number.POSITIVE_INFINITY]) {
            await expect(
                store.requestApproval({
                    gridName: GRID,
                    approvalId: `33333333-3333-4333-8333-${String(badDeadline).slice(0, 12)}`,
                    nousDid: NOUS_DID,
                    humanDid: HUMAN_ALICE,
                    kind: 'trade',
                    summary: 'bad',
                    payload: {},
                    deadlineTick: badDeadline,
                    currentTick: 10,
                }),
            ).rejects.toThrow('invalid_deadline_tick');
        }
        expect(rows.size).toBe(0);
        expect(audit.all()).toHaveLength(0);

        // Valid request + approve at exact boundary currentTick === deadlineTick (inclusive)
        const id = '44444444-4444-4444-8444-444444444444';
        await store.requestApproval({
            gridName: GRID,
            approvalId: id,
            nousDid: NOUS_DID,
            humanDid: HUMAN_ALICE,
            kind: 'trade',
            summary: 'boundary ok',
            payload: {},
            deadlineTick: 50,
            currentTick: 10,
        });
        await store.approve({ gridName: GRID, approvalId: id, humanDid: HUMAN_ALICE, currentTick: 50 });
        expect(rows.get(id)!.status).toBe('approved');

        const updates = sqlLog.filter((r) => r.sql.startsWith('UPDATE pending_approvals'));
        expect(updates).toHaveLength(1);
        expect(updates[0].sql).toContain('SET status = ?');
        expect(updates[0].params[0]).toBe('approved');
    });

    it('P-APPROVAL-05: blocks self-approval on requestApproval, FOR UPDATE resolve, and HTTP routes', async () => {
        const { pool, rows } = makeInMemoryApprovalPool();
        const audit = new AuditChain();
        const store = new ApprovalStore(pool, audit);

        // 1. Store-level creation guard rejects humanDid === nousDid with zero writes/audit
        await expect(
            store.requestApproval({
                gridName: GRID,
                approvalId: '55555555-5555-4555-8555-555555555555',
                nousDid: NOUS_DID,
                humanDid: NOUS_DID,
                kind: 'trade',
                summary: 'self-approve bypass attempt',
                payload: { amount: 999 },
                deadlineTick: 200,
                currentTick: 10,
            }),
        ).rejects.toThrow('cannot_self_approve');
        expect(rows.size).toBe(0);
        expect(audit.all()).toHaveLength(0);

        // 2. Defense in depth inside FOR UPDATE resolve: pre-existing legacy row with nous_did === human_did
        const legacyId = '66666666-6666-4666-8666-666666666666';
        rows.set(legacyId, {
            approval_id: legacyId,
            grid_name: GRID,
            nous_did: NOUS_DID,
            human_did: NOUS_DID,
            kind: 'trade',
            summary: 'legacy self row',
            payload: '{}',
            status: 'pending',
            created_tick: 10,
            deadline_tick: 200,
            resolved_tick: null,
            created_at: 10,
            updated_at: 10,
        });

        await expect(
            store.approve({ gridName: GRID, approvalId: legacyId, humanDid: NOUS_DID, currentTick: 20 }),
        ).rejects.toThrow('cannot_self_approve');
        await expect(
            store.reject({ gridName: GRID, approvalId: legacyId, humanDid: NOUS_DID, currentTick: 20 }),
        ).rejects.toThrow('cannot_self_approve');
        expect(rows.get(legacyId)!.status).toBe('pending');
        expect(rows.get(legacyId)!.resolved_tick).toBeNull();
        expect(audit.all()).toHaveLength(0);

        // 3. HTTP routes: POST /approvals returns 400 cannot_self_approve; /:id/approve & /reject return 403
        const app = Fastify();
        app.addHook('onRequest', async (req) => {
            const did = req.headers['x-test-did'];
            if (typeof did === 'string') {
                req.didContext = { did, tier: 'civic_member', verified: true };
            }
        });
        registerApprovalRoutes(app, {
            pool,
            audit,
            gridName: GRID,
            currentTick: () => 20,
        } as unknown as GridServices);
        await app.ready();
        try {
            const createRes = await app.inject({
                method: 'POST',
                url: '/api/v1/civic/approvals',
                headers: { 'x-test-did': NOUS_DID },
                payload: { human_did: NOUS_DID, kind: 'trade', deadline_tick: 200 },
            });
            expect(createRes.statusCode).toBe(400);
            expect(createRes.json().error).toBe('cannot_self_approve');

            const approveRes = await app.inject({
                method: 'POST',
                url: `/api/v1/civic/approvals/${legacyId}/approve`,
                headers: { 'x-test-did': NOUS_DID },
            });
            expect(approveRes.statusCode).toBe(403);
            expect(approveRes.json().error).toBe('cannot_self_approve');

            const rejectRes = await app.inject({
                method: 'POST',
                url: `/api/v1/civic/approvals/${legacyId}/reject`,
                headers: { 'x-test-did': NOUS_DID },
            });
            expect(rejectRes.statusCode).toBe(403);
            expect(rejectRes.json().error).toBe('cannot_self_approve');
            expect(rows.get(legacyId)!.status).toBe('pending');
            expect(audit.all()).toHaveLength(0);
        } finally {
            await app.close();
        }
    });
});
