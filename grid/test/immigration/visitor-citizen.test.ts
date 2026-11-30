/**
 * D-V3-48 §5.5b review fix: a citizen is never a visitor. Naturalising (a Civic-DID issued on the
 * existing D-V3-33 route) ends the Nous's visitor passes (immigration.pass_revoked), and the
 * visitor branch of the policy hook refuses a pass whose holder is a citizen here (Portal standing
 * or an active Civic-DID record), so the civic duty and the frozen check are never skipped.
 * Properties: P-IMM-12 (visitor-entry.property.test.ts).
 */
import { describe, it, expect, afterEach } from 'vitest';
import { CompactSign, SignJWT, generateKeyPair, exportJWK } from 'jose';
import { makeHarness, sessionCookie, COOKIE_NAME, type Harness } from './helpers.js';
import { ParcelRegistry } from '../../src/civic/parcel-registry.js';
import { NousRegistry } from '../../src/registry/registry.js';
import type { Parcel } from '../../src/civic/types.js';
import type { ParcelStore } from '../../src/civic/parcel-store.js';
import type { CivicDidRecord } from '../../src/civic-registry/index.js';

const NOUS = 'did:noesis:nous:settler';
const OPEN = 'genesis:business:0001';
const OATH = 'I pledge to uphold the Genesis Grid civic charter.';
let h: Harness | undefined;
afterEach(async () => { await h?.app.close(); h = undefined; });

function civicStore() {
    const byEx = new Map<string, CivicDidRecord>();
    return {
        byEx,
        async insert(r: CivicDidRecord) { byEx.set(r.existenceDid, r); },
        async get(_g: string, c: string) { return [...byEx.values()].find((r) => r.civicDid === c) ?? null; },
        async getByExistenceDid(_g: string, e: string) { return byEx.get(e) ?? null; },
    };
}
function city() {
    const parcels = new ParcelRegistry('genesis');
    parcels.upsert({
        id: OPEN, gridId: 'genesis', zoneId: 'business', ring: 3, sector: 0, level: 0, ownerDid: 'did:civic:noesis:owner', priceWei: 400,
        structure: { name: 'Cafe', type: 'shop' as never, visibility: 'open', builtAtTick: 1, namedAddress: null },
        entryPolicy: { policy: 'open', allowlist: [] }, acquiredAtTick: 1, condition: 'maintained', missedPeriods: 0,
    } as Parcel);
    return { registry: new NousRegistry(), parcels: { registry: parcels, store: {} as unknown as ParcelStore }, currentTick: () => 5 };
}
async function brain(hh: Harness, sub = 'did:civic:noesis:nous:none') {
    const kp = await generateKeyPair('EdDSA', { crv: 'Ed25519', extractable: true });
    const pub = await exportJWK(kp.publicKey);
    hh.brains.keys.set(NOUS, { publicKeyJwk: { kty: 'OKP', crv: 'Ed25519', x: pub.x }, revoked: false });
    const jwt = await new SignJWT({}).setProtectedHeader({ alg: 'EdDSA' }).setIssuer(NOUS).setSubject(sub).setIssuedAt().setExpirationTime('1h').sign(kp.privateKey);
    return { authorization: `Bearer ${jwt}` };
}

describe('naturalising ends the visitor pass (the issuance route, D-V3-33 path unchanged)', () => {
    it('a Civic-DID issued → every visitor pass of that DID revoked and audited; the Brain is no visitor', async () => {
        const store = civicStore();
        h = makeHarness({ mode: 'enforce', services: { ...city(), civicDidStore: store as never } });
        h.standing.set(NOUS, {});
        await h.immigration.passes.issuePass(NOUS, 'genesis');
        await h.immigration.passes.issuePass(NOUS, 'genesis');
        const auth = await brain(h);
        expect((await h.app.inject({ method: 'POST', url: `/api/v1/civic/parcels/${OPEN}/join`, headers: auth })).statusCode).toBe(200);

        const { privateKey, publicKey } = await generateKeyPair('ES256', { extractable: true });
        const sig = await new CompactSign(new TextEncoder().encode(OATH)).setProtectedHeader({ alg: 'ES256' }).sign(privateKey);
        const r = await h.app.inject({ method: 'POST', url: '/api/v1/registry/civic-did/request', payload: {
            existence_did: NOUS, civic_oath: OATH, existence_public_key_jwk: await exportJWK(publicKey), existence_key_signature: sig } });
        expect(r.statusCode).toBe(201);
        expect(await h.immigration.passes.hasLivePass(NOUS)).toBe(false);
        expect(h.audit.all().filter((e) => e.eventType === 'immigration.pass_revoked').length).toBe(2);
        // the old Brain JWT (sub not its Civic-DID) is now nobody; it never acts as a visitor again
        expect((await h.app.inject({ method: 'POST', url: `/api/v1/civic/parcels/${OPEN}/leave`, headers: auth })).statusCode).toBe(401);
    });
});

describe('a pass held by a citizen is not a visitor on the visitor routes', () => {
    it('Portal standing says citizen → judged on the citizen path (401 did_required), nothing joined', async () => {
        const c = city();
        h = makeHarness({ mode: 'enforce', services: { ...c, civicDidStore: civicStore() as never } });
        const HUMAN = 'did:noesis:human:carol';
        h.standing.set(HUMAN, {});
        const a = await h.app.inject({ method: 'POST', url: '/api/v1/immigration/admit', payload: { proof: { kind: 'portal_session' } }, cookies: { [COOKIE_NAME]: await sessionCookie(HUMAN) } });
        const pass = /noesis_pass=([^;]+)/.exec(String(a.headers['set-cookie']))![1];
        h.standing.set(HUMAN, { citizenOf: ['Genesis'] }); // naturalised since
        h.advance(6_000); // past the gate's standing window
        const r = await h.app.inject({ method: 'POST', url: `/api/v1/civic/parcels/${OPEN}/join`, cookies: { noesis_pass: pass }, payload: {} });
        expect([r.statusCode, r.json().error]).toEqual([401, 'did_required']);
    });

    it('an active Civic-DID record (standing not yet caught up) → not a visitor, judged as a citizen', async () => {
        const store = civicStore();
        const HUMAN = 'did:noesis:human:dave';
        h = makeHarness({ mode: 'enforce', services: { ...city(), civicDidStore: store as never } });
        h.standing.set(HUMAN, {});
        const a = await h.app.inject({ method: 'POST', url: '/api/v1/immigration/admit', payload: { proof: { kind: 'portal_session' } }, cookies: { [COOKIE_NAME]: await sessionCookie(HUMAN) } });
        const pass = /noesis_pass=([^;]+)/.exec(String(a.headers['set-cookie']))![1];
        const visitorAnswer = await h.app.inject({ method: 'POST', url: `/api/v1/civic/parcels/${OPEN}/join`, cookies: { noesis_pass: pass }, payload: {} });
        expect(visitorAnswer.json().error).toBe('humans_cannot_own_land'); // reached as a visitor
        store.byEx.set(HUMAN, { gridName: 'Genesis', civicDid: 'did:civic:noesis:human:dave-1', existenceDid: HUMAN, status: 'active' } as CivicDidRecord);
        const r = await h.app.inject({ method: 'POST', url: `/api/v1/civic/parcels/${OPEN}/join`, cookies: { noesis_pass: pass }, payload: {} });
        expect([r.statusCode, r.json().error]).toEqual([401, 'did_required']); // no longer a visitor
    });

    it('a citizenship lookup error refuses the visitor path (fail-closed)', async () => {
        h = makeHarness({ mode: 'enforce', services: { ...city(), civicDidStore: { getByExistenceDid: async () => { throw new Error('db down'); }, get: async () => null } as never } });
        h.standing.set(NOUS, {});
        await h.immigration.passes.issuePass(NOUS, 'genesis');
        const r = await h.app.inject({ method: 'POST', url: `/api/v1/civic/parcels/${OPEN}/join`, headers: await brain(h) });
        expect(r.statusCode).toBe(401);
    });
});
