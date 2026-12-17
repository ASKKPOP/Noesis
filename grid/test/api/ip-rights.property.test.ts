import { expect, it } from 'vitest';
import fc from 'fast-check';
import type { Pool } from 'mysql2/promise';
import { MIGRATIONS } from '../../src/db/schema.js';
import { sqlitePool, OVERSIGHT_DDL } from '../helpers/sqlite-pool.js';
import { buildServer } from '../../src/api/server.js';
import { WorldClock } from '../../src/clock/ticker.js';
import { SpatialMap } from '../../src/space/map.js';
import { LogosEngine } from '../../src/logos/engine.js';
import { AuditChain } from '../../src/audit/chain.js';
import { startSession } from '../../src/api/portal/auth.js';
import { listRights, registerRight } from '../../src/api/routes/ip-rights.js';

const url = '/api/v1/civic/ip-rights';
const owner = 'did:civic:noesis:alice';
const right = { id: 'a4374394-cad4-48d9-b218-749bfff45a00', kind: 'Copyright', title: '창작물 🪐' };

function database() {
    const migration = MIGRATIONS.find(m => m.name === 'private_ip_rights')!;
    const { db, pool } = sqlitePool(OVERSIGHT_DDL + migration.up.split(' ENGINE=')[0]);
    // Keep the production queries intact and translate only SQLite's duplicate key code.
    const adapter = {
        async query(sql: string, values: unknown[]) {
            try { return await pool.query(sql, values); }
            catch (error) {
                if ((error as {code?: string}).code === 'SQLITE_CONSTRAINT_PRIMARYKEY') {
                    throw Object.assign(new Error('Duplicate'), { code: 'ER_DUP_ENTRY' });
                }
                throw error;
            }
        },
    } as unknown as Pool;
    return { db, pool: adapter };
}

it('requires a civic session and accepts only the three registration fields', async () => {
    const { db, pool } = database();
    const app = buildServer({
        clock: new WorldClock({ tickRateMs: 100_000 }), space: new SpatialMap(),
        logos: new LogosEngine(), audit: new AuditChain(), gridName: 'genesis', pool,
    });
    try {
        const headers = { authorization: 'Bearer ' + await startSession({ sub: owner }, 3600) };
        const post = (payload: object) => app.inject({ method: 'POST', url, headers, payload });
        for (const method of ['GET', 'POST'] as const) {
            expect((await app.inject({ method, url })).statusCode).toBe(401);
        }
        for (const bad of [{ civic_did: owner }, { details: 'private' }, { reference: 'https://example.org' },
            { kind: 'other' }, { id: right.id.toUpperCase() }, { title: '' }, { title: ' space' },
            { title: 'line\nbreak' }, { title: '\ud800' }, { title: '🪐'.repeat(201) }]) {
            expect((await post({ ...right, ...bad })).statusCode).toBe(400);
        }
        const results = await Promise.all([post(right), post(right), post({ ...right, title: 'different' })]);
        expect(results.map(r => r.statusCode)).toEqual([200, 200, 409]);
        expect(results[0].json()).toEqual({ civic_did: owner, right });
        const response = await app.inject({ method: 'GET', url, headers });
        expect(response.json()).toEqual({ civic_did: owner, rights: [right] });
        expect(response.headers['cache-control']).toBe('no-store');
        expect((await post({ ...right, id: right.id.slice(0, -1) + '1', title: '🪐'.repeat(200) })).statusCode).toBe(200);
    } finally {
        await app.close();
        db.close();
    }
});

// P-GRIDIP-01 regression: two callers can hold the same UUID without sharing rows.
it('isolates repeated IDs across owners and Grids', async () => {
    const { db, pool } = database();
    try {
        const value = { ...right, title: 'A' };
        await registerRight(pool, 'genesis', owner + '2', value);
        await registerRight(pool, 'genesis', owner, value);
        await registerRight(pool, 'genesis', owner, value);
        await registerRight(pool, 'other', owner, { ...value, title: 'B' });
        expect(await listRights(pool, 'genesis', owner)).toEqual([value]);
    } finally { db.close(); }
});

// P-GRIDIP-01
for (const seed of [161400, 161401]) {
    it('scopes immutable registrations by Grid, owner and UUID, seed ' + seed, async () => {
        const { db, pool } = database();
        console.log('P-GRIDIP-01 seed', seed);
        try {
            await fc.assert(fc.asyncProperty(fc.array(fc.record({
                grid: fc.constantFrom('genesis', 'other'),
                did: fc.constantFrom(owner, owner + '2'),
                id: fc.integer({ min: 0, max: 1 }),
                title: fc.constantFrom('A', 'B'),
                kind: fc.constantFrom('Copyright', 'Patent'),
            }), { minLength: 2, maxLength: 12 }), async steps => {
                db.exec('DELETE FROM civic_ip_rights');
                const expected = new Map<string, typeof right>();
                for (const { grid, did, id, title, kind } of steps) {
                    const value = { id: right.id.slice(0, -1) + id, title, kind };
                    const key = grid + '/' + did + '/' + id;
                    const existing = expected.get(key);
                    const ok = !existing || (existing.kind === kind && existing.title === title);
                    expect(await registerRight(pool, grid, did, value)).toBe(ok);
                    if (ok) expected.set(key, value);
                    const items = [0, 1].map(i => expected.get(grid + '/' + did + '/' + i)).filter(Boolean);
                    expect(await listRights(pool, grid, did)).toEqual(items);
                }
            }), { numRuns: 1000, seed });
        } finally { db.close(); }
    }, 30_000);
}
