import type { Pool, PoolConnection, RowDataPacket } from 'mysql2/promise';

/** P-CASSTANDING-01: consult the currently registered passport on the same
 * transaction as a configured civic effect. The passport prefix of the
 * sanction register's primary key permits InnoDB's repeatable-read range lock
 * to serialize a concurrent exile insertion, even when no exile exists yet.
 * Grid names use the same case-insensitive comparison as insideGate. */
export async function hasCurrentGridExile(db: Pool | PoolConnection, grid: string, existenceDid: string, locked = false): Promise<boolean> {
    const [rows] = await db.query<RowDataPacket[]>(
        `SELECT grid_name, kind FROM portal_sanction_register WHERE existence_did = ?${locked ? ' FOR UPDATE' : ''}`,
        [existenceDid]);
    return rows.some(row => row.kind === 'exile' && String(row.grid_name).toLowerCase() === grid.toLowerCase());
}

/** Set isolation for this transaction only; pooled legacy callers retain their
 * session default. A missing register row requires an InnoDB range lock. */
export async function beginConfiguredStandingTransaction(conn: PoolConnection): Promise<void> {
    await conn.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
    await conn.beginTransaction();
}
