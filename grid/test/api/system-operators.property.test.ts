/**
 * D-SITE-02 — the system users of system.noesiis.com, on the real code (the three routes through
 * Fastify, the in-memory store, the audit chain, the one allowlist map) against an independent model:
 *
 *   P-SYSOPS-01  only a super user (an env grant) lists, adds or removes system users; every other
 *                caller is refused and a refused call writes nothing.
 *   P-SYSOPS-02  after an add the allowlist resolves that DID to exactly the given tier, source 'db';
 *                an env DID is never added over and never changes.
 *   P-SYSOPS-03  a remove deletes exactly that db grant from the allowlist and the table; an env grant
 *                is never removed; removing an unknown operator id changes nothing.
 *   P-SYSOPS-04  each add or remove appends exactly one audit event of the matching type; a refused
 *                call appends none.
 *   P-SYSOPS-05  mergeOperatorGrants: every env grant unchanged plus every row whose DID is not an env
 *                DID; env always wins; deterministic and idempotent over its rows.
 *
 * FC_SEED repeats a run (printed either way); FC_RUNS sets the cases (default 1000).
 */
import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import { createHash } from 'node:crypto';
import * as fc from 'fast-check';
import Fastify, { type FastifyInstance } from 'fastify';
import { AuditChain } from '../../src/audit/chain.js';
import { mergeOperatorGrants, parseOperatorAllowlist, type OperatorGrant, type SystemOperatorRow } from '../../src/api/preHandlers/operatorAuth.js';
import { registerSystemOperatorRoutes, decideAddSystemOperator, decideRemoveSystemOperator } from '../../src/api/portal/system-operators.js';
import { createInMemorySystemOperatorStore } from '../../src/db/stores/system-operator-store.js';
import { OPERATOR_ID_REGEX } from '../../src/api/types.js';
import type { GridServices } from '../../src/api/server.js';
import type { DIDContext } from '../../src/api/types.js';

const SEED = process.env.FC_SEED ? Number(process.env.FC_SEED) : Math.floor(Math.random() * 2 ** 31);
const RUNS = process.env.FC_RUNS ? Number(process.env.FC_RUNS) : 1000;
console.log(`[system operators properties] seed=${SEED} runs=${RUNS}`);
const opts = { seed: SEED, numRuns: RUNS };

const sha256 = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');
const op = (n: number) => `op:${String(n).repeat(8).slice(0, 8)}-0000-4000-8000-000000000000`;

// ── P-SYSOPS-05: the boot merge ──────────────────────────────────────────────────────────────────

const didArb = fc.constantFrom('did:noesis:human:0xa', 'did:noesis:human:0xb', 'did:noesis:human:0xc', 'did:noesis:human:0xd', 'did:noesis:human:0xe');
const envArb = fc.uniqueArray(fc.record({ did: didArb, tier: fc.integer({ min: 1, max: 5 }), n: fc.integer({ min: 1, max: 9 }) }), { selector: (e) => e.did, maxLength: 4 })
    .map((es) => new Map<string, OperatorGrant>(es.map((e) => [e.did, { operatorId: op(e.n), tier: e.tier, source: 'env' }])));
const rowsArb = fc.uniqueArray(fc.record({ did: didArb, tier: fc.integer({ min: 1, max: 5 }), n: fc.integer({ min: 1, max: 9 }) }), { selector: (r) => r.did, maxLength: 5 })
    .map((rs) => rs.map((r): SystemOperatorRow => ({ did: r.did, operatorId: op(r.n), tier: r.tier, email: null, addedByOperatorId: op(9), addedAtMs: r.n })));

describe('P-SYSOPS-05 — mergeOperatorGrants', () => {
    it('every env grant unchanged; every row whose DID is not env as a db grant; nothing else', () => {
        fc.assert(fc.property(envArb, rowsArb, (env, rows) => {
            const m = mergeOperatorGrants(env, rows);
            for (const [d, g] of env) expect(m.get(d)).toBe(g);
            for (const r of rows) {
                if (!env.has(r.did)) expect(m.get(r.did)).toEqual({ operatorId: r.operatorId, tier: r.tier, source: 'db' });
            }
            const expected = new Set([...env.keys(), ...rows.map((r) => r.did)]);
            expect(new Set(m.keys())).toEqual(expected);
            for (const g of m.values()) expect(g.source === 'env' || g.source === 'db').toBe(true);
        }), opts);
    });

    it('deterministic, idempotent over its rows, and leaves its inputs alone', () => {
        fc.assert(fc.property(envArb, rowsArb, (env, rows) => {
            const before = [...env.entries()];
            const a = mergeOperatorGrants(env, rows);
            expect([...mergeOperatorGrants(env, rows).entries()]).toEqual([...a.entries()]);
            expect(mergeOperatorGrants(env, [...rows, ...rows])).toEqual(a);
            expect(mergeOperatorGrants(a, rows)).toEqual(a);
            expect([...env.entries()]).toEqual(before);
        }), opts);
    });

    it('parseOperatorAllowlist marks every grant env', () => {
        const m = parseOperatorAllowlist(`did:noesis:human:0xa|${op(1)}|5,did:noesis:human:0xb|${op(2)}|2`);
        expect([...m.values()].map((g) => g.source)).toEqual(['env', 'env']);
    });
});

// ── P-SYSOPS-01..03: the two decisions, exactly ─────────────────────────────────────────────────

const grantArb = fc.option(fc.record({
    operatorId: fc.constantFrom(op(1), op(2), op(3)),
    tier: fc.integer({ min: 1, max: 5 }),
    source: fc.constantFrom<'env' | 'db' | undefined>('env', 'db', undefined),
}), { nil: null });

describe('P-SYSOPS-01/02 — decideAddSystemOperator is exactly the rule', () => {
    it('only a super user; an existing account; never over an env or existing grant', () => {
        fc.assert(fc.property(grantArb, fc.option(didArb, { nil: null }), grantArb, (caller, target, existing) => {
            const v = decideAddSystemOperator(caller, target, existing ?? undefined);
            let want: string;
            if (caller?.source !== 'env') want = 'super_user_required';
            else if (target === null) want = 'no_account_for_email';
            else if (existing?.source === 'env') want = 'super_user';
            else if (existing) want = 'already_operator';
            else want = 'add';
            expect(v.kind === 'add' ? 'add' : v.error).toBe(want);
            if (v.kind === 'add') { expect(v.did).toBe(target); expect(v.by).toBe(caller); }
        }), opts);
    });
});

describe('P-SYSOPS-01/03 — decideRemoveSystemOperator is exactly the rule', () => {
    it('only a super user; only a db grant; an unknown id is not found', () => {
        const mapArb = fc.uniqueArray(fc.tuple(didArb, grantArb.filter((g): g is NonNullable<typeof g> => g !== null)),
            { selector: (t) => t[1].operatorId, maxLength: 3 }).map((es) => new Map(es));
        fc.assert(fc.property(grantArb, fc.constantFrom(op(1), op(2), op(3), op(4)), mapArb, (caller, id, allow) => {
            const v = decideRemoveSystemOperator(caller, id, allow);
            const hit = [...allow.entries()].find(([, g]) => g.operatorId === id);
            let want: string;
            if (caller?.source !== 'env') want = 'super_user_required';
            else if (!hit) want = 'not_found';
            else if (hit[1].source === 'env') want = 'super_user_fixed';
            else if (hit[1].source !== 'db') want = 'not_found';
            else want = 'remove';
            expect(v.kind === 'remove' ? 'remove' : v.error).toBe(want);
            if (v.kind === 'remove') { expect(v.did).toBe(hit![0]); expect(v.grant).toBe(hit![1]); }
        }), opts);
    });
});

// ── The stateful sequence: the real routes against the model ────────────────────────────────────

// S1, S2: super users (env, tier 5). S3: env at tier 3 (fails the tier-5 ladder). F: a grant with no
// source (an old test fixture: tier 5, neither super user nor added). U1..U3: accounts that may be added.
// X: signed in, no grant. Callers also include no session at all.
const ACC = {
    S1: 'did:noesis:human:0x1111111111111111111111111111111111111111',
    S2: 'did:noesis:human:0x2222222222222222222222222222222222222222',
    S3: 'did:noesis:human:0x3333333333333333333333333333333333333333',
    F: 'did:noesis:human:0x4444444444444444444444444444444444444444',
    U1: 'did:noesis:human:email:11111111-1111-4111-8111-111111111111',
    U2: 'did:noesis:human:email:22222222-2222-4222-8222-222222222222',
    U3: 'did:noesis:human:email:33333333-3333-4333-8333-333333333333',
    X: 'did:noesis:human:email:44444444-4444-4444-8444-444444444444',
} as const;
type Acc = keyof typeof ACC;
const EMAIL: Record<Acc, string> = { S1: 's1@x.io', S2: 's2@x.io', S3: 's3@x.io', F: 'f@x.io', U1: 'u1@x.io', U2: 'U2@X.io', U3: 'u3@x.io', X: 'x@x.io' };
const INITIAL: [string, OperatorGrant][] = [
    [ACC.S1, { operatorId: op(1), tier: 5, source: 'env' }],
    [ACC.S2, { operatorId: op(2), tier: 5, source: 'env' }],
    [ACC.S3, { operatorId: op(3), tier: 3, source: 'env' }],
    [ACC.F, { operatorId: op(4), tier: 5 }],
];

const humanRegistry = {
    findByEmail: (_g: string, e: string) => {
        const k = (Object.keys(EMAIL) as Acc[]).find((a) => EMAIL[a].toLowerCase() === e.toLowerCase());
        return k ? { did: ACC[k], email: EMAIL[k].toLowerCase() } : undefined;
    },
    findByDid: (_g: string, d: string) => {
        const k = (Object.keys(ACC) as Acc[]).find((a) => ACC[a] === d);
        return k ? { did: d, email: EMAIL[k].toLowerCase() } : undefined;
    },
};

let store = createInMemorySystemOperatorStore();
let audit = new AuditChain();
let allow = new Map(INITIAL);
let app: FastifyInstance;
const services = {
    get audit() { return audit; },
    get systemOperatorStore() { return store; },
    get operatorAllowlist() { return allow; },
    set operatorAllowlist(m: Map<string, OperatorGrant>) { allow = m; },
    humanRegistry,
    gridName: 'genesis',
} as unknown as GridServices;

beforeAll(async () => {
    process.env.GRID_PORTAL_MANAGER_ENABLED = 'true';
    app = Fastify({ logger: false });
    app.addHook('onRequest', async (req) => {
        const who = req.headers['x-test-operator'];
        (req as never as { didContext: DIDContext | null }).didContext =
            typeof who === 'string' ? { did: who, tier: 'human_visitor', operatorDid: who } as DIDContext : null;
    });
    registerSystemOperatorRoutes(app, services);
    await app.ready();
});
afterAll(async () => { await app.close(); delete process.env.GRID_PORTAL_MANAGER_ENABLED; });

type Caller = Acc | 'none';
type Cmd =
    | { k: 'list'; c: Caller }
    | { k: 'add'; c: Caller; who: Acc | 'nobody'; tier: number; note: string }
    | { k: 'remove'; c: Caller; target: number; live: boolean };

const callerArb = fc.constantFrom<Caller>('S1', 'S2', 'S1', 'S2', 'S3', 'F', 'U1', 'U2', 'X', 'none');
const cmdArb: fc.Arbitrary<Cmd> = fc.oneof(
    { weight: 1, arbitrary: fc.record({ k: fc.constant('list' as const), c: callerArb }) },
    { weight: 4, arbitrary: fc.record({
        k: fc.constant('add' as const), c: callerArb,
        who: fc.constantFrom<Acc | 'nobody'>('U1', 'U2', 'U3', 'U1', 'U2', 'U3', 'S1', 'S3', 'F', 'X', 'nobody'),
        tier: fc.oneof({ weight: 9, arbitrary: fc.integer({ min: 1, max: 5 }) }, { weight: 1, arbitrary: fc.constantFrom(0, 6, 2.5) }),
        note: fc.oneof({ weight: 9, arbitrary: fc.constant('promote for review work') }, { weight: 1, arbitrary: fc.constantFrom('', '   ', 'x'.repeat(501)) }),
    }) },
    // live: one of the added users still there (by index); else an index into every id the model has
    // known (env, fixture, added, removed) or past them (an id never issued).
    { weight: 3, arbitrary: fc.record({ k: fc.constant('remove' as const), c: callerArb, target: fc.nat({ max: 12 }), live: fc.boolean() }) },
);

interface Model { allow: Map<string, OperatorGrant>; rows: Map<string, { operatorId: string; tier: number }>; events: string[]; seenIds: string[] }

function ladder(m: Model, c: Caller): { status: number; error: string } | OperatorGrant {
    if (c === 'none') return { status: 403, error: 'operator_scope_required' };
    const g = m.allow.get(ACC[c]);
    if (!g || g.tier < 5) return { status: 403, error: 'not_operator' };
    if (g.source !== 'env') return { status: 403, error: 'super_user_required' };
    return g;
}

describe('P-SYSOPS-01..04 — stateful: the routes against the model', () => {
    it('every call answers as the model says; the map, the table and the audit chain follow it exactly', async () => {
        await fc.assert(fc.asyncProperty(fc.array(cmdArb, { minLength: 1, maxLength: 25, size: 'max' }), async (cmds) => {
            store = createInMemorySystemOperatorStore();
            audit = new AuditChain();
            allow = new Map(INITIAL);
            const m: Model = { allow: new Map(INITIAL), rows: new Map(), events: [], seenIds: INITIAL.map(([, g]) => g.operatorId) };
            for (const cmd of cmds) {
                const headers = cmd.c === 'none' ? {} : { 'x-test-operator': ACC[cmd.c] };
                const before = { allow: [...allow.entries()], rows: JSON.stringify(await store.list('genesis')), audit: audit.length };
                const gate = ladder(m, cmd.c);
                let want: { status: number; error?: string };
                if (cmd.k === 'list') {
                    const res = await app.inject({ method: 'GET', url: '/api/v1/portal-manager/system-operators', headers });
                    want = 'status' in gate ? gate : { status: 200 };
                    expect(res.statusCode).toBe(want.status);
                    if (want.error) expect(res.json().error).toBe(want.error);
                    else {
                        const ops = res.json().operators as { operator_id: string; tier: number; source: string; did_hash: string; email: string | null }[];
                        const expected = [...m.allow.entries()].filter(([, g]) => g.source === 'env' || g.source === 'db');
                        expect(ops.map((o) => o.operator_id).sort()).toEqual(expected.map(([, g]) => g.operatorId).sort());
                        const firstDb = ops.findIndex((o) => o.source === 'db');
                        if (firstDb >= 0) expect(ops.slice(firstDb).every((o) => o.source === 'db')).toBe(true);
                        for (const [d, g] of expected) {
                            const o = ops.find((x) => x.operator_id === g.operatorId)!;
                            expect(o).toMatchObject({ tier: g.tier, source: g.source, did_hash: sha256(d), email: humanRegistry.findByDid('', d)!.email });
                            expect(JSON.stringify(o)).not.toContain(d);
                        }
                    }
                } else if (cmd.k === 'add') {
                    const email = cmd.who === 'nobody' ? 'nobody@x.io' : ` ${EMAIL[cmd.who]} `;
                    const res = await app.inject({ method: 'POST', url: '/api/v1/portal-manager/system-operators', headers, payload: { email, tier: cmd.tier, note: cmd.note } });
                    const did = cmd.who === 'nobody' ? null : ACC[cmd.who];
                    const existing = did ? m.allow.get(did) : undefined;
                    if ('status' in gate) want = gate;
                    else if (!Number.isInteger(cmd.tier) || cmd.tier < 1 || cmd.tier > 5) want = { status: 400, error: 'invalid_tier' };
                    else if (cmd.note.trim() === '' || cmd.note.length > 500) want = { status: 400, error: 'invalid_note' };
                    else if (!did) want = { status: 404, error: 'no_account_for_email' };
                    else if (existing?.source === 'env') want = { status: 409, error: 'super_user' };
                    else if (existing) want = { status: 409, error: 'already_operator' };
                    else want = { status: 200 };
                    expect(res.statusCode).toBe(want.status);
                    if (want.error) expect(res.json().error).toBe(want.error);
                    else {
                        const body = res.json() as { ok: boolean; operator_id: string; tier: number };
                        expect(body.ok).toBe(true);
                        expect(body.tier).toBe(cmd.tier);
                        expect(OPERATOR_ID_REGEX.test(body.operator_id)).toBe(true);
                        expect(m.seenIds).not.toContain(body.operator_id);
                        m.allow.set(did!, { operatorId: body.operator_id, tier: cmd.tier, source: 'db' });
                        m.rows.set(did!, { operatorId: body.operator_id, tier: cmd.tier });
                        m.events.push('operator.system_operator_added');
                        m.seenIds.push(body.operator_id);
                        const e = audit.at(audit.length - 1)!;
                        expect(e.eventType).toBe('operator.system_operator_added');
                        expect(e.payload).toEqual({ tier: 'H5', action: 'added', operator_id: (gate as OperatorGrant).operatorId,
                            target_operator_id: body.operator_id, target_did_hash: sha256(did!), granted_tier: cmd.tier });
                    }
                } else {
                    const liveIds = [...m.rows.values()].map((r) => r.operatorId);
                    const id = cmd.live && liveIds.length > 0 ? liveIds[cmd.target % liveIds.length]!
                        : m.seenIds[cmd.target] ?? `op:99999999-9999-4999-8999-${String(cmd.target).padStart(12, '0')}`;
                    const res = await app.inject({ method: 'DELETE', url: `/api/v1/portal-manager/system-operators/${encodeURIComponent(id)}`, headers });
                    const hit = [...m.allow.entries()].find(([, g]) => g.operatorId === id);
                    if ('status' in gate) want = gate;
                    else if (!hit) want = { status: 404, error: 'not_found' };
                    else if (hit[1].source === 'env') want = { status: 403, error: 'super_user_fixed' };
                    else if (hit[1].source !== 'db') want = { status: 404, error: 'not_found' };
                    else want = { status: 200 };
                    expect(res.statusCode).toBe(want.status);
                    if (want.error) expect(res.json().error).toBe(want.error);
                    else {
                        m.allow.delete(hit![0]);
                        m.rows.delete(hit![0]);
                        m.events.push('operator.system_operator_removed');
                        const e = audit.at(audit.length - 1)!;
                        expect(e.eventType).toBe('operator.system_operator_removed');
                        expect(e.payload).toEqual({ tier: 'H5', action: 'removed', operator_id: (gate as OperatorGrant).operatorId,
                            target_operator_id: id, target_did_hash: sha256(hit![0]), granted_tier: hit![1].tier });
                    }
                }
                // P-SYSOPS-01/04: a refused call writes nothing.
                if (want.status !== 200 || cmd.k === 'list') {
                    expect([...allow.entries()]).toEqual(before.allow);
                    expect(JSON.stringify(await store.list('genesis'))).toBe(before.rows);
                    expect(audit.length).toBe(before.audit);
                }
                // The live map, the table and the chain are the model's, after every call.
                expect(new Map(allow)).toEqual(m.allow);
                const rows = await store.list('genesis');
                expect(new Map(rows.map((r) => [r.did, { operatorId: r.operatorId, tier: r.tier }]))).toEqual(m.rows);
                expect(audit.all().map((e) => e.eventType)).toEqual(m.events);
                // P-SYSOPS-02/05: env grants never change, and a restart rebuilds the same allowlist.
                for (const [d, g] of INITIAL) expect(allow.get(d)).toEqual(g);
                expect(mergeOperatorGrants(new Map(INITIAL), rows)).toEqual(allow);
            }
            expect(audit.verify().valid).toBe(true);
        }), opts);
    }, 600_000);
});

// ── Regression cases (named, not random) ────────────────────────────────────────────────────────

describe('system-operators routes — named cases', () => {
    it('a db user at tier 5 passes the ladder but cannot manage users; a super user then removes them', async () => {
        store = createInMemorySystemOperatorStore();
        audit = new AuditChain();
        allow = new Map(INITIAL);
        const s1 = { 'x-test-operator': ACC.S1 };
        const add = await app.inject({ method: 'POST', url: '/api/v1/portal-manager/system-operators', headers: s1, payload: { email: 'u1@x.io', tier: 5, note: 'n' } });
        expect(add.statusCode).toBe(200);
        const id = add.json().operator_id as string;
        const u1 = { 'x-test-operator': ACC.U1 };
        expect((await app.inject({ method: 'GET', url: '/api/v1/portal-manager/system-operators', headers: u1 })).json()).toEqual({ error: 'super_user_required' });
        expect((await app.inject({ method: 'DELETE', url: `/api/v1/portal-manager/system-operators/${id}`, headers: u1 })).statusCode).toBe(403);
        expect((await app.inject({ method: 'DELETE', url: `/api/v1/portal-manager/system-operators/${op(2)}`, headers: s1 })).json()).toEqual({ error: 'super_user_fixed' });
        // Counterexample kept (a guard broken on purpose): a super user removing itself is refused too.
        expect((await app.inject({ method: 'DELETE', url: `/api/v1/portal-manager/system-operators/${op(1)}`, headers: s1 })).json()).toEqual({ error: 'super_user_fixed' });
        expect((await app.inject({ method: 'DELETE', url: `/api/v1/portal-manager/system-operators/${id}`, headers: s1 })).json()).toEqual({ ok: true });
        expect(allow.has(ACC.U1)).toBe(false);
        expect(audit.length).toBe(2);
    });

    it('answers 503 when the Portal Manager is off', async () => {
        const off = Fastify({ logger: false });
        delete process.env.GRID_PORTAL_MANAGER_ENABLED;
        registerSystemOperatorRoutes(off, services);
        process.env.GRID_PORTAL_MANAGER_ENABLED = 'true';
        const res = await off.inject({ method: 'GET', url: '/api/v1/portal-manager/system-operators' });
        expect(res.statusCode).toBe(503);
        await off.close();
    });
});
