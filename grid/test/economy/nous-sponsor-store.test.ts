/**
 * Join-a-Grid S2 — NousSponsorStore (Type A pairing). A human owns/sponsors a Nous.
 * Private portal record; stateful transactional mock-pool unit tests (no DB).
 */
import { describe, it, expect, vi } from 'vitest';
import type { Pool, PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { NousAlreadyClaimedError, NousSponsorStore } from '../../src/economy/nous-sponsor-store.js';

interface SponsorRow {
    grid_name: string;
    human_did: string;
    nous_did: string;
    created_at: number;
}

/** Faithful in-memory transactional pool enforcing UNIQUE (grid_name, nous_did). */
function createInMemorySponsorPool() {
    const rows = new Map<string, SponsorRow>();
    const sqlLog: Array<{ sql: string; params: unknown[] }> = [];

    const key = (grid: string, nous: string): string => `${grid}\0${nous}`;

    const execQuery = async (sql: string, params: unknown[] = []): Promise<[unknown, unknown]> => {
        sqlLog.push({ sql, params });
        if (/SELECT human_did FROM nous_sponsors WHERE grid_name = \? AND nous_did = \?/i.test(sql)) {
            const row = rows.get(key(String(params[0]), String(params[1])));
            return [row ? [{ human_did: row.human_did }] : [], {}];
        }
        if (/INSERT INTO nous_sponsors/i.test(sql)) {
            const [gridName, humanDid, nousDid, createdAt] = params;
            const k = key(String(gridName), String(nousDid));
            if (rows.has(k)) {
                const dupErr = Object.assign(new Error('Duplicate entry'), { code: 'ER_DUP_ENTRY', errno: 1062 });
                throw dupErr;
            }
            rows.set(k, {
                grid_name: String(gridName),
                human_did: String(humanDid),
                nous_did: String(nousDid),
                created_at: Number(createdAt),
            });
            return [{ affectedRows: 1 } as ResultSetHeader, {}];
        }
        if (/DELETE FROM nous_sponsors WHERE grid_name = \? AND human_did = \? AND nous_did = \?/i.test(sql)) {
            const k = key(String(params[0]), String(params[2]));
            const existing = rows.get(k);
            if (existing && existing.human_did === String(params[1])) {
                rows.delete(k);
                return [{ affectedRows: 1 } as ResultSetHeader, {}];
            }
            return [{ affectedRows: 0 } as ResultSetHeader, {}];
        }
        if (/SELECT nous_did FROM nous_sponsors WHERE grid_name = \? AND human_did = \?/i.test(sql)) {
            const grid = String(params[0]);
            const human = String(params[1]);
            const out = [...rows.values()]
                .filter((r) => r.grid_name === grid && r.human_did === human)
                .map((r) => ({ nous_did: r.nous_did }));
            return [out, {}];
        }
        if (/SELECT 1 FROM nous_sponsors WHERE grid_name = \? AND human_did = \? AND nous_did = \?/i.test(sql)) {
            const existing = rows.get(key(String(params[0]), String(params[2])));
            return [existing && existing.human_did === String(params[1]) ? [{ '1': 1 }] : [], {}];
        }
        if (/FROM (mobility_records|type_b_registry|nous_registrations|brain_tokens)/i.test(sql)) {
            return [[], {}];
        }
        throw new Error(`Unexpected SQL in test pool: ${sql}`);
    };

    const pool = {
        query: vi.fn((sql: string, params?: unknown[]) => execQuery(sql, params)),
        getConnection: vi.fn(async () => {
            const conn = {
                beginTransaction: vi.fn(async () => undefined),
                commit: vi.fn(async () => undefined),
                rollback: vi.fn(async () => undefined),
                release: vi.fn(() => undefined),
                query: vi.fn((sql: string, params?: unknown[]) => execQuery(sql, params)),
            };
            return conn as unknown as PoolConnection;
        }),
    } as unknown as Pool;

    return { pool, rows, sqlLog };
}

describe('NousSponsorStore', () => {
    it('claim locks with FOR UPDATE and INSERTs the pairing on an unclaimed Nous', async () => {
        const { pool, sqlLog } = createInMemorySponsorPool();
        const store = new NousSponsorStore(pool);

        await store.claim('genesis', 'did:noesis:human:h1', 'did:noesis:nous:alice', 5);

        expect(sqlLog.some((c) => /SELECT human_did FROM nous_sponsors .* FOR UPDATE/i.test(c.sql))).toBe(true);
        expect(sqlLog.some((c) => /INSERT INTO nous_sponsors/i.test(c.sql))).toBe(true);
        expect(await store.owns('genesis', 'did:noesis:human:h1', 'did:noesis:nous:alice')).toBe(true);
        expect(await store.sponsorOf('genesis', 'did:noesis:nous:alice')).toBe('did:noesis:human:h1');
    });

    it('same human re-claiming is idempotent (no error, no duplicate row)', async () => {
        const { pool, rows } = createInMemorySponsorPool();
        const store = new NousSponsorStore(pool);

        await store.claim('genesis', 'did:noesis:human:h1', 'did:noesis:nous:alice', 5);
        await expect(
            store.claim('genesis', 'did:noesis:human:h1', 'did:noesis:nous:alice', 9),
        ).resolves.toBeUndefined();

        expect(rows.size).toBe(1);
        expect(await store.sponsorOf('genesis', 'did:noesis:nous:alice')).toBe('did:noesis:human:h1');
    });

    it('rejects cross-human hijack with NousAlreadyClaimedError and preserves original owner', async () => {
        const { pool } = createInMemorySponsorPool();
        const store = new NousSponsorStore(pool);

        await store.claim('genesis', 'did:noesis:human:h1', 'did:noesis:nous:alice', 5);

        await expect(
            store.claim('genesis', 'did:noesis:human:h2', 'did:noesis:nous:alice', 6),
        ).rejects.toMatchObject({
            name: 'NousAlreadyClaimedError',
            code: 'nous_already_claimed',
        });

        expect(await store.owns('genesis', 'did:noesis:human:h1', 'did:noesis:nous:alice')).toBe(true);
        expect(await store.owns('genesis', 'did:noesis:human:h2', 'did:noesis:nous:alice')).toBe(false);
        expect(await store.sponsorOf('genesis', 'did:noesis:nous:alice')).toBe('did:noesis:human:h1');
    });

    it('handles ER_DUP_ENTRY race cleanly (rejects other human, succeeds for same human)', async () => {
        // Simulate a concurrent race: SELECT ... FOR UPDATE sees 0 rows, INSERT throws ER_DUP_ENTRY,
        // and sponsorOf reveals the committed winner.
        const makeRacingPool = (committedWinner: string): Pool => {
            const conn = {
                beginTransaction: vi.fn(async () => undefined),
                commit: vi.fn(async () => undefined),
                rollback: vi.fn(async () => undefined),
                release: vi.fn(() => undefined),
                query: vi.fn(async (sql: string) => {
                    if (/FOR UPDATE/i.test(sql)) return [[] as RowDataPacket[], {}];
                    if (/INSERT INTO nous_sponsors/i.test(sql)) {
                        throw Object.assign(new Error('Duplicate entry'), { code: 'ER_DUP_ENTRY', errno: 1062 });
                    }
                    return [[] as RowDataPacket[], {}];
                }),
            } as unknown as PoolConnection;

            return {
                getConnection: vi.fn(async () => conn),
                query: vi.fn(async () => [[{ human_did: committedWinner }] as RowDataPacket[], {}]),
            } as unknown as Pool;
        };

        // Other human won the race -> throws NousAlreadyClaimedError
        await expect(
            new NousSponsorStore(makeRacingPool('did:noesis:human:h1')).claim(
                'genesis', 'did:noesis:human:h2', 'did:noesis:nous:alice', 10,
            ),
        ).rejects.toBeInstanceOf(NousAlreadyClaimedError);

        // Same human won the race -> idempotent success
        await expect(
            new NousSponsorStore(makeRacingPool('did:noesis:human:h1')).claim(
                'genesis', 'did:noesis:human:h1', 'did:noesis:nous:alice', 10,
            ),
        ).resolves.toBeUndefined();
    });

    it('release removes only the current owner and allows clean re-claim', async () => {
        const { pool } = createInMemorySponsorPool();
        const store = new NousSponsorStore(pool);

        await store.claim('genesis', 'did:noesis:human:h1', 'did:noesis:nous:alice', 5);
        // Non-owner cannot release
        expect(await store.release('genesis', 'did:noesis:human:h2', 'did:noesis:nous:alice')).toBe(false);
        expect(await store.owns('genesis', 'did:noesis:human:h1', 'did:noesis:nous:alice')).toBe(true);

        // Owner releases
        expect(await store.release('genesis', 'did:noesis:human:h1', 'did:noesis:nous:alice')).toBe(true);
        expect(await store.sponsorOf('genesis', 'did:noesis:nous:alice')).toBeNull();

        // New human can now claim cleanly
        await store.claim('genesis', 'did:noesis:human:h2', 'did:noesis:nous:alice', 12);
        expect(await store.owns('genesis', 'did:noesis:human:h2', 'did:noesis:nous:alice')).toBe(true);
        expect(await store.owns('genesis', 'did:noesis:human:h1', 'did:noesis:nous:alice')).toBe(false);
    });

    it('sponsorsOf returns the owned Nous existence-DIDs scoped to the grid', async () => {
        const { pool } = createInMemorySponsorPool();
        const store = new NousSponsorStore(pool);

        await store.claim('genesis', 'did:noesis:human:h1', 'did:noesis:nous:alice', 1);
        await store.claim('genesis', 'did:noesis:human:h1', 'did:noesis:nous:bob', 2);
        await store.claim('moon', 'did:noesis:human:h2', 'did:noesis:nous:alice', 3);

        expect(await store.sponsorsOf('genesis', 'did:noesis:human:h1'))
            .toEqual(['did:noesis:nous:alice', 'did:noesis:nous:bob']);
        expect(await store.sponsorOf('moon', 'did:noesis:nous:alice')).toBe('did:noesis:human:h2');
    });
});
