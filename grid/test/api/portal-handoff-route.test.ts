/**
 * Sign-in hand-off to the Nous app — the three routes through buildServer:
 *
 *   POST start                    → 201 { handoff (43 base64url chars), expires_in_s: 300 }
 *   GET  :handoff before complete → 200 { status: 'pending' }
 *   POST complete, no session     → 401 ; with a person session → 204 ; again before the read → 409
 *   GET  :handoff after complete  → 200 ready, once: a new session token carrying the person's claims
 *   GET  / complete after the read → 404 handoff_unknown
 *   malformed id → 400 ; unknown id → 404
 */
import { describe, it, expect } from 'vitest';
import { buildServer } from '../../src/api/server.js';
import { WorldClock } from '../../src/clock/ticker.js';
import { SpatialMap } from '../../src/space/map.js';
import { LogosEngine } from '../../src/logos/engine.js';
import { AuditChain } from '../../src/audit/chain.js';
import { COOKIE_NAME, startSession, verifySession } from '../../src/api/portal/auth.js';
import type { FastifyInstance } from 'fastify';

const HUMAN_DID = 'did:noesis:human:0xaabb';
const BASE = '/api/v1/portal/auth/handoff';
const UNKNOWN_ID = 'Z'.repeat(43);

async function makePortalCookie(claims: Record<string, unknown> = { did: HUMAN_DID, eth_address: '0xaabb', grid_name: 'genesis', email: 'p@x.io' }): Promise<string> {
    return startSession(claims, 3600);
}

function makeApp(): FastifyInstance {
    return buildServer({
        clock: new WorldClock({ tickRateMs: 100_000 }),
        space: new SpatialMap(),
        logos: new LogosEngine(),
        audit: new AuditChain(),
        gridName: 'genesis',
        currentTick: () => 7,
    });
}

async function start(app: FastifyInstance): Promise<string> {
    const res = await app.inject({ method: 'POST', url: `${BASE}/start` });
    expect(res.statusCode).toBe(201);
    return res.json().handoff as string;
}

function complete(app: FastifyInstance, handoff: unknown, cookie?: string) {
    return app.inject({
        method: 'POST', url: `${BASE}/complete`,
        headers: cookie ? { cookie: `${COOKIE_NAME}=${cookie}` } : {},
        payload: { handoff },
    });
}

describe('Nous app sign-in hand-off routes', () => {
    it('start answers 201 with a 43-character base64url id and expires_in_s 300', async () => {
        const app = makeApp();
        await app.ready();
        const res = await app.inject({ method: 'POST', url: `${BASE}/start` });
        expect(res.statusCode).toBe(201);
        const body = res.json();
        expect(body.handoff).toMatch(/^[A-Za-z0-9_-]{43}$/);
        expect(body.expires_in_s).toBe(300);
        expect(Object.keys(body).sort()).toEqual(['expires_in_s', 'handoff']);
        await app.close();
    });

    it('runs pending → complete → ready once → gone', async () => {
        const app = makeApp();
        await app.ready();
        const id = await start(app);

        const pending = await app.inject({ method: 'GET', url: `${BASE}/${id}` });
        expect(pending.statusCode).toBe(200);
        expect(pending.json()).toEqual({ status: 'pending' });

        const anon = await complete(app, id);
        expect(anon.statusCode).toBe(401);
        expect(anon.json()).toEqual({ error: 'Unauthorized' });

        const cookie = await makePortalCookie();
        const done = await complete(app, id, cookie);
        expect(done.statusCode).toBe(204);

        const again = await complete(app, id, cookie);
        expect(again.statusCode).toBe(409);
        expect(again.json()).toEqual({ error: 'handoff_done' });

        const ready = await app.inject({ method: 'GET', url: `${BASE}/${id}` });
        expect(ready.statusCode).toBe(200);
        const body = ready.json();
        expect(body).toMatchObject({ status: 'ready', did: HUMAN_DID, eth_address: '0xaabb', email: 'p@x.io' });
        expect(typeof body.token).toBe('string');
        expect(body.token).not.toBe(cookie);
        const { payload } = await verifySession(body.token);
        expect(payload).toMatchObject({ did: HUMAN_DID, eth_address: '0xaabb', grid_name: 'genesis', email: 'p@x.io' });
        expect(payload.exp - payload.iat).toBe(24 * 60 * 60);

        const second = await app.inject({ method: 'GET', url: `${BASE}/${id}` });
        expect(second.statusCode).toBe(404);
        expect(second.json()).toEqual({ error: 'handoff_unknown' });

        const taken = await complete(app, id, cookie);
        expect(taken.statusCode).toBe(404);
        expect(taken.json()).toEqual({ error: 'handoff_unknown' });
        await app.close();
    });

    it('email is null when the session carries none', async () => {
        const app = makeApp();
        await app.ready();
        const id = await start(app);
        const cookie = await makePortalCookie({ did: HUMAN_DID, eth_address: '0xaabb', grid_name: 'genesis' });
        expect((await complete(app, id, cookie)).statusCode).toBe(204);
        const body = (await app.inject({ method: 'GET', url: `${BASE}/${id}` })).json();
        expect(body.email).toBeNull();
        await app.close();
    });

    it('a session that is not a person cannot complete', async () => {
        const app = makeApp();
        await app.ready();
        const id = await start(app);
        const civic = await startSession({ sub: 'did:civic:noesis:sophia' }, 3600);
        expect((await complete(app, id, civic)).statusCode).toBe(401);
        expect((await app.inject({ method: 'GET', url: `${BASE}/${id}` })).json()).toEqual({ status: 'pending' });
        await app.close();
    });

    it('a malformed id is 400 and an unknown id is 404', async () => {
        const app = makeApp();
        await app.ready();
        const cookie = await makePortalCookie();
        for (const bad of ['short', 'x'.repeat(44), 'a'.repeat(42) + '!']) {
            const get = await app.inject({ method: 'GET', url: `${BASE}/${encodeURIComponent(bad)}` });
            expect(get.statusCode).toBe(400);
            expect(get.json()).toEqual({ error: 'invalid_request' });
            const post = await complete(app, bad, cookie);
            expect(post.statusCode).toBe(400);
            expect(post.json()).toEqual({ error: 'invalid_request' });
        }
        expect((await complete(app, 42, cookie)).statusCode).toBe(400);

        const get = await app.inject({ method: 'GET', url: `${BASE}/${UNKNOWN_ID}` });
        expect(get.statusCode).toBe(404);
        expect(get.json()).toEqual({ error: 'handoff_unknown' });
        const post = await complete(app, UNKNOWN_ID, cookie);
        expect(post.statusCode).toBe(404);
        expect(post.json()).toEqual({ error: 'handoff_unknown' });
        await app.close();
    });
});
