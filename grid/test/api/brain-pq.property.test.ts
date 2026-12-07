/**
 * D-PQC-06 — a Brain's ML-DSA-44 bearer-token key: P-BRAINPQ-01 (no downgrade) and P-BRAINPQ-02
 * (bound once, both signatures), on the real code (the register-pq route through Fastify, tryDid,
 * api/brain-bearer-key.ts) against an independent model.
 *
 * A stateful run interleaves binding attempts (by the Brain, with a key it does not hold, with a
 * forged Ed25519 signature, stale, for a stranger), bearer tokens (Ed25519, ML-DSA under the bound
 * key or another, expired, without kid), and revocation. Every answer must agree with the model.
 * FC_SEED repeats a run (printed either way); FC_RUNS sets the cases (default 1000).
 */
import { describe, expect, it, beforeAll, afterAll, vi } from 'vitest';
import { randomBytes } from 'node:crypto';
import * as fc from 'fast-check';
import type { FastifyInstance } from 'fastify';
import { buildServer } from '../../src/api/server.js';
import { WorldClock } from '../../src/clock/ticker.js';
import { SpatialMap } from '../../src/space/map.js';
import { LogosEngine } from '../../src/logos/engine.js';
import { AuditChain } from '../../src/audit/chain.js';
import { NousRegistry } from '../../src/registry/registry.js';
import { tryDid } from '../../src/api/preHandlers/tryDid.js';
import { decidePqBind, PQ_BIND_SKEW_S } from '../../src/api/brain-bearer-key.js';
import { edKey, pqKey, brainJwt, pqBindBody, memoryBrainStore, type TestKey } from '../helpers/brain-pq.js';

const SEED = process.env.FC_SEED ? Number(process.env.FC_SEED) : Math.floor(Math.random() * 2 ** 31);
const RUNS = process.env.FC_RUNS ? Number(process.env.FC_RUNS) : 1000;
console.log(`[brain pq properties] seed=${SEED} runs=${RUNS}`);
const opts = { seed: SEED, numRuns: RUNS };

const DID = 'did:noesis:nous:pq-prop';
const CIVIC = 'did:civic:noesis:pq-prop-civic';
const now = () => Math.floor(Date.now() / 1000);
// A small pool of keys (ML-DSA keygen is not free): the Brain's own, and others.
const ED = Array.from({ length: 3 }, () => edKey());
const PQ = Array.from({ length: 3 }, () => pqKey(randomBytes(32)));

const civicStore = {
    async getByExistenceDid(_g: string, did: string) {
        return did === DID ? { gridName: 'genesis', civicDid: CIVIC, existenceDid: DID, credentialJson: {}, status: 'active', issuedAtTick: 1 } : null;
    },
} as unknown as import('../../src/civic-registry/civic-did-store.js').CivicDidStore;

type Cmd =
    | { k: 'bind'; pq: number; edSigner: number; pqSigner: number; skew: number; stranger: boolean }
    | { k: 'token'; suite: 'ed' | 'pq'; key: number; expired: boolean; noKid: boolean }
    | { k: 'revoke' };

const cmdArb: fc.Arbitrary<Cmd> = fc.oneof(
    fc.record({ k: fc.constant('bind' as const), pq: fc.nat(2), edSigner: fc.constantFrom(0, 0, 0, 1), pqSigner: fc.constantFrom(-1, -1, -1, 0, 1, 2),
        skew: fc.constantFrom(0, 0, 0, -PQ_BIND_SKEW_S, PQ_BIND_SKEW_S, PQ_BIND_SKEW_S + 2, -(PQ_BIND_SKEW_S + 2)), stranger: fc.constantFrom(false, false, false, true) }),
    fc.record({ k: fc.constant('token' as const), suite: fc.constantFrom<'ed' | 'pq'>('ed', 'pq'), key: fc.constantFrom(0, 0, 1, 2), expired: fc.constantFrom(false, false, true), noKid: fc.constantFrom(false, false, true) }),
    fc.record({ k: fc.constant('token' as const), suite: fc.constantFrom<'ed' | 'pq'>('ed', 'pq'), key: fc.constant(0), expired: fc.constant(false), noKid: fc.constant(false) }),
    fc.constant({ k: 'revoke' as const }),
);

let app: FastifyInstance;
let store = memoryBrainStore();
let ip = 0;
beforeAll(async () => {
    app = buildServer({
        clock: new WorldClock({ tickRateMs: 100_000 }), space: new SpatialMap(), logos: new LogosEngine(),
        audit: new AuditChain(), gridName: 'genesis', registry: new NousRegistry(),
        brainTokenStore: new Proxy({}, { get: (_t, p) => (store as never)[p] }) as never,
    });
    await app.ready();
});
afterAll(async () => { await app.close(); });

describe('P-BRAINPQ-01 / P-BRAINPQ-02 — binding and bearer tokens agree with the model at every step', () => {
    it('stateful: bind (honest, forged, stale, stranger), tokens of every kind, revoke', async () => {
        await fc.assert(fc.asyncProperty(fc.array(cmdArb, { minLength: 1, maxLength: 12 }), async (cmds) => {
            store = memoryBrainStore();
            await store.insert({ brainDid: DID, publicKeyJwk: ED[0]!.jwk, issuedAt: now(), expiresAt: now() + 86400, revoked: false, operatorDid: null });
            let bound: number | null = null; // the model: which PQ key is bound
            let revoked = false;
            for (const c of cmds) {
                if (c.k === 'bind') {
                    const did = c.stranger ? 'did:noesis:nous:stranger' : DID;
                    // Hold the clock for this one request (as brain-kem.property.test.ts does): a second boundary
                    // between `now()` here and the route's own clock would turn a skew of exactly -300 s into
                    // 301 s and flake the model.
                    vi.useFakeTimers({ toFake: ['Date'] });
                    let r;
                    try {
                        const body = pqBindBody(did, ED[0]!, PQ[c.pq]!, now() + c.skew,
                            { edSigner: ED[c.edSigner]!, ...(c.pqSigner >= 0 ? { pqSigner: PQ[c.pqSigner]! } : {}) });
                        // One address per request: the server's per-address rate limit is not what is under test.
                        r = await app.inject({ method: 'POST', url: '/api/v1/brain/token/register-pq', payload: body, remoteAddress: `10.${(++ip >> 16) & 255}.${(ip >> 8) & 255}.${ip & 255}` });
                    } finally {
                        vi.useRealTimers();
                    }
                    const fresh = Math.abs(c.skew) <= PQ_BIND_SKEW_S;
                    const pqOk = c.pqSigner < 0 || c.pqSigner === c.pq;
                    const ok = fresh && !c.stranger && !revoked && c.edSigner === 0 && pqOk && (bound === null || bound === c.pq);
                    expect(r.statusCode === 200).toBe(ok);
                    if (ok && bound === null) bound = c.pq;
                    expect(store.rows.get(DID)!.pqPublicKeyJwk ?? null).toEqual(bound === null ? null : PQ[bound]!.jwk);
                } else if (c.k === 'token') {
                    const key: TestKey = c.suite === 'ed' ? ED[c.key]! : PQ[c.key]!;
                    const t = await brainJwt(key, { iss: DID, sub: CIVIC, iat: now(), exp: now() + (c.expired ? -10 : 3600), scope: 'brain_wire' },
                        c.noKid ? { kid: null } : {});
                    const got = await tryDid({ headers: { authorization: `Bearer ${t}` }, cookies: {} } as never,
                        { brainTokenStore: store, civicDidStore: civicStore, gridName: 'genesis' });
                    // The model: the bound ML-DSA key if any, else the Ed25519 key; a token without kid
                    // is accepted only under the one key the Brain has for tokens (P-SUITE-01).
                    const holder = bound === null ? (c.suite === 'ed' && c.key === 0) : (c.suite === 'pq' && c.key === bound);
                    expect(got?.did ?? null).toBe(!revoked && !c.expired && holder ? CIVIC : null);
                } else {
                    await store.revoke(DID);
                    revoked = true;
                }
            }
        }), opts);
    }, 600_000);
});

describe('P-BRAINPQ-02 — decidePqBind is exactly the rule', () => {
    it('binds or answers same only when fresh, known, live, both signatures good; never replaces', () => {
        const pubs = ['a', 'b'];
        fc.assert(fc.property(
            fc.option(fc.record({ revoked: fc.boolean(), pq: fc.option(fc.constantFrom(...pubs), { nil: null }) }), { nil: null }),
            fc.integer({ min: -1000, max: 1000 }), fc.boolean(), fc.boolean(), fc.constantFrom(...pubs),
            (row, skew, edOk, pqOk, pub) => {
                const v = decidePqBind({
                    rec: row && { revoked: row.revoked, pqPublicKeyJwk: row.pq === null ? null : { pub: row.pq } },
                    nowS: 1_000_000, issuedAt: 1_000_000 + skew, edOk, pqOk, pub, kid: `kid-${pub}`,
                });
                const good = Math.abs(skew) <= PQ_BIND_SKEW_S && row !== null && !row.revoked && edOk && pqOk;
                if (!good) expect(v.kind).toBe('refuse');
                else if (row!.pq === null) expect(v.kind).toBe('bind');
                else expect(v.kind).toBe(row!.pq === pub ? 'same' : 'refuse');
            }), opts);
    });
});
