import type { Pool } from 'mysql2/promise';

/** The real MySQL gate runs the versioned operation while a same-Grid exile
 * insertion is uncommitted, then commits that standing before the operation
 * can acquire its locking read. The uppercase name tests passport standing's
 * case-insensitive Grid identity. */
export async function duringPendingExile(pool: Pool, grid: string, passport: string, check: () => Promise<void>): Promise<void> {
    const conn = await pool.getConnection();
    try {
        await conn.beginTransaction();
        await conn.execute("INSERT INTO portal_sanction_register(existence_did,grid_name,kind,recorded_at) VALUES (?,?,'exile',1)", [passport,grid.toUpperCase()]);
        const pending = check();
        await Promise.all([conn.commit(),pending]);
    } finally {
        await conn.rollback();
        conn.release();
        await pool.execute('DELETE FROM portal_sanction_register WHERE existence_did=? AND grid_name=?',[passport,grid.toUpperCase()]);
    }
}
