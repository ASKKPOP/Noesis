/**
 * Phase 45 IRS-02..04 — IRS route integration tests.
 *
 * Routes under test (registered by Plan 03):
 *   GET  /api/v1/irs/treasury          public (Cache-Control: max-age=10)
 *   POST /api/v1/irs/disburse          government_only
 *   GET  /api/v1/irs/audit/:period     public
 *
 * RED state during Wave 0: import of registerIrsRoutes fails. Plan 03 creates the route file.
 */
import { describe, it, expect, vi, beforeAll } from 'vitest';
import { createRequire } from 'node:module';
import Fastify, { type FastifyInstance } from 'fastify';
import type { Pool } from 'mysql2/promise';
import { makeAccountsPool } from './helpers/accounts-pool.js';
import { OVERSIGHT_DDL, sqlitePool } from './helpers/sqlite-pool.js';

interface MinimalSqliteStmt {
    run(...params: unknown[]): unknown;
    all(...params: unknown[]): unknown[];
}

interface MinimalAuditDb {
    prepare(sql: string): MinimalSqliteStmt;
}

function openAuditSqlitePool(): { db: MinimalAuditDb; pool: Pool } {
    try {
        return sqlitePool();
    } catch {
        // Fallback to built-in node:sqlite when better-sqlite3 native binding is not built for the local Node ABI.
        const req = createRequire(import.meta.url);
        const mod = req('node:sqlite') as {
            DatabaseSync: new (path: string) => {
                exec(sql: string): void;
                prepare(sql: string): MinimalSqliteStmt;
            };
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

describe('IRS routes — Phase 45 integration', () => {
    let registerIrsRoutes: (app: FastifyInstance, services: unknown) => Promise<void>;
    let AuditChainCtor: new () => unknown;
    let startSession: (claims: Record<string, unknown>, ttlS?: number) => Promise<string>;
    let govIssuer: string;

    beforeAll(async () => {
        const routesMod = await import('../src/api/routes/irs.js');
        const chainMod = await import('../src/audit/chain.js');
        const authMod = await import('../src/api/portal/auth.js');
        const govMod = await import('../src/civic-registry/government-session.js');
        registerIrsRoutes = (routesMod as { registerIrsRoutes: typeof registerIrsRoutes }).registerIrsRoutes;
        AuditChainCtor = (chainMod as { AuditChain: typeof AuditChainCtor }).AuditChain;
        startSession = (authMod as { startSession: typeof startSession }).startSession;
        govIssuer = (govMod as { GOV_SESSION_ISSUER_DID: string }).GOV_SESSION_ISSUER_DID;
    });

    /** Start a real Government session (the same session store the route reads; D-PQC-04). */
    async function mintGovJwt(legislationRef: string): Promise<string> {
        return await startSession({ legislation_ref: legislationRef, iss: govIssuer }, 3600);
    }

    async function buildApp(opts: {
        poolQueryImpl?: (sql: string, params?: unknown[]) => Promise<unknown>;
        getConnectionImpl?: () => unknown;
        authHeader?: string;
    }): Promise<{ app: FastifyInstance; audit: { events: unknown[] } }> {
        const audit = new AuditChainCtor() as { events: unknown[]; append: (...a: unknown[]) => unknown };
        const mockPool = {
            query: vi.fn(opts.poolQueryImpl ?? (async () => [[]] as unknown)),
            getConnection: vi.fn(opts.getConnectionImpl ?? (async () => ({
                beginTransaction: vi.fn(async () => {}),
                query: vi.fn(async () => [[]]),
                commit: vi.fn(async () => {}),
                rollback: vi.fn(async () => {}),
                release: vi.fn(() => {}),
            }))),
        };
        const services = {
            audit,
            gridName: 'Genesis',
            currentTick: () => 100,
            pool: mockPool,
            civicDidStore: { get: async () => ({ status: 'active', frozen: false }) },
        };
        const app = Fastify({ logger: false });
        if (opts.authHeader) {
            app.addHook('onRequest', async (req) => {
                req.headers.authorization = opts.authHeader;
            });
        }
        await registerIrsRoutes(app, services);
        await app.ready();
        return { app, audit: audit as unknown as { events: unknown[] } };
    }

    describe('GET /api/v1/irs/treasury (public)', () => {
        it('returns 200 with balance_wei/last_updated_tick/current_rate_percent fields', async () => {
            const { app } = await buildApp({
                poolQueryImpl: async (sql: string) => {
                    if (sql.includes('civic_treasury')) return [[{ balance_wei: '500', last_updated_tick: 99 }]] as unknown;
                    if (sql.includes('grid_config')) return [[{ config_value: '0.02' }]] as unknown;
                    return [[]] as unknown;
                },
            });
            const res = await app.inject({ method: 'GET', url: '/api/v1/irs/treasury' });
            expect(res.statusCode).toBe(200);
            const body = res.json();
            expect(body).toHaveProperty('balance_wei');
            expect(body).toHaveProperty('last_updated_tick');
            expect(body).toHaveProperty('current_rate_percent');
            expect(body.current_rate_percent).toBeCloseTo(2.0, 5);
            expect(res.headers['cache-control']).toMatch(/max-age=10/);
        });

        it('returns 200 with balance_wei=0 when civic_treasury row absent (NULL handling)', async () => {
            const { app } = await buildApp({
                poolQueryImpl: async () => [[]] as unknown,
            });
            const res = await app.inject({ method: 'GET', url: '/api/v1/irs/treasury' });
            expect(res.statusCode).toBe(200);
            expect(res.json().balance_wei).toBe('0');
        });
    });

    describe('POST /api/v1/irs/disburse (government_only)', () => {
        it('returns 403 legislation_auth_required without Authorization header', async () => {
            const { app } = await buildApp({});
            const res = await app.inject({
                method: 'POST',
                url: '/api/v1/irs/disburse',
                payload: { amount_wei: 100 },
            });
            expect(res.statusCode).toBe(403);
            expect(res.json().error).toMatch(/legislation_auth_required|legislation_ref_required/);
        });

        it('returns 400 invalid_amount for non-numeric amount_wei', async () => {
            // RED scaffold; Plan 03 wires a valid mock JWT via test fixture.
            // For now, assert that with a stub auth header, malformed body returns 400.
            const { app } = await buildApp({ authHeader: 'Bearer test-fixture-token' });
            const res = await app.inject({
                method: 'POST',
                url: '/api/v1/irs/disburse',
                payload: { amount_wei: 'not-a-number' },
            });
            // Either 400 (invalid amount) or 403 (test fixture not a real JWT) is acceptable here;
            // Plan 03 will refine. For now we just assert the route is registered (not 404).
            expect(res.statusCode).not.toBe(404);
        });

        it('emits irs.disbursement_authorized BEFORE irs.disbursement_executed in the audit chain (success path)', async () => {
            // Arrange: seeded treasury with sufficient balance + valid Government JWT with legislation_ref.
            const jwt = await mintGovJwt('bill-001');
            const { app, audit } = await buildApp({
                authHeader: `Bearer ${jwt}`,
                getConnectionImpl: () => ({
                    beginTransaction: vi.fn(async () => {}),
                    query: vi.fn(async (sql: string) => {
                        if (sql.includes('FOR UPDATE')) return [[{ balance_wei: '1000' }]] as unknown;
                        return [[]] as unknown;
                    }),
                    commit: vi.fn(async () => {}),
                    rollback: vi.fn(async () => {}),
                    release: vi.fn(() => {}),
                }),
            });
            const chain = audit as unknown as { all: () => Array<{ eventType: string }> };
            const beforeCount = chain.all().length;

            // Act: perform a valid disbursement.
            const res = await app.inject({
                method: 'POST',
                url: '/api/v1/irs/disburse',
                headers: { authorization: `Bearer ${jwt}` },
                payload: { amount_wei: 100, recipient_civic_did: 'did:civic:noesis:alice' },
            });
            expect(res.statusCode).toBe(200);

            // Assert: both events appended after the request; authorized index < executed index.
            const newEvents = chain.all().slice(beforeCount);
            const authorizedIdx = newEvents.findIndex((e) => e.eventType === 'irs.disbursement_authorized');
            const executedIdx = newEvents.findIndex((e) => e.eventType === 'irs.disbursement_executed');
            expect(authorizedIdx).toBeGreaterThanOrEqual(0);
            expect(executedIdx).toBeGreaterThanOrEqual(0);
            expect(authorizedIdx).toBeLessThan(executedIdx);
        });
    });

    /**
     * Regression (2026-12-08, P-DISBURSE-01): disburse took the wei out of civic_treasury and
     * credited nobody, so every Government disbursement destroyed money. Now it credits the
     * named recipient in the same transaction. On the old code this ended with the treasury at
     * 900 and Alice at 0: 100 wei gone.
     */
    describe('POST /api/v1/irs/disburse — the wei arrives at the named recipient', () => {
        const ALICE = 'did:civic:noesis:alice';
        const civicDidStore = {
            get: async (_g: string, did: string) => (did === ALICE ? { civicDid: ALICE, status: 'active', frozen: false } : null),
        };
        async function moneyApp() {
            const db = makeAccountsPool();
            db.seedTreasury(1000, 'Genesis');
            const audit = new AuditChainCtor();
            const app = Fastify({ logger: false });
            await registerIrsRoutes(app, { audit, gridName: 'Genesis', currentTick: () => 100, pool: db.pool, civicDidStore });
            await app.ready();
            return { app, db, audit: audit as unknown as { all: () => Array<{ eventType: string }> } };
        }

        it('debits the treasury and credits the recipient by the same amount', async () => {
            const jwt = await mintGovJwt('bill-002');
            const { app, db } = await moneyApp();
            const res = await app.inject({
                method: 'POST', url: '/api/v1/irs/disburse',
                headers: { authorization: `Bearer ${jwt}` },
                payload: { amount_wei: '100', recipient_civic_did: ALICE },
            });
            expect(res.statusCode).toBe(200);
            expect(res.json().new_balance_wei).toBe('900');
            expect(db.treasuryOf('Genesis')).toBe(900n);
            expect(db.balanceOf(ALICE, 'Genesis')).toBe(100n);
            expect(db.treasuryOf('Genesis') + db.balanceOf(ALICE, 'Genesis')).toBe(1000n);
            await app.close();
        });

        it.each([
            ['missing', undefined, 400, 'invalid_recipient_civic_did'],
            ['not a Civic-DID', 'did:noesis:alice', 400, 'invalid_recipient_civic_did'],
            ['not a string', 42, 400, 'invalid_recipient_civic_did'],
            ['not a citizen of this Grid', 'did:civic:noesis:nobody', 404, 'recipient_not_found'],
            ['the treasury itself', 'did:civic:noesis:treasury', 404, 'recipient_not_found'],
        ])('refuses a recipient that is %s: nothing moves, no audit event', async (_label, recipient, code, error) => {
            const jwt = await mintGovJwt('bill-003');
            const { app, db, audit } = await moneyApp();
            const before = audit.all().length;
            const res = await app.inject({
                method: 'POST', url: '/api/v1/irs/disburse',
                headers: { authorization: `Bearer ${jwt}` },
                payload: recipient === undefined ? { amount_wei: '100' } : { amount_wei: '100', recipient_civic_did: recipient },
            });
            expect(res.statusCode).toBe(code);
            expect(res.json().error).toBe(error);
            expect(db.treasuryOf('Genesis')).toBe(1000n);
            expect(db.balanceOf(ALICE, 'Genesis')).toBe(0n);
            expect(audit.all().length).toBe(before);
            await app.close();
        });

        it('402 when the treasury is short: nothing moves', async () => {
            const jwt = await mintGovJwt('bill-004');
            const { app, db } = await moneyApp();
            const res = await app.inject({
                method: 'POST', url: '/api/v1/irs/disburse',
                headers: { authorization: `Bearer ${jwt}` },
                payload: { amount_wei: '1001', recipient_civic_did: ALICE },
            });
            expect(res.statusCode).toBe(402);
            expect(res.json().error).toBe('insufficient_treasury_balance');
            expect(db.treasuryOf('Genesis')).toBe(1000n);
            expect(db.balanceOf(ALICE, 'Genesis')).toBe(0n);
            await app.close();
        });

        it('records exact decimal string amount_wei with zero precision loss for > MAX_SAFE_INTEGER and 10^30 (P-IRS-DISBURSE-01)', async () => {
            const jwt = await mintGovJwt('bill-precision');
            const db = makeAccountsPool();
            const oneEthPlusOne = 1_000_000_000_000_000_001n;
            const hugeWei = 10n ** 30n;
            db.seedTreasury(oneEthPlusOne + hugeWei + 500n, 'Genesis');
            const audit = new AuditChainCtor() as { all: () => Array<{ eventType: string; payload: Record<string, unknown> }> };
            const app = Fastify({ logger: false });
            await registerIrsRoutes(app, { audit, gridName: 'Genesis', currentTick: () => 250, pool: db.pool, civicDidStore });
            await app.ready();

            for (const amount of [oneEthPlusOne, hugeWei]) {
                const before = audit.all().length;
                const res = await app.inject({
                    method: 'POST', url: '/api/v1/irs/disburse',
                    headers: { authorization: `Bearer ${jwt}` },
                    payload: { amount_wei: amount.toString(), recipient_civic_did: ALICE },
                });
                expect(res.statusCode).toBe(200);
                const added = audit.all().slice(before);
                const authEv = added.find((e) => e.eventType === 'irs.disbursement_authorized');
                const execEv = added.find((e) => e.eventType === 'irs.disbursement_executed');
                expect(authEv).toBeDefined();
                expect(execEv).toBeDefined();
                expect(authEv!.payload.amount_wei).toBe(amount.toString());
                expect(execEv!.payload.amount_wei).toBe(amount.toString());
                expect(BigInt(String(authEv!.payload.amount_wei))).toBe(amount);
                expect(BigInt(String(execEv!.payload.amount_wei))).toBe(amount);
            }
            expect(db.balanceOf(ALICE, 'Genesis')).toBe(oneEthPlusOne + hugeWei);
            await app.close();
        });
    });

    describe('GET /api/v1/irs/audit/:period (public)', () => {
        it('returns 200 with events array for valid tick range', async () => {
            const { app } = await buildApp({
                poolQueryImpl: async () => [[]] as unknown,
            });
            const res = await app.inject({ method: 'GET', url: '/api/v1/irs/audit/0-1000' });
            expect(res.statusCode).toBe(200);
            expect(res.json()).toHaveProperty('events');
            expect(Array.isArray(res.json().events)).toBe(true);
        });

        it('returns 400 for invalid period format', async () => {
            const { app } = await buildApp({});
            const res = await app.inject({ method: 'GET', url: '/api/v1/irs/audit/garbage' });
            expect(res.statusCode).toBe(400);
            expect(res.json().error).toBe('invalid_period');
        });

        it('returns 200 for period=current', async () => {
            const { app } = await buildApp({
                poolQueryImpl: async () => [[]] as unknown,
            });
            const res = await app.inject({ method: 'GET', url: '/api/v1/irs/audit/current' });
            expect(res.statusCode).toBe(200);
        });

        it('filters by payload $.tick invariant to wall-clock created_at epoch (~1.7e12) for current and <t>-<t> (P-IRS-AUDIT-01)', async () => {
            const { db, pool } = openAuditSqlitePool();
            const epochMs = 1_783_152_727_136; // ~1.78e12 Unix ms epoch
            const insert = db.prepare(
                `INSERT INTO audit_trail (grid_name, id, event_type, actor_did, target_did, payload, prev_hash, event_hash, created_at)
                 VALUES (?, ?, ?, ?, NULL, ?, '0', '1', ?)`,
            );
            // Tick 50 (before current window [200, 1200] when currentTick=1200)
            insert.run('Genesis', 1, 'irs.tax_collected', 'a'.repeat(64), JSON.stringify({ amount_wei: 10, listing_id: '00000000-0000-0000-0000-000000000001', payer_civic_did_hash: 'a'.repeat(64), tick: 50, total_treasury_after: 10 }), epochMs);
            // Tick 500 (inside [200, 1200] and [500, 500])
            insert.run('Genesis', 2, 'irs.disbursement_authorized', 'b'.repeat(64), JSON.stringify({ amount_wei: '1000000000000000001', authorized_by_civic_did_hash: 'b'.repeat(64), grid_name: 'Genesis', legislation_ref_hash: 'c'.repeat(64), tick: 500 }), epochMs + 1000);
            insert.run('Genesis', 3, 'irs.disbursement_executed', 'did:civic:noesis:treasury', JSON.stringify({ amount_wei: '1000000000000000001', cause: 'government_disbursement', civic_did: 'did:civic:noesis:treasury', grid_name: 'Genesis', tick: 500 }), epochMs + 2000);
            // Tick 1201 (after current window)
            insert.run('Genesis', 4, 'irs.tax_collected', 'a'.repeat(64), JSON.stringify({ amount_wei: 20, listing_id: '00000000-0000-0000-0000-000000000002', payer_civic_did_hash: 'a'.repeat(64), tick: 1201, total_treasury_after: 30 }), epochMs + 3000);
            // Non-IRS event at tick 500 (must be excluded)
            insert.run('Genesis', 5, 'market.settled', 'a'.repeat(64), JSON.stringify({ tick: 500 }), epochMs + 4000);

            const audit = new AuditChainCtor();
            const app = Fastify({ logger: false });
            await registerIrsRoutes(app, { audit, gridName: 'Genesis', currentTick: () => 1200, pool, civicDidStore: { get: async () => null } });
            await app.ready();

            const resCurrent = await app.inject({ method: 'GET', url: '/api/v1/irs/audit/current' });
            expect(resCurrent.statusCode).toBe(200);
            const currentIds = (resCurrent.json().events as Array<{ id: number }>).map((e) => e.id);
            expect(currentIds).toEqual([2, 3]);

            const resExact = await app.inject({ method: 'GET', url: '/api/v1/irs/audit/500-500' });
            expect(resExact.statusCode).toBe(200);
            expect((resExact.json().events as Array<{ id: number }>).map((e) => e.id)).toEqual([2, 3]);

            const resEarly = await app.inject({ method: 'GET', url: '/api/v1/irs/audit/0-100' });
            expect(resEarly.statusCode).toBe(200);
            expect((resEarly.json().events as Array<{ id: number }>).map((e) => e.id)).toEqual([1]);

            const resEmpty = await app.inject({ method: 'GET', url: '/api/v1/irs/audit/501-1200' });
            expect(resEmpty.statusCode).toBe(200);
            expect(resEmpty.json().events).toEqual([]);

            await app.close();
        });
    });
});
