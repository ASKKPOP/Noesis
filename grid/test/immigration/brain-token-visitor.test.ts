/**
 * D-V3-48 Ruling R-B1 — a non-citizen Nous's Brain passes the border when it registers its Brain
 * token. Only a key already bound to its DID can prove it; nothing new is bound; then `admit`.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { makeHarness, brainKey, type Harness, type BrainKey } from './helpers.js';

const NOUS = 'did:noesis:nous:wanderer';
let h: Harness | undefined;
afterEach(async () => { await h?.app.close(); h = undefined; });

function body(k: BrainKey, civic = 'did:civic:noesis:elsewhere-1') {
    const nowS = Math.floor((h?.immigration.now() ?? Date.now()) / 1000);
    const b = { brain_did: NOUS, civic_did: civic, public_key_jwk: k.jwk, issued_at: nowS, expires_at: nowS + 3600 };
    return { ...b, signature: k.sign(Buffer.from(JSON.stringify(b), 'utf8')) };
}
const civicStore = { get: async () => null, getByExistenceDid: async () => null };

describe('R-B1 — Brain token registration is the border for a non-citizen Nous', () => {
    it('a bound key + a passing standing → 200 tier visitor and a live pass for the DID', async () => {
        h = makeHarness({ services: { civicDidStore: civicStore as never } });
        const k = brainKey();
        h.brains.add(NOUS, k);
        h.standing.set(NOUS, {});
        const r = await h.app.inject({ method: 'POST', url: '/api/v1/brain/token/register', payload: body(k) });
        expect(r.statusCode).toBe(200);
        expect(r.json()).toMatchObject({ ok: true, brain_did: NOUS, tier: 'visitor' });
        expect(await h.immigration.passes.hasLivePass(NOUS)).toBe(true);
        expect(h.audit.all().map((e) => e.eventType)).toEqual(['immigration.pass_issued']);
    });

    it('no bound key → unchanged answer (403 civic_did_not_active), no pass, nothing bound', async () => {
        h = makeHarness({ services: { civicDidStore: civicStore as never } });
        h.standing.set(NOUS, {});
        const r = await h.app.inject({ method: 'POST', url: '/api/v1/brain/token/register', payload: body(brainKey()) });
        expect(r.statusCode).toBe(403);
        expect(r.json()).toEqual({ error: 'civic_did_not_active' });
        expect(h.brains.keys.has(NOUS)).toBe(false);
        expect(h.passStore.rows.size).toBe(0);
    });

    it('a different key than the bound one → 403 brain_key_not_enrolled; a bad signature → 401', async () => {
        h = makeHarness({ services: { civicDidStore: civicStore as never } });
        const k = brainKey();
        h.brains.add(NOUS, k);
        h.standing.set(NOUS, {});
        expect((await h.app.inject({ method: 'POST', url: '/api/v1/brain/token/register', payload: body(brainKey()) })).statusCode).toBe(403);
        const bad = { ...body(k), issued_at: 99 }; // signature no longer matches the body
        expect((await h.app.inject({ method: 'POST', url: '/api/v1/brain/token/register', payload: bad })).statusCode).toBe(401);
        expect(h.passStore.rows.size).toBe(0);
    });

    it('frozen / exiled here, or a foreign citizenship that cannot be confirmed → refused, no pass', async () => {
        for (const [st, code, reason] of [
            [{ frozenIn: ['genesis'] }, 409, 'frozen'],
            [{ exiledFrom: [{ grid: 'genesis', kind: 'exile' as const }] }, 403, 'exiled'],
            [{ citizenOf: ['testgrid'] }, 403, 'foreign_unconfirmed'],
        ] as const) {
            h = makeHarness({ services: { civicDidStore: civicStore as never } });
            const k = brainKey();
            h.brains.add(NOUS, k);
            h.standing.set(NOUS, st);
            const r = await h.app.inject({ method: 'POST', url: '/api/v1/brain/token/register', payload: body(k) });
            expect([reason, r.statusCode, r.json()]).toEqual([reason, code, { error: 'immigration_refused', reason }]);
            expect(h.passStore.rows.size).toBe(0);
            await h.app.close();
            h = undefined;
        }
    });
});
