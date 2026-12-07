/**
 * Real-MySQL gate for re-issuing credentials made before D-PQC-03 with the hybrid proof set
 * (D-PQC-11; P-REISSUE-01, -02, -03).
 *
 * The vitest suite runs the re-issue on an in-memory registry that follows the stores' SQL. This
 * script runs it on the MySQL CivicDidStore and BusinessDidStore on a real MySQL 8.0, after the
 * migration chain (run check-migrations-real-mysql.ts first; same env variables), and asserts what
 * only the database can show: the JSON_TYPE pre-filter picks every row whose proof is not a proof
 * set; JSON_SET changes `$.proof` and nothing else (every other column, and the credential without
 * its proof, compared in SQL); revoked, frozen and dissolved rows are never written, also when the
 * change lands between the read and the write; a stale credential is not written; two runs at once
 * write each row once; a second run writes nothing; a restarted Grid reads the proof sets; an
 * unfrozen credential is re-issued at the next start. Then the generated stateful sequence of the
 * vitest suite (grid/test/helpers/reissue.ts) runs on these stores. It removes its rows when it ends.
 *
 * Usage (CI: .github/workflows/real-mysql-migrations.yml):
 *   cd grid && npx tsx scripts/check-credential-reissue-real-mysql.ts
 * FC_SEED repeats the generated part (printed either way); FC_RUNS sets its sequences (default 100).
 */
import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import * as fc from 'fast-check';
import type { Pool, RowDataPacket } from 'mysql2/promise';
import { DatabaseConnection } from '../src/db/connection.js';
import { CivicDidStore } from '../src/civic-registry/civic-did-store.js';
import { BusinessDidStore } from '../src/civic-registry/business-did-store.js';
import { reissueCredentials } from '../src/civic-registry/reissue.js';
import {
    makeKeys, credentialOf, isReissuedOver, commandsArb, runSequence,
    type Db, type Kind, type Reg, type Claims, type Made,
} from '../test/helpers/reissue.js';

const TAG = '[check-credential-reissue-real-mysql]';
const GRID = 'reissuechk';
const SEED = process.env['FC_SEED'] ? Number(process.env['FC_SEED']) : Math.floor(Math.random() * 2 ** 31);
const RUNS = Number(process.env['FC_RUNS'] ?? 100);

function mysqlDb(pool: Pool, grid: string): Db {
    const civic = new CivicDidStore(pool);
    const business = new BusinessDidStore(pool);
    return {
        registries: { civic, business },
        async insert(reg, did, credential) {
            if (reg === 'civic') {
                await civic.insert({ gridName: grid, civicDid: did, existenceDid: `did:noesis:nous:${did.slice(-36)}`, credentialJson: credential, status: 'active', issuedAtTick: 1 });
            } else {
                await business.insert({ gridName: grid, businessDid: did, civicDid: 'did:civic:noesis:owner', businessName: 'shop', category: 'retail', credentialJson: credential, status: 'active', issuedAtTick: 1, biosCostPaid: 100 });
            }
        },
        async revoke(reg, did) {
            if (reg === 'civic') await civic.markRevoked(grid, did, 2, 'court-ref');
            else await business.markDissolved(grid, did, 2);
        },
        async freeze(did) { await civic.markFrozen(grid, did, 2); },
        async unfreeze(did) { await civic.markUnfrozen(grid, did); },
        async read(reg, did) {
            if (reg === 'civic') {
                const r = await civic.get(grid, did);
                return r ? { status: r.status, frozen: r.frozen === true, credential: r.credentialJson as Record<string, unknown> } : null;
            }
            const r = await business.get(grid, did);
            return r ? { status: r.status, frozen: false, credential: r.credentialJson as Record<string, unknown> } : null;
        },
        async dids() {
            const [rows] = await pool.query<RowDataPacket[]>(
                `SELECT civic_did AS did FROM civic_did_registry WHERE grid_name = ?
                 UNION ALL SELECT business_did FROM business_did_registry WHERE grid_name = ?`, [grid, grid]);
            return rows.map((r) => r['did'] as string);
        },
    };
}

/** Every column but credential_json, and the credential without its proof, per row (from SQL). */
async function snapshot(pool: Pool, grid: string): Promise<unknown> {
    const [c] = await pool.query<RowDataPacket[]>(
        `SELECT grid_name, civic_did, existence_did, status, issued_at_tick, revoked_at_tick, court_conviction_ref,
                presence_status, last_seen_tick, frozen, existence_public_key_jwk, existence_pq_public_key_jwk, created_at,
                JSON_REMOVE(credential_json, '$.proof') AS body
         FROM civic_did_registry WHERE grid_name = ? ORDER BY civic_did`, [grid]);
    const [b] = await pool.query<RowDataPacket[]>(
        `SELECT grid_name, business_did, civic_did, business_name, category, status, issued_at_tick, dissolved_at_tick,
                bios_cost_paid, created_at, JSON_REMOVE(credential_json, '$.proof') AS body
         FROM business_did_registry WHERE grid_name = ? ORDER BY business_did`, [grid]);
    return JSON.parse(JSON.stringify({ c, b }));
}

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
    let db2: DatabaseConnection | null = null;
    const keys = await makeKeys();
    const env = mysqlDb(pool, GRID);
    const civic = env.registries.civic as CivicDidStore;
    const run = (registries = env.registries) => reissueCredentials({ gridName: GRID, ring: keys.ring, registries });
    let n = 0;
    const made = new Map<string, Made & { reg: Reg }>();
    const add = async (reg: Reg, kind: Kind, g = 0): Promise<string> => {
        n += 1;
        const did = `${reg === 'civic' ? 'did:civic:noesis' : 'did:biz:noesis'}:${String(n).padStart(4, '0')}-${'0'.repeat(31)}`;
        const claims: Claims = { id: `urn:noesis:vc:${n}`, validFrom: '2026-12-01T00:00:00.000Z', did, tick: 2 ** 32 - 2,
            other: reg === 'civic' ? `did:noesis:nous:n${n}` : 'did:civic:noesis:owner', name: 'Café ☕ 製造 👩‍👩‍👧', category: 'retail', jwk: n % 2 === 0 };
        const m = await credentialOf(keys, reg, claims, kind, g);
        await env.insert(reg, did, m.credential);
        made.set(did, { ...m, reg });
        return did;
    };
    const proofOf = async (did: string) => (await env.read(made.get(did)!.reg, did))!.credential['proof'];
    const unchanged = async (did: string) => isDeepStrictEqual(await proofOf(did), made.get(did)!.credential['proof']);
    const reissued = async (did: string) => isReissuedOver(keys.ring, await proofOf(did), made.get(did)!.payload!);

    try {
        await pool.query(`DELETE FROM civic_did_registry WHERE grid_name LIKE 'reissuechk%'`);
        await pool.query(`DELETE FROM business_did_registry WHERE grid_name LIKE 'reissuechk%'`);

        // 1. Rows of every era and state.
        const a = await add('civic', 'p1'), b = await add('civic', 'preP1'), c = await add('civic', 'p1'), d = await add('civic', 'p1');
        const e = await add('civic', 'tampered'), f = await add('civic', 'set'), g = await add('civic', 'none'), h = await add('civic', 'garbage', 11);
        const p = await add('civic', 'pq');
        const i = await add('business', 'p1'), j = await add('business', 'p1'), k = await add('business', 'ed');
        await env.revoke('civic', c);
        await env.freeze(d);
        await env.revoke('business', j);
        const listed = (await civic.singleProofRows(GRID)).map((r) => `${r.did}:${r.inForce}`).sort();
        assert.deepEqual(listed, [`${a}:true`, `${b}:true`, `${c}:false`, `${d}:false`, `${e}:true`, `${g}:true`, `${h}:true`, `${p}:true`].sort(),
            'the pre-filter lists every row whose proof is not a proof set, with whether it is in force');
        console.log(`${TAG} 1/7 the pre-filter picks every single-proof row (object, missing, unreadable), not the proof sets`);

        // 2. One run: the eligible rows get the proof set over the bytes they were signed over;
        //    nothing else changes, in any column or in the credential's body.
        const before = await snapshot(pool, GRID);
        const r1 = await run();
        assert.equal(r1.reissued, 4, JSON.stringify(r1));
        assert.equal(r1.lost, 0);
        assert.deepEqual(r1.refused.map((x) => `${x.did}:${x.why}`).sort(), [`${e}:body_mismatch`, `${g}:no_proof`, `${h}:bad_proof`].sort());
        for (const x of [a, b, i, k]) assert.ok(await reissued(x), `${x} re-issued`);
        for (const x of [c, d, e, f, g, h, j, p]) assert.ok(await unchanged(x), `${x} untouched`);
        assert.deepEqual(await snapshot(pool, GRID), before, 'only $.proof changed');
        console.log(`${TAG} 2/7 a run re-issues exactly the in-force single classical proofs; only $.proof changes`);

        // 3. A second run writes nothing; a restarted Grid reads the proof sets.
        const r2 = await run();
        assert.deepEqual([r2.reissued, r2.lost], [0, 0]);
        db2 = new DatabaseConnection(cfg);
        const restarted = new CivicDidStore(db2.getPool());
        assert.ok(Array.isArray(((await restarted.get(GRID, a))!.credentialJson as Record<string, unknown>)['proof']));
        assert.ok(await isReissuedOver(keys.ring, ((await restarted.get(GRID, b))!.credentialJson as Record<string, unknown>)['proof'], made.get(b)!.payload!));
        console.log(`${TAG} 3/7 a second run writes nothing; a restarted Grid reads the proof sets`);

        // 4. A revoke, a freeze or another write between the read and the write: nothing is written.
        const l = await add('civic', 'p1'), m = await add('civic', 'p1'), o = await add('civic', 'p1'), q = await add('business', 'p1');
        const rows = new Map((await civic.singleProofRows(GRID)).map((r) => [r.did, r]));
        const biz = new Map((await (env.registries.business as BusinessDidStore).singleProofRows(GRID)).map((r) => [r.did, r]));
        const proof = { type: 'JsonWebSignature2020', jws: 'x.y.z' };
        await env.revoke('civic', l);
        await env.freeze(m);
        await env.revoke('business', q);
        assert.equal(await civic.replaceProof(GRID, l, rows.get(l)!.credential, proof), false, 'revoked meanwhile');
        assert.equal(await civic.replaceProof(GRID, m, rows.get(m)!.credential, proof), false, 'frozen meanwhile');
        assert.equal(await (env.registries.business as BusinessDidStore).replaceProof(GRID, q, biz.get(q)!.credential, proof), false, 'dissolved meanwhile');
        const stale = { ...rows.get(o)!.credential, validFrom: '2020-01-01T00:00:00.000Z' };
        assert.equal(await civic.replaceProof(GRID, o, stale, proof), false, 'a credential other than the stored one');
        for (const x of [l, m, o, q]) assert.ok(await unchanged(x), `${x} untouched`);
        assert.equal((await civic.get(GRID, l))!.status, 'revoked');
        assert.equal((await civic.get(GRID, m))!.frozen, true);
        console.log(`${TAG} 4/7 a row revoked, frozen, dissolved or changed after the read is not written`);

        // 5. Two runs at once (two pools, two Grid processes): each row is written once.
        const s1 = await add('civic', 'p1'), s2 = await add('civic', 'preP1'), s3 = await add('business', 'ed');
        const other = mysqlDb(db2.getPool(), GRID).registries;
        const [x1, x2] = await Promise.all([run(), run(other)]);
        assert.equal(x1.reissued + x2.reissued, 4, `${JSON.stringify(x1)} ${JSON.stringify(x2)}`); // s1, s2, s3 and o
        for (const x of [s1, s2, s3, o]) assert.ok(await reissued(x), `${x} re-issued`);
        console.log(`${TAG} 5/7 two runs at once: ${x1.reissued} + ${x2.reissued} written, ${x1.lost + x2.lost} refused as stale`);

        // 6. A frozen credential is left alone; unfrozen, the next start re-issues it.
        await env.unfreeze(d);
        const r6 = await run();
        assert.equal(r6.reissued, 1);
        assert.ok(await reissued(d));
        assert.ok(await unchanged(c) && await unchanged(l), 'revoked ones stay as they were');
        console.log(`${TAG} 6/7 an unfrozen credential is re-issued at the next run; revoked ones never`);

        // 7. The generated stateful sequence of the vitest suite, on these stores.
        console.log(`${TAG} generated sequences: seed=${SEED} runs=${RUNS}`);
        let seq = 0;
        await fc.assert(fc.asyncProperty(commandsArb(24), async (cmds) => {
            seq += 1;
            const grid = `${GRID}-${seq}`;
            await runSequence(keys, cmds, async () => ({ db: mysqlDb(pool, grid), grid }));
        }), { seed: SEED, numRuns: RUNS });
        console.log(`${TAG} 7/7 ${RUNS} generated sequences of issuance, revocation, freezes, runs, crashes, races and concurrent runs`);
        console.log(`${TAG} OK`);
    } finally {
        await pool.query(`DELETE FROM civic_did_registry WHERE grid_name LIKE 'reissuechk%'`);
        await pool.query(`DELETE FROM business_did_registry WHERE grid_name LIKE 'reissuechk%'`);
        if (db2) await db2.close();
        await db.close();
    }
}

main().catch((err) => {
    console.error(`${TAG} FAILED`, err);
    process.exit(1);
});
