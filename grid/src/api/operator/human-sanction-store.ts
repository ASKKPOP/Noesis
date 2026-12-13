/**
 * D-02 — Grid-scoped humanSanctionStore factory for ban-human, freeze-wallet,
 * and portal frozen-check preHandler (P-SANCTION-GRID-01).
 *
 * `human_users` has `UNIQUE KEY uq_did (grid_name, did)` so the same human DID
 * can exist on multiple Grids sharing a MySQL database. Every read and write
 * MUST filter by `grid_name = ? AND did = ?` so sanctions on Grid A cannot leak
 * to Grid B (nor mask sanctions on Grid A with an unsanctioned row from Grid B).
 */
import type { Pool, RowDataPacket } from 'mysql2/promise';
import type { GridServices } from '../server.js';

export function createHumanSanctionStore(
    pool: Pool,
    gridName: string,
): NonNullable<GridServices['humanSanctionStore']> {
    return {
        async existsByDid(did: string): Promise<boolean> {
            const [rows] = await pool.query<RowDataPacket[]>(
                'SELECT did FROM human_users WHERE grid_name = ? AND did = ? LIMIT 1',
                [gridName, did],
            );
            return rows.length > 0;
        },
        async setBanned(did: string): Promise<void> {
            await pool.query(
                'UPDATE human_users SET banned = 1 WHERE grid_name = ? AND did = ?',
                [gridName, did],
            );
        },
        async setFrozen(did: string): Promise<void> {
            await pool.query(
                'UPDATE human_users SET frozen = 1 WHERE grid_name = ? AND did = ?',
                [gridName, did],
            );
        },
        async getFlags(did: string): Promise<{ frozen: number; banned: number } | null> {
            const [rows] = await pool.query<Array<RowDataPacket & { frozen: number; banned: number }>>(
                'SELECT frozen, banned FROM human_users WHERE grid_name = ? AND did = ? LIMIT 1',
                [gridName, did],
            );
            const first = rows[0];
            return first ? { frozen: first.frozen, banned: first.banned } : null;
        },
    };
}
