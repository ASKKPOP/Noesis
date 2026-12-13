/**
 * Triple Verification PBT leg (Class A, 10 seeds × 1,000 runs):
 *   - P-PROCBID-01: ProcurementStore.placeBid enforces deadline_tick (rejects currentTick > deadline_tick).
 *   - P-GROUP-01: GroupStore.listProjects / completeProject enforce grid_name scoping,
 *                 active-only single completion, and terminal immutability.
 *   - P-BRAINQUOTA-01: claimBrainWithinQuota enforces per-operator active brain quota
 *                      transactionally under FOR UPDATE across concurrent claim bursts.
 */
import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import type { Pool, PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { ProcurementStore } from '../../src/economy/procurement-store.js';
import { GroupStore } from '../../src/economy/group-store.js';
import { claimBrainWithinQuota } from '../../src/operator/data/operator-brain-store.js';
import { AuditChain } from '../../src/audit/chain.js';

const SEEDS = [
    20261213, 20261214, 20261215, 20261216, 20261217,
    20261218, 20261219, 20261220, 20261221, 20261222,
] as const;

const RUNS_PER_SEED = 1000;

const UUID_PREFIX = '12345678-1234-4123-8123-';
const makeUuid = (n: number): string => `${UUID_PREFIX}${String(n).padStart(12, '0')}`;

// ── 1. Real ProcurementStore stateful fake pool (P-PROCBID-01) ──────────────

interface NoticeRow {
    notice_id: string;
    grid_name: string;
    status: 'open' | 'awarded' | 'cancelled';
    deadline_tick: number;
    parcel_id: string | null;
}

interface BidRow {
    bid_id: string;
    notice_id: string;
    grid_name: string;
    bidder_did: string;
    price_wei: string;
    created_at: number;
}

function makeProcurementPool(initialNotices: NoticeRow[]): { pool: Pool; bids: BidRow[] } {
    const notices = initialNotices.map((n) => ({ ...n }));
    const bids: BidRow[] = [];

    const pool = {
        async getConnection(): Promise<PoolConnection> {
            let stagedBids: BidRow[] = [];
            const conn = {
                async beginTransaction(): Promise<void> {
                    stagedBids = [];
                },
                async commit(): Promise<void> {
                    bids.push(...stagedBids);
                    stagedBids = [];
                },
                async rollback(): Promise<void> {
                    stagedBids = [];
                },
                release(): void {
                    stagedBids = [];
                },
                async query(sql: string, params: unknown[] = []): Promise<[unknown, unknown]> {
                    if (/SELECT\s+status,\s*deadline_tick,\s*parcel_id\s+FROM\s+procurement_notices/i.test(sql)) {
                        const [noticeId, gridName] = params;
                        const found = notices
                            .filter((n) => n.notice_id === noticeId && n.grid_name === gridName)
                            .map((n) => ({
                                status: n.status,
                                deadline_tick: n.deadline_tick,
                                parcel_id: n.parcel_id,
                            }) as RowDataPacket);
                        return [found, {}];
                    }
                    if (/INSERT\s+INTO\s+procurement_bids/i.test(sql)) {
                        stagedBids.push({
                            bid_id: String(params[0]),
                            notice_id: String(params[1]),
                            grid_name: String(params[2]),
                            bidder_did: String(params[3]),
                            price_wei: String(params[4]),
                            created_at: Number(params[6]),
                        });
                        return [{ affectedRows: 1 } as ResultSetHeader, {}];
                    }
                    return [[], {}];
                },
            };
            return conn as unknown as PoolConnection;
        },
        async query(): Promise<[unknown, unknown]> {
            return [[], {}];
        },
    } as unknown as Pool;

    return { pool, bids };
}

// ── 2. Real GroupStore multi-grid stateful fake pool (P-GROUP-01) ───────────

interface ProjectRow {
    project_id: string;
    group_id: string;
    grid_name: string;
    title: string;
    status: 'active' | 'completed' | 'abandoned';
    produced_blueprint_hash: string | null;
    started_at_tick: number;
    completed_at_tick: number | null;
}

function makeGroupProjectsPool(): { pool: Pool; rows: ProjectRow[] } {
    const rows: ProjectRow[] = [];
    const pool = {
        async query(sql: string, params: unknown[] = []): Promise<[unknown, unknown]> {
            if (/^\s*INSERT\s+INTO\s+civic_group_projects/i.test(sql)) {
                rows.push({
                    project_id: String(params[0]),
                    group_id: String(params[1]),
                    grid_name: String(params[2]),
                    title: String(params[3]),
                    status: 'active',
                    produced_blueprint_hash: null,
                    started_at_tick: Number(params[4]),
                    completed_at_tick: null,
                });
                return [{ affectedRows: 1 } as ResultSetHeader, {}];
            }
            if (/^\s*UPDATE\s+civic_group_projects/i.test(sql)) {
                const [hash, tick, projectId, groupId, gridName] = params;
                const match = rows.find(
                    (r) =>
                        r.project_id === projectId
                        && r.group_id === groupId
                        && r.grid_name === gridName
                        && r.status === 'active',
                );
                if (!match) {
                    return [{ affectedRows: 0 } as ResultSetHeader, {}];
                }
                match.status = 'completed';
                match.produced_blueprint_hash = String(hash);
                match.completed_at_tick = Number(tick);
                return [{ affectedRows: 1 } as ResultSetHeader, {}];
            }
            if (/^\s*SELECT\s+\*\s+FROM\s+civic_group_projects/i.test(sql)) {
                const [groupId, gridName] = params;
                const found = rows
                    .filter((r) => r.group_id === groupId && r.grid_name === gridName)
                    .sort((a, b) => a.started_at_tick - b.started_at_tick)
                    .map((r) => ({ ...r }) as RowDataPacket);
                return [found, {}];
            }
            return [[], {}];
        },
    } as unknown as Pool;
    return { pool, rows };
}

// ── 3. Lock-aware transactional brain_tokens pool (P-BRAINQUOTA-01) ─────────

interface BrainRow {
    grid_name: string;
    brain_did: string;
    operator_did: string | null;
    revoked: number;
    expires_at: number;
}

function makeLockAwareBrainPool(initialRows: BrainRow[]): { pool: Pool; rows: BrainRow[] } {
    const rows = initialRows.map((r) => ({ ...r }));
    const opLocks = new Map<string, Promise<void>>();
    const brainLocks = new Map<string, Promise<void>>();

    async function acquire(map: Map<string, Promise<void>>, key: string): Promise<() => void> {
        while (map.has(key)) {
            await map.get(key);
        }
        let release!: () => void;
        const p = new Promise<void>((resolve) => {
            release = () => {
                map.delete(key);
                resolve();
            };
        });
        map.set(key, p);
        return release;
    }

    const pool = {
        async getConnection(): Promise<PoolConnection> {
            const held: Array<() => void> = [];
            let staged: Array<{ gridName: string; brainDid: string; operatorDid: string }> = [];
            const unlock = (): void => {
                while (held.length > 0) {
                    const fn = held.pop();
                    fn?.();
                }
            };
            const conn = {
                async beginTransaction(): Promise<void> {
                    staged = [];
                },
                async commit(): Promise<void> {
                    for (const u of staged) {
                        const row = rows.find((r) => r.grid_name === u.gridName && r.brain_did === u.brainDid);
                        if (row && row.operator_did === null) {
                            row.operator_did = u.operatorDid;
                        }
                    }
                    staged = [];
                    unlock();
                },
                async rollback(): Promise<void> {
                    staged = [];
                    unlock();
                },
                release(): void {
                    unlock();
                },
                async query(sql: string, params: unknown[] = []): Promise<[unknown, unknown]> {
                    await Promise.resolve();
                    const nowS = Math.floor(Date.now() / 1000);
                    if (/SELECT\s+brain_did\s+FROM\s+brain_tokens/i.test(sql) && /FOR\s+UPDATE/i.test(sql)) {
                        const gridName = String(params[0]);
                        const operatorDid = String(params[1]);
                        held.push(await acquire(opLocks, `${gridName}:${operatorDid}`));
                        const active = rows
                            .filter(
                                (r) =>
                                    r.grid_name === gridName
                                    && r.operator_did === operatorDid
                                    && r.revoked === 0
                                    && r.expires_at > nowS,
                            )
                            .map((r) => ({ brain_did: r.brain_did }) as RowDataPacket);
                        return [active, {}];
                    }
                    if (/SELECT\s+operator_did\s+FROM\s+brain_tokens/i.test(sql) && /FOR\s+UPDATE/i.test(sql)) {
                        const gridName = String(params[0]);
                        const brainDid = String(params[1]);
                        held.push(await acquire(brainLocks, `${gridName}:${brainDid}`));
                        const found = rows
                            .filter((r) => r.grid_name === gridName && r.brain_did === brainDid)
                            .map((r) => ({ operator_did: r.operator_did }) as RowDataPacket);
                        return [found, {}];
                    }
                    if (/UPDATE\s+brain_tokens\s+SET\s+operator_did\s*=/i.test(sql)) {
                        const operatorDid = String(params[0]);
                        const gridName = String(params[1]);
                        const brainDid = String(params[2]);
                        const target = rows.find(
                            (r) => r.grid_name === gridName && r.brain_did === brainDid && r.operator_did === null,
                        );
                        if (!target) {
                            return [{ affectedRows: 0 } as ResultSetHeader, {}];
                        }
                        staged.push({ gridName, brainDid, operatorDid });
                        return [{ affectedRows: 1 } as ResultSetHeader, {}];
                    }
                    return [[], {}];
                },
            };
            return conn as unknown as PoolConnection;
        },
    } as unknown as Pool;

    return { pool, rows };
}

// ── Property Suites (10 seeds × 1,000 cases) ────────────────────────────────

describe('P-PROCBID-01 / P-GROUP-01 / P-BRAINQUOTA-01 — 10-seed PBT', () => {
    for (const seed of SEEDS) {
        it(`[seed=${seed}] P-PROCBID-01: placeBid rejects currentTick > deadline_tick and accepts timely open bids`, async () => {
            console.log(`[PBT] P-PROCBID-01 seed=${seed} runs=${RUNS_PER_SEED}`);
            await fc.assert(
                fc.asyncProperty(
                    fc.constantFrom<'open' | 'awarded' | 'cancelled'>('open', 'awarded', 'cancelled'),
                    fc.boolean(),
                    fc.integer({ min: 0, max: 200 }),
                    fc.integer({ min: 0, max: 250 }),
                    fc.bigInt({ min: 0n, max: 10_000n }),
                    async (status, hasParcel, deadlineTick, currentTick, priceWei) => {
                        const noticeId = makeUuid(1);
                        const bidId = makeUuid(2);
                        const { pool, bids } = makeProcurementPool([
                            {
                                notice_id: noticeId,
                                grid_name: 'genesis',
                                status,
                                deadline_tick: deadlineTick,
                                parcel_id: hasParcel ? 'genesis:civic:0001' : null,
                            },
                        ]);
                        const audit = new AuditChain();
                        const store = new ProcurementStore(pool, audit);

                        let errMsg: string | null = null;
                        try {
                            await store.placeBid({
                                gridName: 'genesis',
                                bidId,
                                noticeId,
                                bidderDid: 'did:civic:noesis:alice',
                                priceWei,
                                artifactSpec: '{"spec":"ok"}',
                                currentTick,
                            });
                        } catch (err) {
                            errMsg = (err as Error).message;
                        }

                        if (status !== 'open') {
                            expect(errMsg).toBe('notice_not_open');
                            expect(bids).toHaveLength(0);
                            expect(audit.query({ eventType: 'procurement.bid_placed' })).toHaveLength(0);
                        } else if (hasParcel) {
                            expect(errMsg).toBe('build_job_use_take');
                            expect(bids).toHaveLength(0);
                            expect(audit.query({ eventType: 'procurement.bid_placed' })).toHaveLength(0);
                        } else if (currentTick > deadlineTick) {
                            expect(errMsg).toBe('notice_expired');
                            expect(bids).toHaveLength(0);
                            expect(audit.query({ eventType: 'procurement.bid_placed' })).toHaveLength(0);
                        } else {
                            expect(errMsg).toBeNull();
                            expect(bids).toHaveLength(1);
                            expect(bids[0]?.created_at).toBeLessThanOrEqual(deadlineTick);
                            expect(audit.query({ eventType: 'procurement.bid_placed' })).toHaveLength(1);
                        }
                    },
                ),
                { seed, numRuns: RUNS_PER_SEED },
            );
        });

        it(`[seed=${seed}] P-GROUP-01: GroupStore listProjects & completeProject enforce grid isolation and single active->completed transition`, async () => {
            console.log(`[PBT] P-GROUP-01 seed=${seed} runs=${RUNS_PER_SEED}`);
            type Step =
                | { kind: 'complete'; callerGrid: 'genesis' | 'mars'; projectIdx: number; hashChar: 'a' | 'b'; tick: number }
                | { kind: 'abandon'; projectIdx: number }
                | { kind: 'list'; callerGrid: 'genesis' | 'mars' };

            const stepArb: fc.Arbitrary<Step> = fc.oneof(
                fc.record({
                    kind: fc.constant<'complete'>('complete'),
                    callerGrid: fc.constantFrom<'genesis' | 'mars'>('genesis', 'mars'),
                    projectIdx: fc.integer({ min: 0, max: 1 }),
                    hashChar: fc.constantFrom<'a' | 'b'>('a', 'b'),
                    tick: fc.integer({ min: 20, max: 200 }),
                }),
                fc.record({
                    kind: fc.constant<'abandon'>('abandon'),
                    projectIdx: fc.integer({ min: 0, max: 1 }),
                }),
                fc.record({
                    kind: fc.constant<'list'>('list'),
                    callerGrid: fc.constantFrom<'genesis' | 'mars'>('genesis', 'mars'),
                }),
            );

            await fc.assert(
                fc.asyncProperty(fc.array(stepArb, { minLength: 1, maxLength: 8 }), async (steps) => {
                    const { pool, rows } = makeGroupProjectsPool();
                    const audit = new AuditChain();
                    const stores = {
                        genesis: new GroupStore(pool, 'genesis'),
                        mars: new GroupStore(pool, 'mars'),
                    };
                    const groupId = 'shared:group:aegis';
                    const projectIds = [makeUuid(10), makeUuid(20)] as const;
                    const projectGrids = ['genesis', 'mars'] as const;

                    await stores.genesis.startProject(audit, {
                        groupId,
                        projectId: projectIds[0],
                        title: 'Genesis Proj',
                        tick: 10,
                    });
                    await stores.mars.startProject(audit, {
                        groupId,
                        projectId: projectIds[1],
                        title: 'Mars Proj',
                        tick: 11,
                    });

                    const completedSnapshot = new Map<string, { hash: string; tick: number }>();

                    for (const step of steps) {
                        if (step.kind === 'list') {
                            const listed = await stores[step.callerGrid].listProjects(groupId);
                            for (const item of listed) {
                                const row = rows.find((r) => r.project_id === item.projectId);
                                expect(row?.grid_name).toBe(step.callerGrid);
                            }
                            expect(listed).toHaveLength(1);
                        } else if (step.kind === 'abandon') {
                            const pid = projectIds[step.projectIdx]!;
                            const row = rows.find((r) => r.project_id === pid)!;
                            if (row.status === 'active') {
                                row.status = 'abandoned';
                            }
                        } else {
                            const pid = projectIds[step.projectIdx]!;
                            const ownerGrid = projectGrids[step.projectIdx]!;
                            const row = rows.find((r) => r.project_id === pid)!;
                            const wasActive = row.status === 'active';
                            const hash = step.hashChar.repeat(64);
                            const beforeAuditCount = audit.query({ eventType: 'group.project_completed' }).length;

                            let errMsg: string | null = null;
                            try {
                                await stores[step.callerGrid].completeProject(audit, {
                                    groupId,
                                    projectId: pid,
                                    blueprintHash: hash,
                                    tick: step.tick,
                                });
                            } catch (err) {
                                errMsg = (err as Error).message;
                            }

                            const afterAuditCount = audit.query({ eventType: 'group.project_completed' }).length;
                            if (step.callerGrid === ownerGrid && wasActive) {
                                expect(errMsg).toBeNull();
                                expect(afterAuditCount).toBe(beforeAuditCount + 1);
                                expect(row.status).toBe('completed');
                                completedSnapshot.set(pid, { hash, tick: step.tick });
                            } else {
                                expect(errMsg).toBe('project_not_active');
                                expect(afterAuditCount).toBe(beforeAuditCount);
                            }

                            // Completed rows must remain strictly immutable
                            const snap = completedSnapshot.get(pid);
                            if (snap) {
                                expect(row.status).toBe('completed');
                                expect(row.produced_blueprint_hash).toBe(snap.hash);
                                expect(row.completed_at_tick).toBe(snap.tick);
                            }
                        }
                    }

                    // Each project has at most one completion audit, iff status === 'completed'
                    const completedEvents = audit.query({ eventType: 'group.project_completed' });
                    for (const pid of projectIds) {
                        const row = rows.find((r) => r.project_id === pid)!;
                        const evCount = completedEvents.filter(
                            (e) => (e.payload as { project_id: string }).project_id === pid,
                        ).length;
                        expect(evCount).toBe(row.status === 'completed' ? 1 : 0);
                    }
                }),
                { seed, numRuns: RUNS_PER_SEED },
            );
        });

        it(`[seed=${seed}] P-BRAINQUOTA-01: claimBrainWithinQuota never exceeds limit under concurrent claim bursts`, async () => {
            console.log(`[PBT] P-BRAINQUOTA-01 seed=${seed} runs=${RUNS_PER_SEED}`);
            const FUTURE = Math.floor(Date.now() / 1000) + 7200;
            const OPS = ['did:noesis:human:op-a', 'did:noesis:human:op-b'] as const;
            const BRAINS = [
                'did:noesis:nous:b0',
                'did:noesis:nous:b1',
                'did:noesis:nous:b2',
                'did:noesis:nous:b3',
                'did:noesis:nous:b4',
            ] as const;

            await fc.assert(
                fc.asyncProperty(
                    fc.integer({ min: 0, max: 3 }),
                    fc.integer({ min: 0, max: 3 }),
                    fc.array(
                        fc.record({
                            opIdx: fc.integer({ min: 0, max: 1 }),
                            brainIdx: fc.integer({ min: 0, max: 4 }),
                        }),
                        { minLength: 2, maxLength: 8 },
                    ),
                    async (limitA, limitB, burst) => {
                        const limits = [limitA, limitB] as const;
                        const { pool, rows } = makeLockAwareBrainPool(
                            BRAINS.map((b) => ({
                                grid_name: 'genesis',
                                brain_did: b,
                                operator_did: null,
                                revoked: 0,
                                expires_at: FUTURE,
                            })),
                        );

                        const results = await Promise.all(
                            burst.map((req) =>
                                claimBrainWithinQuota(
                                    pool,
                                    'genesis',
                                    OPS[req.opIdx]!,
                                    BRAINS[req.brainIdx]!,
                                    limits[req.opIdx]!,
                                ),
                            ),
                        );

                        // Invariant 1: No operator ever exceeds its quota limit
                        for (let i = 0; i < OPS.length; i++) {
                            const owned = rows.filter((r) => r.operator_did === OPS[i]).length;
                            expect(owned).toBeLessThanOrEqual(limits[i]!);
                        }

                        // Invariant 2: Total ok results equals total claimed brains
                        const okCount = results.filter((r) => r.ok).length;
                        const claimedCount = rows.filter((r) => r.operator_did !== null).length;
                        expect(okCount).toBe(claimedCount);
                    },
                ),
                { seed, numRuns: RUNS_PER_SEED },
            );
        });
    }
});
