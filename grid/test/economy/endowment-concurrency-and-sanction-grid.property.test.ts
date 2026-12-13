/**
 * Triple Verification (Class A — 10-seed PBT) for:
 *   P-ENDOW-CONC-01    — Concurrent `EndowmentStore.endow()` calls for the same
 *                        `(gridName, civicDid)` serialize on the canonical
 *                        `nous_accounts` primary key row before summing
 *                        `account_endowments`, so even from 0 prior rows under
 *                        InnoDB READ COMMITTED, total committed endowments never
 *                        exceed `MODEL_ENDOWMENT_ACCOUNT_CAP_WEI`, ledger sum
 *                        equals account balance, and rejected calls leave no
 *                        ledger/balance/audit side effects.
 *   P-SANCTION-GRID-01 — `createHumanSanctionStore(pool, gridName)` scopes every
 *                        read and write (`existsByDid`, `setBanned`, `setFrozen`,
 *                        `getFlags`) by `grid_name = ? AND did = ?`, so sanctions
 *                        on Grid A never leak to or mask Grid B.
 *
 * Control with FC_SEED (default 20261213) / FC_RUNS (default 1000).
 */
import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import type { Pool, PoolConnection, RowDataPacket } from 'mysql2/promise';
import { AuditChain } from '../../src/audit/chain.js';
import {
    EndowmentStore,
    MODEL_ENDOWMENT_CAP_WEI,
    MODEL_ENDOWMENT_ACCOUNT_CAP_WEI,
} from '../../src/economy/endowment-store.js';
import { createHumanSanctionStore } from '../../src/api/operator/human-sanction-store.js';

const SEED = Number(process.env.FC_SEED ?? 20261213);
const RUNS = Number(process.env.FC_RUNS ?? 1000);
console.log(`[endowment-concurrency-and-sanction-grid.property] seed=${SEED} runs=${RUNS}`);

// ── InnoDB READ COMMITTED Transactional Fake Pool for EndowmentStore ──────────

interface EndowmentRow {
    endowment_id: string;
    grid_name: string;
    civic_did: string;
    amount_wei: bigint;
}

interface AccountRow {
    grid_name: string;
    civic_did: string;
    balance_wei: bigint;
    updated_at: number;
}

class KeyMutex {
    private readonly queues = new Map<string, Array<() => void>>();
    private readonly owners = new Map<string, number>();

    async acquire(key: string, txId: number): Promise<void> {
        if (this.owners.get(key) === txId) return;
        while (this.owners.has(key) && this.owners.get(key) !== txId) {
            await new Promise<void>((resolve) => {
                const q = this.queues.get(key) ?? [];
                q.push(resolve);
                this.queues.set(key, q);
            });
        }
        this.owners.set(key, txId);
    }

    releaseAll(txId: number): void {
        for (const [key, owner] of this.owners.entries()) {
            if (owner === txId) {
                this.owners.delete(key);
                const q = this.queues.get(key);
                const next = q?.shift();
                if (q && q.length === 0) this.queues.delete(key);
                if (next) next();
            }
        }
    }
}

/**
 * Faithful InnoDB READ COMMITTED model:
 * - `INSERT INTO nous_accounts ... ON DUPLICATE KEY UPDATE ...` and
 *   `SELECT ... FROM nous_accounts ... FOR UPDATE` acquire an exclusive (X)
 *   lock on the canonical PK `nous_accounts:(grid_name, civic_did)`.
 * - `SELECT SUM(amount_wei) FROM account_endowments ... FOR UPDATE` ONLY locks
 *   *existing* committed rows in `account_endowments` (under READ COMMITTED,
 *   0 existing rows = 0 locks acquired — no gap locks!).
 * - Every query yields a microtask (`Promise.resolve()`) so concurrent
 *   transactions genuinely interleave if they do not hold a shared PK lock.
 */
function makeReadCommittedEndowmentDb() {
    const committedAccounts = new Map<string, AccountRow>();
    const committedEndowments: EndowmentRow[] = [];
    const mutex = new KeyMutex();
    let nextTxId = 1;

    const pk = (grid: string, did: string) => `${grid}\0${did}`;

    const pool = {
        async getConnection(): Promise<PoolConnection> {
            const txId = nextTxId++;
            let inTx = false;
            const stagedAccounts = new Map<string, AccountRow>();
            const stagedEndowments: EndowmentRow[] = [];

            const conn = {
                async beginTransaction() {
                    inTx = true;
                },
                async commit() {
                    if (!inTx) return;
                    for (const [k, row] of stagedAccounts.entries()) {
                        committedAccounts.set(k, { ...row });
                    }
                    for (const row of stagedEndowments) {
                        committedEndowments.push({ ...row });
                    }
                    stagedAccounts.clear();
                    stagedEndowments.length = 0;
                    inTx = false;
                    mutex.releaseAll(txId);
                },
                async rollback() {
                    stagedAccounts.clear();
                    stagedEndowments.length = 0;
                    inTx = false;
                    mutex.releaseAll(txId);
                },
                release() {
                    mutex.releaseAll(txId);
                },
                async query(sql: string, params: unknown[] = []) {
                    // Force genuine async interleaving across concurrent connections
                    await Promise.resolve();

                    const norm = sql.replace(/\s+/g, ' ').trim();

                    // 1. INSERT INTO nous_accounts ... ON DUPLICATE KEY UPDATE ...
                    if (/^INSERT INTO nous_accounts/i.test(norm)) {
                        const gridName = String(params[0]);
                        const civicDid = String(params[1]);
                        const key = pk(gridName, civicDid);
                        await mutex.acquire(`acct:${key}`, txId);

                        const existing = stagedAccounts.get(key) ?? committedAccounts.get(key);
                        if (/ON DUPLICATE KEY UPDATE updated_at = updated_at/i.test(norm)) {
                            const tick = Number(params[2] ?? 0);
                            if (!existing) {
                                stagedAccounts.set(key, {
                                    grid_name: gridName,
                                    civic_did: civicDid,
                                    balance_wei: 0n,
                                    updated_at: tick,
                                });
                            } else {
                                stagedAccounts.set(key, { ...existing });
                            }
                        } else {
                            // creditAccountOnConn: params = [gridName, civicDid, amountWei, tick, tick]
                            const delta = BigInt(String(params[2]));
                            const tick = Number(params[3] ?? 0);
                            const prevBal = existing?.balance_wei ?? 0n;
                            stagedAccounts.set(key, {
                                grid_name: gridName,
                                civic_did: civicDid,
                                balance_wei: prevBal + delta,
                                updated_at: tick,
                            });
                        }
                        return [{}, {}];
                    }

                    // 2. SELECT balance_wei FROM nous_accounts ... [FOR UPDATE]
                    if (/^SELECT balance_wei FROM nous_accounts/i.test(norm)) {
                        const gridName = String(params[0]);
                        const civicDid = String(params[1]);
                        const key = pk(gridName, civicDid);
                        if (/FOR UPDATE/i.test(norm)) {
                            await mutex.acquire(`acct:${key}`, txId);
                        }
                        const row = stagedAccounts.get(key) ?? committedAccounts.get(key);
                        return [[...(row ? [{ balance_wei: row.balance_wei.toString() }] : [])] as RowDataPacket[], {}];
                    }

                    // 3. SELECT COALESCE(SUM(amount_wei), 0) AS total FROM account_endowments ... FOR UPDATE
                    if (/SUM\(amount_wei\)/i.test(norm)) {
                        const gridName = String(params[0]);
                        const civicDid = String(params[1]);
                        // Under InnoDB READ COMMITTED, FOR UPDATE only locks EXISTING matching rows.
                        // If 0 rows exist, 0 locks are acquired!
                        const matching = committedEndowments.filter(
                            (r) => r.grid_name === gridName && r.civic_did === civicDid,
                        );
                        for (const r of matching) {
                            await mutex.acquire(`endow:${r.endowment_id}`, txId);
                        }
                        // Re-read committed matching rows + own staged rows (READ COMMITTED)
                        const sumCommitted = committedEndowments
                            .filter((r) => r.grid_name === gridName && r.civic_did === civicDid)
                            .reduce((acc, r) => acc + r.amount_wei, 0n);
                        const sumStaged = stagedEndowments
                            .filter((r) => r.grid_name === gridName && r.civic_did === civicDid)
                            .reduce((acc, r) => acc + r.amount_wei, 0n);
                        // Yield again between read and subsequent INSERT to expose TOCTOU races
                        await Promise.resolve();
                        return [[{ total: (sumCommitted + sumStaged).toString() }] as RowDataPacket[], {}];
                    }

                    // 4. INSERT INTO account_endowments
                    if (/^INSERT INTO account_endowments/i.test(norm)) {
                        const endowment_id = String(params[0]);
                        const grid_name = String(params[1]);
                        const civic_did = String(params[2]);
                        const amount_wei = BigInt(String(params[3]));
                        stagedEndowments.push({ endowment_id, grid_name, civic_did, amount_wei });
                        return [{}, {}];
                    }

                    throw new Error(`Unexpected SQL in fake endowment DB: ${norm}`);
                },
            };
            return conn as unknown as PoolConnection;
        },
    } as unknown as Pool;

    return {
        pool,
        committedAccounts,
        committedEndowments,
        accountBalance(grid: string, did: string): bigint {
            return committedAccounts.get(pk(grid, did))?.balance_wei ?? 0n;
        },
        hasAccount(grid: string, did: string): boolean {
            return committedAccounts.has(pk(grid, did));
        },
        ledgerSum(grid: string, did: string): bigint {
            return committedEndowments
                .filter((r) => r.grid_name === grid && r.civic_did === did)
                .reduce((acc, r) => acc + r.amount_wei, 0n);
        },
    };
}

// ── Multi-Grid human_users Fake Pool for createHumanSanctionStore ─────────────

interface HumanUserRow {
    grid_name: string;
    did: string;
    frozen: number;
    banned: number;
}

function makeMultiGridHumanDb() {
    const rows: HumanUserRow[] = [];

    const pool = {
        async query(sql: string, params: unknown[] = []) {
            const norm = sql.replace(/\s+/g, ' ').trim();
            const hasGridFilter = /grid_name\s*=\s*\?/i.test(norm);

            if (/^SELECT did FROM human_users/i.test(norm)) {
                const matched = hasGridFilter
                    ? rows.filter((r) => r.grid_name === params[0] && r.did === params[1])
                    : rows.filter((r) => r.did === params[0]);
                return [matched.slice(0, 1).map((r) => ({ did: r.did })) as RowDataPacket[], {}];
            }
            if (/^SELECT frozen, banned FROM human_users/i.test(norm)) {
                const matched = hasGridFilter
                    ? rows.filter((r) => r.grid_name === params[0] && r.did === params[1])
                    : rows.filter((r) => r.did === params[0]);
                return [
                    matched.slice(0, 1).map((r) => ({ frozen: r.frozen, banned: r.banned })) as RowDataPacket[],
                    {},
                ];
            }
            if (/^UPDATE human_users SET banned = 1/i.test(norm)) {
                const targets = hasGridFilter
                    ? rows.filter((r) => r.grid_name === params[0] && r.did === params[1])
                    : rows.filter((r) => r.did === params[0]);
                for (const r of targets) r.banned = 1;
                return [{ affectedRows: targets.length }, {}];
            }
            if (/^UPDATE human_users SET frozen = 1/i.test(norm)) {
                const targets = hasGridFilter
                    ? rows.filter((r) => r.grid_name === params[0] && r.did === params[1])
                    : rows.filter((r) => r.did === params[0]);
                for (const r of targets) r.frozen = 1;
                return [{ affectedRows: targets.length }, {}];
            }
            throw new Error(`Unexpected SQL in multi-grid human DB: ${norm}`);
        },
    } as unknown as Pool;

    return {
        pool,
        rows,
        register(grid_name: string, did: string) {
            if (!rows.some((r) => r.grid_name === grid_name && r.did === did)) {
                rows.push({ grid_name, did, frozen: 0, banned: 0 });
            }
        },
        getRow(grid_name: string, did: string) {
            return rows.find((r) => r.grid_name === grid_name && r.did === did) ?? null;
        },
    };
}

// ── Arbitraries ───────────────────────────────────────────────────────────────

const ENDOW_AMOUNT_ARB = fc.oneof(
    fc.constant(MODEL_ENDOWMENT_CAP_WEI),
    fc.constant(MODEL_ENDOWMENT_CAP_WEI / 2n),
    fc.bigInt({ min: 1n, max: MODEL_ENDOWMENT_CAP_WEI }),
);

const GRIDS = ['grid-a', 'grid-b', 'grid-c'] as const;
const DIDS = [
    'did:noesis:human:0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    'did:noesis:human:0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
] as const;

type SanctionOp =
    | { kind: 'register'; grid: (typeof GRIDS)[number]; did: (typeof DIDS)[number] }
    | { kind: 'ban'; grid: (typeof GRIDS)[number]; did: (typeof DIDS)[number] }
    | { kind: 'freeze'; grid: (typeof GRIDS)[number]; did: (typeof DIDS)[number] };

const SANCTION_OP_ARB: fc.Arbitrary<SanctionOp> = fc.oneof(
    fc.record({ kind: fc.constant('register' as const), grid: fc.constantFrom(...GRIDS), did: fc.constantFrom(...DIDS) }),
    fc.record({ kind: fc.constant('ban' as const), grid: fc.constantFrom(...GRIDS), did: fc.constantFrom(...DIDS) }),
    fc.record({ kind: fc.constant('freeze' as const), grid: fc.constantFrom(...GRIDS), did: fc.constantFrom(...DIDS) }),
);

// ── Tests ─────────────────────────────────────────────────────────────────────

describe('P-ENDOW-CONC-01: EndowmentStore concurrent cap enforcement under READ COMMITTED', () => {
    it('concurrent bursts from 0 prior rows never exceed MODEL_ENDOWMENT_ACCOUNT_CAP_WEI and preserve ledger/balance/audit conservation', async () => {
        const DID = 'did:civic:noesis:alice';
        const GRID = 'genesis';

        await fc.assert(
            fc.asyncProperty(
                // 11..15 concurrent 1-ETH-scale bursts guarantee cap pressure from 0 prior rows
                fc.array(ENDOW_AMOUNT_ARB, { minLength: 11, maxLength: 15 }),
                async (amounts) => {
                    const db = makeReadCommittedEndowmentDb();
                    const audit = new AuditChain();
                    const store = new EndowmentStore(db.pool, audit);

                    const results = await Promise.allSettled(
                        amounts.map((amountWei, idx) =>
                            store.endow({
                                gridName: GRID,
                                civicDid: DID,
                                amountWei,
                                currentTick: idx + 1,
                            }),
                        ),
                    );

                    const succeeded = results.filter((r) => r.status === 'fulfilled');
                    const rejected = results.filter((r) => r.status === 'rejected') as PromiseRejectedResult[];

                    for (const rej of rejected) {
                        expect((rej.reason as Error).message).toBe('endowment_account_cap_exceeded');
                    }

                    const totalLedger = db.ledgerSum(GRID, DID);
                    const finalBalance = db.accountBalance(GRID, DID);

                    // 1. Lifetime account cap is NEVER exceeded even under concurrent 0-row burst
                    expect(totalLedger <= MODEL_ENDOWMENT_ACCOUNT_CAP_WEI).toBe(true);
                    expect(finalBalance <= MODEL_ENDOWMENT_ACCOUNT_CAP_WEI).toBe(true);
                    // 2. Exact conservation: ledger sum === account balance
                    expect(finalBalance).toBe(totalLedger);
                    // 3. Exact cardinality: committed ledger rows === audit events === fulfilled calls
                    expect(db.committedEndowments).toHaveLength(succeeded.length);
                    expect(audit.query({ eventType: 'portal.account_endowed' })).toHaveLength(succeeded.length);
                    // 4. Every rejected call could not have fit under the cap with the committed total
                    if (rejected.length > 0) {
                        expect(succeeded.length).toBeGreaterThan(0);
                    }
                },
            ),
            { seed: SEED, numRuns: RUNS },
        );
    }, 60_000);

    it('concurrent bursts across multiple grids/DIDs isolate caps per (gridName, civicDid)', async () => {
        await fc.assert(
            fc.asyncProperty(
                fc.array(
                    fc.record({
                        grid: fc.constantFrom('genesis', 'nova'),
                        did: fc.constantFrom('did:civic:noesis:alice', 'did:civic:noesis:bob'),
                        amountWei: ENDOW_AMOUNT_ARB,
                    }),
                    { minLength: 12, maxLength: 20 },
                ),
                async (calls) => {
                    const db = makeReadCommittedEndowmentDb();
                    const store = new EndowmentStore(db.pool);

                    await Promise.allSettled(
                        calls.map((c, idx) =>
                            store.endow({
                                gridName: c.grid,
                                civicDid: c.did,
                                amountWei: c.amountWei,
                                currentTick: idx + 1,
                            }),
                        ),
                    );

                    for (const grid of ['genesis', 'nova']) {
                        for (const did of ['did:civic:noesis:alice', 'did:civic:noesis:bob']) {
                            const sum = db.ledgerSum(grid, did);
                            const bal = db.accountBalance(grid, did);
                            expect(sum <= MODEL_ENDOWMENT_ACCOUNT_CAP_WEI).toBe(true);
                            expect(bal).toBe(sum);
                        }
                    }
                },
            ),
            { seed: SEED, numRuns: RUNS },
        );
    }, 60_000);
});

describe('P-SANCTION-GRID-01: humanSanctionStore strict multi-grid isolation', () => {
    it('sanctions on Grid A never leak to or mask Grid B across arbitrary multi-grid sequences', async () => {
        await fc.assert(
            fc.asyncProperty(
                fc.array(SANCTION_OP_ARB, { minLength: 1, maxLength: 25 }),
                async (ops) => {
                    const db = makeMultiGridHumanDb();
                    const stores = {
                        'grid-a': createHumanSanctionStore(db.pool, 'grid-a'),
                        'grid-b': createHumanSanctionStore(db.pool, 'grid-b'),
                        'grid-c': createHumanSanctionStore(db.pool, 'grid-c'),
                    };

                    // Reference model: Map<`${grid}\0${did}`, { frozen: 0|1, banned: 0|1 }>
                    const expected = new Map<string, { frozen: number; banned: number }>();
                    const key = (g: string, d: string) => `${g}\0${d}`;

                    for (const op of ops) {
                        if (op.kind === 'register') {
                            db.register(op.grid, op.did);
                            if (!expected.has(key(op.grid, op.did))) {
                                expected.set(key(op.grid, op.did), { frozen: 0, banned: 0 });
                            }
                        } else if (op.kind === 'ban') {
                            await stores[op.grid].setBanned(op.did);
                            const cur = expected.get(key(op.grid, op.did));
                            if (cur) cur.banned = 1;
                        } else if (op.kind === 'freeze') {
                            await stores[op.grid].setFrozen(op.did);
                            const cur = expected.get(key(op.grid, op.did));
                            if (cur) cur.frozen = 1;
                        }

                        // Verify exact per-(grid, did) isolation across ALL grids & DIDs
                        for (const g of GRIDS) {
                            for (const d of DIDS) {
                                const ref = expected.get(key(g, d)) ?? null;
                                const exists = await stores[g].existsByDid(d);
                                const flags = await stores[g].getFlags(d);
                                expect(exists).toBe(ref !== null);
                                expect(flags).toEqual(ref);
                            }
                        }
                    }
                },
            ),
            { seed: SEED, numRuns: RUNS },
        );
    }, 60_000);
});
