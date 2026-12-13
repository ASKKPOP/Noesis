/**
 * Phase 45b Treasury Operations (Plan 1) — per-Type-B Bios treasury lifecycle.
 *
 * INVARIANT (D-V3-25 / PHILOSOPHY §9): treasury exhaustion → DORMANCY, never bios.death.
 * This store NEVER emits bios.death; the no-bios-death CI gate enforces it.
 */
import { createHash } from 'node:crypto';
import type { Pool, RowDataPacket } from 'mysql2/promise';
import type { AuditChain } from '../audit/chain.js';
import { appendTreasuryEndowmentGranted } from '../audit/append-treasury-endowment-granted.js';
import { appendTreasuryDormancyEntered } from '../audit/append-treasury-dormancy-entered.js';
import { appendTreasuryRevived } from '../audit/append-treasury-revived.js';
import { appendTreasuryStipendPaid } from '../audit/append-treasury-stipend-paid.js';
import { appendTreasuryLowPowerEntered } from '../audit/append-treasury-low-power-entered.js';
import { ENDOWMENT_RUNWAY_MONTHS, splitTypeBEarning } from './types.js';
import { planDonation, type TreasuryStatus } from './donation.js';
import { planEndowment } from './endowment.js';
import { planStipend } from './stipend.js';
import { creditTreasuryWeiOnConn, debitAccountOnConn, debitTreasuryWeiOnConn } from '../economy/wei-ops.js';
import { HUMAN_DID_RE } from '../util/id-patterns.js';

const sha256Hex = (s: string): string => createHash('sha256').update(s).digest('hex');

export interface TypeBTreasuryRow { bios_balance: number; status: string; runway_months: number; }

export class TypeBTreasuryStore {
    constructor(private readonly pool: Pool, private readonly audit: AuditChain) {}

    /** The Polis endows a Type B Nous out of the civic treasury (D-MONEY-01: no internal mint).
     *  One transaction: lock the Type B's treasury row (it may not exist yet), lock the civic
     *  treasury, debit it, then create or credit the Type B row (status active). Throws
     *  'insufficient_treasury_wei' when the civic treasury cannot cover the amount, and then
     *  nothing changes. treasury.endowment_granted is emitted only after the commit.
     *  P-ENDOW-01..04. */
    async endow(p: { gridName: string; typeBDid: string; amountWei: bigint; runwayMonths?: number; tick: number }): Promise<{ balance: bigint; treasuryBalance: bigint }> {
        if (p.amountWei <= 0n || p.amountWei > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('invalid_amount');
        if (HUMAN_DID_RE.test(p.typeBDid)) throw new Error('invalid_type_b_did');
        const runway = p.runwayMonths ?? ENDOWMENT_RUNWAY_MONTHS;
        if (!Number.isSafeInteger(runway) || runway < 1 || runway > 1200) throw new Error('invalid_runway_months');
        if (!Number.isInteger(p.tick) || p.tick < 0) throw new Error('invalid_tick');
        const conn = await this.pool.getConnection();
        let result: { balance: bigint; treasuryBalance: bigint };
        try {
            await conn.beginTransaction();
            const [tRows] = await conn.query<RowDataPacket[]>(
                `SELECT bios_balance, status FROM type_b_treasury WHERE grid_name = ? AND type_b_did = ? FOR UPDATE`,
                [p.gridName, p.typeBDid],
            );
            const [cRows] = await conn.query<RowDataPacket[]>(
                `SELECT balance_wei FROM civic_treasury WHERE grid_name = ? FOR UPDATE`,
                [p.gridName],
            );
            const plan = planEndowment({
                civicBalance: BigInt(String(cRows[0]?.balance_wei ?? 0)),
                typeBBalance: BigInt(String(tRows[0]?.bios_balance ?? 0)),
                amount: p.amountWei,
            });
            if (!plan.ok) throw new Error(plan.reason);
            await debitTreasuryWeiOnConn(conn, { gridName: p.gridName, amountWei: p.amountWei, currentTick: p.tick });
            await conn.query(
                `INSERT INTO type_b_treasury (grid_name, type_b_did, bios_balance, runway_months, status, endowed_tick)
                 VALUES (?, ?, ?, ?, 'active', ?)
                 ON DUPLICATE KEY UPDATE bios_balance = bios_balance + VALUES(bios_balance),
                   runway_months = VALUES(runway_months), status = 'active'`,
                [p.gridName, p.typeBDid, p.amountWei.toString(), runway, p.tick],
            );
            await conn.commit();
            result = { balance: plan.typeBAfter, treasuryBalance: plan.civicAfter };
        } catch (err) {
            try { await conn.rollback(); } catch { /* ignore rollback error */ }
            throw err;
        } finally {
            conn.release();
        }
        appendTreasuryEndowmentGranted(this.audit, { endowment_amount: Number(p.amountWei), runway_months: runway, tick: p.tick, type_b_did_hash: sha256Hex(p.typeBDid) });
        return result;
    }

    async get(gridName: string, typeBDid: string): Promise<TypeBTreasuryRow | null> {
        const [rows] = await this.pool.query<(TypeBTreasuryRow & RowDataPacket)[]>(
            `SELECT bios_balance, status, runway_months FROM type_b_treasury WHERE grid_name = ? AND type_b_did = ? LIMIT 1`,
            [gridName, typeBDid],
        );
        return rows[0] ?? null;
    }

    /** Treasury hit zero → dormancy. Brain stops, identity preserved indefinitely. */
    async enterDormancy(p: { gridName: string; typeBDid: string; tick: number }): Promise<void> {
        await this.pool.query(`UPDATE type_b_treasury SET status = 'dormant' WHERE grid_name = ? AND type_b_did = ?`, [p.gridName, p.typeBDid]);
        appendTreasuryDormancyEntered(this.audit, { tick: p.tick, type_b_did_hash: sha256Hex(p.typeBDid) });
    }

    /** Donate the donor's own wei to a Type B treasury (D-MONEY-01: no internal mint).
     *  One transaction: lock the treasury row, lock and debit the donor's account, credit the
     *  treasury. If it was dormant and now reaches the revival threshold, the Nous is revived
     *  (status active + treasury.revived, emitted only after the commit). Returns null when the
     *  Type B has no treasury; throws 'insufficient_balance' when the donor cannot cover the
     *  amount, and then nothing changes. P-DONATE-01..04. */
    async donate(p: { gridName: string; donorDid: string; typeBDid: string; amountWei: bigint; tick: number }): Promise<{ balance: bigint; revived: boolean; donorBalance: bigint } | null> {
        if (p.amountWei <= 0n) throw new Error('invalid_amount');
        const conn = await this.pool.getConnection();
        try {
            await conn.beginTransaction();
            const [tRows] = await conn.query<RowDataPacket[]>(
                `SELECT bios_balance, status FROM type_b_treasury WHERE grid_name = ? AND type_b_did = ? FOR UPDATE`,
                [p.gridName, p.typeBDid],
            );
            if (tRows.length === 0) {
                await conn.rollback();
                return null;
            }
            const [aRows] = await conn.query<RowDataPacket[]>(
                `SELECT balance_wei FROM nous_accounts WHERE grid_name = ? AND civic_did = ? FOR UPDATE`,
                [p.gridName, p.donorDid],
            );
            const plan = planDonation({
                donorBalance: BigInt(String(aRows[0]?.balance_wei ?? 0)),
                treasuryBalance: BigInt(String(tRows[0]!.bios_balance)),
                status: tRows[0]!.status as TreasuryStatus,
                amount: p.amountWei,
            });
            if (!plan.ok) throw new Error(plan.reason);
            const donorBalance = await debitAccountOnConn(conn, { gridName: p.gridName, civicDid: p.donorDid, amountWei: p.amountWei, currentTick: p.tick });
            await conn.query(
                `UPDATE type_b_treasury SET bios_balance = bios_balance + ?, status = ? WHERE grid_name = ? AND type_b_did = ?`,
                [p.amountWei.toString(), plan.status, p.gridName, p.typeBDid],
            );
            await conn.commit();
            if (plan.revived) appendTreasuryRevived(this.audit, { tick: p.tick, type_b_did_hash: sha256Hex(p.typeBDid) });
            return { balance: plan.treasuryAfter, revived: plan.revived, donorBalance };
        } catch (err) {
            try { await conn.rollback(); } catch { /* ignore rollback error */ }
            throw err;
        } finally {
            conn.release();
        }
    }

    /** Pay the daily infrastructure (compute) stipend from a Type B treasury to the Grid's civic
     *  treasury (D-MONEY-01: no wei destroyed; operator decision 2026-12-04, D-MONEY-13). One
     *  transaction: lock the Type B row, take the stipend (or the whole balance when it holds
     *  less), credit the civic treasury with exactly that. Left at 0 → dormancy; runway below the
     *  low-power threshold → low-power mode. NEVER bios.death (D-V3-25). treasury.stipend_paid
     *  (with the wei actually moved) and any transition are emitted after the commit.
     *  Returns null when the Type B has no treasury. P-STIPEND-01..04. */
    async payStipend(p: { gridName: string; typeBDid: string; stipendWei: bigint; tick: number }): Promise<{ balance: bigint; status: TreasuryStatus; paid: bigint } | null> {
        if (p.stipendWei <= 0n) throw new Error('invalid_amount');
        const conn = await this.pool.getConnection();
        let plan;
        try {
            await conn.beginTransaction();
            const [tRows] = await conn.query<RowDataPacket[]>(
                `SELECT bios_balance, status FROM type_b_treasury WHERE grid_name = ? AND type_b_did = ? FOR UPDATE`,
                [p.gridName, p.typeBDid],
            );
            if (tRows.length === 0) {
                await conn.rollback();
                return null;
            }
            plan = planStipend({
                typeBBalance: BigInt(String(tRows[0]!.bios_balance)),
                status: tRows[0]!.status as TreasuryStatus,
                stipend: p.stipendWei,
            });
            await conn.query(
                `UPDATE type_b_treasury SET bios_balance = bios_balance - ?, status = ? WHERE grid_name = ? AND type_b_did = ?`,
                [plan.moved.toString(), plan.status, p.gridName, p.typeBDid],
            );
            if (plan.moved > 0n) await creditTreasuryWeiOnConn(conn, { gridName: p.gridName, amountWei: plan.moved, currentTick: p.tick });
            await conn.commit();
        } catch (err) {
            try { await conn.rollback(); } catch { /* ignore rollback error */ }
            throw err;
        } finally {
            conn.release();
        }
        const hash = sha256Hex(p.typeBDid);
        appendTreasuryStipendPaid(this.audit, { stipend_amount: Number(plan.moved), tick: p.tick, type_b_did_hash: hash });
        if (plan.dormant) appendTreasuryDormancyEntered(this.audit, { tick: p.tick, type_b_did_hash: hash });
        if (plan.enteredLowPower) appendTreasuryLowPowerEntered(this.audit, { tick: p.tick, type_b_did_hash: hash });
        return { balance: plan.typeBAfter, status: plan.status, paid: plan.moved };
    }

    /** A Nous pays a Type B for its work (D-V3-25 layer 2): 70% of the gross to the Type B's
     *  treasury, the 30% IRS cut to the civic treasury (D-MONEY-01: no internal mint). One
     *  transaction: lock the Type B row, debit the payer the whole gross, credit both shares (a
     *  share of 0 is skipped). Returns null when the Type B has no treasury; throws
     *  'insufficient_balance' when the payer cannot cover the gross, and then nothing changes. */
    async applyTypeBEarning(p: { gridName: string; payerDid: string; typeBDid: string; grossWei: bigint; tick: number }): Promise<{ typeBShare: bigint; irsShare: bigint } | null> {
        if (p.grossWei <= 0n) throw new Error('invalid_amount');
        const { typeBShare, irsShare } = splitTypeBEarning(p.grossWei);
        const conn = await this.pool.getConnection();
        try {
            await conn.beginTransaction();
            const [tRows] = await conn.query<RowDataPacket[]>(
                `SELECT bios_balance FROM type_b_treasury WHERE grid_name = ? AND type_b_did = ? FOR UPDATE`,
                [p.gridName, p.typeBDid],
            );
            if (tRows.length === 0) {
                await conn.rollback();
                return null;
            }
            await debitAccountOnConn(conn, { gridName: p.gridName, civicDid: p.payerDid, amountWei: p.grossWei, currentTick: p.tick });
            if (typeBShare > 0n) {
                await conn.query(
                    `UPDATE type_b_treasury SET bios_balance = bios_balance + ? WHERE grid_name = ? AND type_b_did = ?`,
                    [typeBShare.toString(), p.gridName, p.typeBDid],
                );
            }
            if (irsShare > 0n) await creditTreasuryWeiOnConn(conn, { gridName: p.gridName, amountWei: irsShare, currentTick: p.tick });
            await conn.commit();
            return { typeBShare, irsShare };
        } catch (err) {
            try { await conn.rollback(); } catch { /* ignore rollback error */ }
            throw err;
        } finally {
            conn.release();
        }
    }
}
