/**
 * D-PQC-08 — recovery for a Brain that lost its ML-DSA-44 token key, on the real code (the
 * register-pq route, the allow-pq-rebind route through Fastify, tryDid, the audit chain) against an
 * independent model:
 *
 *   P-PQREBIND-01  only a tier-5 Portal administrator allows a rebind, only with a full key code of
 *                  that Brain, for a live Brain with a key bound, naming another key; each allowance
 *                  is one portal.brain_pq_rebind_allowed entry, and a refused one writes nothing.
 *   P-PQREBIND-02  a bound key is replaced only by the key the allowance names, and the allowance is
 *                  then used up; nothing else replaces it, whoever breaks Ed25519.
 *   P-PQREBIND-03  through any sequence (losing keys, allowances, binds, Ed25519 falling, tokens):
 *                  no Ed25519 token opens once a key is bound, and once the Brain has bound a key,
 *                  every accepted token is the Brain's.
 *
 * FC_SEED repeats a run (printed either way); FC_RUNS sets the cases (default 1000).
 */
import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import { randomBytes } from 'node:crypto';
import * as fc from 'fast-check';
import Fastify, { type FastifyInstance } from 'fastify';
import { AuditChain } from '../../src/audit/chain.js';
import { kidOf } from '../../src/crypto/suite.js';
import { decidePqBind } from '../../src/api/brain-bearer-key.js';
import { registerBrainTokenRoutes } from '../../src/api/routes/brain-token.js';
import { registerBrainPqRebindRoutes, decidePqRebindAllow } from '../../src/api/portal/brain-pq-rebind.js';
import { appendPortalBrainPqRebindAllowed } from '../../src/audit/append-portal-brain-pq-rebind-allowed.js';
import { tryDid } from '../../src/api/preHandlers/tryDid.js';
import type { GridServices } from '../../src/api/server.js';
import type { DIDContext } from '../../src/api/types.js';
import { edKey, pqKey, brainJwt, pqBindBody, memoryBrainStore, type TestKey } from '../helpers/brain-pq.js';

const SEED = process.env.FC_SEED ? Number(process.env.FC_SEED) : Math.floor(Math.random() * 2 ** 31);
const RUNS = process.env.FC_RUNS ? Number(process.env.FC_RUNS) : 1000;
console.log(`[brain pq rebind properties] seed=${SEED} runs=${RUNS}`);
const opts = { seed: SEED, numRuns: RUNS };

const DID = 'did:noesis:nous:rebind-prop';
const CIVIC = 'did:civic:noesis:rebind-prop';
const ADMIN = 'did:noesis:human:admin-1';
const LOW = 'did:noesis:human:operator-3';
const ADMIN_OP = 'op:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const now = () => Math.floor(Date.now() / 1000);

// The Brain's Ed25519 key, the ML-DSA keys it makes one after another (each lost in turn), an
// attacker's Ed25519 key (before Ed25519 falls it can only sign with its own) and ML-DSA keys.
const ED = edKey();
const ATT_ED = edKey();
const OTHER_ED = edKey(); // another Brain (a key code that is not this Brain's)
const M: TestKey[] = [0, 1, 2, 3].map(() => pqKey(randomBytes(32)));
const A: TestKey[] = [0, 1].map(() => pqKey(randomBytes(32)));
const KEYS: Record<string, TestKey> = { m0: M[0]!, m1: M[1]!, m2: M[2]!, m3: M[3]!, a0: A[0]!, a1: A[1]! };
let KID: Record<string, string> = {};

const kidArb = fc.constantFrom('k1', 'k2', 'k3');

describe('P-PQREBIND-01 — decidePqRebindAllow is exactly the rule', () => {
    it('allows only a full key code of this Brain, for a live Brain with a key bound, naming another key', () => {
        fc.assert(fc.property(
            fc.option(fc.record({ revoked: fc.boolean(), x: fc.constantFrom('x1', 'x2'), bound: fc.option(kidArb, { nil: null }) }), { nil: null }),
            fc.option(fc.record({ x: fc.constantFrom('x1', 'x2'), pqKid: fc.option(kidArb, { nil: null }) }), { nil: null }),
            (row, code) => {
                const v = decidePqRebindAllow({
                    rec: row && { revoked: row.revoked, publicKeyJwk: { x: row.x }, pqPublicKeyJwk: row.bound === null ? null : { pub: row.bound } },
                    code,
                    boundKid: row?.bound ?? null,
                });
                let want: string;
                if (!code || code.pqKid === null) want = 'invalid_key_code';
                else if (!row) want = 'unknown_brain_did';
                else if (row.revoked) want = 'brain_revoked';
                else if (row.bound === null) want = 'no_pq_key_bound';
                else if (row.x !== code.x) want = 'key_code_not_this_brain';
                else if (row.bound === code.pqKid) want = 'same_pq_key';
                else want = 'allow';
                expect(v.kind === 'allow' ? 'allow' : v.error).toBe(want);
                if (v.kind === 'allow') expect(v.newKid).toBe(code!.pqKid);
            }), opts);
    });
});

describe('P-PQREBIND-02 — decidePqBind replaces a bound key only with the allowed one', () => {
    it('bound + other key: bind iff the allowance names that key; never otherwise', () => {
        fc.assert(fc.property(
            fc.boolean(), fc.option(kidArb, { nil: null }), fc.option(kidArb, { nil: null }), kidArb, fc.boolean(), fc.boolean(),
            (revoked, bound, allowed, sent, edOk, pqOk) => {
                const v = decidePqBind({
                    rec: { revoked, pqPublicKeyJwk: bound === null ? null : { pub: bound }, pqRebindKid: allowed },
                    nowS: 1_000_000, issuedAt: 1_000_000, edOk, pqOk, pub: sent, kid: sent,
                });
                const good = !revoked && edOk && pqOk;
                if (!good) expect(v.kind).toBe('refuse');
                // D-SEC-13 (P-FIRSTKEY-03): with no key bound, a pinned first key admits only itself.
                else if (bound === null) expect(v.kind).toBe(allowed === null || allowed === sent ? 'bind' : 'refuse');
                else if (bound === sent) expect(v.kind).toBe('same');
                else expect(v.kind).toBe(allowed === sent ? 'bind' : 'refuse');
            }), opts);
    });
});

describe('P-PQREBIND-01 — the audit entry is closed and checked', () => {
    it('appends exactly the six fields, and refuses anything else', () => {
        const audit = new AuditChain();
        const good = { brain_did_hash: 'a'.repeat(64), new_kid: 'n'.repeat(43), old_kid: 'o'.repeat(43), operator_id: ADMIN_OP, reason_hash: 'b'.repeat(64), tick: 3 };
        const e = appendPortalBrainPqRebindAllowed(audit, good);
        expect(e.eventType).toBe('portal.brain_pq_rebind_allowed');
        expect(e.payload).toEqual(good);
        for (const bad of [
            { ...good, new_kid: good.old_kid }, { ...good, operator_id: 'admin' }, { ...good, tick: -1 },
            { ...good, brain_did_hash: DID }, { ...good, extra: 1 }, { ...good, new_kid: 'short' },
        ]) expect(() => appendPortalBrainPqRebindAllowed(audit, bad as never)).toThrow(TypeError);
        expect(audit.length).toBe(1);
    });
});

// ── The stateful sequence: the real routes and tryDid against the model ──────────────────────────
type Op =
    | { t: 'brainBind' } | { t: 'attackBind'; k: 0 | 1 } | { t: 'lose' } | { t: 'break' } | { t: 'revoke' }
    | { t: 'allow'; who: 'admin' | 'low' | 'none'; code: 'cur' | 'old' | 'otherBrain' | 'garbage' | 'keyOnly' }
    | { t: 'tokenEd'; forged: boolean } | { t: 'tokenPq'; signer: 'cur' | 'm0' | 'a0' | 'a1' };

const opArb: fc.Arbitrary<Op> = fc.oneof(
    { weight: 4, arbitrary: fc.constant({ t: 'brainBind' } as Op) },
    { weight: 2, arbitrary: fc.record({ t: fc.constant('attackBind' as const), k: fc.constantFrom(0 as const, 1 as const) }) },
    { weight: 2, arbitrary: fc.constant({ t: 'lose' } as Op) },
    { weight: 1, arbitrary: fc.constant({ t: 'break' } as Op) },
    { weight: 1, arbitrary: fc.constant({ t: 'revoke' } as Op) },
    { weight: 4, arbitrary: fc.record({ t: fc.constant('allow' as const), who: fc.constantFrom('admin' as const, 'admin' as const, 'low' as const, 'none' as const), code: fc.constantFrom('cur' as const, 'cur' as const, 'old' as const, 'otherBrain' as const, 'garbage' as const, 'keyOnly' as const) }) },
    { weight: 3, arbitrary: fc.record({ t: fc.constant('tokenEd' as const), forged: fc.boolean() }) },
    { weight: 4, arbitrary: fc.record({ t: fc.constant('tokenPq' as const), signer: fc.constantFrom('cur' as const, 'm0' as const, 'a0' as const, 'a1' as const) }) },
);

let store = memoryBrainStore();
let audit = new AuditChain();
let app: FastifyInstance;
let ip = 0;
const addr = () => `10.${(++ip >> 16) & 255}.${(ip >> 8) & 255}.${ip & 255}`;

beforeAll(async () => {
    process.env.GRID_PORTAL_MANAGER_ENABLED = 'true';
    for (const [n, k] of Object.entries(KEYS)) KID[n] = await kidOf(k.jwk);
    app = Fastify({ logger: false });
    app.addHook('onRequest', async (req) => {
        const op = req.headers['x-test-operator'];
        (req as never as { didContext: DIDContext | null }).didContext =
            typeof op === 'string' ? { did: op, tier: 'human_visitor', operatorDid: op } as DIDContext : null;
    });
    const services = {
        get audit() { return audit; },
        get brainTokenStore() { return store; },
        gridName: 'genesis',
        operatorAllowlist: new Map([[ADMIN, { operatorId: ADMIN_OP, tier: 5 }], [LOW, { operatorId: 'op:bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', tier: 3 }]]),
    } as unknown as GridServices;
    await registerBrainTokenRoutes(app, services);
    registerBrainPqRebindRoutes(app, services);
    await app.ready();
});
afterAll(async () => { await app.close(); delete process.env.GRID_PORTAL_MANAGER_ENABLED; });

const asDid = async (tok: string) => (await tryDid({ headers: { authorization: `Bearer ${tok}` }, cookies: {} } as never,
    { brainTokenStore: store } as never))?.did ?? null;

describe('P-PQREBIND-03 — any sequence of losses, allowances, binds, breaks and tokens agrees with the model', () => {
    it('stateful: routes + tryDid vs the model; no downgrade, only the Brain once it has bound', async () => {
        await fc.assert(fc.asyncProperty(fc.boolean(), fc.array(opArb, { minLength: 1, maxLength: 24 }), async (startBound, ops) => {
            store = memoryBrainStore();
            audit = new AuditChain();
            await store.insert({ brainDid: DID, publicKeyJwk: ED.jwk, issuedAt: now(), expiresAt: now() + 86_400, revoked: false, operatorDid: null, pqPublicKeyJwk: startBound ? M[0]!.jwk : null });
            // The model.
            const s = { cur: 0, bound: startBound ? 'm0' as string | null : null, rebind: null as string | null, quantum: false, revoked: false, brainBound: startBound, allows: 0 };
            const claims = () => ({ iss: DID, sub: CIVIC, iat: now(), exp: now() + 3600, scope: 'brain_wire' });

            for (const op of ops) {
                const curName = `m${s.cur}`;
                if (op.t === 'brainBind' || op.t === 'attackBind') {
                    const name = op.t === 'brainBind' ? curName : `a${op.k}`;
                    // Before Ed25519 falls the attacker can sign only with its own Ed25519 key.
                    const edSigner = op.t === 'attackBind' && !s.quantum ? ATT_ED : ED;
                    const r = await app.inject({ method: 'POST', url: '/api/v1/brain/token/register-pq', payload: pqBindBody(DID, ED, KEYS[name]!, now(), { edSigner }), remoteAddress: addr() });
                    let want: number;
                    if (s.revoked) want = 403;
                    else if (op.t === 'attackBind' && !s.quantum) want = 401;
                    else if (s.bound === null || s.bound === name) want = 200;
                    else if (s.rebind === KID[name]) want = 200;
                    else want = 409;
                    expect(r.statusCode).toBe(want);
                    if (want === 200 && s.bound !== name) { s.bound = name; s.rebind = null; }
                    if (want === 200 && op.t === 'brainBind') s.brainBound = true;
                } else if (op.t === 'lose') {
                    s.cur = Math.min(s.cur + 1, 3);
                } else if (op.t === 'break') {
                    s.quantum = true;
                } else if (op.t === 'revoke') {
                    await store.revoke(DID); s.revoked = true;
                } else if (op.t === 'allow') {
                    // The administrator is honest: the codes are this Brain's keys (current or an
                    // older one), another Brain's, or malformed — never an attacker's key.
                    const old = `m${Math.max(0, s.cur - 1)}`;
                    const key_code = op.code === 'cur' ? `${ED.jwk.x}.${KID[curName]}`
                        : op.code === 'old' ? `${ED.jwk.x}.${KID[old]}`
                        : op.code === 'otherBrain' ? `${OTHER_ED.jwk.x}.${KID[curName]}`
                        : op.code === 'keyOnly' ? ED.jwk.x!
                        : 'not-a-key-code';
                    const headers = op.who === 'none' ? {} : { 'x-test-operator': op.who === 'admin' ? ADMIN : LOW };
                    const r = await app.inject({ method: 'POST', url: '/api/v1/portal-manager/brain-tokens/allow-pq-rebind', payload: { brain_did: DID, key_code, note: 'owner lost the key file' }, headers });
                    const named = op.code === 'cur' ? curName : old;
                    let want: number;
                    if (op.who === 'none') want = 401;
                    else if (op.who === 'low') want = 403;
                    else if (op.code === 'garbage' || op.code === 'keyOnly') want = 400;
                    else if (s.revoked) want = 403;
                    else if (s.bound === null) want = 409;
                    else if (op.code === 'otherBrain') want = 409;
                    else if (KID[named] === KID[s.bound]) want = 409;
                    else want = 200;
                    if (op.who === 'none') expect(r.statusCode).toBeGreaterThanOrEqual(400);
                    else expect(r.statusCode).toBe(want);
                    if (want === 200) { s.rebind = KID[named]!; s.allows += 1; }
                } else if (op.t === 'tokenEd') {
                    const signer = op.forged ? (s.quantum ? ED : ATT_ED) : ED;
                    const ok = (await asDid(await brainJwt(signer, claims(), { kid: null }))) !== null;
                    const want = !s.revoked && s.bound === null && (!op.forged || s.quantum);
                    expect(ok).toBe(want);
                    // P-BRAINPQ-01 holds through every rebind: no Ed25519 token once a key is bound.
                    if (ok) expect(s.bound).toBeNull();
                } else {
                    const name = op.signer === 'cur' ? curName : op.signer;
                    const ok = (await asDid(await brainJwt(KEYS[name]!, claims()))) !== null;
                    expect(ok).toBe(!s.revoked && s.bound === name);
                    // P-PQREBIND-03: once the Brain has bound, every accepted token is the Brain's.
                    if (ok && s.brainBound) expect(name.startsWith('m')).toBe(true);
                }
                // The store agrees with the model after every step.
                const row = store.rows.get(DID)!;
                expect(row.pqPublicKeyJwk ?? null).toEqual(s.bound === null ? null : KEYS[s.bound]!.jwk);
                expect(row.pqRebindKid ?? null).toBe(s.rebind);
                // Without a quantum break only the Brain's keys are ever bound.
                if (!s.quantum && s.bound !== null) expect(s.bound.startsWith('m')).toBe(true);
                // Every allowance is one audit entry; nothing else writes one.
                expect(audit.all().filter((e) => e.eventType === 'portal.brain_pq_rebind_allowed').length).toBe(s.allows);
            }
        }), opts);
    }, 600_000);
});
