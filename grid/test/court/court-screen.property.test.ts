/**
 * P-COURT-08 — the Court hall's screen (crew #330). It lists every case not yet decided and a
 * decided one for seven days; each line carries only counts, stage and, once decided, the outcome;
 * nothing of who (accused, jurors, votes by side), which charge, the nonce or the case's own id; and
 * only a reader of the inside may read it. Correctness-critical (sanctions): run with 10 seeds
 * (COURT_SEED), 1,000 cases each.
 */
import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import Fastify from 'fastify';
import { AuditChain } from '../../src/audit/chain.js';
import { registerCourtRoutes } from '../../src/api/routes/court.js';
import { CourtService } from '../../src/court/court-service.js';
import { SCREEN_DECIDED_TICKS, SCREEN_MAX, screenCaseNo, screenList, type ScreenRow } from '../../src/court/court-logic.js';
import type { GridServices } from '../../src/api/server.js';
import { makePoliceDb } from '../helpers/police-db.js';

const SEED = Number(process.env['COURT_SEED'] ?? Date.now() % 2147483647);
console.log(`[P-COURT-08] seed=${SEED}`);
const RUNS = { numRuns: 1000, seed: SEED };

const SECRET = 'did:civic:noesis:secret-person';
const OPEN_KEYS = ['case_no', 'jury_size', 'kind', 'stage', 'vote_deadline', 'votes_cast'];
const DECIDED_KEYS = ['case_no', 'kind', 'outcome', 'stage'];

const row = fc.record({
    case_id: fc.uuid(),
    kind: fc.constantFrom('trial' as const, 'appeal' as const),
    status: fc.constantFrom('jury_pending' as const, 'voting' as const, 'decided' as const),
    outcome: fc.constantFrom('convicted' as const, 'acquitted' as const, 'overturned' as const, 'upheld' as const, null),
    jury_size: fc.nat(7), votes_cast: fc.nat(7),
    vote_deadline: fc.option(fc.nat(100_000), { nil: null }),
    opened_tick: fc.nat(100_000),
    decided_tick: fc.option(fc.nat(100_000), { nil: null }),
});

describe('P-COURT-08 — the projection', () => {
    let fullScreens = 0;
    it('lists exactly the open and recently decided cases, with the allowed keys only', () => {
        fc.assert(fc.property(fc.uniqueArray(row, { selector: (r) => r.case_id, maxLength: 120, size: 'max' }), fc.nat(140_000), (rows, now) => {
            // Hidden fields a wider query could hand over must never reach the screen.
            const loaded = rows.map((r) => ({ ...r, accused: SECRET, charge_id: SECRET, draw_nonce: SECRET, jurors: [SECRET], votes_for: 3 }));
            const out = screenList(loaded as unknown as ScreenRow[], now);
            const want = rows.filter((r) => r.status !== 'decided'
                || (r.outcome !== null && r.decided_tick !== null && now - r.decided_tick < SCREEN_DECIDED_TICKS));
            expect(out.length).toBe(Math.min(want.length, SCREEN_MAX));
            const byNo = new Map(want.map((r) => [screenCaseNo(r.case_id), r]));
            for (const c of out) {
                const r = byNo.get(c.case_no)!;
                expect(r).toBeDefined();
                expect(Object.keys(c).sort()).toEqual(r.status === 'decided' ? DECIDED_KEYS : OPEN_KEYS);
                expect(c.stage).toBe(r.status);
            }
            // open cases come first, so a full screen never drops an open one for a decided one
            const openWanted = want.filter((r) => r.status !== 'decided').length;
            expect(out.filter((c) => c.stage !== 'decided').length).toBe(Math.min(openWanted, SCREEN_MAX));
            // every open line stands before every decided one
            const stages = out.map((c) => c.stage === 'decided');
            expect(stages).toEqual([...stages].sort((a, b) => Number(a) - Number(b)));
            if (want.length > SCREEN_MAX) fullScreens++;
            const text = JSON.stringify(out);
            expect(text).not.toContain(SECRET);
            for (const r of rows) expect(text).not.toContain(r.case_id);
        }), RUNS);
        expect(fullScreens).toBeGreaterThan(0); // the cap was exercised
    }, 300_000);
});

const N = 'abcdefghij'.split('').map((x) => `did:civic:noesis:${x}`);
const INV = '44444440-4444-4444-8444-444444444444';
const CMP = '22222220-2222-4222-8222-222222222222';
const charge = (i: number) => `5555555${i}-5555-4555-8555-555555555555`;

type Step = { t: 'open'; i: number } | { t: 'vote'; juror: number; guilty: boolean } | { t: 'clock'; by: number } | { t: 'read' };
const step: fc.Arbitrary<Step> = fc.oneof(
    fc.record({ t: fc.constant('open' as const), i: fc.nat(2) }),
    fc.record({ t: fc.constant('vote' as const), juror: fc.nat(9), guilty: fc.boolean() }),
    fc.record({ t: fc.constant('clock' as const), by: fc.constantFrom(1, 30, 70, SCREEN_DECIDED_TICKS) }),
    fc.constant({ t: 'read' as const }),
);

const reached = { jury_pending: 0, voting: 0, decided: 0, dropped: 0 };

describe('P-COURT-08 — the route, over sequences of court events', () => {
    it('shows what the court holds, to inside readers only', async () => {
        await fc.assert(fc.asyncProperty(fc.array(step, { maxLength: 14 }), fc.constantFrom(3, 4, 6, 10), async (steps, citizens) => {
            const db = makePoliceDb();
            for (const d of N.slice(0, citizens)) db.seedCitizen(d); // with few, no jury can be drawn
            db.complaints.set(CMP, { complaint_id: CMP, grid_name: 'genesis', complainant_civic_did: N[1], accused_civic_did: N[0], status: 'investigating' });
            db.seedInvestigation({ investigation_id: INV, source_type: 'complaint', source_ref: CMP });
            for (let i = 0; i < 3; i++) db.seedCharge({ charge_id: charge(i), accused: N[0], sanction: 'warning', status: 'filed', investigation_id: INV });
            const clock = { t: 100 };
            const court = new CourtService({ pool: db.pool, audit: new AuditChain(), gridName: 'genesis', nowTick: () => clock.t });
            const app = (mayRead?: () => Promise<boolean>) => {
                const a = Fastify({ logger: false });
                registerCourtRoutes(a, { court } as unknown as GridServices, mayRead);
                return a;
            };
            const reader = app(async () => true);
            const ids: string[] = [];
            const check = async () => {
                const res = await reader.inject({ method: 'GET', url: '/api/v1/court/open' });
                expect(res.statusCode).toBe(200);
                const body = res.json() as { now_tick: number; count: number; cases: Record<string, unknown>[] };
                expect(body.now_tick).toBe(clock.t);
                expect(body.count).toBe(body.cases.length);
                const want = [...db.cases.values()].filter((c) => c.status !== 'decided' || clock.t - Number(c.decided_tick) < SCREEN_DECIDED_TICKS);
                expect(body.cases.map((c) => c['case_no']).sort()).toEqual(want.map((c) => screenCaseNo(String(c.case_id))).sort());
                reached.dropped += db.cases.size - want.length;
                for (const c of body.cases) {
                    reached[c['stage'] as 'voting']++;
                    const held = want.find((w) => screenCaseNo(String(w.case_id)) === c['case_no'])!;
                    expect(c['stage']).toBe(held.status);
                    if (held.status === 'jury_pending') expect(c['jury_size']).toBe(0);
                    if (held.status === 'voting') {
                        const js = [...db.jurors.values()].filter((j) => j.case_id === held.case_id);
                        expect(c['jury_size']).toBe(js.length);
                        expect(c['votes_cast']).toBe(js.filter((j) => (j.vote ?? null) !== null).length);
                    }
                }
                expect(res.body).not.toContain('did:');
                for (const id of [...ids, charge(0), charge(1), charge(2)]) expect(res.body).not.toContain(id);
            };
            for (const s of steps) {
                if (s.t === 'open') ids.push(await court.openTrial(charge(s.i)));
                else if (s.t === 'vote' && ids.length) await court.vote(ids[ids.length - 1], N[s.juror], s.guilty ? 'guilty' : 'not_guilty');
                else if (s.t === 'clock') { clock.t += s.by; await court.sweep(); }
                else await check();
            }
            await check();
            for (const closed of [app(), app(async () => false)]) {
                const res = await closed.inject({ method: 'GET', url: '/api/v1/court/open' });
                expect(res.statusCode).toBe(401);
                expect(res.json()).toEqual({ error: 'immigration_required' });
            }
        }), RUNS);
        console.log('[P-COURT-08] reached', JSON.stringify(reached));
        expect(reached.jury_pending).toBeGreaterThan(0);
        expect(reached.voting).toBeGreaterThan(0);
        expect(reached.decided).toBeGreaterThan(0);
        expect(reached.dropped).toBeGreaterThan(0);
    }, 300_000);
});
