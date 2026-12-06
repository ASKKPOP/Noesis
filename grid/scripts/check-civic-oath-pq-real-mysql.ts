/**
 * Real-MySQL gate for the Brain key code and the hybrid civic oath (D-PQC-07; P-OATHPQ-02, -03).
 *
 * The vitest suite runs the routes on in-memory stores. This script runs them on the MySQL stores
 * (NousRegistrationStore, CivicDidStore, BrainTokenStore) on a real MySQL 8.0, after the migration
 * chain (run check-migrations-real-mysql.ts first; same env variables), and asserts what only the
 * database can show: migrations 96 and 97 add nullable columns where the code reads them; a key
 * code filed and approved is read back with its thumbprint; the Ed25519 oath alone and another
 * ML-DSA key are refused; the hybrid oath issues and the ML-DSA key is stored with the Civic-DID
 * (MySQL reorders a JSON object's members); the Brain's token row is inserted with it bound, so
 * its Ed25519 tokens are refused from the first; a filing with the Ed25519 key alone still issues
 * on the Ed25519 oath, with no ML-DSA key anywhere. It removes the rows it wrote when it ends.
 *
 * Usage (CI: .github/workflows/real-mysql-migrations.yml):
 *   cd grid && npx tsx scripts/check-civic-oath-pq-real-mysql.ts
 */
import assert from 'node:assert/strict';
import { randomBytes, sign } from 'node:crypto';
import { CompactSign } from 'jose';
import { DatabaseConnection } from '../src/db/connection.js';
import { BrainTokenStore } from '../src/db/stores/brain-token-store.js';
import { CivicDidStore } from '../src/civic-registry/civic-did-store.js';
import { NousRegistrationStore } from '../src/portal-workflows/nous-registration-store.js';
import { buildServer } from '../src/api/server.js';
import { WorldClock } from '../src/clock/ticker.js';
import { SpatialMap } from '../src/space/map.js';
import { LogosEngine } from '../src/logos/engine.js';
import { AuditChain } from '../src/audit/chain.js';
import { NousRegistry } from '../src/registry/registry.js';
import { tryDid } from '../src/api/preHandlers/tryDid.js';
import { kidOf } from '../src/crypto/suite.js';
import { edKey, pqKey, brainJwt, pqBindBody, type TestKey } from '../test/helpers/brain-pq.js';

const TAG = '[check-civic-oath-pq-real-mysql]';
const GRID = 'oathpqcheck';
const OATH = 'I pledge to uphold the Genesis Grid civic charter.';
const SPONSOR = 'did:noesis:human:email:oath-check';
const now = () => Math.floor(Date.now() / 1000);
let ip = 0;
const addr = () => `10.9.${(++ip >> 8) & 255}.${ip & 255}`;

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
    const audit = new AuditChain();
    const tokens = new BrainTokenStore({ gridName: GRID, pool });
    const civic = new CivicDidStore(pool);
    const regs = new NousRegistrationStore(pool, audit);
    const app = buildServer({
        clock: new WorldClock({ tickRateMs: 100_000 }), space: new SpatialMap(), logos: new LogosEngine(),
        audit, gridName: GRID, registry: new NousRegistry(), pool, civicDidStore: civic, brainTokenStore: tokens,
    });
    const nous = (n: string) => `did:noesis:nous:oath-check-${n}`;
    const columns = async (table: string) => {
        const [cols] = await pool.query(
            `SELECT COLUMN_NAME, DATA_TYPE, IS_NULLABLE FROM information_schema.COLUMNS
             WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? ORDER BY ORDINAL_POSITION`, [table]);
        return cols as Array<Record<string, string>>;
    };
    const approve = async (did: string, x: string, pqKid: string | null, tick: number) => {
        await regs.request({ type: 'A', registrantDid: SPONSOR, nousDid: did, targetGrid: GRID, tick, brainKeyX: x, brainPqKid: pqKid });
        await pool.query(`UPDATE nous_registrations SET status = 'approved' WHERE target_grid = ? AND nous_did = ?`, [GRID, did]);
    };
    const civicRequest = async (did: string, ed: TestKey, pq: TestKey | null) => {
        const body: Record<string, unknown> = {
            existence_did: did, civic_oath: OATH, existence_public_key_jwk: ed.jwk,
            existence_key_signature: await new CompactSign(new TextEncoder().encode(OATH)).setProtectedHeader({ alg: 'EdDSA' }).sign(ed.priv),
        };
        if (pq) {
            const text = Buffer.from(JSON.stringify({ purpose: 'noesis-civic-oath-v2', existence_did: did, civic_oath: OATH, pq_public_key_jwk: pq.jwk }));
            body.pq_public_key_jwk = pq.jwk;
            body.oath_signature = sign(null, text, ed.priv).toString('base64url');
            body.oath_signature_pq = sign(null, text, pq.priv).toString('base64url');
        }
        return app.inject({ method: 'POST', url: '/api/v1/registry/civic-did/request', payload: body, remoteAddress: addr() });
    };
    const registerToken = (did: string, civicDid: string, ed: TestKey) => {
        const reg = { brain_did: did, civic_did: civicDid, public_key_jwk: ed.jwk, issued_at: now(), expires_at: now() + 86_400 };
        const signature = sign(null, Buffer.from(JSON.stringify(reg), 'utf8'), ed.priv).toString('base64url');
        return app.inject({ method: 'POST', url: '/api/v1/brain/token/register', payload: { ...reg, signature }, remoteAddress: addr() });
    };
    const asCitizen = async (k: TestKey, did: string, civicDid: string) => (await tryDid(
        { headers: { authorization: `Bearer ${await brainJwt(k, { iss: did, sub: civicDid, iat: now(), exp: now() + 3600, scope: 'brain_wire' })}` }, cookies: {} } as never,
        { brainTokenStore: tokens, civicDidStore: civic, gridName: GRID }))?.did ?? null;

    try {
        // 1. Migrations 96 and 97: nullable columns right after the ones they extend.
        const reg = await columns('nous_registrations');
        const kidCol = reg.find((c) => c['COLUMN_NAME'] === 'brain_pq_kid');
        assert.ok(kidCol, 'nous_registrations.brain_pq_kid is missing');
        assert.equal(kidCol['DATA_TYPE'], 'varchar');
        assert.equal(kidCol['IS_NULLABLE'], 'YES');
        assert.equal(reg[reg.findIndex((c) => c['COLUMN_NAME'] === 'brain_key_x') + 1]?.['COLUMN_NAME'], 'brain_pq_kid');
        const cdr = await columns('civic_did_registry');
        const pqCol = cdr.find((c) => c['COLUMN_NAME'] === 'existence_pq_public_key_jwk');
        assert.ok(pqCol, 'civic_did_registry.existence_pq_public_key_jwk is missing');
        assert.equal(pqCol['DATA_TYPE'], 'json');
        assert.equal(pqCol['IS_NULLABLE'], 'YES');
        assert.equal(cdr[cdr.findIndex((c) => c['COLUMN_NAME'] === 'existence_public_key_jwk') + 1]?.['COLUMN_NAME'], 'existence_pq_public_key_jwk');
        console.log(`${TAG} 1/6 migrations 96, 97: brain_pq_kid VARCHAR NULL, existence_pq_public_key_jwk JSON NULL`);

        // 2. A key code filed and approved is read back with its thumbprint.
        const ed = edKey(), pq = pqKey(randomBytes(32)), other = pqKey(randomBytes(32));
        const kid = await kidOf(pq.jwk);
        await approve(nous('a'), ed.jwk.x!, kid, 1);
        assert.deepEqual(await regs.approvedBrainKeys(GRID, nous('a')), { x: ed.jwk.x, pqKid: kid });
        assert.equal(await regs.approvedBrainKey(GRID, nous('a')), ed.jwk.x);
        console.log(`${TAG} 2/6 key code filed: approval holds x and the ML-DSA thumbprint`);

        // 3. The Ed25519 oath alone and another ML-DSA key are refused; nothing is written.
        const edOnly = await civicRequest(nous('a'), ed, null);
        assert.deepEqual([edOnly.statusCode, edOnly.json().error], [403, 'brain_pq_key_required']);
        const wrong = await civicRequest(nous('a'), ed, other);
        assert.deepEqual([wrong.statusCode, wrong.json().error], [403, 'brain_pq_key_not_enrolled']);
        assert.equal(await civic.getByExistenceDid(GRID, nous('a')), null);
        console.log(`${TAG} 3/6 the Ed25519 oath alone and another ML-DSA key are refused`);

        // 4. The hybrid oath issues; the key is stored with the Civic-DID and the token row starts bound.
        const ok = await civicRequest(nous('a'), ed, pq);
        assert.equal(ok.statusCode, 201, ok.body);
        const civicDid = ok.json().civic_did as string;
        assert.deepEqual((await civic.get(GRID, civicDid))?.existencePqPublicKeyJwk, pq.jwk);
        const t = await registerToken(nous('a'), civicDid, ed);
        assert.equal(t.statusCode, 200, t.body);
        assert.deepEqual((await tokens.getByDid(nous('a')))?.pqPublicKeyJwk, pq.jwk);
        assert.equal(await asCitizen(ed, nous('a'), civicDid), null, 'Ed25519 refused from the first');
        assert.equal(await asCitizen(pq, nous('a'), civicDid), civicDid, 'ML-DSA opens');
        assert.equal(await asCitizen(other, nous('a'), civicDid), null, 'another ML-DSA key refused');
        console.log(`${TAG} 4/6 hybrid oath issues; key stored; token row inserted bound; only ML-DSA opens`);

        // 5. register-pq: the same key is 200, another 409 (read back from MySQL's reordered JSON).
        const same = await app.inject({ method: 'POST', url: '/api/v1/brain/token/register-pq', payload: pqBindBody(nous('a'), ed, pq, now()), remoteAddress: addr() });
        assert.equal(same.statusCode, 200, same.body);
        const swap = await app.inject({ method: 'POST', url: '/api/v1/brain/token/register-pq', payload: pqBindBody(nous('a'), ed, other, now()), remoteAddress: addr() });
        assert.equal(swap.statusCode, 409, swap.body);
        console.log(`${TAG} 5/6 register-pq: same key 200, another 409`);

        // 6. A filing with the Ed25519 key alone issues on the Ed25519 oath, with no ML-DSA key.
        const ed2 = edKey();
        await approve(nous('b'), ed2.jwk.x!, null, 2);
        const legacy = await civicRequest(nous('b'), ed2, null);
        assert.equal(legacy.statusCode, 201, legacy.body);
        const civicB = legacy.json().civic_did as string;
        assert.equal((await civic.get(GRID, civicB))?.existencePqPublicKeyJwk ?? null, null);
        assert.equal((await registerToken(nous('b'), civicB, ed2)).statusCode, 200);
        assert.equal((await tokens.getByDid(nous('b')))?.pqPublicKeyJwk ?? null, null);
        assert.equal(await asCitizen(ed2, nous('b'), civicB), civicB, 'Ed25519 opens for a legacy filing');
        console.log(`${TAG} 6/6 an Ed25519-only filing issues on the Ed25519 oath; no ML-DSA key anywhere`);
        console.log(`${TAG} OK`);
    } finally {
        await pool.query(`DELETE FROM brain_tokens WHERE grid_name = ?`, [GRID]);
        await pool.query(`DELETE FROM civic_did_registry WHERE grid_name = ?`, [GRID]);
        await pool.query(`DELETE FROM nous_registrations WHERE target_grid = ?`, [GRID]);
        await pool.query(`DELETE FROM nous_accounts WHERE grid_name = ?`, [GRID]);
        await app.close();
        await db.close();
    }
}

main().catch((err) => {
    console.error(`${TAG} FAILED`, err);
    process.exit(1);
});
