/**
 * Test helper — the accounts fake (accounts-pool.ts) plus an in-memory `type_b_treasury`
 * table, sharing one begin/rollback snapshot so a refused donation leaves both untouched.
 * It recognises only the SQL TypeBTreasuryStore issues on type_b_treasury.
 */
import type { PoolConnection } from 'mysql2/promise';
import { makeAccountsPool, type AccountsPool } from './accounts-pool.js';

export interface TypeBRow { bios_balance: bigint; status: 'active' | 'low_power' | 'dormant'; runway_months: number }

export interface TypeBTreasuryDb extends AccountsPool {
    seedTypeB(typeBDid: string, row: Partial<TypeBRow>, gridName?: string): void;
    typeBOf(typeBDid: string, gridName?: string): TypeBRow | undefined;
    /** Every wei the fake holds: all accounts + civic treasury + all Type B treasuries. */
    totalWei(): bigint;
}

const norm = (sql: string): string => sql.replace(/\s+/g, ' ').trim();

export async function makeTypeBTreasuryDb(): Promise<TypeBTreasuryDb> {
    const rows = new Map<string, TypeBRow>(); // `${grid} ${did}`
    const key = (g: string, d: string): string => `${g} ${d}`;
    const seeded = new Set<string>(); // account keys, for totalWei
    let snap: Map<string, TypeBRow> | null = null;

    const accts = makeAccountsPool({
        otherQuery: (sqlRaw, params) => {
            const s = norm(sqlRaw);
            if (/^SELECT bios_balance, status(, runway_months)? FROM type_b_treasury/i.test(s)) {
                const [g, d] = params as [string, string];
                const r = rows.get(key(g, d));
                return [r ? [{ bios_balance: r.bios_balance.toString(), status: r.status, runway_months: r.runway_months }] : [], {}];
            }
            if (/^UPDATE type_b_treasury SET bios_balance = bios_balance \+ \?, status = \?/i.test(s)) {
                const [amount, status, g, d] = params as [string, TypeBRow['status'], string, string];
                const r = rows.get(key(g, d));
                if (r) rows.set(key(g, d), { ...r, bios_balance: r.bios_balance + BigInt(amount), status });
                return [{ affectedRows: r ? 1 : 0 }, {}];
            }
            if (/^UPDATE type_b_treasury SET bios_balance = bios_balance - \?, status = \?/i.test(s)) {
                // payStipend: take the amount moved and set the new status.
                const [amount, status, g, d] = params as [string, TypeBRow['status'], string, string];
                const r = rows.get(key(g, d));
                if (r) rows.set(key(g, d), { ...r, bios_balance: r.bios_balance - BigInt(amount), status });
                return [{ affectedRows: r ? 1 : 0 }, {}];
            }
            if (/^UPDATE type_b_treasury SET bios_balance = \?, status = \?/i.test(s)) {
                // An absolute write (the shape the pre-2026-12-04 donate used): kept so a
                // regression test can show what such a write does to the total.
                const [balance, status, g, d] = params as [number | string, TypeBRow['status'], string, string];
                const r = rows.get(key(g, d));
                if (r) rows.set(key(g, d), { ...r, bios_balance: BigInt(balance), status });
                return [{ affectedRows: r ? 1 : 0 }, {}];
            }
            if (/^INSERT INTO type_b_treasury .* ON DUPLICATE KEY UPDATE bios_balance = bios_balance \+ VALUES\(bios_balance\)/i.test(s)) {
                // endow: create the row active, or add to it and make it active.
                const [g, d, amount, runway] = params as [string, string, string, number];
                const r = rows.get(key(g, d));
                rows.set(key(g, d), { bios_balance: (r?.bios_balance ?? 0n) + BigInt(amount), status: 'active', runway_months: runway });
                return [{ affectedRows: r ? 2 : 1 }, {}];
            }
            throw new Error(`type-b-treasury-db: unexpected SQL: ${s}`);
        },
    });

    const conn = (await accts.pool.getConnection()) as PoolConnection & Record<string, (...a: unknown[]) => Promise<void>>;
    const begin = conn.beginTransaction.bind(conn);
    const commit = conn.commit.bind(conn);
    const rollback = conn.rollback.bind(conn);
    conn.beginTransaction = async () => { snap = new Map([...rows].map(([k, v]) => [k, { ...v }])); await begin(); };
    conn.commit = async () => { snap = null; await commit(); };
    conn.rollback = async () => {
        if (snap) { rows.clear(); for (const [k, v] of snap) rows.set(k, v); }
        snap = null;
        await rollback();
    };

    return {
        ...accts,
        seedAccount(civicDid, wei, gridName = 'genesis') { seeded.add(civicDid); accts.seedAccount(civicDid, wei, gridName); },
        seedTypeB(typeBDid, row, gridName = 'genesis') {
            rows.set(key(gridName, typeBDid), { bios_balance: row.bios_balance ?? 0n, status: row.status ?? 'active', runway_months: row.runway_months ?? 12 });
        },
        typeBOf(typeBDid, gridName = 'genesis') { return rows.get(key(gridName, typeBDid)); },
        totalWei() {
            let t = accts.treasuryOf();
            for (const d of seeded) t += accts.balanceOf(d);
            for (const r of rows.values()) t += r.bios_balance;
            return t;
        },
    };
}
