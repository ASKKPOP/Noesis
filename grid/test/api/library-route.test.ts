/**
 * Phase 48 Library v3 (Plan 1) — reading room + contribute/cite routes.
 *
 *   GET  /api/v1/library/entries          (public)
 *   GET  /api/v1/library/entries/:entryId (public)
 *   POST /api/v1/library/contribute       (civic_did_required + K=3 quota)
 *   POST /api/v1/library/cite             (civic_did_required)
 */
import { describe, it, expect, vi } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import type { Pool, RowDataPacket } from 'mysql2/promise';
import { AuditChain } from '../../src/audit/chain.js';
import { registerLibraryRoutes } from '../../src/api/routes/library.js';
import type { GridServices } from '../../src/api/server.js';
import type { DIDContext } from '../../src/api/preHandlers/types.js';
import { startSession } from '../../src/api/portal/auth.js';
import { GOV_SESSION_ISSUER_DID } from '../../src/civic-registry/government-session.js';
import { makeAccountsPool } from '../helpers/accounts-pool.js';

let govLegJwtPromise: Promise<string> | null = null;
const getGovLegJwt = (): Promise<string> => {
    govLegJwtPromise ??= startSession({ iss: GOV_SESSION_ISSUER_DID, legislation_ref: 'bill-curator-pay' }, 3600);
    return govLegJwtPromise;
};

const ALICE = 'did:civic:noesis:alice';
const aliceCtx = (): DIDContext => ({ did: ALICE, tier: 'civic_member' });
const HASH = 'a'.repeat(64);

/** This Grid's registry: every Civic-DID in force except the ones named frozen. */
const registry = (frozen: string[] = []) => ({
    get: async (_g: string, did: string) => ({ status: 'active', frozen: frozen.includes(did) }),
});

function app(opts: { ctx?: DIDContext | null; rows?: unknown[]; treasuryBios?: string; gridName?: string }): FastifyInstance {
    const conn = {
        beginTransaction: vi.fn(async () => {}),
        query: vi.fn(async () => [[{ balance_wei: opts.treasuryBios ?? '1000000' }]]),
        commit: vi.fn(async () => {}), rollback: vi.fn(async () => {}), release: vi.fn(() => {}),
    };
    const pool = {
        query: vi.fn().mockResolvedValue([(opts.rows ?? []) as RowDataPacket[], {}]),
        getConnection: vi.fn(async () => conn),
    } as unknown as Pool;
    const services = { gridName: opts.gridName ?? 'genesis', currentTick: () => 5, pool, audit: new AuditChain(), civicDidStore: registry() } as unknown as GridServices;
    const a = Fastify({ logger: false });
    if (opts.ctx !== undefined) {
        a.addHook('onRequest', async (req) => {
            req.didContext = opts.ctx ?? undefined;
            if (opts.ctx?.tier === 'government' && req.headers.authorization === undefined) {
                req.headers.authorization = `Bearer ${await getGovLegJwt()}`;
            }
        });
    }
    registerLibraryRoutes(a, services);
    return a;
}

describe('GET /api/v1/library/entries (public reading room)', () => {
    it('finds and opens the Genesis research packet through the existing reading-room calls', async () => {
        const a = app({ ctx: null });
        const other = app({ ctx: null, gridName: 'other' });
        try {
            const path = '/api/v1/library/entries?category=synthesis&search=battery&limit=1';
            const list = await a.inject(path);
            expect(list.statusCode).toBe(200);
            const { entries } = list.json();
            expect(entries).toHaveLength(1);
            expect(entries[0]).toMatchObject({ publisher: 'Genesis Library' });
            expect(entries[0]).not.toHaveProperty('body');
            expect(entries[0]).not.toHaveProperty('contributor_civic_did');
            const detail = `/api/v1/library/entries/${entries[0].entry_id}`;
            const content = await a.inject(detail);
            expect(content.statusCode).toBe(200);
            expect(content.json().entry).toMatchObject(entries[0]);
            expect(content.json().entry.body).toContain('https://doi.org/10.1126/sciadv.adx0930');
            expect((await other.inject(path)).json().entries).toEqual([]);
            expect((await other.inject(detail)).statusCode).toBe(404);
        } finally {
            await a.close();
            await other.close();
        }
    });

    it('finds the Genesis packet by topical phrases used for each research track', async () => {
        const a = app({ ctx: null });
        try {
            for (const query of [
                'Dongguk lithium vanadium oxide thin-film anode-less',
                'crack-resistant silicon-anode electrolyte controls',
                'direct cathode regeneration of spent NCM622',
                'KAIST battery AI engineering and factory manufacturing',
            ]) {
                const path = `/api/v1/library/entries?search=${encodeURIComponent(query)}&limit=1`;
                const response = await a.inject(path);
                expect(response.statusCode).toBe(200);
                expect(response.json().entries[0]?.entry_id, query).toBe('genesis-battery-sources-2026-12-13');
            }
            const unrelated = await a.inject('/api/v1/library/entries?search=Grid%20settlement%20rules&limit=1');
            expect(unrelated.json().entries).toEqual([]);
        } finally {
            await a.close();
        }
    });

    it('returns published entries (no auth needed)', async () => {
        const a = app({ ctx: null, rows: [{ entry_id: 'e1', title: 'On Minds', category: 'synthesis', contributor_civic_did: ALICE, citation_count: 0, contributed_tick: 1, content_hash: 'b'.repeat(64) }] });
        const res = await a.inject({ method: 'GET', url: '/api/v1/library/entries?category=synthesis&search=On%20Minds' });
        expect(res.statusCode).toBe(200);
        expect(res.json().count).toBe(1);
        await a.close();
    });
});

describe('GET /api/v1/library/entries/:id', () => {
    it('200 with full content for a published entry', async () => {
        const a = app({ ctx: null, rows: [{ entry_id: 'e1', title: 'T', body: 'full', category: 'synthesis', status: 'published', contributor_civic_did: ALICE, citation_count: 0, contributed_tick: 1, content_hash: 'b'.repeat(64) }] });
        const res = await a.inject({ method: 'GET', url: '/api/v1/library/entries/e1' });
        expect(res.statusCode).toBe(200);
        expect(res.json().entry.body).toBe('full');
        await a.close();
    });
    it('404 for an unknown entry', async () => {
        const a = app({ ctx: null, rows: [] });
        const res = await a.inject({ method: 'GET', url: '/api/v1/library/entries/nope' });
        expect(res.statusCode).toBe(404);
        await a.close();
    });
});

describe('POST /api/v1/library/contribute (CIVLIB-02)', () => {
    it('201 for a valid Civic-DID contribution', async () => {
        const a = app({ ctx: aliceCtx() });
        const res = await a.inject({ method: 'POST', url: '/api/v1/library/contribute', payload: { title: 'On Minds', body: 'A study.', category: 'observation' } });
        expect(res.statusCode).toBe(201);
        expect(res.json().entry_id).toMatch(/^[0-9a-f-]{36}$/i);
        await a.close();
    });
    it('401 without a Civic-DID', async () => {
        const a = app({ ctx: null });
        const res = await a.inject({ method: 'POST', url: '/api/v1/library/contribute', payload: { title: 'x', body: 'y', category: 'observation' } });
        expect(res.statusCode).toBe(401);
        await a.close();
    });
    it('400 on an invalid category', async () => {
        const a = app({ ctx: aliceCtx() });
        const res = await a.inject({ method: 'POST', url: '/api/v1/library/contribute', payload: { title: 'x', body: 'y', category: 'spicy' } });
        expect(res.statusCode).toBe(400);
        await a.close();
    });
    it('429 once the K=3 epoch quota is exhausted', async () => {
        const a = app({ ctx: aliceCtx() });
        const post = () => a.inject({ method: 'POST', url: '/api/v1/library/contribute', payload: { title: 'x', body: 'y', category: 'observation' } });
        expect((await post()).statusCode).toBe(201);
        expect((await post()).statusCode).toBe(201);
        expect((await post()).statusCode).toBe(201);
        expect((await post()).statusCode).toBe(429); // 4th in the same epoch
        await a.close();
    });
});

describe('POST /api/v1/library/cite (CIVLIB-02)', () => {
    it('200 for a valid citation', async () => {
        const a = app({ ctx: aliceCtx(), rows: [{ contributor_civic_did: 'did:civic:noesis:bob' }] });
        const res = await a.inject({ method: 'POST', url: '/api/v1/library/cite', payload: { content_hash: HASH } });
        expect(res.statusCode).toBe(200);
        await a.close();
    });
    it('404 when the cited entry does not exist', async () => {
        const a = app({ ctx: aliceCtx(), rows: [] });
        const res = await a.inject({ method: 'POST', url: '/api/v1/library/cite', payload: { content_hash: HASH } });
        expect(res.statusCode).toBe(404);
        await a.close();
    });
    it('409 when citing own entry (self-citation forbidden)', async () => {
        const a = app({ ctx: aliceCtx(), rows: [{ contributor_civic_did: ALICE }] });
        const res = await a.inject({ method: 'POST', url: '/api/v1/library/cite', payload: { content_hash: HASH } });
        expect(res.statusCode).toBe(409);
        await a.close();
    });
    it('400 on an invalid content_hash', async () => {
        const a = app({ ctx: aliceCtx() });
        const res = await a.inject({ method: 'POST', url: '/api/v1/library/cite', payload: { content_hash: 'short' } });
        expect(res.statusCode).toBe(400);
        await a.close();
    });
});

const govCtx = (): DIDContext => ({ did: 'did:gov:noesis:session', tier: 'government' });
const ENTRY = '99999999-9999-4999-8999-999999999999';

describe('Library curation (CIVLIB-03)', () => {
    it('201 — Government elects curators', async () => {
        const a = app({ ctx: govCtx() });
        const res = await a.inject({ method: 'POST', url: '/api/v1/library/curators/elect', payload: { curators: [ALICE], term_ticks: 1000 } });
        expect(res.statusCode).toBe(201);
        expect(res.json().elected).toBe(1);
        await a.close();
    });
    it('403 — a civic member cannot elect curators', async () => {
        const a = app({ ctx: aliceCtx() });
        const res = await a.inject({ method: 'POST', url: '/api/v1/library/curators/elect', payload: { curators: [ALICE] } });
        expect(res.statusCode).toBe(403);
        await a.close();
    });
    it('GET /curators is public', async () => {
        const a = app({ ctx: null, rows: [{ curator_civic_did: ALICE, term_start_tick: 1, term_end_tick: 100, status: 'active' }] });
        const res = await a.inject({ method: 'GET', url: '/api/v1/library/curators' });
        expect(res.statusCode).toBe(200);
        expect(res.json().count).toBe(1);
        await a.close();
    });
    it('200 — an active curator pins an entry', async () => {
        const a = app({ ctx: aliceCtx(), rows: [{ '1': 1 }] }); // isActiveCurator → truthy
        const res = await a.inject({ method: 'POST', url: `/api/v1/library/curate/${ENTRY}`, payload: { action: 'pin' } });
        expect(res.statusCode).toBe(200);
        await a.close();
    });
    it('403 — a non-curator civic member cannot curate', async () => {
        const a = app({ ctx: aliceCtx(), rows: [] }); // isActiveCurator → false
        const res = await a.inject({ method: 'POST', url: `/api/v1/library/curate/${ENTRY}`, payload: { action: 'pin' } });
        expect(res.statusCode).toBe(403);
        expect(res.json().error).toBe('not_a_curator');
        await a.close();
    });
    it('400 — invalid curate action', async () => {
        const a = app({ ctx: aliceCtx(), rows: [{ '1': 1 }] });
        const res = await a.inject({ method: 'POST', url: `/api/v1/library/curate/${ENTRY}`, payload: { action: 'delete' } });
        expect(res.statusCode).toBe(400);
        await a.close();
    });
});

describe('POST /api/v1/library/curators/pay (CIVLIB-04 — reuses IRS disburse)', () => {
    it('200 — Government pays the active council from the treasury', async () => {
        const a = app({ ctx: govCtx(), rows: [{ curator_civic_did: ALICE, term_start_tick: 1, term_end_tick: 100, status: 'active' }], treasuryBios: '1000000' });
        const res = await a.inject({ method: 'POST', url: '/api/v1/library/curators/pay', payload: { rate_bios: '500' } });
        expect(res.statusCode).toBe(200);
        expect(res.json().paid).toBe(1);
        expect(res.json().total_bios).toBe('500');
        await a.close();
    });
    it('403 — a civic member cannot pay curators', async () => {
        const a = app({ ctx: aliceCtx(), rows: [{ curator_civic_did: ALICE, status: 'active' }] });
        const res = await a.inject({ method: 'POST', url: '/api/v1/library/curators/pay', payload: { rate_bios: '500' } });
        expect(res.statusCode).toBe(403);
        await a.close();
    });
    it('400 — no active curators to pay', async () => {
        const a = app({ ctx: govCtx(), rows: [] });
        const res = await a.inject({ method: 'POST', url: '/api/v1/library/curators/pay', payload: { rate_bios: '500' } });
        expect(res.statusCode).toBe(400);
        await a.close();
    });
    it('402 — insufficient treasury balance', async () => {
        const a = app({ ctx: govCtx(), rows: [{ curator_civic_did: ALICE, status: 'active' }], treasuryBios: '100' });
        const res = await a.inject({ method: 'POST', url: '/api/v1/library/curators/pay', payload: { rate_bios: '500' } });
        expect(res.statusCode).toBe(402);
        await a.close();
    });
});

/**
 * Regression (2026-12-08, P-DISBURSE-05): curator pay took the rate out of civic_treasury once
 * per curator and credited nobody, so the whole pay run was destroyed wei. Each curator's own
 * account now receives the pay. On the old code both curators ended at 0.
 *
 * Regression (2026-12-08, P-DISBURSE-06, -07): the pay ran one transaction per curator, so a 402
 * part-way left the first curators paid and a retry paid them again; and a curator's Civic-DID was
 * never checked against the registry. The pay is now one transaction, all curators or none, and a
 * curator not in force refuses the whole pay before anything moves.
 */
describe('POST /api/v1/library/curators/pay — each curator receives the pay', () => {
    const BOB = 'did:civic:noesis:bob';
    function moneyApp(treasury: bigint, frozen: string[] = []) {
        const db = makeAccountsPool({
            otherQuery: (sql) => (/FROM library_curators/.test(sql)
                ? [[{ curator_civic_did: ALICE, status: 'active' }, { curator_civic_did: BOB, status: 'active' }], {}]
                : [[], {}]),
        });
        db.seedTreasury(treasury);
        const audit = new AuditChain();
        const services = { gridName: 'genesis', currentTick: () => 5, pool: db.pool, audit, civicDidStore: registry(frozen) } as unknown as GridServices;
        const a = Fastify({ logger: false });
        a.addHook('onRequest', async (req) => {
            req.didContext = govCtx();
            if (req.headers.authorization === undefined) {
                req.headers.authorization = `Bearer ${await getGovLegJwt()}`;
            }
        });
        registerLibraryRoutes(a, services);
        return { a, db, audit };
    }
    it('pays every curator into their own account; the total is unchanged', async () => {
        const { a, db } = moneyApp(1000n);
        const res = await a.inject({ method: 'POST', url: '/api/v1/library/curators/pay', payload: { rate_bios: '300' } });
        expect(res.statusCode).toBe(200);
        expect(res.json().paid).toBe(2);
        expect(db.balanceOf(ALICE)).toBe(300n);
        expect(db.balanceOf(BOB)).toBe(300n);
        expect(db.treasuryOf()).toBe(400n);
        await a.close();
    });
    it('402 when the treasury covers one curator but not both: nobody is paid, a retry pays each once', async () => {
        const { a, db, audit } = moneyApp(500n);
        const res = await a.inject({ method: 'POST', url: '/api/v1/library/curators/pay', payload: { rate_bios: '300' } });
        expect(res.statusCode).toBe(402);
        expect(res.json()).toEqual({ error: 'insufficient_treasury_balance', paid: 0 });
        expect(db.balanceOf(ALICE)).toBe(0n);
        expect(db.balanceOf(BOB)).toBe(0n);
        expect(db.treasuryOf()).toBe(500n);
        expect(audit.query({ eventType: 'irs.disbursement_authorized' }).length).toBe(0);
        expect(audit.query({ eventType: 'irs.disbursement_executed' }).length).toBe(0);
        db.seedTreasury(600n);
        const retry = await a.inject({ method: 'POST', url: '/api/v1/library/curators/pay', payload: { rate_bios: '300' } });
        expect(retry.statusCode).toBe(200);
        expect(db.balanceOf(ALICE)).toBe(300n);
        expect(db.balanceOf(BOB)).toBe(300n);
        expect(db.treasuryOf()).toBe(0n);
        await a.close();
    });
    it('404 when one curator is frozen: nobody is paid and no audit event is written', async () => {
        const { a, db, audit } = moneyApp(1000n, [BOB]);
        const res = await a.inject({ method: 'POST', url: '/api/v1/library/curators/pay', payload: { rate_bios: '300' } });
        expect(res.statusCode).toBe(404);
        expect(res.json()).toEqual({ error: 'recipient_not_found' });
        expect(db.balanceOf(ALICE)).toBe(0n);
        expect(db.treasuryOf()).toBe(1000n);
        expect(audit.all().length).toBe(0);
        await a.close();
    });
});

/**
 * Regression (2026-12-13, P-LIB-CURATOR-01/02): listCurators() previously omitted `term_end_tick > ?`,
 * so expired curators were still listed and paid, and a frozen/revoked expired curator permanently
 * DoSed payroll for active curators.
 */
describe('Library curator term-expiry filter (P-LIB-CURATOR-01/02)', () => {
    const BOB = 'did:civic:noesis:bob';
    interface CuratorRec { curator_civic_did: string; term_start_tick: number; term_end_tick: number; status: 'active' | 'expired'; }
    function termAwareApp(opts: { curators: CuratorRec[]; currentTick: number; treasury: bigint; frozen?: string[] }) {
        const db = makeAccountsPool({
            otherQuery: (sql, params) => {
                if (/FROM library_curators/i.test(sql)) {
                    const hasTermFilter = /term_end_tick\s*>\s*\?/i.test(sql);
                    const tickParam = hasTermFilter ? Number((params ?? [])[1]) : -Infinity;
                    const rows = opts.curators.filter((c) => c.status === 'active' && (!hasTermFilter || c.term_end_tick > tickParam));
                    return [rows as unknown as RowDataPacket[], {}];
                }
                return [[], {}];
            },
        });
        db.seedTreasury(opts.treasury);
        const audit = new AuditChain();
        const services = {
            gridName: 'genesis',
            currentTick: () => opts.currentTick,
            pool: db.pool,
            audit,
            civicDidStore: registry(opts.frozen ?? []),
        } as unknown as GridServices;
        const a = Fastify({ logger: false });
        a.addHook('onRequest', async (req) => {
            req.didContext = govCtx();
            if (req.headers.authorization === undefined) {
                req.headers.authorization = `Bearer ${await getGovLegJwt()}`;
            }
        });
        registerLibraryRoutes(a, services);
        return { a, db, audit };
    }

    it('excludes expired curators (currentTick >= term_end_tick) from GET /curators and never pays them', async () => {
        const { a, db } = termAwareApp({
            curators: [
                { curator_civic_did: ALICE, term_start_tick: 1, term_end_tick: 100, status: 'active' },
                { curator_civic_did: BOB, term_start_tick: 1, term_end_tick: 50, status: 'active' }, // expired at tick 50
            ],
            currentTick: 50,
            treasury: 1000n,
        });
        const listRes = await a.inject({ method: 'GET', url: '/api/v1/library/curators' });
        expect(listRes.statusCode).toBe(200);
        expect(listRes.json().curators.map((c: { curator_civic_did: string }) => c.curator_civic_did)).toEqual([ALICE]);

        const payRes = await a.inject({ method: 'POST', url: '/api/v1/library/curators/pay', payload: { rate_bios: '250' } });
        expect(payRes.statusCode).toBe(200);
        expect(payRes.json().paid).toBe(1);
        expect(db.balanceOf(ALICE)).toBe(250n);
        expect(db.balanceOf(BOB)).toBe(0n);
        expect(db.treasuryOf()).toBe(750n);
        await a.close();
    });

    it('a frozen/revoked expired curator does NOT block active curators from being paid', async () => {
        const { a, db } = termAwareApp({
            curators: [
                { curator_civic_did: ALICE, term_start_tick: 10, term_end_tick: 200, status: 'active' },
                { curator_civic_did: BOB, term_start_tick: 1, term_end_tick: 40, status: 'active' }, // expired & frozen
            ],
            currentTick: 50,
            treasury: 1000n,
            frozen: [BOB],
        });
        const payRes = await a.inject({ method: 'POST', url: '/api/v1/library/curators/pay', payload: { rate_bios: '300' } });
        expect(payRes.statusCode).toBe(200);
        expect(payRes.json().paid).toBe(1);
        expect(db.balanceOf(ALICE)).toBe(300n);
        expect(db.balanceOf(BOB)).toBe(0n);
        expect(db.treasuryOf()).toBe(700n);
        await a.close();
    });
});
