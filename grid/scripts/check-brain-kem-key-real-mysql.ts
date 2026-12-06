/**
 * Real-MySQL gate for a Brain's ML-KEM-768 key (D-PQC-09; P-KEMPQ-03, -04).
 *
 * The vitest suite runs the routes on an in-memory store. This script runs them on the MySQL
 * BrainTokenStore on a real MySQL 8.0, after the migration chain (run check-migrations-real-mysql.ts
 * first; same env variables), and asserts what only the database can show: migration 99's column is
 * a nullable JSON column after pq_rebind_kid; a bind through the real route is stored and read back
 * (MySQL reorders a JSON object's members) and the key directory serves it; `bindKemKey` writes once
 * — never over a key, never on a revoked or unknown row, and of two racing binds exactly one wins;
 * once the token key is bound a bind needs its ML-DSA signature; a second pool (a restarted Grid)
 * keeps the binding and the relay's no-downgrade rule; rotating the Ed25519 key (`upsert`) keeps
 * the KEM key. It removes the rows it wrote when it ends.
 *
 * Usage (CI: .github/workflows/real-mysql-migrations.yml):
 *   cd grid && npx tsx scripts/check-brain-kem-key-real-mysql.ts
 */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { DatabaseConnection } from '../src/db/connection.js';
import { BrainTokenStore } from '../src/db/stores/brain-token-store.js';
import { buildServer, type GridServices } from '../src/api/server.js';
import { WorldClock } from '../src/clock/ticker.js';
import { SpatialMap } from '../src/space/map.js';
import { LogosEngine } from '../src/logos/engine.js';
import { AuditChain } from '../src/audit/chain.js';
import { NousRegistry } from '../src/registry/registry.js';
import { kemBoundFor } from '../src/api/routes/brain-kem.js';
import { edKey, pqKey, pqBindBody, kemKey, kemBindBody } from '../test/helpers/brain-pq.js';

const TAG = '[check-brain-kem-key-real-mysql]';
const GRID = 'brainkemcheck';
const now = () => Math.floor(Date.now() / 1000);

async function main(): Promise<void> {
    const cfg = {
        host:     process.env['MYSQL_HOST']     ?? '127.0.0.1',
        port:     parseInt(process.env['MYSQL_PORT'] ?? '3306', 10),
        user:     process.env['MYSQL_USER']     ?? 'root',
        password: process.env['MYSQL_PASSWORD'] ?? 'root',
        database: process.env['MYSQL_DATABASE'] ?? 'noesis_grid',
    };
    const db = new DatabaseConnection(cfg);
    const pool = db.getPool();
    const store = new BrainTokenStore({ gridName: GRID, pool });
    const did = (n: string) => `did:noesis:nous:kem-check-${n}`;
    const app = buildServer({
        clock: new WorldClock({ tickRateMs: 100_000 }), space: new SpatialMap(), logos: new LogosEngine(),
        audit: new AuditChain(), gridName: GRID, registry: new NousRegistry(), brainTokenStore: store,
    });
    const svc = (s: BrainTokenStore) => ({ gridName: GRID, brainTokenStore: s }) as unknown as GridServices;
    const insert = (s: BrainTokenStore, d: string, jwk: Record<string, string>) =>
        s.insert({ brainDid: d, publicKeyJwk: jwk, issuedAt: now(), expiresAt: now() + 86400, revoked: false, operatorDid: null });
    const bind = (payload: object) => app.inject({ method: 'POST', url: '/api/v1/brain/token/register-kem', payload });
    try {
        // 1. Migration 99: a nullable JSON column right after pq_rebind_kid.
        const [cols] = await pool.query(
            `SELECT COLUMN_NAME, DATA_TYPE, IS_NULLABLE FROM information_schema.COLUMNS
             WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'brain_tokens' ORDER BY ORDINAL_POSITION`);
        const names = (cols as Array<Record<string, string>>).map((c) => c['COLUMN_NAME']);
        const col = (cols as Array<Record<string, string>>).find((c) => c['COLUMN_NAME'] === 'kem_public_key_jwk');
        assert.ok(col, 'kem_public_key_jwk is missing');
        assert.equal(col['DATA_TYPE'], 'json');
        assert.equal(col['IS_NULLABLE'], 'YES');
        assert.equal(names[names.indexOf('pq_rebind_kid') + 1], 'kem_public_key_jwk');
        console.log(`${TAG} 1/7 migration 99: kem_public_key_jwk JSON NULL after pq_rebind_kid`);

        // 2. A bind through the real route is stored and served by the key directory.
        const ed = edKey(), kem = kemKey(randomBytes(64)), other = kemKey(randomBytes(64));
        await insert(store, did('a'), ed.jwk);
        assert.equal(await kemBoundFor(svc(store), did('a')), false);
        const res = await bind(kemBindBody(did('a'), ed, kem.jwk, now()));
        assert.equal(res.statusCode, 200, res.body);
        assert.deepEqual((await store.getByDid(did('a')))?.kemPublicKeyJwk, kem.jwk);
        const dir = await app.inject({ method: 'GET', url: `/api/v1/brain/keys/${did('a')}` });
        assert.equal(dir.statusCode, 200, dir.body);
        assert.deepEqual(dir.json().kem_public_key_jwk, kem.jwk);
        assert.equal(await kemBoundFor(svc(store), did('a')), true);
        console.log(`${TAG} 2/7 bound through the route; the key directory serves it`);

        // 3. The same key again is 200 (read back from MySQL's reordered JSON); another key is 409.
        assert.equal((await bind(kemBindBody(did('a'), ed, kem.jwk, now()))).statusCode, 200);
        const swap = await bind(kemBindBody(did('a'), ed, other.jwk, now()));
        assert.equal(swap.statusCode, 409, swap.body);
        assert.equal(await store.bindKemKey(did('a'), other.jwk), false);
        assert.deepEqual((await store.getByDid(did('a')))?.kemPublicKeyJwk, kem.jwk);
        console.log(`${TAG} 3/7 the same key again is 200; another key is refused and changes nothing`);

        // 4. A revoked row and an unknown DID take no key; the directory answers 404 for a revoked Brain,
        //    while the relay still treats its bound key as bound (no downgrade through a revoke).
        await insert(store, did('r'), ed.jwk);
        await store.revoke(did('r'), 1);
        assert.equal(await store.bindKemKey(did('r'), kem.jwk), false);
        assert.equal((await store.getByDid(did('r')))?.kemPublicKeyJwk ?? null, null);
        assert.equal(await store.bindKemKey(did('nobody'), kem.jwk), false);
        await store.revoke(did('a'), 2);
        assert.equal((await app.inject({ method: 'GET', url: `/api/v1/brain/keys/${did('a')}` })).statusCode, 404);
        assert.equal(await kemBoundFor(svc(store), did('a')), true);
        console.log(`${TAG} 4/7 a revoked row and an unknown DID take no key; a revoked Brain stays hybrid-only at the relay`);

        // 5. Two binds racing on one row: exactly one wins, and the row holds the winner's key.
        await insert(store, did('race'), ed.jwk);
        const db2 = new DatabaseConnection(cfg);
        const store2 = new BrainTokenStore({ gridName: GRID, pool: db2.getPool() });
        const [w1, w2] = await Promise.all([store.bindKemKey(did('race'), kem.jwk), store2.bindKemKey(did('race'), other.jwk)]);
        assert.equal(Number(w1) + Number(w2), 1, `race: ${w1} ${w2}`);
        assert.deepEqual((await store.getByDid(did('race')))?.kemPublicKeyJwk, w1 ? kem.jwk : other.jwk);
        console.log(`${TAG} 5/7 two racing binds: exactly one wins`);

        // 6. Once the ML-DSA token key is bound, the bind needs its signature too.
        const pq = pqKey(randomBytes(32));
        await insert(store, did('pq'), ed.jwk);
        assert.equal((await app.inject({ method: 'POST', url: '/api/v1/brain/token/register-pq', payload: pqBindBody(did('pq'), ed, pq, now()) })).statusCode, 200);
        const edOnly = await bind(kemBindBody(did('pq'), ed, kem.jwk, now()));
        assert.equal(edOnly.statusCode, 401, edOnly.body);
        assert.equal((await store.getByDid(did('pq')))?.kemPublicKeyJwk ?? null, null);
        assert.equal((await bind(kemBindBody(did('pq'), ed, kem.jwk, now(), { pqSigner: pq }))).statusCode, 200);
        console.log(`${TAG} 6/7 with a token key bound, an Ed25519-only bind is refused and the hybrid one binds`);

        // 7. A second pool (a restarted Grid) keeps the binding; rotating the Ed25519 key keeps it too.
        assert.equal(await kemBoundFor(svc(store2), did('pq')), true);
        await db2.close();
        const ed2 = edKey();
        await store.upsert({ brainDid: did('pq'), publicKeyJwk: ed2.jwk, issuedAt: now(), expiresAt: now() + 86400, revoked: false, operatorDid: null });
        assert.deepEqual((await store.getByDid(did('pq')))?.kemPublicKeyJwk, kem.jwk);
        console.log(`${TAG} 7/7 a restarted Grid and an Ed25519 rotation keep the KEM key bound`);
        console.log(`${TAG} OK`);
    } finally {
        await app.close();
        await pool.query('DELETE FROM brain_tokens WHERE grid_name = ?', [GRID]);
        await db.close();
    }
}

main().catch((e) => { console.error(`${TAG} FAILED`, e); process.exit(1); });
