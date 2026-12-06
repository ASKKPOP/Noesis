/**
 * Real-MySQL gate for recovering a Brain that lost its ML-DSA-44 token key (D-PQC-08;
 * P-PQREBIND-01, -02, -03).
 *
 * The vitest suite runs the routes on an in-memory store. This script runs them on the MySQL
 * BrainTokenStore on a real MySQL 8.0, after the migration chain (run check-migrations-real-mysql.ts
 * first; same env variables), and asserts what only the database can show: migration 98's column
 * is a nullable VARCHAR right after pq_public_key_jwk; an allowance is written only on a live row
 * with a key bound; through the administrator's route an allowance is stored and audited, a key
 * it does not name is still refused, the named key replaces the bound one and uses the allowance
 * up, after which only the new key opens (never Ed25519, never the old key); of two racing binds
 * of two keys under one allowance only the named one can win; a second pool (a restarted Grid)
 * reads the allowance. It removes the rows it wrote when it ends.
 *
 * Usage (CI: .github/workflows/real-mysql-migrations.yml):
 *   cd grid && npx tsx scripts/check-brain-pq-rebind-real-mysql.ts
 */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import Fastify from 'fastify';
import { DatabaseConnection } from '../src/db/connection.js';
import { BrainTokenStore } from '../src/db/stores/brain-token-store.js';
import { AuditChain } from '../src/audit/chain.js';
import { tryDid } from '../src/api/preHandlers/tryDid.js';
import { kidOf } from '../src/crypto/suite.js';
import { registerBrainTokenRoutes } from '../src/api/routes/brain-token.js';
import { registerBrainPqRebindRoutes } from '../src/api/portal/brain-pq-rebind.js';
import type { GridServices } from '../src/api/server.js';
import type { DIDContext } from '../src/api/types.js';
import { edKey, pqKey, brainJwt, pqBindBody } from '../test/helpers/brain-pq.js';

const TAG = '[check-brain-pq-rebind-real-mysql]';
const GRID = 'pqrebindcheck';
const ADMIN = 'did:noesis:human:pq-rebind-admin';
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
    const audit = new AuditChain();
    const app = Fastify({ logger: false });
    // The Portal session ladder is the route's; here the signed-in administrator is given directly.
    app.addHook('onRequest', async (req) => {
        (req as never as { didContext: DIDContext }).didContext = { did: ADMIN, tier: 'human_visitor', operatorDid: ADMIN } as DIDContext;
    });
    const services = {
        audit, brainTokenStore: store, gridName: GRID,
        operatorAllowlist: new Map([[ADMIN, { operatorId: 'op:cccccccc-cccc-4ccc-8ccc-cccccccccccc', tier: 5 }]]),
    } as unknown as GridServices;
    await registerBrainTokenRoutes(app, services);
    registerBrainPqRebindRoutes(app, services);
    await app.ready();

    const did = (n: string) => `did:noesis:nous:pq-rebind-${n}`;
    const asBrain = async (s: BrainTokenStore, tok: string) =>
        (await tryDid({ headers: { authorization: `Bearer ${tok}` }, cookies: {} } as never, { brainTokenStore: s }))?.operatorDid ?? null;
    const token = (k: ReturnType<typeof edKey>, who: string) =>
        brainJwt(k, { iss: who, sub: 'did:civic:noesis:pq-rebind-check', iat: now(), exp: now() + 3600, scope: 'brain_wire' });
    const insert = (n: string, ed: ReturnType<typeof edKey>, pq: ReturnType<typeof pqKey> | null) =>
        store.insert({ brainDid: did(n), publicKeyJwk: ed.jwk, issuedAt: now(), expiresAt: now() + 86400, revoked: false, operatorDid: null, pqPublicKeyJwk: pq?.jwk ?? null });
    const bind = (n: string, ed: ReturnType<typeof edKey>, pq: ReturnType<typeof pqKey>) =>
        app.inject({ method: 'POST', url: '/api/v1/brain/token/register-pq', payload: pqBindBody(did(n), ed, pq, now()) });
    const allow = (n: string, code: string) =>
        app.inject({ method: 'POST', url: '/api/v1/portal-manager/brain-tokens/allow-pq-rebind', payload: { brain_did: did(n), key_code: code, note: 'owner lost the key file' } });
    let db2: DatabaseConnection | null = null;

    try {
        // 1. Migration 98: a nullable VARCHAR right after pq_public_key_jwk.
        const [cols] = await pool.query(
            `SELECT COLUMN_NAME, DATA_TYPE, IS_NULLABLE FROM information_schema.COLUMNS
             WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'brain_tokens' ORDER BY ORDINAL_POSITION`);
        const list = cols as Array<Record<string, string>>;
        const col = list.find((c) => c['COLUMN_NAME'] === 'pq_rebind_kid');
        assert.ok(col, 'pq_rebind_kid is missing');
        assert.equal(col['DATA_TYPE'], 'varchar');
        assert.equal(col['IS_NULLABLE'], 'YES');
        assert.equal(list[list.findIndex((c) => c['COLUMN_NAME'] === 'pq_public_key_jwk') + 1]?.['COLUMN_NAME'], 'pq_rebind_kid');
        console.log(`${TAG} 1/6 migration 98: pq_rebind_kid VARCHAR NULL after pq_public_key_jwk`);

        // 2. The store writes an allowance only on a live row with a key bound.
        const ed = edKey(), old = pqKey(randomBytes(32)), lost = pqKey(randomBytes(32)), fresh = pqKey(randomBytes(32)), att = pqKey(randomBytes(32));
        const [oldKid, freshKid, attKid] = await Promise.all([kidOf(old.jwk), kidOf(fresh.jwk), kidOf(att.jwk)]);
        await insert('u', ed, null);
        assert.equal(await store.allowPqRebind(did('u'), freshKid), false, 'no allowance without a bound key');
        await insert('r', ed, old);
        await store.revoke(did('r'), 1);
        assert.equal(await store.allowPqRebind(did('r'), freshKid), false, 'no allowance on a revoked row');
        assert.equal(await store.allowPqRebind(did('nobody'), freshKid), false);
        assert.equal((await store.getByDid(did('u')))?.pqRebindKid ?? null, null);
        assert.equal((await store.getByDid(did('r')))?.pqRebindKid ?? null, null);
        console.log(`${TAG} 2/6 an allowance is written only on a live row with a key bound`);

        // 3. The Brain bound `old`, lost it, made `fresh`: refused until the administrator allows it.
        await insert('a', ed, old);
        assert.equal((await bind('a', ed, fresh)).statusCode, 409, 'the new key is refused before the allowance');
        const r = await allow('a', `${ed.jwk.x}.${freshKid}`);
        assert.equal(r.statusCode, 200, r.body);
        assert.deepEqual(r.json(), { ok: true, brain_did: did('a'), old_kid: oldKid, new_kid: freshKid });
        assert.equal((await store.getByDid(did('a')))?.pqRebindKid, freshKid);
        const entries = audit.all().filter((e) => e.eventType === 'portal.brain_pq_rebind_allowed');
        assert.equal(entries.length, 1);
        assert.deepEqual([entries[0]!.payload['old_kid'], entries[0]!.payload['new_kid']], [oldKid, freshKid]);
        assert.equal(await asBrain(store, await token(old, did('a'))), did('a'), 'the allowance alone changes no token');
        console.log(`${TAG} 3/6 the allowance is stored and audited; it opens nothing by itself`);

        // 4. A key the allowance does not name is still refused; the named key replaces the bound one.
        assert.equal((await bind('a', ed, att)).statusCode, 409, 'another key is refused under the allowance');
        assert.equal((await bind('a', ed, lost)).statusCode, 409);
        const ok = await bind('a', ed, fresh);
        assert.equal(ok.statusCode, 200, ok.body);
        const row = await store.getByDid(did('a'));
        assert.deepEqual(row?.pqPublicKeyJwk, fresh.jwk);
        assert.equal(row?.pqRebindKid ?? null, null, 'the allowance is used up');
        assert.equal(await asBrain(store, await token(fresh, did('a'))), did('a'), 'the new key opens');
        assert.equal(await asBrain(store, await token(old, did('a'))), null, 'the old key is closed');
        assert.equal(await asBrain(store, await token(ed, did('a'))), null, 'Ed25519 never reopens');
        assert.equal((await bind('a', ed, fresh)).statusCode, 200, 'the same key again is 200');
        assert.equal((await bind('a', ed, old)).statusCode, 409, 'the old key cannot come back');
        console.log(`${TAG} 4/6 only the named key replaces the bound one; the allowance is used up`);

        // 5. Two binds racing under one allowance: only the named key can win.
        await insert('race', ed, old);
        assert.equal(await store.allowPqRebind(did('race'), freshKid), true);
        db2 = new DatabaseConnection(cfg);
        const store2 = new BrainTokenStore({ gridName: GRID, pool: db2.getPool() });
        const [w1, w2] = await Promise.all([store.bindPqKey(did('race'), att.jwk, attKid), store2.bindPqKey(did('race'), fresh.jwk, freshKid)]);
        assert.deepEqual([w1, w2], [false, true], `race: ${w1} ${w2}`);
        assert.deepEqual((await store.getByDid(did('race')))?.pqPublicKeyJwk, fresh.jwk);
        assert.equal(await store.bindPqKey(did('race'), fresh.jwk, freshKid), false, 'a used allowance binds nothing again');
        console.log(`${TAG} 5/6 racing binds under one allowance: only the named key wins, once`);

        // 6. A second pool (a restarted Grid) reads an allowance written by the first.
        await insert('b', ed, old);
        assert.equal((await allow('b', `${ed.jwk.x}.${freshKid}`)).statusCode, 200);
        assert.equal((await store2.getByDid(did('b')))?.pqRebindKid, freshKid);
        assert.equal(await store2.bindPqKey(did('b'), fresh.jwk, freshKid), true);
        assert.equal((await store.getByDid(did('b')))?.pqRebindKid ?? null, null);
        console.log(`${TAG} 6/6 a restarted Grid reads the allowance; the bind there uses it up`);
        console.log(`${TAG} OK`);
    } finally {
        await app.close();
        await pool.query('DELETE FROM brain_tokens WHERE grid_name = ?', [GRID]);
        if (db2) await db2.close();
        await db.close();
    }
}

main().catch((err) => {
    console.error(`${TAG} FAILED`, err);
    process.exit(1);
});
