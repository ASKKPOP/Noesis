/**
 * W — procurement member route tests.
 *
 * Mirrors civic-dues-route.test.ts: mock pool + injected didContext via Civic-DID JWT.
 * Invariants checked:
 *   - GET list/detail: public-readable (no auth needed)
 *   - POST bid: civic_member required; validates price_wei + artifact_spec
 *   - 503 when no pool
 *   - issuing a notice is not exposed at all (a notice comes only from a passed bill, VOTE-05);
 *     award is a Polis-only act and refuses a member
 */
import { describe, it, expect, vi } from 'vitest';
import { createHash } from 'node:crypto';
import type { Pool, RowDataPacket } from 'mysql2/promise';
import { buildServer } from '../../src/api/server.js';
import { WorldClock } from '../../src/clock/ticker.js';
import { SpatialMap } from '../../src/space/map.js';
import { LogosEngine } from '../../src/logos/engine.js';
import { AuditChain } from '../../src/audit/chain.js';
import { startSession } from '../../src/api/portal/auth.js';
import type { FastifyInstance } from 'fastify';

const DID = 'did:civic:noesis:alice';
// UUID-format IDs required by audit append validators (appendProcurementBidPlaced checks UUID_RE)
const NOTICE_UUID = '99200ab8-897e-41ca-8761-608c2ba16fb3';

/** Mint a valid ES256 Civic-DID bearer token for DID using the server's signing key. */
async function makeCivicBearer(did = DID): Promise<string> {
    return startSession({ sub: did }, 3600);
}

function poolReturning(rows: unknown[]): Pool {
    const conn = {
        beginTransaction: vi.fn().mockResolvedValue(undefined),
        commit: vi.fn().mockResolvedValue(undefined),
        rollback: vi.fn().mockResolvedValue(undefined),
        release: vi.fn(),
        query: vi.fn().mockResolvedValue([rows as RowDataPacket[], {}]),
    };
    return {
        query: vi.fn().mockResolvedValue([rows as RowDataPacket[], {}]),
        getConnection: vi.fn().mockResolvedValue(conn),
    } as unknown as Pool;
}

function makeApp(pool?: Pool): FastifyInstance {
    return buildServer({
        clock: new WorldClock({ tickRateMs: 100_000 }),
        space: new SpatialMap(),
        logos: new LogosEngine(),
        audit: new AuditChain(),
        gridName: 'genesis',
        pool: pool as never,
    });
}

// ────────────────────────────────────────────────────────────────────────────
// GET /api/v1/procurement/notices
// ────────────────────────────────────────────────────────────────────────────
describe('GET /api/v1/procurement/notices', () => {
    it('returns open notices (public — no auth required)', async () => {
        const app = makeApp(
            poolReturning([
                { notice_id: 'n1', title: 'Energy module', status: 'open', budget_wei: '5000', deadline_tick: 100 },
            ]),
        );
        const res = await app.inject({ method: 'GET', url: '/api/v1/procurement/notices' });
        expect(res.statusCode).toBe(200);
        expect(res.json().notices[0]).toMatchObject({ notice_id: 'n1', status: 'open' });
        expect(res.json().count).toBe(1);
        await app.close();
    });

    it('accepts a ?status= query param', async () => {
        const app = makeApp(poolReturning([]));
        const res = await app.inject({ method: 'GET', url: '/api/v1/procurement/notices?status=awarded' });
        expect(res.statusCode).toBe(200);
        expect(res.json().notices).toHaveLength(0);
        await app.close();
    });

    it('503 without a pool', async () => {
        const app = makeApp(undefined);
        const res = await app.inject({ method: 'GET', url: '/api/v1/procurement/notices' });
        expect(res.statusCode).toBe(503);
        await app.close();
    });
});

// ────────────────────────────────────────────────────────────────────────────
// GET /api/v1/procurement/notices/:noticeId
// ────────────────────────────────────────────────────────────────────────────
describe('GET /api/v1/procurement/notices/:noticeId', () => {
    it('returns notice + bids (public — no auth required)', async () => {
        // First call → notice row; second call → bids rows
        const pool = (() => {
            let call = 0;
            const responses = [
                [{ notice_id: 'n1', title: 'Energy module', status: 'open' }],
                [{ bid_id: 'b1', bidder_did: 'did:civic:noesis:bob', price_wei: '999', status: 'submitted' }],
            ];
            return {
                query: vi.fn().mockImplementation(() => Promise.resolve([responses[call++] as RowDataPacket[], {}])),
                getConnection: vi.fn(),
            } as unknown as Pool;
        })();
        const app = makeApp(pool);
        const res = await app.inject({ method: 'GET', url: '/api/v1/procurement/notices/n1' });
        expect(res.statusCode).toBe(200);
        expect(res.json().notice).toMatchObject({ notice_id: 'n1' });
        expect(res.json().bids[0]).toMatchObject({ bid_id: 'b1' });
        // P-PROCBID-02: the public read shows the bidder only as sha256(bidder_did).
        expect(res.json().bids[0].bidder_did).toBeUndefined();
        expect(res.json().bids[0].bidder_did_hash).toBe(createHash('sha256').update('did:civic:noesis:bob').digest('hex'));
        expect(res.body).not.toContain('did:civic:noesis:bob');
        await app.close();
    });

    it('404 when notice not found', async () => {
        const app = makeApp(poolReturning([]));
        const res = await app.inject({ method: 'GET', url: '/api/v1/procurement/notices/missing' });
        expect(res.statusCode).toBe(404);
        await app.close();
    });

    it('503 without a pool', async () => {
        const app = makeApp(undefined);
        const res = await app.inject({ method: 'GET', url: '/api/v1/procurement/notices/n1' });
        expect(res.statusCode).toBe(503);
        await app.close();
    });
});

// ────────────────────────────────────────────────────────────────────────────
// POST /api/v1/procurement/notices/:noticeId/bids
// ────────────────────────────────────────────────────────────────────────────
describe('POST /api/v1/procurement/notices/:noticeId/bids', () => {
    it('places a bid (201) when notice is open', async () => {
        // pool.getConnection used by placeBid transaction
        const conn = {
            beginTransaction: vi.fn().mockResolvedValue(undefined),
            commit: vi.fn().mockResolvedValue(undefined),
            rollback: vi.fn().mockResolvedValue(undefined),
            release: vi.fn(),
            query: vi.fn()
                .mockResolvedValueOnce([[{ status: 'open', deadline_tick: 200 }], {}])
                .mockResolvedValueOnce([[], {}]),
        };
        const pool = {
            query: vi.fn().mockResolvedValue([[], {}]),
            getConnection: vi.fn().mockResolvedValue(conn),
        } as unknown as Pool;
        const app = makeApp(pool);
        const token = await makeCivicBearer();
        const res = await app.inject({
            method: 'POST',
            url: `/api/v1/procurement/notices/${NOTICE_UUID}/bids`,
            headers: { authorization: `Bearer ${token}` },
            payload: { price_wei: '4000', artifact_spec: 'module:power-v1' },
        });
        expect(res.statusCode).toBe(201);
        expect(res.json().ok).toBe(true);
        expect(res.json().bid_id).toBeTruthy();
        await app.close();
    });

    it('409 when notice is not open (notice_not_open)', async () => {
        const conn = {
            beginTransaction: vi.fn().mockResolvedValue(undefined),
            commit: vi.fn().mockResolvedValue(undefined),
            rollback: vi.fn().mockResolvedValue(undefined),
            release: vi.fn(),
            query: vi.fn().mockResolvedValue([[{ status: 'awarded', deadline_tick: 100 }], {}]),
        };
        const pool = {
            query: vi.fn().mockResolvedValue([[], {}]),
            getConnection: vi.fn().mockResolvedValue(conn),
        } as unknown as Pool;
        const app = makeApp(pool);
        const token = await makeCivicBearer();
        const res = await app.inject({
            method: 'POST',
            url: `/api/v1/procurement/notices/${NOTICE_UUID}/bids`,
            headers: { authorization: `Bearer ${token}` },
            payload: { price_wei: '4000', artifact_spec: 'module:power-v1' },
        });
        expect(res.statusCode).toBe(409);
        await app.close();
    });

    it('409 notice_expired when currentTick is past deadline_tick (P-PROCBID-01)', async () => {
        const conn = {
            beginTransaction: vi.fn().mockResolvedValue(undefined),
            commit: vi.fn().mockResolvedValue(undefined),
            rollback: vi.fn().mockResolvedValue(undefined),
            release: vi.fn(),
            query: vi.fn().mockResolvedValue([[{ status: 'open', deadline_tick: 50 }], {}]),
        };
        const pool = {
            query: vi.fn().mockResolvedValue([[], {}]),
            getConnection: vi.fn().mockResolvedValue(conn),
        } as unknown as Pool;
        const app = buildServer({
            clock: new WorldClock({ tickRateMs: 100_000 }),
            space: new SpatialMap(),
            logos: new LogosEngine(),
            audit: new AuditChain(),
            gridName: 'genesis',
            pool: pool as never,
            currentTick: () => 51,
        });
        const token = await makeCivicBearer();
        const res = await app.inject({
            method: 'POST',
            url: `/api/v1/procurement/notices/${NOTICE_UUID}/bids`,
            headers: { authorization: `Bearer ${token}` },
            payload: { price_wei: '4000', artifact_spec: 'module:power-v1' },
        });
        expect(res.statusCode).toBe(409);
        expect(res.json()).toEqual({ error: 'notice_expired' });
        await app.close();
    });

    it('400 when price_wei is not a digit string', async () => {
        const app = makeApp(poolReturning([]));
        const token = await makeCivicBearer();
        const res = await app.inject({
            method: 'POST',
            url: `/api/v1/procurement/notices/${NOTICE_UUID}/bids`,
            headers: { authorization: `Bearer ${token}` },
            payload: { price_wei: 'not-a-number', artifact_spec: 'module:power-v1' },
        });
        expect(res.statusCode).toBe(400);
        await app.close();
    });

    it('a price of zero is a bid: work offered unpaid, as a civic duty (D-MONEY-10)', async () => {
        // Until D-MONEY-10 a zero price was refused as invalid_amount. It now means "I will
        // build this for the Polis for nothing"; the store accepts it for an open notice.
        // The notice row, then no live bid by this bidder (P-PROCBID-02), then the INSERT.
        const conn = {
            beginTransaction: vi.fn().mockResolvedValue(undefined),
            commit: vi.fn().mockResolvedValue(undefined),
            rollback: vi.fn().mockResolvedValue(undefined),
            release: vi.fn(),
            query: vi.fn()
                .mockResolvedValueOnce([[{ status: 'open', deadline_tick: 100 }], {}])
                .mockResolvedValue([[], {}]),
        };
        const pool = { query: vi.fn().mockResolvedValue([[], {}]), getConnection: vi.fn().mockResolvedValue(conn) } as unknown as Pool;
        const app = makeApp(pool);
        const token = await makeCivicBearer();
        const res = await app.inject({
            method: 'POST',
            url: `/api/v1/procurement/notices/${NOTICE_UUID}/bids`,
            headers: { authorization: `Bearer ${token}` },
            payload: { price_wei: '0', artifact_spec: 'module:power-v1' },
        });
        expect(res.statusCode).toBe(201);
        await app.close();
    });

    it('400 when artifact_spec is empty', async () => {
        const app = makeApp(poolReturning([]));
        const token = await makeCivicBearer();
        const res = await app.inject({
            method: 'POST',
            url: `/api/v1/procurement/notices/${NOTICE_UUID}/bids`,
            headers: { authorization: `Bearer ${token}` },
            payload: { price_wei: '4000', artifact_spec: '   ' },
        });
        expect(res.statusCode).toBe(400);
        await app.close();
    });

    it('401 without auth header', async () => {
        const app = makeApp(poolReturning([]));
        const res = await app.inject({
            method: 'POST',
            url: `/api/v1/procurement/notices/${NOTICE_UUID}/bids`,
            payload: { price_wei: '4000', artifact_spec: 'module:power-v1' },
        });
        expect(res.statusCode).toBe(401);
        await app.close();
    });

    it('503 without a pool', async () => {
        const app = makeApp(undefined);
        const token = await makeCivicBearer();
        const res = await app.inject({
            method: 'POST',
            url: `/api/v1/procurement/notices/${NOTICE_UUID}/bids`,
            headers: { authorization: `Bearer ${token}` },
            payload: { price_wei: '4000', artifact_spec: 'module:power-v1' },
        });
        expect(res.statusCode).toBe(503);
        await app.close();
    });
});

// ────────────────────────────────────────────────────────────────────────────
// VOTE-05 invariant: a member can neither issue nor award
// ────────────────────────────────────────────────────────────────────────────
describe('VOTE-05 — issue/award are not a member\'s to do', () => {
    it('POST /api/v1/procurement/notices (issue) returns 404', async () => {
        const app = makeApp(poolReturning([]));
        const token = await makeCivicBearer();
        const res = await app.inject({
            method: 'POST',
            url: '/api/v1/procurement/notices',
            headers: { authorization: `Bearer ${token}` },
            payload: { title: 'Energy module', spec: 's', budget_wei: '5000' },
        });
        // Must NOT be 200/201 — 404 (unregistered) is the correct outcome
        expect(res.statusCode).toBe(404);
        await app.close();
    });

    it('POST /api/v1/procurement/notices/:id/award refuses a member (a Polis-only act, D-MONEY-10)', async () => {
        const app = makeApp(poolReturning([]));
        const token = await makeCivicBearer();
        const res = await app.inject({
            method: 'POST',
            url: '/api/v1/procurement/notices/n1/award',
            headers: { authorization: `Bearer ${token}` },
            payload: { bid_id: 'b1' },
        });
        expect(res.statusCode).toBe(403);
        expect(res.json()).toEqual({ error: 'court_order_required' });
        await app.close();
    });
});
