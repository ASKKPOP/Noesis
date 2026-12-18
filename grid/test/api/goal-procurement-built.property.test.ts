import Fastify from 'fastify';
import fc from 'fast-check';
import { expect, it } from 'vitest';
import { registerProcurementRoutes } from '../../src/api/routes/procurement.js';
import { makeProcurementDb } from '../helpers/procurement-db.js';
import type { GridServices } from '../../src/api/server.js';
import type { DIDContext } from '../../src/api/preHandlers/types.js';
import '../../src/api/preHandlers/types.js';

const grid = 'genesis';
const winner = 'did:civic:noesis:builder';
const other = 'did:civic:noesis:other';
const contract = 'c';
const seed = Number(process.env.PBT_SEED ?? '1729');
const numRuns = Number(process.env.PBT_RUNS ?? '1000');
console.log(`[P-GOALBUILD-01/02] seed=${seed} cases=${numRuns}`);
const hash = (n: number) => n.toString(16).padStart(64, '0');

it('P-GOALBUILD-01 and P-GOALBUILD-02: exact first design CAS, stale requests and retries never change another version', async () => {
    const db = makeProcurementDb();
    const app = Fastify();
    app.addHook('onRequest', async req => {
        const did = req.headers['x-test-did'];
        (req as never as { didContext: DIDContext | null }).didContext = typeof did === 'string'
            ? { did, tier: 'civic_member' } : null;
    });
    registerProcurementRoutes(app, { pool: db.pool, gridName: grid, currentTick: () => 42 } as unknown as GridServices);
    const post = (did: string, body: object) => app.inject({ method: 'POST', url: `/api/v1/procurement/contracts/${contract}/built`, payload: body, headers: { 'x-test-did': did } });
    try {
        await fc.assert(fc.asyncProperty(fc.record({
            expected: fc.nat(9), differs: fc.boolean(), caller: fc.constantFrom(winner, other, 'did:civic:noesis:Builder', 'did:civic:noesis:human:h'),
            status: fc.constantFrom('active', 'active', 'built', 'fired', 'settled'), returns: fc.nat(2),
            build: fc.boolean(), legacy: fc.boolean(), sameGrid: fc.boolean(),
        }), async s => {
            const rowGrid = s.sameGrid ? grid : 'foreign';
            db.notices.set('n', { notice_id: 'n', grid_name: rowGrid, parcel_id: s.build ? 'parcel' : null, importance: 'routine' });
            const stored = s.differs ? (s.expected + 1) % 10 : s.expected;
            const row = { contract_id: contract, notice_id: 'n', grid_name: rowGrid, winner_did: winner, status: s.status, returned_count: s.returns, design_sha256: hash(stored), built_at_s: null };
            db.contracts.set(contract, row);
            const body = s.legacy ? {} : { expected_design_sha256: hash(s.expected), expected_returned_count: 0 };
            const allowed = s.sameGrid && s.status === 'active' && s.caller === winner && (s.legacy || (s.build && s.returns === 0 && s.expected === stored));
            const first = await post(s.caller, body);
            expect(first.statusCode === 200).toBe(allowed);
            if (allowed && !s.legacy) expect(first.json()).toEqual({ ok: true, status: 'built', design_sha256: hash(s.expected), returned_count: 0 });
            expect(row.status).toBe(allowed ? 'built' : s.status);
            const before = { ...row };
            const retry = await post(s.caller, body);
            expect(retry.statusCode).not.toBe(200);
            expect(row).toEqual(before);
        }), { seed, numRuns });
        db.notices.set('n', { notice_id: 'n', grid_name: grid, parcel_id: 'parcel', importance: 'routine' });
        db.contracts.set(contract, { contract_id: contract, notice_id: 'n', grid_name: grid, winner_did: winner, status: 'active', returned_count: 0, design_sha256: hash(0) });
        for (const invalid of [{ expected_design_sha256: hash(0) }, { expected_returned_count: 0 }, { expected_design_sha256: hash(0), expected_returned_count: 1 }, { expected_design_sha256: 'x', expected_returned_count: 0 }]) {
            expect((await post(winner, invalid)).statusCode).toBe(400);
            expect(db.contracts.get(contract)!.status).toBe('active');
        }

        const getMine = (query: string) => app.inject({ method: 'GET', url: `/api/v1/procurement/contracts/mine${query}`, headers: { 'x-test-did': winner } });
        expect((await getMine('')).json()).not.toHaveProperty('first_design_cas_version');
        expect((await getMine('?first_design_cas=1')).json()).toMatchObject({ first_design_cas_version: 1 });
        const body = { expected_design_sha256: hash(0), expected_returned_count: 0 };
        const competing = await Promise.all([post(winner, body), post(winner, body)]);
        expect(competing.map(r => r.statusCode).sort()).toEqual([200, 409]);
        expect(db.contracts.get(contract)!.status).toBe('built');
        db.contracts.get(contract)!.status = 'active';
        db.contracts.get(contract)!.returned_count = 1;
        expect((await post(winner, body)).statusCode).toBe(409);
        expect(db.contracts.get(contract)!.status).toBe('active');
    } finally {
        await app.close();
    }
});
