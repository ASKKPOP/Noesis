/**
 * D-SEC-13 — the first Brain key of a Nous whose Civic-DID names none, on the real code (the
 * register, register-pq and register-kem routes, the allow-first-key route through Fastify, tryDid,
 * the audit chain) against an independent model:
 *
 *   P-FIRSTKEY-01  only a tier-5 Portal administrator allows a first key, only with a key code whose
 *                  key is not computable from the DID, for a Nous with an active Civic-DID that names
 *                  no Brain key and has no Brain token yet; each allowance is one
 *                  portal.brain_first_key_allowed entry, and a refused one writes nothing.
 *   P-FIRSTKEY-02  such a Nous's first token row takes only the key the latest allowance names, with
 *                  possession shown by the signature, and uses the allowance up; any other key is
 *                  refused and writes nothing. A Civic-DID with a key, and a Brain with a row, are
 *                  answered as before.
 *   P-FIRSTKEY-03  a key code with an ML-DSA thumbprint pins it: no Ed25519 token opens, only that
 *                  ML-DSA key binds and no ML-KEM key binds before it (register-kem, D-PQC-09), so
 *                  from then on every accepted token and the bound KEM key are the owner's even after
 *                  Ed25519 falls; without a quantum break every accepted token is the owner's.
 *
 * FC_SEED repeats a run (printed either way); FC_RUNS sets the cases (default 1000).
 */
import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import { randomBytes, sign } from 'node:crypto';
import * as fc from 'fast-check';
import Fastify, { type FastifyInstance } from 'fastify';
import { AuditChain } from '../../src/audit/chain.js';
import { kidOf } from '../../src/crypto/suite.js';
import { registerBrainTokenRoutes, decideFirstRegistration, didDerivedEd25519X } from '../../src/api/routes/brain-token.js';
import { registerBrainFirstKeyRoutes, decideFirstKeyAllow } from '../../src/api/portal/brain-first-key.js';
import { appendPortalBrainFirstKeyAllowed } from '../../src/audit/append-portal-brain-first-key-allowed.js';
import { brainBearerKeyring } from '../../src/api/brain-bearer-key.js';
import { decideKemBind } from '../../src/api/brain-kem-key.js';
import { registerBrainKemRoutes } from '../../src/api/routes/brain-kem.js';
import { tryDid } from '../../src/api/preHandlers/tryDid.js';
import type { GridServices } from '../../src/api/server.js';
import type { DIDContext } from '../../src/api/types.js';
import type { CivicDidRecord } from '../../src/civic-registry/types.js';
import { edKey, pqKey, kemKey, brainJwt, pqBindBody, kemBindBody, memoryBrainStore, type TestKey } from '../helpers/brain-pq.js';

const SEED = process.env.FC_SEED ? Number(process.env.FC_SEED) : Math.floor(Math.random() * 2 ** 31);
const RUNS = process.env.FC_RUNS ? Number(process.env.FC_RUNS) : 1000;
console.log(`[brain first key properties] seed=${SEED} runs=${RUNS}`);
const opts = { seed: SEED, numRuns: RUNS };

const DID = 'did:noesis:nous:first-key-prop';
const CIVIC = 'did:civic:noesis:first-key-prop';
const ADMIN = 'did:noesis:human:admin-1';
const LOW = 'did:noesis:human:operator-3';
const ADMIN_OP = 'op:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const now = () => Math.floor(Date.now() / 1000);

// The owner holds two Brains' keys (O1/P1, O2/P2); the attacker holds A1 (Ed25519) and Q1 (ML-DSA).
// Before Ed25519 falls the attacker signs only with A1; after, it forges any Ed25519 signature.
const ED: Record<'O1' | 'O2' | 'A1', TestKey> = { O1: edKey(), O2: edKey(), A1: edKey() };
const PQ: Record<'P1' | 'P2' | 'Q1', TestKey> = { P1: pqKey(randomBytes(32)), P2: pqKey(randomBytes(32)), Q1: pqKey(randomBytes(32)) };
type EdName = keyof typeof ED;
type PqName = keyof typeof PQ;
let KID: Record<PqName, string> = { P1: '', P2: '', Q1: '' };
// ML-KEM-768 keys: the owner's K1, K2 and the attacker's KA (a KEM key cannot sign; who binds it is
// decided by the Ed25519 and ML-DSA signatures on the request).
const KEM = { K1: kemKey(randomBytes(64)).jwk, K2: kemKey(randomBytes(64)).jwk, KA: kemKey(randomBytes(64)).jwk };
type KemName = keyof typeof KEM;
const isOwnerEd = (k: EdName) => k !== 'A1';

/** The register body, signed by `signer` (the key's holder, or a forger once Ed25519 has fallen). */
function registerBody(did: string, key: TestKey, signer: TestKey, issuedAt = now()) {
    const body = { brain_did: did, civic_did: CIVIC, public_key_jwk: key.jwk, issued_at: issuedAt, expires_at: issuedAt + 86_400 };
    return { ...body, signature: sign(null, Buffer.from(JSON.stringify(body), 'utf8'), signer.priv).toString('base64url') };
}

// ── P-FIRSTKEY-01 / -02: the two decisions, exactly ───────────────────────────────────────────────

describe('P-FIRSTKEY-01 — decideFirstKeyAllow is exactly the rule', () => {
    it('allows only a usable key code for an active Civic-DID with no Brain key and no Brain token', () => {
        const part = fc.constantFrom('x1', 'x2', 'xd');
        fc.assert(fc.property(
            fc.option(fc.record({ x: part, pqKid: fc.option(fc.constantFrom('k1', 'k2'), { nil: null }) }), { nil: null }),
            fc.option(fc.record({ active: fc.boolean(), enrolledX: fc.option(part, { nil: null }) }), { nil: null }),
            fc.boolean(),
            (code, civic, rowExists) => {
                const v = decideFirstKeyAllow({ code, derivedX: 'xd', civic, rowExists });
                let want: string;
                if (!code) want = 'invalid_key_code';
                else if (code.x === 'xd') want = 'brain_key_derivable';
                else if (!civic || !civic.active) want = 'civic_did_not_active';
                else if (civic.enrolledX !== null) want = 'brain_key_enrolled';
                else if (rowExists) want = 'brain_already_registered';
                else want = 'allow';
                expect(v.kind === 'allow' ? 'allow' : v.error).toBe(want);
                if (v.kind === 'allow') expect(v.allowance).toEqual({ x: code!.x, pqKid: code!.pqKid });
            }), opts);
    });
});

describe('P-FIRSTKEY-02 — decideFirstRegistration is exactly the rule', () => {
    it('an enrolled key alone; else an existing row as before; else only the allowed key', () => {
        const part = fc.constantFrom('x1', 'x2', 'x3');
        fc.assert(fc.property(
            fc.option(part, { nil: null }), fc.boolean(),
            fc.option(fc.record({ x: part, pqKid: fc.option(fc.constantFrom('k1', 'k2'), { nil: null }) }), { nil: null }),
            fc.oneof(part, fc.constant(undefined), fc.constant(7)),
            (enrolledX, rowExists, allowance, x) => {
                const v = decideFirstRegistration({ enrolledX, rowExists, allowance, x });
                if (enrolledX !== null) expect(v).toEqual(x === enrolledX ? { kind: 'enrolled' } : { kind: 'refuse', status: 403, error: 'brain_key_not_enrolled' });
                else if (rowExists) expect(v).toEqual({ kind: 'registered' });
                else if (allowance && allowance.x === x) expect(v).toEqual({ kind: 'allowed', pqKid: allowance.pqKid });
                else expect(v).toEqual({ kind: 'refuse', status: 403, error: 'brain_key_not_allowed' });
            }), opts);
    });
});

describe('P-FIRSTKEY-03 — a pinned first key opens no token before it binds', () => {
    it('brainBearerKeyring: bound ML-DSA key → that key; pinned and unbound → none; else Ed25519', async () => {
        const ed = ED.O1.jwk, pq = PQ.P1.jwk;
        await fc.assert(fc.asyncProperty(fc.boolean(), fc.option(fc.constantFrom('k1', 'k2'), { nil: null }), async (bound, pin) => {
            const ring = await brainBearerKeyring({ publicKeyJwk: ed, pqPublicKeyJwk: bound ? pq : null, pqRebindKid: pin });
            const suites = ring ? [...ring.byKid.values()].map((k) => k.role) : null;
            if (bound) expect(ring?.role).toBe('brain-token');
            else if (pin !== null) expect(ring).toBeNull();
            else expect(ring?.role).toBe('brain');
            if (ring) expect(suites).toHaveLength(1);
        }), opts);
    });
});

describe('P-FIRSTKEY-03 — register-kem binds no ML-KEM key while a pin waits', () => {
    it('decideKemBind: a pinned row with no ML-DSA key → 409 pq_key_not_bound once the signatures pass; every other row exactly as before', () => {
        fc.assert(fc.property(
            fc.option(fc.record({
                revoked: fc.boolean(),
                pqBound: fc.boolean(),
                pin: fc.option(fc.constantFrom('k1', 'k2'), { nil: null }),
                kem: fc.option(fc.constantFrom('m1', 'm2'), { nil: null }),
            }), { nil: null }),
            fc.integer({ min: -400, max: 400 }), fc.boolean(), fc.boolean(), fc.constantFrom('m1', 'm2'),
            (r, skew, edOk, pqOk, pub) => {
                const base = { nowS: 1_000_000, issuedAt: 1_000_000 + skew, edOk, pqOk, pub };
                const rec = r && { revoked: r.revoked, pqPublicKeyJwk: r.pqBound ? PQ.P1.jwk : null, kemPublicKeyJwk: r.kem && { pub: r.kem } };
                const v = decideKemBind({ ...base, rec: rec && { ...rec, pqRebindKid: r!.pin } });
                const before = decideKemBind({ ...base, rec }); // the verdict with no pin (P-KEMPQ-03)
                const waits = r !== null && !r.pqBound && r.pin !== null;
                if (waits && !(before.kind === 'refuse' && before.status !== 409)) {
                    expect(v).toEqual({ kind: 'refuse', status: 409, error: 'pq_key_not_bound' });
                } else expect(v).toEqual(before);
            }), opts);
    });
});

describe('P-FIRSTKEY-01 — the audit entry is closed and checked', () => {
    it('appends exactly the six fields, pq_kid a thumbprint or null, and refuses anything else', () => {
        const audit = new AuditChain();
        const good = { brain_did_hash: 'a'.repeat(64), key_kid: 'e'.repeat(43), operator_id: ADMIN_OP, pq_kid: 'p'.repeat(43) as string | null, reason_hash: 'b'.repeat(64), tick: 3 };
        expect(appendPortalBrainFirstKeyAllowed(audit, good).payload).toEqual(good);
        expect(appendPortalBrainFirstKeyAllowed(audit, { ...good, pq_kid: null }).eventType).toBe('portal.brain_first_key_allowed');
        for (const bad of [
            { ...good, operator_id: 'admin' }, { ...good, tick: -1 }, { ...good, brain_did_hash: DID }, { ...good, extra: 1 },
            { ...good, key_kid: 'short' }, { ...good, pq_kid: 'short' }, { ...good, pq_kid: undefined }, { ...good, reason_hash: 'note' },
        ]) expect(() => appendPortalBrainFirstKeyAllowed(audit, bad as never)).toThrow(TypeError);
        expect(audit.length).toBe(2);
    });
});

// ── The stateful sequence: the real routes and tryDid against the model ──────────────────────────

let store = memoryBrainStore();
let audit = new AuditChain();
let civic: CivicDidRecord | null = null;
let app: FastifyInstance;
let ip = 0;
const addr = () => `10.${(++ip >> 16) & 255}.${(ip >> 8) & 255}.${ip & 255}`;

beforeAll(async () => {
    process.env.GRID_PORTAL_MANAGER_ENABLED = 'true';
    for (const n of Object.keys(PQ) as PqName[]) KID[n] = await kidOf(PQ[n].jwk);
    app = Fastify({ logger: false });
    app.addHook('onRequest', async (req) => {
        const op = req.headers['x-test-operator'];
        (req as never as { didContext: DIDContext | null }).didContext =
            typeof op === 'string' ? { did: op, tier: 'human_visitor', operatorDid: op } as DIDContext : null;
    });
    const civicDidStore = {
        async get(_g: string, c: string) { return civic && civic.civicDid === c ? civic : null; },
        async getByExistenceDid(_g: string, d: string) { return civic && civic.existenceDid === d ? civic : null; },
    };
    const services = {
        get audit() { return audit; },
        get brainTokenStore() { return store; },
        civicDidStore,
        gridName: 'genesis',
        operatorAllowlist: new Map([[ADMIN, { operatorId: ADMIN_OP, tier: 5 }], [LOW, { operatorId: 'op:bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', tier: 3 }]]),
    } as unknown as GridServices;
    await registerBrainTokenRoutes(app, services);
    await registerBrainKemRoutes(app, services);
    registerBrainFirstKeyRoutes(app, services);
    await app.ready();
});
afterAll(async () => { await app.close(); delete process.env.GRID_PORTAL_MANAGER_ENABLED; });

const asDid = async (tok: string) => (await tryDid({ headers: { authorization: `Bearer ${tok}` }, cookies: {} } as never,
    { brainTokenStore: store } as never))?.did ?? null;
const claims = () => ({ iss: DID, sub: CIVIC, iat: now(), exp: now() + 3600, scope: 'brain_wire' });
const civicRecord = (enrolled: TestKey | null): CivicDidRecord => ({
    gridName: 'genesis', civicDid: CIVIC, existenceDid: DID, credentialJson: {}, status: 'active', issuedAtTick: 1,
    existencePublicKeyJwk: enrolled ? enrolled.jwk : null,
});
const allow = (code: string, who: 'admin' | 'low' | 'none' = 'admin') => app.inject({
    method: 'POST', url: '/api/v1/portal-manager/brain-tokens/allow-first-key',
    payload: { brain_did: DID, key_code: code, note: 'owner asked, signed in' },
    headers: who === 'none' ? {} : { 'x-test-operator': who === 'admin' ? ADMIN : LOW },
});
const register = (key: TestKey, signer: TestKey) =>
    app.inject({ method: 'POST', url: '/api/v1/brain/token/register', payload: registerBody(DID, key, signer), remoteAddress: addr() });
const firstKeyEntries = () => audit.all().filter((e) => e.eventType === 'portal.brain_first_key_allowed').length;

type Code = { ed: 'O1' | 'O2'; pq: 'P1' | 'P2' | null } | 'garbage' | 'derived';
type Op =
    | { t: 'allow'; who: 'admin' | 'low' | 'none'; code: Code }
    | { t: 'register'; key: EdName; by: 'owner' | 'attacker' }
    | { t: 'bind'; pq: PqName; by: 'owner' | 'attacker' }
    | { t: 'tokenEd'; by: 'owner' | 'attacker' }
    | { t: 'tokenPq'; signer: PqName }
    | { t: 'kem'; kem: KemName; by: 'owner' | 'attacker' }
    | { t: 'break' } | { t: 'revoke' };

const codeArb: fc.Arbitrary<Code> = fc.oneof(
    { weight: 6, arbitrary: fc.record({ ed: fc.constantFrom('O1' as const, 'O2' as const), pq: fc.constantFrom('P1' as const, 'P2' as const, null) }) },
    { weight: 1, arbitrary: fc.constantFrom('garbage' as const, 'derived' as const) },
);
const opArb: fc.Arbitrary<Op> = fc.oneof(
    { weight: 4, arbitrary: fc.record({ t: fc.constant('allow' as const), who: fc.constantFrom('admin' as const, 'admin' as const, 'admin' as const, 'low' as const, 'none' as const), code: codeArb }) },
    { weight: 5, arbitrary: fc.record({ t: fc.constant('register' as const), key: fc.constantFrom('O1' as const, 'O2' as const, 'A1' as const), by: fc.constantFrom('owner' as const, 'attacker' as const) }) },
    { weight: 4, arbitrary: fc.record({ t: fc.constant('bind' as const), pq: fc.constantFrom('P1' as const, 'P2' as const, 'Q1' as const), by: fc.constantFrom('owner' as const, 'attacker' as const) }) },
    { weight: 3, arbitrary: fc.record({ t: fc.constant('tokenEd' as const), by: fc.constantFrom('owner' as const, 'attacker' as const) }) },
    { weight: 3, arbitrary: fc.record({ t: fc.constant('tokenPq' as const), signer: fc.constantFrom('P1' as const, 'P2' as const, 'Q1' as const) }) },
    { weight: 3, arbitrary: fc.record({ t: fc.constant('kem' as const), kem: fc.constantFrom('K1' as const, 'K2' as const, 'KA' as const), by: fc.constantFrom('owner' as const, 'attacker' as const) }) },
    { weight: 1, arbitrary: fc.constant({ t: 'break' } as Op) },
    { weight: 1, arbitrary: fc.constant({ t: 'revoke' } as Op) },
);

describe('P-FIRSTKEY-02 / -03 — any sequence of allowances, registrations, binds, breaks and tokens agrees with the model', () => {
    it('stateful: routes + tryDid vs the model; only the allowed key comes in, a pinned key alone binds', async () => {
        // Two runs in three start with an administrator's allowance and its key's registration, so
        // most runs reach the bind and token steps rather than stopping at a refused first key.
        const start = fc.option(fc.record({ ed: fc.constantFrom('O1' as const, 'O2' as const), pq: fc.constantFrom('P1' as const, 'P2' as const, null) }), { freq: 3, nil: null });
        await fc.assert(fc.asyncProperty(start, fc.array(opArb, { minLength: 1, maxLength: 30 }), async (first, rest) => {
            const ops: Op[] = first === null ? rest
                : [{ t: 'allow', who: 'admin', code: first }, { t: 'register', key: first.ed, by: 'owner' }, ...rest];
            store = memoryBrainStore();
            audit = new AuditChain();
            civic = civicRecord(null);
            // The model.
            type Row = { ed: EdName; pq: PqName | null; pin: PqName | null; kem: KemName | null; revoked: boolean; pinnedAtStart: boolean };
            const s = { allowance: null as { ed: 'O1' | 'O2'; pq: PqName | null } | null, row: null as Row | null, quantum: false, allows: 0, everAllowed: new Set<EdName>() };

            for (const op of ops) {
                if (op.t === 'allow') {
                    const code = op.code === 'garbage' ? 'not-a-key-code'
                        : op.code === 'derived' ? didDerivedEd25519X(DID)
                        : op.code.pq === null ? ED[op.code.ed].jwk.x! : `${ED[op.code.ed].jwk.x}.${KID[op.code.pq]}`;
                    const r = await allow(code, op.who);
                    let want: number;
                    if (op.who === 'none') want = -1;
                    else if (op.who === 'low') want = 403;
                    else if (op.code === 'garbage') want = 400;
                    else if (op.code === 'derived') want = 403;
                    else if (s.row !== null) want = 409;
                    else want = 200;
                    if (want === -1) expect(r.statusCode).toBeGreaterThanOrEqual(400);
                    else expect(r.statusCode).toBe(want);
                    if (want === 200 && typeof op.code === 'object') {
                        s.allowance = { ed: op.code.ed, pq: op.code.pq };
                        s.everAllowed.add(op.code.ed);
                        s.allows += 1;
                    }
                } else if (op.t === 'register') {
                    // The owner signs only with its own keys; the attacker with A1, or any key once Ed25519 has fallen.
                    const canSign = op.by === 'owner' ? isOwnerEd(op.key) : (op.key === 'A1' || s.quantum);
                    const signer = canSign ? ED[op.key] : (op.by === 'owner' ? ED.O1 : ED.A1);
                    const r = await register(ED[op.key], signer);
                    let want: number;
                    if (s.row !== null) want = canSign ? 200 : 401;
                    else if (s.allowance === null || s.allowance.ed !== op.key) want = 403;
                    else want = canSign ? 200 : 401;
                    expect(r.statusCode).toBe(want);
                    if (want === 403) expect(r.json()).toMatchObject({ error: 'brain_key_not_allowed' });
                    if (want === 200 && s.row === null) {
                        const pin = s.allowance!.pq;
                        s.row = { ed: op.key, pq: null, pin, kem: null, revoked: false, pinnedAtStart: pin !== null };
                        s.allowance = null;
                    }
                } else if (op.t === 'bind') {
                    // The Ed25519 half: the owner signs with the row's key when it is the owner's; the
                    // attacker with A1, or any key once Ed25519 has fallen. The ML-DSA half: its holder.
                    const rowEd = s.row?.ed ?? 'O1';
                    const edOk = op.by === 'owner' ? isOwnerEd(rowEd) : (rowEd === 'A1' || s.quantum);
                    const holdsPq = op.by === 'owner' ? op.pq !== 'Q1' : op.pq === 'Q1';
                    if (!holdsPq) continue; // nobody signs with a key it does not hold
                    // A signer that is not the row's key: the owner's other key, or the attacker's own.
                    const edSigner = edOk ? ED[rowEd] : (op.by === 'owner' ? ED.O1 : ED.A1);
                    const r = await app.inject({ method: 'POST', url: '/api/v1/brain/token/register-pq', payload: pqBindBody(DID, ED[rowEd], PQ[op.pq], now(), { edSigner }), remoteAddress: addr() });
                    let want: number;
                    const row = s.row;
                    if (row === null || row.revoked) want = 403;
                    else if (!edOk) want = 401;
                    else if (row.pq !== null) want = row.pq === op.pq ? 200 : 409;
                    else if (row.pin !== null && row.pin !== op.pq) want = 409;
                    else want = 200;
                    expect(r.statusCode).toBe(want);
                    // P-FIRSTKEY-03: the pin itself refuses (not only the store's write).
                    if (want === 409 && row !== null && row.pq === null) expect(r.json()).toMatchObject({ error: 'pq_key_not_allowed' });
                    if (want === 200 && row !== null && row.pq === null) { row.pq = op.pq; row.pin = null; }
                } else if (op.t === 'tokenEd') {
                    const rowEd = s.row?.ed ?? 'O1';
                    const valid = op.by === 'owner' ? isOwnerEd(rowEd) : (rowEd === 'A1' || s.quantum);
                    const ok = (await asDid(await brainJwt(valid ? ED[rowEd] : ED.A1, claims(), { kid: null }))) !== null;
                    const r = s.row;
                    expect(ok).toBe(r !== null && !r.revoked && r.pq === null && r.pin === null && valid);
                    if (ok) {
                        // P-FIRSTKEY-03: a key code's pin never lets an Ed25519 token in.
                        expect(r!.pinnedAtStart).toBe(false);
                        // Without a quantum break, only the owner's tokens open.
                        if (!s.quantum) expect(op.by).toBe('owner');
                    }
                } else if (op.t === 'tokenPq') {
                    const ok = (await asDid(await brainJwt(PQ[op.signer], claims()))) !== null;
                    const r = s.row;
                    expect(ok).toBe(r !== null && !r.revoked && r.pq === op.signer);
                    // P-FIRSTKEY-03: under a pin every accepted ML-DSA token is the owner's, Ed25519 broken or not.
                    if (ok && r!.pinnedAtStart) expect(op.signer).not.toBe('Q1');
                } else if (op.t === 'kem') {
                    // register-kem: the Ed25519 signature as for a bind; the ML-DSA one by the bound
                    // key's holder (the owner for its own keys, the attacker for Q1), when one is bound.
                    if (op.by === 'owner' && op.kem === 'KA') continue; // the owner sends only its own KEM keys
                    const row = s.row;
                    const rowEd = row?.ed ?? 'O1';
                    const edOk = op.by === 'owner' ? isOwnerEd(rowEd) : (rowEd === 'A1' || s.quantum);
                    const pqHeld = row !== null && row.pq !== null && (op.by === 'owner' ? row.pq !== 'Q1' : row.pq === 'Q1');
                    const pqSigner = row !== null && row.pq !== null ? (pqHeld ? PQ[row.pq] : (op.by === 'owner' ? PQ.P2 : PQ.Q1)) : null;
                    const r = await app.inject({ method: 'POST', url: '/api/v1/brain/token/register-kem', payload: kemBindBody(DID, edOk ? ED[rowEd] : (op.by === 'owner' ? ED.O1 : ED.A1), KEM[op.kem], now(), { pqSigner }), remoteAddress: addr() });
                    let want: number;
                    if (row === null || row.revoked) want = 403;
                    else if (!edOk) want = 401;
                    else if (row.pq !== null && !pqHeld) want = 401;
                    else if (row.pq === null && row.pin !== null) want = 409;
                    else if (row.kem !== null) want = row.kem === op.kem ? 200 : 409;
                    else want = 200;
                    expect(r.statusCode).toBe(want);
                    // P-FIRSTKEY-03: the pin itself refuses.
                    if (want === 409) expect(r.json()).toMatchObject({ error: row!.pq === null && row!.pin !== null ? 'pq_key_not_bound' : 'kem_key_already_bound' });
                    if (want === 200 && row !== null && row.kem === null) row.kem = op.kem;
                } else if (op.t === 'break') {
                    s.quantum = true;
                } else {
                    await store.revoke(DID);
                    if (s.row) s.row.revoked = true;
                }

                // The store agrees with the model after every step.
                const row = store.rows.get(DID) ?? null;
                if (s.row === null) expect(row).toBeNull();
                else {
                    expect(row!.publicKeyJwk).toEqual(ED[s.row.ed].jwk);
                    expect(row!.pqPublicKeyJwk ?? null).toEqual(s.row.pq === null ? null : PQ[s.row.pq].jwk);
                    expect(row!.pqRebindKid ?? null).toBe(s.row.pin === null ? null : KID[s.row.pin]);
                    expect(row!.kemPublicKeyJwk ?? null).toEqual(s.row.kem === null ? null : KEM[s.row.kem]);
                    expect(row!.revoked).toBe(s.row.revoked);
                    // P-FIRSTKEY-02: the row's key is one the administrator allowed, never the attacker's.
                    expect(s.everAllowed.has(s.row.ed)).toBe(true);
                    expect(s.row.ed).not.toBe('A1');
                    // Without a quantum break only the owner's ML-DSA keys are bound.
                    if (!s.quantum && s.row.pq !== null) expect(s.row.pq).not.toBe('Q1');
                    // P-FIRSTKEY-03: a pinned row binds only the owner's key, whoever breaks Ed25519.
                    if (s.row.pinnedAtStart && s.row.pq !== null) expect(s.row.pq).not.toBe('Q1');
                    // ... and the ML-KEM key it binds is the owner's; without a quantum break, always.
                    if ((s.row.pinnedAtStart || !s.quantum) && s.row.kem !== null) expect(s.row.kem).not.toBe('KA');
                }
                const a = store.allowances.get(DID) ?? null;
                expect(a).toEqual(s.allowance === null ? null : { x: ED[s.allowance.ed].jwk.x, pqKid: s.allowance.pq === null ? null : KID[s.allowance.pq] });
                // Every allowance is one audit entry; nothing else writes one.
                expect(firstKeyEntries()).toBe(s.allows);
            }
        }), opts);
    }, Math.max(600_000, RUNS * 200));
});

// ── Unchanged: a Civic-DID with a key, a Brain with a row, a Nous that is not a citizen ──────────

describe('P-FIRSTKEY-02 — what was safe before is answered as before', () => {
    it('a Civic-DID issued to a key: that key alone registers, with or without any allowance; no allowance is taken', async () => {
        await fc.assert(fc.asyncProperty(fc.constantFrom<EdName>('O1', 'O2', 'A1'), fc.boolean(), async (k, tryAllow) => {
            store = memoryBrainStore();
            audit = new AuditChain();
            civic = civicRecord(ED.O1);
            if (tryAllow) {
                const r = await allow(`${ED[k].jwk.x}.${KID.P1}`);
                expect(r.statusCode).toBe(409);
                expect(r.json()).toMatchObject({ error: 'brain_key_enrolled' });
            }
            const r = await register(ED[k], ED[k]);
            expect(r.statusCode).toBe(k === 'O1' ? 200 : 403);
            if (k !== 'O1') expect(r.json()).toMatchObject({ error: 'brain_key_not_enrolled' });
            expect(store.rows.has(DID)).toBe(k === 'O1');
            if (k === 'O1') expect(store.rows.get(DID)!.pqRebindKid ?? null).toBeNull();
            expect(store.allowances.size).toBe(0);
            expect(firstKeyEntries()).toBe(0);
        }), { ...opts, numRuns: Math.min(RUNS, 200) });
    });

    it('a Brain that registered before: registering again is 200 and changes nothing; its tokens still open; no allowance is accepted', async () => {
        await fc.assert(fc.asyncProperty(fc.constantFrom<EdName>('O1', 'O2', 'A1'), fc.boolean(), async (k, bound) => {
            store = memoryBrainStore();
            audit = new AuditChain();
            civic = civicRecord(null);
            await store.insert({ brainDid: DID, publicKeyJwk: ED.O1.jwk, issuedAt: now(), expiresAt: now() + 86_400, revoked: false, operatorDid: null, pqPublicKeyJwk: bound ? PQ.P1.jwk : null });
            const before = structuredClone(store.rows.get(DID));
            expect((await allow(`${ED.O2.jwk.x}.${KID.P2}`)).statusCode).toBe(409);
            expect((await register(ED[k], ED[k])).statusCode).toBe(200);
            expect(store.rows.get(DID)).toEqual(before);
            expect(await asDid(await brainJwt(bound ? PQ.P1 : ED.O1, claims(), bound ? {} : { kid: null }))).toBe(CIVIC);
            expect(firstKeyEntries()).toBe(0);
        }), { ...opts, numRuns: Math.min(RUNS, 200) });
    });

    it('a Nous that is not a citizen here: no allowance, and no registration', async () => {
        store = memoryBrainStore();
        audit = new AuditChain();
        civic = { ...civicRecord(null), status: 'revoked' };
        const r = await allow(`${ED.O1.jwk.x}.${KID.P1}`);
        expect(r.statusCode).toBe(409);
        expect(r.json()).toMatchObject({ error: 'civic_did_not_active' });
        civic = null;
        expect((await allow(ED.O1.jwk.x!)).statusCode).toBe(409);
        expect((await register(ED.O1, ED.O1)).statusCode).toBe(403);
        expect(store.rows.size + store.allowances.size + firstKeyEntries()).toBe(0);
    });
});
