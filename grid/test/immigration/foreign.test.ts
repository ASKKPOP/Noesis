/**
 * Task C1 (D-V3-48, design §5.3) — foreign passport confirmation across two in-process Grids,
 * `genesis` and `testgrid`. Genesis's border asks, through the Portal relay, the Grid holding a
 * passport's citizenship to confirm which Grid, the kind, and whether it is in force.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { MAX_CITIZEN_ANSWER_BYTES, createForeignConfirmer, tryPassportKindOf, type ForeignConfirmer } from '../../src/immigration/foreign.js';
import { RELAY_MAX_PER_MINUTE } from '../../src/api/routes/portal-cross-grid.js';
import { lookupPolicy } from '../../src/api/policy.js';
import { isPrivateGateExempt } from '../../src/api/preHandlers/privateGridGate.js';
import { MemCivicStore, inProcessFetch, makeGrid } from './two-grids.js';

const GENESIS_URL = 'http://genesis.test';
const TESTGRID_URL = 'http://testgrid.test';
const NOUS = 'did:noesis:nous:wanderer';
const HUMAN = 'did:noesis:human:0xvisitor';

function world(opts: { timeoutMs?: number; fetchOverride?: typeof fetch } = {}) {
    const store = new MemCivicStore();
    const testgrid = makeGrid('testgrid', store);
    const grids: Record<string, FastifyInstance> = { [TESTGRID_URL]: testgrid };
    const confirmer: ForeignConfirmer = createForeignConfirmer({
        portalGrids: async () => [{ name: 'genesis', baseUrl: GENESIS_URL }, { name: 'testgrid', baseUrl: TESTGRID_URL }],
        fetch: opts.fetchOverride ?? inProcessFetch(grids),
        timeoutMs: opts.timeoutMs ?? 3000,
    });
    const genesis = makeGrid('genesis', store, confirmer);
    grids[GENESIS_URL] = genesis;
    return { store, genesis, testgrid, confirmer };
}

async function relay(genesis: FastifyInstance, body: unknown) {
    return genesis.inject({ method: 'POST', url: '/portal/api/v1/cross-grid/identity/confirm', payload: body as object });
}

afterEach(() => { vi.useRealTimers(); });

describe('issuing Grid answers yes/no + kind only', () => {
    it('a testgrid citizen: in_force true with its kind; nothing else in the body', async () => {
        const { store, testgrid } = world();
        store.join('testgrid', NOUS);
        const res = await testgrid.inject({ method: 'GET', url: `/api/v1/immigration/citizen/${encodeURIComponent(NOUS)}` });
        expect(res.statusCode).toBe(200);
        expect(res.json()).toEqual({ grid: 'testgrid', in_force: true, kind: 'nous' });
    });
    it('not a citizen (none, or revoked): in_force false, kind null', async () => {
        const { store, testgrid } = world();
        const none = await testgrid.inject({ method: 'GET', url: `/api/v1/immigration/citizen/${HUMAN}` });
        expect(none.json()).toEqual({ grid: 'testgrid', in_force: false, kind: null });
        store.join('testgrid', HUMAN);
        store.revoke('testgrid', HUMAN);
        const revoked = await testgrid.inject({ method: 'GET', url: `/api/v1/immigration/citizen/${HUMAN}` });
        expect(revoked.json()).toEqual({ grid: 'testgrid', in_force: false, kind: null });
    });
    it('a frozen citizen is not in force; any frozen value but exactly 0 counts as frozen (fail closed)', async () => {
        const { store, testgrid } = world();
        store.join('testgrid', NOUS);
        for (const frozen of [1, '1', 2, null, undefined, true, 'yes']) {
            store.setFrozen('testgrid', NOUS, frozen);
            const res = await testgrid.inject({ method: 'GET', url: `/api/v1/immigration/citizen/${NOUS}` });
            expect(res.json(), String(frozen)).toEqual({ grid: 'testgrid', in_force: false, kind: null });
        }
        store.setFrozen('testgrid', NOUS, 0);
        expect((await testgrid.inject({ method: 'GET', url: `/api/v1/immigration/citizen/${NOUS}` })).json().in_force).toBe(true);
    });
    it('a malformed DID is 400 (A\'s EXISTENCE_DID_RE: did:noesis:nous::x too); a registry failure is 503 (fail closed)', async () => {
        const { store, testgrid } = world();
        expect((await testgrid.inject({ method: 'GET', url: '/api/v1/immigration/citizen/did:noesis:sophia' })).statusCode).toBe(400);
        expect((await testgrid.inject({ method: 'GET', url: '/api/v1/immigration/citizen/did:noesis:nous::x' })).statusCode).toBe(400);
        store.failing = true;
        expect((await testgrid.inject({ method: 'GET', url: `/api/v1/immigration/citizen/${NOUS}` })).statusCode).toBe(503);
    });
    it('is outside-class: public policy and open on a private Grid', () => {
        expect(lookupPolicy('GET', '/api/v1/immigration/citizen/:existenceDid')).toBe('public');
        expect(lookupPolicy('POST', '/portal/api/v1/cross-grid/identity/confirm')).toBe('public');
        expect(isPrivateGateExempt(`/api/v1/immigration/citizen/${NOUS}`)).toBe(true);
    });
});

describe('Portal relay: POST /portal/api/v1/cross-grid/identity/confirm', () => {
    it('a testgrid citizen is confirmed', async () => {
        const { store, genesis } = world();
        store.join('testgrid', NOUS);
        const res = await relay(genesis, { existence_did: NOUS, grid_name: 'testgrid', kind: 'nous' });
        expect(res.statusCode).toBe(200);
        expect(res.json()).toEqual({ ok: true, grid: 'testgrid', kind: 'nous' });
    });
    it('citizen of genesis but claimed testgrid → not_citizen', async () => {
        const { store, genesis } = world();
        store.join('genesis', NOUS);
        expect((await relay(genesis, { existence_did: NOUS, grid_name: 'testgrid', kind: 'nous' })).json())
            .toEqual({ ok: false, reason: 'not_citizen' });
    });
    it('join → freeze → confirm refuses (not_citizen); unfreeze confirms again', async () => {
        const { store, genesis } = world();
        store.join('testgrid', NOUS);
        store.setFrozen('testgrid', NOUS, 1);
        expect((await relay(genesis, { existence_did: NOUS, grid_name: 'testgrid', kind: 'nous' })).json())
            .toEqual({ ok: false, reason: 'not_citizen' });
        store.setFrozen('testgrid', NOUS, 0);
        expect((await relay(genesis, { existence_did: NOUS, grid_name: 'testgrid', kind: 'nous' })).json().ok).toBe(true);
    });
    it('an answer over 4 KiB is issuer_unreachable', async () => {
        const big = { grid: 'testgrid', in_force: true, kind: 'nous', pad: 'x'.repeat(MAX_CITIZEN_ANSWER_BYTES) };
        for (const withLength of [true, false]) {
            const f = (async () => {
                const text = JSON.stringify(big);
                const body = withLength ? text : new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode(text)); c.close(); } });
                return new Response(body, { status: 200 });
            }) as unknown as typeof fetch;
            const c = createForeignConfirmer({ portalGrids: async () => [{ name: 'testgrid', baseUrl: TESTGRID_URL }], fetch: f, timeoutMs: 3000 });
            expect(await c.confirm(NOUS, 'testgrid', 'nous')).toEqual({ ok: false, reason: 'issuer_unreachable' });
        }
    });
    it(`the relay is rate-limited per IP (${RELAY_MAX_PER_MINUTE}/min) → 429 with Retry-After`, async () => {
        const { genesis } = world();
        const body = { existence_did: NOUS, grid_name: 'testgrid', kind: 'nous' };
        for (let i = 0; i < RELAY_MAX_PER_MINUTE; i++) expect((await relay(genesis, body)).statusCode).toBe(200);
        const over = await relay(genesis, body);
        expect(over.statusCode).toBe(429);
        expect(Number(over.headers['retry-after'])).toBeGreaterThan(0);
        const other = await genesis.inject({ method: 'POST', url: '/portal/api/v1/cross-grid/identity/confirm', payload: body, remoteAddress: '10.0.0.9' });
        expect(other.statusCode).toBe(200);
    });
    it('kind differs from the passport → mismatch', async () => {
        const { store, genesis } = world();
        store.join('testgrid', NOUS);
        expect((await relay(genesis, { existence_did: NOUS, grid_name: 'testgrid', kind: 'human' })).json())
            .toEqual({ ok: false, reason: 'mismatch' });
    });
    it('issuer answers for a different Grid than claimed → mismatch', async () => {
        const store = new MemCivicStore();
        store.join('imposter', NOUS);
        const imposter = makeGrid('imposter', store);
        const confirmer = createForeignConfirmer({
            portalGrids: async () => [{ name: 'testgrid', baseUrl: TESTGRID_URL }],
            fetch: inProcessFetch({ [TESTGRID_URL]: imposter }),
            timeoutMs: 3000,
        });
        expect(await confirmer.confirm(NOUS, 'testgrid', 'nous')).toEqual({ ok: false, reason: 'mismatch' });
    });
    it('unknown Grid → issuer_unreachable', async () => {
        const { store, genesis } = world();
        store.join('testgrid', NOUS);
        expect((await relay(genesis, { existence_did: NOUS, grid_name: 'marsgrid', kind: 'nous' })).json())
            .toEqual({ ok: false, reason: 'issuer_unreachable' });
    });
    it('the issuer never answers → issuer_unreachable after timeoutMs (3000)', async () => {
        vi.useFakeTimers();
        let aborted = false;
        const hanging = ((_u: unknown, init?: RequestInit) => new Promise<Response>((_res, rej) => {
            init?.signal?.addEventListener('abort', () => { aborted = true; rej(new DOMException('aborted', 'AbortError')); });
        })) as typeof fetch;
        const { confirmer } = world({ fetchOverride: hanging, timeoutMs: 3000 });
        let settled: unknown = 'pending';
        const p = confirmer.confirm(NOUS, 'testgrid', 'nous').then((r) => { settled = r; });
        await vi.advanceTimersByTimeAsync(2999);
        expect(settled).toBe('pending');
        await vi.advanceTimersByTimeAsync(1);
        await p;
        expect(settled).toEqual({ ok: false, reason: 'issuer_unreachable' });
        expect(aborted).toBe(true);
    });
    it('issuer registry down (503), network error, or the Portal Grid list throws → issuer_unreachable', async () => {
        const { store, genesis } = world();
        store.join('testgrid', NOUS);
        store.failing = true;
        expect((await relay(genesis, { existence_did: NOUS, grid_name: 'testgrid', kind: 'nous' })).json())
            .toEqual({ ok: false, reason: 'issuer_unreachable' });
        const down = createForeignConfirmer({ portalGrids: async () => { throw new Error('portal down'); }, fetch: inProcessFetch({}), timeoutMs: 3000 });
        expect(await down.confirm(NOUS, 'testgrid', 'nous')).toEqual({ ok: false, reason: 'issuer_unreachable' });
        const refused = createForeignConfirmer({ portalGrids: async () => [{ name: 'testgrid', baseUrl: TESTGRID_URL }], fetch: inProcessFetch({}), timeoutMs: 3000 });
        expect(await refused.confirm(NOUS, 'testgrid', 'nous')).toEqual({ ok: false, reason: 'issuer_unreachable' });
    });
    it('a bad body is 400', async () => {
        const { genesis } = world();
        expect((await relay(genesis, { existence_did: NOUS, grid_name: 'testgrid', kind: 'robot' })).statusCode).toBe(400);
        expect((await relay(genesis, { grid_name: 'testgrid', kind: 'nous' })).statusCode).toBe(400);
    });
});

describe('a single real Grid (v3.0 prod wiring: no foreignConfirmer)', () => {
    it('every foreign confirmation is issuer_unreachable, even for a claim naming the Grid itself', async () => {
        const store = new MemCivicStore();
        store.join('genesis', NOUS);
        const genesis = makeGrid('genesis', store);
        for (const grid_name of ['testgrid', 'genesis', 'Moon']) {
            for (const [did, kind] of [[NOUS, 'nous'], [HUMAN, 'human']] as const) {
                const res = await relay(genesis, { existence_did: did, grid_name, kind });
                expect(res.statusCode).toBe(200);
                expect(res.json()).toEqual({ ok: false, reason: 'issuer_unreachable' });
            }
        }
    });
    it('marketplace stays 503 and federated audit stays dormant', async () => {
        const genesis = makeGrid('genesis', new MemCivicStore());
        const mk = await genesis.inject({ method: 'POST', url: '/portal/api/v1/cross-grid/marketplace/quote', payload: {} });
        expect(mk.statusCode).toBe(503);
        expect(mk.json().error).toBe('not_yet_active');
        expect((await genesis.inject({ method: 'GET', url: '/portal/api/v1/audit/cross-grid' })).json().dormant).toBe(true);
    });
});

describe('tryPassportKindOf', () => {
    it('reads the kind from a passport DID; anything else is null', () => {
        expect(tryPassportKindOf(NOUS)).toBe('nous');
        expect(tryPassportKindOf(HUMAN)).toBe('human');
        expect(tryPassportKindOf('did:noesis:sophia')).toBeNull();
        expect(tryPassportKindOf('did:civic:noesis:nous:x')).toBeNull();
        expect(tryPassportKindOf(`did:noesis:nous:${'a'.repeat(300)}`)).toBeNull();
    });
});
