import { expect, it } from 'vitest';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { DatabaseConnection } from '../../src/db/connection.js';
import { MigrationRunner } from '../../src/db/migration-runner.js';
import { BrainTokenStore } from '../../src/db/stores/brain-token-store.js';
import { CivicDidStore } from '../../src/civic-registry/civic-did-store.js';
import { COOKIE_NAME, startSession } from '../../src/api/portal/auth.js';
import { buildServer } from '../../src/api/server.js';
import { WorldClock } from '../../src/clock/ticker.js';
import { SpatialMap } from '../../src/space/map.js';
import { LogosEngine } from '../../src/logos/engine.js';
import { AuditChain } from '../../src/audit/chain.js';

it.runIf(process.env.BOARD_MYSQL_TEST === '1')('private board lifecycle through Portal sessions and a signed Brain bearer', async () => {
    const db = DatabaseConnection.fromEnv();
    const gridName = 'genesis';
    const pool = db.getPool();
    const brainTokenStore = new BrainTokenStore({ gridName, pool });
    const app = buildServer({
        clock: new WorldClock({ tickRateMs: 100_000 }), space: new SpatialMap(), logos: new LogosEngine(),
        audit: new AuditChain(), gridName, pool, brainTokenStore, civicDidStore: new CivicDidStore(pool),
    });
    const owner = 'did:noesis:human:owner';
    const reader = 'did:noesis:human:reader';
    const nous = 'did:noesis:nous:board';
    const civic = 'did:civic:noesis:board';
    const portal = '/api/v1/portal/project-boards';
    const brain = '/api/v1/project-boards';
    const session = async (did: string, grid_name = gridName) => ({ [COOKIE_NAME]: await startSession({ did, grid_name }) });
    const mine = await session(owner);
    const theirs = await session(reader);
    const post = (cookies: Record<string, string>, payload: object, url = portal) =>
        app.inject({ method: 'POST', url, cookies, payload });
    const get = (cookies: Record<string, string>, path = '') => app.inject({ method: 'GET', url: portal + path, cookies });
    try {
        const migrations = new MigrationRunner(db);
        await migrations.run();
        expect(await migrations.run()).toBe(0);
        for (const did of [owner, reader]) {
            await db.execute('INSERT INTO human_users (grid_name, did, eth_address) VALUES (?, ?, ?)', [gridName, did, did]);
            await db.execute('INSERT INTO nous_sponsors VALUES (?, ?, ?, 0)', [gridName, did, nous]);
        }
        const input = { nousDid: nous, parentId: null, series: 'MW', values: Array(336).fill(1),
            startUtc: '2024-01-01T00:00:00Z', sourceUrl: 'https://example.org/power', isSimulation: true, nextQuestion: '한글' };
        expect((await get({})).statusCode).toBe(401);
        expect((await get(await session(owner, 'other'))).statusCode).toBe(401);
        expect((await post(mine, input)).statusCode).toBe(403);
        const solo = await post(mine, { ...input, nousDid: '' });
        expect(solo.statusCode, solo.body).toBe(200);
        const { privateKey, publicKey } = await generateKeyPair('EdDSA', { crv: 'Ed25519' });
        const jwk = await exportJWK(publicKey);
        await db.execute(`INSERT INTO nous_registrations
            (request_id, nous_type, registrant_did, nous_did, target_grid, status, filed_tick, brain_key_x)
            VALUES ('reg','A',?,?,?,'approved',0,?)`, [owner, nous, gridName, jwk.x]);
        await db.execute(`INSERT INTO civic_did_registry (grid_name, civic_did, existence_did, credential_json, issued_at_tick)
            VALUES (?, ?, ?, '{}', 0)`, [gridName, civic, nous]);
        await db.execute(`INSERT INTO brain_tokens (grid_name, brain_did, public_key_jwk, issued_at, expires_at, operator_did)
            VALUES (?, ?, ?, 1, 4000000000, ?)`, [gridName, nous, JSON.stringify(jwk), owner]);
        const jwt = await new SignJWT({ sub: civic }).setProtectedHeader({ alg: 'EdDSA' })
            .setIssuer(nous).setIssuedAt().setExpirationTime('1h').sign(privateKey);
        const readBrain = (path: string) => app.inject({ method: 'GET', url: brain + path, headers: { authorization: 'Bearer ' + jwt } });
        expect((await get(mine)).json().nous).toEqual([nous]);
        expect((await post(theirs, input)).statusCode).toBe(403);
        const created = await post(mine, input);
        expect(created.statusCode, created.body).toBe(200);
        const { id, revisionId } = created.json();
        const path = '/' + id;
        expect((await get(theirs, path)).statusCode).toBe(404);
        expect((await get(theirs)).json().boards).toEqual([]);
        expect((await readBrain('')).json().boards.map(b => b.id)).toEqual([id]);
        expect((await readBrain(path)).statusCode).toBe(200);
        expect((await readBrain('/' + solo.json().id)).statusCode).toBe(404);
        expect((await app.inject({ method: 'GET', url: brain + path, cookies: mine })).statusCode).toBe(401);
        const share = (grant: boolean) => post(mine, { did: reader, grant }, portal + path + '/readers');
        expect((await share(true)).statusCode).toBe(200);
        const shared = await get(theirs, path);
        expect(shared.headers['cache-control']).toContain('no-store');
        expect(shared.json().readers).toEqual([]);
        expect((await get(theirs)).json().boards[0].owner).toBe(false);
        expect((await post(theirs, { did: owner, grant: true }, portal + path + '/readers')).statusCode).toBe(404);
        const update = { ...input, id, parentId: revisionId, series: 'new' };
        expect((await post(theirs, update)).statusCode).toBe(404);
        expect((await share(false)).statusCode).toBe(200);
        expect((await get(theirs, path)).statusCode).toBe(404);
        const writes = await Promise.all([post(mine, update), post(mine, update)]);
        expect(writes.map(w => w.statusCode).sort()).toEqual([200, 409]);
        const { revisions } = (await get(mine, path)).json();
        expect(revisions).toHaveLength(2);
        expect(revisions[1]).toEqual(shared.json().revisions[0]);
        expect(revisions[0].parentId).toBe(revisionId);
        expect(revisions[1].nextQuestion).toBe('한글');
        await db.execute('UPDATE human_users SET frozen = 1 WHERE did = ?', [owner]);
        expect((await get(mine)).statusCode).toBe(403);
        expect((await readBrain(path)).statusCode).toBe(404);
        await db.execute('UPDATE human_users SET frozen = 0 WHERE did = ?', [owner]);
        await db.execute('DELETE FROM nous_sponsors WHERE human_did = ?', [owner]);
        expect((await readBrain(path)).statusCode).toBe(404);
        expect((await get(mine, path)).statusCode).toBe(200);
    } finally {
        await app.close();
        await db.close();
    }
}, 60000);
