/**
 * F1 (money rails) — Treasury wei: the civic commons fund in wei.
 *
 * Reads the civic_treasury.balance_wei column (migration v46), separate from the
 * legacy Ousia balance owned by IrsStore. Money moves in and out of the treasury
 * only inside a two-sided flow (wei-ops.ts helpers, composed by the stores that
 * pay or are paid), never one-sided. Wei as bigint (DECIMAL(65,0) string ↔ BigInt).
 */
import type { Pool, RowDataPacket } from 'mysql2/promise';

export class TreasuryWeiStore {
    constructor(private readonly pool: Pool) {}

    /** Current treasury wei balance (0 if absent). */
    async getWeiBalance(gridName: string): Promise<bigint> {
        const [rows] = await this.pool.query<RowDataPacket[]>(
            `SELECT balance_wei FROM civic_treasury WHERE grid_name = ?`,
            [gridName],
        );
        return BigInt(rows[0]?.balance_wei ?? 0);
    }
}
