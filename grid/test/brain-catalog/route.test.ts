/**
 * D-MIND-16 — GET /api/v1/brain/catalog answers a citizen Nous and refuses anyone else.
 * (The policy table gates it as civic_did_required in the real server; the handler checks again.)
 */
import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { registerBrainCatalogRoute } from '../../src/api/routes/brain-catalog.js';
import { ROUTE_CLASS } from '../../src/api/route-class.js';
import { ROUTE_DID_POLICY } from '../../src/api/policy.js';
import { CATALOG } from '../../src/api/brain-catalog/index.js';
import { stage0Disposition } from '../../src/api/brain-catalog/stage0-policy.js';

async function app(tier: string | null) {
    const a = Fastify();
    a.addHook('preHandler', async (req) => {
        if (tier) (req as unknown as { didContext: unknown }).didContext = { did: 'did:noesis:civic:x', tier };
    });
    registerBrainCatalogRoute(a);
    await a.ready();
    return a;
}

describe('GET /api/v1/brain/catalog', () => {
    it('is gated as an inside, civic route', () => {
        expect(ROUTE_DID_POLICY['GET /api/v1/brain/catalog']).toBe('civic_did_required');
        expect(ROUTE_CLASS['GET /api/v1/brain/catalog']).toBe('inside');
    });

    it('answers a citizen with every tool a Nous may use and the refusal table', async () => {
        const a = await app('civic_member');
        const res = await a.inject({ method: 'GET', url: '/api/v1/brain/catalog' });
        expect(res.statusCode).toBe(200);
        const body = res.json() as { version: number; tools: Array<{ name: string; open_while_denied: boolean; path: string }>; refusals: Record<string, unknown> };
        expect(body.tools.map((t) => t.name)).toEqual(CATALOG.filter((e) => stage0Disposition(e) !== 'blocked').map((e) => e.name));
        expect(body.tools.find((t) => t.name === 'dues_pay')?.open_while_denied).toBe(true);
        expect(body.tools.find((t) => t.name === 'parcel_join')?.open_while_denied).toBe(false);
        expect(body.refusals['civic_duty_unmet']).toBeDefined();
        await a.close();
    });

    it('refuses anyone who is not a citizen', async () => {
        for (const tier of [null, 'visitor', 'government']) {
            const a = await app(tier);
            const res = await a.inject({ method: 'GET', url: '/api/v1/brain/catalog' });
            expect(res.statusCode).toBe(401);
            expect(res.json()).toEqual({ error: 'unauthorized' });
            await a.close();
        }
    });
});
