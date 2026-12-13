/**
 * Transactional quota + claim tests for claimBrainWithinQuota (P-BRAINQUOTA-01 / D-39-06).
 *
 * Exercises the real `claimBrainWithinQuota` against an in-memory lock-aware pool
 * that enforces `FOR UPDATE` serialization and transaction commit/rollback semantics,
 * verifying that concurrent claims by the same operator can never exceed the quota.
 */
import { describe, it, expect } from 'vitest';
import type { Pool, PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { claimBrainWithinQuota } from '../../src/operator/data/operator-brain-store.js';

interface BrainRow {
    grid_name: string;
    brain_did: string;
    operator_did: string | null;
    revoked: number;
    expires_at: number;
}

/**
 * Lock-aware transactional mock Pool for `brain_tokens`.
 * Serializes `FOR UPDATE` locks per `(grid_name, operator_did)` so concurrent
 * transactions interleave realistically while respecting InnoDB row/gap locks.
 */
function makeTransactionalBrainPool(initialRows: BrainRow[]): {
    pool: Pool;
    rows: BrainRow[];
    queries: string[];
} {
    const rows = initialRows.map((r) => ({ ...r }));
    const queries: string[] = [];
    const operatorLocks = new Map<string, Promise<void>>();
    const brainLocks = new Map<string, Promise<void>>();

    async function acquireLock(map: Map<string, Promise<void>>, key: string): Promise<() => void> {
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
            const heldReleases: Array<() => void> = [];
            let snapshot: BrainRow[] | null = null;
            let stagedUpdates: Array<{ gridName: string; brainDid: string; operatorDid: string }> = [];

            const releaseAllLocks = (): void => {
                while (heldReleases.length > 0) {
                    const rel = heldReleases.pop();
                    rel?.();
                }
            };

            const conn = {
                async beginTransaction(): Promise<void> {
                    snapshot = rows.map((r) => ({ ...r }));
                    stagedUpdates = [];
                },
                async commit(): Promise<void> {
                    for (const u of stagedUpdates) {
                        const row = rows.find((r) => r.grid_name === u.gridName && r.brain_did === u.brainDid);
                        if (row && row.operator_did === null) {
                            row.operator_did = u.operatorDid;
                        }
                    }
                    stagedUpdates = [];
                    snapshot = null;
                    releaseAllLocks();
                },
                async rollback(): Promise<void> {
                    stagedUpdates = [];
                    snapshot = null;
                    releaseAllLocks();
                },
                release(): void {
                    releaseAllLocks();
                },
                async query(sql: string, params: unknown[] = []): Promise<[unknown, unknown]> {
                    queries.push(sql);
                    // Simulate async DB round-trip so concurrent callers genuinely interleave
                    await Promise.resolve();
                    const nowS = Math.floor(Date.now() / 1000);

                    if (/SELECT\s+brain_did\s+FROM\s+brain_tokens/i.test(sql) && /FOR\s+UPDATE/i.test(sql)) {
                        const gridName = String(params[0]);
                        const operatorDid = String(params[1]);
                        const rel = await acquireLock(operatorLocks, `${gridName}:${operatorDid}`);
                        heldReleases.push(rel);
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
                        const rel = await acquireLock(brainLocks, `${gridName}:${brainDid}`);
                        heldReleases.push(rel);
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
                        if (snapshot !== null) {
                            stagedUpdates.push({ gridName, brainDid, operatorDid });
                        } else {
                            target.operator_did = operatorDid;
                        }
                        return [{ affectedRows: 1 } as ResultSetHeader, {}];
                    }

                    return [[], {}];
                },
            };

            return conn as unknown as PoolConnection;
        },
    } as unknown as Pool;

    return { pool, rows, queries };
}

describe('claimBrainWithinQuota — transactional TOCTOU guard (P-BRAINQUOTA-01)', () => {
    const GRID = 'genesis';
    const OP = 'did:noesis:human:op-1';
    const FUTURE = Math.floor(Date.now() / 1000) + 3600;

    it('uses FOR UPDATE locking inside a transaction and prevents concurrent claims from exceeding quota', async () => {
        const { pool, rows, queries } = makeTransactionalBrainPool([
            { grid_name: GRID, brain_did: 'did:noesis:nous:b1', operator_did: null, revoked: 0, expires_at: FUTURE },
            { grid_name: GRID, brain_did: 'did:noesis:nous:b2', operator_did: null, revoked: 0, expires_at: FUTURE },
            { grid_name: GRID, brain_did: 'did:noesis:nous:b3', operator_did: null, revoked: 0, expires_at: FUTURE },
        ]);

        // Fire 3 concurrent claims with quota limit = 2
        const results = await Promise.all([
            claimBrainWithinQuota(pool, GRID, OP, 'did:noesis:nous:b1', 2),
            claimBrainWithinQuota(pool, GRID, OP, 'did:noesis:nous:b2', 2),
            claimBrainWithinQuota(pool, GRID, OP, 'did:noesis:nous:b3', 2),
        ]);

        const okCount = results.filter((r) => r.ok).length;
        const quotaCount = results.filter((r) => !r.ok && r.reason === 'quota_exceeded').length;
        expect(okCount).toBe(2);
        expect(quotaCount).toBe(1);
        expect(rows.filter((r) => r.operator_did === OP)).toHaveLength(2);
        expect(queries.some((q) => /FOR\s+UPDATE/i.test(q))).toBe(true);
    });

    it('rejects already-claimed brain with already_claimed without consuming quota', async () => {
        const { pool, rows } = makeTransactionalBrainPool([
            { grid_name: GRID, brain_did: 'did:noesis:nous:b1', operator_did: 'did:noesis:human:other', revoked: 0, expires_at: FUTURE },
            { grid_name: GRID, brain_did: 'did:noesis:nous:b2', operator_did: null, revoked: 0, expires_at: FUTURE },
        ]);

        const r1 = await claimBrainWithinQuota(pool, GRID, OP, 'did:noesis:nous:b1', 1);
        expect(r1).toEqual({ ok: false, reason: 'already_claimed' });

        const r2 = await claimBrainWithinQuota(pool, GRID, OP, 'did:noesis:nous:b2', 1);
        expect(r2).toEqual({ ok: true });
        expect(rows.filter((r) => r.operator_did === OP)).toHaveLength(1);
    });

    it('rejects all claims when quota limit is 0', async () => {
        const { pool, rows } = makeTransactionalBrainPool([
            { grid_name: GRID, brain_did: 'did:noesis:nous:b1', operator_did: null, revoked: 0, expires_at: FUTURE },
        ]);

        const r = await claimBrainWithinQuota(pool, GRID, OP, 'did:noesis:nous:b1', 0);
        expect(r).toEqual({ ok: false, reason: 'quota_exceeded', current: 0, limit: 0 });
        expect(rows[0]?.operator_did).toBeNull();
    });
});
