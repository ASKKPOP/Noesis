// P-GRIDIP-01. Exercise concurrent writes against the CI MySQL service after migration 119.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { DatabaseConnection } from '../src/db/connection.js';
import { listRights, registerRight } from '../src/api/routes/ip-rights.js';

async function main(): Promise<void> {
    const db = DatabaseConnection.fromEnv();
    const pool = db.getPool();
    const grid = 'test-' + randomUUID();
    const owner = 'did:civic:noesis:' + randomUUID();
    const a = { id: randomUUID(), title: '창작물 👩‍💻', kind: 'Software' };
    const b = { ...a, title: 'Another title' };
    try {
        const attempts = [a, b, a, b];
        const accepted = await Promise.all(attempts.map(r => registerRight(pool, grid, owner, r)));
        const winner = accepted[0] ? a : b;
        assert.deepEqual(accepted, attempts.map(r => r === winner));
        assert.deepEqual(await listRights(pool, grid, owner), [winner]);
        assert.deepEqual(await listRights(pool, grid, owner + '2'), []);
        assert.deepEqual(await listRights(pool, grid + '2', owner), []);
        console.log('Grid IP registration passed concurrent inserts, retries and scope checks.');
    } finally {
        await db.close();
    }
}

void main();
