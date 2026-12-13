/**
 * Triple Verification (Class A — 10-seed PBT) for:
 *   P-IRS-AUDIT-01    — IrsStore.getAuditHistory & GET /api/v1/irs/audit/:period filter by
 *                       simulation tick (`payload $.tick`), invariant to wall-clock `created_at`
 *                       epoch (~1.7e12), returning exact IRS events in [fromTick, toTick].
 *   P-IRS-DISBURSE-01 — POST /api/v1/irs/disburse and IRS audit sole-producers record arbitrary
 *                       positive wei amounts (including > Number.MAX_SAFE_INTEGER up to 10^30)
 *                       as exact decimal strings with zero precision loss.
 *
 * Exercises REAL IrsStore, REAL registerIrsRoutes (Fastify inject), REAL AuditChain, REAL
 * appendIrsDisbursementAuthorized / appendIrsDisbursementExecuted, REAL SQLite audit_trail,
 * and REAL makeAccountsPool.
 *
 * Control with FC_SEED (single seed) / FC_RUNS (default 1000).
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { createRequire } from 'node:module';
import fc from 'fast-check';
import Fastify from 'fastify';
import type { Pool } from 'mysql2/promise';
import { IrsStore } from '../../src/irs/irs-store.js';
import { registerIrsRoutes } from '../../src/api/routes/irs.js';
import type { GridServices } from '../../src/api/server.js';
import { AuditChain } from '../../src/audit/chain.js';
import { startSession } from '../../src/api/portal/auth.js';
import { GOV_SESSION_ISSUER_DID } from '../../src/civic-registry/government-session.js';
import { makeAccountsPool } from '../helpers/accounts-pool.js';
import { OVERSIGHT_DDL, sqlitePool } from '../helpers/sqlite-pool.js';

const SEED = Number(process.env.FC_SEED ?? 20261213);
const RUNS = Number(process.env.FC_RUNS ?? 1000);
console.log(`[irs-audit-precision.property] seed=${SEED} runs=${RUNS}`);

interface SqliteStmt {
    run(...params: unknown[]): unknown;
    all(...params: unknown[]): unknown[];
}

interface SqliteAuditHandle {
    prepare(sql: string): SqliteStmt;
    exec(sql: string): void;
}

function openAuditDb(): { db: SqliteAuditHandle; pool: Pool } {
    try {
        return sqlitePool();
    } catch {
        const req = createRequire(import.meta.url);
        const mod = req('node:sqlite') as {
            DatabaseSync: new (path: string) => SqliteAuditHandle;
        };
        const db = new mod.DatabaseSync(':memory:');
        db.exec(OVERSIGHT_DDL);
        const pool = {
            async query(sql: string, params: unknown[] = []) {
                const stmt = db.prepare(sql);
                const values = params.map((v) => (typeof v === 'boolean' ? (v ? 1 : 0) : v === undefined ? null : v));
                const trimmed = sql.trimStart().toUpperCase();
                if (trimmed.startsWith('SELECT')) {
                    const rows = stmt.all(...values).map((r) => Object.assign({}, r as Record<string, unknown>));
                    return [rows, []];
                }
                return [stmt.run(...values), []];
            },
        } as unknown as Pool;
        return { db, pool };
    }
}

const IRS_TYPES = [
    'irs.tax_collected',
    'irs.disbursement_authorized',
    'irs.disbursement_executed',
] as const;

const ALL_TYPES = [
    ...IRS_TYPES,
    'market.settled',
    'gov.bill_drafted',
] as const;

const IRS_TYPE_SET: ReadonlySet<string> = new Set(IRS_TYPES);

const ALICE = 'did:civic:noesis:alice';
const GRID = 'Genesis';

const arbWei = fc.oneof(
    fc.bigInt({ min: 1n, max: 1_000_000n }),
    fc.bigInt({ min: BigInt(Number.MAX_SAFE_INTEGER) + 1n, max: 10n ** 19n }),
    fc.constant(1_000_000_000_000_000_001n),
    fc.constant(10n ** 30n),
    fc.bigInt({ min: 10n ** 18n, max: 10n ** 30n }),
);

describe('P-IRS-AUDIT-01 — audit tick-range filtering is invariant to wall-clock created_at', () => {
    it('IrsStore.getAuditHistory and GET /api/v1/irs/audit/:period match exact tick predicate across 1000 cases', async () => {
        const { db, pool } = openAuditDb();
        const store = new IrsStore(pool);
        const insertStmt = db.prepare(
            `INSERT INTO audit_trail (grid_name, id, event_type, actor_did, target_did, payload, prev_hash, event_hash, created_at)
             VALUES (?, ?, ?, ?, NULL, ?, '0', '1', ?)`,
        );
        const clearStmt = db.prepare(`DELETE FROM audit_trail`);

        let nowTick = 0;
        const app = Fastify({ logger: false });
        const services: GridServices = {
            audit: new AuditChain(),
            gridName: GRID,
            currentTick: () => nowTick,
            pool,
            civicDidStore: { get: async () => null } as unknown as GridServices['civicDidStore'],
        };
        await registerIrsRoutes(app, services);
        await app.ready();

        const arbEvent = fc.record({
            eventType: fc.constantFrom(...ALL_TYPES),
            tick: fc.integer({ min: 0, max: 5000 }),
            createdAt: fc.integer({ min: 1_700_000_000_000, max: 2_000_000_000_000 }),
            otherGrid: fc.boolean(),
        });

        await fc.assert(
            fc.asyncProperty(
                fc.array(arbEvent, { minLength: 0, maxLength: 12 }),
                fc.integer({ min: 0, max: 5000 }),
                fc.integer({ min: 0, max: 5000 }),
                fc.integer({ min: 0, max: 5000 }),
                async (events, a, b, currentTick) => {
                    clearStmt.run();
                    const fromTick = Math.min(a, b);
                    const toTick = Math.max(a, b);
                    nowTick = currentTick;

                    const expectedRangeIds: number[] = [];
                    const curFrom = Math.max(0, currentTick - 1000);
                    const expectedCurrentIds: number[] = [];

                    for (let i = 0; i < events.length; i++) {
                        const ev = events[i];
                        const id = i + 1;
                        const gridName = ev.otherGrid ? 'OtherGrid' : GRID;
                        insertStmt.run(
                            gridName,
                            id,
                            ev.eventType,
                            'a'.repeat(64),
                            JSON.stringify({ tick: ev.tick, amount_wei: '100' }),
                            ev.createdAt,
                        );
                        if (!ev.otherGrid && IRS_TYPE_SET.has(ev.eventType)) {
                            if (ev.tick >= fromTick && ev.tick <= toTick) {
                                expectedRangeIds.push(id);
                            }
                            if (ev.tick >= curFrom && ev.tick <= currentTick) {
                                expectedCurrentIds.push(id);
                            }
                        }
                    }

                    // 1. Direct IrsStore.getAuditHistory check
                    const storeRows = await store.getAuditHistory({ gridName: GRID, fromTick, toTick });
                    expect(storeRows.map((r) => Number(r.id))).toEqual(expectedRangeIds);

                    // 2. Route GET /api/v1/irs/audit/<from>-<to>
                    const resRange = await app.inject({
                        method: 'GET',
                        url: `/api/v1/irs/audit/${fromTick}-${toTick}`,
                    });
                    expect(resRange.statusCode).toBe(200);
                    const rangeEvents = (resRange.json() as { events: Array<{ id: number }> }).events;
                    expect(rangeEvents.map((r) => Number(r.id))).toEqual(expectedRangeIds);

                    // 3. Route GET /api/v1/irs/audit/current
                    const resCur = await app.inject({
                        method: 'GET',
                        url: '/api/v1/irs/audit/current',
                    });
                    expect(resCur.statusCode).toBe(200);
                    const curEvents = (resCur.json() as { events: Array<{ id: number }> }).events;
                    expect(curEvents.map((r) => Number(r.id))).toEqual(expectedCurrentIds);
                },
            ),
            { seed: SEED, numRuns: RUNS },
        );

        await app.close();
    });
});

describe('P-IRS-DISBURSE-01 — POST /api/v1/irs/disburse preserves exact wei precision up to 10^30', () => {
    let govJwt = '';

    beforeAll(async () => {
        govJwt = await startSession({ legislation_ref: 'bill-pbt-precision', iss: GOV_SESSION_ISSUER_DID }, 3600);
    });

    it('records lossless decimal amount_wei in authorized and executed events and survives audit_trail query', async () => {
        const dbAccounts = makeAccountsPool();
        const audit = new AuditChain();
        const { db: sqliteDb, pool: auditPool } = openAuditDb();
        const auditStore = new IrsStore(auditPool);
        const insertAudit = sqliteDb.prepare(
            `INSERT INTO audit_trail (grid_name, id, event_type, actor_did, target_did, payload, prev_hash, event_hash, created_at)
             VALUES (?, ?, ?, ?, NULL, ?, '0', '1', ?)`,
        );
        const clearAudit = sqliteDb.prepare(`DELETE FROM audit_trail`);

        let nowTick = 100;
        const app = Fastify({ logger: false });
        const services: GridServices = {
            audit,
            gridName: GRID,
            currentTick: () => nowTick,
            pool: dbAccounts.pool,
            civicDidStore: {
                get: async (_g: string, did: string) => (did === ALICE ? { civicDid: ALICE, status: 'active', frozen: false } : null),
            } as unknown as GridServices['civicDidStore'],
        };
        await registerIrsRoutes(app, services);
        await app.ready();

        await fc.assert(
            fc.asyncProperty(
                arbWei,
                fc.integer({ min: 0, max: 100_000 }),
                async (amountWei, tick) => {
                    nowTick = tick;
                    dbAccounts.seedTreasury(amountWei + 10n, GRID);
                    const beforeLen = audit.all().length;

                    const res = await app.inject({
                        method: 'POST',
                        url: '/api/v1/irs/disburse',
                        headers: { authorization: `Bearer ${govJwt}` },
                        payload: { amount_wei: amountWei.toString(), recipient_civic_did: ALICE },
                    });
                    expect(res.statusCode).toBe(200);
                    expect((res.json() as { new_balance_wei: string }).new_balance_wei).toBe('10');

                    const emitted = audit.all().slice(beforeLen);
                    expect(emitted.length).toBe(2);
                    const authEv = emitted[0];
                    const execEv = emitted[1];
                    expect(authEv.eventType).toBe('irs.disbursement_authorized');
                    expect(execEv.eventType).toBe('irs.disbursement_executed');

                    const authAmt = authEv.payload.amount_wei;
                    const execAmt = execEv.payload.amount_wei;
                    expect(typeof authAmt).toBe('string');
                    expect(typeof execAmt).toBe('string');
                    expect(authAmt).toBe(amountWei.toString());
                    expect(execAmt).toBe(amountWei.toString());
                    expect(BigInt(String(authAmt))).toBe(amountWei);
                    expect(BigInt(String(execAmt))).toBe(amountWei);

                    // Persist emitted events with real wall-clock createdAt (~1.7e12) and verify tick query retrieves both
                    clearAudit.run();
                    for (let i = 0; i < emitted.length; i++) {
                        const e = emitted[i];
                        insertAudit.run(GRID, i + 1, e.eventType, e.actorDid, JSON.stringify(e.payload), e.createdAt);
                    }
                    const queried = await auditStore.getAuditHistory({
                        gridName: GRID,
                        fromTick: Math.max(0, tick - 1000),
                        toTick: tick,
                    });
                    expect(queried.length).toBe(2);
                    const parsedAuth = JSON.parse(String(queried[0].payload)) as { amount_wei: string; tick: number };
                    const parsedExec = JSON.parse(String(queried[1].payload)) as { amount_wei: string; tick: number };
                    expect(BigInt(parsedAuth.amount_wei)).toBe(amountWei);
                    expect(BigInt(parsedExec.amount_wei)).toBe(amountWei);
                    expect(parsedAuth.tick).toBe(tick);
                    expect(parsedExec.tick).toBe(tick);
                },
            ),
            { seed: SEED, numRuns: RUNS },
        );

        await app.close();
    });
});
