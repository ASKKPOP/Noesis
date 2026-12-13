/**
 * D-PQC-09 — a Brain's ML-KEM-768 key, on the real code (register-kem and the key directory,
 * the whisper send handler, the P2P signal relay) against an independent model:
 *   P-KEMPQ-03  the KEM key is bound once, only by a fresh request signed by the bound Ed25519 key
 *               (and by the bound ML-DSA-44 key once there is one); never replaced.
 *   P-KEMPQ-04  no downgrade at the relay: to a Brain with a KEM key bound only hybrid blobs pass.
 *   P-KEMPQ-05  a Brain without a KEM key gets classical whispers and offers as before.
 * A stateful run interleaves binding attempts (honest, forged, stale, stranger, without the ML-DSA
 * signature), an ML-DSA binding, revocation, directory reads (by Nous DID and by Civic-DID),
 * whispers of every version and shape, and P2P offers of every shape. FC_SEED repeats a run
 * (printed either way); FC_RUNS sets the cases (default 1000).
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as fc from 'fast-check';
import Fastify, { type FastifyInstance } from 'fastify';
import { registerBrainKemRoutes, kemBoundFor } from '../../src/api/routes/brain-kem.js';
import { registerP2pRoutes } from '../../src/api/routes/p2p.js';
import { sendHandler } from '../../src/api/whisper/send.js';
import { decideKemBind, KEM_BIND_SKEW_S, p2pRelayVerdict, whisperRelayVerdict } from '../../src/api/brain-kem-key.js';
import { P2P_V2_MIN_BYTES, WHISPER_V2_MIN_BYTES } from '../../src/whisper/hybrid.js';
import { AuditChain } from '../../src/audit/chain.js';
import { P2PPeerStore } from '../../src/p2p/p2p-peer-store.js';
import { SdpInboxStore } from '../../src/p2p/sdp-inbox-store.js';
import type { GridServices } from '../../src/api/server.js';
import '../../src/api/preHandlers/types.js';
import { edKey, pqKey, kemKey, kemBindBody, memoryBrainStore, type TestKey } from '../helpers/brain-pq.js';

const SEED = process.env.FC_SEED ? Number(process.env.FC_SEED) : Math.floor(Math.random() * 2 ** 31);
const RUNS = process.env.FC_RUNS ? Number(process.env.FC_RUNS) : 1000;
console.log(`[brain kem properties] seed=${SEED} runs=${RUNS}`);
const opts = { seed: SEED, numRuns: RUNS };

// The whisper routes take DIDs `did:noesis:<name>` (Phase 11) and Brain rows `did:noesis:nous:<name>`
// or a system agent's DID: a system agent's DID is the one both accept, so the recipient is one.
const DID = 'did:noesis:hermes';
const CIVIC = 'did:civic:noesis:kem-prop-civic';
const SENDER = 'did:noesis:kemsender';
const SENDER_CIVIC = 'did:civic:noesis:kem-sender-civic';
const now = () => Math.floor(Date.now() / 1000);
const ED = Array.from({ length: 2 }, () => edKey());
const PQ = Array.from({ length: 2 }, () => pqKey(randomBytes(32)));
const KEM = Array.from({ length: 3 }, () => kemKey(randomBytes(64)));

const civicDidStore = {
    async get(_g: string, civic: string) { return civic === CIVIC ? { civicDid: CIVIC, existenceDid: DID, status: 'active' } : null; },
    async getByExistenceDid(_g: string, did: string) { return did === DID ? { civicDid: CIVIC, existenceDid: DID, status: 'active' } : null; },
} as unknown as import('../../src/civic-registry/civic-did-store.js').CivicDidStore;

let store = memoryBrainStore();
const liveStore = new Proxy({}, { get: (_t, p) => (store as never)[p] }) as never;
const services = {
    audit: new AuditChain(), gridName: 'genesis', currentTick: () => 1, civicDidStore, brainTokenStore: liveStore,
    p2pService: { peerStore: new P2PPeerStore(), sdpInboxStore: new SdpInboxStore(), turnSharedSecret: 's' },
} as unknown as GridServices;

let app: FastifyInstance;
beforeAll(async () => {
    app = Fastify({ logger: false });
    // The caller of the P2P relay and whisper send route is the sender's Brain token
    // (Civic-DID + existence operatorDid, matching tryDid.ts; the bearer gate is not under test here).
    app.addHook('onRequest', async (req) => { req.didContext = { did: SENDER_CIVIC, tier: 'civic_member', operatorDid: SENDER }; });
    await registerBrainKemRoutes(app, services);
    await registerP2pRoutes(app, services);
    app.post('/api/v1/nous/:did/whisper/send', sendHandler({
        whisperRouter: { route: () => true } as never,
        pendingStore: {} as never,
        registry: { isTombstoned: () => false },
        worldClock: { currentTick: () => 1 },
        metricsCounter: {} as never,
        kemBound: (did) => kemBoundFor(services, did),
    }) as never);
    await app.ready();
});
afterAll(async () => { await app.close(); });

const blob = (shape: 'whisper2' | 'p2p2' | 'classical' | 'short2'): string => {
    if (shape === 'whisper2') return Buffer.concat([Buffer.from('NWv2'), randomBytes(WHISPER_V2_MIN_BYTES - 4 + 5)]).toString('base64');
    if (shape === 'p2p2') return Buffer.concat([Buffer.from('NPv2'), randomBytes(P2P_V2_MIN_BYTES - 4 + 300)]).toString('base64');
    if (shape === 'short2') return Buffer.concat([Buffer.from('NWv2'), randomBytes(40)]).toString('base64');
    return Buffer.concat([Buffer.from('xx'), randomBytes(150)]).toString('base64');
};

type Cmd =
    | { k: 'bind'; kem: number; edSigner: number; pq: 'none' | 'good' | 'bad'; skew: number; stranger: boolean }
    | { k: 'bindPq' }
    | { k: 'revoke' }
    | { k: 'dir'; byCivic: boolean }
    | { k: 'whisper'; version: 1 | 2 | 3 | undefined; shape: 'whisper2' | 'classical' | 'short2' }
    | { k: 'p2p'; shape: 'p2p2' | 'classical' | 'whisper2' };

const cmdArb: fc.Arbitrary<Cmd> = fc.oneof(
    { weight: 4, arbitrary: fc.record({ k: fc.constant('bind' as const), kem: fc.nat(2), edSigner: fc.constantFrom(0, 0, 0, 1),
        pq: fc.constantFrom<'none' | 'good' | 'bad'>('none', 'good', 'good', 'bad'),
        skew: fc.constantFrom(0, 0, 0, -KEM_BIND_SKEW_S, KEM_BIND_SKEW_S, KEM_BIND_SKEW_S + 2, -(KEM_BIND_SKEW_S + 2)),
        stranger: fc.constantFrom(false, false, false, true) }) },
    { weight: 1, arbitrary: fc.constant({ k: 'bindPq' as const }) },
    { weight: 1, arbitrary: fc.constant({ k: 'revoke' as const }) },
    { weight: 2, arbitrary: fc.record({ k: fc.constant('dir' as const), byCivic: fc.boolean() }) },
    { weight: 3, arbitrary: fc.record({ k: fc.constant('whisper' as const), version: fc.constantFrom<1 | 2 | 3 | undefined>(1, 2, 2, 3, undefined),
        shape: fc.constantFrom<'whisper2' | 'classical' | 'short2'>('whisper2', 'whisper2', 'classical', 'short2') }) },
    { weight: 3, arbitrary: fc.record({ k: fc.constant('p2p' as const), shape: fc.constantFrom<'p2p2' | 'classical' | 'whisper2'>('p2p2', 'classical', 'whisper2') }) },
);

describe('P-KEMPQ-03/04/05 — binding, the directory and both relays agree with the model at every step', () => {
    it('stateful: bind (honest, forged, stale, stranger, ML-DSA missing or wrong), ML-DSA bind, revoke, directory, whispers, offers', async () => {
        const seen = { bound: 0, same: 0, conflict: 0, hybridRequired: 0, classicalRelayed: 0, hybridRelayed: 0 };
        await fc.assert(fc.asyncProperty(fc.array(cmdArb, { minLength: 1, maxLength: 14 }), async (cmds) => {
            store = memoryBrainStore();
            await store.insert({ brainDid: DID, publicKeyJwk: ED[0]!.jwk, issuedAt: now(), expiresAt: now() + 86400, revoked: false, operatorDid: null });
            let kem: number | null = null; // the model
            let pqBound = false;
            let revoked = false;
            for (const c of cmds) {
                if (c.k === 'bind') {
                    const did = c.stranger ? 'did:noesis:nous:stranger' : DID;
                    const pqSigner: TestKey | null = c.pq === 'none' ? null : c.pq === 'good' ? PQ[0]! : PQ[1]!;
                    // Hold the clock for this one request: a second boundary between `now()` here and the
                    // route's own clock would turn a skew of exactly -300 s into 301 s and flake the model.
                    vi.useFakeTimers({ toFake: ['Date'] });
                    let r;
                    try {
                        const body = kemBindBody(did, ED[c.edSigner]!, KEM[c.kem]!.jwk, now() + c.skew, { pqSigner });
                        r = await app.inject({ method: 'POST', url: '/api/v1/brain/token/register-kem', payload: body });
                    } finally {
                        vi.useRealTimers();
                    }
                    const fresh = Math.abs(c.skew) <= KEM_BIND_SKEW_S;
                    const ok = fresh && !c.stranger && !revoked && c.edSigner === 0 && (!pqBound || c.pq === 'good') && (kem === null || kem === c.kem);
                    expect(r.statusCode === 200, JSON.stringify({ c, kem, pqBound, revoked, got: r.json() })).toBe(ok);
                    if (ok) { if (kem === null) seen.bound++; else seen.same++; }
                    if (ok && kem === null) kem = c.kem;
                    if (!ok && fresh && !c.stranger && !revoked && c.edSigner === 0 && (!pqBound || c.pq === 'good')) {
                        expect(r.json().error).toBe('kem_key_already_bound');
                        seen.conflict++;
                    }
                } else if (c.k === 'bindPq') {
                    const r = store.rows.get(DID)!;
                    if (!r.revoked && !r.pqPublicKeyJwk) { r.pqPublicKeyJwk = { ...PQ[0]!.jwk }; pqBound = true; }
                } else if (c.k === 'revoke') {
                    await store.revoke(DID);
                    revoked = true;
                } else if (c.k === 'dir') {
                    const r = await app.inject({ method: 'GET', url: `/api/v1/brain/keys/${c.byCivic ? CIVIC : DID}` });
                    if (revoked) expect(r.statusCode).toBe(404);
                    else {
                        expect(r.statusCode).toBe(200);
                        expect(r.json()).toEqual({ brain_did: DID, public_key_jwk: ED[0]!.jwk, kem_public_key_jwk: kem === null ? null : KEM[kem]!.jwk });
                    }
                } else if (c.k === 'whisper') {
                    const r = await app.inject({ method: 'POST', url: `/api/v1/nous/${SENDER}/whisper/send`,
                        payload: { to_did: DID, ciphertext_blob_b64: blob(c.shape), ...(c.version === undefined ? {} : { version: c.version }) } });
                    const v = c.version ?? 1;
                    const want = v === 3 || (v === 2 && c.shape !== 'whisper2') ? 'invalid_ciphertext'
                        : kem !== null && v !== 2 ? 'hybrid_required' : null;
                    expect(r.statusCode, JSON.stringify({ c, kem, got: r.json() })).toBe(want === null ? 202 : 400);
                    if (want) expect(r.json().error).toBe(want);
                    if (want === 'hybrid_required') seen.hybridRequired++;
                    if (want === null) { if (v === 2) seen.hybridRelayed++; else seen.classicalRelayed++; }
                } else {
                    const r = await app.inject({ method: 'POST', url: `/api/v1/p2p/signal/${CIVIC}`, payload: { encrypted_blob: blob(c.shape) } });
                    const refused = kem !== null && c.shape !== 'p2p2';
                    expect(r.statusCode, JSON.stringify({ c, kem })).toBe(refused ? 400 : 200);
                    if (refused) { expect(r.json().error).toBe('hybrid_required'); seen.hybridRequired++; }
                    else if (c.shape === 'p2p2') seen.hybridRelayed++; else seen.classicalRelayed++;
                }
                // The stored key is the model's, always (bound once, never replaced).
                expect(store.rows.get(DID)!.kemPublicKeyJwk ?? null).toEqual(kem === null ? null : KEM[kem]!.jwk);
            }
        }), opts);
        // The run exercised every outcome (a model that never binds would pass vacuously).
        console.log('[brain kem properties] outcomes', JSON.stringify(seen));
        for (const [k, n] of Object.entries(seen)) expect(n, k).toBeGreaterThan(0);
    }, 600_000);
});

describe('P-KEMPQ-03 — decideKemBind is exactly the rule', () => {
    it('binds or answers same only when fresh, known, live, the Ed25519 signature good, the ML-DSA one good once bound; never replaces', () => {
        const pubs = ['a', 'b'];
        fc.assert(fc.property(
            fc.option(fc.record({ revoked: fc.boolean(), pq: fc.boolean(), kem: fc.option(fc.constantFrom(...pubs), { nil: null }) }), { nil: null }),
            fc.integer({ min: -1000, max: 1000 }), fc.boolean(), fc.boolean(), fc.constantFrom(...pubs),
            (row, skew, edOk, pqOk, pub) => {
                const v = decideKemBind({
                    rec: row && { revoked: row.revoked, pqPublicKeyJwk: row.pq ? { pub: 'q' } : null, kemPublicKeyJwk: row.kem === null ? null : { pub: row.kem } },
                    nowS: 1_000_000, issuedAt: 1_000_000 + skew, edOk, pqOk, pub,
                });
                const good = Math.abs(skew) <= KEM_BIND_SKEW_S && row !== null && !row.revoked && edOk && (!row.pq || pqOk);
                if (!good) expect(v.kind).toBe('refuse');
                else if (row!.kem === null) expect(v.kind).toBe('bind');
                else expect(v).toEqual(row!.kem === pub ? { kind: 'same' } : { kind: 'refuse', status: 409, error: 'kem_key_already_bound' });
            }), opts);
    });
});

describe('P-KEMPQ-04/05 — the relay rules on generated blobs', () => {
    it('to a bound Brain only the hybrid shape passes; to an unbound one everything well-formed passes', () => {
        fc.assert(fc.property(
            fc.uint8Array({ minLength: 0, maxLength: 1400 }), fc.constantFrom('NWv2', 'NPv2', 'xxxx', ''), fc.constantFrom<unknown>(1, 2, 3, undefined, '2', null),
            fc.boolean(),
            (rest, magic, version, bound) => {
                const b = Buffer.concat([Buffer.from(magic), Buffer.from(rest)]);
                const w = whisperRelayVerdict({ version, blob: b, recipientKemBound: bound });
                const v = version === undefined ? 1 : version;
                const shapeW = magic === 'NWv2' && b.length >= WHISPER_V2_MIN_BYTES;
                const wantW = v !== 1 && v !== 2 ? 'invalid_ciphertext' : v === 2 && !shapeW ? 'invalid_ciphertext' : bound && v !== 2 ? 'hybrid_required' : null;
                expect(w).toEqual(wantW === null ? { ok: true } : { ok: false, error: wantW });
                const p = p2pRelayVerdict({ blob: b, recipientKemBound: bound });
                const shapeP = magic === 'NPv2' && b.length >= P2P_V2_MIN_BYTES;
                expect(p).toEqual(bound && !shapeP ? { ok: false, error: 'hybrid_required' } : { ok: true });
            }), opts);
    });
});

describe('P-KEMPQ-03 — the register-kem request the Python Brain sends checks out on the Grid (hybrid_kem.json)', () => {
    it('each recorded text is the Grid\'s text, and its signatures verify under the keys (with and without ML-DSA)', async () => {
        const here = dirname(fileURLToPath(import.meta.url));
        const fx = JSON.parse(readFileSync(join(here, '../../../brain/parity/fixtures/hybrid_kem.json'), 'utf8')) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
        const { createPrivateKey, createPublicKey } = await import('node:crypto');
        for (const b of fx.binds) {
            const k = fx.keys[b.key];
            const priv = createPrivateKey({ key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), Buffer.from(k.ed_seed, 'hex')]), format: 'der', type: 'pkcs8' });
            const x = createPublicKey(priv).export({ format: 'jwk' }).x as string;
            // The recorded clock is past the skew window, so the route would answer stale: check the
            // parts the route checks — the text it rebuilds, and both signatures over it.
            const body = JSON.parse(b.body) as Record<string, unknown>;
            expect(Object.keys(body)).toEqual(['brain_did', 'kem_public_key_jwk', 'issued_at', 'signature', ...(b.pq_jwk ? ['signature_pq'] : [])]);
            const { verifyDetached } = await import('../../src/crypto/suite.js');
            const message = Buffer.from(b.message, 'utf8');
            expect(verifyDetached('brain', { kty: 'OKP', crv: 'Ed25519', x, alg: 'EdDSA' }, message, JSON.parse(b.body).signature)).toBe(true);
            if (b.pq_jwk) expect(verifyDetached('brain-token', b.pq_jwk, message, JSON.parse(b.body).signature_pq)).toBe(true);
            expect(message.toString('utf8')).toBe(JSON.stringify({ purpose: 'noesis-brain-kem-key-v1', brain_did: b.nous_did, kem_public_key_jwk: k.kem_jwk, issued_at: b.now }));
        }
    });
});
