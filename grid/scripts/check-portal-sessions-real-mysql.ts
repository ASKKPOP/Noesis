/**
 * Real-MySQL gate for Portal sessions as opaque ids (D-PQC-04; P-SESSION-01..03).
 *
 * The vitest suite runs the session store on its memory backend. This script runs the MySQL
 * backend on a real MySQL 8.0, after the migration chain (run check-migrations-real-mysql.ts
 * first; same env variables), and asserts what only the database can show: the claims survive the
 * JSON column exactly (unicode, numbers, booleans, nesting); only the SHA-256 of a token is
 * stored; a second process with the same table reads the session (a Grid restart keeps people
 * signed in); sign-out deletes the row; an expired row is refused and removed; pruning removes
 * only ended rows. It removes the rows it wrote when it ends.
 *
 * Usage (CI: .github/workflows/real-mysql-migrations.yml):
 *   cd grid && npx tsx scripts/check-portal-sessions-real-mysql.ts
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { DatabaseConnection } from '../src/db/connection.js';
import {
    configureSessionStore, createSession, mysqlBackend, readSession, revokeSession, SessionInvalidError,
} from '../src/api/portal/session-store.js';

const TAG = '[check-portal-sessions-real-mysql]';
const sha = (t: string) => createHash('sha256').update(t).digest('hex');

async function refused(token: string): Promise<boolean> {
    try { await readSession(token); return false; } catch (e) { return e instanceof SessionInvalidError; }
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
    let now = Date.now();
    configureSessionStore(mysqlBackend(pool), () => now);
    const made: string[] = [];
    try {
        // 1. Claims round-trip exactly through the JSON column.
        const claims = {
            did: 'did:noesis:human:email:세션-테스트-🙂', eth_address: '0xAbC', grid_name: 'genesis',
            region: 'agora', created_at: '2026-12-06T00:00:00.000Z', n: 42, ok: true, nested: { a: [1, 'b', null] },
        };
        const t1 = await createSession(claims); made.push(t1);
        const { payload } = await readSession(t1);
        const iat = Math.floor(now / 1000);
        assert.deepEqual(payload, { ...claims, iat, exp: iat + 86400 });
        console.log(`${TAG} 1/6 claims round-trip exactly (unicode, numbers, booleans, nesting)`);

        // 2. Only the hash is stored.
        const [rows] = await pool.query('SELECT id_hash FROM portal_sessions WHERE id_hash IN (?, ?)', [t1, sha(t1)]);
        assert.deepEqual((rows as Array<{ id_hash: string }>).map((r) => r.id_hash), [sha(t1)]);
        console.log(`${TAG} 2/6 the table holds sha256(token), never the token`);

        // 3. A second pool (a restarted Grid) reads the same session.
        const db2 = new DatabaseConnection(cfg);
        configureSessionStore(mysqlBackend(db2.getPool()), () => now);
        assert.deepEqual((await readSession(t1)).payload, payload);
        await db2.close();
        configureSessionStore(mysqlBackend(pool), () => now);
        console.log(`${TAG} 3/6 a restarted Grid still reads the session`);

        // 4. Sign-out deletes the row; another session is untouched.
        const t2 = await createSession({ did: 'did:noesis:human:other' }); made.push(t2);
        await revokeSession(t1);
        assert.equal(await refused(t1), true);
        const [gone] = await pool.query('SELECT COUNT(*) AS n FROM portal_sessions WHERE id_hash = ?', [sha(t1)]);
        assert.equal(Number((gone as Array<{ n: number }>)[0]!.n), 0);
        assert.equal((await readSession(t2)).payload['did'], 'did:noesis:human:other');
        console.log(`${TAG} 4/6 sign-out deletes the row; the other session stays`);

        // 5. An ended session is refused and its row removed.
        const t3 = await createSession({ did: 'did:noesis:human:short' }, 60); made.push(t3);
        assert.equal(await refused(t3), false);
        now += 60_000;
        assert.equal(await refused(t3), true);
        const [ended] = await pool.query('SELECT COUNT(*) AS n FROM portal_sessions WHERE id_hash = ?', [sha(t3)]);
        assert.equal(Number((ended as Array<{ n: number }>)[0]!.n), 0);
        console.log(`${TAG} 5/6 an ended session is refused and removed`);

        // 6. Pruning removes only ended rows.
        const t4 = await createSession({ did: 'd4' }, 10); made.push(t4);
        const t5 = await createSession({ did: 'd5' }, 1000); made.push(t5);
        now += 10_000;
        await mysqlBackend(pool).prune(now);
        const [left] = await pool.query('SELECT id_hash FROM portal_sessions WHERE id_hash IN (?, ?)', [sha(t4), sha(t5)]);
        assert.deepEqual((left as Array<{ id_hash: string }>).map((r) => r.id_hash), [sha(t5)]);
        console.log(`${TAG} 6/6 pruning removes only ended rows`);
        console.log(`${TAG} OK`);
    } finally {
        if (made.length) await pool.query('DELETE FROM portal_sessions WHERE id_hash IN (?)', [made.map(sha)]);
        await db.close();
    }
}

main().catch((e) => { console.error(`${TAG} FAILED`, e); process.exit(1); });
