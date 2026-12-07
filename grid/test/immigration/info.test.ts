/**
 * D-V3-48 Task B4 — the Immigration Center's info wall and search: open, and nothing private.
 * Plus the open counts (P-IMMINFO-01..05): law descriptions, homes, visitors present, residents housed.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { makeHarness, infoPool, GRID, type Harness } from './helpers.js';
import { NousRegistry } from '../../src/registry/registry.js';
import { ParcelRegistry } from '../../src/civic/parcel-registry.js';
import { MySqlPassStore, PASS_SQL } from '../../src/immigration/pass-store.js';
import { RESIDENTS_SQL } from '../../src/zoning/residence-store.js';
import type { Pool } from 'mysql2/promise';

let h: Harness | undefined;
afterEach(async () => { await h?.app.close(); h = undefined; });

function registry(): NousRegistry {
    const r = new NousRegistry();
    r.spawn({ name: 'Sophia Prime', did: 'did:noesis:nous:sophia-prime', publicKey: 'pk1', region: 'agora' } as never, 'genesis.noesis', 0, 777);
    r.spawn({ name: 'Hidden One', did: 'did:noesis:nous:hidden', publicKey: 'pk2', region: 'agora' } as never, 'genesis.noesis', 0, 999);
    r.setVisibility('did:noesis:nous:hidden', true);
    return r;
}

/** Genesis-shaped land: 24 residential (3 owned, one of them built-on in the registry sense), 4 business (1 owned). */
function land(): ParcelRegistry {
    const reg = new ParcelRegistry('genesis');
    reg.seedZone({ zoneId: 'residential', count: 24, priceWei: 400, ring: 3 });
    reg.seedZone({ zoneId: 'business', count: 4, priceWei: 900, ring: 2 });
    for (const [id, owner] of [['genesis:residential:0001', 'did:noesis:human:owner-a'], ['genesis:residential:0002', 'did:noesis:nous:owner-b'],
        ['genesis:residential:0013', 'did:noesis:human:owner-c'], ['genesis:business:0001', 'did:noesis:human:owner-d']] as const) {
        reg.upsert({ ...reg.get(id)!, ownerDid: owner });
    }
    return reg;
}

const CIVIC_A = 'did:civic:noesis:genesis:alpha';
const CIVIC_B = 'did:civic:noesis:genesis:beta';
const CIVIC_C = 'did:civic:noesis:genesis:gamma';
const NOUS_B = 'did:noesis:nous:beta';
const tables = {
    housed: [
        { grid_name: GRID, civic_did: CIVIC_A },          // keyed by the Civic-DID
        { grid_name: GRID, civic_did: NOUS_B },           // keyed by the existence-DID (Phase 54)
        { grid_name: GRID, civic_did: CIVIC_C },          // revoked: not counted
        { grid_name: 'Commerce', civic_did: 'did:civic:noesis:commerce:x' },
    ],
    civic: [
        { grid_name: GRID, civic_did: CIVIC_A, existence_did: 'did:noesis:human:alpha', status: 'active' },
        { grid_name: GRID, civic_did: CIVIC_B, existence_did: NOUS_B, status: 'active' },
        { grid_name: GRID, civic_did: CIVIC_C, existence_did: 'did:noesis:human:gamma', status: 'revoked' },
        { grid_name: GRID, civic_did: 'did:civic:noesis:genesis:unhoused', existence_did: 'did:noesis:human:u', status: 'active' },
        { grid_name: 'Commerce', civic_did: 'did:civic:noesis:commerce:x', existence_did: 'did:noesis:human:x', status: 'active' },
    ],
};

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

describe('immigration info — open counts (P-IMMINFO-01..05)', () => {
    async function seeded(): Promise<Harness> {
        const hh = makeHarness({ mode: 'enforce', services: { registry: registry(), parcels: { registry: land() } as never, pool: infoPool(tables) } });
        // two visitors (one with two passes), a citizen pass, an expired and a revoked visitor pass
        const p = hh.immigration.passes;
        await p.issuePass('did:noesis:human:visitor-one', GRID);
        await p.issuePass('did:noesis:human:visitor-one', GRID);
        await p.issuePass('did:noesis:nous:visitor-two', GRID);
        await p.issuePass('did:noesis:human:citizen-one', GRID, 'citizen');
        const gone = await p.issuePass('did:noesis:human:revoked-one', GRID);
        await p.revokePass(gone.pid);
        return hh;
    }

    it('carries law descriptions, homes and people — counts only', async () => {
        h = await seeded();
        const body = (await h.app.inject({ method: 'GET', url: '/api/v1/immigration/info' })).json();
        expect(body.homes).toEqual({ parcels: 24, owned: 3, for_sale: 21 });
        expect(body.land).toEqual({ parcels: 28, owned: 4, built: 0, for_sale: 24 });
        expect(body.people).toEqual({ visitors_present: 2, residents_housed: 2 });
        expect(body.unavailable).not.toContain('homes');
        expect(body.unavailable).not.toContain('visitors');
        expect(body.unavailable).not.toContain('residents');
        const text = JSON.stringify(body);
        for (const pass of h.passStore.rows.keys()) expect(text).not.toContain(pass);
        for (const secret of ['did:', 'res-', 'owner-', 'visitor-one', 'citizen-one', 'alpha', 'beta', 'gamma']) expect(text).not.toContain(secret);
    });

    it('a visitor pass that expires stops counting', async () => {
        h = await seeded();
        h.advance(365 * 24 * 3600 * 1000);
        const body = (await h.app.inject({ method: 'GET', url: '/api/v1/immigration/info' })).json();
        expect(body.people.visitors_present).toBe(0);
    });

    it('laws carry their public description, never the proposer or rule logic', async () => {
        const { LogosEngine } = await import('../../src/logos/engine.js');
        const engine = new LogosEngine();
        engine.addLaw({
            id: 'law-secret-id', title: 'Quiet hours', description: 'No loud trade after dark.', severity: 'minor', status: 'active',
            proposedBy: 'did:noesis:nous:proposer', ruleLogic: { condition: { type: 'true' }, action: 'warn', sanction_on_violation: 'warning' },
        } as never);
        engine.addLaw({ id: 'law-2', title: 'No text', severity: 'minor', status: 'active', ruleLogic: { condition: { type: 'true' }, action: 'warn', sanction_on_violation: 'warning' } } as never);
        h = makeHarness({ services: { logos: engine } });
        const body = (await h.app.inject({ method: 'GET', url: '/api/v1/immigration/info' })).json();
        expect(body.laws).toEqual([{ title: 'Quiet hours', description: 'No loud trade after dark.' }, { title: 'No text', description: '' }]);
        const text = JSON.stringify(body);
        for (const secret of ['proposer', 'law-secret-id', 'warning', 'condition']) expect(text).not.toContain(secret);
    });

    it('people that cannot be read are null (never 0) and named in unavailable', async () => {
        h = makeHarness({ services: { pool: infoPool({ down: true }) } });
        const broken = h.immigration.passes as { visitorsPresent(): Promise<number> };
        broken.visitorsPresent = async () => { throw new Error('db down'); };
        const body = (await h.app.inject({ method: 'GET', url: '/api/v1/immigration/info' })).json();
        expect(body.people).toEqual({ visitors_present: null, residents_housed: null });
        expect(body.unavailable).toEqual(expect.arrayContaining(['visitors', 'residents', 'homes', 'land', 'zones']));
        expect(body.homes).toEqual({ parcels: 0, owned: 0, for_sale: 0 });
    });

    it('no pool: residents null, visitors still counted from the border', async () => {
        h = makeHarness();
        await h.immigration.passes.issuePass('did:noesis:human:solo', GRID);
        const body = (await h.app.inject({ method: 'GET', url: '/api/v1/immigration/info' })).json();
        expect(body.people).toEqual({ visitors_present: 1, residents_housed: null });
        expect(body.unavailable).toContain('residents');
        expect(body.unavailable).not.toContain('visitors');
    });

    it('the MySQL visitor count uses the same live rule as isLive, visitor basis, this Grid', async () => {
        const sql = PASS_SQL.countVisitorsPresent;
        for (const part of ['COUNT(DISTINCT existence_did)', 'grid_name = ?', "basis = 'visitor'", 'revoked_at IS NULL', 'expires_at > ?']) expect(sql).toContain(part);
        const seen: unknown[][] = [];
        const pool = { async query(_s: string, params: unknown[]) { seen.push(params); return [[{ n: '3' }], []]; } } as unknown as Pool;
        expect(await new MySqlPassStore(pool).countVisitorsPresent('genesis', 42)).toBe(3);
        expect(seen).toEqual([['genesis', 42]]);
        for (const n of [null, undefined, '', 'x', -1, 1.5]) {
            const bad = { async query() { return [[{ n }], []]; } } as unknown as Pool;
            await expect(new MySqlPassStore(bad).countVisitorsPresent('genesis', 42)).rejects.toThrow();
        }
    });

    it('the residents reads are scoped to this Grid', () => {
        expect(RESIDENTS_SQL.housed).toMatch(/FROM residence_assignments WHERE grid_name = \?$/);
        expect(RESIDENTS_SQL.civic).toMatch(/FROM civic_did_registry WHERE grid_name = \?$/);
    });
});
