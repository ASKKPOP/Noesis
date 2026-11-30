/**
 * D-V3-48 §5.5b (operator 2026-11-29) — what a visitor (a pass holder, tier `visitor`, no Civic-DID
 * here) may do inside: enter a structure that is open or lists its DID, and leave it again. Every
 * other parcel write stays a citizen's. The civic obligation never charges or denies a visitor.
 *
 * The full server (policy hook + inside gate, enforce mode) with the real ParcelRegistry. A Nous
 * visitor speaks with its Brain JWT (iss = existence-DID, no Civic-DID here, a live pass found by
 * DID — R-B1). Properties: P-IMM-11 (visitor-entry.property.test.ts), P-IMM-06.
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { SignJWT, generateKeyPair, exportJWK } from 'jose';
import { makeHarness, sessionCookie, COOKIE_NAME, type Harness } from './helpers.js';
import { ParcelRegistry } from '../../src/civic/parcel-registry.js';
import { NousRegistry } from '../../src/registry/registry.js';
import type { Parcel, Structure } from '../../src/civic/types.js';
import type { ParcelStore } from '../../src/civic/parcel-store.js';
import { ROUTE_DID_POLICY } from '../../src/api/policy.js';

const NOUS = 'did:noesis:nous:wanderer';
const OWNER = 'did:civic:noesis:owner-1';
const OPEN = 'genesis:business:0001';
const PRIVATE = 'genesis:business:0002';
const LISTED = 'genesis:business:0003';
const EMPTY = 'genesis:business:0004';

let h: Harness | undefined;
afterEach(async () => { await h?.app.close(); h = undefined; });

function structure(visibility: Structure['visibility']): Structure {
    return { name: 'Cafe', type: 'shop' as Structure['type'], visibility, builtAtTick: 1, namedAddress: null };
}
function parcel(id: string, s: Structure | null, policy: 'open' | 'allowlist', allowlist: string[] = []): Parcel {
    return {
        id, gridId: 'genesis', zoneId: 'business', ring: 3, sector: 0, level: 0, ownerDid: s ? OWNER : null, priceWei: 400,
        structure: s, entryPolicy: { policy, allowlist }, acquiredAtTick: s ? 1 : null, condition: 'maintained', missedPeriods: 0,
    };
}

function city(pool?: unknown) {
    const parcels = new ParcelRegistry('genesis');
    parcels.upsert(parcel(OPEN, structure('open'), 'open'));
    parcels.upsert(parcel(PRIVATE, structure('private'), 'allowlist', ['did:noesis:nous:someone-else']));
    parcels.upsert(parcel(LISTED, structure('private'), 'allowlist', [NOUS]));
    parcels.upsert(parcel(EMPTY, null, 'open'));
    const store = { persistPurchase: vi.fn(), persistBuild: vi.fn(), persistEntryPolicy: vi.fn() };
    const services = {
        civicDidStore: { getByExistenceDid: async () => null, get: async () => null } as never,
        registry: new NousRegistry(),
        parcels: { registry: parcels, store: store as unknown as ParcelStore },
        currentTick: () => 100,
        ...(pool ? { pool: pool as never } : {}),
    };
    return { parcels, services };
}

async function nousVisitor(hh: Harness, withPass = true): Promise<Record<string, string>> {
    hh.standing.set(NOUS, {});
    const kp = await generateKeyPair('EdDSA', { crv: 'Ed25519', extractable: true });
    const pub = await exportJWK(kp.publicKey);
    hh.brains.keys.set(NOUS, { publicKeyJwk: { kty: 'OKP', crv: 'Ed25519', x: pub.x }, revoked: false });
    if (withPass) await hh.immigration.passes.issuePass(NOUS, 'genesis');
    const jwt = await new SignJWT({}).setProtectedHeader({ alg: 'EdDSA' }).setIssuer(NOUS).setSubject('did:civic:noesis:nous:none')
        .setIssuedAt().setExpirationTime('1h').sign(kp.privateKey);
    return { authorization: `Bearer ${jwt}` };
}

const post = (hh: Harness, url: string, headers: Record<string, string>, payload: object = {}) =>
    hh.app.inject({ method: 'POST', url, headers, payload });

describe('a visitor enters open structures (D-V3-48 §5.5b, P-IMM-11)', () => {
    it('joins an open structure and leaves it again; the join is on the chain as any join', async () => {
        const c = city();
        h = makeHarness({ mode: 'enforce', services: c.services });
        const auth = await nousVisitor(h);
        const j = await post(h, `/api/v1/civic/parcels/${OPEN}/join`, auth);
        expect([j.statusCode, j.json()]).toEqual([200, { joined: true, parcel_id: OPEN }]);
        expect(c.parcels.occupants(OPEN)).toEqual([NOUS]);
        expect(h.audit.all().filter((e) => e.eventType === 'zoning.structure_joined').length).toBe(1);
        const l = await post(h, `/api/v1/civic/parcels/${OPEN}/leave`, auth);
        expect([l.statusCode, l.json()]).toEqual([200, { left: true, parcel_id: OPEN }]);
        expect(c.parcels.occupants(OPEN)).toEqual([]);
    });

    it('is refused a private structure that does not list its DID, admitted to one that does', async () => {
        const c = city();
        h = makeHarness({ mode: 'enforce', services: c.services });
        const auth = await nousVisitor(h);
        const p = await post(h, `/api/v1/civic/parcels/${PRIVATE}/join`, auth);
        expect([p.statusCode, p.json().error]).toEqual([403, 'not_permitted']);
        expect(c.parcels.occupants(PRIVATE)).toEqual([]);
        expect((await post(h, `/api/v1/civic/parcels/${LISTED}/join`, auth)).statusCode).toBe(200);
        expect(c.parcels.occupants(LISTED)).toEqual([NOUS]);
        expect((await post(h, `/api/v1/civic/parcels/${EMPTY}/join`, auth)).json().error).toBe('no_structure');
    });

    it('without a pass the same Nous is nobody here: 401 did_required, nothing joined', async () => {
        const c = city();
        h = makeHarness({ mode: 'enforce', services: c.services });
        const auth = await nousVisitor(h, false);
        const r = await post(h, `/api/v1/civic/parcels/${OPEN}/join`, auth);
        expect([r.statusCode, r.json().error]).toEqual([401, 'did_required']);
        expect(c.parcels.occupants(OPEN)).toEqual([]);
    });

    it('a revoked pass ends it', async () => {
        const c = city();
        h = makeHarness({ mode: 'enforce', services: c.services });
        const auth = await nousVisitor(h);
        expect((await post(h, `/api/v1/civic/parcels/${OPEN}/join`, auth)).statusCode).toBe(200);
        for (const pid of [...h.passStore.rows.keys()]) await h.immigration.passes.revokePass(pid);
        const r = await post(h, `/api/v1/civic/parcels/${OPEN}/leave`, auth);
        expect(r.statusCode).toBe(401);
    });

    it('a person with a pass is refused as a person citizen is (D-NH-07: humans never occupy land)', async () => {
        const c = city();
        h = makeHarness({ mode: 'enforce', services: c.services });
        const HUMAN = 'did:noesis:human:alice';
        h.standing.set(HUMAN, {});
        const a = await h.app.inject({ method: 'POST', url: '/api/v1/immigration/admit', payload: { proof: { kind: 'portal_session' } }, cookies: { [COOKIE_NAME]: await sessionCookie(HUMAN) } });
        const pass = /noesis_pass=([^;]+)/.exec(String(a.headers['set-cookie']))![1];
        for (const cookies of [{ noesis_pass: pass }, { noesis_pass: pass, [COOKIE_NAME]: await sessionCookie(HUMAN) }]) {
            const r = await h.app.inject({ method: 'POST', url: `/api/v1/civic/parcels/${OPEN}/join`, cookies, payload: {} });
            expect([r.statusCode, r.json().error]).toEqual([403, 'humans_cannot_own_land']);
        }
        expect(c.parcels.occupants(OPEN)).toEqual([]);
    });
});

describe('a visitor never writes anything else on a parcel (D-V3-48 §5.5b)', () => {
    const OTHER_WRITES = Object.keys(ROUTE_DID_POLICY)
        .filter((k) => k.startsWith('POST /api/v1/civic/parcels/:id/') && !k.endsWith('/join') && !k.endsWith('/leave'));

    it('only join and leave admit a visitor; every other parcel write is a citizen route', () => {
        expect(OTHER_WRITES.length).toBeGreaterThanOrEqual(15);
        for (const k of OTHER_WRITES) expect([k, ROUTE_DID_POLICY[k]]).toEqual([k, 'civic_did_required']);
        const visitorRoutes = Object.entries(ROUTE_DID_POLICY).filter(([, p]) => p === 'visitor_pass_or_civic_did').map(([k]) => k).sort();
        expect(visitorRoutes).toEqual(['POST /api/v1/civic/parcels/:id/join', 'POST /api/v1/civic/parcels/:id/leave']);
    });

    it('each other parcel write answers the visitor 401 and changes nothing', async () => {
        const c = city();
        h = makeHarness({ mode: 'enforce', services: c.services });
        const auth = await nousVisitor(h);
        const before = JSON.stringify(c.parcels.list());
        for (const k of OTHER_WRITES) {
            const url = k.split(' ')[1].replace(':id', OPEN);
            const r = await post(h, url, auth, { policy: 'open', allowlist: [NOUS], invitee_did: NOUS, type: 'shop', name: 'x' });
            expect([k, r.statusCode]).toEqual([k, 401]);
        }
        expect(JSON.stringify(c.parcels.list())).toBe(before);
    });
});

describe('the civic obligation never charges or denies a pass-only visitor (P-IMM-06)', () => {
    it('a visitor joins with the duty standing unread: the database is never asked', async () => {
        const query = vi.fn(async () => { throw new Error('the duty must not be read for a visitor'); });
        const c = city({ query, getConnection: query });
        h = makeHarness({ mode: 'enforce', services: c.services });
        const auth = await nousVisitor(h);
        const r = await post(h, `/api/v1/civic/parcels/${OPEN}/join`, auth);
        expect(r.statusCode).toBe(200);
        expect(query).not.toHaveBeenCalled();
    });

    it('a citizen on the same route is still read for its duty (denied → 403 civic_duty_unmet)', async () => {
        const CIVIC = 'did:civic:noesis:citizen-1';
        const query = vi.fn(async (sql: string) => {
            if (/civic_dues/.test(sql)) return [[{ status: 'missed', n: 1, c: 1, standing: 'denied' }], []];
            return [[], []];
        });
        const c = city({ query });
        const { CivicDueStore } = await import('../../src/economy/civic-due-store.js');
        const spy = vi.spyOn(CivicDueStore.prototype, 'standing').mockResolvedValue('denied');
        try {
            h = makeHarness({ mode: 'enforce', services: c.services });
            const { keyPairPromise } = await import('../../src/api/portal/auth.js');
            const { privateKey } = await keyPairPromise;
            const jwt = await new SignJWT({}).setProtectedHeader({ alg: 'ES256' }).setSubject(CIVIC).setIssuedAt().setExpirationTime('1h').sign(privateKey);
            const r = await post(h, `/api/v1/civic/parcels/${OPEN}/join`, { authorization: `Bearer ${jwt}` });
            expect([r.statusCode, r.json().error]).toEqual([403, 'civic_duty_unmet']);
            expect(spy).toHaveBeenCalledWith('Genesis', CIVIC);
        } finally {
            spy.mockRestore();
        }
    });
});
