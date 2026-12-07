/**
 * D-PQC-06 — a Brain's ML-DSA-44 bearer-token key: POST /api/v1/brain/token/register-pq binds it
 * once (both signatures required), and from then on the Brain's bearer tokens verify only under it
 * (P-BRAINPQ-01, -02). Three languages derive one key from one seed (P-BRAINPQ-03).
 */
import { describe, it, expect, beforeEach, afterEach, onTestFinished, vi } from 'vitest';
import { randomBytes, createPrivateKey, createPublicKey } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { FastifyInstance } from 'fastify';
import { buildServer } from '../../src/api/server.js';
import { WorldClock } from '../../src/clock/ticker.js';
import { SpatialMap } from '../../src/space/map.js';
import { LogosEngine } from '../../src/logos/engine.js';
import { AuditChain } from '../../src/audit/chain.js';
import { NousRegistry } from '../../src/registry/registry.js';
import { tryDid } from '../../src/api/preHandlers/tryDid.js';
import { kidOf } from '../../src/crypto/suite.js';
import { ROUTE_DID_POLICY } from '../../src/api/policy.js';
import { ROUTE_CLASS } from '../../src/api/route-class.js';
import { CIVIC_DUTY_OPEN_ROUTES } from '../../src/api/civic-duty-gate.js';
import { edKey, pqKey, brainJwt, pqBindBody, memoryBrainStore, type TestKey } from '../helpers/brain-pq.js';

const DID = 'did:noesis:nous:pq-brain';
const CIVIC = 'did:civic:noesis:pq-brain-civic';
const now = () => Math.floor(Date.now() / 1000);

function setup() {
    const store = memoryBrainStore();
    const app = buildServer({
        clock: new WorldClock({ tickRateMs: 100_000 }), space: new SpatialMap(), logos: new LogosEngine(),
        audit: new AuditChain(), gridName: 'genesis', registry: new NousRegistry(), brainTokenStore: store,
    });
    return { app, store };
}

const civicStore = {
    async getByExistenceDid(_g: string, did: string) {
        return did === DID ? { gridName: 'genesis', civicDid: CIVIC, existenceDid: DID, credentialJson: {}, status: 'active', issuedAtTick: 1 } : null;
    },
} as unknown as import('../../src/civic-registry/civic-did-store.js').CivicDidStore;

async function token(k: TestKey, o: { iss?: string; exp?: number } = {}) {
    return brainJwt(k, { iss: o.iss ?? DID, sub: CIVIC, iat: now(), exp: o.exp ?? now() + 3600, scope: 'brain_wire' });
}
async function who(store: ReturnType<typeof memoryBrainStore>, tok: string) {
    return tryDid({ headers: { authorization: `Bearer ${tok}` }, cookies: {} } as never, { brainTokenStore: store, civicDidStore: civicStore, gridName: 'genesis' });
}

describe('P-BRAINPQ-03 — one seed, one key, in Python, Rust and Node', () => {
    it('seed 07…07 gives the key and kid both Brains compute (brain/parity/fixtures/pq_token.json)', async () => {
        const k = pqKey(Buffer.alloc(32, 7));
        expect(k.jwk.pub.slice(0, 11)).toBe('IkxhkiByDho');
        expect(await kidOf(k.jwk)).toBe('4b-E9MDN0qzwahAwy49_ytc9fhFQfIvbHr_5m20Da5Q');
    });
    it('the route is public, outside the border, and stays open to a Nous denied for civic duty', async () => {
        expect(ROUTE_DID_POLICY['POST /api/v1/brain/token/register-pq']).toBe('public');
        expect(ROUTE_CLASS['POST /api/v1/brain/token/register-pq']).toBe('outside');
        expect(CIVIC_DUTY_OPEN_ROUTES.has('POST /api/v1/brain/token/register-pq')).toBe(true);
    });
});

describe('POST /api/v1/brain/token/register-pq (P-BRAINPQ-02)', () => {
    let app: FastifyInstance; let store: ReturnType<typeof memoryBrainStore>;
    let ed: TestKey; let pq: TestKey;
    beforeEach(async () => {
        ({ app, store } = setup());
        ed = edKey(); pq = pqKey(randomBytes(32));
        await store.insert({ brainDid: DID, publicKeyJwk: ed.jwk, issuedAt: now(), expiresAt: now() + 86400, revoked: false, operatorDid: null });
        await app.ready();
    });
    afterEach(async () => { await app.close(); });
    const post = (payload: unknown) => app.inject({ method: 'POST', url: '/api/v1/brain/token/register-pq', payload: payload as object });

    it('binds when both keys sign; the same key again is 200; another key is 409 and changes nothing', async () => {
        expect((await post(pqBindBody(DID, ed, pq, now()))).statusCode).toBe(200);
        expect(store.rows.get(DID)!.pqPublicKeyJwk).toEqual(pq.jwk);
        expect((await post(pqBindBody(DID, ed, pq, now()))).statusCode).toBe(200);
        const other = pqKey(randomBytes(32));
        const r = await post(pqBindBody(DID, ed, other, now()));
        expect([r.statusCode, r.json().error]).toEqual([409, 'pq_key_already_bound']);
        expect(store.rows.get(DID)!.pqPublicKeyJwk).toEqual(pq.jwk);
    });

    it('refuses without the bound Ed25519 key, without possession of the new key, stale, unknown, revoked', async () => {
        // Hold the clock: a second boundary between `now()` here and the route's clock would make the
        // ±301 s cases 300 s (fresh) and flake the test.
        vi.useFakeTimers({ toFake: ['Date'] });
        onTestFinished(() => { vi.useRealTimers(); });
        const cases: Array<[unknown, number, string]> = [
            [pqBindBody(DID, ed, pq, now(), { edSigner: edKey() }), 401, 'invalid_signature'],
            [pqBindBody(DID, ed, pq, now(), { pqSigner: pqKey(randomBytes(32)) }), 401, 'invalid_signature_pq'],
            [pqBindBody(DID, ed, pq, now() - 301), 401, 'stale_registration'],
            [pqBindBody(DID, ed, pq, now() + 301), 401, 'stale_registration'],
            [pqBindBody('did:noesis:nous:nobody', ed, pq, now()), 403, 'brain_not_registered'],
        ];
        for (const [body, status, error] of cases) {
            const r = await post(body);
            expect([r.statusCode, r.json().error]).toEqual([status, error]);
        }
        await store.revoke(DID);
        const r = await post(pqBindBody(DID, ed, pq, now()));
        expect([r.statusCode, r.json().error]).toEqual([403, 'brain_revoked']);
        expect(store.rows.get(DID)!.pqPublicKeyJwk).toBeNull();
    });

    it('refuses a malformed key: an Ed25519 JWK, an ML-DSA-65 alg, extra members, missing fields', async () => {
        const base = pqBindBody(DID, ed, pq, now());
        for (const jwk of [ed.jwk, { ...pq.jwk, alg: 'ML-DSA-65' }, { ...pq.jwk, kid: 'x' }, { kty: 'AKP', alg: 'ML-DSA-44' }]) {
            expect((await post({ ...base, pq_public_key_jwk: jwk })).statusCode).toBe(400);
        }
        for (const drop of ['signature', 'signature_pq', 'issued_at', 'brain_did']) {
            const b: Record<string, unknown> = { ...base }; delete b[drop];
            expect((await post(b)).statusCode).toBe(400);
        }
        expect(store.rows.get(DID)!.pqPublicKeyJwk).toBeNull();
    });
});

describe('Bearer tokens: no downgrade once bound (P-BRAINPQ-01)', () => {
    it('before binding: Ed25519 accepted, ML-DSA refused; after: ML-DSA accepted, Ed25519 refused', async () => {
        const store = memoryBrainStore();
        const ed = edKey(); const pq = pqKey(randomBytes(32));
        await store.insert({ brainDid: DID, publicKeyJwk: ed.jwk, issuedAt: now(), expiresAt: now() + 86400, revoked: false, operatorDid: null });
        expect((await who(store, await token(ed)))?.did).toBe(CIVIC);
        expect(await who(store, await token(pq))).toBeNull();
        expect(await store.bindPqKey(DID, pq.jwk, await kidOf(pq.jwk))).toBe(true);
        expect((await who(store, await token(pq)))?.did).toBe(CIVIC);
        expect(await who(store, await token(ed))).toBeNull();
        expect(await who(store, await token(ed, { exp: now() + 60 }))).toBeNull();
        expect(await who(store, await brainJwt(ed, { iss: DID, sub: CIVIC, iat: now(), exp: now() + 60 }, { kid: null }))).toBeNull();
        expect(await who(store, await token(pqKey(randomBytes(32))))).toBeNull(); // another ML-DSA key
        expect(await who(store, await token(pq, { exp: now() - 10 }))).toBeNull(); // expired
        await store.revoke(DID);
        expect(await who(store, await token(pq))).toBeNull();
    });

    it('a bound key the Grid cannot read refuses every token, never falling back to Ed25519', async () => {
        const store = memoryBrainStore();
        const ed = edKey();
        await store.insert({ brainDid: DID, publicKeyJwk: ed.jwk, issuedAt: now(), expiresAt: now() + 86400, revoked: false, operatorDid: null });
        store.rows.get(DID)!.pqPublicKeyJwk = { kty: 'AKP', alg: 'ML-DSA-44', pub: 'not-a-key' };
        expect(await who(store, await token(ed))).toBeNull();
    });
});

describe('P-BRAINPQ-03 — the Grid takes what the Python Brain sends (brain/parity/fixtures/pq_token.json)', () => {
    const doc = JSON.parse(readFileSync(new URL('../../../brain/parity/fixtures/pq_token.json', import.meta.url), 'utf8')) as {
        keys: { ed_seed: string; nous_did: string; civic_did: string; now: number; pq_jwk: Record<string, string>; pq_kid: string; bind: { path: string; body: string }; bearer: { token: string } }[];
    };
    afterEach(() => { vi.useRealTimers(); });
    it.each(doc.keys.map((k, n) => [n, k] as const))('case %i: Python\'s bind binds, then its ML-DSA token is the only one that verifies', async (_n, k) => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(k.now * 1000);
        const edPriv = createPrivateKey({ key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), Buffer.from(k.ed_seed, 'hex')]), format: 'der', type: 'pkcs8' });
        const edJwk = createPublicKey(edPriv).export({ format: 'jwk' }) as Record<string, string>;
        const { app, store } = setup();
        await store.insert({ brainDid: k.nous_did, publicKeyJwk: { kty: edJwk.kty, crv: edJwk.crv, x: edJwk.x }, issuedAt: k.now, expiresAt: k.now + 86400, revoked: false, operatorDid: null });
        const civic = {
            async getByExistenceDid(_g: string, did: string) {
                return did === k.nous_did ? { gridName: 'genesis', civicDid: k.civic_did, existenceDid: did, credentialJson: {}, status: 'active', issuedAtTick: 1 } : null;
            },
        } as unknown as import('../../src/civic-registry/civic-did-store.js').CivicDidStore;
        const asBrain = (tok: string) => tryDid({ headers: { authorization: `Bearer ${tok}` }, cookies: {} } as never, { brainTokenStore: store, civicDidStore: civic, gridName: 'genesis' });
        try {
            expect(k.bind.path).toBe('/api/v1/brain/token/register-pq');
            const res = await app.inject({ method: 'POST', url: k.bind.path, headers: { 'content-type': 'application/json' }, payload: k.bind.body });
            expect(res.statusCode, res.body).toBe(200);
            expect((await store.getByDid(k.nous_did))?.pqPublicKeyJwk).toEqual(k.pq_jwk);
            expect(await kidOf(k.pq_jwk as never)).toBe(k.pq_kid);
            expect(await asBrain(k.bearer.token)).toEqual({ did: k.civic_did, tier: 'civic_member', operatorDid: k.nous_did });
            // The same bytes again bind nothing new; a token with one signature byte changed is refused.
            const again = await app.inject({ method: 'POST', url: k.bind.path, headers: { 'content-type': 'application/json' }, payload: k.bind.body });
            expect(again.statusCode).toBe(200);
            const [h, p, s] = k.bearer.token.split('.');
            const bad = Buffer.from(s!, 'base64url'); bad[17] ^= 1;
            expect(await asBrain(`${h}.${p}.${bad.toString('base64url')}`)).toBeNull();
        } finally { await app.close(); }
    });
});
