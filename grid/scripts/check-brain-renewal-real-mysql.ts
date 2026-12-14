/** P-BREN-01/02 on the real MySQL schema and the normal signed heartbeat. */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { setTimeout } from 'node:timers/promises';
import { buildServer, type GridServices } from '../src/api/server.js';
import { AuditChain } from '../src/audit/chain.js';
import { CivicDidStore } from '../src/civic-registry/civic-did-store.js';
import { WorldClock } from '../src/clock/ticker.js';
import { DatabaseConnection } from '../src/db/connection.js';
import { BrainTokenStore } from '../src/db/stores/brain-token-store.js';
import { LogosEngine } from '../src/logos/engine.js';
import { SpatialMap } from '../src/space/map.js';
import { brainJwt, edKey, pqKey } from '../test/helpers/brain-pq.js';

const now = () => Math.floor(Date.now() / 1000);
const config = {
    host: process.env.MYSQL_HOST ?? '127.0.0.1', port: Number(process.env.MYSQL_PORT ?? 3306),
    user: process.env.MYSQL_USER ?? 'root', password: process.env.MYSQL_PASSWORD ?? 'root',
    database: process.env.MYSQL_DATABASE ?? 'noesis_grid',
};
const gridName = 'renewal-ci-' + randomBytes(6).toString('hex');
const brain = 'did:noesis:nous:renewal-fixture';
const civic = 'did:civic:noesis:renewal-fixture';
const human = 'did:noesis:human:0x00000000000000000000000000000000000000a1';
async function main(): Promise<void> {
    const db = new DatabaseConnection(config);
    const pool = db.getPool();
    const store = new BrainTokenStore({ gridName, pool });
    const ed = edKey();
    const pq = pqKey(randomBytes(32));
    const app = buildServer({
        clock: new WorldClock({ tickRateMs: 100_000 }), space: new SpatialMap(), logos: new LogosEngine(),
        currentTick: () => 1, audit: new AuditChain(), gridName, pool, civicDidStore: new CivicDidStore(pool),
        brainTokenStore: store, presenceService: {
            onHeartbeat: async () => ({ presenceStatus: 'awake', lastSeenTick: 1 }),
            isFrozen: async () => (await new CivicDidStore(pool).getByExistenceDid(gridName, brain))?.frozen ?? true,
        } as unknown as GridServices['presenceService'],
    });

    async function call(path: string, key = pq) {
        const token = await brainJwt(key, { iss: brain, sub: civic, exp: now() + 300 });
        const headers = { authorization: 'Bearer ' + token };
        return path.endsWith('/presence')
            ? app.inject({ method: 'POST', url: path, headers, payload: {} })
            : app.inject({ method: 'GET', url: path, headers });
    }

    const heartbeat = '/api/v1/civic/presence';
    const settings = '/api/v1/operator/me/brain-settings';
    const expiry = () => store.getByDid(brain).then(row => row?.expiresAt);
    async function seedExpiry(value: number) {
        await pool.execute('UPDATE brain_tokens SET expires_at=? WHERE grid_name=? AND brain_did=?', [value, gridName, brain]);
    }

    try {
        await pool.execute(`INSERT INTO civic_did_registry
          (grid_name,civic_did,existence_did,credential_json,status,issued_at_tick,frozen,existence_public_key_jwk)
          VALUES (?,?,?,'{}','active',1,0,?)`, [gridName, civic, brain, JSON.stringify(ed.jwk)]);
        const issued = now();
        await store.insert({ brainDid: brain, publicKeyJwk: ed.jwk, pqPublicKeyJwk: pq.jwk,
            issuedAt: issued, expiresAt: issued + 30, revoked: false, operatorDid: null });
        assert.equal(await store.setOwner(brain, human), true);

        const expired = now() - 1;
        await seedExpiry(expired);
        await call(heartbeat);
        assert.equal(await expiry(), expired);
        assert.equal((await call(settings)).statusCode, 401);

        const cutoff = now() + 7;
        await seedExpiry(cutoff);
        await call(heartbeat, ed);
        assert.equal(await expiry(), cutoff, 'a classical token cannot renew a post-quantum registration');

        const before = await store.getByDid(brain);
        assert(before);
        await Promise.all(Array.from({ length: 6 }, () => call(heartbeat))).then(replies =>
            replies.forEach(reply => assert.equal(reply.statusCode, 200, reply.body)));
        const after = await store.getByDid(brain);
        assert(after);
        assert(after.expiresAt > issued + 180 * 86_400 && after.expiresAt < issued + 186 * 86_400);
        assert.deepEqual(after, { ...before, expiresAt: after.expiresAt });

        await setTimeout(Math.max(0, (cutoff + 1 - now()) * 1000));
        assert(now() > cutoff);
        const resumed = await call(settings);
        assert.equal(resumed.statusCode, 200, resumed.body);
        assert.equal((await call(heartbeat)).statusCode, 200);
        assert.equal(await expiry(), after.expiresAt, 'retry must keep the same term');
        console.log('[brain renewal] current key only, concurrent heartbeats converge, settings and heartbeat continue after former expiry');
    } finally {
        await app.close();
        await pool.execute('DELETE FROM brain_tokens WHERE grid_name=? AND brain_did=?', [gridName, brain]);
        await pool.execute('DELETE FROM civic_did_registry WHERE grid_name=? AND civic_did=?', [gridName, civic]);
        await db.close();
    }
}

void main().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
