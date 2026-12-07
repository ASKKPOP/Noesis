/**
 * Real-MySQL gate for the first Brain key of a Nous whose Civic-DID names none (D-SEC-13;
 * P-FIRSTKEY-01, -02, -03).
 *
 * The vitest suite runs the routes on an in-memory store. This script runs them on the MySQL
 * BrainTokenStore and CivicDidStore on a real MySQL 8.0, after the migration chain (run
 * check-migrations-real-mysql.ts first; same env variables), and asserts what only the database can
 * show: the brain_first_key_allowances table's shape; a newer allowance replaces an unused one;
 * `insertFirstKey` inserts only for the key the allowance names, pins its thumbprint and uses it up,
 * in one statement; through the routes another key is refused before and after the allowance, the
 * owner's key comes in pinned, no Ed25519 token opens, only the pinned ML-DSA key binds (even with
 * the Ed25519 half forged) and no ML-KEM key binds before it (register-kem); a Civic-DID with a key and a Brain with a row are answered as before; of
 * racing first registrations exactly one row is written, and only by the allowed key; a second pool
 * (a restarted Grid) reads the allowance. It removes the rows it wrote when it ends.
 *
 * Usage (CI: .github/workflows/real-mysql-migrations.yml):
 *   cd grid && npx tsx scripts/check-brain-first-key-real-mysql.ts
 */
import assert from 'node:assert/strict';
import { randomBytes, sign } from 'node:crypto';
import Fastify from 'fastify';
import { DatabaseConnection } from '../src/db/connection.js';
import { BrainTokenStore } from '../src/db/stores/brain-token-store.js';
import { CivicDidStore } from '../src/civic-registry/civic-did-store.js';
import { AuditChain } from '../src/audit/chain.js';
import { tryDid } from '../src/api/preHandlers/tryDid.js';
import { kidOf } from '../src/crypto/suite.js';
import { registerBrainTokenRoutes } from '../src/api/routes/brain-token.js';
import { registerBrainFirstKeyRoutes } from '../src/api/portal/brain-first-key.js';
import { registerBrainKemRoutes } from '../src/api/routes/brain-kem.js';
import type { GridServices } from '../src/api/server.js';
import type { DIDContext } from '../src/api/types.js';
import { edKey, pqKey, kemKey, brainJwt, pqBindBody, kemBindBody, type TestKey } from '../test/helpers/brain-pq.js';

const TAG = '[check-brain-first-key-real-mysql]';
const GRID = 'firstkeycheck';
const ADMIN = 'did:noesis:human:first-key-admin';
const now = () => Math.floor(Date.now() / 1000);

async function main(): Promise<void> {
    const cfg = {
        host:     process.env['MYSQL_HOST']     ?? '127.0.0.1',
        port:     parseInt(process.env['MYSQL_PORT'] ?? '3306', 10),
        user:     process.env['MYSQL_USER']     ?? 'root',
        password: process.env['MYSQL_PASSWORD'] ?? 'root',
        database: process.env['MYSQL_DATABASE'] ?? 'noesis_grid',
    };
    process.env.GRID_PORTAL_MANAGER_ENABLED = 'true';
    const db = new DatabaseConnection(cfg);
    const pool = db.getPool();
    const store = new BrainTokenStore({ gridName: GRID, pool });
    const civicStore = new CivicDidStore(pool);
    const audit = new AuditChain();
    const app = Fastify({ logger: false });
    // The Portal session ladder is the route's; here the signed-in administrator is given directly.
    app.addHook('onRequest', async (req) => {
        (req as never as { didContext: DIDContext }).didContext = { did: ADMIN, tier: 'human_visitor', operatorDid: ADMIN } as DIDContext;
    });
    const services = {
        audit, brainTokenStore: store, civicDidStore: civicStore, gridName: GRID,
        operatorAllowlist: new Map([[ADMIN, { operatorId: 'op:dddddddd-dddd-4ddd-8ddd-dddddddddddd', tier: 5 }]]),
    } as unknown as GridServices;
    await registerBrainTokenRoutes(app, services);
    await registerBrainKemRoutes(app, services);
    registerBrainFirstKeyRoutes(app, services);
    await app.ready();

    let ip = 0;
    const did = (n: string) => `did:noesis:nous:first-key-${n}`;
    const civic = (n: string) => `did:civic:noesis:first-key-${n}`;
    const citizen = (n: string, enrolled: TestKey | null) => civicStore.insert({
        gridName: GRID, civicDid: civic(n), existenceDid: did(n), credentialJson: {}, status: 'active', issuedAtTick: 1,
        existencePublicKeyJwk: enrolled ? enrolled.jwk : null,
    });
    const register = (n: string, key: TestKey, signer: TestKey = key) => {
        const issuedAt = now();
        const body = { brain_did: did(n), civic_did: civic(n), public_key_jwk: key.jwk, issued_at: issuedAt, expires_at: issuedAt + 86_400 };
        const signature = sign(null, Buffer.from(JSON.stringify(body), 'utf8'), signer.priv).toString('base64url');
        return app.inject({ method: 'POST', url: '/api/v1/brain/token/register', payload: { ...body, signature }, remoteAddress: `10.9.0.${++ip}` });
    };
    const allow = (n: string, code: string) => app.inject({
        method: 'POST', url: '/api/v1/portal-manager/brain-tokens/allow-first-key',
        payload: { brain_did: did(n), key_code: code, note: 'owner asked, signed in' },
    });
    const bind = (n: string, ed: TestKey, pq: TestKey, edSigner?: TestKey) =>
        app.inject({ method: 'POST', url: '/api/v1/brain/token/register-pq', payload: pqBindBody(did(n), ed, pq, now(), { edSigner }), remoteAddress: `10.9.1.${++ip}` });
    const bindKem = (n: string, ed: TestKey, kem: Record<string, string>, pqSigner: TestKey | null = null) =>
        app.inject({ method: 'POST', url: '/api/v1/brain/token/register-kem', payload: kemBindBody(did(n), ed, kem, now(), { pqSigner }), remoteAddress: `10.9.2.${++ip}` });
    const asBrain = async (s: BrainTokenStore, n: string, k: TestKey, o: { kid?: string | null } = {}) =>
        (await tryDid({ headers: { authorization: `Bearer ${await brainJwt(k, { iss: did(n), sub: civic(n), iat: now(), exp: now() + 3600, scope: 'brain_wire' }, o)}` }, cookies: {} } as never,
            { brainTokenStore: s }))?.did ?? null;
    const firstKeyEntries = () => audit.all().filter((e) => e.eventType === 'portal.brain_first_key_allowed');
    const rec = (n: string, k: TestKey) => ({ brainDid: did(n), publicKeyJwk: k.jwk, issuedAt: now(), expiresAt: now() + 86_400, revoked: false, operatorDid: null });
    let db2: DatabaseConnection | null = null;

    try {
        // 1. The table: (grid_name, brain_did) primary key, key_x NOT NULL, pq_kid NULL.
        const [cols] = await pool.query(
            `SELECT COLUMN_NAME, DATA_TYPE, IS_NULLABLE, COLUMN_KEY FROM information_schema.COLUMNS
             WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'brain_first_key_allowances' ORDER BY ORDINAL_POSITION`);
        const list = (cols as Array<Record<string, string>>).map((c) => [c['COLUMN_NAME'], c['DATA_TYPE'], c['IS_NULLABLE'], c['COLUMN_KEY']].join(' '));
        assert.deepEqual(list, ['grid_name varchar NO PRI', 'brain_did varchar NO PRI', 'key_x varchar NO ', 'pq_kid varchar YES ']);
        console.log(`${TAG} 1/7 brain_first_key_allowances: (grid_name, brain_did) key, key_x, pq_kid NULL`);

        // 2. The store: a newer allowance replaces an unused one; only that key inserts, pinned; used up.
        const o1 = edKey(), o2 = edKey(), a1 = edKey();
        const p1 = pqKey(randomBytes(32)), q1 = pqKey(randomBytes(32));
        const [p1Kid] = await Promise.all([kidOf(p1.jwk)]);
        await store.allowFirstKey(did('s'), { x: o2.jwk.x!, pqKid: null });
        await store.allowFirstKey(did('s'), { x: o1.jwk.x!, pqKid: p1Kid });
        assert.deepEqual(await store.getFirstKeyAllowance(did('s')), { x: o1.jwk.x, pqKid: p1Kid });
        assert.equal(await store.insertFirstKey(rec('s', o2), o2.jwk.x!), false, 'the replaced allowance is gone');
        assert.equal(await store.insertFirstKey(rec('s', a1), a1.jwk.x!), false);
        assert.equal(await store.getByDid(did('s')), null);
        assert.equal(await store.insertFirstKey(rec('s', o1), o1.jwk.x!), true);
        const sRow = await store.getByDid(did('s'));
        assert.deepEqual([sRow?.publicKeyJwk, sRow?.pqPublicKeyJwk ?? null, sRow?.pqRebindKid, sRow?.revoked], [o1.jwk, null, p1Kid, false]);
        assert.equal(await store.getFirstKeyAllowance(did('s')), null, 'the allowance is used up');
        assert.equal(await store.insertFirstKey(rec('s', o1), o1.jwk.x!), false, 'a used allowance inserts nothing again');
        // The store's own guard (not only the route's): a pinned row with no ML-DSA key takes only its pin.
        assert.equal(await store.bindPqKey(did('s'), q1.jwk, await kidOf(q1.jwk)), false, 'the store binds no other key under a pin');
        assert.equal((await store.getByDid(did('s')))?.pqPublicKeyJwk ?? null, null);
        assert.equal(await store.bindPqKey(did('s'), p1.jwk, p1Kid), true);
        assert.deepEqual((await store.getByDid(did('s')))?.pqRebindKid ?? null, null, 'the pin is used up by its bind');
        console.log(`${TAG} 2/7 only the allowed key inserts, pinned; a newer allowance replaces; it is used up; the store binds only the pin`);

        // 3. The routes, a Nous whose Civic-DID names no key: nobody comes in first.
        await citizen('g', null);
        assert.equal((await register('g', a1)).statusCode, 403, 'the attacker is refused before any allowance');
        assert.equal((await register('g', o1)).statusCode, 403, 'so is the owner, until the administrator allows its key');
        assert.equal(await store.getByDid(did('g')), null);
        const r = await allow('g', `${o1.jwk.x}.${p1Kid}`);
        assert.equal(r.statusCode, 200, r.body);
        assert.deepEqual(r.json(), { ok: true, brain_did: did('g'), key_kid: await kidOf(o1.jwk), pq_kid: p1Kid });
        assert.equal(firstKeyEntries().length, 1);
        const attempt = await register('g', a1);
        assert.equal(attempt.statusCode, 403);
        assert.deepEqual(attempt.json(), { error: 'brain_key_not_allowed' });
        assert.equal(await store.getByDid(did('g')), null);
        console.log(`${TAG} 3/7 another key is refused before and after the allowance; nothing is written`);

        // 4. The owner's key comes in pinned: no token opens; only the pinned key binds, even forged.
        // An attacker who broke Ed25519 registers first with the owner's key: it gets the pinned row, nothing more.
        assert.equal((await register('g', o1)).statusCode, 200);
        assert.equal((await store.getByDid(did('g')))?.pqRebindKid, p1Kid);
        assert.equal(await asBrain(store, 'g', o1, { kid: null }), null, 'no Ed25519 token under the pin');
        // ... and no ML-KEM key before the pinned ML-DSA key is bound (a forged Ed25519 signature alone).
        const kemA = kemKey(randomBytes(64)).jwk, kemO = kemKey(randomBytes(64)).jwk;
        const earlyKem = await bindKem('g', o1, kemA);
        assert.equal(earlyKem.statusCode, 409, earlyKem.body);
        assert.deepEqual(earlyKem.json(), { error: 'pq_key_not_bound' });
        assert.equal((await store.getByDid(did('g')))?.kemPublicKeyJwk ?? null, null);
        const forged = await bind('g', o1, q1);
        assert.equal(forged.statusCode, 409, forged.body);
        assert.deepEqual(forged.json(), { error: 'pq_key_not_allowed' });
        assert.equal((await bind('g', o1, p1)).statusCode, 200);
        const gRow = await store.getByDid(did('g'));
        assert.deepEqual([gRow?.pqPublicKeyJwk, gRow?.pqRebindKid ?? null], [p1.jwk, null]);
        assert.equal(await asBrain(store, 'g', p1), civic('g'), 'the pinned key opens once bound');
        assert.equal(await asBrain(store, 'g', o1, { kid: null }), null, 'Ed25519 never opens');
        assert.equal(await asBrain(store, 'g', q1), null);
        assert.equal((await bindKem('g', o1, kemA, q1)).statusCode, 401, 'after the bind a KEM key needs the bound ML-DSA key');
        assert.equal((await bindKem('g', o1, kemO, p1)).statusCode, 200);
        assert.deepEqual((await store.getByDid(did('g')))?.kemPublicKeyJwk, kemO);
        console.log(`${TAG} 4/7 the owner's key comes in pinned; only the pinned ML-DSA key binds and opens; then the owner's ML-KEM key`);

        // 5. As before: a Civic-DID with a key takes that key alone; a Brain with a row is unchanged; a
        // key-only code pins nothing (its Ed25519 tokens open, as before D-PQC-06).
        await citizen('e', o1);
        assert.deepEqual((await register('e', a1)).json(), { error: 'brain_key_not_enrolled' });
        assert.equal((await allow('e', `${o1.jwk.x}.${p1Kid}`)).statusCode, 409);
        assert.equal((await register('e', o1)).statusCode, 200);
        assert.equal((await store.getByDid(did('e')))?.pqRebindKid ?? null, null);
        assert.deepEqual((await allow('g', `${o2.jwk.x}.${p1Kid}`)).json(), { error: 'brain_already_registered' });
        assert.equal((await register('g', a1)).statusCode, 200, 're-registering a Brain with a row is 200 and changes nothing');
        assert.deepEqual((await store.getByDid(did('g')))?.publicKeyJwk, o1.jwk);
        await citizen('k', null);
        assert.equal((await allow('k', o2.jwk.x!)).statusCode, 200);
        assert.equal((await register('k', o2)).statusCode, 200);
        assert.equal(await asBrain(store, 'k', o2, { kid: null }), civic('k'), 'a key-only code opens Ed25519 tokens');
        assert.equal(firstKeyEntries().length, 2, 'refused allowances write nothing');
        console.log(`${TAG} 5/7 a Civic-DID with a key, a Brain with a row and a key-only code: as before`);

        // 6. Racing first registrations on two pools: exactly one row, only by the allowed key.
        db2 = new DatabaseConnection(cfg);
        const store2 = new BrainTokenStore({ gridName: GRID, pool: db2.getPool() });
        for (let i = 0; i < 5; i++) {
            const n = `race${i}`;
            await store.allowFirstKey(did(n), { x: o1.jwk.x!, pqKid: p1Kid });
            const wins = await Promise.all([
                store.insertFirstKey(rec(n, o1), o1.jwk.x!), store2.insertFirstKey(rec(n, o1), o1.jwk.x!),
                store2.insertFirstKey(rec(n, a1), a1.jwk.x!),
            ]);
            assert.equal(wins.filter(Boolean).length, 1, `race ${i}: ${wins}`);
            assert.equal(wins[2], false, 'the attacker never wins');
            assert.deepEqual((await store.getByDid(did(n)))?.publicKeyJwk, o1.jwk);
            assert.equal(await store.getFirstKeyAllowance(did(n)), null);
        }
        console.log(`${TAG} 6/7 racing first registrations: one row, by the allowed key, allowance used up`);

        // 7. A second pool (a restarted Grid) reads an allowance written by the first.
        await store.allowFirstKey(did('b'), { x: o2.jwk.x!, pqKid: null });
        assert.deepEqual(await store2.getFirstKeyAllowance(did('b')), { x: o2.jwk.x, pqKid: null });
        assert.equal(await store2.insertFirstKey(rec('b', o2), o2.jwk.x!), true);
        assert.equal(await store.getFirstKeyAllowance(did('b')), null);
        console.log(`${TAG} 7/7 a restarted Grid reads the allowance; its insert uses it up`);
        console.log(`${TAG} OK`);
    } finally {
        await app.close();
        await pool.query('DELETE FROM brain_tokens WHERE grid_name = ?', [GRID]);
        await pool.query('DELETE FROM brain_first_key_allowances WHERE grid_name = ?', [GRID]);
        await pool.query('DELETE FROM civic_did_registry WHERE grid_name = ?', [GRID]);
        if (db2) await db2.close();
        await db.close();
    }
}

main().catch((err) => {
    console.error(`${TAG} FAILED`, err);
    process.exit(1);
});
