/**
 * D-V3-48 Area A / Task A2 — the Portal sanction register's one writer.
 *
 * Called from PoliceStore.recordSanction after police.sanction_executed is appended. Only an exile
 * writes a row; a fine, warning or freeze never does (a freeze is already on the Civic-DID row).
 * Keyed by the passport (existence-DID), so the border of every Grid can see "exiled from <grid>"
 * without the reason. Idempotent per (existence-DID, Grid): a repeat keeps the first row.
 * No audit event of its own — the sanction is already on the chain.
 *
 * D-POL-03 (2026-12-04): when an appeal jury overturns an exile, liftExileFromRegister removes the
 * row, unless another exile of the same Nous in that Grid still stands (P-COURT-07).
 */
import type { Pool, PoolConnection, RowDataPacket } from 'mysql2/promise';
import { EXISTENCE_DID_RE } from '../util/id-patterns.js';
import type { SanctionType } from '../police/types.js';

export const REGISTER_SQL = {
    resolve: 'SELECT existence_did FROM civic_did_registry WHERE grid_name = ? AND civic_did = ? LIMIT 1',
    insert: "INSERT INTO portal_sanction_register (existence_did, grid_name, kind, recorded_at) VALUES (?, ?, 'exile', ?) "
        + 'ON DUPLICATE KEY UPDATE existence_did = existence_did',
    // Other exiles of this Nous in this Grid that still stand (executed, not overturned on appeal).
    // FOR UPDATE: two overturns of the same Nous's exiles serialise on these rows, so they cannot
    // both see the other exile as standing and leave a stale exile behind.
    standing: "SELECT s.sanction_id FROM police_sanctions s LEFT JOIN police_appeals a ON a.sanction_id = s.sanction_id AND a.grid_name = s.grid_name "
        + "WHERE s.grid_name = ? AND s.sanction_type = 'exile' AND s.accused_civic_did IN (?, ?) AND s.sanction_id <> ? "
        + "AND (a.status IS NULL OR a.status <> 'overturned') FOR UPDATE",
    lift: 'DELETE FROM portal_sanction_register WHERE existence_did = ? AND grid_name = ?',
} as const;

async function passportOf(db: Pool | PoolConnection, gridName: string, accusedDid: string): Promise<string | null> {
    if (EXISTENCE_DID_RE.test(accusedDid)) return accusedDid;
    const [rows] = await db.query<RowDataPacket[]>(REGISTER_SQL.resolve, [gridName, accusedDid]);
    const v: unknown = rows[0]?.['existence_did'];
    return typeof v === 'string' && EXISTENCE_DID_RE.test(v) ? v : null;
}

/**
 * D-POL-03 / P-COURT-07 — an appeal jury overturned the exile `sanctionId`: take the Nous off this
 * Grid's line of the register, unless another of its exiles here still stands. Pass the connection
 * of the transaction that marks the appeal overturned, so both commit or roll back together.
 * Returns true when the row was removed.
 */
export async function liftExileFromRegister(db: Pool | PoolConnection, p: {
    gridName: string; accusedDid: string; sanctionId: string;
}): Promise<boolean> {
    const existenceDid = await passportOf(db, p.gridName, p.accusedDid);
    if (existenceDid === null) return false;
    const [others] = await db.query<RowDataPacket[]>(REGISTER_SQL.standing, [p.gridName, p.accusedDid, existenceDid, p.sanctionId]);
    if (others.length > 0) return false;
    await db.query(REGISTER_SQL.lift, [existenceDid, p.gridName]);
    return true;
}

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
    const existenceDid = await passportOf(db, p.gridName, p.accusedDid);
    if (existenceDid === null) {
        // No passport to key the exile on. DIDs are public; no reason or other detail is logged.
        console.warn(`[portal-identity] exile_not_registered grid=${p.gridName} accused=${p.accusedDid}: no existence-DID for this Civic-DID`);
        return false;
    }
    await db.query(REGISTER_SQL.insert, [existenceDid, p.gridName, p.tick]);
    return true;
}
