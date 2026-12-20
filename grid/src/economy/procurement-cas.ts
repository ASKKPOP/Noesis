import { hasCurrentGridExile } from '../portal-identity/configured-standing.js';
import { createHash } from 'node:crypto';
import type { Pool, PoolConnection, RowDataPacket } from 'mysql2/promise';
import { CIVIC_DID_RE, GOVERNANCE_DID_RE } from '../util/id-patterns.js';

export const PROCUREMENT_NOTICE_COLUMNS = 'notice_id, title, spec, budget_wei, zone, function_type, status, deadline_tick, parcel_id';
export const PROCUREMENT_KEY = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export const PROCUREMENT_HASH = /^[0-9a-f]{64}$/;

/** P-GRIDPROC-03: use the current authoritative registry; versioned writes
 * lock this same row on their transaction connection before any effect. */
export async function procurementNous(db: Pool | PoolConnection, gridName: string, civicDid: string, locked = false): Promise<boolean> {
    if (!CIVIC_DID_RE.test(civicDid)) return false;
    const [rows] = await db.query<RowDataPacket[]>(
        `SELECT existence_did, status, frozen FROM civic_did_registry WHERE grid_name = BINARY ? AND civic_did = BINARY ?${locked ? ' FOR UPDATE' : ''}`,
        [gridName,civicDid],
    );
    const member = rows[0];
    return !!member && member.status === 'active' &&
        (member.frozen === false || member.frozen === 0 || member.frozen === '0') &&
        typeof member.existence_did === 'string' && GOVERNANCE_DID_RE.test(member.existence_did) &&
        !await hasCurrentGridExile(db,gridName,member.existence_did,locked);
}

export function procurementNotice(row: Record<string, unknown>) {
    const deadline = Number(row.deadline_tick);
    if (!Number.isSafeInteger(deadline) || deadline < 0) throw new Error('invalid_notice_deadline');
    return {
        notice_id: String(row.notice_id), title: String(row.title), spec: String(row.spec),
        budget_wei: String(row.budget_wei), zone: String(row.zone), function_type: String(row.function_type),
        status: String(row.status), deadline_tick: deadline, parcel_id: row.parcel_id == null ? null : String(row.parcel_id),
    };
}

export function procurementNoticeHash(row: Record<string, unknown>): string {
    return createHash('sha256').update(JSON.stringify(procurementNotice(row))).digest('hex');
}

export interface NoticeCas {
    operationKey: string;
    noticeHash: string;
    currentTick: () => number;
}
export interface DesignCas {
    operationKey: string;
    designHash: string | null;
    returnedCount: number;
}
type ReceiptBase = { operation_key: string; target_id: string; civic_did: string };
export type ProcurementReceipt = ReceiptBase & (
    { action: 'procurement_bid'; notice_sha256: string; bid_id: string; price_wei: string; artifact_sha256: string } |
    { action: 'procurement_take'; notice_sha256: string; contract_id: string; wage_wei: string } |
    { action: 'procurement_design' | 'procurement_built'; design_sha256: string; returned_count: number }
);

/** Written on the same connection and transaction as the action. Duplicate keys roll back the action. */
export async function recordProcurementReceipt(conn: PoolConnection, gridName: string, receipt: ProcurementReceipt): Promise<void> {
    try {
        await conn.execute(`INSERT INTO procurement_action_receipts (grid_name, civic_did, operation_key, receipt_json) VALUES (?, ?, ?, ?)`,
            [gridName, receipt.civic_did, receipt.operation_key, JSON.stringify(receipt)]);
    } catch (error) {
        if ((error as { code?: string }).code === 'ER_DUP_ENTRY') throw new Error('procurement_operation_conflict');
        throw error;
    }
}

export async function readProcurementReceipt(pool: Pool, gridName: string, civicDid: string, operationKey: string): Promise<ProcurementReceipt | null> {
    const [rows] = await pool.execute<RowDataPacket[]>(
        'SELECT receipt_json FROM procurement_action_receipts WHERE grid_name = BINARY ? AND civic_did = BINARY ? AND operation_key = BINARY ?',
        [gridName, civicDid, operationKey],
    );
    if (!rows[0]) return null;
    const receipt = JSON.parse(String(rows[0].receipt_json)) as ProcurementReceipt;
    if (receipt.operation_key !== operationKey || receipt.civic_did !== civicDid) return null;
    return receipt;
}
