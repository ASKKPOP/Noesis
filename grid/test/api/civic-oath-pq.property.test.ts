/**
 * D-PQC-07 — the Brain key code and the hybrid civic oath, on the real code (the Portal filing
 * parser, POST /api/v1/registry/civic-did/request, POST /api/v1/brain/token/register, tryDid and
 * register-pq through Fastify) against an independent model:
 *
 *   P-OATHPQ-01  a key code is an Ed25519 `x`, or `x` + '.' + an ML-DSA thumbprint; nothing else files.
 *   P-OATHPQ-02  an approval filed with a thumbprint issues only on the hybrid oath of that very
 *                ML-DSA key (both signatures valid), never on the Ed25519 oath alone; hybrid parts
 *                that are sent must verify; the rest of issuance is as before.
 *   P-OATHPQ-03  a Civic-DID issued on the hybrid oath gives the Brain's token row that ML-DSA key
 *                from its first insert: Ed25519 bearer tokens are refused, its ML-DSA ones accepted,
 *                and register-pq answers 200 for the same key and 409 for another.
 *
 * FC_SEED repeats a run (printed either way); FC_RUNS sets the cases (default 1000).
 */
import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import { randomBytes, sign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import * as fc from 'fast-check';
import { CompactSign, exportJWK, generateKeyPair } from 'jose';
import type { FastifyInstance } from 'fastify';
import type { Pool } from 'mysql2/promise';
import { buildServer } from '../../src/api/server.js';
import { WorldClock } from '../../src/clock/ticker.js';
import { SpatialMap } from '../../src/space/map.js';
import { LogosEngine } from '../../src/logos/engine.js';
import { AuditChain } from '../../src/audit/chain.js';
import { NousRegistry } from '../../src/registry/registry.js';
import { tryDid } from '../../src/api/preHandlers/tryDid.js';
import { kidOf } from '../../src/crypto/suite.js';
import { parseBrainKeyCode, decideCivicOath } from '../../src/api/civic-oath-pq.js';
import type { CivicDidRecord } from '../../src/civic-registry/index.js';
import { edKey, pqKey, brainJwt, pqBindBody, memoryBrainStore } from '../helpers/brain-pq.js';

const SEED = process.env.FC_SEED ? Number(process.env.FC_SEED) : Math.floor(Math.random() * 2 ** 31);
const RUNS = process.env.FC_RUNS ? Number(process.env.FC_RUNS) : 1000;
console.log(`[civic oath pq properties] seed=${SEED} runs=${RUNS}`);
const opts = { seed: SEED, numRuns: RUNS };

const NOUS = 'did:noesis:nous:oath-prop';
const SPONSOR = 'did:noesis:human:email:op';
const OATH = 'I pledge to uphold the Genesis Grid civic charter.';
const now = () => Math.floor(Date.now() / 1000);
// Key 0 is the Brain's own; key 1 is someone else's.
const ED = [edKey(), edKey()];
const PQ = [pqKey(randomBytes(32)), pqKey(randomBytes(32))];
let KID: string[] = [];
let ES: { priv: CryptoKey; jwk: Record<string, unknown> };

type Approval = 'none' | 'unbound' | { x: 0 | 1; kid: 0 | 1 | null };
interface Hybrid { pq: 0 | 1; edSigner: 'same' | 'other'; pqSigner: 'same' | 'other'; otherDid: boolean; extra: boolean; missingSig: boolean }
interface Case { approval: Approval; reqKey: 0 | 1 | 'es'; hybrid: Hybrid | null }

const caseArb: fc.Arbitrary<Case> = fc.record({
    approval: fc.oneof(
        fc.constantFrom<Approval>('none', 'unbound'),
        fc.record({ x: fc.constantFrom<0 | 1>(0, 0, 0, 1), kid: fc.constantFrom<0 | 1 | null>(0, 0, 0, 1, null, null) }),
        fc.record({ x: fc.constant<0>(0), kid: fc.constant<0>(0) }),
    ),
    reqKey: fc.constantFrom<0 | 1 | 'es'>(0, 0, 0, 0, 1, 'es'),
    hybrid: fc.option(fc.record({
        pq: fc.constantFrom<0 | 1>(0, 0, 0, 1),
        edSigner: fc.constantFrom<'same' | 'other'>('same', 'same', 'same', 'other'),
        pqSigner: fc.constantFrom<'same' | 'other'>('same', 'same', 'same', 'other'),
        otherDid: fc.constantFrom(false, false, false, false, true),
        extra: fc.constantFrom(false, false, false, false, false, true),
        missingSig: fc.constantFrom(false, false, false, false, false, true),
    }), { nil: null, freq: 3 }),
});

/** The model of issuance, written from the decision's prose, not from its code. */
function model(c: Case): { status: number; error?: string; pq: 0 | 1 | null } {
    const h = c.hybrid;
    if (h && (h.extra || h.missingSig)) return { status: 400, error: 'invalid_hybrid_oath', pq: null };
    if (c.approval === 'none') return { status: 403, error: 'portal_approval_required', pq: null };
    if (c.approval !== 'unbound' && (c.reqKey === 'es' || c.reqKey !== c.approval.x)) return { status: 403, error: 'brain_key_not_enrolled', pq: null };
    if (h) {
        const edOk = c.reqKey !== 'es' && h.edSigner === 'same' && !h.otherDid;
        const pqOk = h.pqSigner === 'same' && !h.otherDid;
        if (!edOk) return { status: 401, error: 'invalid_oath_signature', pq: null };
        if (!pqOk) return { status: 401, error: 'invalid_oath_signature_pq', pq: null };
    }
    const filed = c.approval === 'unbound' ? null : c.approval.kid;
    if (filed !== null && !h) return { status: 403, error: 'brain_pq_key_required', pq: null };
    if (filed !== null && h!.pq !== filed) return { status: 403, error: 'brain_pq_key_not_enrolled', pq: null };
    return { status: 201, pq: h ? h.pq : null };
}

// ── The world the routes see ──────────────────────────────────────────────────
const w: { approval: Approval; records: Map<string, CivicDidRecord>; filed?: { x: string; kid: string | null } } = { approval: 'none', records: new Map() };
let store = memoryBrainStore();
const civicDidStore = {
    async insert(r: CivicDidRecord) { if ([...w.records.values()].some((x) => x.existenceDid === r.existenceDid)) throw Object.assign(new Error('dup'), { code: 'ER_DUP_ENTRY' }); w.records.set(r.civicDid, r); },
    async get(_g: string, civicDid: string) { return w.records.get(civicDid) ?? null; },
    async getByExistenceDid(_g: string, did: string) { return [...w.records.values()].find((r) => r.existenceDid === did) ?? null; },
};
const query = async (sql: string) => {
    if (/UPDATE brain_tokens SET operator_did/.test(sql)) return [{ affectedRows: 1 }, {}];
    if (/COUNT\(\*\) AS cnt FROM brain_tokens/.test(sql)) return [[{ cnt: 0 }], {}];
    if (/SELECT brain_did FROM brain_tokens/.test(sql)) return [[], {}];
    if (/SELECT operator_did FROM brain_tokens/.test(sql)) return [[{ operator_did: null }], {}];
    if (/FROM nous_registrations/.test(sql) && /status\s*=\s*'approved'/.test(sql)) {
        if (w.filed) return [[{ brain_key_x: w.filed.x, brain_pq_kid: w.filed.kid, registrant_did: SPONSOR }], {}];
        const a = w.approval;
        if (a === 'none') return [[], {}];
        if (a === 'unbound') return [[{ brain_key_x: null, brain_pq_kid: null }], {}];
        return [[{ brain_key_x: ED[a.x]!.jwk.x, brain_pq_kid: a.kid === null ? null : KID[a.kid], registrant_did: SPONSOR }], {}];
    }
    return [[], {}];
};
const conn = {
    query,
    beginTransaction: async () => {},
    commit: async () => {},
    rollback: async () => {},
    release: () => {},
};
const pool = {
    query,
    getConnection: async () => conn,
} as unknown as Pool;

let app: FastifyInstance;
let ip = 0;
const addr = () => `10.${(++ip >> 16) & 255}.${(ip >> 8) & 255}.${ip & 255}`;

beforeAll(async () => {
    KID = await Promise.all(PQ.map((k) => kidOf(k.jwk)));
    const es = await generateKeyPair('ES256');
    ES = { priv: es.privateKey as CryptoKey, jwk: await exportJWK(es.publicKey) as Record<string, unknown> };
    app = buildServer({
        clock: new WorldClock({ tickRateMs: 100_000 }), space: new SpatialMap(), logos: new LogosEngine(),
        audit: new AuditChain(), gridName: 'genesis', registry: new NousRegistry(), pool,
        civicDidStore: civicDidStore as never,
        brainTokenStore: new Proxy({}, { get: (_t, p) => (store as never)[p] }) as never,
    });
    await app.ready();
});
afterAll(async () => { await app.close(); });

/** The request as a Brain builds it — the hybrid text written out here, independently of the Grid's. */
async function request(c: Case): Promise<Record<string, unknown>> {
    const edReq = c.reqKey === 'es' ? null : ED[c.reqKey]!;
    const v1 = edReq
        ? await new CompactSign(new TextEncoder().encode(OATH)).setProtectedHeader({ alg: 'EdDSA' }).sign(edReq.priv)
        : await new CompactSign(new TextEncoder().encode(OATH)).setProtectedHeader({ alg: 'ES256' }).sign(ES.priv);
    const body: Record<string, unknown> = {
        existence_did: NOUS, civic_oath: OATH, existence_public_key_jwk: edReq ? edReq.jwk : ES.jwk, existence_key_signature: v1,
    };
    const h = c.hybrid;
    if (h) {
        const pq = PQ[h.pq]!;
        const text = `{"purpose":"noesis-civic-oath-v2","existence_did":${JSON.stringify(h.otherDid ? 'did:noesis:nous:someone-else' : NOUS)},` +
            `"civic_oath":${JSON.stringify(OATH)},"pq_public_key_jwk":{"kty":"AKP","alg":"ML-DSA-44","pub":${JSON.stringify(pq.jwk.pub)}}}`;
        const edSigner = h.edSigner === 'same' ? (edReq ?? ED[0]!) : ED[c.reqKey === 1 ? 0 : 1]!;
        const pqSigner = h.pqSigner === 'same' ? pq : PQ[1 - h.pq]!;
        body.pq_public_key_jwk = h.extra ? { ...pq.jwk, crv: 'x' } : pq.jwk;
        body.oath_signature = sign(null, Buffer.from(text), edSigner.priv).toString('base64url');
        if (!h.missingSig) body.oath_signature_pq = sign(null, Buffer.from(text), pqSigner.priv).toString('base64url');
    }
    return body;
}

describe('P-OATHPQ-02 / P-OATHPQ-03 — issuance, the token row and its tokens agree with the model', () => {
    it('approvals × requests × hybrid oaths (honest, forged, other key, other Nous, malformed)', async () => {
        await fc.assert(fc.asyncProperty(caseArb, async (c) => {
            w.approval = c.approval; w.records = new Map(); store = memoryBrainStore();
            const want = model(c);
            const r = await app.inject({ method: 'POST', url: '/api/v1/registry/civic-did/request', payload: await request(c), remoteAddress: addr() });
            expect({ status: r.statusCode, error: r.statusCode === 201 ? undefined : r.json().error }).toEqual({ status: want.status, error: want.error });
            if (r.statusCode !== 201) { expect(w.records.size).toBe(0); return; }
            const civic = r.json().civic_did as string;
            const rec = w.records.get(civic)!;
            expect(rec.existencePqPublicKeyJwk ?? null).toEqual(want.pq === null ? null : PQ[want.pq]!.jwk);
            if (c.reqKey === 'es') return; // an ES256 caller registers no Brain token

            // P-OATHPQ-03: the token row starts with the issued ML-DSA key.
            const ed = ED[c.reqKey]!;
            const reg = { brain_did: NOUS, civic_did: civic, public_key_jwk: ed.jwk, issued_at: now(), expires_at: now() + 86_400 };
            const sig = sign(null, Buffer.from(JSON.stringify(reg), 'utf8'), ed.priv).toString('base64url');
            const t = await app.inject({ method: 'POST', url: '/api/v1/brain/token/register', payload: { ...reg, signature: sig }, remoteAddress: addr() });
            expect(t.statusCode).toBe(200);
            expect(store.rows.get(NOUS)!.pqPublicKeyJwk ?? null).toEqual(want.pq === null ? null : PQ[want.pq]!.jwk);

            const claims = { iss: NOUS, sub: civic, iat: now(), exp: now() + 3600, scope: 'brain_wire' };
            const asDid = async (tok: string) => (await tryDid({ headers: { authorization: `Bearer ${tok}` }, cookies: {} } as never,
                { brainTokenStore: store, civicDidStore: civicDidStore as never, gridName: 'genesis' }))?.did ?? null;
            expect(await asDid(await brainJwt(ed, claims))).toBe(want.pq === null ? civic : null);
            for (const i of [0, 1] as const) {
                expect(await asDid(await brainJwt(PQ[i]!, claims))).toBe(want.pq === i ? civic : null);
            }
            if (want.pq !== null) {
                for (const i of [0, 1] as const) {
                    const b = await app.inject({ method: 'POST', url: '/api/v1/brain/token/register-pq', payload: pqBindBody(NOUS, ed, PQ[i]!, now()), remoteAddress: addr() });
                    expect(b.statusCode).toBe(i === want.pq ? 200 : 409);
                }
            }
        }), opts);
    }, 600_000);
});

describe('P-OATHPQ-02 — decideCivicOath is exactly the rule', () => {
    it('over every approval, key and hybrid outcome', () => {
        const keys = ['a', 'b'];
        fc.assert(fc.property(
            fc.boolean(),
            fc.option(fc.record({ x: fc.option(fc.constantFrom(...keys), { nil: null }), pqKid: fc.option(fc.constantFrom(...keys), { nil: null }) }), { nil: undefined }),
            fc.option(fc.constantFrom(...keys), { nil: null }),
            fc.option(fc.record({ pqKid: fc.constantFrom(...keys), edOk: fc.boolean(), pqOk: fc.boolean() }), { nil: null }),
            (gated, approval, x, hybrid) => {
                const v = decideCivicOath({ gated, approval, x, hybrid });
                const keyOk = !gated || (approval !== undefined && (approval.x === null || approval.x === x));
                const hybridOk = hybrid === null || (hybrid.edOk && hybrid.pqOk);
                const filed = gated ? approval?.pqKid ?? null : null;
                const pqOk = filed === null || (hybrid !== null && hybrid.pqKid === filed);
                if (keyOk && hybridOk && pqOk) expect(v).toEqual({ kind: 'issue', pq: hybrid !== null });
                else expect(v.kind).toBe('refuse');
                // No downgrade: a filed thumbprint is never redeemed without the hybrid oath.
                if (filed !== null && v.kind === 'issue') expect(v.pq).toBe(true);
            }), opts);
    });
});

describe('P-OATHPQ-01 — the key code', () => {
    const ALPHA = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
    const part = fc.string({ unit: fc.constantFrom(...ALPHA), minLength: 43, maxLength: 43 });
    it('parses exactly x or x.kid, and returns the two parts', () => {
        fc.assert(fc.property(part, fc.option(part, { nil: null }), (x, kid) => {
            expect(parseBrainKeyCode(kid === null ? x : `${x}.${kid}`)).toEqual({ x, pqKid: kid });
        }), opts);
    });
    it('refuses every other string', () => {
        const near = fc.oneof(
            fc.string({ maxLength: 120 }),
            fc.tuple(part, part).map(([a, b]) => `${a}.${b}`).chain((s) => fc.oneof(
                fc.constant(` ${s}`), fc.constant(`${s} `), fc.constant(`${s}.`), fc.constant(s.slice(1)), fc.constant(`${s}A`),
                fc.constant(s.replace('.', ':')), fc.constant(`${s.slice(0, 44)}.${s.slice(44)}`), fc.constant(s.replace(/^./, '+')),
            )),
            part.map((x) => x.slice(0, 42)), part.map((x) => `${x}=`),
        );
        fc.assert(fc.property(near, (s) => {
            const ok = /^[A-Za-z0-9_-]{43}(\.[A-Za-z0-9_-]{43})?$/.test(s);
            expect(parseBrainKeyCode(s) !== null).toBe(ok);
        }), opts);
        for (const v of [undefined, null, 42, {}, ['x']]) expect(parseBrainKeyCode(v)).toBeNull();
    });
    it('the thumbprint half is the kid the Grid computes for that key', async () => {
        for (const k of PQ) expect(parseBrainKeyCode(`${ED[0]!.jwk.x}.${await kidOf(k.jwk)}`)?.pqKid).toBe(await kidOf(k.jwk));
    });
});

describe('P-OATHPQ-01 / P-OATHPQ-02 — the Grid takes what the Python Brain sends (brain/parity/fixtures/pq_oath.json)', () => {
    const doc = JSON.parse(readFileSync(new URL('../../../brain/parity/fixtures/pq_oath.json', import.meta.url), 'utf8')) as {
        keys: Array<{ nous_did: string; key_code: string; oath_message: string; hybrid: { path: string; body: string }; ed25519_only: { path: string; body: string } }>;
    };
    it('every recorded key code files, and its hybrid request issues with that ML-DSA key; the Ed25519 oath alone does not', async () => {
        expect(doc.keys.length).toBeGreaterThanOrEqual(8);
        try {
            for (const k of doc.keys) {
                const hybrid = JSON.parse(k.hybrid.body) as Record<string, unknown> & { pq_public_key_jwk: Record<string, unknown>; existence_public_key_jwk: { x: string } };
                const code = parseBrainKeyCode(k.key_code);
                expect(code).toEqual({ x: hybrid.existence_public_key_jwk.x, pqKid: await kidOf(hybrid.pq_public_key_jwk) });
                w.records.clear();
                w.filed = { x: code!.x, kid: code!.pqKid };
                const legacy = await app.inject({ method: 'POST', url: k.ed25519_only.path, payload: JSON.parse(k.ed25519_only.body), remoteAddress: addr() });
                expect([legacy.statusCode, legacy.json().error]).toEqual([403, 'brain_pq_key_required']);
                const ok = await app.inject({ method: 'POST', url: k.hybrid.path, payload: hybrid, remoteAddress: addr() });
                expect(ok.statusCode, ok.body).toBe(201);
                expect(w.records.get(ok.json().civic_did)?.existencePqPublicKeyJwk).toEqual(hybrid.pq_public_key_jwk);
                // A filing with the Ed25519 key alone takes the same Brain's Ed25519-only request.
                w.records.clear();
                w.filed = { x: code!.x, kid: null };
                const old = await app.inject({ method: 'POST', url: k.ed25519_only.path, payload: JSON.parse(k.ed25519_only.body), remoteAddress: addr() });
                expect(old.statusCode, old.body).toBe(201);
            }
        } finally {
            w.filed = undefined;
            w.records.clear();
        }
    });
});
