/**
 * Phase 45 (IRS-01..04) — IRS treasury service layer.
 *
 * Owns reads + writes on the civic_treasury table (created by migration v35 in Phase 44).
 * Disbursement transactions are atomic (SELECT ... FOR UPDATE → debit treasury → credit recipient → commit).
 * Audit-history queries read directly from the persistent audit_trail MySQL table because
 * the in-memory AuditChain has no tick-range filter (RESEARCH.md Pattern 4).
 *
 * Pitfall 1 (Phase 44 carry-forward): config values must be read OUTSIDE transactions.
 * Pitfall 4 (this phase): audit history must enumerate event_type explicitly (not LIKE 'irs.%').
 *
 * NOTE: audit_trail has no dedicated simulation-tick column — created_at is a BIGINT
 * millisecond epoch (AuditChain stamps Date.now()). Every IRS audit event (irs.tax_collected,
 * irs.disbursement_authorized, irs.disbursement_executed) records its simulation tick as
 * top-level JSON integer `$.tick` in `payload`. getAuditHistory filters directly on
 * `CAST(JSON_EXTRACT(payload, '$.tick') AS UNSIGNED)` so tick-range queries are invariant
 * to wall-clock created_at (P-IRS-AUDIT-01).
 */
import type { Pool, RowDataPacket } from 'mysql2/promise';
import { creditAccountOnConn, debitTreasuryWeiOnConn } from '../economy/wei-ops.js';
import { normalizeGridConfigNumber } from '../util/grid-config-value.js';
import { CIVIC_DID_RE } from '../util/id-patterns.js';

const IRS_EVENT_TYPES = [
    'irs.tax_collected',
    'irs.disbursement_authorized',
    'irs.disbursement_executed',
] as const;

export interface TreasuryBalanceSnapshot {
    readonly balance_wei: string;
    readonly last_updated_tick: number;
    readonly current_rate_percent: number;
}

/**
 * Whether a Civic-DID is in force in this Grid: in its registry, active and not frozen. The one
 * test every treasury payee passes (POST /irs/disburse, curator pay — P-DISBURSE-02, -07).
 */
export async function isPayeeInForce(
    registry: { get(gridName: string, civicDid: string): Promise<{ status: string; frozen?: boolean } | null> },
    gridName: string,
    civicDid: string,
): Promise<boolean> {
    const citizen = await registry.get(gridName, civicDid);
    return !!citizen && citizen.status === 'active' && !citizen.frozen;
}

export class IrsStore {
    constructor(private readonly pool: Pool) {}

    /** Read the current treasury balance + rate. Cache-Control: max-age=10 is a route concern. */
    async getTreasuryBalance(gridName: string): Promise<TreasuryBalanceSnapshot> {
        // Read config OUTSIDE any transaction (Pitfall 1).
        const [balanceRows] = await this.pool.query<RowDataPacket[]>(
            `SELECT balance_wei, last_updated_tick FROM civic_treasury WHERE grid_name = ?`,
            [gridName],
        );
        const [rateRows] = await this.pool.query<RowDataPacket[]>(
            `SELECT config_value FROM grid_config WHERE grid_name = ? AND config_key = 'irs_fee_rate'`,
            [gridName],
        );
        const rate = normalizeGridConfigNumber(rateRows[0]?.config_value, 0.02, { min: 0, max: 1 });
        const current_rate_percent = Number((rate * 100).toFixed(6));
        return {
            balance_wei: String(balanceRows[0]?.balance_wei ?? 0),
            last_updated_tick: Number(balanceRows[0]?.last_updated_tick ?? 0),
            current_rate_percent,
        };
    }

    /**
     * Atomic Government-authorized disbursement: in ONE transaction the treasury pays
     * `amountWei` and the recipient's account receives it, so no wei is destroyed
     * (D-MONEY-01, P-DISBURSE-01..05). Before 2026-12-08 it took the wei and credited nobody.
     * Throws Error('insufficient_treasury_balance') if balance < amountWei (nothing moves),
     * Error('invalid_recipient') before any write if the recipient is not a Civic-DID.
     * Does NOT emit audit events — caller (route handler) emits authorized BEFORE this call and executed AFTER.
     */
    async disburse(params: {
        gridName: string;
        recipientCivicDid: string;
        amountWei: bigint;
        legislationRef: string;
        currentTick: number;
    }): Promise<{ newBalance: bigint }> {
        return this.disburseBatch({
            gridName: params.gridName,
            payments: [{ recipientCivicDid: params.recipientCivicDid, amountWei: params.amountWei }],
            currentTick: params.currentTick,
        });
    }

    /**
     * Several payments from the civic treasury in ONE transaction: the treasury pays their sum
     * once, then each recipient's account receives its amount, in order. Every payment is made
     * or none is (P-DISBURSE-06): a short treasury (Error('insufficient_treasury_balance')) or
     * any failure rolls the whole batch back. Error('invalid_amount') for no payments or an
     * amount below 1 wei, Error('invalid_recipient') for a recipient that is not a Civic-DID;
     * both before any write. Does NOT check the registry or emit audit events (the caller does).
     */
    async disburseBatch(params: {
        gridName: string;
        payments: ReadonlyArray<{ recipientCivicDid: string; amountWei: bigint }>;
        currentTick: number;
    }): Promise<{ newBalance: bigint }> {
        const { gridName, payments, currentTick } = params;
        if (payments.length === 0 || payments.some((p) => p.amountWei <= 0n)) throw new Error('invalid_amount');
        if (!payments.every((p) => CIVIC_DID_RE.test(p.recipientCivicDid))) throw new Error('invalid_recipient');
        const total = payments.reduce((sum, p) => sum + p.amountWei, 0n);
        const conn = await this.pool.getConnection();
        try {
            await conn.beginTransaction();
            let newBalance: bigint;
            try {
                newBalance = await debitTreasuryWeiOnConn(conn, { gridName, amountWei: total, currentTick });
            } catch (err) {
                if (err instanceof Error && err.message === 'insufficient_treasury_wei') throw new Error('insufficient_treasury_balance');
                throw err;
            }
            for (const p of payments) {
                await creditAccountOnConn(conn, { gridName, civicDid: p.recipientCivicDid, amountWei: p.amountWei, currentTick });
            }
            await conn.commit();
            return { newBalance };
        } catch (err) {
            try { await conn.rollback(); } catch { /* ignore rollback error */ }
            throw err;
        } finally {
            conn.release();
        }
    }

    /**
     * Query persistent audit_trail for IRS events in [fromTick, toTick].
     * Pitfall 4: enumerate the 3 IRS event types explicitly — never use LIKE 'irs.%'.
     * Capped at 500 rows per query (RESEARCH "Don't Hand-Roll" — bounded result set).
     */
    async getAuditHistory(params: {
        gridName: string;
        fromTick: number;
        toTick: number;
    }): Promise<RowDataPacket[]> {
        const [rows] = await this.pool.query<RowDataPacket[]>(
            `SELECT id, event_type, actor_did, payload, created_at
             FROM audit_trail
             WHERE grid_name = ?
               AND event_type IN (?, ?, ?)
               AND CAST(JSON_EXTRACT(payload, '$.tick') AS UNSIGNED) >= ?
               AND CAST(JSON_EXTRACT(payload, '$.tick') AS UNSIGNED) <= ?
             ORDER BY id ASC
             LIMIT 500`,
            [params.gridName, IRS_EVENT_TYPES[0], IRS_EVENT_TYPES[1], IRS_EVENT_TYPES[2], params.fromTick, params.toTick],
        );
        return rows;
    }
}
