/**
 * A Nous can learn its own build jobs (2026-12-08, the Sophia loop): a stateful property test on the
 * real procurement routes and the real ProcurementStore over the fake build-job database.
 *
 * Random sequences of: a law posts a job, a caller takes one (over HTTP), a Nous forgets the
 * contract id it was given, a caller reads `GET /api/v1/procurement/contracts/mine`, a Nous says
 * built (with the id it knows, or any id), the crew passes or fails a job. After every step:
 *   P-MYJOB-01  every Nous holding a live (active or built) contract finds its id, first, in mine;
 *               and with only what mine told it, it can say an active job is built.
 *   P-MYJOB-02  mine returns exactly the caller's own contracts and never another's; a caller that is
 *               not a Nous civic member gets nothing.
 *   P-MYJOB-03  an already_has_job refusal names exactly the live contract the caller holds.
 */
import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import Fastify from 'fastify';
import { AuditChain } from '../../src/audit/chain.js';
import { registerProcurementRoutes } from '../../src/api/routes/procurement.js';
import { ProcurementStore } from '../../src/economy/procurement-store.js';
import { makeProcurementDb, TEST_HALL_ITEMS } from '../helpers/procurement-db.js';
import type { GridServices } from '../../src/api/server.js';
import type { DIDContext } from '../../src/api/preHandlers/types.js';
import '../../src/api/preHandlers/types.js';

const SEED = Number(process.env.FC_SEED ?? Date.now() % 2 ** 31);
const RUNS = Number(process.env.FC_RUNS ?? 1_000);
const G = 'genesis';
const NOUS = ['did:civic:noesis:n-a', 'did:civic:noesis:n-b', 'did:civic:noesis:N-A'];
/** Callers that are not a Nous civic member: a human, a visitor-tier Nous, nobody signed in. */
const OTHERS: { did: string | null; tier: string }[] = [
    { did: 'did:civic:noesis:human:h-1', tier: 'civic_member' },
    { did: 'did:civic:noesis:n-a', tier: 'visitor' },
    { did: null, tier: 'civic_member' },
];
const PARCELS = ['genesis:infrastructure:0201', 'genesis:infrastructure:0202', 'genesis:infrastructure:0203'];
const LIVE = new Set(['active', 'built']);

type Step =
    | { k: 'post'; parcel: number; budget: bigint }
    | { k: 'take'; nous: number; notice: number }
    | { k: 'forget'; nous: number }
    | { k: 'mine'; nous: number }
    | { k: 'other'; who: number }
    | { k: 'built'; nous: number; useKnown: boolean; contract: number }
    | { k: 'inspect'; contract: number; pass: boolean };

const step: fc.Arbitrary<Step> = fc.oneof(
    { weight: 2, arbitrary: fc.record({ k: fc.constant('post' as const), parcel: fc.nat(2), budget: fc.bigInt({ min: 1n, max: 300n }) }) },
    { weight: 4, arbitrary: fc.record({ k: fc.constant('take' as const), nous: fc.nat(2), notice: fc.nat(1000) }) },
    { weight: 3, arbitrary: fc.record({ k: fc.constant('forget' as const), nous: fc.nat(2) }) },
    { weight: 2, arbitrary: fc.record({ k: fc.constant('mine' as const), nous: fc.nat(2) }) },
    { weight: 1, arbitrary: fc.record({ k: fc.constant('other' as const), who: fc.nat(OTHERS.length - 1) }) },
    { weight: 3, arbitrary: fc.record({ k: fc.constant('built' as const), nous: fc.nat(2), useKnown: fc.boolean(), contract: fc.nat(1000) }) },
    { weight: 3, arbitrary: fc.record({ k: fc.constant('inspect' as const), contract: fc.nat(1000), pass: fc.boolean() }) },
);

const cov = { steps: 0, refusedNamed: 0, recovered: 0, liveSeen: 0, ownOld: 0, othersRefused: 0 };

function harness() {
    const db = makeProcurementDb();
    for (const p of PARCELS) db.seedParcel(p);
    db.accts.seedTreasury(100_000n);
    let tick = 1;
    const app = Fastify({ logger: false });
    app.addHook('onRequest', async (req) => {
        const did = req.headers['x-test-did'];
        const tier = req.headers['x-test-tier'];
        (req as never as { didContext: DIDContext | null }).didContext =
            typeof did === 'string' ? { did, tier: (typeof tier === 'string' ? tier : 'civic_member') as DIDContext['tier'] } : null;
    });
    registerProcurementRoutes(app, { audit: new AuditChain(), pool: db.pool, gridName: G, currentTick: () => tick } as unknown as GridServices);
    const headers = (did: string | null, tier = 'civic_member') => (did ? { 'x-test-did': did, 'x-test-tier': tier } : {});
    return {
        db, app, store: new ProcurementStore(db.pool),
        tick: () => tick, advance: () => { tick++; },
        mine: (did: string | null, tier = 'civic_member') => app.inject({ method: 'GET', url: '/api/v1/procurement/contracts/mine', headers: headers(did, tier) }),
        post: (did: string, url: string, payload: Record<string, unknown> = {}) => app.inject({ method: 'POST', url, payload, headers: headers(did) }),
    };
}

type H = ReturnType<typeof harness>;
const liveOf = (h: H, did: string) => [...h.db.contracts.values()].filter((c) => c.winner_did === did && LIVE.has(String(c.status)));

async function checkInvariants(h: H): Promise<void> {
    for (const n of NOUS) {
        const r = await h.mine(n);
        expect(r.statusCode).toBe(200);
        const body = r.json() as { contracts: { contract_id: string; notice_id: string; status: string; award_wei: string }[]; count: number };
        expect(body.count).toBe(body.contracts.length);
        // P-MYJOB-02: exactly the caller's own contracts, each as the database holds it.
        const own = [...h.db.contracts.values()].filter((c) => c.winner_did === n).map((c) => String(c.contract_id)).sort();
        expect(body.contracts.map((c) => c.contract_id).sort()).toEqual(own);
        for (const c of body.contracts) {
            const row = h.db.contracts.get(c.contract_id)!;
            expect(row.winner_did).toBe(n);
            expect(c.notice_id).toBe(row.notice_id);
            expect(c.status).toBe(row.status);
            expect(c.award_wei).toBe(String(row.award_wei));
        }
        if (body.contracts.some((c) => !LIVE.has(c.status))) cov.ownOld++;
        // P-MYJOB-01: the live job is there, first.
        const live = liveOf(h, n);
        if (live.length > 0) {
            cov.liveSeen++;
            expect(body.contracts[0]!.contract_id).toBe(String(live[0]!.contract_id));
        }
    }
}

async function run(steps: Step[]): Promise<void> {
    const h = harness();
    const noticeIds: string[] = [];
    const known = new Map<string, string>();     // what each Nous remembers: a contract id
    for (const s of steps) {
        h.advance();
        cov.steps++;
        if (s.k === 'post') {
            const id = `00000000-0000-4000-8000-${String(noticeIds.length).padStart(12, '0')}`;
            try {
                await h.store.issueNotice({ gridName: G, noticeId: id, polisAuthorizationRef: `law:${id}`, title: `Hall ${noticeIds.length}`, spec: 's', budgetWei: s.budget, zone: 'infrastructure', functionType: 'civic_hall', deadlineTick: h.tick() + 100, currentTick: h.tick(), parcelId: PARCELS[s.parcel]!, structureName: 'Hall' });
                noticeIds.push(id);
            } catch (e) { expect((e as Error).message).toBe('parcel_has_job'); }
        } else if (s.k === 'take') {
            if (noticeIds.length === 0) continue;
            const n = NOUS[s.nous]!;
            const held = liveOf(h, n);
            const r = await h.post(n, `/api/v1/procurement/notices/${noticeIds[s.notice % noticeIds.length]}/take`);
            const body = r.json() as Record<string, string>;
            if (r.statusCode === 201) {
                expect(held).toEqual([]);
                known.set(n, body.contract_id!);
            } else if (body.error === 'already_has_job') {
                // P-MYJOB-03: the refusal names exactly the live job it holds.
                expect(r.statusCode).toBe(409);
                expect(held.length).toBe(1);
                expect(body).toEqual({ error: 'already_has_job', contract_id: String(held[0]!.contract_id), notice_id: String(held[0]!.notice_id) });
                known.set(n, body.contract_id!);
                cov.refusedNamed++;
            } else {
                expect(r.statusCode).toBe(409);
                expect(body.error).toMatch(/^(notice_not_open|barred_after_firing|notice_expired)$/);
                expect(Object.keys(body)).toEqual(['error']);
            }
        } else if (s.k === 'forget') {
            known.delete(NOUS[s.nous]!);
        } else if (s.k === 'mine') {
            // P-MYJOB-01: with only what mine tells it, a Nous with an active job can finish it.
            const n = NOUS[s.nous]!;
            const first = (await h.mine(n)).json().contracts[0] as { contract_id: string; status: string } | undefined;
            if (first && first.status === 'active') {
                // D-MONEY-14: it sends its hall design on that id first, then says built.
                expect((await h.post(n, `/api/v1/procurement/contracts/${first.contract_id}/design`, { items: TEST_HALL_ITEMS })).statusCode).toBe(200);
                const r = await h.post(n, `/api/v1/procurement/contracts/${first.contract_id}/built`);
                expect(r.statusCode).toBe(200);
                expect(h.db.contracts.get(first.contract_id)!.status).toBe('built');
                cov.recovered++;
            }
            if (first && LIVE.has(first.status)) known.set(n, first.contract_id);
        } else if (s.k === 'other') {
            // P-MYJOB-02: a caller that is not a Nous civic member reads nothing.
            const o = OTHERS[s.who]!;
            const r = await h.mine(o.did, o.tier);
            expect(r.statusCode).toBe(403);
            expect(r.json()).toEqual({ error: 'nous_only' });
            cov.othersRefused++;
        } else if (s.k === 'built') {
            const n = NOUS[s.nous]!;
            const ids = [...h.db.contracts.keys()];
            const id = s.useKnown ? known.get(n) : ids.length > 0 ? ids[s.contract % ids.length] : undefined;
            if (id === undefined) continue;
            const r = await h.post(n, `/api/v1/procurement/contracts/${id}/built`);
            expect([200, 403, 409]).toContain(r.statusCode);
        } else {
            const ids = [...h.db.contracts.keys()];
            if (ids.length === 0) continue;
            const id = ids[s.contract % ids.length]!;
            try {
                await h.store.inspect({ gridName: G, contractId: id, verdict: s.pass ? 'pass' : 'fail', note: 'n', currentTick: h.tick(), signedBy: 'crew', verdictTimestampS: 2 ** 40 });
            } catch (e) { expect((e as Error).message).toBe('contract_not_built'); }
        }
        await checkInvariants(h);
    }
}

describe('a Nous learns its own build jobs — stateful', () => {
    it(`P-MYJOB-01/02/03 hold over random sequences (seed ${SEED})`, async () => {
        console.log(`[my-jobs.property] seed=${SEED} runs=${RUNS}`);
        await fc.assert(fc.asyncProperty(fc.array(step, { minLength: 1, maxLength: 40, size: 'max' }), run), { seed: SEED, numRuns: RUNS });
        // The generators reached every case the properties are about.
        console.log('[my-jobs.property] coverage', JSON.stringify(cov));
        for (const [k, v] of Object.entries(cov)) expect(v, k).toBeGreaterThan(0);
    }, 300_000);
});
