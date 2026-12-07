/**
 * D-POL-02/03 (operator 2026-12-04) — officers by an enacted Polis vote, and a jury court.
 * Stateful property test: generated sequences of the actions in verification/tla/Court.tla run
 * against the REAL CourtService, court routes and onPoliceLawEnacted over the fake Police
 * database (test/helpers/police-db.ts). Every invariant is checked after every step.
 *
 * P-POLICE-06: an officer is appointed or removed only by an enacted officer act, and only an
 *              eligible Nous is ever appointed; enacting it twice changes nothing.
 * P-COURT-01:  a jury is drawn only from eligible Nous, never the accused, the complainant, an
 *              active officer or (appeal) a first-jury juror; it is exactly the draw the seed gives,
 *              and the seed's nonce matches the commit published at the draw.
 * P-COURT-02:  only a drawn juror votes, once, while the case is voting and before its deadline.
 * P-COURT-03:  a trial's charge is convicted or acquitted only by its jury's verdict, by the rule.
 * P-COURT-04:  after a sweep, no case is left voting past its deadline or with every vote in.
 * P-COURT-05:  an appeal jury shares no juror with the first jury; it overturns only by the rule.
 * P-COURT-06:  before the verdict, the case view and the chain name no juror and show no vote.
 * P-COURT-07:  a Nous is on this Grid's line of the Portal sanction register exactly while one of its
 *              exiles here stands (executed, not overturned on appeal).
 *
 * Correctness-critical (sanctions): 10,000 cases × 10 seeds (FC_SEED printed; FC_RUNS to change).
 */
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import Fastify, { type FastifyInstance } from 'fastify';
import { createHash } from 'node:crypto';
import { AuditChain } from '../../src/audit/chain.js';
import { registerCourtRoutes } from '../../src/api/routes/court.js';
import { CourtService } from '../../src/court/court-service.js';
import { drawJury, drawSeed, nonceCommit, verdict, juryTarget, type Vote } from '../../src/court/court-logic.js';
import { onPoliceLawEnacted } from '../../src/police/police-law.js';
import { PoliceStore } from '../../src/police/police-store.js';
import type { GridServices } from '../../src/api/server.js';
import type { DIDContext } from '../../src/api/preHandlers/types.js';
import { makePoliceDb, type PoliceDb } from '../helpers/police-db.js';

const SEED = process.env.FC_SEED ? Number(process.env.FC_SEED) : Math.floor(Math.random() * 2 ** 31);
const RUNS = Number(process.env.FC_RUNS ?? 10_000);
console.log(`[court properties] seed=${SEED} runs=${RUNS}`);
const opts = { seed: SEED, numRuns: RUNS };
const sha = (s: string) => createHash('sha256').update(s).digest('hex');

const NOUS = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k', 'l', 'm', 'n'].map((x) => `did:civic:noesis:${x}`);
const PERSON = 'did:civic:noesis:human:pat';
const STRANGER = 'did:civic:noesis:zed';   // never a citizen
const ALL = [...NOUS, PERSON, STRANGER];
const LAW = '11111111-1111-4111-8111-11111111111';
const lawId = (i: number) => `${LAW}${i % 10}`;
const CHARGES = [0, 1, 2, 3].map((i) => `5555555${i}-5555-4555-8555-555555555555`);
// Charges 0 and 2 both exile NOUS[0] (a second exile of the same Nous: P-COURT-07), 1 is a warning,
// 3 a freeze (an overturned freeze is lifted).
const ACCUSED = [0, 1, 0, 2];
const COMPLAINANT = [1, 2, 3, 4];
const SANCTION = ['exile', 'warning', 'exile', 'freeze'];
const passport = (civic: string) => civic.replace('did:civic:noesis:', 'did:noesis:nous:');
const VOTES: Vote[] = ['guilty', 'not_guilty', 'overturn', 'uphold'];

type Op =
    | { t: 'cite'; did: string; frozen: boolean }
    | { t: 'law'; act: 'appoint_police_officer' | 'remove_police_officer' | 'other'; officer: string; n: number }
    | { t: 'trial'; c: number }
    | { t: 'vote'; by: string; c: number; appeal: boolean; v: string }
    | { t: 'jury'; c: number; appeal: boolean; votes: string[] }
    | { t: 'time'; k: number }
    | { t: 'sweep' }
    | { t: 'advance' }
    | { t: 'full'; c: number; appeal: boolean; votes: string[] }
    | { t: 'execute'; c: number }
    | { t: 'appeal'; c: number };

const did = fc.constantFrom(...ALL);
const nous = fc.constantFrom(...NOUS);
const ci = fc.nat({ max: 3 });
const op: fc.Arbitrary<Op> = fc.oneof(
    { arbitrary: fc.record({ t: fc.constant('cite' as const), did: fc.oneof({ arbitrary: nous, weight: 5 }, { arbitrary: fc.constant(PERSON), weight: 1 }), frozen: fc.oneof({ arbitrary: fc.constant(false), weight: 5 }, { arbitrary: fc.constant(true), weight: 1 }) }), weight: 6 },
    { arbitrary: fc.record({ t: fc.constant('law' as const), act: fc.constantFrom('appoint_police_officer' as const, 'appoint_police_officer' as const, 'remove_police_officer' as const, 'other' as const), officer: did, n: fc.nat({ max: 9 }) }), weight: 2 },
    { arbitrary: fc.record({ t: fc.constant('trial' as const), c: ci }), weight: 3 },
    { arbitrary: fc.record({ t: fc.constant('vote' as const), by: fc.oneof({ arbitrary: nous, weight: 6 }, { arbitrary: did, weight: 1 }), c: ci, appeal: fc.boolean(), v: fc.oneof({ arbitrary: fc.constantFrom(...VOTES), weight: 8 }, { arbitrary: fc.string({ maxLength: 4 }), weight: 1 }) }), weight: 8 },
    { arbitrary: fc.record({ t: fc.constant('jury' as const), c: ci, appeal: fc.boolean(), votes: fc.array(fc.oneof({ arbitrary: fc.constantFrom('guilty', 'overturn'), weight: 3 }, { arbitrary: fc.constantFrom('not_guilty', 'uphold', 'skip'), weight: 2 }), { minLength: 7, maxLength: 7 }) }), weight: 5 },
    { arbitrary: fc.record({ t: fc.constant('time' as const), k: fc.integer({ min: 1, max: 70 }) }), weight: 2 },
    { arbitrary: fc.record({ t: fc.constant('sweep' as const) }), weight: 3 },
    { arbitrary: fc.record({ t: fc.constant('advance' as const) }), weight: 3 },
    // A whole trial or appeal in one go (open, every drawn juror votes or skips, the deadline passes).
    { arbitrary: fc.record({ t: fc.constant('full' as const), c: ci, appeal: fc.boolean(), votes: fc.array(fc.oneof({ arbitrary: fc.constantFrom('guilty', 'overturn'), weight: 3 }, { arbitrary: fc.constantFrom('not_guilty', 'uphold', 'skip'), weight: 2 }), { minLength: 7, maxLength: 7 }) }), weight: 4 },
    { arbitrary: fc.record({ t: fc.constant('execute' as const), c: ci }), weight: 3 },
    { arbitrary: fc.record({ t: fc.constant('appeal' as const), c: ci }), weight: 3 },
);

interface World { db: PoliceDb; audit: AuditChain; court: CourtService; clock: { t: number }; nonceN: { n: number } }
const holder: { w?: World } = {};
const ctx: { now: DIDContext | null } = { now: null };
const app: FastifyInstance = Fastify({ logger: false });
app.addHook('onRequest', async (req) => { req.didContext = ctx.now ?? undefined; });
registerCourtRoutes(app, { get court() { return holder.w!.court; } } as unknown as GridServices);

function fresh(): World {
    const db = makePoliceDb();
    const audit = new AuditChain();
    const clock = { t: 100 };
    const nonceN = { n: 0 };
    // Every charge comes from a complaint; who is accused and who complained is fixed per charge.
    CHARGES.forEach((c, i) => {
        const inv = `4444444${i}-4444-4444-8444-444444444444`, cmp = `2222222${i}-2222-4222-8222-222222222222`;
        db.complaints.set(cmp, { complaint_id: cmp, grid_name: 'genesis', complainant_civic_did: NOUS[COMPLAINANT[i]], accused_civic_did: NOUS[ACCUSED[i]], status: 'investigating' });
        db.seedInvestigation({ investigation_id: inv, source_type: 'complaint', source_ref: cmp });
        db.seedCharge({ charge_id: c, accused: NOUS[ACCUSED[i]], sanction: SANCTION[i], status: 'filed', investigation_id: inv });
    });
    for (const d of NOUS) db.existence.set(d, passport(d));
    const unfrozen: string[] = [];
    const court = new CourtService({
        pool: db.pool, audit, gridName: 'genesis', nowTick: () => clock.t,
        nonce: () => sha(`nonce-${nonceN.n++}`),
        unfreeze: async (_g, d) => { unfrozen.push(d); const c = db.citizens.get(d); if (c) c.frozen = false; },
    });
    return { db, audit, court, clock, nonceN };
}

/** Who may never sit on a case, from the database as it is now. */
function excludedNow(w: World, kind: 'trial' | 'appeal', chargeId: string): Set<string> {
    const out = new Set<string>();
    for (const o of w.db.officers.values()) if (o.status === 'active') out.add(String(o.officer_civic_did));
    const i = CHARGES.indexOf(chargeId);
    out.add(NOUS[ACCUSED[i]]); out.add(NOUS[COMPLAINANT[i]]);
    if (kind === 'appeal') {
        const trial = [...w.db.cases.values()].find((c) => c.kind === 'trial' && c.charge_id === chargeId);
        if (trial) for (const j of w.db.jurors.values()) if (j.case_id === trial.case_id) out.add(String(j.juror_civic_did));
    }
    return out;
}

const seen = { appointed: 0, drawn: 0, appealDrawn: 0, votes: 0, convicted: 0, acquitted: 0, overturned: 0, upheld: 0, pending: 0, exileLifted: 0, exileKept: 0 };

async function runCase(initial: string[], ops: Op[]): Promise<void> {
    const w = fresh(); holder.w = w;
    for (const d of initial) w.db.seedCitizen(d);
    const police = new PoliceStore(w.db.pool, w.audit);
    const lawDeps = {
        gridName: 'genesis',
        isCitizen: async (_g: string, d: string) => { const c = w.db.citizens.get(d); return !!c && c.status === 'active' && !c.frozen; },
        appoint: (p: { gridName: string; officerDid: string; lawId: string; tick: number }) => police.appointOfficer(p),
        remove: (p: { gridName: string; officerDid: string; lawId: string; tick: number }) => police.removeOfficer(p),
    };
    const drawnSnapshot = new Map<string, Set<string>>();   // case → excluded set at draw time
    const caseFor = (c: number, appeal: boolean) => [...w.db.cases.values()].find((x) => x.kind === (appeal ? 'appeal' : 'trial') && x.charge_id === CHARGES[c]);

    const snapshotNewDraws = (exclAt: Map<string, Set<string>>) => {
        for (const c of w.db.cases.values()) {
            if (c.status !== 'jury_pending' && !drawnSnapshot.has(String(c.case_id))) {
                drawnSnapshot.set(String(c.case_id), exclAt.get(String(c.case_id)) ?? excludedNow(w, c.kind as 'trial' | 'appeal', String(c.charge_id)));
                if (c.kind === 'trial') seen.drawn++; else seen.appealDrawn++;
            }
        }
    };
    // The excluded set of each pending case, taken just before an op that may draw.
    const pendingExcl = () => new Map([...w.db.cases.values()].filter((c) => c.status === 'jury_pending')
        .map((c) => [String(c.case_id), excludedNow(w, c.kind as 'trial' | 'appeal', String(c.charge_id))]));

    const steps: Op[] = ops.flatMap((o): Op[] => o.t !== 'full' ? [o] : [
        o.appeal ? { t: 'appeal', c: o.c } : { t: 'trial', c: o.c },
        { t: 'jury', c: o.c, appeal: o.appeal, votes: o.votes },
        { t: 'advance' },
    ]);
    for (const o of steps) {
        const officersBefore = JSON.stringify([...w.db.officers.values()].map((x) => [x.officer_civic_did, x.status]).sort());
        const chargesBefore = new Map([...w.db.charges.values()].map((c) => [String(c.charge_id), String(c.status)]));
        const votesBefore = new Map([...w.db.jurors.entries()].map(([k, j]) => [k, j.vote]));
        let lawApplied = false;

        if (o.t === 'cite') {
            if (!w.db.citizens.has(o.did)) w.db.seedCitizen(o.did, { frozen: o.frozen });
            else w.db.citizens.get(o.did)!.frozen = o.frozen;
        } else if (o.t === 'law') {
            const body = o.act === 'other' ? JSON.stringify({ action: 'open_deck', deck: 2 }) : JSON.stringify({ action: o.act, officer: o.officer });
            const r = await onPoliceLawEnacted(body, lawId(o.n), w.clock.t, lawDeps);
            lawApplied = r === 'appointed' || r === 'removed';
            if (r === 'appointed') { seen.appointed++; const c = w.db.citizens.get(o.officer); expect(c && c.status === 'active' && !c.frozen && !o.officer.includes(':human:')).toBe(true); }
            if (o.act === 'other') expect(r).toBe('ignored');
        } else if (o.t === 'trial') {
            const excl = pendingExcl();
            const caseId = await w.court.openTrial(CHARGES[o.c]);
            excl.set(caseId, excludedNow(w, 'trial', CHARGES[o.c]));
            snapshotNewDraws(excl);
        } else if (o.t === 'vote') {
            const c = caseFor(o.c, o.appeal);
            const caseId = c ? String(c.case_id) : '00000000-0000-4000-8000-000000000000';
            const wasJuror = c ? w.db.jurors.has(`${caseId}|${o.by}`) : false;
            const before = c ? w.db.jurors.get(`${caseId}|${o.by}`)?.vote ?? null : null;
            const open = c && c.status === 'voting' && w.clock.t < Number(c.vote_deadline);
            ctx.now = { did: o.by, tier: 'civic_member' };
            const res = await app.inject({ method: 'POST', url: `/api/v1/court/${caseId}/vote`, payload: { vote: o.v } });
            const okKind = c && (c.kind === 'trial' ? ['guilty', 'not_guilty'] : ['overturn', 'uphold']).includes(o.v);
            if (res.statusCode === 201) {
                seen.votes++;
                expect(wasJuror && open && before === null && okKind).toBe(true);     // P-COURT-02
            } else if (wasJuror && open && before === null && okKind) {
                throw new Error(`a valid vote was refused: ${res.statusCode} ${res.body}`);
            }
        } else if (o.t === 'jury') {
            const c = caseFor(o.c, o.appeal);
            if (c && c.status === 'voting') {
                const js = [...w.db.jurors.values()].filter((j) => j.case_id === c.case_id).map((j) => String(j.juror_civic_did)).sort();
                for (let k = 0; k < js.length; k++) {
                    let v = o.votes[k];
                    if (v === 'skip') continue;
                    if (c.kind === 'trial') v = v === 'overturn' ? 'guilty' : v === 'uphold' ? 'not_guilty' : v;
                    else v = v === 'guilty' ? 'overturn' : v === 'not_guilty' ? 'uphold' : v;
                    const before = w.db.jurors.get(`${c.case_id}|${js[k]}`)?.vote ?? null;
                    const open = w.clock.t < Number(c.vote_deadline);
                    ctx.now = { did: js[k], tier: 'civic_member' };
                    const res = await app.inject({ method: 'POST', url: `/api/v1/court/${c.case_id}/vote`, payload: { vote: v } });
                    if (res.statusCode === 201) { seen.votes++; expect(open && before === null).toBe(true); }
                    else expect(open && before === null).toBe(false);
                }
            }
        } else if (o.t === 'time') {
            w.clock.t += o.k;
        } else if (o.t === 'sweep' || o.t === 'advance') {
            if (o.t === 'advance') w.clock.t += 61;   // past every open deadline (VOTE_WINDOW_TICKS = 60)
            const excl = pendingExcl();
            await w.court.sweep();
            snapshotNewDraws(excl);
            // P-COURT-04: nothing is left voting past its deadline or with every vote in.
            for (const c of w.db.cases.values()) {
                if (c.status !== 'voting') continue;
                const js = [...w.db.jurors.values()].filter((j) => j.case_id === c.case_id);
                expect(w.clock.t < Number(c.vote_deadline)).toBe(true);
                expect(js.some((j) => j.vote === null)).toBe(true);
            }
        } else if (o.t === 'execute') {
            const ch = w.db.charges.get(CHARGES[o.c])!;
            if (ch.status === 'convicted') {
                await police.recordSanction({ gridName: 'genesis', chargeId: CHARGES[o.c], accusedDid: String(ch.accused_civic_did), sanctionType: ch.recommended_sanction as 'freeze', tick: w.clock.t });
                if (ch.recommended_sanction === 'freeze') { const z = w.db.citizens.get(String(ch.accused_civic_did)); if (z) z.frozen = true; }
            }
        } else if (o.t === 'appeal') {
            const ch = w.db.charges.get(CHARGES[o.c])!;
            if (ch.status === 'convicted') {
                await police.recordSanction({ gridName: 'genesis', chargeId: CHARGES[o.c], accusedDid: String(ch.accused_civic_did), sanctionType: ch.recommended_sanction as 'freeze', tick: w.clock.t });
            }
            const sn = [...w.db.sanctions.values()].find((x) => x.charge_id === CHARGES[o.c]);
            if (sn && ![...w.db.appeals.values()].some((a) => a.sanction_id === sn.sanction_id)) {
                const appealId = await police.fileAppeal({ gridName: 'genesis', sanctionId: String(sn.sanction_id), appellantDid: String(sn.accused_civic_did), grounds: 'x', tick: w.clock.t });
                const excl = pendingExcl();
                const caseId = await w.court.openAppeal(appealId, CHARGES[o.c]);
                excl.set(caseId, excludedNow(w, 'appeal', CHARGES[o.c]));
                snapshotNewDraws(excl);
            }
        }

        // ── invariants after every step ──────────────────────────────────────────────────────
        // P-POLICE-06
        const officersAfter = JSON.stringify([...w.db.officers.values()].map((x) => [x.officer_civic_did, x.status]).sort());
        if (officersAfter !== officersBefore) expect(lawApplied).toBe(true);
        // P-COURT-02: no vote changed except one accepted in this step
        for (const [k, v] of votesBefore) if (v !== null) expect(w.db.jurors.get(k)?.vote).toBe(v);
        for (const c of w.db.cases.values()) {
            const js = [...w.db.jurors.values()].filter((j) => j.case_id === c.case_id).map((j) => String(j.juror_civic_did));
            if (c.status === 'jury_pending') { expect(js).toHaveLength(0); continue; }
            // P-COURT-01: the jury is the draw the seed gives; the nonce matches its commit
            const pool = JSON.parse(String(c.pool_json)) as string[];
            const excl = drawnSnapshot.get(String(c.case_id))!;
            expect(excl).toBeDefined();
            expect(nonceCommit(String(c.draw_nonce))).toBe(c.nonce_commit);
            const again = drawJury(pool, excl, drawSeed(String(c.case_id), String(c.chain_head), String(c.draw_nonce)), juryTarget(c.kind as 'trial'));
            expect(again?.slice().sort()).toEqual(js.slice().sort());
            for (const d of js) {
                expect(d.includes(':human:')).toBe(false);
                expect(excl.has(d)).toBe(false);
                expect(NOUS.includes(d)).toBe(true);
            }
            expect(js.length).toBeGreaterThanOrEqual(3);
            expect(js.length).toBeLessThanOrEqual(juryTarget(c.kind as 'trial'));
            // P-COURT-05: appeal jury disjoint from the first jury
            if (c.kind === 'appeal') {
                const trial = [...w.db.cases.values()].find((x) => x.kind === 'trial' && x.charge_id === c.charge_id)!;
                const first = [...w.db.jurors.values()].filter((j) => j.case_id === trial.case_id).map((j) => j.juror_civic_did);
                for (const d of js) expect(first.includes(d)).toBe(false);
            }
            // P-COURT-03 / 05: a decided case's outcome is the rule applied to its votes, and its subject follows
            if (c.status === 'decided') {
                const votes = [...w.db.jurors.values()].filter((j) => j.case_id === c.case_id && j.vote !== null).map((j) => j.vote as Vote);
                const v = verdict(c.kind as 'trial', votes);
                expect(c.outcome).toBe(v.outcome);
                if (c.kind === 'trial') expect(['convicted', 'acquitted', 'executed']).toContain(w.db.charges.get(String(c.charge_id))?.status);
                if (c.kind === 'trial' && w.db.charges.get(String(c.charge_id))?.status !== 'executed') expect(w.db.charges.get(String(c.charge_id))?.status).toBe(v.outcome);
                if (c.kind === 'appeal') expect(w.db.appeals.get(String(c.subject_id))?.status).toBe(v.outcome);
            }
            // P-COURT-06: before the verdict the view names no juror and shows no vote
            if (c.status !== 'decided') {
                const view = await w.court.view(String(c.case_id));
                expect(view!.jurors).toBeUndefined();
                expect(view!.draw_nonce).toBeUndefined();
                expect(JSON.stringify(view)).not.toMatch(/did:civic/);
            }
        }
        // P-COURT-03: a charge changes from filed only through its own decided trial
        for (const [id, before] of chargesBefore) {
            const after = String(w.db.charges.get(id)?.status);
            if (before === 'filed' && after !== 'filed') {
                const trial = [...w.db.cases.values()].find((x) => x.kind === 'trial' && x.charge_id === id);
                expect(trial?.status).toBe('decided');
                expect(trial?.outcome).toBe(after);
            }
        }
        // P-COURT-07: on the register exactly while an exile of that Nous here stands
        for (const n of NOUS) {
            const standing = [...w.db.sanctions.values()].some((sn) => sn.sanction_type === 'exile' && sn.accused_civic_did === n
                && ![...w.db.appeals.values()].some((a) => a.sanction_id === sn.sanction_id && a.status === 'overturned'));
            expect(w.db.register.has(`${passport(n)}|genesis`)).toBe(standing);
        }
        // P-COURT-06 on the chain: no court event carries a raw DID
        for (const e of [...w.audit.query({ eventType: 'court.jury_drawn' }), ...w.audit.query({ eventType: 'court.verdict' })]) {
            expect(JSON.stringify(e.payload)).not.toMatch(/did:/);
        }
    }
    // How often an overturned exile was lifted, or kept because another exile of the Nous stood.
    for (const a of w.db.appeals.values()) {
        const sn = w.db.sanctions.get(String(a.sanction_id));
        if (a.status === 'overturned' && sn?.sanction_type === 'exile') {
            if (w.db.register.has(`${passport(String(sn.accused_civic_did))}|genesis`)) seen.exileKept++; else seen.exileLifted++;
        }
    }
    for (const c of w.db.cases.values()) {
        if (c.status === 'jury_pending') seen.pending++;
        if (c.outcome) seen[c.outcome as 'convicted']++;
    }
}

describe('D-POL-02/03 jury court — stateful properties over the real court', () => {
    it('P-POLICE-06 and P-COURT-01…06 hold after every step of any sequence', async () => {
        await app.ready();
        // Small Grids (no jury possible, or a jury of 3) and full ones (room for an appeal jury of 7).
        const initial = fc.oneof(
            { arbitrary: fc.subarray(NOUS, { minLength: 0, maxLength: NOUS.length }), weight: 1 },
            { arbitrary: fc.subarray(NOUS, { minLength: 12, maxLength: NOUS.length }), weight: 1 },
        );
        await fc.assert(fc.asyncProperty(initial, fc.array(op, { minLength: 1, maxLength: 45, size: 'max' }), runCase), opts);
        console.log(`[court properties] reached: ${JSON.stringify(seen)}`);
        for (const [k, n] of Object.entries(seen)) expect(n, `never reached: ${k}`).toBeGreaterThan(0);
    }, 3_600_000);
});

describe('P-COURT-03 — the verdict rule, on generated votes', () => {
    it('a trial convicts iff at least 3 votes and at least 2/3 guilty; an appeal overturns iff at least 3 and at least half', () => {
        fc.assert(fc.property(fc.array(fc.constantFrom(...VOTES), { maxLength: 9 }), (vs) => {
            const t = verdict('trial', vs); const a = verdict('appeal', vs);
            const g = vs.filter((v) => v === 'guilty').length, ng = vs.filter((v) => v === 'not_guilty').length;
            const ov = vs.filter((v) => v === 'overturn').length, up = vs.filter((v) => v === 'uphold').length;
            expect(t.outcome).toBe(g + ng >= 3 && 3 * g >= 2 * (g + ng) ? 'convicted' : 'acquitted');
            expect(a.outcome).toBe(ov + up >= 3 && 2 * ov >= ov + up ? 'overturned' : 'upheld');
        }), opts);
    });
});
