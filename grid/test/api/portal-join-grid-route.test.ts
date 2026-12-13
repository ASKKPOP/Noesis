/**
 * Join-a-Grid S2 + S3 routes.
 *
 *   POST /api/v1/portal/nous/:nousId/claim   — human claims/owns a Nous (cookie auth)
 *   GET  /api/v1/portal/nous                 — the Nous a human owns
 *   POST /api/v1/portal/grid-recommendations — recommend a Grid to your owned Nous
 *   GET  /api/v1/civic/grid-recommendations  — a Nous reads its own recommendations
 *
 * User-side routes auth via the Portal session cookie; the Nous-read route auths as
 * civic_member and maps civic→existence. Private stores (allowlist +0).
 */
import { describe, it, expect, vi } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import type { Pool, PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { buildServer } from '../../src/api/server.js';
import { WorldClock } from '../../src/clock/ticker.js';
import { SpatialMap } from '../../src/space/map.js';
import { LogosEngine } from '../../src/logos/engine.js';
import { AuditChain } from '../../src/audit/chain.js';
import { COOKIE_NAME, startSession } from '../../src/api/portal/auth.js';
import { registerPortalJoinGridRoutes } from '../../src/api/routes/portal-join-grid.js';
import type { GridServices } from '../../src/api/server.js';
import type { DIDContext } from '../../src/api/preHandlers/types.js';
import { NousSponsorStore } from '../../src/economy/nous-sponsor-store.js';

const HUMAN_A = 'did:noesis:human:0xabc';
const HUMAN_B = 'did:noesis:human:0xdef';
const NOUS = 'did:noesis:nous:alice';

async function cookie(did = HUMAN_A): Promise<string> {
    return startSession({ did, eth_address: '0xabc', grid_name: 'genesis' }, 3600);
}

function poolReturning(rows: unknown[]): Pool {
    const query = vi.fn().mockResolvedValue([rows as RowDataPacket[], {}]);
    const conn = {
        beginTransaction: vi.fn(async () => undefined),
        commit: vi.fn(async () => undefined),
        rollback: vi.fn(async () => undefined),
        release: vi.fn(() => undefined),
        query,
    } as unknown as PoolConnection;
    return {
        query,
        getConnection: vi.fn(async () => conn),
    } as unknown as Pool;
}

/** Stateful transactional mock pool enforcing UNIQUE (grid_name, nous_did) for claim/ownership tests. */
function statefulSponsorPool(): Pool {
    const sponsors = new Map<string, string>(); // `${grid}\0${nous}` -> humanDid
    const exec = async (sql: string, params: unknown[] = []): Promise<[unknown, unknown]> => {
        if (/SELECT human_did FROM nous_sponsors WHERE grid_name = \? AND nous_did = \?/i.test(sql)) {
            const owner = sponsors.get(`${String(params[0])}\0${String(params[1])}`);
            return [owner ? [{ human_did: owner }] : [], {}];
        }
        if (/INSERT INTO nous_sponsors/i.test(sql)) {
            const k = `${String(params[0])}\0${String(params[2])}`;
            if (sponsors.has(k)) {
                throw Object.assign(new Error('Duplicate entry'), { code: 'ER_DUP_ENTRY', errno: 1062 });
            }
            sponsors.set(k, String(params[1]));
            return [{ affectedRows: 1 } as ResultSetHeader, {}];
        }
        if (/SELECT 1 FROM nous_sponsors WHERE grid_name = \? AND human_did = \? AND nous_did = \?/i.test(sql)) {
            const owner = sponsors.get(`${String(params[0])}\0${String(params[2])}`);
            return [owner === String(params[1]) ? [{ '1': 1 }] : [], {}];
        }
        if (/SELECT nous_did FROM nous_sponsors WHERE grid_name = \? AND human_did = \?/i.test(sql)) {
            const prefix = `${String(params[0])}\0`;
            const human = String(params[1]);
            const out: { nous_did: string }[] = [];
            for (const [k, owner] of sponsors.entries()) {
                if (k.startsWith(prefix) && owner === human) out.push({ nous_did: k.slice(prefix.length) });
            }
            return [out, {}];
        }
        return [[], {}];
    };
    const conn = {
        beginTransaction: vi.fn(async () => undefined),
        commit: vi.fn(async () => undefined),
        rollback: vi.fn(async () => undefined),
        release: vi.fn(() => undefined),
        query: vi.fn((sql: string, params?: unknown[]) => exec(sql, params)),
    } as unknown as PoolConnection;
    return {
        query: vi.fn((sql: string, params?: unknown[]) => exec(sql, params)),
        getConnection: vi.fn(async () => conn),
    } as unknown as Pool;
}

function makeApp(pool?: Pool): FastifyInstance {
    return buildServer({
        clock: new WorldClock({ tickRateMs: 100_000 }), space: new SpatialMap(),
        logos: new LogosEngine(), audit: new AuditChain(), gridName: 'genesis',
        pool: pool as never, currentTick: () => 5,
    });
}

describe('S2 — POST /api/v1/portal/nous/:nousId/claim', () => {
    it('claims ownership of a Nous and INSERTs the pairing', async () => {
        const pool = poolReturning([]);
        const app = makeApp(pool);
        const res = await app.inject({ method: 'POST', url: `/api/v1/portal/nous/${NOUS}/claim`, cookies: { [COOKIE_NAME]: await cookie() } });
        expect(res.statusCode).toBe(200);
        expect(res.json()).toMatchObject({ ok: true, human_did: HUMAN_A, nous_did: NOUS });
        const insert = (pool.query as ReturnType<typeof vi.fn>).mock.calls.find((c) => /INSERT INTO nous_sponsors/i.test(c[0]));
        expect((insert![1] as unknown[]).map(String)).toEqual(expect.arrayContaining([HUMAN_A, NOUS]));
        await app.close();
    });

    it('returns 409 nous_already_claimed when another human tries to hijack an owned Nous, and allows idempotent self-reclaim', async () => {
        const pool = statefulSponsorPool();
        const app = makeApp(pool);
        const store = new NousSponsorStore(pool);

        // humanA claims NOUS -> 200
        const first = await app.inject({
            method: 'POST',
            url: `/api/v1/portal/nous/${NOUS}/claim`,
            cookies: { [COOKIE_NAME]: await cookie(HUMAN_A) },
        });
        expect(first.statusCode).toBe(200);
        expect(await store.owns('genesis', HUMAN_A, NOUS)).toBe(true);

        // humanA re-claims NOUS -> 200 (idempotent)
        const reclaim = await app.inject({
            method: 'POST',
            url: `/api/v1/portal/nous/${NOUS}/claim`,
            cookies: { [COOKIE_NAME]: await cookie(HUMAN_A) },
        });
        expect(reclaim.statusCode).toBe(200);
        expect(reclaim.json()).toMatchObject({ ok: true, human_did: HUMAN_A, nous_did: NOUS });

        // humanB tries to hijack NOUS -> 409 nous_already_claimed
        const hijack = await app.inject({
            method: 'POST',
            url: `/api/v1/portal/nous/${NOUS}/claim`,
            cookies: { [COOKIE_NAME]: await cookie(HUMAN_B) },
        });
        expect(hijack.statusCode).toBe(409);
        expect(hijack.json()).toMatchObject({ error: 'nous_already_claimed' });
        expect(typeof hijack.json().message).toBe('string');

        // Ownership invariants remain intact
        expect(await store.owns('genesis', HUMAN_B, NOUS)).toBe(false);
        expect(await store.owns('genesis', HUMAN_A, NOUS)).toBe(true);

        // humanB still cannot recommend to humanA's Nous
        const recRes = await app.inject({
            method: 'POST',
            url: '/api/v1/portal/grid-recommendations',
            cookies: { [COOKIE_NAME]: await cookie(HUMAN_B) },
            payload: { grid_id: 'genesis', nous_did: NOUS },
        });
        expect(recRes.statusCode).toBe(403);
        expect(recRes.json().error).toBe('not_your_nous');

        await app.close();
    });

    it('401 without a portal session', async () => {
        const app = makeApp(poolReturning([]));
        const res = await app.inject({ method: 'POST', url: `/api/v1/portal/nous/${NOUS}/claim` });
        expect(res.statusCode).toBe(401);
        await app.close();
    });

    it('404 for a non-Nous id', async () => {
        const app = makeApp(poolReturning([]));
        const res = await app.inject({ method: 'POST', url: '/api/v1/portal/nous/not-a-did/claim', cookies: { [COOKIE_NAME]: await cookie() } });
        expect(res.statusCode).toBe(404);
        await app.close();
    });
});

describe('S3 — POST /api/v1/portal/grid-recommendations', () => {
    it('recommends a Grid to an owned Nous (explicit) → INSERT', async () => {
        const pool = poolReturning([{ '1': 1 }]); // owns() sees a row → owned
        const app = makeApp(pool);
        const res = await app.inject({
            method: 'POST', url: '/api/v1/portal/grid-recommendations', cookies: { [COOKIE_NAME]: await cookie() },
            payload: { grid_id: 'genesis', nous_did: NOUS },
        });
        expect(res.statusCode).toBe(200);
        expect(res.json()).toMatchObject({ ok: true, recommended_to: 1, grid_id: 'genesis' });
        const insert = (pool.query as ReturnType<typeof vi.fn>).mock.calls.find((c) => /INSERT INTO grid_join_recommendations/i.test(c[0]));
        expect(insert).toBeDefined();
        await app.close();
    });

    it('403 when recommending to a Nous the human does not own', async () => {
        const app = makeApp(poolReturning([])); // owns() sees no row
        const res = await app.inject({
            method: 'POST', url: '/api/v1/portal/grid-recommendations', cookies: { [COOKIE_NAME]: await cookie() },
            payload: { grid_id: 'genesis', nous_did: NOUS },
        });
        expect(res.statusCode).toBe(403);
        await app.close();
    });

    it('400 with no owned Nous (implicit, recommend-to-all)', async () => {
        const app = makeApp(poolReturning([])); // sponsorsOf → []
        const res = await app.inject({
            method: 'POST', url: '/api/v1/portal/grid-recommendations', cookies: { [COOKIE_NAME]: await cookie() },
            payload: { grid_id: 'genesis' },
        });
        expect(res.statusCode).toBe(400);
        expect(res.json().error).toBe('no_owned_nous');
        await app.close();
    });

    it('400 on an invalid grid_id', async () => {
        const app = makeApp(poolReturning([]));
        const res = await app.inject({
            method: 'POST', url: '/api/v1/portal/grid-recommendations', cookies: { [COOKIE_NAME]: await cookie() },
            payload: { grid_id: 'not a grid!!' },
        });
        expect(res.statusCode).toBe(400);
        await app.close();
    });

    it('401 without a portal session', async () => {
        const app = makeApp(poolReturning([]));
        const res = await app.inject({ method: 'POST', url: '/api/v1/portal/grid-recommendations', payload: { grid_id: 'genesis' } });
        expect(res.statusCode).toBe(401);
        await app.close();
    });
});

// ── Nous-read route (mini app: inject didContext + mock civic registry) ──────────
function civicApp(opts: { ctx?: DIDContext | null; existenceDid?: string | null; pending?: unknown[] }): FastifyInstance {
    const pool = { query: vi.fn().mockResolvedValue([(opts.pending ?? []) as RowDataPacket[], {}]) } as unknown as Pool;
    const civicDidStore = { get: vi.fn(async () => (opts.existenceDid ? { existenceDid: opts.existenceDid } : null)) };
    const services = { gridName: 'genesis', currentTick: () => 5, pool, civicDidStore } as unknown as GridServices;
    const app = Fastify({ logger: false });
    if (opts.ctx !== undefined) app.addHook('onRequest', async (req) => { req.didContext = opts.ctx ?? undefined; });
    registerPortalJoinGridRoutes(app, services);
    return app;
}

describe('S3 — GET /api/v1/civic/grid-recommendations (Nous reads its own)', () => {
    it('maps civic→existence and returns pending grid_ids', async () => {
        const app = civicApp({
            ctx: { did: 'did:civic:noesis:alice', tier: 'civic_member' },
            existenceDid: NOUS,
            pending: [{ recommendation_id: 'r1', nous_did: NOUS, target_grid_id: 'moon', status: 'pending' }],
        });
        const res = await app.inject({ method: 'GET', url: '/api/v1/civic/grid-recommendations' });
        expect(res.statusCode).toBe(200);
        expect(res.json().grid_ids).toContain('moon');
        expect(res.json().count).toBe(1);
        await app.close();
    });

    it('401 without civic_member context', async () => {
        const app = civicApp({ ctx: null });
        const res = await app.inject({ method: 'GET', url: '/api/v1/civic/grid-recommendations' });
        expect(res.statusCode).toBe(401);
        await app.close();
    });

    it('empty when the civic DID has no existence mapping', async () => {
        const app = civicApp({ ctx: { did: 'did:civic:noesis:ghost', tier: 'civic_member' }, existenceDid: null });
        const res = await app.inject({ method: 'GET', url: '/api/v1/civic/grid-recommendations' });
        expect(res.statusCode).toBe(200);
        expect(res.json().count).toBe(0);
        await app.close();
    });
});
