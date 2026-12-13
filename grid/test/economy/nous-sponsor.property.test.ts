/**
 * P-SPONSOR-01..04 — Stateful & route property tests for NousSponsorStore
 * and POST /api/v1/portal/nous/:nousId/claim (Class A, 10 seeds × 1,000 cases).
 *
 * Exercises the real NousSponsorStore over a faithful transactional in-memory pool
 * enforcing UNIQUE (grid_name, nous_did), SELECT ... FOR UPDATE, and ER_DUP_ENTRY
 * concurrent race recovery, plus the real Fastify Portal claim route.
 */
import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import type { Pool, PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import Fastify from 'fastify';
import cookiePlugin from '@fastify/cookie';
import { COOKIE_NAME, startSession } from '../../src/api/portal/auth.js';
import { registerPortalJoinGridRoutes } from '../../src/api/routes/portal-join-grid.js';
import type { GridServices } from '../../src/api/server.js';
import { NousAlreadyClaimedError, NousSponsorStore } from '../../src/economy/nous-sponsor-store.js';

const SEEDS = [
    20261213, 20261214, 20261215, 20261216, 20261217,
    20261218, 20261219, 20261220, 20261221, 20261222,
] as const;

const CASES_PER_SEED = 1000;

const GRIDS = ['genesis', 'moon', 'mars'] as const;
const HUMANS = [
    'did:noesis:human:0x1111',
    'did:noesis:human:0x2222',
    'did:noesis:human:0x3333',
] as const;
const NOUS_DIDS = [
    'did:noesis:nous:alpha',
    'did:noesis:nous:beta',
    'did:noesis:nous:gamma',
] as const;

interface SponsorRow {
    grid_name: string;
    human_did: string;
    nous_did: string;
    created_at: number;
}

interface TransactionalSponsorPool {
    pool: Pool;
    rowList: () => SponsorRow[];
    forUpdateCount: () => number;
}

/**
 * Faithful transactional in-memory pool enforcing:
 * - PRIMARY KEY (grid_name, human_did, nous_did)
 * - UNIQUE KEY uq_nous_sponsors_grid_nous (grid_name, nous_did) (migration v113)
 * - Explicit beginTransaction / commit / rollback isolation
 * - Optional race-injection mode where SELECT ... FOR UPDATE sees 0 rows while INSERT hits ER_DUP_ENTRY
 */
function createTransactionalSponsorPool(opts?: { simulateRaceOnce?: boolean }): TransactionalSponsorPool {
    let committed = new Map<string, SponsorRow>();
    let forUpdateSeen = 0;
    let simulateRace = opts?.simulateRaceOnce ?? false;

    const k = (g: string, n: string): string => `${g}\0${n}`;

    const runOnState = (
        state: Map<string, SponsorRow>,
        sql: string,
        params: readonly unknown[],
        isConn: boolean,
    ): [unknown, unknown] => {
        if (/SELECT human_did FROM nous_sponsors WHERE grid_name = \? AND nous_did = \?/i.test(sql)) {
            if (/FOR UPDATE/i.test(sql)) forUpdateSeen += 1;
            const row = state.get(k(String(params[0]), String(params[1])));
            if (isConn && /FOR UPDATE/i.test(sql) && simulateRace && row) {
                simulateRace = false;
                return [[], {}];
            }
            return [row ? [{ human_did: row.human_did }] : [], {}];
        }
        if (/INSERT INTO nous_sponsors/i.test(sql)) {
            const gridName = String(params[0]);
            const humanDid = String(params[1]);
            const nousDid = String(params[2]);
            const createdAt = Number(params[3]);
            const key = k(gridName, nousDid);
            if (state.has(key)) {
                const err = Object.assign(new Error('Duplicate entry for key uq_nous_sponsors_grid_nous'), {
                    code: 'ER_DUP_ENTRY',
                    errno: 1062,
                });
                throw err;
            }
            state.set(key, { grid_name: gridName, human_did: humanDid, nous_did: nousDid, created_at: createdAt });
            return [{ affectedRows: 1 } as ResultSetHeader, {}];
        }
        if (/DELETE FROM nous_sponsors WHERE grid_name = \? AND human_did = \? AND nous_did = \?/i.test(sql)) {
            const key = k(String(params[0]), String(params[2]));
            const existing = state.get(key);
            if (existing && existing.human_did === String(params[1])) {
                state.delete(key);
                return [{ affectedRows: 1 } as ResultSetHeader, {}];
            }
            return [{ affectedRows: 0 } as ResultSetHeader, {}];
        }
        if (/SELECT nous_did FROM nous_sponsors WHERE grid_name = \? AND human_did = \?/i.test(sql)) {
            const gridName = String(params[0]);
            const humanDid = String(params[1]);
            const list: { nous_did: string }[] = [];
            for (const row of state.values()) {
                if (row.grid_name === gridName && row.human_did === humanDid) {
                    list.push({ nous_did: row.nous_did });
                }
            }
            return [list, {}];
        }
        if (/SELECT 1 FROM nous_sponsors WHERE grid_name = \? AND human_did = \? AND nous_did = \?/i.test(sql)) {
            const existing = state.get(k(String(params[0]), String(params[2])));
            return [existing && existing.human_did === String(params[1]) ? [{ '1': 1 }] : [], {}];
        }
        if (/FROM (mobility_records|type_b_registry|nous_registrations|brain_tokens)/i.test(sql)) {
            return [[], {}];
        }
        throw new Error(`Unsupported SQL in property test pool: ${sql}`);
    };

    const pool = {
        query: async (sql: string, params: readonly unknown[] = []): Promise<[RowDataPacket[], unknown]> => {
            return runOnState(committed, sql, params, false) as [RowDataPacket[], unknown];
        },
        getConnection: async (): Promise<PoolConnection> => {
            let txState: Map<string, SponsorRow> | null = null;
            const conn = {
                beginTransaction: async () => {
                    txState = new Map(committed);
                },
                commit: async () => {
                    if (txState) {
                        committed = txState;
                        txState = null;
                    }
                },
                rollback: async () => {
                    txState = null;
                },
                release: () => {
                    txState = null;
                },
                query: async (sql: string, params: readonly unknown[] = []): Promise<[RowDataPacket[], unknown]> => {
                    const target = txState ?? committed;
                    return runOnState(target, sql, params, true) as [RowDataPacket[], unknown];
                },
            };
            return conn as unknown as PoolConnection;
        },
    } as unknown as Pool;

    return {
        pool,
        rowList: () => [...committed.values()],
        forUpdateCount: () => forUpdateSeen,
    };
}

type Op =
    | { kind: 'claim'; grid: string; human: string; nous: string; tick: number; race: boolean }
    | { kind: 'release'; grid: string; human: string; nous: string };

const opArb: fc.Arbitrary<Op> = fc.oneof(
    fc.record({
        kind: fc.constant('claim' as const),
        grid: fc.constantFrom(...GRIDS),
        human: fc.constantFrom(...HUMANS),
        nous: fc.constantFrom(...NOUS_DIDS),
        tick: fc.integer({ min: 1, max: 10_000 }),
        race: fc.boolean(),
    }),
    fc.record({
        kind: fc.constant('release' as const),
        grid: fc.constantFrom(...GRIDS),
        human: fc.constantFrom(...HUMANS),
        nous: fc.constantFrom(...NOUS_DIDS),
    }),
);

describe('P-SPONSOR-01..04 — NousSponsorStore stateful property tests (10 seeds × 1,000 cases)', () => {
    for (const seed of SEEDS) {
        it(`seed=${seed}: single owner, hijack rejection, idempotent self-claim, and owner-only release hold across 1,000 sequences`, async () => {
            console.log(`[P-SPONSOR-01..04] running stateful store PBT seed=${seed} numRuns=${CASES_PER_SEED}`);
            await fc.assert(
                fc.asyncProperty(fc.array(opArb, { minLength: 1, maxLength: 16 }), async (ops) => {
                    const harness = createTransactionalSponsorPool();
                    const store = new NousSponsorStore(harness.pool);
                    // Independent reference model: Map<`${grid}\0${nous}`, humanDid>
                    const refOwner = new Map<string, string>();

                    for (const op of ops) {
                        const slotKey = `${op.grid}\0${op.nous}`;
                        const existingOwner = refOwner.get(slotKey);

                        if (op.kind === 'claim') {
                            if (existingOwner === undefined) {
                                // Unclaimed: claim must succeed and establish op.human as sole owner
                                await store.claim(op.grid, op.human, op.nous, op.tick);
                                refOwner.set(slotKey, op.human);
                            } else if (existingOwner === op.human) {
                                // P-SPONSOR-03: same-human re-claim is idempotent
                                await store.claim(op.grid, op.human, op.nous, op.tick);
                            } else {
                                // P-SPONSOR-02: cross-human hijack MUST throw NousAlreadyClaimedError
                                let caught: unknown = null;
                                try {
                                    await store.claim(op.grid, op.human, op.nous, op.tick);
                                } catch (err) {
                                    caught = err;
                                }
                                expect(caught).toBeInstanceOf(NousAlreadyClaimedError);
                                expect((caught as NousAlreadyClaimedError).code).toBe('nous_already_claimed');
                            }
                        } else {
                            // P-SPONSOR-04: release removes only if op.human is the current owner
                            const removed = await store.release(op.grid, op.human, op.nous);
                            if (existingOwner === op.human) {
                                expect(removed).toBe(true);
                                refOwner.delete(slotKey);
                            } else {
                                expect(removed).toBe(false);
                            }
                        }

                        // P-SPONSOR-01: Single owner per (grid, nous) and exact agreement with reference model
                        const currentOwner = refOwner.get(slotKey) ?? null;
                        expect(await store.sponsorOf(op.grid, op.nous)).toBe(currentOwner);
                        let ownerCount = 0;
                        for (const h of HUMANS) {
                            const owns = await store.owns(op.grid, h, op.nous);
                            expect(owns).toBe(currentOwner === h);
                            if (owns) ownerCount += 1;
                        }
                        expect(ownerCount).toBeLessThanOrEqual(1);
                    }

                    // Table-wide uniqueness check: no duplicate (grid_name, nous_did) rows
                    const seenSlots = new Set<string>();
                    for (const r of harness.rowList()) {
                        const key = `${r.grid_name}\0${r.nous_did}`;
                        expect(seenSlots.has(key)).toBe(false);
                        seenSlots.add(key);
                        expect(refOwner.get(key)).toBe(r.human_did);
                    }
                    expect(seenSlots.size).toBe(refOwner.size);
                }),
                { seed, numRuns: CASES_PER_SEED },
            );
        });
    }

    it('ER_DUP_ENTRY race recovery: concurrent claim race rejects hijack and allows idempotent self-race across all 10 seeds', async () => {
        for (const seed of SEEDS) {
            console.log(`[P-SPONSOR-01..03] running ER_DUP_ENTRY race PBT seed=${seed} numRuns=${CASES_PER_SEED}`);
            await fc.assert(
                fc.asyncProperty(
                    fc.constantFrom(...GRIDS),
                    fc.constantFrom(...HUMANS),
                    fc.constantFrom(...HUMANS),
                    fc.constantFrom(...NOUS_DIDS),
                    fc.integer({ min: 1, max: 5000 }),
                    async (grid, initialOwner, racer, nous, tick) => {
                        const harness = createTransactionalSponsorPool({ simulateRaceOnce: true });
                        const store = new NousSponsorStore(harness.pool);
                        await store.claim(grid, initialOwner, nous, tick);

                        if (racer === initialOwner) {
                            await expect(store.claim(grid, racer, nous, tick + 1)).resolves.toBeUndefined();
                        } else {
                            await expect(store.claim(grid, racer, nous, tick + 1)).rejects.toBeInstanceOf(
                                NousAlreadyClaimedError,
                            );
                        }
                        expect(await store.sponsorOf(grid, nous)).toBe(initialOwner);
                        expect(await store.owns(grid, initialOwner, nous)).toBe(true);
                        if (racer !== initialOwner) {
                            expect(await store.owns(grid, racer, nous)).toBe(false);
                        }
                    },
                ),
                { seed, numRuns: CASES_PER_SEED },
            );
        }
    });

    it('HTTP route POST /api/v1/portal/nous/:nousId/claim enforces 200 vs 409 nous_already_claimed across generated actor sequences', async () => {
        const harness = createTransactionalSponsorPool();
        const app = Fastify({ logger: false });
        await app.register(cookiePlugin);
        const services = {
            gridName: 'genesis',
            pool: harness.pool,
            currentTick: () => 42,
        } as unknown as GridServices;
        registerPortalJoinGridRoutes(app, services);

        const cookies = new Map<string, string>();
        for (const h of HUMANS) {
            cookies.set(h, await startSession({ did: h, eth_address: '0xabc', grid_name: 'genesis' }, 3600));
        }

        try {
            const store = new NousSponsorStore(harness.pool);
            const expectedOwner = new Map<string, string>();
            console.log(`[P-SPONSOR-01..03] running HTTP route PBT seed=20261213 numRuns=${CASES_PER_SEED}`);

            await fc.assert(
                fc.asyncProperty(
                    fc.constantFrom(...HUMANS),
                    fc.constantFrom(...NOUS_DIDS),
                    async (human, nous) => {
                        const cookie = cookies.get(human)!;
                        const res = await app.inject({
                            method: 'POST',
                            url: `/api/v1/portal/nous/${nous}/claim`,
                            cookies: { [COOKIE_NAME]: cookie },
                        });
                        const current = expectedOwner.get(nous);
                        if (current === undefined) {
                            expect(res.statusCode).toBe(200);
                            expectedOwner.set(nous, human);
                        } else if (current === human) {
                            expect(res.statusCode).toBe(200);
                        } else {
                            expect(res.statusCode).toBe(409);
                            expect(res.json()).toMatchObject({ error: 'nous_already_claimed' });
                            expect(await store.owns('genesis', human, nous)).toBe(false);
                            expect(await store.owns('genesis', current, nous)).toBe(true);
                        }
                    },
                ),
                { seed: 20261213, numRuns: CASES_PER_SEED },
            );
        } finally {
            await app.close();
        }
    });
});
