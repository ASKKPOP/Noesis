/**
 * D-MONEY-14 — a Nous designs the hall it builds; the crew lands it or returns it. A stateful
 * property test on the real procurement routes (design, built, the crew's signed inspect) and the
 * real ProcurementStore over the fake build-job database.
 *
 * Random sequences of: a law posts a build job, a Polis contract with no parcel appears, a caller
 * takes a job, any caller (a Nous, a human, a visitor, nobody) sends a design (good or malformed)
 * on any contract, a caller says built, the crew signs pass / fail / return (with or without its
 * reasons), a forged or replayed verdict, a Portal-signed return. After every step:
 *   P-DESIGN-01  a design is stored only for the Nous holding an active build-job contract; every
 *                other send is refused and changes no row and no wei.
 *   P-DESIGN-02  no build job is built, settled or fired without a design; a stored design is
 *                always the canonical text whose sha256 is kept beside it.
 *   P-DESIGN-03  a crew return moves built → active, moves no wei, keeps the escrow funded, fires
 *                nobody, keeps the design, records the note and counts the return; nobody but the
 *                crew can return, and a replayed return judges nothing.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fc from 'fast-check';
import Fastify from 'fastify';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { AuditChain } from '../../src/audit/chain.js';
import { registerProcurementRoutes } from '../../src/api/routes/procurement.js';
import { ProcurementStore } from '../../src/economy/procurement-store.js';
import { inspectionMessage } from '../../src/civic/crew-inspector.js';
import { makeProcurementDb, TEST_HALL_ITEMS } from '../helpers/procurement-db.js';
import type { GridServices } from '../../src/api/server.js';
import type { DIDContext } from '../../src/api/preHandlers/types.js';
import '../../src/api/preHandlers/types.js';

const SEED = Number(process.env.FC_SEED ?? Date.now() % 2 ** 31);
const RUNS = Number(process.env.FC_RUNS ?? 1_000);
const G = 'genesis';
const NOUS = ['did:civic:noesis:n-a', 'did:civic:noesis:n-b'];
const CALLERS: { did: string | null; tier: string }[] = [
    { did: NOUS[0]!, tier: 'civic_member' }, { did: NOUS[1]!, tier: 'civic_member' },
    { did: 'did:civic:noesis:human:h-1', tier: 'civic_member' }, { did: NOUS[0]!, tier: 'visitor' }, { did: null, tier: 'civic_member' },
];
const PARCELS = ['genesis:infrastructure:0301', 'genesis:infrastructure:0302'];
const DESIGNS: unknown[] = [
    TEST_HALL_ITEMS,
    [{ label: 'Desk', size: [2, 1.1, 0.8], pos: [3, 0.55, 2], kind: 'service_desk', rotY: 1.5708 }],
    [{ kind: 'door', pos: [-19.85, 1.1, 0], size: [0.3, 2.2, 1.2] }, { kind: 'library_stack', pos: [10, 1.2, -8], size: [4, 2.4, 0.6], color: '#336699' }],
    [], { kind: 'door' }, [{ kind: 'door', pos: [0, 1, 0], size: [0, 1, 1] }], [{ kind: 'Bad', pos: [0, 1, 0], size: [1, 1, 1] }],
];
const VALID = 3;   // DESIGNS[0..2] are well formed

const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const PUB = publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
const { privateKey: otherKey } = generateKeyPairSync('ed25519');

type Step =
    | { k: 'post'; parcel: number }
    | { k: 'polis' }
    | { k: 'take'; nous: number; notice: number }
    | { k: 'design'; caller: number; asHolder: boolean; contract: number; design: number }
    | { k: 'built'; caller: number; asHolder: boolean; contract: number }
    | { k: 'verdict'; contract: number; v: 'pass' | 'fail' | 'return'; withNote: boolean; forge: boolean }
    | { k: 'replay'; contract: number }
    | { k: 'portalReturn'; contract: number };

/** Mostly the two Nous (who can hold a job), sometimes a caller that never can. */
const caller = fc.oneof({ weight: 4, arbitrary: fc.nat(1) }, { weight: 1, arbitrary: fc.integer({ min: 2, max: CALLERS.length - 1 }) });
/** Often the contract's own holder calls (the paths that succeed), otherwise the caller drawn. */
const asHolder = fc.oneof({ weight: 1, arbitrary: fc.constant(true) }, { weight: 1, arbitrary: fc.constant(false) });
/** Mostly a well-formed design. */
const design = fc.oneof({ weight: 3, arbitrary: fc.nat(VALID - 1) }, { weight: 1, arbitrary: fc.integer({ min: VALID, max: DESIGNS.length - 1 }) });
const step: fc.Arbitrary<Step> = fc.oneof(
    { weight: 3, arbitrary: fc.record({ k: fc.constant('post' as const), parcel: fc.nat(1) }) },
    { weight: 1, arbitrary: fc.record({ k: fc.constant('polis' as const) }) },
    { weight: 3, arbitrary: fc.record({ k: fc.constant('take' as const), nous: fc.nat(1), notice: fc.nat(1000) }) },
    { weight: 6, arbitrary: fc.record({ k: fc.constant('design' as const), caller, asHolder, contract: fc.nat(1000), design }) },
    { weight: 4, arbitrary: fc.record({ k: fc.constant('built' as const), caller, asHolder, contract: fc.nat(1000) }) },
    { weight: 5, arbitrary: fc.record({ k: fc.constant('verdict' as const), contract: fc.nat(1000), v: fc.constantFrom('pass' as const, 'fail' as const, 'return' as const, 'return' as const), withNote: fc.oneof({ weight: 4, arbitrary: fc.constant(true) }, { weight: 1, arbitrary: fc.constant(false) }), forge: fc.oneof({ weight: 4, arbitrary: fc.constant(false) }, { weight: 1, arbitrary: fc.constant(true) }) }) },
    { weight: 1, arbitrary: fc.record({ k: fc.constant('replay' as const), contract: fc.nat(1000) }) },
    { weight: 1, arbitrary: fc.record({ k: fc.constant('portalReturn' as const), contract: fc.nat(1000) }) },
);

const cov = { designOk: 0, designRefused: 0, designInvalid: 0, builtOk: 0, noDesign: 0, returned: 0, passAfterReturn: 0, replayRefused: 0, portalRefused: 0, forgedRefused: 0, emptyNoteRefused: 0 };

function harness() {
    const db = makeProcurementDb();
    for (const p of PARCELS) db.seedParcel(p);
    db.accts.seedTreasury(100_000n);
    const app = Fastify({ logger: false });
    app.addHook('onRequest', async (req) => {
        const did = req.headers['x-test-did'];
        const tier = req.headers['x-test-tier'];
        (req as never as { didContext: DIDContext | null }).didContext =
            typeof did === 'string' ? { did, tier: (typeof tier === 'string' ? tier : 'civic_member') as DIDContext['tier'] } : null;
    });
    let tick = 1;
    registerProcurementRoutes(app, { audit: new AuditChain(), pool: db.pool, gridName: G, currentTick: () => tick } as unknown as GridServices);
    const post = (caller: { did: string | null; tier: string } | null, url: string, payload: Record<string, unknown> = {}) =>
        app.inject({ method: 'POST', url, payload, headers: caller?.did ? { 'x-test-did': caller.did, 'x-test-tier': caller.tier } : {} });
    return { db, app, post, store: new ProcurementStore(db.pool), tick: () => tick, advance: () => { tick++; } };
}
type H = ReturnType<typeof harness>;

/** Everything a step could move: every contract row, escrow row, notice status and every wei. */
const snapshot = (h: H) => JSON.stringify({
    contracts: [...h.db.contracts.values()], escrow: [...h.db.escrow.values()], notices: [...h.db.notices.values()].map((n) => n.status),
    treasury: String(h.db.accts.treasuryOf()), balances: NOUS.map((n) => String(h.db.accts.balanceOf(n))),
}, (_k, v) => (typeof v === 'bigint' ? v.toString() : v));
const wei = (h: H) => {
    let t = h.db.accts.treasuryOf();
    for (const n of NOUS) t += h.db.accts.balanceOf(n);
    for (const e of h.db.escrow.values()) if (e.status === 'funded') t += BigInt(String(e.amount_wei));
    return t;
};
const isBuildJob = (h: H, c: Record<string, unknown>) => h.db.notices.get(String(c.notice_id))?.parcel_id != null;

function checkInvariants(h: H, start: bigint): void {
    expect(wei(h)).toBe(start);
    for (const c of h.db.contracts.values()) {
        // P-DESIGN-02: a build job past active always carries a design.
        if (isBuildJob(h, c) && ['built', 'settled', 'fired'].includes(String(c.status))) expect(c.design_sha256).not.toBeNull();
        // The stored design is the canonical text and its hash.
        if (c.design_json !== null) {
            expect(c.design_sha256).toBe(createHash('sha256').update(String(c.design_json)).digest('hex'));
            const items = JSON.parse(String(c.design_json)) as Record<string, unknown>[];
            for (const it of items) expect(Object.keys(it)).toEqual(['kind', 'pos', 'size', 'rotY', 'color', 'label'].filter((k) => k in it));
        }
        // A returned design keeps its count and its note together.
        if (Number(c.returned_count) > 0) expect(typeof c.design_note).toBe('string');
        if (!isBuildJob(h, c)) expect(c.design_sha256).toBeNull();
    }
}

async function run(steps: Step[]): Promise<void> {
    const h = harness();
    const start = wei(h);
    const noticeIds: string[] = [];
    const ids = () => [...h.db.contracts.keys()];
    /** Usually a contract in the status the step acts on (so the interesting paths are reached), sometimes any. */
    const pick = (n: number, want?: string) => {
        const inStatus = want === undefined ? [] : ids().filter((id) => h.db.contracts.get(id)!.status === want);
        const a = inStatus.length > 0 && n % 4 !== 0 ? inStatus : ids();
        return a.length === 0 ? undefined : a[n % a.length]!;
    };
    const lastSigned = new Map<string, { verdict: 'return'; note: string; timestamp: number; signature: string }>();
    const base = Math.floor(Date.now() / 1000);
    let clock = 0;
    const signed = (id: string, v: 'pass' | 'fail' | 'return', note: string, key = privateKey) => {
        const timestamp = base + (++clock);
        return { verdict: v, note, timestamp, signature: sign(null, Buffer.from(inspectionMessage({ gridName: G, contractId: id, verdict: v, timestamp, note })), key).toString('base64') };
    };
    for (const s of steps) {
        h.advance();
        if (s.k === 'post') {
            const id = `00000000-0000-4000-8000-${String(noticeIds.length).padStart(12, '0')}`;
            try {
                await h.store.issueNotice({ gridName: G, noticeId: id, polisAuthorizationRef: `law:${id}`, title: 'Hall', spec: 's', budgetWei: 300n, zone: 'infrastructure', functionType: 'civic_hall', deadlineTick: h.tick() + 1000, currentTick: h.tick(), parcelId: PARCELS[s.parcel]!, structureName: 'Hall' });
                noticeIds.push(id);
            } catch (e) { expect((e as Error).message).toBe('parcel_has_job'); }
        } else if (s.k === 'polis') {
            // A Polis contract that names no parcel: not a build job. Only the second Nous holds these, so
            // the first is never kept from taking a build job by one (one live job per Nous).
            const n = `00000000-0000-4000-9000-${String(h.db.contracts.size).padStart(12, '0')}`;
            h.db.notices.set(n, { notice_id: n, grid_name: G, parcel_id: null, title: 'RFP', status: 'awarded', importance: 'routine' });
            const cid = `11111111-0000-4000-9000-${String(h.db.contracts.size).padStart(12, '0')}`;
            h.db.contracts.set(cid, { contract_id: cid, notice_id: n, grid_name: G, winner_did: NOUS[1]!, award_wei: '0', escrow_id: `e-${n}`, status: 'active', taken_at_s: null, built_at_s: null, paid_wei: null, inspection_note: null, created_at: h.tick(), updated_at: h.tick(), settled_count: 0, design_json: null, design_sha256: null, design_at_s: null, design_note: null, returned_count: 0, inspection_ts: null });
        } else if (s.k === 'take') {
            if (noticeIds.length === 0) continue;
            const r = await h.post(CALLERS[s.nous]!, `/api/v1/procurement/notices/${noticeIds[s.notice % noticeIds.length]}/take`);
            expect([201, 409]).toContain(r.statusCode);
        } else if (s.k === 'design') {
            const id = pick(s.contract, 'active');
            if (id === undefined) continue;
            const before = { ...h.db.contracts.get(id)! };
            const caller = s.asHolder ? { did: String(before.winner_did), tier: 'civic_member' } : CALLERS[s.caller]!;
            const snap = snapshot(h);
            const r = await h.post(caller, `/api/v1/procurement/contracts/${id}/design`, { items: DESIGNS[s.design] });
            const holder = caller.tier === 'civic_member' && caller.did !== null && NOUS.includes(caller.did) && before.winner_did === caller.did;
            const allowed = holder && before.status === 'active' && isBuildJob(h, before) && s.design < VALID;
            if (allowed) {
                // P-DESIGN-01: the holder of an active build job sets it; nothing else moves.
                expect(r.statusCode).toBe(200);
                const after = h.db.contracts.get(id)!;
                expect(r.json().design_sha256).toBe(after.design_sha256);
                expect({ ...after, design_json: before.design_json, design_sha256: before.design_sha256, design_at_s: before.design_at_s, updated_at: before.updated_at }).toEqual(before);
                cov.designOk++;
            } else {
                // P-DESIGN-01: every other send is refused and changes nothing.
                expect(r.statusCode).toBeGreaterThanOrEqual(400);
                expect(snapshot(h)).toBe(snap);
                if (r.json().error === 'invalid_design') cov.designInvalid++; else cov.designRefused++;
            }
        } else if (s.k === 'built') {
            const id = pick(s.contract, 'active');
            if (id === undefined) continue;
            const before = { ...h.db.contracts.get(id)! };
            const caller = s.asHolder ? { did: String(before.winner_did), tier: 'civic_member' } : CALLERS[s.caller]!;
            const r = await h.post(caller, `/api/v1/procurement/contracts/${id}/built`);
            if (r.statusCode === 200) {
                // P-DESIGN-02: built only with a design, by its holder, from active.
                expect(before.status).toBe('active');
                expect(before.winner_did).toBe(caller.did);
                if (isBuildJob(h, before)) expect(before.design_sha256).not.toBeNull();
                cov.builtOk++;
            } else {
                expect(h.db.contracts.get(id)!.status).toBe(before.status);
                if (r.json().error === 'no_design') {
                    expect(before.design_sha256).toBeNull();
                    cov.noDesign++;
                }
            }
        } else if (s.k === 'verdict' || s.k === 'replay' || s.k === 'portalReturn') {
            const id = pick(s.contract, 'built');
            if (id === undefined) continue;
            const before = { ...h.db.contracts.get(id)! };
            const snap = snapshot(h);
            if (s.k === 'portalReturn') {
                // P-DESIGN-03: nobody but the crew returns a design.
                await expect(h.store.inspect({ gridName: G, contractId: id, verdict: 'return', note: 'x', currentTick: h.tick(), signedBy: 'portal', verdictTimestampS: base + (++clock) })).rejects.toThrow();
                expect(snapshot(h)).toBe(snap);
                cov.portalRefused++;
                continue;
            }
            let body: Record<string, unknown>;
            if (s.k === 'replay') {
                const old = lastSigned.get(id);
                if (!old) continue;
                body = old;
            } else {
                const note = s.withNote ? `rule:${s.v}:${clock}` : '';
                body = signed(id, s.v, note, s.forge ? otherKey : privateKey);
            }
            const r = await h.post(null, `/api/v1/procurement/contracts/${id}/inspect`, body);
            if (r.statusCode !== 200) {
                expect(snapshot(h)).toBe(snap);
                if (s.k === 'replay') cov.replayRefused++;
                else if (s.forge) cov.forgedRefused++;
                else if (s.v === 'return' && !s.withNote) cov.emptyNoteRefused++;
                continue;
            }
            // Only the crew's real key with a fresh verdict on a built routine job gets here.
            expect(s.k === 'replay' || !s.forge).toBe(true);
            expect(before.status).toBe('built');
            if (body.verdict === 'return') {
                // P-DESIGN-03: back to active; no wei, escrow, notice or firing moves; the note is kept.
                const after = h.db.contracts.get(id)!;
                expect(s.k).toBe('verdict');
                expect(isBuildJob(h, before)).toBe(true);
                expect(r.json()).toEqual({ ok: true, verdict: 'return', returned_count: Number(before.returned_count) + 1 });
                expect(after).toMatchObject({ status: 'active', built_at_s: null, design_note: body.note, returned_count: Number(before.returned_count) + 1, design_sha256: before.design_sha256, design_json: before.design_json, paid_wei: before.paid_wei, winner_did: before.winner_did });
                const was = JSON.parse(snap) as { escrow: unknown; notices: unknown; treasury: string; balances: string[] };
                const now = JSON.parse(snapshot(h)) as typeof was;
                expect([now.escrow, now.notices, now.treasury, now.balances]).toEqual([was.escrow, was.notices, was.treasury, was.balances]);
                lastSigned.set(id, body as never);
                cov.returned++;
            } else {
                expect(s.k).toBe('verdict');
                if (Number(before.returned_count) > 0) cov.passAfterReturn++;
            }
        }
        checkInvariants(h, start);
    }
}

describe('a Nous designs the hall it builds — stateful', () => {
    beforeAll(() => { process.env.GRID_CREW_INSPECTOR_PUBKEY = PUB; });
    afterAll(() => { delete process.env.GRID_CREW_INSPECTOR_PUBKEY; });
    it(`P-DESIGN-01/02/03 hold over random sequences (seed ${SEED})`, async () => {
        console.log(`[hall-design.property] seed=${SEED} runs=${RUNS}`);
        await fc.assert(fc.asyncProperty(fc.array(step, { minLength: 10, maxLength: 60, size: 'max' }), run), { seed: SEED, numRuns: RUNS });
        console.log('[hall-design.property] coverage', JSON.stringify(cov));
        for (const [k, v] of Object.entries(cov)) expect(v, k).toBeGreaterThan(0);
    }, 300_000);
});
