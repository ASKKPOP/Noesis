/**
 * P-IMM-11, P-IMM-12 — a visitor enters only an open structure or one listing its DID, and does no other
 * parcel write (D-V3-48 §5.5b, operator 2026-11-29). Registry: verification/PROPERTIES.md ·
 * TLA+: verification/tla/VisitorRights.tla · Lean: verification/lean/Verification/VisitorRights.lean.
 *
 * Real code: entrantOf (the join/leave tier rule), ParcelRegistry (the entry rule), and the full
 * server (policy hook + inside gate in enforce mode + the parcel routes). Generated inputs only.
 *
 * Correctness-critical: 10,000 cases per property, seed printed (PBT_SEED / FC_SEED to replay,
 * PBT_RUNS to change the count).
 */
import fc from 'fast-check';
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { SignJWT, generateKeyPair, exportJWK } from 'jose';
import { entrantOf } from '../../src/api/routes/civic-parcels.js';
import { ParcelRegistry } from '../../src/civic/parcel-registry.js';
import { NousRegistry } from '../../src/registry/registry.js';
import { ROUTE_DID_POLICY } from '../../src/api/policy.js';
import type { Parcel, Structure } from '../../src/civic/types.js';
import type { ParcelStore } from '../../src/civic/parcel-store.js';
import type { VisitorTier } from '../../src/api/preHandlers/types.js';
import { keyPairPromise } from '../../src/api/portal/auth.js';
import { makeHarness, sessionCookie, COOKIE_NAME, type Harness } from './helpers.js';

const SEED_ENV = process.env.FC_SEED ?? process.env.PBT_SEED;
const SEED = SEED_ENV ? Number(SEED_ENV) : Math.floor(Math.random() * 2 ** 31);
const RUNS = process.env.PBT_RUNS ? Number(process.env.PBT_RUNS) : 10_000;
console.log(`[visitor-entry properties] seed=${SEED} runs=${RUNS}`);
const opts = { seed: SEED, numRuns: RUNS };

const OWNERS = ['did:civic:noesis:owner-a', 'did:civic:noesis:owner-b'];
const VISITORS = ['did:noesis:nous:v1', 'did:noesis:nous:v2', 'did:noesis:nous:v3'];
const OTHERS = ['did:civic:noesis:c1', 'did:noesis:human:h1', 'did:civic:noesis:human:h2', 'did:noesis:sophia', 'nonsense', ''];
const ADDRS = ['genesis:business:0001', 'genesis:business:0002', 'genesis:business:0003', 'genesis:business:0004'];

const structureArb = fc.option(fc.record({
    name: fc.constant('Place'), type: fc.constant('shop' as Structure['type']),
    visibility: fc.constantFrom<Structure['visibility']>('open', 'private'), builtAtTick: fc.constant(1), namedAddress: fc.constant(null),
}), { nil: null });
const parcelArb = (id: string): fc.Arbitrary<Parcel> => fc.record({
    structure: structureArb,
    owner: fc.constantFrom(...OWNERS),
    policy: fc.constantFrom<'open' | 'allowlist'>('open', 'allowlist'),
    allowlist: fc.subarray([...VISITORS, ...OWNERS, 'did:civic:noesis:c1']),
    condition: fc.constantFrom<Parcel['condition']>('maintained', 'worn', 'derelict'),
}).map((r) => ({
    id, gridId: 'genesis', zoneId: 'business', ring: 3, sector: 0, level: 0, ownerDid: r.owner, priceWei: 400,
    structure: r.structure, entryPolicy: { policy: r.policy, allowlist: r.allowlist }, acquiredAtTick: 1,
    condition: r.condition, missedPeriods: 0,
}));
const cityArb = fc.tuple(...ADDRS.map(parcelArb));

/** Safety bound: a visitor is let in only where the place is open or lists its DID. */
const mayEnterSpec = (p: Parcel, did: string): boolean =>
    p.structure !== null && (p.structure.visibility === 'open' || p.entryPolicy.allowlist.includes(did));
/** Liveness floor: where the place is open (or private and listing it), a visitor IS let in —
 *  the narrower of main's rule and PR #121's (both admit here). */
const mustAdmit = (p: Parcel, did: string): boolean =>
    p.structure !== null && p.condition !== 'derelict'
    && (p.structure.visibility === 'open' || (p.entryPolicy.policy === 'allowlist' && p.entryPolicy.allowlist.includes(did)));

/* ───────────────────────── the tier rule (entrantOf) ───────────────────────── */
describe('P-IMM-11 — who may enter: a citizen Nous or a Nous visitor, nobody else', () => {
    it('entrantOf admits exactly civic_member + Nous Civic-DID, or visitor + Nous existence-DID', () => {
        const tierArb = fc.constantFrom<VisitorTier | undefined>(undefined, 'anonymous', 'human_visitor', 'visitor', 'civic_member', 'government');
        const didArb = fc.oneof(fc.constantFrom(...VISITORS, ...OWNERS, ...OTHERS, 'did:noesis:human:alice'), fc.string());
        fc.assert(fc.property(fc.option(fc.record({ did: didArb, tier: tierArb }), { nil: null }), (ctx) => {
            const v = entrantOf(ctx);
            const did = ctx?.did ?? '';
            const citizenNous = ctx?.tier === 'civic_member' && /^did:civic:noesis:[a-z0-9_:\-]+$/i.test(did) && !/^did:civic:noesis:human:/i.test(did);
            const visitorNous = ctx?.tier === 'visitor' && /^did:noesis:nous:[a-z0-9_\-][a-z0-9_:\-]*$/i.test(did);
            expect(v.ok).toBe(citizenNous || visitorNous);
            if (v.ok) expect(v.did).toBe(did);
        }), opts);
    });
});

/* ───────────── the entry rule over time (ParcelRegistry, stateful) ───────────── */
type Op =
    | { t: 'join'; who: string; at: string }
    | { t: 'leave'; who: string; at: string }
    | { t: 'policy'; by: string; at: string; policy: 'open' | 'allowlist'; allowlist: string[] };
const opArb: fc.Arbitrary<Op> = fc.oneof(
    { weight: 4, arbitrary: fc.record({ t: fc.constant('join' as const), who: fc.constantFrom(...VISITORS), at: fc.constantFrom(...ADDRS) }) },
    { weight: 2, arbitrary: fc.record({ t: fc.constant('leave' as const), who: fc.constantFrom(...VISITORS), at: fc.constantFrom(...ADDRS) }) },
    { weight: 2, arbitrary: fc.record({ t: fc.constant('policy' as const), by: fc.constantFrom(...OWNERS), at: fc.constantFrom(...ADDRS), policy: fc.constantFrom<'open' | 'allowlist'>('open', 'allowlist'), allowlist: fc.subarray(VISITORS) }) },
);

describe('P-IMM-11 — over any sequence, a visitor is let in only where the place is open or lists it', () => {
    it('stateful: joins, leaves and owner policy changes on the real ParcelRegistry', () => {
        fc.assert(fc.property(cityArb, fc.array(opArb, { maxLength: 25 }), (parcels, ops) => {
            const r = new ParcelRegistry('genesis');
            for (const p of parcels) r.upsert(p);
            const inside = new Map<string, Set<string>>(ADDRS.map((a) => [a, new Set<string>()]));
            for (const op of ops) {
                const before = r.get(op.at)!;
                if (op.t === 'join') {
                    const res = r.join(op.at, op.who);
                    if (res.ok) {
                        // safety: admitted only to an open structure or one listing the visitor
                        expect(mayEnterSpec(before, op.who)).toBe(true);
                        expect(before.condition).not.toBe('derelict');
                        inside.get(op.at)!.add(op.who);
                    } else {
                        expect(mustAdmit(before, op.who)).toBe(false); // an open place never refuses it
                        if (before.structure !== null && before.condition !== 'derelict' && before.structure.visibility === 'private' && !before.entryPolicy.allowlist.includes(op.who)) {
                            expect(res.reason).toBe('not_permitted'); // a private place not listing it refuses
                        }
                    }
                } else if (op.t === 'leave') {
                    const res = r.leave(op.at, op.who);
                    expect(res.ok).toBe(inside.get(op.at)!.has(op.who));
                    inside.get(op.at)!.delete(op.who);
                } else {
                    r.setEntryPolicy(op.at, op.by, { policy: op.policy, allowlist: op.allowlist });
                    // going private sends out whoever may no longer enter (PR #121): nobody is added,
                    // and every visitor still inside may still enter by the new rule
                    const now = r.get(op.at)!;
                    const still = new Set(r.occupants(op.at));
                    for (const o of still) expect(inside.get(op.at)!.has(o)).toBe(true);
                    for (const o of still) expect(mayEnterSpec(now, o)).toBe(true);
                    inside.set(op.at, still);
                }
                // a visitor's acts never touch ownership, the structure's kind or the condition
                const after = r.get(op.at)!;
                if (op.t !== 'policy') {
                    expect(after.ownerDid).toBe(before.ownerDid);
                    expect(JSON.stringify(after.structure)).toBe(JSON.stringify(before.structure));
                    expect(after.entryPolicy).toEqual(before.entryPolicy);
                    expect(after.condition).toBe(before.condition);
                }
                // nobody is inside who was not let in (and has not left since)
                for (const a of ADDRS) {
                    for (const o of r.occupants(a)) expect(inside.get(a)!.has(o)).toBe(true);
                }
                for (const p of r.list()) expect(VISITORS).not.toContain(p.ownerDid);
            }
        }), opts);
    });
});

/* ──────────────── the whole server: a visitor's request to any parcel route ──────────────── */
const PARCEL_WRITES = Object.keys(ROUTE_DID_POLICY).filter((k) => k.startsWith('POST /api/v1/civic/parcels/:id/'));

describe('P-IMM-11 — through the server, a visitor succeeds only at join / leave, as the entry rule allows', () => {
    let h: Harness;
    let parcels: ParcelRegistry;
    const auth = new Map<string, { headers?: Record<string, string>; cookies?: Record<string, string> }>();

    beforeAll(async () => {
        parcels = new ParcelRegistry('genesis');
        const store = { persistPurchase: vi.fn(), persistBuild: vi.fn(), persistEntryPolicy: vi.fn(), persistInterior: vi.fn() };
        h = makeHarness({
            mode: 'enforce',
            services: {
                civicDidStore: { getByExistenceDid: async () => null, get: async () => null } as never,
                registry: new NousRegistry(),
                parcels: { registry: parcels, store: store as unknown as ParcelStore },
                currentTick: () => 100,
            },
        });
        for (const v of VISITORS) {
            h.standing.set(v, {});
            const kp = await generateKeyPair('EdDSA', { crv: 'Ed25519', extractable: true });
            const pub = await exportJWK(kp.publicKey);
            h.brains.keys.set(v, { publicKeyJwk: { kty: 'OKP', crv: 'Ed25519', x: pub.x }, revoked: false });
            // v3 has no pass: it is nobody here
            if (v !== 'did:noesis:nous:v3') await h.immigration.passes.issuePass(v, 'genesis');
            const jwt = await new SignJWT({}).setProtectedHeader({ alg: 'EdDSA' }).setIssuer(v).setSubject('did:civic:noesis:nous:none')
                .setIssuedAt().setExpirationTime('1h').sign(kp.privateKey);
            auth.set(v, { headers: { authorization: `Bearer ${jwt}` } });
        }
        const HUMAN = 'did:noesis:human:h1';
        h.standing.set(HUMAN, {});
        const a = await h.app.inject({ method: 'POST', url: '/api/v1/immigration/admit', payload: { proof: { kind: 'portal_session' } }, cookies: { [COOKIE_NAME]: await sessionCookie(HUMAN) } });
        auth.set(HUMAN, { cookies: { noesis_pass: /noesis_pass=([^;]+)/.exec(String(a.headers['set-cookie']))![1] } });
        auth.set('anonymous', {});
        const { privateKey } = await keyPairPromise;
        auth.set('forged', { headers: { authorization: `Bearer ${await new SignJWT({}).setProtectedHeader({ alg: 'ES256' }).setSubject('did:noesis:nous:v1').setIssuedAt().setExpirationTime('1h').sign(privateKey)}` } });
    });
    afterAll(async () => { await h.app.close(); });

    it('any caller without a Civic-DID, any parcel write, any city', async () => {
        // The Grid's rate limits (120/min per IP, 600/min per DID) are not under test: each request
        // comes from its own address, and the wall clock steps a minute every 400 requests (20
        // minutes over 10,000 — inside the JWTs' hour; the border's own clock does not move).
        const realNow = Date.now.bind(Date);
        let offset = 0;
        let n = 0;
        let admitted = 0;
        const clock = vi.spyOn(Date, 'now').mockImplementation(() => realNow() + offset);
        await fc.assert(fc.asyncProperty(cityArb, fc.constantFrom(...auth.keys()), fc.constantFrom(...PARCEL_WRITES), fc.constantFrom(...ADDRS),
            async (city, who, route, at) => {
                for (const p of city) parcels.upsert(p);
                for (const a of ADDRS) for (const o of parcels.occupants(a)) parcels.leave(a, o);
                const before = JSON.stringify(parcels.list());
                const target = parcels.get(at)!;
                if (++n % 400 === 0) offset += 61_000;
                const r = await h.app.inject({ method: 'POST', url: route.split(' ')[1].replace(':id', at), remoteAddress: `10.${(n >> 16) & 255}.${(n >> 8) & 255}.${n & 255}`, ...auth.get(who), payload: { policy: 'open', allowlist: [who], invitee_did: who, type: 'shop', name: 'x' } });
                const isVisitorNous = who === 'did:noesis:nous:v1' || who === 'did:noesis:nous:v2';
                if (r.statusCode < 300) {
                    admitted++;
                    // only a Nous with a live pass, only join / leave, only where the rule lets it
                    expect(isVisitorNous).toBe(true);
                    expect(route.endsWith('/join') || route.endsWith('/leave')).toBe(true);
                    if (route.endsWith('/join')) {
                        expect(mayEnterSpec(target, who)).toBe(true);
                        expect(parcels.occupants(at)).toEqual([who]);
                    }
                } else if (route.endsWith('/join') && isVisitorNous && mustAdmit(target, who)) {
                    throw new Error(`a visitor was refused an open place: ${r.statusCode} ${r.body}`);
                }
                expect(JSON.stringify(parcels.list())).toBe(before); // no parcel record changed
            }), opts);
        clock.mockRestore();
        expect(admitted).toBeGreaterThan(0); // the property was not met vacuously
    }, 600_000);
});

/* ───────────── P-IMM-12: a citizen is never tier visitor on these routes ───────────── */
describe('P-IMM-12 — a citizen here is never a visitor on the visitor routes; naturalising ends the visitor pass', () => {
    let h: Harness;
    let parcels: ParcelRegistry;
    const records = new Map<string, { gridName: string; civicDid: string; existenceDid: string; status: string }>();
    let oathKey: { jwk: Record<string, unknown>; sig: string };
    const OATH = 'I pledge to uphold the Genesis Grid civic charter.';
    const OPEN_AT = 'genesis:business:0001';
    let k = 0;

    beforeAll(async () => {
        parcels = new ParcelRegistry('genesis');
        parcels.upsert({
            id: OPEN_AT, gridId: 'genesis', zoneId: 'business', ring: 3, sector: 0, level: 0, ownerDid: OWNERS[0], priceWei: 400,
            structure: { name: 'Cafe', type: 'shop' as Structure['type'], visibility: 'open', builtAtTick: 1, namedAddress: null },
            entryPolicy: { policy: 'open', allowlist: [] }, acquiredAtTick: 1, condition: 'maintained', missedPeriods: 0,
        });
        const store = {
            async insert(r: { existenceDid: string; civicDid: string; gridName: string; status: string }) { records.set(r.existenceDid, r); },
            async get(_g: string, c: string) { return [...records.values()].find((r) => r.civicDid === c) ?? null; },
            async getByExistenceDid(_g: string, e: string) { return records.get(e) ?? null; },
        };
        h = makeHarness({ mode: 'enforce', services: {
            civicDidStore: store as never, registry: new NousRegistry(),
            parcels: { registry: parcels, store: {} as unknown as ParcelStore }, currentTick: () => 100,
        } });
        const { privateKey, publicKey } = await generateKeyPair('ES256', { extractable: true });
        const { CompactSign } = await import('jose');
        oathKey = { jwk: await exportJWK(publicKey) as Record<string, unknown>, sig: await new CompactSign(new TextEncoder().encode(OATH)).setProtectedHeader({ alg: 'ES256' }).sign(privateKey) };
    });
    afterAll(async () => { await h.app.close(); });

    type Step = { t: 'pass' } | { t: 'naturalise' } | { t: 'standing' } | { t: 'record' } | { t: 'join' } | { t: 'wait' };
    const stepArb: fc.Arbitrary<Step> = fc.oneof(
        { weight: 2, arbitrary: fc.constant({ t: 'pass' } as Step) },
        { weight: 1, arbitrary: fc.constant({ t: 'naturalise' } as Step) },
        { weight: 1, arbitrary: fc.constant({ t: 'standing' } as Step) },
        { weight: 1, arbitrary: fc.constant({ t: 'record' } as Step) },
        { weight: 4, arbitrary: fc.constant({ t: 'join' } as Step) },
        { weight: 1, arbitrary: fc.constant({ t: 'wait' } as Step) },
    );

    it('stateful: pass, Naturalise (the issuance route), citizenship by standing or record, join — any order, Nous or person', async () => {
        const realNow = Date.now.bind(Date);
        let offset = 0;
        let n = 0;
        let visitorEntries = 0;
        let naturalised = 0;
        const clock = vi.spyOn(Date, 'now').mockImplementation(() => realNow() + offset);
        await fc.assert(fc.asyncProperty(fc.boolean(), fc.array(stepArb, { minLength: 1, maxLength: 8 }), async (isNous, steps) => {
            const did = `did:noesis:${isNous ? 'nous' : 'human'}:p${k++}`;
            h.standing.set(did, {});
            let citizen = false;
            let standingPending = false;
            let cookie: string | undefined;
            let auth: Record<string, string> | undefined;
            if (isNous) {
                const kp = await generateKeyPair('EdDSA', { crv: 'Ed25519', extractable: true });
                const pub = await exportJWK(kp.publicKey);
                h.brains.keys.set(did, { publicKeyJwk: { kty: 'OKP', crv: 'Ed25519', x: pub.x }, revoked: false });
                auth = { authorization: `Bearer ${await new SignJWT({}).setProtectedHeader({ alg: 'EdDSA' }).setIssuer(did).setSubject('did:civic:noesis:nous:none').setIssuedAt().setExpirationTime('1h').sign(kp.privateKey)}` };
            }
            const ip = () => `10.${((++n) >> 16) & 255}.${(n >> 8) & 255}.${n & 255}`;
            for (const s of steps) {
                if (n % 400 === 0) offset += 61_000;
                if (s.t === 'pass') {
                    if (citizen || standingPending) continue; // the border never gives a citizen a visitor pass (P-IMM-04)
                    const p = await h.immigration.passes.issuePass(did, 'genesis');
                    if (!isNous) cookie = p.token;
                } else if (s.t === 'naturalise') {
                    if (!isNous) continue; // a person's citizenship comes by the Portal Join (standing / record steps)
                    const r = await h.app.inject({ method: 'POST', url: '/api/v1/registry/civic-did/request', remoteAddress: ip(), payload: {
                        existence_did: did, civic_oath: OATH, existence_public_key_jwk: oathKey.jwk, existence_key_signature: oathKey.sig } });
                    expect([201, 409]).toContain(r.statusCode);
                    citizen = true;
                    if (r.statusCode === 201) {
                        naturalised++;
                        // the issuance step ended every visitor pass the DID held
                        expect(await h.immigration.passes.hasLivePass(did)).toBe(false);
                    }
                } else if (s.t === 'standing') {
                    // the gate keeps a standing answer GATE_STANDING_TTL_MS (5 s, P-IMM-03 note): a
                    // citizenship known only to the Portal counts once that window has passed
                    h.standing.set(did, { citizenOf: ['Genesis'] }); standingPending = true;
                } else if (s.t === 'record') {
                    records.set(did, { gridName: 'Genesis', civicDid: `did:civic:noesis:${did.split(':').pop()}`, existenceDid: did, status: 'active' }); citizen = true;
                } else if (s.t === 'wait') {
                    h.advance(6_000); // past the gate's standing window
                    if (standingPending) citizen = true;
                } else {
                    const r = await h.app.inject({ method: 'POST', url: `/api/v1/civic/parcels/${OPEN_AT}/join`, remoteAddress: ip(),
                        ...(isNous ? { headers: auth } : { cookies: cookie ? { noesis_pass: cookie } : {} }), payload: {} });
                    // reached as a visitor = 200 for a Nous, 403 humans_cannot_own_land for a person
                    const asVisitor = r.statusCode === 200 || (r.statusCode === 403 && r.json().error === 'humans_cannot_own_land');
                    if (asVisitor) visitorEntries++;
                    if (citizen) expect(asVisitor).toBe(false); // a citizen is never tier visitor here
                    if (r.statusCode === 200) parcels.leave(OPEN_AT, did);
                }
            }
        }), opts);
        clock.mockRestore();
        expect(visitorEntries).toBeGreaterThan(0);
        expect(naturalised).toBeGreaterThan(0);
    }, 600_000);
});
