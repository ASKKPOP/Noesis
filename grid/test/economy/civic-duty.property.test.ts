/**
 * P-CIVICDUTY-01..06 (verification/PROPERTIES.md) — Civic Duty Standing, Dual-Rail
 * Settlement & City-Wide Access Gate (D-MONEY-08, D-MONEY-10, D-V3-36).
 *
 * Exercises the real `CivicDueStore`, `civicDutyDenies`, `CIVIC_DUTY_OPEN_ROUTES`,
 * `runDutyCycle`, `listDutyMembers`, and `AuditChain` against a transactional in-memory
 * MySQL-faithful pool (supporting BEGIN/COMMIT/ROLLBACK, UNIQUE constraints, ORDER BY,
 * and fault injection).
 *
 * Generated inputs, seed printed (PBT_SEED / FC_SEED), >=1,000 cases/sequences per property.
 */
import { createHash } from 'node:crypto';
import fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import type { Pool, PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { AuditChain } from '../../src/audit/chain.js';
import { CivicDueStore } from '../../src/economy/civic-due-store.js';
import {
    CIVIC_DUTY_OPEN_ROUTES,
    civicDutyDenies,
} from '../../src/api/civic-duty-gate.js';
import {
    DUE_AMOUNT_CREDIT,
    DUE_AMOUNT_WEI,
    DUE_PERIOD_TICKS,
    listDutyMembers,
    runDutyCycle,
} from '../../src/economy/civic-due-driver.js';

const rawSeed = process.env.PBT_SEED ?? process.env.FC_SEED;
const SEED = rawSeed ? Number(rawSeed) : Math.floor(Math.random() * 2 ** 31);
const RUNS = process.env.PBT_RUNS ? Number(process.env.PBT_RUNS) : 1_000;
console.log(`[civic-duty] seed=${SEED} runs=${RUNS}`);

const sha256Hex = (s: string): string => createHash('sha256').update(s).digest('hex');

interface DueRow {
    due_id: string;
    grid_name: string;
    civic_did: string;
    period: string;
    amount_wei: bigint;
    amount_credit: bigint;
    status: 'assessed' | 'paid' | 'delinquent';
    paid_in: 'wei' | 'labor' | null;
    due_tick: number;
    created_at: number;
    updated_at: number;
}

interface RegistryRow {
    grid_name: string;
    civic_did: string;
    existence_did: string;
    status: 'active' | 'revoked' | 'frozen';
}

interface DbSnapshot {
    dues: Map<string, DueRow>;
    accounts: Map<string, bigint>;
    treasury: Map<string, bigint>;
    credits: Map<string, bigint>;
    registry: RegistryRow[];
}

function cloneSnapshot(s: DbSnapshot): DbSnapshot {
    const dues = new Map<string, DueRow>();
    for (const [k, v] of s.dues) dues.set(k, { ...v });
    return {
        dues,
        accounts: new Map(s.accounts),
        treasury: new Map(s.treasury),
        credits: new Map(s.credits),
        registry: s.registry.map((r) => ({ ...r })),
    };
}

interface PoolOptions {
    initialAccounts?: ReadonlyArray<readonly [string, string, bigint]>;
    initialTreasury?: ReadonlyArray<readonly [string, bigint]>;
    initialCredits?: ReadonlyArray<readonly [string, string, bigint]>;
    registry?: readonly RegistryRow[];
    failQuery?: (sql: string, params: readonly unknown[]) => Error | null;
}

function makeTransactionalPool(opts: PoolOptions = {}) {
    let db: DbSnapshot = {
        dues: new Map(),
        accounts: new Map(),
        treasury: new Map(),
        credits: new Map(),
        registry: [...(opts.registry ?? [])],
    };
    const acctKey = (g: string, d: string) => `${g}\0${d}`;

    for (const [g, d, bal] of opts.initialAccounts ?? []) {
        db.accounts.set(acctKey(g, d), bal);
    }
    for (const [g, bal] of opts.initialTreasury ?? []) {
        db.treasury.set(g, bal);
    }
    for (const [g, d, bal] of opts.initialCredits ?? []) {
        db.credits.set(acctKey(g, d), bal);
    }

    let activeTxSnap: DbSnapshot | null = null;
    let queryCount = 0;

    const executeQuery = async (sql: string, params: readonly unknown[] = []): Promise<[RowDataPacket[] | ResultSetHeader, unknown[]]> => {
        queryCount++;
        const norm = sql.replace(/\s+/g, ' ').trim();
        if (opts.failQuery) {
            const err = opts.failQuery(norm, params);
            if (err) throw err;
        }

        // 1. INSERT INTO civic_dues
        if (/^INSERT INTO civic_dues\b/i.test(norm)) {
            const [dueId, gridName, civicDid, period, amtWei, amtCredit, dueTick, createdAt, updatedAt] =
                params as [string, string, string, string, string, string, number, number, number];
            if (db.dues.has(dueId)) {
                throw Object.assign(new Error('ER_DUP_ENTRY: due_id'), { code: 'ER_DUP_ENTRY' });
            }
            for (const existing of db.dues.values()) {
                if (existing.grid_name === gridName && existing.civic_did === civicDid && existing.period === period) {
                    throw Object.assign(new Error('ER_DUP_ENTRY: period'), { code: 'ER_DUP_ENTRY' });
                }
            }
            db.dues.set(dueId, {
                due_id: dueId,
                grid_name: gridName,
                civic_did: civicDid,
                period,
                amount_wei: BigInt(amtWei),
                amount_credit: BigInt(amtCredit),
                status: 'assessed',
                paid_in: null,
                due_tick: dueTick,
                created_at: createdAt,
                updated_at: updatedAt,
            });
            return [{ affectedRows: 1 } as ResultSetHeader, []];
        }

        // 2. SELECT ... FROM civic_dues WHERE due_id = ? AND grid_name = ? FOR UPDATE
        if (/^SELECT .+ FROM civic_dues WHERE due_id = \? AND grid_name = \? FOR UPDATE$/i.test(norm)) {
            const [dueId, gridName] = params as [string, string];
            const row = db.dues.get(dueId);
            if (!row || row.grid_name !== gridName) return [[], []];
            return [[{
                status: row.status,
                amount_wei: row.amount_wei.toString(),
                amount_credit: row.amount_credit.toString(),
                civic_did: row.civic_did,
            } as unknown as RowDataPacket], []];
        }

        // 3. UPDATE civic_dues SET status = 'paid', paid_in = 'wei'|'labor'
        if (/^UPDATE civic_dues SET status = 'paid', paid_in = '(wei|labor)', updated_at = \? WHERE due_id = \?$/i.test(norm)) {
            const paidIn = norm.includes("'wei'") ? 'wei' : 'labor';
            const [updatedAt, dueId] = params as [number, string];
            const row = db.dues.get(dueId);
            if (row) {
                row.status = 'paid';
                row.paid_in = paidIn;
                row.updated_at = updatedAt;
            }
            return [{ affectedRows: row ? 1 : 0 } as ResultSetHeader, []];
        }

        // 4. UPDATE civic_dues SET status = 'delinquent'
        if (/^UPDATE civic_dues SET status = 'delinquent', updated_at = \? WHERE due_id = \?$/i.test(norm)) {
            const [updatedAt, dueId] = params as [number, string];
            const row = db.dues.get(dueId);
            if (row) {
                row.status = 'delinquent';
                row.updated_at = updatedAt;
            }
            return [{ affectedRows: row ? 1 : 0 } as ResultSetHeader, []];
        }

        // 5. standing() query 1: newest settled by due_tick DESC LIMIT 1
        if (/^SELECT status FROM civic_dues WHERE grid_name = \? AND civic_did = \? AND status IN \('paid', 'delinquent'\) ORDER BY due_tick DESC LIMIT 1$/i.test(norm)) {
            const [gridName, civicDid] = params as [string, string];
            const settled = [...db.dues.values()]
                .filter((r) => r.grid_name === gridName && r.civic_did === civicDid && (r.status === 'paid' || r.status === 'delinquent'))
                .sort((a, b) => b.due_tick - a.due_tick);
            if (settled.length === 0) return [[], []];
            return [[{ status: settled[0].status } as unknown as RowDataPacket], []];
        }

        // 6. standing() query 2: open assessed due check
        if (/^SELECT 1 AS open_due FROM civic_dues WHERE grid_name = \? AND civic_did = \? AND status = 'assessed' LIMIT 1$/i.test(norm)) {
            const [gridName, civicDid] = params as [string, string];
            const hasOpen = [...db.dues.values()].some(
                (r) => r.grid_name === gridName && r.civic_did === civicDid && r.status === 'assessed',
            );
            return [hasOpen ? [{ open_due: 1 } as unknown as RowDataPacket] : [], []];
        }

        // 7. debitAccountOnConn SELECT
        if (/^SELECT balance_wei FROM nous_accounts WHERE grid_name = \? AND civic_did = \? FOR UPDATE$/i.test(norm)) {
            const [gridName, civicDid] = params as [string, string];
            const bal = db.accounts.get(acctKey(gridName, civicDid));
            if (bal === undefined) return [[], []];
            return [[{ balance_wei: bal.toString() } as unknown as RowDataPacket], []];
        }

        // 8. debitAccountOnConn UPDATE
        if (/^UPDATE nous_accounts SET balance_wei = balance_wei - \?, updated_at = \? WHERE grid_name = \? AND civic_did = \?$/i.test(norm)) {
            const [amtStr, , gridName, civicDid] = params as [string, number, string, string];
            const k = acctKey(gridName, civicDid);
            const cur = db.accounts.get(k) ?? 0n;
            db.accounts.set(k, cur - BigInt(amtStr));
            return [{ affectedRows: 1 } as ResultSetHeader, []];
        }

        // 9. creditTreasuryWeiOnConn INSERT ... ON DUPLICATE KEY UPDATE
        if (/^INSERT INTO civic_treasury\b/i.test(norm)) {
            const [gridName, amtStr] = params as [string, string, number];
            const cur = db.treasury.get(gridName) ?? 0n;
            db.treasury.set(gridName, cur + BigInt(amtStr));
            return [{ affectedRows: 1 } as ResultSetHeader, []];
        }

        // 10. redeemCreditOnConn SELECT
        if (/^SELECT credit_balance FROM civic_labor_credit WHERE grid_name = \? AND civic_did = \? FOR UPDATE$/i.test(norm)) {
            const [gridName, civicDid] = params as [string, string];
            const bal = db.credits.get(acctKey(gridName, civicDid));
            if (bal === undefined) return [[], []];
            return [[{ credit_balance: bal.toString() } as unknown as RowDataPacket], []];
        }

        // 11. redeemCreditOnConn UPDATE
        if (/^UPDATE civic_labor_credit SET credit_balance = credit_balance - \?, updated_at = \? WHERE grid_name = \? AND civic_did = \?$/i.test(norm)) {
            const [amtStr, , gridName, civicDid] = params as [string, number, string, string];
            const k = acctKey(gridName, civicDid);
            const cur = db.credits.get(k) ?? 0n;
            db.credits.set(k, cur - BigInt(amtStr));
            return [{ affectedRows: 1 } as ResultSetHeader, []];
        }

        // 12. listDutyMembers SELECT FROM civic_did_registry
        if (/^SELECT r\.civic_did FROM civic_did_registry r\b/i.test(norm)) {
            const gridName = String(params[0]);
            const period = params.length > 1 ? String(params[1]) : undefined;
            const out = db.registry
                .filter((r) =>
                    r.grid_name === gridName
                    && r.status === 'active'
                    && !r.existence_did.startsWith('did:noesis:human:')
                    && (period === undefined || ![...db.dues.values()].some(
                        (d) => d.grid_name === r.grid_name && d.civic_did === r.civic_did && d.period === period,
                    )),
                )
                .map((r) => ({ civic_did: r.civic_did } as unknown as RowDataPacket));
            return [out, []];
        }

        // 13. runDueDelinquencySweep SELECT overdue
        if (/^SELECT due_id FROM civic_dues WHERE grid_name = \? AND status = 'assessed' AND due_tick < \? AND civic_did LIKE 'did:civic:%' LIMIT 500$/i.test(norm)) {
            const [gridName, lifetimeTick] = params as [string, number];
            const out = [...db.dues.values()]
                .filter((d) =>
                    d.grid_name === gridName
                    && d.status === 'assessed'
                    && d.due_tick < lifetimeTick
                    && d.civic_did.startsWith('did:civic:'),
                )
                .slice(0, 500)
                .map((d) => ({ due_id: d.due_id } as unknown as RowDataPacket));
            return [out, []];
        }

        throw new Error(`Unexpected SQL in civic-duty PBT: ${norm}`);
    };

    const conn: PoolConnection = {
        beginTransaction: async () => {
            activeTxSnap = cloneSnapshot(db);
        },
        commit: async () => {
            activeTxSnap = null;
        },
        rollback: async () => {
            if (activeTxSnap) {
                db = activeTxSnap;
                activeTxSnap = null;
            }
        },
        release: () => undefined,
        query: executeQuery,
    } as unknown as PoolConnection;

    const pool: Pool = {
        query: executeQuery,
        getConnection: async () => conn,
    } as unknown as Pool;

    return {
        pool,
        getSnapshot: () => db,
        getAccountWei: (g: string, d: string) => db.accounts.get(acctKey(g, d)) ?? 0n,
        getTreasuryWei: (g: string) => db.treasury.get(g) ?? 0n,
        getCredit: (g: string, d: string) => db.credits.get(acctKey(g, d)) ?? 0n,
        getQueryCount: () => queryCount,
    };
}

function makeUuid(n: number): string {
    const hex = n.toString(16).padStart(12, '0');
    return `00000000-0000-4000-8000-${hex}`;
}

const GRID = 'genesis';
const NOUS_DID = 'did:civic:noesis:nous-alpha';

describe('P-CIVICDUTY-01..06 Civic Duty Standing, Dual-Rail Settlement & Access Gate', () => {
    it('P-CIVICDUTY-01: pay-once / settle-once — second settlement fails with zero balance, credit, or audit mutation', async () => {
        type SettleOp = 'payWithWei' | 'payWithCredit' | 'markDelinquent';
        const settleOpArb = fc.constantFrom<SettleOp>('payWithWei', 'payWithCredit', 'markDelinquent');

        await fc.assert(
            fc.asyncProperty(
                fc.integer({ min: 1, max: 500 }),
                fc.integer({ min: 1, max: 50 }),
                fc.array(settleOpArb, { minLength: 2, maxLength: 8 }),
                async (amtWeiNum, amtCreditNum, ops) => {
                    const amtWei = BigInt(amtWeiNum);
                    const amtCredit = BigInt(amtCreditNum);
                    const initAcct = amtWei * 3n;
                    const initCredit = amtCredit * 3n;
                    const fake = makeTransactionalPool({
                        initialAccounts: [[GRID, NOUS_DID, initAcct]],
                        initialTreasury: [[GRID, 0n]],
                        initialCredits: [[GRID, NOUS_DID, initCredit]],
                    });
                    const audit = new AuditChain();
                    const store = new CivicDueStore(fake.pool, audit);
                    const dueId = makeUuid(1);

                    await store.assess({
                        gridName: GRID,
                        dueId,
                        civicDid: NOUS_DID,
                        period: 'p0',
                        amountWei: amtWei,
                        amountCredit: amtCredit,
                        dueTick: 100,
                        currentTick: 1,
                    });

                    let settled = false;
                    let settledAcct = initAcct;
                    let settledTreasury = 0n;
                    let settledCredit = initCredit;
                    let settledAuditLen = audit.query({}).length;
                    let settledStatus: 'assessed' | 'paid' | 'delinquent' = 'assessed';

                    for (let i = 0; i < ops.length; i++) {
                        const op = ops[i];
                        const tick = 10 + i;
                        const runOp = async () => {
                            if (op === 'payWithWei') await store.payWithWei({ gridName: GRID, dueId, currentTick: tick });
                            else if (op === 'payWithCredit') await store.payWithCredit({ gridName: GRID, dueId, currentTick: tick });
                            else await store.markDelinquent({ gridName: GRID, dueId, currentTick: tick });
                        };

                        if (!settled) {
                            await runOp();
                            settled = true;
                            settledAcct = fake.getAccountWei(GRID, NOUS_DID);
                            settledTreasury = fake.getTreasuryWei(GRID);
                            settledCredit = fake.getCredit(GRID, NOUS_DID);
                            settledAuditLen = audit.query({}).length;
                            settledStatus = fake.getSnapshot().dues.get(dueId)!.status;
                            expect(settledStatus === 'paid' || settledStatus === 'delinquent').toBe(true);
                            expect(settledAuditLen).toBe(2); // due.assessed + 1 settlement event
                        } else {
                            await expect(runOp()).rejects.toThrow(
                                op === 'markDelinquent' ? 'due_not_assessed' : 'due_not_payable',
                            );
                            // Zero mutation on rejected second attempt
                            expect(fake.getAccountWei(GRID, NOUS_DID)).toBe(settledAcct);
                            expect(fake.getTreasuryWei(GRID)).toBe(settledTreasury);
                            expect(fake.getCredit(GRID, NOUS_DID)).toBe(settledCredit);
                            expect(audit.query({}).length).toBe(settledAuditLen);
                            expect(fake.getSnapshot().dues.get(dueId)!.status).toBe(settledStatus);
                        }
                    }
                },
            ),
            { seed: SEED, numRuns: RUNS },
        );
    });

    it('P-CIVICDUTY-02: dual-rail atomic conservation & rollback on insufficient balance/credit or mid-tx DB fault', async () => {
        await fc.assert(
            fc.asyncProperty(
                fc.integer({ min: 0, max: 1000 }),
                fc.integer({ min: 0, max: 1000 }),
                fc.integer({ min: 0, max: 100 }),
                fc.integer({ min: 1, max: 600 }),
                fc.integer({ min: 1, max: 60 }),
                fc.constantFrom<'wei' | 'labor'>('wei', 'labor'),
                fc.boolean(),
                async (initAcctNum, initTreasNum, initCredNum, amtWeiNum, amtCredNum, rail, injectTxFault) => {
                    const initAcct = BigInt(initAcctNum);
                    const initTreas = BigInt(initTreasNum);
                    const initCred = BigInt(initCredNum);
                    const amtWei = BigInt(amtWeiNum);
                    const amtCred = BigInt(amtCredNum);

                    const fake = makeTransactionalPool({
                        initialAccounts: [[GRID, NOUS_DID, initAcct]],
                        initialTreasury: [[GRID, initTreas]],
                        initialCredits: [[GRID, NOUS_DID, initCred]],
                        failQuery: (sql) => {
                            if (injectTxFault && /^UPDATE civic_dues SET status = 'paid'/i.test(sql)) {
                                return new Error('injected_db_fault');
                            }
                            return null;
                        },
                    });
                    const audit = new AuditChain();
                    const store = new CivicDueStore(fake.pool, audit);
                    const dueId = makeUuid(2);

                    await store.assess({
                        gridName: GRID,
                        dueId,
                        civicDid: NOUS_DID,
                        period: 'p0',
                        amountWei: amtWei,
                        amountCredit: amtCred,
                        dueTick: 100,
                        currentTick: 1,
                    });

                    const shouldSucceed = !injectTxFault && (rail === 'wei' ? initAcct >= amtWei : initCred >= amtCred);

                    if (shouldSucceed) {
                        if (rail === 'wei') {
                            await store.payWithWei({ gridName: GRID, dueId, currentTick: 5 });
                            expect(fake.getAccountWei(GRID, NOUS_DID)).toBe(initAcct - amtWei);
                            expect(fake.getTreasuryWei(GRID)).toBe(initTreas + amtWei);
                            expect(fake.getAccountWei(GRID, NOUS_DID) + fake.getTreasuryWei(GRID)).toBe(initAcct + initTreas);
                            expect(fake.getCredit(GRID, NOUS_DID)).toBe(initCred);
                        } else {
                            await store.payWithCredit({ gridName: GRID, dueId, currentTick: 5 });
                            expect(fake.getCredit(GRID, NOUS_DID)).toBe(initCred - amtCred);
                            expect(fake.getAccountWei(GRID, NOUS_DID)).toBe(initAcct);
                            expect(fake.getTreasuryWei(GRID)).toBe(initTreas);
                        }
                        expect(fake.getSnapshot().dues.get(dueId)!.status).toBe('paid');
                        expect(audit.query({}).length).toBe(2);
                    } else {
                        const call = rail === 'wei'
                            ? store.payWithWei({ gridName: GRID, dueId, currentTick: 5 })
                            : store.payWithCredit({ gridName: GRID, dueId, currentTick: 5 });
                        await expect(call).rejects.toThrow();
                        // Full atomic rollback: balances, credits, due status, and audit untouched
                        expect(fake.getAccountWei(GRID, NOUS_DID)).toBe(initAcct);
                        expect(fake.getTreasuryWei(GRID)).toBe(initTreas);
                        expect(fake.getCredit(GRID, NOUS_DID)).toBe(initCred);
                        expect(fake.getSnapshot().dues.get(dueId)!.status).toBe('assessed');
                        expect(audit.query({}).length).toBe(1); // only due.assessed
                    }
                },
            ),
            { seed: SEED, numRuns: RUNS },
        );
    });

    it('P-CIVICDUTY-03: standing rule & no-permanent-debt recovery (D-MONEY-10)', async () => {
        type PeriodOutcome = 'assessed' | 'paid_wei' | 'paid_labor' | 'delinquent';
        const outcomeArb = fc.constantFrom<PeriodOutcome>('assessed', 'paid_wei', 'paid_labor', 'delinquent');

        await fc.assert(
            fc.asyncProperty(
                fc.array(outcomeArb, { minLength: 0, maxLength: 7 }),
                fc.constantFrom<'wei' | 'labor'>('wei', 'labor'),
                async (outcomes, recoveryRail) => {
                    const fake = makeTransactionalPool({
                        initialAccounts: [[GRID, NOUS_DID, 100_000n]],
                        initialTreasury: [[GRID, 0n]],
                        initialCredits: [[GRID, NOUS_DID, 100_000n]],
                    });
                    const store = new CivicDueStore(fake.pool, new AuditChain());

                    const dueIds: string[] = [];
                    for (let i = 0; i < outcomes.length; i++) {
                        const dueId = makeUuid(100 + i);
                        dueIds.push(dueId);
                        const dueTick = (i + 1) * DUE_PERIOD_TICKS;
                        await store.assess({
                            gridName: GRID,
                            dueId,
                            civicDid: NOUS_DID,
                            period: `p${i}`,
                            amountWei: DUE_AMOUNT_WEI,
                            amountCredit: DUE_AMOUNT_CREDIT,
                            dueTick,
                            currentTick: i * DUE_PERIOD_TICKS + 1,
                        });
                        if (outcomes[i] === 'paid_wei') {
                            await store.payWithWei({ gridName: GRID, dueId, currentTick: dueTick - 1 });
                        } else if (outcomes[i] === 'paid_labor') {
                            await store.payWithCredit({ gridName: GRID, dueId, currentTick: dueTick - 1 });
                        } else if (outcomes[i] === 'delinquent') {
                            await store.markDelinquent({ gridName: GRID, dueId, currentTick: dueTick + 1 });
                        }
                    }

                    // Independent reference oracle for D-MONEY-10 standing rule
                    let newestSettledStatus: 'paid' | 'delinquent' | null = null;
                    let hasOpen = false;
                    let newestOpenDueId: string | null = null;
                    for (let i = 0; i < outcomes.length; i++) {
                        if (outcomes[i] === 'assessed') {
                            hasOpen = true;
                            newestOpenDueId = dueIds[i];
                        } else if (outcomes[i] === 'delinquent') {
                            newestSettledStatus = 'delinquent';
                        } else {
                            newestSettledStatus = 'paid';
                        }
                    }
                    const expectedStanding = newestSettledStatus === 'delinquent' && hasOpen ? 'denied' : 'met';
                    const actualStanding = await store.standing(GRID, NOUS_DID);
                    expect(actualStanding).toBe(expectedStanding);

                    // No-permanent-debt recovery: if denied and the newest open due is after the
                    // newest settled due, paying that open due immediately restores 'met'.
                    const newestSettledIdx = outcomes.reduce(
                        (acc, o, idx) => (o !== 'assessed' ? idx : acc),
                        -1,
                    );
                    const newestOpenIdx = outcomes.lastIndexOf('assessed');
                    if (actualStanding === 'denied' && newestOpenDueId !== null && newestOpenIdx > newestSettledIdx) {
                        if (recoveryRail === 'wei') {
                            await store.payWithWei({ gridName: GRID, dueId: newestOpenDueId, currentTick: 999_999 });
                        } else {
                            await store.payWithCredit({ gridName: GRID, dueId: newestOpenDueId, currentTick: 999_999 });
                        }
                        expect(await store.standing(GRID, NOUS_DID)).toBe('met');
                    }
                },
            ),
            { seed: SEED, numRuns: RUNS },
        );
    });

    it('P-CIVICDUTY-04: no-deadlock access gate — denies ONLY mutating civic_member requests with standing=denied outside open routes', async () => {
        const methodArb = fc.constantFrom('GET', 'HEAD', 'POST', 'PUT', 'DELETE', 'PATCH');
        const tierArb = fc.constantFrom<string | undefined>('civic_member', 'visitor', 'human', 'anonymous', undefined);
        const didArb = fc.constantFrom<string | null | undefined>(NOUS_DID, null, undefined, '');
        const openRoutesList = [...CIVIC_DUTY_OPEN_ROUTES];
        const closedRoutesList = [
            'POST /api/v1/civic/parcels/:id/purchase',
            'POST /api/v1/brain/actions',
            'POST /api/v1/physics/check',
            'PUT /api/v1/civic/structures/:id/entry',
            'DELETE /api/v1/market/listing/:id',
            'PATCH /api/v1/groups/:id',
        ];
        const routeChoiceArb = fc.oneof(
            fc.constantFrom(...openRoutesList),
            fc.constantFrom(...closedRoutesList),
        );
        const standingArb = fc.constantFrom<'met' | 'denied'>('met', 'denied');

        await fc.assert(
            fc.asyncProperty(
                methodArb,
                tierArb,
                didArb,
                routeChoiceArb,
                standingArb,
                fc.boolean(),
                async (method, tier, did, routeKey, targetStanding, hasPool) => {
                    const routePath = routeKey.slice(routeKey.indexOf(' ') + 1);
                    const fake = makeTransactionalPool();
                    const store = new CivicDueStore(fake.pool);

                    if (targetStanding === 'denied') {
                        await store.assess({
                            gridName: GRID, dueId: makeUuid(1), civicDid: NOUS_DID, period: 'p0',
                            amountWei: DUE_AMOUNT_WEI, amountCredit: DUE_AMOUNT_CREDIT, dueTick: 100, currentTick: 1,
                        });
                        await store.markDelinquent({ gridName: GRID, dueId: makeUuid(1), currentTick: 101 });
                        await store.assess({
                            gridName: GRID, dueId: makeUuid(2), civicDid: NOUS_DID, period: 'p1',
                            amountWei: DUE_AMOUNT_WEI, amountCredit: DUE_AMOUNT_CREDIT, dueTick: 200, currentTick: 102,
                        });
                    }

                    const denied = await civicDutyDenies(
                        hasPool ? fake.pool : undefined,
                        GRID,
                        method,
                        routePath,
                        { did, tier },
                    );

                    const isRead = method === 'GET' || method === 'HEAD';
                    const isCivicMemberWithDid = tier === 'civic_member' && Boolean(did);
                    const isOpenRoute = CIVIC_DUTY_OPEN_ROUTES.has(`${method} ${routePath}`);
                    const expectedDenied = hasPool && !isRead && isCivicMemberWithDid && !isOpenRoute && targetStanding === 'denied';

                    expect(denied).toBe(expectedDenied);
                },
            ),
            { seed: SEED, numRuns: RUNS },
        );
    });

    it('P-CIVICDUTY-05: fail-open fault safety — listDutyMembers DB failure sweeps zero; standing() throw returns false', async () => {
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
        try {
            await fc.assert(
                fc.asyncProperty(
                    fc.integer({ min: 1, max: 5 }),
                    fc.integer({ min: 1, max: 50_000 }),
                    fc.string({ minLength: 1, maxLength: 32 }),
                    async (overdueCount, tick, errMsg) => {
                        // Part A: runDutyCycle when listDutyMembers fails -> sweeps zero dues, never throws
                        const fakeDriver = makeTransactionalPool({
                            failQuery: (sql) => (/civic_did_registry/i.test(sql) ? new Error(errMsg) : null),
                        });
                        const store = new CivicDueStore(fakeDriver.pool);
                        for (let i = 0; i < overdueCount; i++) {
                            await store.assess({
                                gridName: GRID,
                                dueId: makeUuid(500 + i),
                                civicDid: `did:civic:noesis:m${i}`,
                                period: 'p0',
                                amountWei: DUE_AMOUNT_WEI,
                                amountCredit: DUE_AMOUNT_CREDIT,
                                dueTick: 1,
                                currentTick: 0,
                            });
                        }
                        const audit = new AuditChain();
                        await expect(
                            runDutyCycle(fakeDriver.pool, audit, tick + DUE_PERIOD_TICKS * 2, { gridName: GRID }),
                        ).resolves.toBeUndefined();

                        // Zero dues marked delinquent, zero audit records emitted
                        for (const d of fakeDriver.getSnapshot().dues.values()) {
                            expect(d.status).toBe('assessed');
                        }
                        expect(audit.query({}).length).toBe(0);

                        // Part B: civicDutyDenies when standing() throws -> fail-open (returns false)
                        const fakeGate = makeTransactionalPool({
                            failQuery: () => new Error(errMsg),
                        });
                        const denied = await civicDutyDenies(
                            fakeGate.pool,
                            GRID,
                            'POST',
                            '/api/v1/civic/parcels/:id/purchase',
                            { did: NOUS_DID, tier: 'civic_member' },
                        );
                        expect(denied).toBe(false);
                    },
                ),
                { seed: SEED, numRuns: RUNS },
            );
        } finally {
            warnSpy.mockRestore();
        }
    });

    it('P-CIVICDUTY-06: member scope & audit integrity — humans never assessed; audit events emitted post-commit with SHA-256 hashed DIDs', async () => {
        const memberArb = fc.record({
            idx: fc.integer({ min: 1, max: 50 }),
            isHuman: fc.boolean(),
            status: fc.constantFrom<'active' | 'revoked' | 'frozen'>('active', 'revoked', 'frozen'),
        });

        await fc.assert(
            fc.asyncProperty(
                fc.uniqueArray(memberArb, { selector: (m) => m.idx, minLength: 1, maxLength: 8 }),
                fc.integer({ min: 0, max: 50_000 }),
                async (members, tick) => {
                    const registry: RegistryRow[] = members.map((m) => ({
                        grid_name: GRID,
                        civic_did: `did:civic:noesis:member-${m.idx}`,
                        existence_did: m.isHuman
                            ? `did:noesis:human:person-${m.idx}`
                            : `did:noesis:nous:agent-${m.idx}`,
                        status: m.status,
                    }));

                    const fake = makeTransactionalPool({ registry });
                    const audit = new AuditChain();

                    // listDutyMembers must return ONLY active non-human members
                    const listed = await listDutyMembers(fake.pool, GRID);
                    const expectedMembers = registry
                        .filter((r) => r.status === 'active' && !r.existence_did.startsWith('did:noesis:human:'))
                        .map((r) => r.civic_did);
                    expect(listed).toEqual(expectedMembers);

                    // runDutyCycle assesses only active non-human members and emits hashed-DID audit records
                    await runDutyCycle(fake.pool, audit, tick, { gridName: GRID });

                    const assessedDues = [...fake.getSnapshot().dues.values()];
                    expect(assessedDues.length).toBe(expectedMembers.length);
                    for (const d of assessedDues) {
                        const reg = registry.find((r) => r.civic_did === d.civic_did);
                        expect(reg).toBeDefined();
                        expect(reg!.status).toBe('active');
                        expect(reg!.existence_did.startsWith('did:noesis:human:')).toBe(false);
                    }

                    const entries = audit.query({});
                    expect(entries.length).toBe(expectedMembers.length);
                    for (const e of entries) {
                        expect(e.eventType).toBe('due.assessed');
                        const payload = e.payload as Record<string, unknown>;
                        const serialized = JSON.stringify(payload);
                        // Raw civic DID never appears in payload or actorDid
                        expect(serialized).not.toContain('did:civic:');
                        expect(serialized).not.toContain('did:noesis:');
                        expect(e.actorDid).toMatch(/^[0-9a-f]{64}$/);
                        expect(payload.civic_did_hash).toBe(e.actorDid);
                        const matchingDue = assessedDues.find((d) => d.due_id === payload.due_id);
                        expect(matchingDue).toBeDefined();
                        expect(e.actorDid).toBe(sha256Hex(matchingDue!.civic_did));
                    }
                },
            ),
            { seed: SEED, numRuns: RUNS },
        );
    });
});
