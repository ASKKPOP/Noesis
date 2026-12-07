/**
 * D-SITE-03 — the Grid Manager oversight API on the real code against independent oracles:
 *
 *   P-OVERSIGHT-01  parseOversightQuery: an accepted query has 0 ≤ limit ≤ 200 and 0 ≤ offset ≤ 1e6 (whole
 *                   numbers), from_ms ≤ to_ms; a valid limit ≤ 200 is kept, one above is cut to 200;
 *                   anything else is refused.
 *   P-OVERSIGHT-02  the audit filter (in-memory chain, and auditSql run on SQLite) returns exactly the
 *                   events matching every given field, newest first.
 *   P-OVERSIGHT-03  paging partitions the filtered set: pages of one size concatenate to it in order,
 *                   with no overlap or gap, and every page reports the same total.
 *   P-OVERSIGHT-04  only a system user (operator grant, tier 1..5, from the Portal session) is answered:
 *                   no session 401, a non-operator 403, a forged header 401, on every route.
 *
 * FC_SEED repeats a run (printed either way); FC_RUNS sets the cases (default 1000).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import type { FastifyInstance } from 'fastify';
import { buildServer, type GridServices } from '../../src/api/server.js';
import { WorldClock } from '../../src/clock/ticker.js';
import { SpatialMap } from '../../src/space/map.js';
import { LogosEngine } from '../../src/logos/engine.js';
import { AuditChain } from '../../src/audit/chain.js';
import type { AuditEntry } from '../../src/audit/types.js';
import { COOKIE_NAME, startSession } from '../../src/api/portal/auth.js';
import type { OperatorGrant } from '../../src/api/preHandlers/operatorAuth.js';
import { LIMIT_MAX, OFFSET_MAX, pageOf, parseOversightQuery, type OversightQuery } from '../../src/api/grid-manager/oversight-query.js';
import { readAudit } from '../../src/api/grid-manager/oversight-sources.js';
import { isSystemUser } from '../../src/api/grid-manager/oversight.js';
import { sqlitePool } from '../helpers/sqlite-pool.js';

const SEED = process.env.FC_SEED ? Number(process.env.FC_SEED) : Math.floor(Math.random() * 2 ** 31);
const RUNS = process.env.FC_RUNS ? Number(process.env.FC_RUNS) : 1000;
console.log(`[grid-manager oversight properties] seed=${SEED} runs=${RUNS}`);
const opts = { seed: SEED, numRuns: RUNS };
const GRID = 'genesis';

// ── P-OVERSIGHT-01 ───────────────────────────────────────────────────────────────────────────────

const numberish = fc.oneof(
    fc.nat({ max: 400 }).map(String),
    fc.constantFrom('0', '1', '199', '200', '201', String(OFFSET_MAX), String(OFFSET_MAX + 1), '9007199254740993', '-1', '1.5', '1e3', ' 5', '', '٣', '0x10'),
    fc.string({ maxLength: 8 }),
);
const value = fc.oneof(numberish, fc.string({ maxLength: 260 }), fc.string({ unit: 'grapheme', maxLength: 20 }),
    fc.array(numberish, { minLength: 2, maxLength: 3 }), fc.integer(), fc.constant(null));
const rawQuery = fc.dictionary(fc.constantFrom('limit', 'offset', 'q', 'from_ms', 'to_ms', 'type', 'actor', 'junk'), value, { maxKeys: 8 });

describe('P-OVERSIGHT-01 — the query parser', () => {
    it('an accepted query is always inside the bounds', () => {
        fc.assert(fc.property(rawQuery, (raw) => {
            const r = parseOversightQuery(raw);
            if (!r.ok) return;
            const q = r.query;
            expect(Number.isInteger(q.limit) && q.limit >= 0 && q.limit <= LIMIT_MAX).toBe(true);
            expect(Number.isInteger(q.offset) && q.offset >= 0 && q.offset <= OFFSET_MAX).toBe(true);
            if (q.fromMs !== null && q.toMs !== null) expect(q.fromMs).toBeLessThanOrEqual(q.toMs);
            if (q.q !== null) expect(q.q.length > 0 && q.q.length <= 200 && q.q === q.q.trim()).toBe(true);
            if (q.type !== null) expect(q.type).toMatch(/^[a-z0-9_.:-]{1,63}$/);
        }), opts);
    });

    it('keeps a valid limit/offset exactly, cuts a limit above 200, refuses everything else', () => {
        fc.assert(fc.property(fc.oneof(fc.nat({ max: 2 * OFFSET_MAX }).map(String), numberish), numberish, (limit, offset) => {
            const r = parseOversightQuery({ limit, offset });
            const lim = /^\d{1,16}$/.test(limit) ? Number(limit) : NaN;
            const off = /^\d{1,16}$/.test(offset) ? Number(offset) : NaN;
            const valid = Number.isSafeInteger(lim) && Number.isSafeInteger(off) && off <= OFFSET_MAX;
            expect(r.ok).toBe(valid);
            if (r.ok) expect([r.query.limit, r.query.offset]).toEqual([Math.min(lim, LIMIT_MAX), off]);
        }), opts);
    });

    it('anything that is not an object reads as the defaults', () => {
        fc.assert(fc.property(fc.oneof(fc.constant(null), fc.constant(undefined), fc.integer(), fc.string()), (raw) => {
            expect(parseOversightQuery(raw)).toEqual({ ok: true, query: { limit: 50, offset: 0, q: null, fromMs: null, toMs: null, type: null, actor: null } });
        }), opts);
    });
});

// ── P-OVERSIGHT-02 / 03 — the audit filter and paging, on both paths ────────────────────────────

const TYPES = ['nous.spawned', 'trade.settled', 'police.charge_filed', 'Nous.Spawned'];
const ACTORS = ['did:noesis:nous:alpha', 'did:noesis:nous:beta', 'DID:NOESIS:NOUS:ALPHA', 'did:noesis:human:0xab'];
const entriesArb = fc.array(fc.record({ eventType: fc.constantFrom(...TYPES), actorDid: fc.constantFrom(...ACTORS), createdAt: fc.nat({ max: 30 }), tick: fc.option(fc.nat({ max: 9 })) }), { maxLength: 60 })
    .map((es) => es.map((e, i): AuditEntry => ({
        id: i + 1, eventType: e.eventType, actorDid: e.actorDid, payload: e.tick === null ? { n: i } : { n: i, tick: e.tick },
        prevHash: `h${i}`, eventHash: `h${i + 1}`, createdAt: e.createdAt,
    })));
const filterArb = fc.record({
    type: fc.option(fc.constantFrom('nous.spawned', 'trade.settled', 'police.charge_filed', 'absent.type')),
    actor: fc.option(fc.constantFrom(...ACTORS, 'did:noesis:nous:nobody')),
    fromMs: fc.option(fc.nat({ max: 30 })),
    span: fc.option(fc.nat({ max: 30 })),
}).map((f): OversightQuery => ({ limit: LIMIT_MAX, offset: 0, q: null, type: f.type, actor: f.actor, fromMs: f.fromMs, toMs: f.span === null ? null : (f.fromMs ?? 0) + f.span }));

/** The oracle: written from the property's sentence, not from the code. */
const oracle = (entries: AuditEntry[], f: OversightQuery): number[] => entries
    .filter((e) => (f.type === null || e.eventType.toLowerCase() === f.type)
        && (f.actor === null || e.actorDid.toLowerCase() === f.actor.toLowerCase())
        && (f.fromMs === null || e.createdAt >= f.fromMs)
        && (f.toMs === null || e.createdAt <= f.toMs))
    .map((e) => e.id as number)
    .sort((a, b) => b - a);

function memoryServices(entries: AuditEntry[]): GridServices {
    const audit = new AuditChain();
    audit.loadEntries(entries);
    return { audit, gridName: GRID } as GridServices;
}

function sqlServices(entries: AuditEntry[]): GridServices {
    const { db, pool } = sqlitePool();
    const ins = db.prepare('INSERT INTO audit_trail VALUES (?,?,?,?,?,?,?,?,?)');
    for (const e of entries) ins.run(GRID, e.id, e.eventType, e.actorDid, null, JSON.stringify(e.payload), e.prevHash, e.eventHash, e.createdAt);
    ins.run('other-grid', 1, 'nous.spawned', ACTORS[0], null, '{}', 'x', 'y', 0); // another Grid's row is never read
    return { audit: new AuditChain(), gridName: GRID, pool } as unknown as GridServices;
}

const PATHS = [['memory', memoryServices], ['sql', sqlServices]] as const;

describe.each(PATHS)('P-OVERSIGHT-02 / 03 — audit on the %s path', (_name, make) => {
    it('P-OVERSIGHT-02: exactly the matching events, newest first, with their payload', async () => {
        await fc.assert(fc.asyncProperty(entriesArb, filterArb, async (entries, f) => {
            const got = await readAudit({ services: make(entries), query: f });
            const want = oracle(entries, f);
            expect(got.items.map((i) => i.id)).toEqual(want);
            expect(got.total).toBe(want.length);
            for (const item of got.items) {
                const e = entries[(item.id as number) - 1];
                expect(item.payload).toEqual(e.payload);
                expect(item.tick).toBe(typeof e.payload.tick === 'number' ? e.payload.tick : null);
            }
        }), opts);
    });

    it('P-OVERSIGHT-03: the pages of one size partition the filtered set', async () => {
        await fc.assert(fc.asyncProperty(entriesArb, filterArb, fc.integer({ min: 1, max: 7 }), async (entries, f, size) => {
            const services = make(entries);
            const want = oracle(entries, f);
            const seen: number[] = [];
            for (let offset = 0; offset < want.length + size; offset += size) {
                const page = await readAudit({ services, query: { ...f, limit: size, offset } });
                expect(page.total).toBe(want.length);
                expect(page.items.length).toBeLessThanOrEqual(size);
                seen.push(...page.items.map((i) => i.id as number));
            }
            expect(seen).toEqual(want);
        }), opts);
    });
});

describe('P-OVERSIGHT-03 — pageOf on any list', () => {
    it('pages concatenate to the list; total is its length', () => {
        fc.assert(fc.property(fc.array(fc.anything(), { maxLength: 50 }), fc.integer({ min: 1, max: 60 }), (all, size) => {
            const out: unknown[] = [];
            for (let offset = 0; offset <= all.length; offset += size) {
                const p = pageOf(all, { limit: size, offset });
                expect(p.total).toBe(all.length);
                out.push(...p.items);
            }
            expect(out).toEqual(all);
        }), opts);
    });
});

// ── P-OVERSIGHT-04 — the gate ────────────────────────────────────────────────────────────────────

describe('P-OVERSIGHT-04 — only a system user is answered', () => {
    it('isSystemUser holds exactly for an operator id with a whole tier 1..5', () => {
        const ctx = fc.option(fc.record({
            did: fc.string(), tier: fc.constantFrom('anonymous', 'human_visitor', 'visitor', 'civic_member', 'government'),
            operatorTier: fc.option(fc.oneof(fc.integer({ min: -2, max: 8 }), fc.double(), fc.constant(NaN)), { nil: undefined }),
            operatorId: fc.option(fc.string(), { nil: undefined }),
        }, { requiredKeys: ['did', 'tier'] }), { nil: null });
        fc.assert(fc.property(ctx, (c) => {
            const t = c?.operatorTier;
            const want = typeof c?.operatorId === 'string' && typeof t === 'number' && Number.isInteger(t) && t >= 1 && t <= 5;
            expect(isSystemUser(c as never)).toBe(want);
        }), opts);
    });

    const OPERATORS = [1, 2, 3, 4, 5].map((t) => `did:noesis:human:0x${String(t).repeat(40)}`);
    const STRANGER = 'did:noesis:human:0x' + 'e'.repeat(40);
    const ROUTES = ['overview', 'nous', 'nous/did:noesis:nous:alpha', 'humans', 'laws', 'proposals', 'bills', 'economy',
        'justice', 'works', 'registry', 'immigration', 'brain-keys', 'regions', 'audit'];
    let app: FastifyInstance;
    let n = 0;
    const cookies = new Map<string, string>();

    beforeAll(async () => {
        const allow = new Map<string, OperatorGrant>(OPERATORS.map((d, i) => [d, { operatorId: `op:${String(i + 1).repeat(8)}-0000-4000-8000-000000000000`, tier: i + 1, source: i === 0 ? 'env' : 'db' }]));
        app = buildServer({ clock: new WorldClock({ tickRateMs: 100_000 }), space: new SpatialMap(), logos: new LogosEngine(), audit: new AuditChain(), gridName: GRID, operatorAllowlist: allow });
        for (const d of [...OPERATORS, STRANGER]) cookies.set(d, await startSession({ did: d, grid_name: GRID }, 3600));
    });
    afterAll(async () => { await app.close(); });

    it('no session 401, forged header 401, non-operator 403, any tier 1..5 answered', async () => {
        const caller = fc.oneof(
            fc.constant({ kind: 'none' as const }),
            fc.constant({ kind: 'forged' as const }),
            fc.constant({ kind: 'stranger' as const }),
            fc.integer({ min: 0, max: 4 }).map((i) => ({ kind: 'operator' as const, i })),
        );
        await fc.assert(fc.asyncProperty(caller, fc.constantFrom(...ROUTES), async (c, route) => {
            // A fresh client address per request: the per-IP visitor rate limit is not under test.
            n += 1;
            const base = { method: 'GET' as const, url: `/api/v1/grid-manager/${route}`, remoteAddress: `10.${(n >> 16) & 255}.${(n >> 8) & 255}.${n & 255}` };
            const res = c.kind === 'none' ? await app.inject(base)
                : c.kind === 'forged' ? await app.inject({ ...base, headers: { 'x-operator-tier': '5', 'x-operator-id': 'op:11111111-0000-4000-8000-000000000000' } })
                : await app.inject({ ...base, cookies: { [COOKIE_NAME]: cookies.get(c.kind === 'stranger' ? STRANGER : OPERATORS[c.i]) as string } });
            const want = c.kind === 'none' || c.kind === 'forged' ? 401 : c.kind === 'stranger' ? 403
                : route.startsWith('nous/') ? 404 : 200; // the fixture Grid has no Nous registry
            expect(res.statusCode).toBe(want);
        }), opts);
    });
});
