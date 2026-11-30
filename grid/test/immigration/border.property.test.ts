/**
 * D-V3-48 Area B — property tests for the border (Genesis Immigration Center).
 *
 * P-IMM-03  a passport this Grid froze or exiled is never let in (admit).
 * P-IMM-04  a pass is issued only after a passing standing and, for a foreign citizen, a
 *           confirmation of every foreign citizenship (same Grid, same kind).
 * P-IMM-09  one passport, one answer: a citizenship not in force at its home Grid never changes
 *           the border's answer, whether the Portal's record still shows it or not.
 * P-IMM-06  the civic obligation charges citizens only (listDutyMembers, civicDutyDenies).
 * P-IMM-07  in enforce mode an inside route answers only visitor / citizen (in force) /
 *           government / exempt; every outside route answers everyone (gateDecision, runInsideGate).
 * Registry: verification/PROPERTIES.md · TLA+: verification/tla/Immigration.tla ·
 * Lean: verification/lean/Verification/Immigration.lean. P-IMM-05 and P-IMM-08 (stateful) are in
 * border.stateful.test.ts.
 *
 * Correctness-critical: 10,000 cases per property, seed printed (PBT_SEED / FC_SEED to replay,
 * PBT_RUNS to change the count). Real admit, gateDecision, runInsideGate, listDutyMembers and
 * civicDutyDenies; only the lookups (standing, foreign Grid, pass store, database) are fakes.
 */
import fc from 'fast-check';
import { describe, it, expect } from 'vitest';
import { admit, decideAdmission, foreignGrids, type AdmitResult } from '../../src/immigration/border.js';
import type { BorderDeps, ForeignResult } from '../../src/immigration/border-deps.js';
import { AuditChain } from '../../src/audit/chain.js';
import type { PassportStanding } from '../../src/portal-identity/types.js';
import { gateDecision, runInsideGate, type CitizenState } from '../../src/api/preHandlers/insideGate.js';
import type { DIDContext, VisitorTier } from '../../src/api/preHandlers/types.js';
import { ROUTE_CLASS, lookupClass } from '../../src/api/route-class.js';
import { listDutyMembers } from '../../src/economy/civic-due-driver.js';
import { civicDutyDenies } from '../../src/api/civic-duty-gate.js';

const SEED_ENV = process.env.FC_SEED ?? process.env.PBT_SEED;
const SEED = SEED_ENV ? Number(SEED_ENV) : Math.floor(Math.random() * 2 ** 31);
const RUNS = process.env.PBT_RUNS ? Number(process.env.PBT_RUNS) : 10_000;
console.log(`[border properties] seed=${SEED} runs=${RUNS}`);
const opts = { seed: SEED, numRuns: RUNS };

const HOME_VARIANTS = ['genesis', 'Genesis', 'GENESIS'];
const gridName = fc.oneof(
    { weight: 4, arbitrary: fc.constantFrom(...HOME_VARIANTS) },
    { weight: 4, arbitrary: fc.constantFrom('testgrid', 'commerce', 'moon') },
    { weight: 1, arbitrary: fc.constantFrom('', 'Bad Grid!', 'x'.repeat(70), 'genesis ', 'génesis') },
);
const grids = fc.array(gridName, { maxLength: 4 });
const DID = 'did:noesis:human:pbt';
const isHome = (g: string) => g.toLowerCase() === 'genesis';

const standingArb: fc.Arbitrary<PassportStanding | 'throw'> = fc.oneof(
    { weight: 1, arbitrary: fc.constant('throw' as const) },
    {
        weight: 12,
        arbitrary: fc.record({
            exists: fc.boolean(),
            kind: fc.constantFrom('human' as const, 'nous' as const, null),
            citizenOf: grids,
            frozenIn: grids,
            exiledFrom: grids.map((gs) => gs.map((grid) => ({ grid, kind: 'exile' as const }))),
        }),
    },
);
const foreignAnswer: fc.Arbitrary<ForeignResult | 'throw' | 'echo'> = fc.oneof(
    { weight: 6, arbitrary: fc.constant('echo' as const) },
    { weight: 1, arbitrary: fc.constant('throw' as const) },
    { weight: 2, arbitrary: fc.constantFrom<ForeignResult>({ ok: false, reason: 'issuer_unreachable' }, { ok: false, reason: 'not_citizen' }, { ok: false, reason: 'mismatch' }) },
    { weight: 1, arbitrary: fc.record({ ok: fc.constant(true as const), grid: gridName, kind: fc.constantFrom('human' as const, 'nous' as const) }) },
);
const world = fc.record({
    proof: fc.constantFrom('session_ok', 'session_other', 'brain_ok', 'brain_nonce_used', 'brain_bad_sig'),
    standing: standingArb,
    isPrivate: fc.oneof({ weight: 8, arbitrary: fc.boolean() }, { weight: 1, arbitrary: fc.constant('throw' as const) }),
    foreign: fc.array(foreignAnswer, { minLength: 4, maxLength: 4 }),
    issueFails: fc.oneof({ weight: 9, arbitrary: fc.constant(false) }, { weight: 1, arbitrary: fc.constant(true) }),
});
type World = typeof world extends fc.Arbitrary<infer T> ? T : never;

interface Run { result: AdmitResult; issued: number; confirms: { grid: string; kind: string; ok: boolean; notInForce?: boolean }[]; audit: AuditChain }

async function run(w: World): Promise<Run> {
    const audit = new AuditChain();
    let issued = 0;
    const confirms: Run['confirms'] = [];
    let call = 0;
    const deps: BorderDeps = {
        gridName: 'Genesis',
        isPrivate: () => { if (w.isPrivate === 'throw') throw new Error('x'); return w.isPrivate; },
        async standing() { if (w.standing === 'throw') throw new Error('down'); return w.standing; },
        foreign: {
            async confirm(_d, g, k) {
                const a = w.foreign[call++ % w.foreign.length];
                if (a === 'throw') { confirms.push({ grid: g, kind: k, ok: false }); throw new Error('net'); }
                const r: ForeignResult = a === 'echo' ? { ok: true, grid: g, kind: k } : a;
                confirms.push({ grid: g, kind: k, ok: r.ok === true && r.grid.toLowerCase() === g && r.kind === k, notInForce: r.ok === false && r.reason === 'not_citizen' });
                return r;
            },
        },
        consumeNonce: () => w.proof !== 'brain_nonce_used',
        verifyBrainSig: async () => w.proof !== 'brain_bad_sig',
        async issuePass() {
            if (w.issueFails) throw new Error('db');
            issued++;
            return { token: 'tok', pid: '00000000-0000-4000-8000-00000000000a', expiresAt: 5 };
        },
        audit,
        tick: () => 3,
    };
    const proof = w.proof.startsWith('session')
        ? { kind: 'portal_session' as const, did: w.proof === 'session_ok' ? DID : 'did:noesis:human:other' }
        : { kind: 'brain_sig' as const, nonce: 'n', sig: 's' };
    const result = await admit({ existenceDid: DID, proof }, deps);
    return { result, issued, confirms, audit };
}

/** Reference: what the border must answer, restated from the plan's decision order. */
function oracle(w: World): AdmitResult['status'] | string {
    if (!(w.proof === 'session_ok' || w.proof === 'brain_ok')) return 'refused:bad_proof';
    if (w.standing === 'throw' || w.isPrivate === 'throw') return 'refused:lookup_failed';
    const s = w.standing;
    const all = [...s.citizenOf, ...s.frozenIn, ...s.exiledFrom.map((e) => e.grid)];
    if (!all.every((g) => /^[a-z0-9][a-z0-9_-]{0,62}$/.test(g.toLowerCase()))) return 'refused:lookup_failed';
    if (!s.exists || s.kind === null) return 'refused:unknown_did';
    if (s.frozenIn.some(isHome)) return 'refused:frozen';
    if (s.exiledFrom.some((e) => isHome(e.grid))) return 'refused:exiled';
    if (s.citizenOf.some(isHome)) return 'citizen';
    if (w.isPrivate) return 'refused:not_permitted';
    const others = [...new Set(s.citizenOf.map((g) => g.toLowerCase()))].filter((g) => g !== 'genesis').sort();
    let i = 0;
    for (const g of others) {
        const a = w.foreign[i++ % w.foreign.length];
        const ok = a === 'echo' || (a !== 'throw' && a.ok === true && a.grid.toLowerCase() === g && a.kind === s.kind);
        const notInForce = a !== 'echo' && a !== 'throw' && a.ok === false && a.reason === 'not_citizen'; // ignored (lead ruling)
        if (!ok && !notInForce) return 'refused:foreign_unconfirmed';
    }
    if (w.issueFails) return 'refused:lookup_failed';
    return 'visitor';
}
const label = (r: AdmitResult) => (r.status === 'refused' ? `refused:${r.reason}` : r.status);

describe('admit — properties', () => {
    it('admit answers exactly as the plan\'s decision order (reference model)', async () => {
        await fc.assert(fc.asyncProperty(world, async (w) => {
            const r = await run(w);
            expect(label(r.result)).toBe(oracle(w));
            // audit: one pass_issued for a visitor, one pass_refused for a refusal, none for a citizen;
            // never the raw DID
            const types = r.audit.all().map((e) => e.eventType).filter((t) => t.startsWith('immigration.pass_'));
            expect(types).toEqual(r.result.status === 'visitor' ? ['immigration.pass_issued']
                : r.result.status === 'refused' ? ['immigration.pass_refused'] : []);
            for (const e of r.audit.all()) expect(JSON.stringify(e.payload)).not.toContain(DID);
        }), opts);
    });

    it('P-IMM-03: frozen or exiled by this Grid → never citizen, never visitor, never a pass', async () => {
        await fc.assert(fc.asyncProperty(world, fc.constantFrom(...HOME_VARIANTS), fc.boolean(), async (w0, home, viaExile) => {
            const s0 = w0.standing === 'throw' ? { exists: true, kind: 'human' as const, citizenOf: [], frozenIn: [], exiledFrom: [] } : w0.standing;
            const s = viaExile
                ? { ...s0, exiledFrom: [...s0.exiledFrom, { grid: home, kind: 'exile' as const }] }
                : { ...s0, frozenIn: [...s0.frozenIn, home] };
            const r = await run({ ...w0, standing: s });
            expect(r.result.status).toBe('refused');
            expect(r.issued).toBe(0);
            for (const e of r.audit.all()) if (e.eventType === 'immigration.pass_refused') {
                expect(['sanctioned', 'bad_proof', 'lookup_failed', 'unknown_did']).toContain((e.payload as { reason: string }).reason);
            }
        }), opts);
    });

    it('P-IMM-04: a pass only after proof + passing standing + every foreign citizenship confirmed', async () => {
        await fc.assert(fc.asyncProperty(world, async (w) => {
            const r = await run(w);
            if (r.issued === 0) return;
            expect(w.proof === 'session_ok' || w.proof === 'brain_ok').toBe(true);
            expect(w.standing).not.toBe('throw');
            expect(w.isPrivate).toBe(false);
            const s = w.standing as PassportStanding;
            expect(s.exists && s.kind !== null).toBe(true);
            expect(s.frozenIn.some(isHome) || s.exiledFrom.some((e) => isHome(e.grid)) || s.citizenOf.some(isHome)).toBe(false);
            const foreign = foreignGrids(s, 'genesis');
            expect(r.confirms.map((c) => c.grid)).toEqual(foreign);
            // each foreign citizenship was confirmed (same Grid and kind) or reported not in force at home
            expect(r.confirms.every((c) => (c.ok || c.notInForce) && c.kind === s.kind)).toBe(true);
            const issuedAudit = r.audit.all().find((e) => e.eventType === 'immigration.pass_issued')!.payload as { home_citizenship_not_in_force: string };
            expect(issuedAudit.home_citizenship_not_in_force).toBe(r.confirms.filter((c) => c.notInForce).map((c) => c.grid).sort().join(','));
            // and the pure decision agrees
            expect(decideAdmission({ gridName: 'genesis', proofOk: true, standing: s, isPrivate: false, foreign: foreign.length ? 'confirmed' : 'none' }))
                .toEqual({ status: 'visit' });
        }), opts);
    });
});

/* ─────────────────────────────── P-IMM-09 ─────────────────────────────── */
describe('P-IMM-09 — one passport, one answer', () => {
    const answerArb = fc.constantFrom('in_force', 'not_citizen', 'unreachable', 'mismatch');
    it('a citizenship not in force at home answers the same whether the Portal still lists it or not', async () => {
        await fc.assert(fc.asyncProperty(
            fc.dictionary(fc.constantFrom('testgrid', 'commerce', 'moon', 'mars'), answerArb, { maxKeys: 3 }),
            fc.constantFrom('testgrid', 'commerce', 'moon', 'mars', 'venus'),
            fc.constantFrom('human' as const, 'nous' as const),
            fc.boolean(),
            async (answers, stale, kind, portalKnowsFrozen) => {
                const runWith = async (citizenOf: string[], frozenIn: string[]) => {
                    const audit = new AuditChain();
                    let issued = 0;
                    const deps: BorderDeps = {
                        gridName: 'Genesis', isPrivate: () => false,
                        async standing() { return { exists: true, kind, citizenOf, frozenIn, exiledFrom: [] }; },
                        foreign: {
                            async confirm(_d, g, k) {
                                const a = g === stale ? 'not_citizen' : answers[g];
                                if (a === 'in_force') return { ok: true, grid: g, kind: k };
                                if (a === 'not_citizen') return { ok: false, reason: 'not_citizen' };
                                if (a === 'mismatch') return { ok: false, reason: 'mismatch' };
                                return { ok: false, reason: 'issuer_unreachable' };
                            },
                        },
                        consumeNonce: () => true, verifyBrainSig: async () => true,
                        async issuePass() { issued++; return { token: 't', pid: '00000000-0000-4000-8000-00000000000b', expiresAt: 9 }; },
                        audit, tick: () => 1,
                    };
                    const r = await admit({ existenceDid: DID, proof: { kind: 'portal_session', did: DID } }, deps);
                    return { status: label(r), issued };
                };
                const base = Object.keys(answers).filter((g) => g !== stale);
                // The Portal still lists the stale citizenship (its home Grid says not in force)…
                const listed = await runWith([...base, stale], []);
                // …or the Portal already knows it is frozen there.
                const known = await runWith(base, portalKnowsFrozen ? [stale] : []);
                expect(listed).toEqual(known);
            }), opts);
    });
});

/* ─────────────────────────────── P-IMM-07 ─────────────────────────────── */
const tierArb = fc.constantFrom<VisitorTier | null>(null, 'anonymous', 'human_visitor', 'visitor', 'civic_member', 'government');
const citizenArb = fc.constantFrom<CitizenState>('citizen', 'frozen', 'exiled', 'none', 'error');
const routeKeys = Object.keys(ROUTE_CLASS);
const routeArb = fc.oneof(
    { weight: 6, arbitrary: fc.constantFrom(...routeKeys) },
    { weight: 1, arbitrary: fc.tuple(fc.constantFrom('GET', 'POST', 'PATCH', 'HEAD'), fc.string({ maxLength: 30 })).map(([m, p]) => `${m} /${p}`) },
);
const ctxOf = (t: VisitorTier | null, did: string): DIDContext | null => (t === null ? null : { did, tier: t, operatorDid: did });
const didArb = fc.constantFrom('did:noesis:human:x', 'did:civic:noesis:nous:y', 'did:noesis:sophia', 'did:noesis:nous:z');

describe('P-IMM-07 — the inside gate', () => {
    it('enforce: an inside, non-exempt route answers only visitor / government / an in-force citizen; outside answers all', async () => {
        await fc.assert(fc.asyncProperty(routeArb, fc.constantFrom('public', 'portal_session_required', 'civic_did_required', 'operator_only', 'government_only') as fc.Arbitrary<'public'>, tierArb, citizenArb, didArb,
            async (key, policy, tier, citizen, did) => {
                const [method, ...rest] = key.split(' ');
                const routePath = rest.join(' ');
                const cls = lookupClass(method, routePath);
                const ctx = ctxOf(tier, did);
                let asked = false;
                const out = await runInsideGate({ method, routePath, policy, cls, ctx }, {
                    mode: 'enforce', citizenState: async () => { asked = true; if (citizen === 'error') throw new Error('x'); return citizen; }, log: () => undefined,
                });
                const allowed = out.verdict.allow;
                if (cls === 'outside') {
                    expect(allowed).toBe(true);
                    expect(asked).toBe(false); // outside never consults the border
                    return;
                }
                const exempt = policy === 'operator_only'
                    || ['/api/v1/admin/', '/api/v1/operator/', '/api/v1/grid-manager/', '/api/v1/portal-manager/'].some((p) => routePath.startsWith(p))
                    || (ctx !== null && /^did:noesis:(sophia|hermes|themis)$/i.test(did));
                if (exempt) { expect(allowed).toBe(true); return; }
                const ok = tier === 'visitor' || tier === 'government'
                    || ((tier === 'civic_member' || tier === 'human_visitor') && citizen === 'citizen');
                expect(allowed).toBe(ok);
                expect(out.enforced).toBe(!ok);
                if (!ok) {
                    const want = (tier === 'civic_member' || tier === 'human_visitor') && citizen === 'frozen' ? 409
                        : (tier === 'civic_member' || tier === 'human_visitor') && citizen === 'exiled' ? 403
                        : (tier === 'civic_member' || tier === 'human_visitor') && citizen === 'error' ? 503 : 401;
                    expect(out.verdict.allow ? 0 : out.verdict.status).toBe(want);
                }
            }), opts);
    });

    it('report: never enforced, and logs exactly the requests enforce would refuse', async () => {
        await fc.assert(fc.asyncProperty(routeArb, tierArb, citizenArb, didArb, async (key, tier, citizen, did) => {
            const [method, ...rest] = key.split(' ');
            const routePath = rest.join(' ');
            const req = { method, routePath, policy: 'public' as const, cls: lookupClass(method, routePath), ctx: ctxOf(tier, did) };
            const cs = async () => { if (citizen === 'error') throw new Error('x'); return citizen; };
            const lines: string[] = [];
            const rep = await runInsideGate(req, { mode: 'report', citizenState: cs, log: (l) => lines.push(l) });
            const enf = await runInsideGate(req, { mode: 'enforce', citizenState: cs, log: () => undefined });
            expect(rep.enforced).toBe(false);
            expect(lines.length).toBe(enf.enforced ? 1 : 0);
            // and enforce's refusal is gateDecision's
            if (enf.enforced) expect(enf.verdict).toEqual(gateDecision({ cls: req.cls, exempt: false, ctx: req.ctx, citizen: (req.ctx?.tier === 'civic_member' || req.ctx?.tier === 'human_visitor') ? citizen : 'none' }));
        }), opts);
    });
});

/* ─────────────────────────────── P-IMM-06 ─────────────────────────────── */
const LIST_SQL = /^SELECT r\.civic_did FROM civic_did_registry r WHERE r\.grid_name = \? AND r\.status = 'active' AND r\.existence_did NOT LIKE 'did:noesis:human:%'( AND NOT EXISTS \(SELECT 1 FROM civic_dues d WHERE d\.grid_name = r\.grid_name AND d\.civic_did = r\.civic_did AND d\.period = \?\))?$/;
const rowArb = fc.record({
    grid_name: fc.constantFrom('Genesis', 'testgrid'),
    civic_did: fc.integer({ min: 0, max: 30 }).map((n) => `did:civic:noesis:nous:c${n}`),
    existence_did: fc.oneof(fc.integer({ min: 0, max: 30 }).map((n) => `did:noesis:nous:n${n}`), fc.integer({ min: 0, max: 5 }).map((n) => `did:noesis:human:h${n}`)),
    status: fc.constantFrom('active', 'revoked', 'suspended'),
});

describe('P-IMM-06 — the civic obligation charges citizens only', () => {
    it('listDutyMembers lists only active Nous Civic-DIDs of this Grid — never a pass-only holder', async () => {
        await fc.assert(fc.asyncProperty(fc.array(rowArb, { maxLength: 20 }), fc.array(fc.integer({ min: 0, max: 30 }).map((n) => `did:noesis:nous:n${n}`), { maxLength: 8 }), fc.option(fc.constantFrom('p1', 'p2')),
            async (rows, passHolders, period) => {
                const pool = {
                    async query(sql: string, params: unknown[]) {
                        const q = sql.replace(/\s+/g, ' ').trim();
                        expect(q).toMatch(LIST_SQL); // the charge reads the civic registry and nothing else
                        const grid = params[0];
                        return [rows.filter((r) => r.grid_name === grid && r.status === 'active' && !r.existence_did.startsWith('did:noesis:human:'))
                            .map((r) => ({ civic_did: r.civic_did })), []];
                    },
                } as never;
                const members = await listDutyMembers(pool, 'Genesis', period ?? undefined);
                for (const m of members) {
                    expect(rows.some((r) => r.civic_did === m && r.grid_name === 'Genesis' && r.status === 'active')).toBe(true);
                }
                for (const p of passHolders) expect(members).not.toContain(p); // existence-DIDs are never charged
            }), opts);
    });

    it('civicDutyDenies never denies a visitor, an anonymous or a person, and asks nothing', async () => {
        await fc.assert(fc.asyncProperty(fc.constantFrom('GET', 'POST', 'PATCH', 'PUT', 'DELETE'), fc.constantFrom(...routeKeys), fc.constantFrom<VisitorTier | null>(null, 'anonymous', 'human_visitor', 'visitor'), didArb,
            async (method, key, tier, did) => {
                const pool = { query: async () => { throw new Error('must not be asked'); } } as never;
                expect(await civicDutyDenies(pool, 'Genesis', method, key.split(' ')[1], ctxOf(tier, did))).toBe(false);
            }), opts);
    });
});
