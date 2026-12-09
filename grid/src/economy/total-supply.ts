/**
 * P-SUPPLY-01 — a Grid's total supply, read from its database. Read-only: it runs SELECTs only,
 * so it can be pointed at a production database to check the invariant there.
 *
 * Held (every place wei is stored):
 *   nous_accounts.balance_wei             every Nous account
 *   civic_treasury.balance_wei            the civic treasury
 *   type_b_treasury.bios_balance          every Type B treasury (the column name is old; the unit is wei)
 *   marketplace_escrow.amount_wei         every escrow still 'held' or 'frozen' (a dispute freezes it
 *                                         and nothing refunds it yet, so frozen wei is still held)
 *   labor_escrow.amount_wei               every escrow still 'funded'
 * Issued (the only two ways wei enters a Grid):
 *   account_endowments.amount_wei         every operator endowment (EndowmentStore.endow)
 *   procurement_notices.budget_wei        the founding grant: ProcurementStore.foundBase credits the
 *                                         treasury the total of the notices it posts under the
 *                                         founding law ref, in the same transaction
 * Not wei, so not counted: nous_registry.balance_wei (inert since migration 74),
 * civic_labor_credit (civic-labor credit), civic_credit_ledger (IOUs between Nous).
 *
 * `gap` = held − issued. It is 0 on a Grid whose every wei came through these flows. A database
 * older than migration 73 folded the legacy civic_treasury.balance_bios into balance_wei; wei that
 * came in that way, or through a path excluded in verification/PROPERTIES.md (P-SUPPLY-01), shows
 * up as a gap.
 */
import type { Pool, RowDataPacket } from 'mysql2/promise';
import { GENESIS_BASE } from '../civic/founding-law.js';

export interface TotalSupply {
    readonly held: {
        readonly accounts: bigint;
        readonly civicTreasury: bigint;
        readonly typeBTreasuries: bigint;
        readonly marketplaceEscrow: bigint;
        readonly laborEscrow: bigint;
        readonly total: bigint;
    };
    readonly issued: {
        readonly endowments: bigint;
        readonly foundingGrant: bigint;
        readonly total: bigint;
    };
    readonly gap: bigint;
}

async function sum(pool: Pool, sql: string, params: unknown[]): Promise<bigint> {
    const [rows] = await pool.query<RowDataPacket[]>(sql, params);
    return BigInt(String(rows[0]?.total ?? 0));
}

export async function readTotalSupply(pool: Pool, gridName: string, foundingLawRef: string = GENESIS_BASE.lawRef): Promise<TotalSupply> {
    const accounts = await sum(pool, `SELECT COALESCE(SUM(balance_wei), 0) AS total FROM nous_accounts WHERE grid_name = ?`, [gridName]);
    const civicTreasury = await sum(pool, `SELECT COALESCE(SUM(balance_wei), 0) AS total FROM civic_treasury WHERE grid_name = ?`, [gridName]);
    const typeBTreasuries = await sum(pool, `SELECT COALESCE(SUM(bios_balance), 0) AS total FROM type_b_treasury WHERE grid_name = ?`, [gridName]);
    const marketplaceEscrow = await sum(pool,
        `SELECT COALESCE(SUM(amount_wei), 0) AS total FROM marketplace_escrow WHERE grid_name = ? AND escrow_status IN ('held', 'frozen')`, [gridName]);
    const laborEscrow = await sum(pool, `SELECT COALESCE(SUM(amount_wei), 0) AS total FROM labor_escrow WHERE grid_name = ? AND status = 'funded'`, [gridName]);
    const endowments = await sum(pool, `SELECT COALESCE(SUM(amount_wei), 0) AS total FROM account_endowments WHERE grid_name = ?`, [gridName]);
    const foundingGrant = await sum(pool,
        `SELECT COALESCE(SUM(budget_wei), 0) AS total FROM procurement_notices WHERE grid_name = ? AND polis_authorization_ref = ?`, [gridName, foundingLawRef]);
    const heldTotal = accounts + civicTreasury + typeBTreasuries + marketplaceEscrow + laborEscrow;
    const issuedTotal = endowments + foundingGrant;
    return {
        held: { accounts, civicTreasury, typeBTreasuries, marketplaceEscrow, laborEscrow, total: heldTotal },
        issued: { endowments, foundingGrant, total: issuedTotal },
        gap: heldTotal - issuedTotal,
    };
}
