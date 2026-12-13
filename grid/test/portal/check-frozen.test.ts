/**
 * Phase 25b SANCTION-13 — tests for portal preHandler: check-frozen middleware.
 *
 * Test matrix:
 *   - Frozen human + portal action URL → 403 human_frozen
 *   - Banned human + portal action URL → 403 human_banned (priority over frozen)
 *   - Both banned and frozen → 403 human_banned (ban takes priority)
 *   - Frozen human + SIWE login URL → not intercepted (passes through to handler → 404 from stub)
 *   - Non-frozen human + portal action URL → middleware passes through
 *   - No session (no humanDid) → middleware passes through
 *   - humanSanctionStore absent → middleware passes through (no crash)
 */

import { describe, it, expect, afterEach } from 'vitest';
import Fastify from 'fastify';
import { AuditChain } from '../../src/audit/chain.js';
import { WorldClock } from '../../src/clock/ticker.js';
import { registerFrozenCheck, isPortalActionRoute, normalizePortalPath } from '../../src/api/portal/check-frozen.js';
import type { FastifyInstance } from 'fastify';
import type { GridServices } from '../../src/api/server.js';

const HUMAN_DID = 'did:noesis:human:0xdeadbeefdeadbeefdeadbeefdeadbeefdeadbeef';
const PORTAL_ACTION_URL = '/api/v1/portal/wallet/transfer';
const SIWE_URL = '/api/v1/portal/auth/verify';

type FlagRow = { frozen: number; banned: number };

/** Stub humanSanctionStore with getFlags support. */
function makeStore(flags: FlagRow | null): GridServices['humanSanctionStore'] {
    return {
        existsByDid: async () => flags !== null,
        setBanned: async () => {},
        setFrozen: async () => {},
        getFlags: async (_did: string) => flags,
    } as unknown as GridServices['humanSanctionStore'];
}

function buildTestApp(opts: {
    humanDid?: string;          // if set, session.humanDid is set on every request
    flags?: FlagRow | null;     // null = human not found in DB
    noStore?: boolean;          // simulate missing humanSanctionStore
}): FastifyInstance {
    const clock = new WorldClock({ tickRateMs: 100_000 });
    const audit = new AuditChain();

    const services: Partial<GridServices> = {
        clock,
        audit,
        humanSanctionStore: opts.noStore ? undefined : makeStore(opts.flags ?? null),
    };

    const app = Fastify({ logger: false });

    // Simulate session injection before preHandler
    if (opts.humanDid !== undefined) {
        app.addHook('preHandler', async (req) => {
            (req as typeof req & { session: Record<string, unknown> }).session = { humanDid: opts.humanDid };
        });
    }

    registerFrozenCheck(app, services as GridServices);

    // Stub route that returns 200 if middleware passes through
    app.post(PORTAL_ACTION_URL, async (_req, reply) => {
        return reply.send({ ok: true });
    });
    app.post('/api/v1/portal/community/posts', async (_req, reply) => {
        return reply.send({ ok: true });
    });
    app.post('/api/v1/portal/community/posts/:id/replies', async (_req, reply) => {
        return reply.send({ ok: true });
    });
    app.patch('/api/v1/portal/auth/me', async (_req, reply) => {
        return reply.send({ ok: true });
    });
    app.post('/api/v1/portal/nous/spawn', async (_req, reply) => {
        return reply.send({ ok: true });
    });
    app.post('/api/v1/portal/civic/apply', async (_req, reply) => {
        return reply.send({ ok: true });
    });
    app.post(SIWE_URL, async (_req, reply) => {
        return reply.send({ ok: true });
    });

    return app;
}

describe('registerFrozenCheck — portal preHandler', () => {
    it('frozen human on portal action route → 403 human_frozen', async () => {
        const app = buildTestApp({ humanDid: HUMAN_DID, flags: { frozen: 1, banned: 0 } });
        await app.ready();
        const res = await app.inject({ method: 'POST', url: PORTAL_ACTION_URL });
        expect(res.statusCode).toBe(403);
        expect(JSON.parse(res.body)).toMatchObject({ error: 'human_frozen' });
        await app.close();
    });

    it('banned human on portal action route → 403 human_banned (priority)', async () => {
        const app = buildTestApp({ humanDid: HUMAN_DID, flags: { frozen: 0, banned: 1 } });
        await app.ready();
        const res = await app.inject({ method: 'POST', url: PORTAL_ACTION_URL });
        expect(res.statusCode).toBe(403);
        expect(JSON.parse(res.body)).toMatchObject({ error: 'human_banned' });
        await app.close();
    });

    it('banned AND frozen human → 403 human_banned (ban wins)', async () => {
        const app = buildTestApp({ humanDid: HUMAN_DID, flags: { frozen: 1, banned: 1 } });
        await app.ready();
        const res = await app.inject({ method: 'POST', url: PORTAL_ACTION_URL });
        expect(res.statusCode).toBe(403);
        expect(JSON.parse(res.body)).toMatchObject({ error: 'human_banned' });
        await app.close();
    });

    it('frozen human on SIWE sign-in URL → passes through (200)', async () => {
        const app = buildTestApp({ humanDid: HUMAN_DID, flags: { frozen: 1, banned: 0 } });
        await app.ready();
        const res = await app.inject({ method: 'POST', url: SIWE_URL });
        expect(res.statusCode).toBe(200);
        expect(JSON.parse(res.body)).toMatchObject({ ok: true });
        await app.close();
    });

    it('non-frozen human on portal action route → passes through (200)', async () => {
        const app = buildTestApp({ humanDid: HUMAN_DID, flags: { frozen: 0, banned: 0 } });
        await app.ready();
        const res = await app.inject({ method: 'POST', url: PORTAL_ACTION_URL });
        expect(res.statusCode).toBe(200);
        expect(JSON.parse(res.body)).toMatchObject({ ok: true });
        await app.close();
    });

    it('no session (unauthenticated) on portal action route → passes through (200)', async () => {
        // humanDid not set → no session
        const app = buildTestApp({ flags: { frozen: 1, banned: 0 } });
        await app.ready();
        const res = await app.inject({ method: 'POST', url: PORTAL_ACTION_URL });
        expect(res.statusCode).toBe(200);
        await app.close();
    });

    it('humanSanctionStore absent → passes through without crash', async () => {
        const app = buildTestApp({ humanDid: HUMAN_DID, noStore: true });
        await app.ready();
        const res = await app.inject({ method: 'POST', url: PORTAL_ACTION_URL });
        expect(res.statusCode).toBe(200);
        await app.close();
    });

    // ── P-FROZEN-GATE-01: query-string / fragment / trailing-slash bypass regressions ──

    describe('P-FROZEN-GATE-01: query string, fragment, and trailing slash normalization', () => {
        const BYPASS_CASES: ReadonlyArray<{ method: 'POST' | 'PATCH'; url: string; label: string }> = [
            { method: 'POST', url: '/api/v1/portal/community/posts?x=1', label: 'POST /community/posts?x=1' },
            { method: 'PATCH', url: '/api/v1/portal/auth/me?foo=bar', label: 'PATCH /auth/me?foo=bar' },
            { method: 'POST', url: '/api/v1/portal/nous/spawn/?a=1', label: 'POST /nous/spawn/?a=1' },
            { method: 'POST', url: '/api/v1/portal/civic/apply?bypass=1', label: 'POST /civic/apply?bypass=1' },
            { method: 'POST', url: '/api/v1/portal/community/posts/42/replies?x=1', label: 'POST /community/posts/42/replies?x=1' },
        ];

        for (const { method, url, label } of BYPASS_CASES) {
            it(`blocks frozen human on ${label} with 403 human_frozen`, async () => {
                const app = buildTestApp({ humanDid: HUMAN_DID, flags: { frozen: 1, banned: 0 } });
                await app.ready();
                const res = await app.inject({ method, url });
                expect(res.statusCode).toBe(403);
                expect(JSON.parse(res.body)).toMatchObject({ error: 'human_frozen' });
                await app.close();
            });

            it(`blocks banned human on ${label} with 403 human_banned`, async () => {
                const app = buildTestApp({ humanDid: HUMAN_DID, flags: { frozen: 0, banned: 1 } });
                await app.ready();
                const res = await app.inject({ method, url });
                expect(res.statusCode).toBe(403);
                expect(JSON.parse(res.body)).toMatchObject({ error: 'human_banned' });
                await app.close();
            });
        }

        it('isPortalActionRoute & normalizePortalPath strip query, fragment, and trailing slashes', () => {
            expect(normalizePortalPath('/api/v1/portal/nous/spawn///?a=1#top')).toBe('/api/v1/portal/nous/spawn');
            expect(isPortalActionRoute('/api/v1/portal/community/posts?x=1')).toBe(true);
            expect(isPortalActionRoute('/api/v1/portal/auth/me#section')).toBe(true);
            expect(isPortalActionRoute('/api/v1/portal/nous/spawn/?a=1')).toBe(true);
            expect(isPortalActionRoute('/api/v1/portal/civic/apply?bypass=1')).toBe(true);
            expect(isPortalActionRoute('/api/v1/portal/auth/verify?x=1')).toBe(false);
        });
    });
});
