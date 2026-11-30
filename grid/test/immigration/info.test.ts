/**
 * D-V3-48 Task B4 — the Immigration Center's info wall and search: open, and nothing private.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { makeHarness, type Harness } from './helpers.js';
import { NousRegistry } from '../../src/registry/registry.js';

let h: Harness | undefined;
afterEach(async () => { await h?.app.close(); h = undefined; });

function registry(): NousRegistry {
    const r = new NousRegistry();
    r.spawn({ name: 'Sophia Prime', did: 'did:noesis:nous:sophia-prime', publicKey: 'pk1', region: 'agora' } as never, 'genesis.noesis', 0, 777);
    r.spawn({ name: 'Hidden One', did: 'did:noesis:nous:hidden', publicKey: 'pk2', region: 'agora' } as never, 'genesis.noesis', 0, 999);
    r.setVisibility('did:noesis:nous:hidden', true);
    return r;
}

describe('immigration info + search (B4)', () => {
    it('info is open in enforce mode and carries the profile, Polis, laws, land, Nous count, visibility', async () => {
        h = makeHarness({ mode: 'enforce', services: { registry: registry() } });
        const r = await h.app.inject({ method: 'GET', url: '/api/v1/immigration/info' });
        expect(r.statusCode).toBe(200);
        const body = r.json();
        expect(body).toMatchObject({ grid: 'Genesis', polis: 'Genesis Polis', description: 'The first Grid.', visibility: 'public', nous_count: 2 });
        expect(Array.isArray(body.laws)).toBe(true);
        expect(body.unavailable).toEqual(expect.arrayContaining(['zones', 'land']));
        const text = JSON.stringify(body);
        for (const secret of ['did:noesis', '777', '999', 'balance', 'pk1']) expect(text).not.toContain(secret);
    });

    it('search matches laws, zones and public Nous names — never a hidden Nous, never a DID or balance', async () => {
        h = makeHarness({ mode: 'enforce', services: { registry: registry() } });
        const r = await h.app.inject({ method: 'GET', url: '/api/v1/immigration/search?q=one' });
        expect(r.statusCode).toBe(200);
        expect(r.json().nous).toEqual([]);
        const s = await h.app.inject({ method: 'GET', url: '/api/v1/immigration/search?q=SOPHIA' });
        expect(s.json().nous).toEqual([{ name: 'Sophia Prime' }]);
        expect(JSON.stringify(s.json())).not.toContain('did:noesis');
    });

    it('q must be 1–80 characters', async () => {
        h = makeHarness();
        for (const q of ['', '%20%20', 'x'.repeat(81)]) {
            expect((await h.app.inject({ method: 'GET', url: `/api/v1/immigration/search?q=${q}` })).statusCode).toBe(400);
        }
        expect((await h.app.inject({ method: 'GET', url: '/api/v1/immigration/search' })).statusCode).toBe(400);
        expect((await h.app.inject({ method: 'GET', url: `/api/v1/immigration/search?q=${'x'.repeat(80)}` })).statusCode).toBe(200);
    });
});
