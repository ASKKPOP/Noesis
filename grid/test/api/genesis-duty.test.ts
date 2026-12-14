import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { expect, it } from 'vitest';
import { COOKIE_NAME, startSession } from '../../src/api/portal/auth.js';
import { buildServer, type GridServices } from '../../src/api/server.js';
import { AuditChain } from '../../src/audit/chain.js';
import { CivicDidStore } from '../../src/civic-registry/civic-did-store.js';
import { WorldClock } from '../../src/clock/ticker.js';
import { BrainTokenStore } from '../../src/db/stores/brain-token-store.js';
import { InMemoryGovBillStore } from '../../src/gov/gov-bill-store.js';
import { LogosEngine } from '../../src/logos/engine.js';
import { SpatialMap } from '../../src/space/map.js';
import { sqlitePool } from '../helpers/sqlite-pool.js';

const url = '/api/v1/civic/operations';
const overview = '/api/v1/grid-manager/overview';

async function fixture(gridName = 'Genesis') {
    const { db, pool } = sqlitePool();
    db.exec(`
        ALTER TABLE civic_did_registry ADD COLUMN frozen INTEGER DEFAULT 0;
        ALTER TABLE civic_dues ADD COLUMN due_tick INTEGER;
        INSERT INTO support_tickets VALUES ('t1','private','private','private','open'), ('t2','private','private','private','closed');
        INSERT INTO nous_registrations (target_grid, status) VALUES ('Genesis','requested'), ('Genesis','polis_pending'), ('Elsewhere','requested');
    `);
    const admin = 'did:noesis:human:0x00000000000000000000000000000000000000a1';
    const services: GridServices = {
        gridName, pool, humanPool: pool, clock: new WorldClock({ tickRateMs: 100_000 }), space: new SpatialMap(),
        logos: new LogosEngine(), audit: new AuditChain(), govStore: new InMemoryGovBillStore(gridName),
        civicDidStore: new CivicDidStore(pool), brainTokenStore: new BrainTokenStore({ gridName, pool }),
        operatorAllowlist: new Map([[admin, { operatorId: 'op:11111111-1111-4111-8111-111111111111', tier: 1, source: 'db' }]]),
    };
    const app = buildServer(services);
    const cookies = { [COOKIE_NAME]: await startSession({ did: admin, grid_name: gridName }, 3600) };
    const brain = async (id: string) => {
        const iss = 'did:noesis:' + id;
        const sub = 'did:civic:noesis:' + id;
        const { privateKey, publicKey } = await generateKeyPair('EdDSA', { crv: 'Ed25519' });
        const jwk = { ...await exportJWK(publicKey), alg: 'EdDSA' };
        db.prepare('INSERT INTO civic_did_registry VALUES (?,?,?,?,?,?,?,?)').run(gridName, sub, iss, '{}', 'active', 0, null, 0);
        db.prepare('INSERT INTO brain_tokens VALUES (?,?,?,?,?,?,?,?,?,?,?)')
            .run(gridName, iss, JSON.stringify(jwk), null, null, null, 1, 86_401, 0, null, null);
        // The original key registration expired long ago. A Brain issues new signed bearers itself.
        return async (expires: string | null = '1h') => {
            const signer = new SignJWT({ sub }).setIssuer(iss).setProtectedHeader({ alg: 'EdDSA' });
            if (expires) signer.setExpirationTime(expires);
            return { authorization: 'Bearer ' + await signer.sign(privateKey) };
        };
    };
    const renew = await brain('sophia');
    const headers = await renew();
    const get = () => app.inject({ method: 'GET', url, headers });
    const post = (payload: object, auth = headers) => app.inject({ method: 'POST', url, headers: auth, payload });
    const manager = async () => (await app.inject({ method: 'GET', url: overview, cookies })).json();
    const close = async () => { await app.close(); db.close(); };
    return { app, get, post, manager, close, brain, renew, headers, services, db };
}

it('restricts checks to founder Brains and exposes only aggregate work, with one winner across clients', async () => {
    const { app, get, post, manager, close, brain, renew, headers, db, services } = await fixture();
    try {
        const ordinary = await (await brain('nous:sophia'))();
        expect((await app.inject({ method: 'GET', url })).statusCode).toBe(401);
        expect((await app.inject({ method: 'GET', url, headers: ordinary })).statusCode).toBe(403);
        expect((await app.inject({ method: 'GET', url: overview, headers })).statusCode).not.toBe(200);
        expect((await app.inject({ method: 'GET', url, headers: await renew('-1h') })).statusCode).toBe(401);
        const [first, next] = await Promise.all([get(), get()]);
        expect(first.statusCode, first.body).toBe(200);
        expect(first.headers['cache-control']).toContain('no-store');
        expect(first.json()).toEqual({ check_id: expect.any(String), open_registrations: 2, open_inspections: 0, open_tickets: 1, paused: false });
        expect(next.json()).toEqual(first.json());
        const body = { check_id: first.json().check_id, focus: 'support' };
        expect((await post(body, ordinary)).statusCode).toBe(403);
        expect((await post(body, await renew(null))).statusCode).toBe(403);
        expect((await post(body, await renew('-1h'))).statusCode).toBe(401);
        const other = await brain('hermes');
        expect((await post(body, await other())).statusCode).toBe(409);
        for (const bad of [{ ...body, focus: 'idle' }, { ...body, focus: 'clock' }, { ...body, focus: 'inspections' },
            { ...body, action: 'approve' }, { ...body, focus: ['support'] }, { ...body, focus: 'approve' }]) {
            expect((await post(bad)).statusCode).toBe(400);
        }
        expect((await post({ ...body, focus: 'x'.repeat(2048) })).statusCode).toBe(413);
        expect((await Promise.all([post(body, await renew('2h')), post(body, await renew('3h'))])).map(r => r.statusCode).sort()).toEqual([200, 409]);
        expect((await manager()).genesis_duty).toEqual([
            { name: 'Sophia', checked_at_ms: expect.any(Number), focus: 'support', active: true },
            { name: 'Hermes', checked_at_ms: null, focus: null, active: false },
            { name: 'Themis', checked_at_ms: null, focus: null, active: false },
        ]);
        const store = services.brainTokenStore;
        services.brainTokenStore = undefined;
        const degraded = await manager();
        expect(degraded.genesis_duty[0].active).toBe(false);
        expect(degraded.counts.open_tickets).toBe(1);
        services.brainTokenStore = store;
        db.exec('UPDATE civic_did_registry SET frozen=1');
        expect((await get()).statusCode).toBe(403);
        expect((await manager()).genesis_duty[0].active).toBe(false);
        db.exec('UPDATE civic_did_registry SET frozen=0; UPDATE brain_tokens SET revoked=1');
        expect((await get()).statusCode).toBe(401);
        expect((await manager()).genesis_duty[0].active).toBe(false);
        db.exec('UPDATE brain_tokens SET revoked=0');
        const second = (await get()).json();
        expect(second.check_id).not.toEqual(body.check_id);
        expect((await post(body)).statusCode).toBe(409);
        expect((await post({ check_id: second.check_id, focus: 'hold' })).statusCode).toBe(200);
        expect((await manager()).genesis_duty[0].active).toBe(false);
        services.humanPool = undefined;
        expect((await get()).statusCode).toBe(503);
        expect(services.audit.all()).toEqual([]);
    } finally { await close(); }
});

it('never assigns or advertises Genesis checks on other Grids', async () => {
    const { get, post, manager, close } = await fixture('Elsewhere');
    try {
        expect((await get()).statusCode).toBe(403);
        expect((await post({ check_id: 'other', focus: 'hold' })).statusCode).toBe(403);
        expect(await manager()).not.toHaveProperty('genesis_duty');
    } finally { await close(); }
});

it('counts every important inspection, even beyond the first 200 list entries', async () => {
    const { db, get, manager, close } = await fixture();
    try {
        db.exec(`
            INSERT INTO procurement_notices (notice_id,grid_name,importance) VALUES ('job','Genesis','important');
            WITH RECURSIVE seq(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM seq WHERE i < 201)
            INSERT INTO procurement_contracts (contract_id,notice_id,grid_name,status)
                SELECT i,'job','Genesis','built' FROM seq;
        `);
        expect((await get()).json().open_inspections).toBe(201);
        expect((await manager()).counts.open_inspections).toBe(201);
    } finally { await close(); }
});
