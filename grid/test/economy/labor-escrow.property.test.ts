/**
 * P-LABORESCROW-01..04 (verification/PROPERTIES.md) — LaborEscrowStore conservation,
 * treasury reclaim routing, 0-wei unpaid escrow reclaim, and single-settlement invariants.
 *
 * Exercises the real `LaborEscrowStore` (`fund`, `release`, `reclaim`) and real `wei-ops`
 * against a transactional in-memory MySQL pool implementing `nous_accounts`,
 * `civic_treasury`, and `labor_escrow` with snapshot rollback.
 *
 * Generated inputs, seed printed (PBT_SEED / FC_SEED), >=1,000 cases/sequences per property
 * across 10 seeds (Class A, correctness-critical — money/treasury conservation).
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { Pool, PoolConnection, RowDataPacket } from 'mysql2/promise';
import { LaborEscrowStore, TREASURY_CIVIC_DID } from '../../src/economy/labor-escrow-store.js';
import { debitTreasuryWeiOnConn } from '../../src/economy/wei-ops.js';

const rawSeed = process.env.PBT_SEED ?? process.env.FC_SEED;
const SEED = rawSeed ? Number(rawSeed) : Math.floor(Math.random() * 2 ** 31);
const RUNS = process.env.PBT_RUNS ? Number(process.env.PBT_RUNS) : 1_000;
console.log(`[labor-escrow] seed=${SEED} runs=${RUNS}`);

interface EscrowRow {
    escrow_id: string;
    grid_name: string;
    payer_did: string;
    worker_did: string;
    amount_wei: string;
    fee_wei: string;
    ref: string;
    status: 'funded' | 'released' | 'reclaimed';
    attestation_ref: string | null;
    created_at: number;
    updated_at: number;
}

interface Snapshot {
    accounts: Map<string, bigint>;
    treasury: Map<string, bigint>;
    escrows: Map<string, EscrowRow>;
}

/**
 * Transactional in-memory MySQL pool for `nous_accounts`, `civic_treasury`, and `labor_escrow`.
 * Enforces exact SQL semantics of `wei-ops.ts`, `LaborEscrowStore`, and `ProcurementStore`
 * escrow inserts, with full BEGIN / COMMIT / ROLLBACK snapshot isolation.
 */
function makeTransactionalEscrowPool(initialAccounts: Record<string, bigint>, initialTreasury: bigint, gridName = 'genesis') {
    let accounts = new Map<string, bigint>();
    for (const [did, bal] of Object.entries(initialAccounts)) {
        accounts.set(`${gridName}\0${did}`, bal);
    }
    let treasury = new Map<string, bigint>([[gridName, initialTreasury]]);
    let escrows = new Map<string, EscrowRow>();
    let snap: Snapshot | null = null;
    let inTx = false;
    const sqlLog: string[] = [];

    const cloneEscrows = (src: Map<string, EscrowRow>): Map<string, EscrowRow> => {
        const out = new Map<string, EscrowRow>();
        for (const [k, v] of src) out.set(k, { ...v });
        return out;
    };

    const runQuery = async (sql: string, params: readonly unknown[] = []): Promise<[RowDataPacket[] | Record<string, unknown>, unknown]> => {
        const norm = sql.replace(/\s+/g, ' ').trim();
        sqlLog.push(norm);

        // ── nous_accounts ────────────────────────────────────────────────────────
        if (/^SELECT balance_wei FROM nous_accounts WHERE grid_name = \? AND civic_did = \?/i.test(norm)) {
            const g = String(params[0]);
            const did = String(params[1]);
            const bal = accounts.get(`${g}\0${did}`);
            return [bal === undefined ? [] : [{ balance_wei: bal.toString() } as RowDataPacket], []];
        }
        if (/^UPDATE nous_accounts SET balance_wei = balance_wei - \?/i.test(norm)) {
            const amt = BigInt(String(params[0]));
            const g = String(params[2]);
            const did = String(params[3]);
            const k = `${g}\0${did}`;
            const cur = accounts.get(k) ?? 0n;
            accounts.set(k, cur - amt);
            return [{ affectedRows: 1 }, []];
        }
        if (/^INSERT INTO nous_accounts\b/i.test(norm)) {
            const g = String(params[0]);
            const did = String(params[1]);
            const amt = BigInt(String(params[2]));
            const k = `${g}\0${did}`;
            accounts.set(k, (accounts.get(k) ?? 0n) + amt);
            return [{ affectedRows: 1 }, []];
        }

        // ── civic_treasury ───────────────────────────────────────────────────────
        if (/^SELECT balance_wei FROM civic_treasury WHERE grid_name = \?/i.test(norm)) {
            const g = String(params[0]);
            const bal = treasury.get(g);
            return [bal === undefined ? [] : [{ balance_wei: bal.toString() } as RowDataPacket], []];
        }
        if (/^UPDATE civic_treasury SET balance_wei = balance_wei - \?/i.test(norm)) {
            const amt = BigInt(String(params[0]));
            const g = String(params[2]);
            const cur = treasury.get(g) ?? 0n;
            treasury.set(g, cur - amt);
            return [{ affectedRows: 1 }, []];
        }
        if (/^INSERT INTO civic_treasury\b/i.test(norm)) {
            const g = String(params[0]);
            const amt = BigInt(String(params[1]));
            treasury.set(g, (treasury.get(g) ?? 0n) + amt);
            return [{ affectedRows: 1 }, []];
        }

        // ── labor_escrow ─────────────────────────────────────────────────────────
        if (/^INSERT INTO labor_escrow\b/i.test(norm)) {
            const escrowId = String(params[0]);
            if (escrows.has(escrowId)) throw new Error('duplicate_escrow_id');
            escrows.set(escrowId, {
                escrow_id: escrowId,
                grid_name: String(params[1]),
                payer_did: String(params[2]),
                worker_did: String(params[3]),
                amount_wei: String(params[4]),
                fee_wei: String(params[5]),
                ref: String(params[6]),
                status: 'funded',
                attestation_ref: null,
                created_at: Number(params[7]),
                updated_at: Number(params[8]),
            });
            return [{ affectedRows: 1 }, []];
        }
        if (/^SELECT status, amount_wei, fee_wei, worker_did FROM labor_escrow WHERE escrow_id = \? AND grid_name = \?/i.test(norm)) {
            const row = escrows.get(String(params[0]));
            if (!row || row.grid_name !== String(params[1])) return [[], []];
            return [[{
                status: row.status,
                amount_wei: row.amount_wei,
                fee_wei: row.fee_wei,
                worker_did: row.worker_did,
            } as RowDataPacket], []];
        }
        if (/^SELECT status, amount_wei, payer_did FROM labor_escrow WHERE escrow_id = \? AND grid_name = \?/i.test(norm)) {
            const row = escrows.get(String(params[0]));
            if (!row || row.grid_name !== String(params[1])) return [[], []];
            return [[{
                status: row.status,
                amount_wei: row.amount_wei,
                payer_did: row.payer_did,
            } as RowDataPacket], []];
        }
        if (/^UPDATE labor_escrow SET status = 'released'/i.test(norm)) {
            const attRef = String(params[0]);
            const tick = Number(params[1]);
            const escrowId = String(params[2]);
            const row = escrows.get(escrowId);
            if (row) {
                row.status = 'released';
                row.attestation_ref = attRef;
                row.updated_at = tick;
            }
            return [{ affectedRows: row ? 1 : 0 }, []];
        }
        if (/^UPDATE labor_escrow SET status = 'reclaimed'/i.test(norm)) {
            const tick = Number(params[0]);
            const escrowId = String(params[1]);
            const row = escrows.get(escrowId);
            if (row) {
                row.status = 'reclaimed';
                row.updated_at = tick;
            }
            return [{ affectedRows: row ? 1 : 0 }, []];
        }

        throw new Error(`Unexpected SQL in labor-escrow PBT: ${norm}`);
    };

    const conn = {
        async beginTransaction() {
            if (inTx) throw new Error('nested_transaction');
            inTx = true;
            snap = {
                accounts: new Map(accounts),
                treasury: new Map(treasury),
                escrows: cloneEscrows(escrows),
            };
        },
        async commit() {
            inTx = false;
            snap = null;
        },
        async rollback() {
            if (inTx && snap) {
                accounts = snap.accounts;
                treasury = snap.treasury;
                escrows = snap.escrows;
            }
            inTx = false;
            snap = null;
        },
        async query(sql: string, params?: readonly unknown[]) {
            return runQuery(sql, params);
        },
        release() {
            /* shared connection */
        },
    } as unknown as PoolConnection;

    const pool = {
        async query(sql: string, params?: readonly unknown[]) {
            return runQuery(sql, params);
        },
        async getConnection() {
            return conn;
        },
    } as unknown as Pool;

    /** Insert a treasury-funded escrow exactly like ProcurementStore.award / takeAtBudget. */
    async function fundTreasuryEscrow(p: {
        escrowId: string;
        workerDid: string;
        amountWei: bigint;
        currentTick: number;
    }): Promise<void> {
        const c = await pool.getConnection();
        try {
            await c.beginTransaction();
            if (p.amountWei > 0n) {
                await debitTreasuryWeiOnConn(c, { gridName, amountWei: p.amountWei, currentTick: p.currentTick });
            }
            await c.query(
                `INSERT INTO labor_escrow
                   (escrow_id, grid_name, payer_did, worker_did, amount_wei, fee_wei, ref, status, attestation_ref, created_at, updated_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?, 'funded', NULL, ?, ?)`,
                [p.escrowId, gridName, TREASURY_CIVIC_DID, p.workerDid, p.amountWei.toString(), '0', `rfp:${p.escrowId}`, p.currentTick, p.currentTick],
            );
            await c.commit();
        } catch (err) {
            try { await c.rollback(); } catch { /* ignore */ }
            throw err;
        } finally {
            c.release();
        }
    }

    /** Seed an arbitrary escrow row directly (for testing 0-wei normal or treasury escrows). */
    function seedEscrow(row: EscrowRow): void {
        escrows.set(row.escrow_id, { ...row });
    }

    function accountBalance(did: string): bigint {
        return accounts.get(`${gridName}\0${did}`) ?? 0n;
    }

    function hasAccountRow(did: string): boolean {
        return accounts.has(`${gridName}\0${did}`);
    }

    function treasuryBalance(): bigint {
        return treasury.get(gridName) ?? 0n;
    }

    function totalWei(): bigint {
        let sum = treasuryBalance();
        for (const bal of accounts.values()) sum += bal;
        for (const row of escrows.values()) {
            if (row.status === 'funded') sum += BigInt(row.amount_wei);
        }
        return sum;
    }

    function allNonNegative(): boolean {
        if (treasuryBalance() < 0n) return false;
        for (const bal of accounts.values()) {
            if (bal < 0n) return false;
        }
        return true;
    }

    return {
        pool,
        fundTreasuryEscrow,
        seedEscrow,
        accountBalance,
        hasAccountRow,
        treasuryBalance,
        totalWei,
        allNonNegative,
        getEscrow: (id: string) => escrows.get(id),
        sqlLog,
        clearLog: () => { sqlLog.length = 0; },
    };
}

const PAYERS = ['did:civic:noesis:nous:payer-a', 'did:civic:noesis:nous:payer-b'] as const;
const WORKERS = ['did:civic:noesis:nous:worker-x', 'did:civic:noesis:nous:worker-y'] as const;
const ESCROW_IDS = ['esc-1', 'esc-2', 'esc-3', 'esc-4'] as const;

type SeqOp =
    | { kind: 'fundNous'; escrowId: string; payerDid: string; workerDid: string; amountWei: bigint; feeWei: bigint }
    | { kind: 'fundTreasury'; escrowId: string; workerDid: string; amountWei: bigint }
    | { kind: 'release'; escrowId: string }
    | { kind: 'reclaim'; escrowId: string };

const seqOpArb: fc.Arbitrary<SeqOp> = fc.oneof(
    fc.record({
        kind: fc.constant('fundNous' as const),
        escrowId: fc.constantFrom(...ESCROW_IDS),
        payerDid: fc.constantFrom(...PAYERS),
        workerDid: fc.constantFrom(...WORKERS),
        amountWei: fc.bigInt({ min: 1n, max: 500n }),
        feeRatio: fc.integer({ min: 0, max: 100 }),
    }).map(({ kind, escrowId, payerDid, workerDid, amountWei, feeRatio }) => ({
        kind,
        escrowId,
        payerDid,
        workerDid,
        amountWei,
        feeWei: (amountWei * BigInt(feeRatio)) / 100n,
    })),
    fc.record({
        kind: fc.constant('fundTreasury' as const),
        escrowId: fc.constantFrom(...ESCROW_IDS),
        workerDid: fc.constantFrom(...WORKERS),
        amountWei: fc.bigInt({ min: 0n, max: 500n }),
    }),
    fc.record({
        kind: fc.constant('release' as const),
        escrowId: fc.constantFrom(...ESCROW_IDS),
    }),
    fc.record({
        kind: fc.constant('reclaim' as const),
        escrowId: fc.constantFrom(...ESCROW_IDS),
    }),
);

describe('P-LABORESCROW-01..04 — LaborEscrowStore property verification', () => {
    it('P-LABORESCROW-01: reclaiming a positive treasury-funded escrow credits civic_treasury and never strands wei in nous_accounts', async () => {
        await fc.assert(
            fc.asyncProperty(
                fc.bigInt({ min: 1n, max: 10_000n }),
                fc.bigInt({ min: 0n, max: 10_000n }),
                fc.constantFrom(...WORKERS),
                async (amountWei, extraTreasury, workerDid) => {
                    const initTreasury = amountWei + extraTreasury;
                    const db = makeTransactionalEscrowPool({}, initTreasury);
                    const store = new LaborEscrowStore(db.pool);

                    await db.fundTreasuryEscrow({ escrowId: 'e-treas', workerDid, amountWei, currentTick: 1 });
                    expect(db.treasuryBalance()).toBe(extraTreasury);
                    expect(db.hasAccountRow(TREASURY_CIVIC_DID)).toBe(false);

                    db.clearLog();
                    await store.reclaim({ gridName: 'genesis', escrowId: 'e-treas', currentTick: 2 });

                    expect(db.treasuryBalance()).toBe(initTreasury);
                    expect(db.hasAccountRow(TREASURY_CIVIC_DID)).toBe(false);
                    expect(db.getEscrow('e-treas')?.status).toBe('reclaimed');
                    expect(db.sqlLog.some((s) => /INSERT INTO civic_treasury/i.test(s))).toBe(true);
                    expect(db.sqlLog.some((s) => /INSERT INTO nous_accounts/i.test(s))).toBe(false);
                },
            ),
            { seed: SEED, numRuns: RUNS },
        );
    });

    it('P-LABORESCROW-02: normal-payer reclaim credits payer account only; 0-wei escrow reclaims cleanly with zero credit ops', async () => {
        await fc.assert(
            fc.asyncProperty(
                fc.bigInt({ min: 0n, max: 10_000n }),
                fc.bigInt({ min: 0n, max: 10_000n }),
                fc.bigInt({ min: 0n, max: 10_000n }),
                fc.constantFrom(...PAYERS, TREASURY_CIVIC_DID),
                fc.constantFrom(...WORKERS),
                async (amountWei, initPayerBal, initTreasury, payerDid, workerDid) => {
                    const isTreasury = payerDid === TREASURY_CIVIC_DID;
                    const payerStart = isTreasury ? 0n : initPayerBal + amountWei;
                    const treasuryStart = isTreasury ? initTreasury + amountWei : initTreasury;
                    const db = makeTransactionalEscrowPool(
                        isTreasury ? {} : { [payerDid]: payerStart },
                        treasuryStart,
                    );
                    const store = new LaborEscrowStore(db.pool);

                    if (amountWei === 0n) {
                        // Unpaid 0-wei escrow (e.g. D-MONEY-10 civic-duty procurement bid)
                        db.seedEscrow({
                            escrow_id: 'e-zero',
                            grid_name: 'genesis',
                            payer_did: payerDid,
                            worker_did: workerDid,
                            amount_wei: '0',
                            fee_wei: '0',
                            ref: 'rfp:zero',
                            status: 'funded',
                            attestation_ref: null,
                            created_at: 1,
                            updated_at: 1,
                        });
                        db.clearLog();
                        await store.reclaim({ gridName: 'genesis', escrowId: 'e-zero', currentTick: 2 });

                        expect(db.getEscrow('e-zero')?.status).toBe('reclaimed');
                        expect(db.treasuryBalance()).toBe(treasuryStart);
                        if (!isTreasury) expect(db.accountBalance(payerDid)).toBe(payerStart);
                        expect(db.sqlLog.some((s) => /INSERT INTO (nous_accounts|civic_treasury)/i.test(s))).toBe(false);
                    } else if (!isTreasury) {
                        await store.fund({
                            gridName: 'genesis',
                            escrowId: 'e-norm',
                            payerDid,
                            workerDid,
                            amountWei,
                            feeWei: 0n,
                            ref: 'job:1',
                            currentTick: 1,
                        });
                        db.clearLog();
                        await store.reclaim({ gridName: 'genesis', escrowId: 'e-norm', currentTick: 2 });

                        expect(db.getEscrow('e-norm')?.status).toBe('reclaimed');
                        expect(db.accountBalance(payerDid)).toBe(payerStart);
                        expect(db.treasuryBalance()).toBe(treasuryStart);
                        expect(db.sqlLog.some((s) => /INSERT INTO nous_accounts/i.test(s))).toBe(true);
                        expect(db.sqlLog.some((s) => /INSERT INTO civic_treasury/i.test(s))).toBe(false);
                    }
                },
            ),
            { seed: SEED + 1, numRuns: RUNS },
        );
    });

    it('P-LABORESCROW-03 & P-LABORESCROW-04: stateful sequences conserve total wei, keep balances non-negative, never strand treasury wei, and settle each escrow at most once', async () => {
        await fc.assert(
            fc.asyncProperty(
                fc.bigInt({ min: 0n, max: 1_000n }),
                fc.bigInt({ min: 0n, max: 1_000n }),
                fc.bigInt({ min: 0n, max: 1_000n }),
                fc.array(seqOpArb, { minLength: 1, maxLength: 20 }),
                async (balA, balB, initTreasury, ops) => {
                    const db = makeTransactionalEscrowPool(
                        { [PAYERS[0]]: balA, [PAYERS[1]]: balB },
                        initTreasury,
                    );
                    const store = new LaborEscrowStore(db.pool);
                    const initialTotal = balA + balB + initTreasury;
                    const terminalStatus = new Map<string, 'released' | 'reclaimed'>();
                    let tick = 1;

                    for (const op of ops) {
                        tick += 1;
                        if (op.kind === 'fundNous') {
                            try {
                                await store.fund({
                                    gridName: 'genesis',
                                    escrowId: op.escrowId,
                                    payerDid: op.payerDid,
                                    workerDid: op.workerDid,
                                    amountWei: op.amountWei,
                                    feeWei: op.feeWei,
                                    ref: `job:${tick}`,
                                    currentTick: tick,
                                });
                            } catch {
                                // insufficient_balance or duplicate_escrow_id rolled back cleanly
                            }
                        } else if (op.kind === 'fundTreasury') {
                            try {
                                await db.fundTreasuryEscrow({
                                    escrowId: op.escrowId,
                                    workerDid: op.workerDid,
                                    amountWei: op.amountWei,
                                    currentTick: tick,
                                });
                            } catch {
                                // insufficient_treasury_wei or duplicate_escrow_id rolled back cleanly
                            }
                        } else if (op.kind === 'release') {
                            const before = db.getEscrow(op.escrowId);
                            const beforeTotal = db.totalWei();
                            const beforeTreasury = db.treasuryBalance();
                            if (!before || before.status !== 'funded') {
                                await expect(
                                    store.release({ gridName: 'genesis', escrowId: op.escrowId, attestationRef: `att:${tick}`, currentTick: tick }),
                                ).rejects.toThrow('escrow_not_funded');
                                expect(db.totalWei()).toBe(beforeTotal);
                                expect(db.treasuryBalance()).toBe(beforeTreasury);
                                expect(db.getEscrow(op.escrowId)?.status).toBe(before?.status);
                            } else {
                                await store.release({ gridName: 'genesis', escrowId: op.escrowId, attestationRef: `att:${tick}`, currentTick: tick });
                                expect(db.getEscrow(op.escrowId)?.status).toBe('released');
                                terminalStatus.set(op.escrowId, 'released');
                            }
                        } else {
                            const before = db.getEscrow(op.escrowId);
                            const beforeTotal = db.totalWei();
                            const beforeTreasury = db.treasuryBalance();
                            if (!before || before.status !== 'funded') {
                                await expect(
                                    store.reclaim({ gridName: 'genesis', escrowId: op.escrowId, currentTick: tick }),
                                ).rejects.toThrow('escrow_not_funded');
                                expect(db.totalWei()).toBe(beforeTotal);
                                expect(db.treasuryBalance()).toBe(beforeTreasury);
                                expect(db.getEscrow(op.escrowId)?.status).toBe(before?.status);
                            } else {
                                await store.reclaim({ gridName: 'genesis', escrowId: op.escrowId, currentTick: tick });
                                expect(db.getEscrow(op.escrowId)?.status).toBe('reclaimed');
                                terminalStatus.set(op.escrowId, 'reclaimed');
                            }
                        }

                        // P-LABORESCROW-01: treasury sentinel never appears in nous_accounts
                        expect(db.hasAccountRow(TREASURY_CIVIC_DID)).toBe(false);
                        // P-LABORESCROW-03: conservation & non-negativity
                        expect(db.totalWei()).toBe(initialTotal);
                        expect(db.allNonNegative()).toBe(true);
                        // P-LABORESCROW-04: terminal statuses never change
                        for (const [id, st] of terminalStatus) {
                            expect(db.getEscrow(id)?.status).toBe(st);
                        }
                    }
                },
            ),
            { seed: SEED + 2, numRuns: RUNS },
        );
    });

    it('regression: treasury-funded escrow reclaim returns wei to civic_treasury without stranding in nous_accounts', async () => {
        const db = makeTransactionalEscrowPool({}, 1_000n);
        const store = new LaborEscrowStore(db.pool);
        await db.fundTreasuryEscrow({ escrowId: 'reg-treas', workerDid: WORKERS[0], amountWei: 500n, currentTick: 1 });
        expect(db.treasuryBalance()).toBe(500n);

        await store.reclaim({ gridName: 'genesis', escrowId: 'reg-treas', currentTick: 2 });
        expect(db.treasuryBalance()).toBe(1_000n);
        expect(db.hasAccountRow(TREASURY_CIVIC_DID)).toBe(false);
        expect(db.getEscrow('reg-treas')?.status).toBe('reclaimed');
    });

    it('regression: 0-wei unpaid treasury escrow reclaims cleanly without throwing invalid_amount', async () => {
        const db = makeTransactionalEscrowPool({}, 250n);
        const store = new LaborEscrowStore(db.pool);
        await db.fundTreasuryEscrow({ escrowId: 'reg-zero', workerDid: WORKERS[0], amountWei: 0n, currentTick: 1 });
        expect(db.treasuryBalance()).toBe(250n);

        await store.reclaim({ gridName: 'genesis', escrowId: 'reg-zero', currentTick: 2 });
        expect(db.treasuryBalance()).toBe(250n);
        expect(db.hasAccountRow(TREASURY_CIVIC_DID)).toBe(false);
        expect(db.getEscrow('reg-zero')?.status).toBe('reclaimed');
    });
});
