/**
 * D-V3-48 Area A / Task A2 — the Portal sanction register's one writer.
 *
 * Called from PoliceStore.recordSanction after police.sanction_executed is appended. Only an exile
 * writes a row; a fine, warning or freeze never does (a freeze is already on the Civic-DID row).
 * Keyed by the passport (existence-DID), so the border of every Grid can see "exiled from <grid>"
 * without the reason. Idempotent per (existence-DID, Grid): a repeat keeps the first row.
 * No audit event of its own — the sanction is already on the chain.
 */
import type { Pool, PoolConnection, RowDataPacket } from 'mysql2/promise';
import { EXISTENCE_DID_RE } from '../util/id-patterns.js';
import type { SanctionType } from '../police/types.js';

export const REGISTER_SQL = {
    resolve: 'SELECT existence_did FROM civic_did_registry WHERE grid_name = ? AND civic_did = ? LIMIT 1',
    insert: "INSERT INTO portal_sanction_register (existence_did, grid_name, kind, recorded_at) VALUES (?, ?, 'exile', ?) "
        + 'ON DUPLICATE KEY UPDATE existence_did = existence_did',
} as const;

/**
 * Record an executed sanction on the register when it is an exile. Pass the connection of the
 * transaction that records the sanction, so the exile and the sanction commit or roll back together. `accusedDid` is the charge's
 * accused (a Civic-DID, resolved to its existence-DID through this Grid's registry; an
 * existence-DID is used as it is). Returns true when the exile is on the register after the call;
 * false when nothing was written (not an exile, or no passport to key it on). A database error
 * propagates: an exile is never silently dropped.
 */
export async function recordSanctionOnRegister(db: Pool | PoolConnection, p: {
    gridName: string; accusedDid: string; sanctionType: SanctionType; tick: number;
}): Promise<boolean> {
    if (p.sanctionType !== 'exile') return false;
    let existenceDid: string | null = null;
    if (EXISTENCE_DID_RE.test(p.accusedDid)) {
        existenceDid = p.accusedDid;
    } else {
        const [rows] = await db.query<RowDataPacket[]>(REGISTER_SQL.resolve, [p.gridName, p.accusedDid]);
        const v: unknown = rows[0]?.['existence_did'];
        existenceDid = typeof v === 'string' && EXISTENCE_DID_RE.test(v) ? v : null;
    }
    if (existenceDid === null) {
        // No passport to key the exile on. DIDs are public; no reason or other detail is logged.
        console.warn(`[portal-identity] exile_not_registered grid=${p.gridName} accused=${p.accusedDid}: no existence-DID for this Civic-DID`);
        return false;
    }
    await db.query(REGISTER_SQL.insert, [existenceDid, p.gridName, p.tick]);
    return true;
}
