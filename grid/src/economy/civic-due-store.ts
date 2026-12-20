/**
 * L1 — Civic due (D-MONEY-08): the recurring civic obligation every member owes,
 * payable in wei (debit account → credit treasury) or in labor (redeem civic-labor
 * credit). Unpaid past due_tick → delinquent (sanction is downstream). A due carries
 * both amount_wei and amount_credit (the Polis sets both); the member pays either.
 *
 * Each pay opens ONE transaction and composes the rail ops (wei-ops / credit-ops)
 * with the status flip — atomic, pay-once (status guarded under FOR UPDATE).
 *
 * L1b: optional AuditChain dep (default undefined → no-op) emits due.assessed /
 * due.paid / due.delinquent via the sole-producer emitter functions (not via
 * audit.append directly — producer-boundary tests stay green).
 */
import { createHash } from 'node:crypto';
import type { Pool, PoolConnection, RowDataPacket } from 'mysql2/promise';
import type { AuditChain } from '../audit/chain.js';
import { debitAccountOnConn, creditTreasuryWeiOnConn } from './wei-ops.js';
import { redeemCreditOnConn } from './credit-ops.js';
import { appendDueAssessed } from '../audit/append-due-assessed.js';
import { appendDuePaid } from '../audit/append-due-paid.js';
import { appendDueDelinquent } from '../audit/append-due-delinquent.js';

const sha256Hex = (s: string): string => createHash('sha256').update(s).digest('hex');

/** P-GOALPAY-02 — exact automatic payment preconditions checked under the due row lock. */
export type ExpectedDue = { civicDid: string; amount: string; lifetimeTick: () => number };

function matchesExpectedDue(row: RowDataPacket, amount: unknown, expected?: ExpectedDue): boolean {
    if (!expected) return true; // legacy/manual payment retains its existing contract
    const tick = expected.lifetimeTick();
    const deadline = Number(row.due_tick);
    return String(row.civic_did) === expected.civicDid && String(amount) === expected.amount
        && Number.isSafeInteger(tick) && tick >= 0 && Number.isSafeInteger(deadline) && tick <= deadline;
}

export class CivicDueStore {
    constructor(
        private readonly pool: Pool,
        private readonly audit?: AuditChain,
    ) {}

    async assess(p: { gridName: string; dueId: string; civicDid: string; period: string; amountWei: bigint; amountCredit: bigint; dueTick: number; currentTick: number }): Promise<void> {
        if (p.amountWei <= 0n || p.amountCredit <= 0n) throw new Error('invalid_amount');
        await this.pool.query(
            `INSERT INTO civic_dues
               (due_id, grid_name, civic_did, period, amount_wei, amount_credit, status, paid_in, due_tick, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, 'assessed', NULL, ?, ?, ?)`,
            [p.dueId, p.gridName, p.civicDid, p.period, p.amountWei.toString(), p.amountCredit.toString(), p.dueTick, p.currentTick, p.currentTick],
        );
        if (this.audit) {
            appendDueAssessed(this.audit, {
                amount_credit: p.amountCredit.toString(),
                amount_wei: p.amountWei.toString(),
                civic_did_hash: sha256Hex(p.civicDid),
                due_id: p.dueId,
                period: p.period,
                tick: p.currentTick,
            });
        }
    }

    async payWithWei(p: { gridName: string; dueId: string; currentTick: number; expected?: ExpectedDue }): Promise<void> {
        const conn = await this.pool.getConnection();
        let civicDid: string | undefined;
        try {
            await conn.beginTransaction();
            const [rows] = await conn.query<RowDataPacket[]>(
                `SELECT status, amount_wei, civic_did, due_tick FROM civic_dues WHERE due_id = ? AND grid_name = ? FOR UPDATE`,
                [p.dueId, p.gridName],
            );
            const row = rows[0];
            if (!row || row.status !== 'assessed' || !matchesExpectedDue(row, row.amount_wei, p.expected)) {
                await conn.rollback();
                throw new Error('due_not_payable');
            }
            civicDid = String(row.civic_did);
            await debitAccountOnConn(conn, { gridName: p.gridName, civicDid, amountWei: BigInt(row.amount_wei), currentTick: p.currentTick });
            await creditTreasuryWeiOnConn(conn, { gridName: p.gridName, amountWei: BigInt(row.amount_wei), currentTick: p.currentTick });
            await conn.query(
                `UPDATE civic_dues SET status = 'paid', paid_in = 'wei', updated_at = ? WHERE due_id = ?`,
                [p.currentTick, p.dueId],
            );
            // An account-lock wait may cross the lifetime deadline. Roll back the
            // complete transfer if the payment window closed while we held the due row.
            if (!matchesExpectedDue(row, row.amount_wei, p.expected)) throw new Error('due_not_payable');
            await conn.commit();
        } catch (err) {
            try { await conn.rollback(); } catch { /* ignore rollback error */ }
            throw err;
        } finally {
            conn.release();
        }
        if (this.audit && civicDid !== undefined) {
            appendDuePaid(this.audit, {
                civic_did_hash: sha256Hex(civicDid),
                due_id: p.dueId,
                paid_in: 'wei',
                tick: p.currentTick,
            });
        }
    }

    async payWithCredit(p: { gridName: string; dueId: string; currentTick: number; expected?: ExpectedDue }): Promise<void> {
        const conn = await this.pool.getConnection();
        let civicDid: string | undefined;
        try {
            await conn.beginTransaction();
            const [rows] = await conn.query<RowDataPacket[]>(
                `SELECT status, amount_credit, civic_did, due_tick FROM civic_dues WHERE due_id = ? AND grid_name = ? FOR UPDATE`,
                [p.dueId, p.gridName],
            );
            const row = rows[0];
            if (!row || row.status !== 'assessed' || !matchesExpectedDue(row, row.amount_credit, p.expected)) {
                await conn.rollback();
                throw new Error('due_not_payable');
            }
            civicDid = String(row.civic_did);
            await redeemCreditOnConn(conn, { gridName: p.gridName, civicDid, amount: BigInt(row.amount_credit), currentTick: p.currentTick });
            await conn.query(
                `UPDATE civic_dues SET status = 'paid', paid_in = 'labor', updated_at = ? WHERE due_id = ?`,
                [p.currentTick, p.dueId],
            );
            if (!matchesExpectedDue(row, row.amount_credit, p.expected)) throw new Error('due_not_payable');
            await conn.commit();
        } catch (err) {
            try { await conn.rollback(); } catch { /* ignore rollback error */ }
            throw err;
        } finally {
            conn.release();
        }
        if (this.audit && civicDid !== undefined) {
            appendDuePaid(this.audit, {
                civic_did_hash: sha256Hex(civicDid),
                due_id: p.dueId,
                paid_in: 'labor',
                tick: p.currentTick,
            });
        }
    }

    async markDelinquent(p: { gridName: string; dueId: string; currentTick: number }): Promise<void> {
        const conn = await this.pool.getConnection();
        let civicDid: string | undefined;
        try {
            await conn.beginTransaction();
            const [rows] = await conn.query<RowDataPacket[]>(
                `SELECT status, civic_did FROM civic_dues WHERE due_id = ? AND grid_name = ? FOR UPDATE`,
                [p.dueId, p.gridName],
            );
            const row = rows[0];
            if (!row || row.status !== 'assessed') {
                await conn.rollback();
                throw new Error('due_not_assessed');
            }
            civicDid = String(row.civic_did);
            await conn.query(
                `UPDATE civic_dues SET status = 'delinquent', updated_at = ? WHERE due_id = ?`,
                [p.currentTick, p.dueId],
            );
            await conn.commit();
        } catch (err) {
            try { await conn.rollback(); } catch { /* ignore rollback error */ }
            throw err;
        } finally {
            conn.release();
        }
        if (this.audit && civicDid !== undefined) {
            appendDueDelinquent(this.audit, {
                civic_did_hash: sha256Hex(civicDid),
                due_id: p.dueId,
                tick: p.currentTick,
            });
        }
    }

    /**
     * D-MONEY-10 — a member's standing: 'met', or 'denied'. It is never a debt.
     *
     * Only the NEWEST period that is settled either way counts: paid → met, missed
     * (delinquent) → denied. An open period decides nothing yet, and a member with no
     * settled period is in good standing. Older missed periods are history, not
     * something owed: meeting the period that is open now puts a newer 'paid' row on
     * top, and that alone restores every right.
     *
     * A member is denied only while there is an open period it can meet. If none has
     * been assessed yet, it is not denied: nobody is shut out with nothing to pay.
     */
    async standing(gridName: string, civicDid: string, conn?: PoolConnection): Promise<'met' | 'denied'> {
        const db = conn ?? this.pool;
        const [rows] = await db.query<RowDataPacket[]>(
            `SELECT status FROM civic_dues
             WHERE grid_name = ? AND civic_did = ? AND status IN ('paid', 'delinquent')
             ORDER BY due_tick DESC LIMIT 1${conn ? ' FOR UPDATE' : ''}`,
            [gridName, civicDid],
        );
        if (rows[0]?.status !== 'delinquent') return 'met';
        const [open] = await db.query<RowDataPacket[]>(
            `SELECT 1 AS open_due FROM civic_dues
             WHERE grid_name = ? AND civic_did = ? AND status = 'assessed' LIMIT 1${conn ? ' FOR UPDATE' : ''}`,
            [gridName, civicDid],
        );
        return open.length > 0 ? 'denied' : 'met';
    }
}
