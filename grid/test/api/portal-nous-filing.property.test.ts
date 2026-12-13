/**
 * P-NFILE-01, P-NFILE-02, P-NFILE-03 — filing a Nous for Portal registration, on the real route
 * (POST /api/v1/portal/nous/:nousId/registration) with the Grid registry wired in:
 *   01  the answer is decided by the DID's shape, the Brain key, ownership, the founding rule, the
 *       filer's citizenship, an existing Civic-DID and a live registration, in that order — and is
 *       the same whatever the Grid registry holds for the Nous (nothing, active, suspended, exiled,
 *       deleted);
 *   02  a founding Nous (sophia | hermes | themis) is never filed by a non-operator;
 *   03  a visitor's new Nous (no registry record) that is filed and passed reaches an approval
 *       bound to its Brain key, and its first act is then owed a new place (spawn).
 * Civic-DID issuance follows from these, so run with 10 seeds (NFILE_SEED), 10,000 cases each.
 */
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import fc from 'fast-check';
import Fastify, { type FastifyInstance } from 'fastify';
import fastifyCookie from '@fastify/cookie';
import type { Pool } from 'mysql2/promise';
import { registerPortalNousRegistrationRoutes } from '../../src/api/routes/portal-nous-registration.js';
import { NousRegistrationStore } from '../../src/portal-workflows/nous-registration-store.js';
import { placeDecision } from '../../src/integration/first-act-place.js';
import { COOKIE_NAME, startSession } from '../../src/api/portal/auth.js';
import { AuditChain } from '../../src/audit/chain.js';
import type { GridServices } from '../../src/api/server.js';
import type { DIDContext } from '../../src/api/preHandlers/types.js';

const SEED = Number(process.env['NFILE_SEED'] ?? Date.now() % 2147483647);
console.log(`[P-NFILE] seed=${SEED}`);
const RUNS = { numRuns: 10_000, seed: SEED };

const OPERATOR = 'did:noesis:human:email:op';
const VISITOR = 'did:noesis:human:email:visitor';
const REVIEWER: DIDContext = { did: 'did:noesis:human:email:rev', tier: 'human_visitor', operatorDid: 'did:noesis:human:email:rev', operatorTier: 5 } as DIDContext;
const NOUS = [
    'did:noesis:nous:visitor', 'did:noesis:nous:a:b', 'did:noesis:sophia', 'did:noesis:hermes', 'did:noesis:themis',
    'did:noesis:alice', 'did:noesis:human:email:x',
] as const;
const FOUNDING = /^did:noesis:(sophia|hermes|themis)$/;
const WELL_FORMED = /^did:noesis:(nous:[a-z0-9_:-]+|sophia|hermes|themis)$/;
const RECORDS = ['none', 'active', 'suspended', 'exiled', 'deleted'] as const;
type Rec = typeof RECORDS[number];

interface World {
    owned: Array<[string, string]>;
    civic: Record<string, { status: string }>;
    regs: Array<Record<string, unknown>>;
    record: Rec;
}

function makePool(h: { w: World }): Pool {
    const query = vi.fn(async (sql: string, params: unknown[] = []) => {
        const w = h.w;
        if (/FROM nous_sponsors/i.test(sql)) {
            return [w.owned.some(([a, n]) => a === params[1] && n === params[2]) ? [{ '1': 1 }] : [], {}];
        }
        if (/FROM human_users/i.test(sql)) return [[], {}];
        if (/INSERT INTO nous_registrations/i.test(sql)) {
            if (w.regs.some((r) => r.request_id === params[0])) throw Object.assign(new Error('dup'), { code: 'ER_DUP_ENTRY' });
            w.regs.push({ request_id: params[0], nous_type: params[1], registrant_did: params[2], nous_did: params[3], target_grid: params[4], brain_key_x: params[5], brain_pq_kid: params[6], status: 'requested', reason_code: null, filed_tick: params[7] });
            return [[], {}];
        }
        if (/UPDATE nous_registrations/i.test(sql)) {
            const nextStatus = /SET status = '(\w+)'/.exec(sql)![1];
            const expectedStatus = /AND status = '(\w+)'/.exec(sql)?.[1];
            const hasReason = /reason_code = \?/.test(sql);
            const requestId = hasReason ? params[1] : params[0];
            const targetGrid = hasReason ? params[2] : params[1];
            const row = w.regs.find(
                (r) =>
                    r.request_id === requestId &&
                    (targetGrid === undefined || r.target_grid === targetGrid) &&
                    (expectedStatus === undefined || r.status === expectedStatus),
            );
            if (!row) return [{ affectedRows: 0 }, {}];
            row.status = nextStatus;
            if (hasReason) row.reason_code = params[0];
            return [{ affectedRows: 1 }, {}];
        }
        if (/FROM nous_registrations/i.test(sql)) {
            if (/status = 'approved'/.test(sql)) return [w.regs.filter((r) => r.target_grid === params[0] && r.nous_did === params[1] && r.status === 'approved'), {}];
            if (/request_id = \? AND target_grid = \?/.test(sql)) return [w.regs.filter((r) => r.request_id === params[0] && r.target_grid === params[1]), {}];
            if (/request_id = \?/.test(sql)) return [w.regs.filter((r) => r.request_id === params[0]), {}];
            if (/nous_did = \?/.test(sql)) return [w.regs.filter((r) => r.target_grid === params[0] && r.nous_did === params[1] && r.status !== 'rejected'), {}];
            return [params.length === 2 ? w.regs.filter((r) => r.target_grid === params[0] && r.status === params[1]) : w.regs.filter((r) => r.target_grid === params[0]), {}];
        }
        return [[], {}];
    });
    const conn = {
        query,
        beginTransaction: vi.fn().mockResolvedValue(undefined),
        commit: vi.fn().mockResolvedValue(undefined),
        rollback: vi.fn().mockResolvedValue(undefined),
        release: vi.fn(),
    };
    return { query, getConnection: vi.fn().mockResolvedValue(conn) } as unknown as Pool;
}

const h: { w: World; ctx: DIDContext | undefined } = { w: { owned: [], civic: {}, regs: [], record: 'none' }, ctx: undefined };
const pool = makePool(h);
let app: FastifyInstance;
const cookies: Record<string, Record<string, string>> = {};
const PRIOR = process.env['GRID_PORTAL_MANAGER_ENABLED'];

beforeAll(async () => {
    process.env['GRID_PORTAL_MANAGER_ENABLED'] = 'true';
    const services = {
        gridName: 'genesis', currentTick: () => 7, pool, audit: new AuditChain(),
        civicDidStore: { getByExistenceDid: async (_g: string, did: string) => h.w.civic[did] ?? null },
        operatorAllowlist: new Map([[OPERATOR, { operatorId: 'op:1', tier: 5 }]]),
        // The Grid registry IS wired here: what it holds for the Nous must not matter.
        registry: { get: (did: string) => (h.w.record === 'none' ? undefined : { did, status: h.w.record }) },
    } as unknown as GridServices;
    app = Fastify({ logger: false });
    await app.register(fastifyCookie);
    app.addHook('onRequest', async (req) => { req.didContext = h.ctx; });
    registerPortalNousRegistrationRoutes(app, services);
    await app.ready();
    for (const did of [OPERATOR, VISITOR]) {
        const jwt = await startSession({ did }, 3600);
        cookies[did] = { [COOKIE_NAME]: jwt };
    }
});
afterAll(async () => {
    process.env['GRID_PORTAL_MANAGER_ENABLED'] = PRIOR;
    await app.close();
});

const b64url = fc.uint8Array({ minLength: 32, maxLength: 32 }).map((b) => Buffer.from(b).toString('base64url'));

const scenario = fc.record({
    nous: fc.constantFrom(...NOUS),
    filer: fc.constantFrom(OPERATOR, VISITOR),
    owns: fc.boolean(),
    filerCivic: fc.constantFrom('none', 'active', 'revoked'),
    nousCivic: fc.boolean(),
    liveReg: fc.boolean(),
    goodKey: fc.boolean(),
    key: b64url,
    record: fc.constantFrom(...RECORDS),
});
type Scenario = typeof scenario extends fc.Arbitrary<infer T> ? T : never;

function worldOf(s: Scenario, record: Rec): World {
    const civic: World['civic'] = {};
    if (s.filerCivic !== 'none') civic[s.filer] = { status: s.filerCivic };
    if (s.nousCivic) civic[s.nous] = { status: 'active' };
    const regs = s.liveReg
        ? [{ request_id: 'prior', nous_did: s.nous, registrant_did: s.filer, target_grid: 'genesis', status: 'requested', brain_key_x: null }]
        : [];
    return { owned: s.owns ? [[s.filer, s.nous]] : [], civic, regs, record };
}

/** The answer the filing route owes, in its order of checks. The registry plays no part. */
function expected(s: Scenario): { code: number; error?: string } {
    if (!WELL_FORMED.test(s.nous)) return { code: 404, error: 'unknown_nous' };
    if (!s.goodKey) return { code: 400, error: 'invalid_brain_public_key' };
    if (!s.owns) return { code: 403, error: 'not_owner' };
    if (FOUNDING.test(s.nous) && s.filer !== OPERATOR) return { code: 403, error: 'founding_nous_operator_only' };
    if (s.filerCivic !== 'active') return { code: 403, error: 'civic_did_required' };
    if (s.nousCivic) return { code: 409, error: 'already_registered' };
    if (s.liveReg) return { code: 409, error: 'registration_exists' };
    return { code: 201 };
}

async function file(s: Scenario, record: Rec): Promise<{ code: number; error?: string }> {
    h.w = worldOf(s, record);
    h.ctx = undefined;
    const res = await app.inject({
        method: 'POST', url: `/api/v1/portal/nous/${s.nous}/registration`, cookies: cookies[s.filer],
        payload: { brain_public_key_x: s.goodKey ? s.key : 'short' },
    });
    const body = res.json() as { error?: string };
    return res.statusCode === 201 ? { code: 201 } : { code: res.statusCode, error: body.error };
}

describe('P-NFILE — filing a Nous for registration', () => {
    it('P-NFILE-01: the answer follows the checks in order and ignores the Grid registry', async () => {
        await fc.assert(fc.asyncProperty(scenario, async (s) => {
            const want = expected(s);
            expect(await file(s, s.record)).toEqual(want);
            for (const r of RECORDS) expect(await file(s, r)).toEqual(want);
        }), RUNS);
    }, 600_000);

    it('P-NFILE-02: a founding Nous is never filed by a non-operator', async () => {
        const founding = scenario.filter((s) => FOUNDING.test(s.nous) && s.filer !== OPERATOR);
        await fc.assert(fc.asyncProperty(founding, async (s) => {
            expect((await file(s, s.record)).code).not.toBe(201);
        }), RUNS);
    }, 600_000);

    it('P-NFILE-03: a visitor\'s new Nous is filed, passed, approved for its own key, then placed on first act', async () => {
        const name = fc.stringMatching(/^[a-z0-9_-]{1,20}$/);
        await fc.assert(fc.asyncProperty(name, b64url, async (n, key) => {
            const nous = `did:noesis:nous:${n}`;
            h.w = { owned: [[VISITOR, nous]], civic: { [VISITOR]: { status: 'active' } }, regs: [], record: 'none' };
            h.ctx = undefined;
            const filed = await app.inject({ method: 'POST', url: `/api/v1/portal/nous/${nous}/registration`, cookies: cookies[VISITOR], payload: { brain_public_key_x: key } });
            expect(filed.statusCode).toBe(201);
            h.ctx = REVIEWER;
            const passed = await app.inject({ method: 'POST', url: `/api/v1/portal-reviewer/nous-registrations/${filed.json().request_id}/prescreen`, payload: { pass: true } });
            expect(passed.statusCode).toBe(201);
            expect(passed.json().status).toBe('approved');
            // Issuance redeems only this key (registry.ts reads approvedBrainKey) …
            expect(await new NousRegistrationStore(pool, new AuditChain()).approvedBrainKey('genesis', nous)).toBe(key);
            // … and with the Civic-DID issued and no registry record, the first act gives a place.
            expect(placeDecision({ existenceDid: nous, status: 'active' }, undefined)).toBe('spawn');
        }), RUNS);
    }, 600_000);
});
