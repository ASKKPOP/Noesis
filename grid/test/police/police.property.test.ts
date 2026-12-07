/**
 * D-POL-01 (operator 2026-12-04, "build police role with crew"; overturns D-SEC-07) — Police officers.
 * Stateful property test: generated sequences of the actions in verification/tla/Police.tla, by any
 * caller (the Polis, citizens who are or are not officers, a frozen citizen, a person, nobody),
 * run against the REAL routes (police.ts, market.ts /police/investigate) and PoliceStore over the
 * fake Police database (test/helpers/police-db.ts). Every invariant is checked after every step.
 *
 * P-POLICE-01: an investigation, a charge or a sanction is made only by a caller who was an active officer.
 * P-POLICE-02: officers are only eligible Nous; only an enacted Polis vote changes them (D-POL-02).
 * P-POLICE-03: every charge cites an investigation that was open and is about the charged accused.
 * P-POLICE-04: at most one sanction per charge, only after conviction, of the convicted kind — even when
 *              two executions race.
 * P-POLICE-05: a complaint by any citizen is accepted whoever the officers are.
 *
 * Sanctions are correctness-critical: 10,000 cases × 10 seeds (FC_SEED printed; FC_RUNS to change).
 */
import { describe, expect, it, vi } from 'vitest';
import fc from 'fast-check';
import Fastify, { type FastifyInstance } from 'fastify';
import { createHash } from 'node:crypto';
import { AuditChain } from '../../src/audit/chain.js';
import { registerPoliceRoutes } from '../../src/api/routes/police.js';
import { registerMarketRoutes } from '../../src/api/routes/market.js';
import { disputeAccused, PoliceStore } from '../../src/police/police-store.js';
import { onPoliceLawEnacted } from '../../src/police/police-law.js';
import type { GridServices } from '../../src/api/server.js';
import type { DIDContext } from '../../src/api/preHandlers/types.js';
import { makePoliceDb, type PoliceDb } from '../helpers/police-db.js';

const SEED = process.env.FC_SEED ? Number(process.env.FC_SEED) : Math.floor(Math.random() * 2 ** 31);
const RUNS = Number(process.env.FC_RUNS ?? 10_000);
console.log(`[police properties] seed=${SEED} runs=${RUNS}`);
const opts = { seed: SEED, numRuns: RUNS };
const sha = (s: string) => createHash('sha256').update(s).digest('hex');

const ALICE = 'did:civic:noesis:alice';
const BOB = 'did:civic:noesis:bob';
const CAROL = 'did:civic:noesis:carol';        // a citizen, but frozen: never eligible
const DAVE = 'did:civic:noesis:human:dave';    // a person: never eligible
const EVE = 'did:civic:noesis:eve';            // not a citizen of this Grid
const DIDS = [ALICE, BOB, CAROL, DAVE, EVE];
const ELIGIBLE = new Set([ALICE, BOB]);
const LAW_ACTIVE = '11111111-1111-4111-8111-111111111111';
const LAW_REPEALED = '22222222-2222-4222-8222-222222222222';
const LAW_UNKNOWN = '33333333-3333-4333-8333-333333333333';
const DISPUTE = '44444444-4444-4444-8444-444444444444';
const ALLEGED = '55555555-5555-4555-8555-555555555555';

type Who = 'gov' | 'none' | (typeof DIDS)[number];
const ctxOf = (w: Who): DIDContext | null =>
    w === 'none' ? null : w === 'gov' ? { did: 'did:gov:noesis:session', tier: 'government' } : { did: w, tier: 'civic_member' };

const who = fc.constantFrom<Who>('gov', 'none', ...DIDS);
const did = fc.constantFrom(...DIDS);
const kind = fc.constantFrom('freeze', 'exile', 'fine', 'warning');
const idx = fc.nat({ max: 5 });
type Op =
    | { t: 'appoint'; by: Who; target: string; law: string }
    | { t: 'remove'; by: Who; target: string; law: string }
    | { t: 'complain'; by: Who; accused: string }
    | { t: 'investigate'; by: Who; i: number }
    | { t: 'investigateDispute'; by: Who }
    | { t: 'charge'; by: Who; i: number; accused: string | 'source'; kind: string }
    | { t: 'convict'; by: Who; i: number; guilty: boolean }
    | { t: 'execute'; by: Who; i: number }
    | { t: 'race'; a: Who; b: Who; i: number };
// Weighted so whole pipelines (appoint → complaint → investigation → charge → conviction →
// execution, and races) happen often, while every hostile caller still appears.
const law = fc.oneof({ arbitrary: fc.constant(LAW_ACTIVE), weight: 6 }, { arbitrary: fc.constantFrom(LAW_REPEALED, LAW_UNKNOWN), weight: 1 });
const polis = fc.oneof({ arbitrary: fc.constant<Who>('gov'), weight: 6 }, { arbitrary: who, weight: 1 });
const officerish = fc.oneof({ arbitrary: fc.constantFrom<Who>(ALICE, BOB), weight: 6 }, { arbitrary: who, weight: 2 });
const target = fc.oneof({ arbitrary: fc.constantFrom(ALICE, BOB), weight: 4 }, { arbitrary: did, weight: 1 });
const op: fc.Arbitrary<Op> = fc.oneof(
    { arbitrary: fc.record({ t: fc.constant('appoint' as const), by: polis, target, law }), weight: 3 },
    { arbitrary: fc.record({ t: fc.constant('remove' as const), by: polis, target, law }), weight: 1 },
    { arbitrary: fc.record({ t: fc.constant('complain' as const), by: who, accused: did }), weight: 3 },
    { arbitrary: fc.record({ t: fc.constant('investigate' as const), by: officerish, i: idx }), weight: 3 },
    { arbitrary: fc.record({ t: fc.constant('investigateDispute' as const), by: officerish }), weight: 1 },
    { arbitrary: fc.record({ t: fc.constant('charge' as const), by: officerish, i: idx, accused: fc.oneof({ arbitrary: fc.constant<'source'>('source'), weight: 4 }, { arbitrary: did, weight: 1 }), kind }), weight: 3 },
    { arbitrary: fc.record({ t: fc.constant('convict' as const), by: polis, i: idx, guilty: fc.oneof({ arbitrary: fc.constant(true), weight: 3 }, { arbitrary: fc.constant(false), weight: 1 }) }), weight: 3 },
    { arbitrary: fc.record({ t: fc.constant('execute' as const), by: officerish, i: idx }), weight: 2 },
    { arbitrary: fc.record({ t: fc.constant('race' as const), a: officerish, b: officerish, i: idx }), weight: 2 },
);

/** One app over a holder, so each case gets a fresh database and audit chain without rebuilding Fastify. */
function world(): { app: FastifyInstance; reset: () => { db: PoliceDb; audit: AuditChain }; ctx: { now: DIDContext | null } } {
    const holder: { db: PoliceDb; audit: AuditChain } = { db: makePoliceDb(), audit: new AuditChain() };
    const ctx: { now: DIDContext | null } = { now: null };
    const civicDidStore = {
        markFrozen: vi.fn(async () => true),
        markUnfrozen: vi.fn(async () => true),
        get: async (_g: string, d: string) => {
            if (d === ALICE || d === BOB || d === DAVE) return { civicDid: d, status: 'active', frozen: false };
            if (d === CAROL) return { civicDid: d, status: 'active', frozen: true };
            return null;
        },
    };
    const services = {
        gridName: 'genesis', currentTick: () => 7, civicDidStore,
        get pool() { return holder.db.pool; },
        get audit() { return holder.audit; },
        businessDidStore: { listByCivicDid: async () => [] },
    } as unknown as GridServices;
    const app = Fastify({ logger: false });
    // A racing request carries its own caller (x-test-ctx), set before both are sent.
    app.addHook('onRequest', async (req) => {
        const h = req.headers['x-test-ctx'];
        const c = typeof h === 'string' ? (JSON.parse(h) as DIDContext | null) : ctx.now;
        req.didContext = c ?? undefined;
    });
    registerPoliceRoutes(app, services);
    void registerMarketRoutes(app, services);
    const reset = () => {
        holder.db = makePoliceDb();
        holder.audit = new AuditChain();
        holder.db.seedLaw(LAW_ACTIVE);
        holder.db.seedLaw(LAW_REPEALED, 'repealed');
        holder.db.seedDispute({ dispute_id: DISPUTE, buyer: BOB, seller: ALICE, complainant_hash: sha(BOB) });
        return holder;
    };
    return { app, reset, ctx };
}

const W = world();

/** D-POL-02 deps over the fake database: the same eligibility the Grid checks at enactment. */
function lawDeps(db: PoliceDb, audit: AuditChain) {
    const police = new PoliceStore(db.pool, audit);
    return {
        gridName: 'genesis',
        isCitizen: async (_g: string, d: string) => d === ALICE || d === BOB,
        appoint: (p: { gridName: string; officerDid: string; lawId: string; tick: number }) => police.appointOfficer(p),
        remove: (p: { gridName: string; officerDid: string; lawId: string; tick: number }) => police.removeOfficer(p),
    };
}
/** How often each step really happened across all cases (a property that never reaches a step tests nothing). */
const seen = { appointed: 0, removed: 0, complaints: 0, investigations: 0, charges: 0, convictions: 0, executions: 0, raceLost: 0, refusedNonOfficer: 0 };

async function runCase(ops: Op[]): Promise<void> {
    const { db, audit } = W.reset();
    const complaintIds: string[] = [];
    const invIds: string[] = [];
    const chargeIds: string[] = [];
    const call = async (by: Who, method: 'GET' | 'POST', url: string, payload?: Record<string, unknown>) => {
        W.ctx.now = ctxOf(by);
        return W.app.inject({ method, url, payload });
    };
    const isOfficer = (w: Who) => typeof w === 'string' && db.officers.get(`genesis|${w}`)?.status === 'active';
    const sizes = () => [db.investigations.size, db.charges.size, db.sanctions.size].join(',');
    const pick = (a: string[], i: number) => (a.length ? a[i % a.length] : '00000000-0000-4000-8000-00000000000' + (i % 10));

    for (const o of ops) {
        const before = sizes();
        const officersBefore = JSON.stringify([...db.officers.values()].map((x) => [x.officer_civic_did, x.status]).sort());
        if (o.t === 'appoint' || o.t === 'remove') {
            // D-POL-02: 'gov' stands for an ENACTED Polis vote (police-law.ts); anyone else tries the
            // old Government-session route, which no longer exists.
            if (o.by === 'gov') {
                const body = JSON.stringify({ action: o.t === 'appoint' ? 'appoint_police_officer' : 'remove_police_officer', officer: o.target });
                await onPoliceLawEnacted(body, o.law, 7, lawDeps(db, audit));
            } else {
                const res = o.t === 'appoint'
                    ? await call(o.by, 'POST', '/api/v1/police/officers', { officer_civic_did: o.target, law_id: o.law })
                    : await call(o.by, 'POST', `/api/v1/police/officers/${o.target}/remove`, { law_id: o.law });
                expect(res.statusCode).toBe(404);
            }
            const changed = JSON.stringify([...db.officers.values()].map((x) => [x.officer_civic_did, x.status]).sort()) !== officersBefore;
            // P-POLICE-02: only an enacted vote changes the officers, and only an eligible Nous is appointed.
            if (changed) {
                expect(o.by).toBe('gov');
                if (o.t === 'appoint') expect(ELIGIBLE.has(o.target)).toBe(true);
                seen[o.t === 'appoint' ? 'appointed' : 'removed']++;
            }
        } else if (o.t === 'complain') {
            const res = await call(o.by, 'POST', '/api/v1/police/complaint', { accused_civic_did: o.accused, cited_law_id: ALLEGED });
            // P-POLICE-05: any Civic-DID bearer may complain about someone else, officers or not.
            const citizen = o.by !== 'gov' && o.by !== 'none';
            if (citizen && o.by !== o.accused) { expect(res.statusCode).toBe(201); complaintIds.push(res.json().complaint_id); seen.complaints++; }
            else expect(res.statusCode).toBeGreaterThanOrEqual(400);
        } else if (o.t === 'investigate' || o.t === 'investigateDispute') {
            const wasOfficer = isOfficer(o.by);
            const res = o.t === 'investigate'
                ? await call(o.by, 'POST', `/api/v1/police/complaint/${pick(complaintIds, o.i)}/investigate`)
                : await call(o.by, 'POST', '/api/v1/police/investigate', { source_type: 'marketplace_dispute', source_ref: DISPUTE });
            if (res.statusCode < 300) { expect(wasOfficer).toBe(true); invIds.push(res.json().investigation_id); seen.investigations++; }  // P-POLICE-01
            if (!wasOfficer) { expect(res.statusCode).toBeGreaterThanOrEqual(400); expect(sizes()).toBe(before); if (res.statusCode === 403) seen.refusedNonOfficer++; }
        } else if (o.t === 'charge') {
            const wasOfficer = isOfficer(o.by);
            const inv = pick(invIds, o.i);
            const row = db.investigations.get(inv);
            const source = row?.source_type === 'complaint'
                ? (db.complaints.get(String(row.source_ref))?.accused_civic_did as string | undefined)
                : row ? (disputeAccused({ dispute_status: 'pending_police', complainant_civic_did_hash: sha(BOB), buyer_civic_did: BOB, seller_civic_did: ALICE }) ?? undefined) : undefined;
            const accused = o.accused === 'source' ? (source ?? ALICE) : o.accused;
            const res = await call(o.by, 'POST', '/api/v1/police/charge', { investigation_id: inv, accused_civic_did: accused, alleged_law_id: ALLEGED, recommended_sanction: o.kind });
            if (res.statusCode < 300) {
                expect(wasOfficer).toBe(true);                       // P-POLICE-01
                expect(row?.status).toBe('open');                    // P-POLICE-03
                expect(accused).toBe(source);
                chargeIds.push(res.json().charge_id);
                seen.charges++;
            } else expect(sizes()).toBe(before);
        } else if (o.t === 'convict') {
            // D-POL-03: a verdict comes only from a jury (court.property.test.ts covers how). Here
            // 'gov' stands for a jury verdict on a filed charge; anyone else tries the old route.
            const c = pick(chargeIds, o.i);
            if (o.by === 'gov') {
                const ch = db.charges.get(c);
                if (ch && ch.status === 'filed') { ch.status = o.guilty ? 'convicted' : 'acquitted'; if (o.guilty) seen.convictions++; }
            } else {
                const res = await call(o.by, 'POST', `/api/v1/police/charge/${c}/convict`, { convicted: o.guilty, gov_session_id: ALLEGED });
                expect(res.statusCode).toBe(404);
            }
        } else {
            const c = pick(chargeIds, o.i);
            const wasConvicted = db.charges.get(c)?.status === 'convicted';
            const callers = o.t === 'race' ? [o.a, o.b] : [o.by];
            const officerFlags = callers.map(isOfficer);
            const results = await Promise.all(callers.map((w) => W.app.inject({
                method: 'POST', url: `/api/v1/police/charge/${c}/execute-sanction`,
                payload: { sanction_type: 'freeze', amount_wei: '9' }, headers: { 'x-test-ctx': JSON.stringify(ctxOf(w)) },
            })));
            const ok = results.filter((r) => r.statusCode < 300).length;
            // P-POLICE-04: at most one execution wins, and only on a convicted charge.
            expect(ok).toBeLessThanOrEqual(1);
            if (!wasConvicted) expect(ok).toBe(0);
            seen.executions += ok;
            if (ok === 1 && results.some((r) => r.statusCode === 409)) seen.raceLost++;
            results.forEach((r, k) => { if (r.statusCode < 300) expect(officerFlags[k]).toBe(true); });  // P-POLICE-01
        }

        // ── invariants after every step ───────────────────────────────────────────────────
        for (const o2 of db.officers.values()) if (o2.status === 'active') expect(ELIGIBLE.has(String(o2.officer_civic_did))).toBe(true);
        const perCharge = new Map<string, number>();
        for (const s of db.sanctions.values()) perCharge.set(String(s.charge_id), (perCharge.get(String(s.charge_id)) ?? 0) + 1);
        for (const [c, n] of perCharge) {
            expect(n).toBe(1);
            expect(db.charges.get(c)?.status).toBe('executed');
        }
        for (const s of db.sanctions.values()) expect(s.sanction_type).toBe(db.charges.get(String(s.charge_id))?.recommended_sanction);
        for (const ch of db.charges.values()) {
            if (ch.status === 'executed') expect(perCharge.get(String(ch.charge_id))).toBe(1);
            const inv = db.investigations.get(String(ch.investigation_id));
            expect(inv).toBeDefined();
        }
        const evs = [...audit.query({ eventType: 'police.officer_appointed' }), ...audit.query({ eventType: 'police.officer_removed' })];
        for (const e of evs) expect(JSON.stringify(e.payload)).not.toMatch(/did:civic/);
    }
}

describe('D-POL-01 Police officers — stateful properties over the real routes', () => {
    it('P-POLICE-01…05 hold after every step of any sequence of police actions by any caller', async () => {
        await W.app.ready();
        await fc.assert(fc.asyncProperty(fc.array(op, { minLength: 1, maxLength: 40, size: 'max' }), runCase), opts);
        console.log(`[police properties] reached: ${JSON.stringify(seen)}`);
        // Every step of the pipeline, and a lost race, must actually be exercised.
        for (const [k, n] of Object.entries(seen)) expect(n, `never reached: ${k}`).toBeGreaterThan(0);
    }, 1_800_000);
});

describe('P-POLICE-03 — disputeAccused names the party who did not raise the dispute', () => {
    it('for any buyer, seller and raiser', () => {
        const party = fc.constantFrom(...DIDS, 'did:civic:noesis:x');
        fc.assert(fc.property(party, party, party, (buyer, seller, raiser) => {
            const got = disputeAccused({ dispute_status: 'pending_police', complainant_civic_did_hash: sha(raiser), buyer_civic_did: buyer, seller_civic_did: seller });
            const b = raiser === buyer; const s = raiser === seller;
            if (b === s) expect(got).toBeNull();
            else expect(got).toBe(b ? seller : buyer);
            if (got !== null) expect(sha(got)).not.toBe(sha(raiser));
        }), opts);
    });
});
