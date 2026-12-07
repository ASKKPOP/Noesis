/**
 * P-CHATCTL-02 on generated route tables (D-MIND-16): `catalogViolations` accepts a catalog exactly
 * when it offers only routes a Nous may call and accounts for every route a Nous may call (in the
 * catalog or listed with a reason as not for a Nous). The real tables are checked in catalog.test.ts.
 *
 * Seed printed (PBT_SEED / FC_SEED); runs PBT_RUNS (default 10,000).
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { catalogViolations, NOUS_POLICIES, OFFERABLE_POLICIES } from '../../src/api/brain-catalog/check.js';
import type { CatalogEntry } from '../../src/api/brain-catalog/types.js';

const SEED_ENV = process.env.FC_SEED ?? process.env.PBT_SEED;
const SEED = SEED_ENV ? Number(SEED_ENV) : Math.floor(Math.random() * 2 ** 31);
const RUNS = process.env.PBT_RUNS ? Number(process.env.PBT_RUNS) : 10_000;
console.log(`[P-CHATCTL-02] seed=${SEED} runs=${RUNS}`);

const POLICIES = ['public', 'civic_did_required', 'visitor_pass_or_civic_did', 'business_did_required',
    'government_only', 'operator_only', 'police_only', 'portal_session_required', 'UNLISTED'] as const;

/** A route table: distinct routes, each with a policy ('UNLISTED' = not in the policy table → default civic). */
const table = fc.uniqueArray(
    fc.record({
        method: fc.constantFrom('GET', 'POST', 'PATCH', 'DELETE'),
        segs: fc.array(fc.oneof(fc.constantFrom('a', 'b', 'c', 'parcels', 'x'), fc.constantFrom(':id', ':did')), { minLength: 1, maxLength: 4 }),
        policy: fc.constantFrom(...POLICIES),
    }),
    { minLength: 1, maxLength: 25, selector: (r) => `${r.method} /${r.segs.join('/')}` },
).map((rows) => rows.map((r) => ({ route: `${r.method} /api/${r.segs.join('/')}`, policy: r.policy })));

function effective(policy: string): string {
    return policy === 'UNLISTED' ? 'civic_did_required' : policy;
}

function entryFor(route: string, i: number): CatalogEntry {
    const params = [...route.matchAll(/:([a-z]+)/g)].map((m) => m[1]!);
    return {
        name: `tool_${i}`,
        route,
        kind: route.startsWith('GET ') ? 'read' : 'act',
        description: 'Does a thing.',
        input: { type: 'object', properties: Object.fromEntries(params.map((p) => [p, { type: 'string' }])), required: params },
    };
}

/** A correct catalog for a table: each Nous route offered or excused (chosen by `pick`), some public routes offered. */
function build(rows: Array<{ route: string; policy: string }>, pick: boolean[]) {
    const routes = rows.map((r) => r.route);
    const policy = Object.fromEntries(rows.filter((r) => r.policy !== 'UNLISTED').map((r) => [r.route, r.policy]));
    const catalog: CatalogEntry[] = [];
    const notForNous: Record<string, string> = {};
    rows.forEach((r, i) => {
        const p = effective(r.policy);
        const choose = pick[i % pick.length] ?? true;
        if (NOUS_POLICIES.has(p)) {
            if (choose) catalog.push(entryFor(r.route, i)); else notForNous[r.route] = 'plumbing';
        } else if (p === 'public' && choose) {
            catalog.push(entryFor(r.route, i));
        }
    });
    return { routes, policy, catalog, notForNous };
}

describe('P-CHATCTL-02 catalog completeness on generated tables', () => {
    it('accepts every correct catalog', () => {
        fc.assert(fc.property(table, fc.array(fc.boolean(), { minLength: 1, maxLength: 25 }), (rows, pick) => {
            const t = build(rows, pick);
            expect(catalogViolations(t.routes, t.policy, t.catalog, t.notForNous)).toEqual([]);
        }), { seed: SEED, numRuns: RUNS });
    });

    it('refuses a catalog that offers a route a Nous may not call', () => {
        fc.assert(fc.property(table, fc.array(fc.boolean(), { minLength: 1, maxLength: 25 }), (rows, pick) => {
            const forbidden = rows.find((r) => !OFFERABLE_POLICIES.has(effective(r.policy)));
            fc.pre(forbidden !== undefined);
            const t = build(rows, pick);
            t.catalog.push(entryFor(forbidden!.route, 999));
            const v = catalogViolations(t.routes, t.policy, t.catalog, t.notForNous);
            expect(v.some((l) => l.includes(forbidden!.route) && l.includes('may not call'))).toBe(true);
        }), { seed: SEED, numRuns: RUNS });
    });

    it('refuses a catalog that leaves out a route a Nous may call', () => {
        fc.assert(fc.property(table, fc.array(fc.boolean(), { minLength: 1, maxLength: 25 }), fc.nat(), (rows, pick, k) => {
            const t = build(rows, pick);
            const nousRoutes = rows.filter((r) => NOUS_POLICIES.has(effective(r.policy))).map((r) => r.route);
            fc.pre(nousRoutes.length > 0);
            const dropped = nousRoutes[k % nousRoutes.length]!;
            t.catalog = t.catalog.filter((e) => e.route !== dropped);
            delete t.notForNous[dropped];
            const v = catalogViolations(t.routes, t.policy, t.catalog, t.notForNous);
            expect(v.some((l) => l.startsWith(`${dropped}:`) && l.includes('neither in the catalog'))).toBe(true);
        }), { seed: SEED, numRuns: RUNS });
    });

    it('refuses a path parameter that is not a required input', () => {
        fc.assert(fc.property(table, fc.array(fc.boolean(), { minLength: 1, maxLength: 25 }), (rows, pick) => {
            const t = build(rows, pick);
            const withParam = t.catalog.findIndex((e) => e.route.includes(':'));
            fc.pre(withParam >= 0);
            const e = t.catalog[withParam]!;
            t.catalog[withParam] = { ...e, input: { ...e.input, required: [] } };
            const v = catalogViolations(t.routes, t.policy, t.catalog, t.notForNous);
            expect(v.some((l) => l.startsWith(`${e.name}: path parameter`))).toBe(true);
        }), { seed: SEED, numRuns: RUNS });
    });
});
