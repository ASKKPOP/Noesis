/**
 * Phase 38 WIRE-02 — POST /api/v1/brain/token/{register,revoke}
 *
 * 8 test cases:
 *   1. register: valid existence-signed payload registers the JWK (first-registration)
 *   2. register: invalid signature → 401
 *   3. register: civic_did not in registry → 403
 *   4. register: malformed body (missing public_key_jwk) → 400
 *   5. revoke: government_only — without government tier returns 401/403
 *   6. revoke: with stub government session marks row revoked → 200
 *   7. SECURITY (D-SEC-05): public re-register cannot overwrite the key or un-revoke
 *   8. ROUTE_DID_POLICY has explicit entries for both new routes
 *   9. P-BRAINKEY-01 (D-PQC-01): a key derivable from the public DID is never bound
 *  10. D-SEC-13: the mock Civic-DID names no Brain key, so a first registration takes only the
 *      key a Portal administrator allowed (`allowFirstKey`); without one it is refused
 */

import fc from 'fast-check';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createHash, generateKeyPairSync, sign as cryptoSign, createPrivateKey, createPublicKey } from 'node:crypto';
import { buildServer } from '../../src/api/server.js';
import { WorldClock } from '../../src/clock/ticker.js';
import { SpatialMap } from '../../src/space/map.js';
import { LogosEngine } from '../../src/logos/engine.js';
import { AuditChain } from '../../src/audit/chain.js';
import { NousRegistry } from '../../src/registry/registry.js';
import type { FastifyInstance } from 'fastify';
import type { BrainTokenRecord, FirstKeyAllowance } from '../../src/db/stores/brain-token-store.js';
import { ROUTE_DID_POLICY } from '../../src/api/policy.js';
import { didDerivedEd25519X } from '../../src/api/routes/brain-token.js';
import { startSession } from '../../src/api/portal/auth.js';
import { GOV_SESSION_ISSUER_DID } from '../../src/civic-registry/index.js';
import { createOperatorServices } from '../../src/operator-services/index.js';
import type { CivicDidRecord } from '../../src/civic-registry/index.js';

const GRID_NAME = 'genesis';
const BRAIN_DID = 'did:noesis:nous:brain-test-001';
const CIVIC_DID = 'did:civic:noesis:brain-civic-001';
/** PyNaCl SigningKey(SHA-256(BRAIN_DID)).verify_key — computed in Python, pasted here. */
const GOLDEN_DERIVED_X = 'LDc47xXUidX6u9XNP8EYiH8cLuq_5gUxrAiy1SE3MwU';

// ── In-memory BrainTokenStore stub ───────────────────────────────────────────

function makeMockBrainTokenStore() {
    const store = new Map<string, BrainTokenRecord>();
    const allowances = new Map<string, FirstKeyAllowance>();

    return {
        // D-SEC-13: the first key of a Nous whose Civic-DID names none (as brain-token-store.ts).
        async allowFirstKey(brainDid: string, a: FirstKeyAllowance): Promise<void> { allowances.set(brainDid, a); },
        async getFirstKeyAllowance(brainDid: string): Promise<FirstKeyAllowance | null> { return allowances.get(brainDid) ?? null; },
        async insertFirstKey(rec: BrainTokenRecord, x: string): Promise<boolean> {
            const a = allowances.get(rec.brainDid);
            if (!a || a.x !== x || store.has(rec.brainDid)) return false;
            store.set(rec.brainDid, { ...rec, pqPublicKeyJwk: null, pqRebindKid: a.pqKid });
            allowances.delete(rec.brainDid);
            return true;
        },
        async insert(rec: BrainTokenRecord): Promise<void> {
            const key = rec.brainDid;
            if (!store.has(key)) {
                store.set(key, { ...rec });
            }
        },
        async upsert(rec: BrainTokenRecord): Promise<void> {
            store.set(rec.brainDid, { ...rec });
        },
        async getByDid(brainDid: string): Promise<BrainTokenRecord | null> {
            return store.get(brainDid) ?? null;
        },
        async revoke(brainDid: string, _atTick: number): Promise<boolean> {
            const rec = store.get(brainDid);
            if (!rec || rec.revoked) return false;
            rec.revoked = true;
            return true;
        },
        async isRevoked(brainDid: string): Promise<boolean> {
            const rec = store.get(brainDid);
            if (!rec) return false;
            return rec.revoked;
        },
        _store: store,
    };
}

// ── In-memory CivicDidStore stub ──────────────────────────────────────────────

function makeMockCivicStore(activeDids: string[] = [CIVIC_DID]) {
    return {
        async get(_gridName: string, civicDid: string): Promise<CivicDidRecord | null> {
            if (activeDids.includes(civicDid)) {
                return {
                    gridName: GRID_NAME,
                    civicDid,
                    existenceDid: BRAIN_DID,
                    credentialJson: {},
                    status: 'active',
                    issuedAtTick: 1,
                } as CivicDidRecord;
            }
            return null;
        },
        async insert(_record: CivicDidRecord): Promise<void> {},
        async getByExistenceDid(_gridName: string, _existenceDid: string): Promise<CivicDidRecord | null> { return null; },
        async markRevoked(_gridName: string, _civicDid: string, _tick: number, _ref: string): Promise<boolean> { return false; },
    } as unknown as import('../../src/civic-registry/civic-did-store.js').CivicDidStore;
}

// ── Government session JWT helper ─────────────────────────────────────────────

async function mintGovJwt(): Promise<string> {
    const jwt = await startSession({ court_conviction_ref: 'CONVICTION-2026-BRAIN-001', iss: GOV_SESSION_ISSUER_DID }, 3600);
    return `Bearer ${jwt}`;
}

// ── Ed25519 keypair + signing helpers ─────────────────────────────────────────

function generateBrainKeyPair() {
    const { privateKey, publicKey } = generateKeyPairSync('ed25519');
    const jwk = publicKey.export({ format: 'jwk' });
    // Build our JWK format: { kty, crv, x, alg }
    const publicKeyJwk = { kty: 'OKP', crv: 'Ed25519', x: (jwk as Record<string,string>)['x'], alg: 'EdDSA' };

    function signCanonical(brain_did: string, civic_did: string, pkJwk: Record<string, unknown>, issued_at: number, expires_at: number): string {
        const msg = Buffer.from(
            JSON.stringify({ brain_did, civic_did, public_key_jwk: pkJwk, issued_at, expires_at }),
            'utf8',
        );
        const sig = cryptoSign(null, msg, privateKey);
        return sig.toString('base64url');
    }

    return { publicKeyJwk, signCanonical };
}

/** The Ed25519 key pair of seed SHA-256(did) — the removed Brain fallback (F-2). */
function derivedBrainKeyPair(did: string) {
    const seed = createHash('sha256').update(did, 'utf8').digest();
    const privateKey = createPrivateKey({
        key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), seed]), format: 'der', type: 'pkcs8',
    });
    const x = createPublicKey(privateKey).export({ format: 'jwk' }).x as string;
    const publicKeyJwk = { kty: 'OKP', crv: 'Ed25519', x, alg: 'EdDSA' };
    const signCanonical = (brain_did: string, civic_did: string, pkJwk: Record<string, unknown>, issued_at: number, expires_at: number) =>
        cryptoSign(null, Buffer.from(JSON.stringify({ brain_did, civic_did, public_key_jwk: pkJwk, issued_at, expires_at }), 'utf8'), privateKey)
            .toString('base64url');
    return { publicKeyJwk, signCanonical };
}

// ── Test app builder ──────────────────────────────────────────────────────────

function buildTestApp(opts: {
    withBrainStore?: ReturnType<typeof makeMockBrainTokenStore>;
    activeCivicDids?: string[];
}) {
    const clock = new WorldClock({ tickRateMs: 100_000 });
    const space = new SpatialMap();
    const logos = new LogosEngine();
    const audit = new AuditChain();
    const registry = new NousRegistry();

    const brainTokenStore = opts.withBrainStore ?? makeMockBrainTokenStore();

    const app = buildServer({
        clock, space, logos, audit, gridName: GRID_NAME, registry,
        brainTokenStore: brainTokenStore as unknown as import('../../src/db/stores/brain-token-store.js').BrainTokenStore,
        civicDidStore: makeMockCivicStore(opts.activeCivicDids),
    });

    return { app, brainTokenStore };
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe('D-SITE-03 P-NOTIF-04 — a refused first Brain key tells the system users (brain_key.requested)', () => {
    it('one notification per Brain per day, however often it is refused', async () => {
        const operatorServices = createOperatorServices();
        const app = buildServer({
            clock: new WorldClock({ tickRateMs: 100_000 }), space: new SpatialMap(), logos: new LogosEngine(), audit: new AuditChain(),
            gridName: GRID_NAME, registry: new NousRegistry(),
            brainTokenStore: makeMockBrainTokenStore() as unknown as import('../../src/db/stores/brain-token-store.js').BrainTokenStore,
            civicDidStore: makeMockCivicStore(undefined), operatorServices,
        });
        await app.ready();
        try {
            const now = Math.floor(Date.now() / 1000);
            const { publicKeyJwk, signCanonical } = generateBrainKeyPair();
            const payload = { brain_did: BRAIN_DID, civic_did: CIVIC_DID, public_key_jwk: publicKeyJwk, issued_at: now, expires_at: now + 86400, signature: signCanonical(BRAIN_DID, CIVIC_DID, publicKeyJwk, now, now + 86400) };
            for (let i = 0; i < 3; i++) {
                const res = await app.inject({ method: 'POST', url: '/api/v1/brain/token/register', payload });
                expect(res.json()).toMatchObject({ error: 'brain_key_not_allowed' });
            }
            await new Promise((r) => setImmediate(r));
            const list = await operatorServices.notifications.list(GRID_NAME, 'op:any', { limit: 50, unreadOnly: false, muted: new Set() });
            expect(list.items.map((n) => n.kind)).toEqual(['brain_key.requested']);
            expect(list.items[0]!.body).toContain(BRAIN_DID);
        } finally {
            await app.close();
        }
    });
});


describe('POST /api/v1/brain/token/register — happy path', () => {
    let app: FastifyInstance;
    let store: ReturnType<typeof makeMockBrainTokenStore>;

    beforeAll(async () => {
        const built = buildTestApp({});
        app = built.app;
        store = built.brainTokenStore;
        await app.ready();
    });

    afterAll(async () => { await app.close(); });

    it('uses the Grid clock for the registration term while preserving the client token expiry', async () => {
        const now = Math.floor(Date.now() / 1000);
        const { publicKeyJwk, signCanonical } = generateBrainKeyPair();
        const issued_at = now;
        const expires_at = now + 86400;
        const signature = signCanonical(BRAIN_DID, CIVIC_DID, publicKeyJwk, issued_at, expires_at);
        const payload = { brain_did: BRAIN_DID, civic_did: CIVIC_DID, public_key_jwk: publicKeyJwk, issued_at, expires_at, signature };

        // D-SEC-13: the Civic-DID names no Brain key and nobody allowed one — refused, nothing stored.
        const refused = await app.inject({ method: 'POST', url: '/api/v1/brain/token/register', payload });
        expect(refused.statusCode).toBe(403);
        expect(refused.json()).toMatchObject({ error: 'brain_key_not_allowed' });
        expect(await store.getByDid(BRAIN_DID)).toBeNull();

        await store.allowFirstKey(BRAIN_DID, { x: publicKeyJwk.x, pqKid: null });
        const old = { ...payload, issued_at: now - 3600 };
        old.signature = signCanonical(BRAIN_DID, CIVIC_DID, publicKeyJwk, old.issued_at, old.expires_at);
        const stale = await app.inject({ method: 'POST', url: '/api/v1/brain/token/register', payload: old });
        expect(stale.json()).toEqual({ error: 'stale_request' });
        expect(await store.getByDid(BRAIN_DID)).toBeNull();
        const res = await app.inject({ method: 'POST', url: '/api/v1/brain/token/register', payload });

        expect(res.statusCode).toBe(200);
        expect(res.json()).toMatchObject({ ok: true, brain_did: BRAIN_DID, expires_at });
        expect(await store.getFirstKeyAllowance(BRAIN_DID)).toBeNull(); // used up

        // Verify the store was updated
        const rec = await store.getByDid(BRAIN_DID);
        expect(rec).not.toBeNull();
        expect(rec?.publicKeyJwk).toMatchObject(publicKeyJwk);
        expect(rec?.revoked).toBe(false);
        expect(rec?.issuedAt).toBeGreaterThanOrEqual(issued_at);
        expect(rec?.expiresAt).toBeGreaterThan(issued_at + 180 * 86400);
        expect(rec?.expiresAt).toBeLessThanOrEqual(issued_at + 185 * 86400);
    });
});

describe('POST /api/v1/brain/token/register — error cases', () => {
    let app: FastifyInstance;

    let store: ReturnType<typeof makeMockBrainTokenStore>;
    beforeAll(async () => {
        ({ app, brainTokenStore: store } = buildTestApp({}));
        await app.ready();
    });

    afterAll(async () => { await app.close(); });

    it('invalid signature → 401', async () => {
        const now = Math.floor(Date.now() / 1000);
        const { publicKeyJwk, signCanonical } = generateBrainKeyPair();
        await store.allowFirstKey(BRAIN_DID, { x: publicKeyJwk.x, pqKid: null }); // D-SEC-13: the key is allowed
        const issued_at = now;
        const expires_at = now + 86400;
        const signature = signCanonical(BRAIN_DID, CIVIC_DID, publicKeyJwk, issued_at, expires_at);

        // Corrupt a LEADING (significant) base64url char. Flipping the *last* char only
        // toggles padding bits of a 64-byte Ed25519 signature ('A'/'B' decode identically),
        // which leaves the signature valid — so corrupt the first char instead.
        const badSig = (signature[0] === 'A' ? 'B' : 'A') + signature.slice(1);

        const res = await app.inject({
            method: 'POST',
            url: '/api/v1/brain/token/register',
            payload: { brain_did: BRAIN_DID, civic_did: CIVIC_DID, public_key_jwk: publicKeyJwk, issued_at, expires_at, signature: badSig },
        });

        expect(res.statusCode).toBe(401);
        expect(res.json()).toMatchObject({ error: 'invalid_signature' });
    });

    it('civic_did not in registry → 403', async () => {
        const unknownCivicDid = 'did:civic:noesis:not-registered-xyz';
        const now = Math.floor(Date.now() / 1000);
        const { publicKeyJwk, signCanonical } = generateBrainKeyPair();
        const issued_at = now;
        const expires_at = now + 86400;
        // Sign with the correct (unknown) civic_did
        const signature = signCanonical(BRAIN_DID, unknownCivicDid, publicKeyJwk, issued_at, expires_at);

        const res = await app.inject({
            method: 'POST',
            url: '/api/v1/brain/token/register',
            payload: { brain_did: BRAIN_DID, civic_did: unknownCivicDid, public_key_jwk: publicKeyJwk, issued_at, expires_at, signature },
        });

        expect(res.statusCode).toBe(403);
        expect(res.json()).toMatchObject({ error: 'civic_did_not_active' });
    });

    it('malformed body (missing public_key_jwk) → 400', async () => {
        const res = await app.inject({
            method: 'POST',
            url: '/api/v1/brain/token/register',
            payload: { brain_did: BRAIN_DID, civic_did: CIVIC_DID, issued_at: 1000, expires_at: 2000, signature: 'abc' },
        });

        expect(res.statusCode).toBe(400);
        expect(res.json()).toMatchObject({ error: 'invalid_request' });
    });
});

describe('P-BRAINKEY-01: a key derivable from the public DID is never bound (D-PQC-01)', () => {
    it('didDerivedEd25519X equals the PyNaCl SigningKey(SHA-256(did)) public key (golden vector)', () => {
        // nacl.signing.SigningKey(hashlib.sha256(b"did:noesis:nous:brain-test-001").digest()).verify_key, base64url
        expect(didDerivedEd25519X(BRAIN_DID)).toBe(GOLDEN_DERIVED_X);
    });

    it('for any Nous DID, registering the derived key is refused with 403 and nothing is stored; an own key is not', async () => {
        const SEED = process.env.FC_SEED ? Number(process.env.FC_SEED) : Math.floor(Math.random() * 2 ** 31);
        const RUNS = Number(process.env.FC_RUNS ?? 1000);
        console.log(`[brain-token derivable key] seed=${SEED} runs=${RUNS}`);
        const brainStore = makeMockBrainTokenStore();
        const { app } = buildTestApp({ withBrainStore: brainStore });
        await app.ready();
        const nousDid = fc.stringMatching(/^[a-z0-9][a-z0-9-]{0,20}$/).map((s) => `did:noesis:nous:${s}`);
        let n = 0;
        await fc.assert(fc.asyncProperty(nousDid, async (brainDid) => {
            n += 1;
            const remoteAddress = `10.${(n >> 16) & 255}.${(n >> 8) & 255}.${n & 255}`; // a fresh address each case (the per-IP rate limit)
            const now = Math.floor(Date.now() / 1000);
            const { publicKeyJwk, signCanonical } = derivedBrainKeyPair(brainDid);
            const payload = {
                brain_did: brainDid, civic_did: CIVIC_DID, public_key_jwk: publicKeyJwk,
                issued_at: now, expires_at: now + 86400, signature: signCanonical(brainDid, CIVIC_DID, publicKeyJwk, now, now + 86400),
            };
            const res = await app.inject({ method: 'POST', url: '/api/v1/brain/token/register', remoteAddress, payload });
            expect(res.statusCode).toBe(403);
            expect(res.json()).toMatchObject({ error: 'brain_key_derivable' });
            expect(await brainStore.getByDid(brainDid)).toBeNull();
        }), { seed: SEED, numRuns: RUNS });
        // Control: the Brain's own (random) key for the same citizenship still registers (allowed, D-SEC-13).
        const now = Math.floor(Date.now() / 1000);
        const own = generateBrainKeyPair();
        await brainStore.allowFirstKey(BRAIN_DID, { x: own.publicKeyJwk.x, pqKid: null });
        const res = await app.inject({
            method: 'POST', url: '/api/v1/brain/token/register', remoteAddress: '192.0.2.1',
            payload: {
                brain_did: BRAIN_DID, civic_did: CIVIC_DID, public_key_jwk: own.publicKeyJwk,
                issued_at: now, expires_at: now + 86400, signature: own.signCanonical(BRAIN_DID, CIVIC_DID, own.publicKeyJwk, now, now + 86400),
            },
        });
        expect(res.statusCode).toBe(200);
        await app.close();
    });
});

describe('P-BIND-02: a Brain key registers only under its own Nous\'s citizenship (SECURITY 2026-12-01)', () => {
    it('any other Nous (or person) presenting CIVIC_DID — which belongs to BRAIN_DID — is refused and nothing is stored', async () => {
        const SEED = process.env.FC_SEED ? Number(process.env.FC_SEED) : Math.floor(Math.random() * 2 ** 31);
        const RUNS = Number(process.env.FC_RUNS ?? 1000);
        console.log(`[brain-token binding] seed=${SEED} runs=${RUNS}`);
        const brainStore = makeMockBrainTokenStore();
        const { app } = buildTestApp({ withBrainStore: brainStore });
        await app.ready();
        const other = fc.stringMatching(/^[a-z0-9][a-z0-9-]{0,20}$/).map((s) => `did:noesis:nous:${s}`).filter((d) => d !== BRAIN_DID);
        let n = 0;
        await fc.assert(fc.asyncProperty(other, async (brainDid) => {
            n += 1;
            const remoteAddress = `10.${(n >> 16) & 255}.${(n >> 8) & 255}.${n & 255}`; // a fresh address each case (the per-IP rate limit)
            const now = Math.floor(Date.now() / 1000);
            const { publicKeyJwk, signCanonical } = generateBrainKeyPair();
            const signature = signCanonical(brainDid, CIVIC_DID, publicKeyJwk, now, now + 86400);
            const res = await app.inject({ method: 'POST', url: '/api/v1/brain/token/register', remoteAddress,
                payload: { brain_did: brainDid, civic_did: CIVIC_DID, public_key_jwk: publicKeyJwk, issued_at: now, expires_at: now + 86400, signature } });
            expect(res.statusCode).toBe(403);
            expect(res.json()).toMatchObject({ error: 'civic_did_not_this_nous' });
            expect(await brainStore.getByDid(brainDid)).toBeNull();
        }), { seed: SEED, numRuns: RUNS });
        await app.close();
    });
});

describe('POST /api/v1/brain/token/revoke', () => {
    let appNoAuth: FastifyInstance;
    let appGov: FastifyInstance;
    let govStore: ReturnType<typeof makeMockBrainTokenStore>;

    beforeAll(async () => {
        // App for the no-auth test
        appNoAuth = buildTestApp({}).app;
        await appNoAuth.ready();

        // App for the gov-session test (pre-seeded store)
        govStore = makeMockBrainTokenStore();
        await govStore.upsert({
            brainDid: BRAIN_DID,
            publicKeyJwk: { kty: 'OKP', crv: 'Ed25519', x: 'AAAA', alg: 'EdDSA' },
            issuedAt: 1000,
            expiresAt: 2000,
            revoked: false,
        });
        appGov = buildTestApp({ withBrainStore: govStore }).app;
        await appGov.ready();
    });

    afterAll(async () => {
        await appNoAuth.close();
        await appGov.close();
    });

    it('without government tier returns 403', async () => {
        const res = await appNoAuth.inject({
            method: 'POST',
            url: '/api/v1/brain/token/revoke',
            payload: { brain_did: BRAIN_DID },
            // No Authorization header → policy hook sends 403
        });

        expect(res.statusCode).toBe(403);
    });

    it('with valid government session marks row revoked → 200', async () => {
        const govToken = await mintGovJwt();

        const res = await appGov.inject({
            method: 'POST',
            url: '/api/v1/brain/token/revoke',
            payload: { brain_did: BRAIN_DID },
            headers: { authorization: govToken },
        });

        expect(res.statusCode).toBe(200);
        expect(res.json()).toMatchObject({ ok: true, brain_did: BRAIN_DID, revoked: true });
        expect(await govStore.isRevoked(BRAIN_DID)).toBe(true);
    });
});

describe('POST /api/v1/brain/token — SECURITY (D-SEC-05): public register cannot overwrite or un-revoke', () => {
    let app: FastifyInstance;
    let store: ReturnType<typeof makeMockBrainTokenStore>;

    beforeAll(async () => {
        const built = buildTestApp({});
        app = built.app;
        store = built.brainTokenStore;
        await app.ready();
    });

    afterAll(async () => { await app.close(); });

    it('re-register of a REVOKED brain_did with a DIFFERENT key: revocation is NOT cleared and the key is NOT overwritten', async () => {
        const now = Math.floor(Date.now() / 1000);
        // the citizenship must be this Brain's own Nous (SECURITY 2026-12-01): CIVIC_DID belongs to BRAIN_DID
        const brainDid = BRAIN_DID;
        const civicDid = CIVIC_DID;

        // Step 1: legitimate first registration with key A (the key the administrator allowed, D-SEC-13).
        const keyA = generateBrainKeyPair();
        await store.allowFirstKey(brainDid, { x: keyA.publicKeyJwk.x, pqKid: null });
        const sigA = keyA.signCanonical(brainDid, civicDid, keyA.publicKeyJwk, now, now + 86400);
        const reg1 = await app.inject({
            method: 'POST',
            url: '/api/v1/brain/token/register',
            payload: { brain_did: brainDid, civic_did: civicDid, public_key_jwk: keyA.publicKeyJwk, issued_at: now, expires_at: now + 86400, signature: sigA },
        });
        expect(reg1.statusCode).toBe(200);
        expect(await store.isRevoked(brainDid)).toBe(false);
        expect((await store.getByDid(brainDid))?.publicKeyJwk).toMatchObject(keyA.publicKeyJwk);

        // Step 2: government revokes the token (court-order path, D-V3-18).
        expect(await store.revoke(brainDid, 42)).toBe(true);
        expect(await store.isRevoked(brainDid)).toBe(true);

        // Step 3: attacker re-registers the SAME brain_did with a DIFFERENT key B.
        // Pre-fix this cleared revoked=0 (un-revoke) AND overwrote the key (hijack).
        // Post-fix (insert / INSERT IGNORE): the row is untouched.
        const keyB = generateBrainKeyPair();
        const sigB = keyB.signCanonical(brainDid, civicDid, keyB.publicKeyJwk, now + 1, now + 86401);
        const reg2 = await app.inject({
            method: 'POST',
            url: '/api/v1/brain/token/register',
            payload: { brain_did: brainDid, civic_did: civicDid, public_key_jwk: keyB.publicKeyJwk, issued_at: now + 1, expires_at: now + 86401, signature: sigB },
        });
        expect(reg2.statusCode).toBe(200); // idempotent no-op — no error oracle

        // The revocation MUST still hold and the key MUST still be A (not the attacker's B).
        expect(await store.isRevoked(brainDid)).toBe(true);
        expect((await store.getByDid(brainDid))?.publicKeyJwk).toMatchObject(keyA.publicKeyJwk);
    });
});

describe('ROUTE_DID_POLICY entries for brain token routes', () => {
    it('register is public and revoke is government_only', () => {
        expect(ROUTE_DID_POLICY['POST /api/v1/brain/token/register']).toBe('public');
        expect(ROUTE_DID_POLICY['POST /api/v1/brain/token/revoke']).toBe('government_only');
    });
});
