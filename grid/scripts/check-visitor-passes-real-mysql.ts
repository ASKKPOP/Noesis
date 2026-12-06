/**
 * Real-MySQL gate for visitor passes as opaque ids (D-PQC-05; P-PASS-01..03).
 *
 * The vitest suite runs the pass service on InMemoryPassStore. This script runs MySqlPassStore on
 * a real MySQL 8.0, after the migration chain (run check-migrations-real-mysql.ts first; same env
 * variables), and asserts what only the database can show: token_hash (migration 94) holds the
 * SHA-256 of the token and no part of the token; a second process with the same table opens the
 * pass (a Grid restart keeps visitors inside); a row from before D-PQC-05 (token_hash NULL) opens
 * for no token; a stored hash that is not the token's refuses it; revoking ends one pass and
 * leaves the other; an expired pass is refused. It removes the rows it wrote when it ends.
 *
 * Usage (CI: .github/workflows/real-mysql-migrations.yml):
 *   cd grid && npx tsx scripts/check-visitor-passes-real-mysql.ts
 */
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { DatabaseConnection } from '../src/db/connection.js';
import { MySqlPassStore } from '../src/immigration/pass-store.js';
import { createPassService } from '../src/immigration/pass.js';

const TAG = '[check-visitor-passes-real-mysql]';
const GRID = 'passcheck';
const sha = (t: string) => createHash('sha256').update(t, 'utf8').digest('hex');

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
    let now = Date.now();
    const svc = createPassService({ gridName: GRID, store: new MySqlPassStore(pool), now: () => now, ttlMs: 60_000 });
    const made: string[] = [];
    try {
        // 1. Issue: the row holds the token's SHA-256, never the token or its secret.
        const a = await svc.issuePass('did:noesis:human:pass-check-a', GRID); made.push(a.pid);
        const [rows] = await pool.query('SELECT * FROM immigration_passes WHERE pass_id = ?', [a.pid]);
        const row = (rows as Array<Record<string, unknown>>)[0]!;
        assert.equal(row['token_hash'], sha(a.token));
        const stored = JSON.stringify(row);
        assert.ok(!stored.includes(a.token) && !stored.includes(a.token.slice(-43)), 'the token reached the table');
        assert.deepEqual(await svc.verifyPass(a.token), { did: 'did:noesis:human:pass-check-a', pid: a.pid, basis: 'visitor' });
        console.log(`${TAG} 1/6 token_hash is sha256(token); the pass opens`);

        // 2. A second pool (a restarted Grid) opens the same pass.
        const db2 = new DatabaseConnection(cfg);
        const svc2 = createPassService({ gridName: GRID, store: new MySqlPassStore(db2.getPool()), now: () => now });
        assert.equal((await svc2.verifyPass(a.token))?.pid, a.pid);
        await db2.close();
        console.log(`${TAG} 2/6 a restarted Grid still opens the pass`);

        // 3. A pass from before D-PQC-05 (token_hash NULL) opens for no token.
        const old = randomUUID(); made.push(old);
        await pool.query(
            'INSERT INTO immigration_passes (pass_id, existence_did, grid_name, issued_at, expires_at, basis) VALUES (?, ?, ?, ?, ?, ?)',
            [old, 'did:noesis:human:pass-check-old', GRID, now, now + 60_000, 'visitor'],
        );
        assert.equal(await svc.verifyPass(`pp1_${old}_${a.token.slice(-43)}`), null);
        assert.equal(await svc.verifyPass(`pp1_${old}_${'A'.repeat(43)}`), null);
        console.log(`${TAG} 3/6 a pre-D-PQC-05 row opens for no token`);

        // 4. A stored hash that is not the token's refuses it.
        const b = await svc.issuePass('did:noesis:human:pass-check-b', GRID); made.push(b.pid);
        await pool.query('UPDATE immigration_passes SET token_hash = ? WHERE pass_id = ?', [sha(b.token + 'x'), b.pid]);
        assert.equal(await svc.verifyPass(b.token), null);
        console.log(`${TAG} 4/6 a hash that is not the token's refuses it`);

        // 5. Revoking ends one pass; the other stays.
        const c = await svc.issuePass('did:noesis:human:pass-check-c', GRID); made.push(c.pid);
        await svc.revokePass(a.pid);
        assert.equal(await svc.verifyPass(a.token), null);
        assert.equal((await svc.verifyPass(c.token))?.pid, c.pid);
        console.log(`${TAG} 5/6 revoke ends one pass; the other stays`);

        // 6. An expired pass is refused.
        now += 60_000;
        assert.equal(await svc.verifyPass(c.token), null);
        console.log(`${TAG} 6/6 an expired pass is refused`);
        console.log(`${TAG} OK`);
    } finally {
        if (made.length) await pool.query('DELETE FROM immigration_passes WHERE pass_id IN (?)', [made]);
        await db.close();
    }
}

main().catch((e) => { console.error(`${TAG} FAILED`, e); process.exit(1); });
