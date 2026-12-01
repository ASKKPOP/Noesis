/**
 * P-BRAINKEY-01…03 (verification/PROPERTIES.md) on the real code: `decideBrainRegistration` and
 * POST /api/v1/brain/token/register through `buildServer`, with in-memory stores for the Civic-DID
 * registry, the approved registrations and the Brain tokens.
 *
 * The stateful test replays the actions of verification/tla/BrainKey.tla — Issue (enrol a key on a
 * Civic-DID), Approve (bind a key on a registration), Register — in generated order, with any
 * holder's key, for any Nous, under any Civic-DID, and checks after every step that the tokens are
 * exactly what the rule predicts and that a token, once set, never changes.
 *
 * Generated inputs, seed printed (FC_SEED / PBT_SEED; PBT_RUNS). Correctness-critical: 10,000 runs.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { generateKeyPairSync, sign as cryptoSign, type KeyObject } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { Pool } from 'mysql2/promise';
import { buildServer } from '../../src/api/server.js';
import { decideBrainRegistration } from '../../src/api/routes/brain-token.js';
import { WorldClock } from '../../src/clock/ticker.js';
import { SpatialMap } from '../../src/space/map.js';
import { LogosEngine } from '../../src/logos/engine.js';
import { AuditChain } from '../../src/audit/chain.js';
import { NousRegistry } from '../../src/registry/registry.js';

const SEED_ENV = process.env.FC_SEED ?? process.env.PBT_SEED;
const SEED = SEED_ENV !== undefined ? Number(SEED_ENV) : Date.now() % 2147483647;
const RUNS = Number(process.env.PBT_RUNS ?? 10000);
console.log(`[brain key binding] seed=${SEED} runs=${RUNS}`);

describe('P-BRAINKEY-01 / P-BRAINKEY-02 decideBrainRegistration', () => {
    it('goes on exactly when the Civic-DID is the Nous\'s own and the key is the first one bound', () => {
        const did = fc.oneof(fc.constantFrom('did:noesis:nous:a', 'did:noesis:nous:b', 'did:noesis:human:email:1', 'did:noesis:nous:A', ''), fc.string());
        const x = fc.oneof(fc.constantFrom('k1', 'k2', 'k3', 'K1', ' k1', ''), fc.string({ unit: 'grapheme' }));
        const bound = fc.oneof(fc.constant(null), fc.constantFrom('k1', 'k2', 'k3'), fc.string({ minLength: 1 }));
        const keyX = fc.oneof(x, fc.constant(null), fc.constant(undefined), fc.anything());
        fc.assert(fc.property(did, did, keyX, bound, bound, bound, (brainDid, civicExistenceDid, k, enrolledX, approvedX, registeredX) => {
            const r = decideBrainRegistration({ brainDid, civicExistenceDid, keyX: k, enrolledX, approvedX, registeredX });
            const first = enrolledX !== null ? enrolledX : approvedX !== null ? approvedX : registeredX;
            if (civicExistenceDid !== brainDid) expect(r).toBe('not_your_civic_did');               // P-BRAINKEY-01
            else if (first === null || typeof k !== 'string' || k !== first) expect(r).toBe('brain_key_not_enrolled'); // P-BRAINKEY-02
            else expect(r).toBeNull();
        }), { seed: SEED, numRuns: RUNS });
    });
});

// ── Stateful: the TLA+ actions against the real route ───────────────────────

interface Key { privateKey: KeyObject; x: string; jwk: { kty: string; crv: string; x: string; alg: string } }
function brainKey(): Key {
    const { privateKey, publicKey } = generateKeyPairSync('ed25519');
    const x = (publicKey.export({ format: 'jwk' }) as { x: string }).x;
    return { privateKey, x, jwk: { kty: 'OKP', crv: 'Ed25519', x, alg: 'EdDSA' } };
}

const NOUS = ['did:noesis:nous:alpha', 'did:noesis:nous:beta', 'did:noesis:nous:gamma'];
const HUMAN = 'did:noesis:human:email:mallory';
// Holders of a Civic-DID: the three Nous and a person. civicOf(i) is holder i's Civic-DID.
const HOLDERS = [...NOUS, HUMAN];
const civicOf = (i: number): string => (i < NOUS.length ? `did:civic:noesis:n${i}` : 'did:civic:noesis:human:m1');
// Four keys: one each Nous would call its own, and a stranger's.
const KEYS = [brainKey(), brainKey(), brainKey(), brainKey()];

const nousIx = fc.nat({ max: NOUS.length - 1 });
const keyIx = fc.nat({ max: KEYS.length - 1 });
const maybeKey = fc.option(keyIx, { freq: 3 });

const action = fc.oneof(
    { weight: 2, arbitrary: fc.record({ t: fc.constant('issue' as const), d: nousIx, key: maybeKey }) },
    { weight: 2, arbitrary: fc.record({ t: fc.constant('approve' as const), d: nousIx, key: fc.option(maybeKey, { freq: 4 }) }) },
    { weight: 1, arbitrary: fc.record({ t: fc.constant('revokeCivic' as const), d: nousIx }) },
    {
        weight: 8,
        arbitrary: fc.record({
            t: fc.constant('register' as const),
            d: nousIx,
            // Mostly the Nous's own Civic-DID, so sequences reach real registrations; the rest
            // name another holder's (a person's included) or one that does not exist.
            civic: fc.oneof({ weight: 3, arbitrary: fc.constant('own' as const) }, { weight: 2, arbitrary: fc.nat({ max: HOLDERS.length }) }),
            // Mostly the key bound to the Nous at that moment, if any; the rest any key.
            key: fc.oneof({ weight: 3, arbitrary: fc.constant('bound' as const) }, { weight: 2, arbitrary: keyIx }),
            // About one request in ten carries a corrupted signature.
            badSig: fc.integer({ min: 0, max: 9 }).map((n) => n === 0),
        }),
    },
);

describe('P-BRAINKEY-01…03 Brain-token registration, as a sequence', () => {
    let app: FastifyInstance;
    // The Grid's state for one run (reset per run; the stores below read it through closures).
    let civic: Map<string, { existenceDid: string; key: number | null; active: boolean }>;
    let approved: Map<string, number | null>; // absent = no approved registration, null = unbound
    let tokens: Map<string, { brainDid: string; publicKeyJwk: { x: string } }>;

    const savedLimit = process.env.GRID_IP_RATE_LIMIT_MAX;
    beforeAll(async () => {
        // Every request here comes from one loopback address; the per-IP limiter is not under test.
        process.env.GRID_IP_RATE_LIMIT_MAX = '2000000000';
        const civicDidStore = {
            async get(_g: string, civicDid: string) {
                const r = civic.get(civicDid);
                if (!r) return null;
                return {
                    gridName: 'genesis', civicDid, existenceDid: r.existenceDid, credentialJson: {}, issuedAtTick: 1,
                    status: r.active ? 'active' : 'revoked', existencePublicKeyJwk: r.key === null ? null : KEYS[r.key].jwk,
                };
            },
            async getByExistenceDid() { return null; },
        };
        const brainTokenStore = {
            async insert(r: { brainDid: string; publicKeyJwk: { x: string } }) { if (!tokens.has(r.brainDid)) tokens.set(r.brainDid, r); },
            async getByDid(did: string) { const t = tokens.get(did); return t ? { ...t, revoked: false } : null; },
            async isRevoked() { return false; },
        };
        const pool = {
            query: async (sql: string, params: unknown[] = []) => {
                if (/COUNT\(\*\) AS cnt FROM brain_tokens/.test(sql)) return [[{ cnt: 0 }], {}];
                if (/SELECT brain_key_x FROM nous_registrations/.test(sql)) {
                    const did = params[1] as string;
                    if (!approved.has(did)) return [[], {}];
                    const k = approved.get(did);
                    return [[{ brain_key_x: k === null || k === undefined ? null : KEYS[k].x }], {}];
                }
                return [[], {}];
            },
        } as unknown as Pool;
        app = buildServer({
            clock: new WorldClock({ tickRateMs: 100_000 }), space: new SpatialMap(), logos: new LogosEngine(),
            audit: new AuditChain(), gridName: 'genesis', registry: new NousRegistry(), pool,
            civicDidStore: civicDidStore as never, brainTokenStore: brainTokenStore as never,
        });
        await app.ready();
    });
    afterAll(async () => {
        if (savedLimit === undefined) delete process.env.GRID_IP_RATE_LIMIT_MAX; else process.env.GRID_IP_RATE_LIMIT_MAX = savedLimit;
        await app.close();
    });

    it('the tokens always equal what the rule predicts, and a token never changes', async () => {
        await fc.assert(fc.asyncProperty(fc.array(action, { minLength: 1, maxLength: 16 }), fc.array(fc.option(keyIx, { freq: 2 }), { minLength: 3, maxLength: 3 }), async (actions, seeded) => {
            // A person's Civic-DID always exists and carries no key (self-service).
            civic = new Map([[civicOf(NOUS.length), { existenceDid: HUMAN, key: null, active: true }]]);
            approved = new Map();
            // A Grid may start with Brains already registered.
            tokens = new Map();
            seeded.forEach((k, i) => { if (k !== null) tokens.set(NOUS[i], { brainDid: NOUS[i], publicKeyJwk: { x: KEYS[k].x } }); });
            const model = new Map<string, string>([...tokens].map(([d, t]) => [d, t.publicKeyJwk.x]));

            for (const a of actions) {
                const d = NOUS[a.d];
                if (a.t === 'issue') { civic.set(civicOf(a.d), { existenceDid: d, key: a.key, active: true }); continue; }
                if (a.t === 'approve') { if (a.key === null) approved.delete(d); else approved.set(d, a.key); continue; }
                if (a.t === 'revokeCivic') { const r = civic.get(civicOf(a.d)); if (r) r.active = false; continue; }

                // What binds a key to d right now.
                const own = civic.get(civicOf(a.d));
                const enrolledX = own && own.key !== null ? KEYS[own.key].x : null;
                const ap = approved.get(d);
                const approvedX = ap !== undefined && ap !== null ? KEYS[ap].x : null;
                const registeredX = model.get(d) ?? null;
                const boundX = enrolledX ?? approvedX ?? registeredX;

                const civicIx = a.civic === 'own' ? a.d : a.civic;
                const civicDid = civicIx < HOLDERS.length ? civicOf(civicIx) : 'did:civic:noesis:nobody';
                const presented = civic.get(civicDid);
                const key = a.key === 'bound' ? (KEYS.find((k) => k.x === boundX) ?? KEYS[3]) : KEYS[a.key];

                const body = { brain_did: d, civic_did: civicDid, public_key_jwk: key.jwk, issued_at: 1, expires_at: 2 };
                let signature = cryptoSign(null, Buffer.from(JSON.stringify(body), 'utf8'), key.privateKey).toString('base64url');
                if (a.badSig) signature = (signature[0] === 'A' ? 'B' : 'A') + signature.slice(1);
                const before = new Map(model);
                const res = await app.inject({ method: 'POST', url: '/api/v1/brain/token/register', payload: { ...body, signature } });

                const ok = presented !== undefined && presented.active
                    && presented.existenceDid === d            // P-BRAINKEY-01
                    && boundX !== null && key.x === boundX     // P-BRAINKEY-02
                    && !a.badSig;
                expect(res.statusCode === 200).toBe(ok);
                if (ok && !model.has(d)) model.set(d, key.x);

                // After every registration request: the tokens are exactly the model.
                expect([...tokens.keys()].sort()).toEqual([...model.keys()].sort());
                for (const [did, x] of model) expect(tokens.get(did)?.publicKeyJwk.x).toBe(x);
                // P-BRAINKEY-03: a token that existed is unchanged, and no other Nous's token moved.
                for (const [did, x] of before) expect(model.get(did)).toBe(x);
                for (const other of NOUS) if (other !== d) expect(model.get(other)).toBe(before.get(other));
            }
        }), { seed: SEED, numRuns: RUNS });
    }, 900_000);
});
