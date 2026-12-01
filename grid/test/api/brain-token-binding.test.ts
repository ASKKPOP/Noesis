/**
 * Whose key a Brain-token registration may bind (P-BRAINKEY-01…03, verification/PROPERTIES.md).
 *
 * POST /api/v1/brain/token/register is public and its signature proves only that the caller holds
 * the key it submits. So the route registers a key for a Nous only under that Nous's OWN active
 * Civic-DID, and only the key already bound to that Nous: the key enrolled on its Civic-DID, else
 * the key on its approved registration, else the key already registered. Regression tests for the
 * 2026-11-30 audit (a person's Civic-DID could register a key for any Nous that had none yet).
 */
import { describe, it, expect } from 'vitest';
import { generateKeyPairSync, sign as cryptoSign, type KeyObject } from 'node:crypto';
import type { Pool } from 'mysql2/promise';
import { buildServer } from '../../src/api/server.js';
import { WorldClock } from '../../src/clock/ticker.js';
import { SpatialMap } from '../../src/space/map.js';
import { LogosEngine } from '../../src/logos/engine.js';
import { AuditChain } from '../../src/audit/chain.js';
import { NousRegistry } from '../../src/registry/registry.js';

const VICTIM = 'did:noesis:nous:victim';
const VICTIM_CIVIC = 'did:civic:noesis:victim-1';
const OTHER = 'did:noesis:nous:other';
const OTHER_CIVIC = 'did:civic:noesis:other-1';
const HUMAN = 'did:noesis:human:email:mallory';
const HUMAN_CIVIC = 'did:civic:noesis:human:mallory-1';

interface Key { privateKey: KeyObject; x: string; jwk: { kty: string; crv: string; x: string; alg: string } }
function brainKey(): Key {
    const { privateKey, publicKey } = generateKeyPairSync('ed25519');
    const x = (publicKey.export({ format: 'jwk' }) as { x: string }).x;
    return { privateKey, x, jwk: { kty: 'OKP', crv: 'Ed25519', x, alg: 'EdDSA' } };
}

interface Setup {
    /** Key enrolled on the victim's Civic-DID (null = none). */
    enrolled?: Key | null;
    /** Key on the victim's approved registration (undefined = no approved registration, null = unbound). */
    approved?: Key | null;
    /** Key already registered for the victim. */
    registered?: Key;
    /** No database pool wired (no registration lookup possible). */
    noPool?: boolean;
}

function makeApp(s: Setup = {}) {
    const civic = new Map<string, { existenceDid: string; key: Key | null }>([
        [VICTIM_CIVIC, { existenceDid: VICTIM, key: s.enrolled ?? null }],
        [OTHER_CIVIC, { existenceDid: OTHER, key: null }],
        [HUMAN_CIVIC, { existenceDid: HUMAN, key: null }], // a person's Civic-DID carries no key
    ]);
    const civicDidStore = {
        async get(_g: string, civicDid: string) {
            const r = civic.get(civicDid);
            return r ? { gridName: 'genesis', civicDid, existenceDid: r.existenceDid, credentialJson: {}, status: 'active', issuedAtTick: 1, existencePublicKeyJwk: r.key?.jwk ?? null } : null;
        },
        async getByExistenceDid() { return null; },
    };
    const tokens = new Map<string, { brainDid: string; publicKeyJwk: unknown; revoked: boolean }>();
    if (s.registered) tokens.set(VICTIM, { brainDid: VICTIM, publicKeyJwk: s.registered.jwk, revoked: false });
    const brainTokenStore = {
        async insert(r: { brainDid: string; publicKeyJwk: unknown }) { if (!tokens.has(r.brainDid)) tokens.set(r.brainDid, { ...r, revoked: false }); },
        async getByDid(did: string) { return tokens.get(did) ?? null; },
        async isRevoked(did: string) { return tokens.get(did)?.revoked ?? false; },
    };
    const pool = {
        query: async (sql: string, params: unknown[] = []) => {
            if (/COUNT\(\*\) AS cnt FROM brain_tokens/.test(sql)) return [[{ cnt: 0 }], {}];
            if (/status\s*=\s*'approved'/.test(sql) && params[1] === VICTIM && s.approved !== undefined) {
                return [[{ brain_key_x: s.approved?.x ?? null }], {}];
            }
            return [[], {}];
        },
    } as unknown as Pool;
    const app = buildServer({
        clock: new WorldClock({ tickRateMs: 100_000 }), space: new SpatialMap(), logos: new LogosEngine(),
        audit: new AuditChain(), gridName: 'genesis', registry: new NousRegistry(),
        ...(s.noPool ? {} : { pool }),
        civicDidStore: civicDidStore as never, brainTokenStore: brainTokenStore as never,
    });
    return { app, tokens };
}

function register(app: ReturnType<typeof makeApp>['app'], brainDid: string, civicDid: string, key: Key) {
    const body = { brain_did: brainDid, civic_did: civicDid, public_key_jwk: key.jwk, issued_at: 1, expires_at: 2 };
    const signature = cryptoSign(null, Buffer.from(JSON.stringify(body), 'utf8'), key.privateKey).toString('base64url');
    return app.inject({ method: 'POST', url: '/api/v1/brain/token/register', payload: { ...body, signature } });
}

describe('Brain token registration — the Civic-DID must be the Nous\'s own', () => {
    it('a person\'s Civic-DID cannot register a key for a Nous', async () => {
        const { app, tokens } = makeApp();
        const res = await register(app, VICTIM, HUMAN_CIVIC, brainKey());
        expect(res.statusCode).toBe(403);
        expect(res.json().error).toBe('not_your_civic_did');
        expect(tokens.size).toBe(0);
        await app.close();
    });

    it('another Nous\'s Civic-DID cannot register a key for this Nous', async () => {
        const { app, tokens } = makeApp();
        const res = await register(app, VICTIM, OTHER_CIVIC, brainKey());
        expect(res.statusCode).toBe(403);
        expect(res.json().error).toBe('not_your_civic_did');
        expect(tokens.size).toBe(0);
        await app.close();
    });
});

describe('Brain token registration — only the key already bound to the Nous', () => {
    it('registers the key enrolled on the Civic-DID', async () => {
        const key = brainKey();
        const { app, tokens } = makeApp({ enrolled: key });
        expect((await register(app, VICTIM, VICTIM_CIVIC, key)).statusCode).toBe(200);
        expect((tokens.get(VICTIM)?.publicKeyJwk as { x: string }).x).toBe(key.x);
        await app.close();
    });

    it('refuses a stranger\'s key under the victim\'s own Civic-DID when a key is enrolled', async () => {
        const { app, tokens } = makeApp({ enrolled: brainKey() });
        const res = await register(app, VICTIM, VICTIM_CIVIC, brainKey());
        expect(res.statusCode).toBe(403);
        expect(res.json().error).toBe('brain_key_not_enrolled');
        expect(tokens.size).toBe(0);
        await app.close();
    });

    it('with no key on the Civic-DID, registers the key on the approved registration and no other', async () => {
        const key = brainKey();
        const { app, tokens } = makeApp({ enrolled: null, approved: key });
        const stranger = await register(app, VICTIM, VICTIM_CIVIC, brainKey());
        expect(stranger.statusCode).toBe(403);
        expect(stranger.json().error).toBe('brain_key_not_enrolled');
        expect(tokens.size).toBe(0);
        expect((await register(app, VICTIM, VICTIM_CIVIC, key)).statusCode).toBe(200);
        expect((tokens.get(VICTIM)?.publicKeyJwk as { x: string }).x).toBe(key.x);
        await app.close();
    });

    for (const [name, setup] of [
        ['no approved registration', { enrolled: null }],
        ['an unbound approved registration', { enrolled: null, approved: null }],
        ['no database', { enrolled: null, noPool: true }],
    ] as Array<[string, Setup]>) {
        it(`with no key bound anywhere (${name}), nothing is registered`, async () => {
            const { app, tokens } = makeApp(setup);
            const res = await register(app, VICTIM, VICTIM_CIVIC, brainKey());
            expect(res.statusCode).toBe(403);
            expect(res.json().error).toBe('brain_key_not_enrolled');
            expect(tokens.size).toBe(0);
            await app.close();
        });
    }

    it('with no key bound anywhere, a Brain already registered re-registers its own key', async () => {
        const key = brainKey();
        const { app, tokens } = makeApp({ enrolled: null, registered: key });
        expect((await register(app, VICTIM, VICTIM_CIVIC, key)).statusCode).toBe(200);
        expect((tokens.get(VICTIM)?.publicKeyJwk as { x: string }).x).toBe(key.x);
        await app.close();
    });

    it('with no key bound anywhere, a different key does not replace the registered one', async () => {
        const key = brainKey();
        const { app, tokens } = makeApp({ enrolled: null, registered: key });
        const res = await register(app, VICTIM, VICTIM_CIVIC, brainKey());
        expect(res.statusCode).toBe(403);
        expect((tokens.get(VICTIM)?.publicKeyJwk as { x: string }).x).toBe(key.x);
        await app.close();
    });
});
