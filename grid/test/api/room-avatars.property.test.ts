import Fastify from 'fastify';
import fc from 'fast-check';
import { describe, it, expect, vi } from 'vitest';
import { registerCivicPresenceRoutes } from '../../src/api/routes/civic-presence.js';
import type { GridServices } from '../../src/api/server.js';

async function grid() {
    const app = Fastify();
    app.addHook('onRequest', async req => {
        const did = req.headers['x-test-id'];
        if (typeof did === 'string') req.didContext = { did, tier: 'civic_member' };
    });
    await registerCivicPresenceRoutes(app, {} as GridServices);
    return {
        post: (did: string, room: string, avatar: number) => app.inject({
            method: 'POST', url: '/api/v1/civic/room-avatars', headers: { 'x-test-id': did }, payload: { room, avatar },
        }),
        close: () => app.close(),
    };
}

describe('P-PULSE-04 opt-in room visitors', () => {
    const alice = 'did:civic:noesis:alice';
    const bob = 'did:civic:noesis:bob';
    it('isolates Grids and rejects invalid updates', async () => {
        const a = await grid();
        const b = await grid();
        try {
            expect((await a.post('invalid', 'A-01-d1', 5)).statusCode).toBe(401);
            for (const room of [' ', 'a/b', 'a'.repeat(65)]) expect((await a.post(alice, room, 1)).statusCode).toBe(400);
            for (const avatar of [-1, 8, 1.5]) expect((await a.post(alice, 'A', avatar)).statusCode).toBe(400);
            // Regression from seed 151204: different rooms never exchange identities.
            await a.post(alice, 'A', 0);
            expect((await a.post(bob, 'B', 0)).json()).toEqual({ visitors: [] });
            expect((await a.post(alice, 'A-01-d1', 0)).json()).toEqual({ visitors: [] });
            expect((await b.post(bob, 'A-01-d1', 7)).json()).toEqual({ visitors: [] });
            expect((await a.post(bob, 'A-01-d1', 7)).json()).toEqual({ visitors: [{ civic_did: alice, avatar: 0 }] });
        } finally {
            await a.close();
            await b.close();
        }
    });

    it('matches the latest live declarations across moves, exits and expiry', async () => {
        vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
        const a = await grid();
        const seed = Number(process.env.PBT_SEED ?? 151204);
        console.log('P-PULSE-04', { seed, numRuns: 1000 });
        const identities = [alice, bob, 'did:civic:noesis:carol'];
        try {
            await fc.assert(fc.asyncProperty(fc.array(fc.record({
                id: fc.constantFrom(...identities), room: fc.constantFrom('A', 'B', ''),
                avatar: fc.integer({ min: 0, max: 7 }), elapsed: fc.constantFrom(0, 1, 44999, 45000),
            }), { minLength: 2, maxLength: 16 }), async steps => {
                vi.advanceTimersByTime(45000);
                const latest = new Map<string, { room: string; avatar: number; time: number }>();
                for (const { id, room, avatar, elapsed } of steps) {
                    vi.advanceTimersByTime(elapsed);
                    latest.set(id, { room, avatar, time: Date.now() });
                    const expected = identities.flatMap(other => {
                        const prev = latest.get(other);
                        return room && other !== id && prev?.room === room && Date.now() - prev.time < 45000
                            ? [{ civic_did: other, avatar: prev.avatar }] : [];
                    });
                    const response = await a.post(id, room, avatar);
                    const { visitors } = response.json();
                    visitors.sort((x: { civic_did: string }, y: { civic_did: string }) => x.civic_did.localeCompare(y.civic_did));
                    expect(visitors).toEqual(expected);
                }
            }), { seed, numRuns: 1000 });
        } finally {
            await a.close();
            vi.useRealTimers();
        }
    }, 30000);
});
