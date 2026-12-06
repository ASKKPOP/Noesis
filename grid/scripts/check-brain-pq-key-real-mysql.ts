/**
 * Real-MySQL gate for a Brain's ML-DSA-44 bearer-token key (D-PQC-06; P-BRAINPQ-01, -02).
 *
 * The vitest suite runs the route and tryDid on an in-memory store. This script runs them on the
 * MySQL BrainTokenStore on a real MySQL 8.0, after the migration chain (run
 * check-migrations-real-mysql.ts first; same env variables), and asserts what only the database
 * can show: migration 95's column is a nullable JSON column; a bind through the real route is
 * stored and read back (MySQL reorders a JSON object's members) and its tokens then verify, while
 * the Brain's Ed25519 tokens are refused; `bindPqKey` writes once — never over a key, never on a
 * revoked or unknown row, and of two racing binds exactly one wins; a second pool (a restarted
 * Grid) keeps the binding; rotating the Ed25519 key (`upsert`) leaves the ML-DSA key bound. It
 * removes the rows it wrote when it ends.
 *
 * Usage (CI: .github/workflows/real-mysql-migrations.yml):
 *   cd grid && npx tsx scripts/check-brain-pq-key-real-mysql.ts
 */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { DatabaseConnection } from '../src/db/connection.js';
import { BrainTokenStore } from '../src/db/stores/brain-token-store.js';
import { buildServer } from '../src/api/server.js';
import { WorldClock } from '../src/clock/ticker.js';
import { SpatialMap } from '../src/space/map.js';
import { LogosEngine } from '../src/logos/engine.js';
import { AuditChain } from '../src/audit/chain.js';
import { NousRegistry } from '../src/registry/registry.js';
import { tryDid } from '../src/api/preHandlers/tryDid.js';
import { kidOf } from '../src/crypto/suite.js';
import { edKey, pqKey, brainJwt, pqBindBody } from '../test/helpers/brain-pq.js';

const TAG = '[check-brain-pq-key-real-mysql]';
const GRID = 'brainpqcheck';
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
    const did = (n: string) => `did:noesis:nous:pq-check-${n}`;
    const app = buildServer({
        clock: new WorldClock({ tickRateMs: 100_000 }), space: new SpatialMap(), logos: new LogosEngine(),
        audit: new AuditChain(), gridName: GRID, registry: new NousRegistry(), brainTokenStore: store,
    });
    const asBrain = async (s: BrainTokenStore, tok: string) =>
        (await tryDid({ headers: { authorization: `Bearer ${tok}` }, cookies: {} } as never, { brainTokenStore: s }))?.operatorDid ?? null;
    const token = (k: ReturnType<typeof edKey>, who: string) =>
        brainJwt(k, { iss: who, sub: 'did:civic:noesis:pq-check', iat: now(), exp: now() + 3600, scope: 'brain_wire' });
    try {
        // 1. Migration 95: a nullable JSON column right after public_key_jwk.
        const [cols] = await pool.query(
            `SELECT COLUMN_NAME, DATA_TYPE, IS_NULLABLE FROM information_schema.COLUMNS
             WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'brain_tokens' ORDER BY ORDINAL_POSITION`);
        const names = (cols as Array<Record<string, string>>).map((c) => c['COLUMN_NAME']);
        const col = (cols as Array<Record<string, string>>).find((c) => c['COLUMN_NAME'] === 'pq_public_key_jwk');
        assert.ok(col, 'pq_public_key_jwk is missing');
        assert.equal(col['DATA_TYPE'], 'json');
        assert.equal(col['IS_NULLABLE'], 'YES');
        assert.equal(names[names.indexOf('public_key_jwk') + 1], 'pq_public_key_jwk');
        console.log(`${TAG} 1/7 migration 95: pq_public_key_jwk JSON NULL after public_key_jwk`);

        // 2. A bind through the real route is stored; then only ML-DSA tokens open.
        const ed = edKey(), pq = pqKey(randomBytes(32)), other = pqKey(randomBytes(32));
        await store.insert({ brainDid: did('a'), publicKeyJwk: ed.jwk, issuedAt: now(), expiresAt: now() + 86400, revoked: false, operatorDid: null });
        assert.equal(await asBrain(store, await token(ed, did('a'))), did('a'), 'Ed25519 opens before binding');
        const res = await app.inject({ method: 'POST', url: '/api/v1/brain/token/register-pq', payload: pqBindBody(did('a'), ed, pq, now()) });
        assert.equal(res.statusCode, 200, res.body);
        assert.deepEqual((await store.getByDid(did('a')))?.pqPublicKeyJwk, pq.jwk);
        assert.equal(await asBrain(store, await token(pq, did('a'))), did('a'), 'ML-DSA opens after binding');
        assert.equal(await asBrain(store, await token(ed, did('a'))), null, 'Ed25519 refused after binding');
        assert.equal(await asBrain(store, await token(other, did('a'))), null, 'another ML-DSA key refused');
        console.log(`${TAG} 2/7 bound through the route; ML-DSA opens, Ed25519 and other keys are refused`);

        // 3. The same bind again is 200 (read back from MySQL's reordered JSON); another key is 409.
        const again = await app.inject({ method: 'POST', url: '/api/v1/brain/token/register-pq', payload: pqBindBody(did('a'), ed, pq, now()) });
        assert.equal(again.statusCode, 200, again.body);
        const swap = await app.inject({ method: 'POST', url: '/api/v1/brain/token/register-pq', payload: pqBindBody(did('a'), ed, other, now()) });
        assert.equal(swap.statusCode, 409, swap.body);
        assert.equal(await store.bindPqKey(did('a'), other.jwk, await kidOf(other.jwk)), false);
        assert.deepEqual((await store.getByDid(did('a')))?.pqPublicKeyJwk, pq.jwk);
        console.log(`${TAG} 3/7 the same key again is 200; another key is refused and changes nothing`);

        // 4. A revoked row and an unknown DID take no key.
        await store.insert({ brainDid: did('r'), publicKeyJwk: ed.jwk, issuedAt: now(), expiresAt: now() + 86400, revoked: false, operatorDid: null });
        await store.revoke(did('r'), 1);
        assert.equal(await store.bindPqKey(did('r'), pq.jwk, await kidOf(pq.jwk)), false);
        assert.equal((await store.getByDid(did('r')))?.pqPublicKeyJwk ?? null, null);
        assert.equal(await store.bindPqKey(did('nobody'), pq.jwk, await kidOf(pq.jwk)), false);
        console.log(`${TAG} 4/7 a revoked row and an unknown DID take no key`);

        // 5. Two binds racing on one row: exactly one wins, and the row holds the winner's key.
        await store.insert({ brainDid: did('race'), publicKeyJwk: ed.jwk, issuedAt: now(), expiresAt: now() + 86400, revoked: false, operatorDid: null });
        const db2 = new DatabaseConnection(cfg);
        const store2 = new BrainTokenStore({ gridName: GRID, pool: db2.getPool() });
        const [w1, w2] = await Promise.all([store.bindPqKey(did('race'), pq.jwk, await kidOf(pq.jwk)), store2.bindPqKey(did('race'), other.jwk, await kidOf(other.jwk))]);
        assert.equal(Number(w1) + Number(w2), 1, `race: ${w1} ${w2}`);
        assert.deepEqual((await store.getByDid(did('race')))?.pqPublicKeyJwk, w1 ? pq.jwk : other.jwk);
        console.log(`${TAG} 5/7 two racing binds: exactly one wins`);

        // 6. A second pool (a restarted Grid) keeps the binding and the no-downgrade rule.
        assert.equal(await asBrain(store2, await token(pq, did('a'))), did('a'));
        assert.equal(await asBrain(store2, await token(ed, did('a'))), null);
        await db2.close();
        console.log(`${TAG} 6/7 a restarted Grid keeps the binding`);

        // 7. Rotating the Ed25519 key (upsert) leaves the ML-DSA key bound.
        const ed2 = edKey();
        await store.upsert({ brainDid: did('a'), publicKeyJwk: ed2.jwk, issuedAt: now(), expiresAt: now() + 86400, revoked: false, operatorDid: null });
        assert.deepEqual((await store.getByDid(did('a')))?.pqPublicKeyJwk, pq.jwk);
        assert.equal(await asBrain(store, await token(ed2, did('a'))), null, 'a rotated Ed25519 key does not reopen Ed25519 tokens');
        assert.equal(await asBrain(store, await token(pq, did('a'))), did('a'));
        console.log(`${TAG} 7/7 rotating the Ed25519 key keeps the ML-DSA key bound`);
        console.log(`${TAG} OK`);
    } finally {
        await app.close();
        await pool.query('DELETE FROM brain_tokens WHERE grid_name = ?', [GRID]);
        await db.close();
    }
}

main().catch((e) => { console.error(`${TAG} FAILED`, e); process.exit(1); });
