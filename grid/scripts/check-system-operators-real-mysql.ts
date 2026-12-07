/**
 * Real-MySQL gate for the system users a super user adds on system.noesiis.com (D-SITE-02;
 * P-SYSOPS-02, -03, -05 on the database side).
 *
 * The vitest suite drives the routes on the in-memory store. This script runs the MySQL
 * SystemOperatorStore on a real MySQL 8.0, after the migration chain (run
 * check-migrations-real-mysql.ts first; same env variables), and asserts what only the database can
 * show: add/list/remove round-trip with the stored types (tier and added_at_ms come back as numbers),
 * both unique keys refuse a second row for the same DID or the same operator id (ER_DUP_ENTRY, which
 * the route turns into 409), rows are per Grid, removing twice changes nothing, and the boot merge of
 * the stored rows with GRID_OPERATOR_DIDS keeps every .env entry and lets it win. It removes the rows
 * it wrote when it ends.
 *
 * Usage (CI: .github/workflows/real-mysql-migrations.yml):
 *   cd grid && npx tsx scripts/check-system-operators-real-mysql.ts
 */
import assert from 'node:assert/strict';
import { DatabaseConnection } from '../src/db/connection.js';
import { createMysqlSystemOperatorStore } from '../src/db/stores/system-operator-store.js';
import { mergeOperatorGrants, parseOperatorAllowlist } from '../src/api/preHandlers/operatorAuth.js';

const TAG = '[check-system-operators-real-mysql]';
const G = 'sysopscheck';
const SUPER = 'did:noesis:human:sysops-super';
const SUPER_OP = 'op:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const row = (n: number) => ({
    did: `did:noesis:human:sysops-u${n}`,
    operatorId: `op:0000000${n}-0000-4000-8000-00000000000${n}`,
    tier: n,
    email: `u${n}@example.com`,
    addedByOperatorId: SUPER_OP,
    addedAtMs: 1_700_000_000_000 + n,
});
const dupCode = (e: unknown): string | undefined => (e as { code?: string } | null)?.code;

async function main(): Promise<void> {
    const db = new DatabaseConnection({
        host: process.env['MYSQL_HOST'] ?? '127.0.0.1',
        port: parseInt(process.env['MYSQL_PORT'] ?? '3306', 10),
        user: process.env['MYSQL_USER'] ?? 'root',
        password: process.env['MYSQL_PASSWORD'] ?? 'root',
        database: process.env['MYSQL_DATABASE'] ?? 'noesis_grid',
    });
    const pool = db.getPool();
    await pool.query('DELETE FROM system_operators WHERE grid_name = ?', [G]);
    const store = createMysqlSystemOperatorStore(pool);
    try {
        assert.deepEqual(await store.list(G), [], 'starts empty');
        await store.add(G, row(1));
        await store.add(G, row(2));
        const l = await store.list(G);
        assert.deepEqual(l, [row(1), row(2)], 'rows round-trip in added order with their types');

        let err: unknown = null;
        try { await store.add(G, { ...row(3), did: row(1).did }); } catch (e) { err = e; }
        assert.equal(dupCode(err), 'ER_DUP_ENTRY', 'a second row for the same DID is refused by the primary key');
        err = null;
        try { await store.add(G, { ...row(3), operatorId: row(1).operatorId }); } catch (e) { err = e; }
        assert.equal(dupCode(err), 'ER_DUP_ENTRY', 'a second row for the same operator id is refused by the unique key');
        assert.equal((await store.list(G)).length, 2, 'the refused adds wrote nothing');
        assert.deepEqual(await store.list(`${G}-other`), [], 'rows are per Grid');

        // P-SYSOPS-05 on real rows: the boot merge keeps every .env entry and lets it win.
        const env = parseOperatorAllowlist(`${SUPER}|${SUPER_OP}|5,${row(2).did}|op:bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb|5`);
        const merged = mergeOperatorGrants(env, await store.list(G));
        assert.equal(merged.size, 3);
        assert.deepEqual(merged.get(SUPER), { operatorId: SUPER_OP, tier: 5, source: 'env' });
        assert.deepEqual(merged.get(row(2).did), { operatorId: 'op:bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', tier: 5, source: 'env' }, '.env wins over a stored row for the same DID');
        assert.deepEqual(merged.get(row(1).did), { operatorId: row(1).operatorId, tier: 1, source: 'db' });

        assert.equal(await store.removeByOperatorId(G, row(1).operatorId), true, 'remove deletes the row');
        assert.equal(await store.removeByOperatorId(G, row(1).operatorId), false, 'removing twice changes nothing');
        assert.deepEqual(await store.list(G), [row(2)], 'only that row went');

        // A second pool (a restarted Grid) reads the same rows back.
        const db2 = new DatabaseConnection({
            host: process.env['MYSQL_HOST'] ?? '127.0.0.1',
            port: parseInt(process.env['MYSQL_PORT'] ?? '3306', 10),
            user: process.env['MYSQL_USER'] ?? 'root',
            password: process.env['MYSQL_PASSWORD'] ?? 'root',
            database: process.env['MYSQL_DATABASE'] ?? 'noesis_grid',
        });
        try {
            assert.deepEqual(await createMysqlSystemOperatorStore(db2.getPool()).list(G), [row(2)], 'a restarted Grid reads the stored rows');
        } finally {
            await db2.close();
        }
        console.log(`${TAG} PASS: add/list/remove round-trip, both unique keys refuse duplicates, rows per Grid, remove is idempotent, boot merge keeps .env and lets it win`);
    } finally {
        await pool.query('DELETE FROM system_operators WHERE grid_name = ?', [G]);
        await db.close().catch(() => undefined);
    }
}

main().then(() => process.exit(0), (err) => {
    console.error(`${TAG} FAIL`, err);
    process.exit(1);
});
