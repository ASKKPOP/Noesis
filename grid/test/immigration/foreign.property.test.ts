/**
 * Task C1 (D-V3-48, design §5.3) — foreign passport confirmation. Correctness-critical (Civic-DID
 * standing at a border): 10,000 cases × 10 seeds. FC_SEED or random, printed. PBT_RUNS overrides.
 *
 * P-IMM-02 — a foreign confirmation is `ok:true` only when the issuing Grid answered `in_force:true`
 * with the same kind (and for the claimed Grid); every other answer, or no answer, refuses.
 * verification/PROPERTIES.md · verification/lean/Verification/ForeignConfirm.lean · TLA+ in B5.
 *
 * Only I/O is replaced: the Portal Grid list, `fetch` (generated issuer behaviour, including hostile
 * bodies, errors and hangs), and the civic registry table. The confirmer and the routes are real.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { MAX_CITIZEN_ANSWER_BYTES, createForeignConfirmer, type ForeignResult, type PassportKind } from '../../src/immigration/foreign.js';
import { EXISTENCE_DID_RE } from '../../src/util/id-patterns.js';
import { MemCivicStore, inProcessFetch, makeGrid } from './two-grids.js';

const SEED = process.env.FC_SEED ? Number(process.env.FC_SEED) : Math.floor(Math.random() * 2 ** 31);
const RUNS = process.env.PBT_RUNS ? Number(process.env.PBT_RUNS) : 10_000;
console.log(`[foreign-confirm properties] seed=${SEED} runs=${RUNS}`);
const opts = { seed: SEED, numRuns: RUNS };

const KINDS: readonly PassportKind[] = ['nous', 'human'];
const kindArb = fc.constantFrom<PassportKind>(...KINDS);
const gridNameArb = fc.oneof(
    fc.constantFrom('testgrid', 'TestGrid', 'TESTGRID', 'genesis', 'Genesis', 'moon', ''),
    fc.string({ maxLength: 12 }),
    fc.string({ unit: 'grapheme', maxLength: 6 }),
);
const didArb = fc.oneof(
    { weight: 16, arbitrary: fc.tuple(fc.constantFrom('nous', 'human'), fc.stringMatching(/^[a-z0-9_-][a-z0-9_:-]{0,19}$/)).map(([k, id]) => `did:noesis:${k}:${id}`) },
    fc.tuple(fc.constantFrom('nous', 'human', 'NOUS', 'Human'), fc.stringMatching(/^[a-z0-9_:-]{1,20}$/)).map(([k, id]) => `did:noesis:${k}:${id}`),
    fc.constantFrom('did:noesis:sophia', 'did:civic:noesis:nous:x', 'did:noesis:system:treasury', '', 'did:noesis:nous:'),
    fc.string({ maxLength: 30 }),
    fc.stringMatching(/^[a-z0-9]{250,260}$/).map((s) => `did:noesis:nous:${s}`),
);
/** What the issuing Grid's body could be: the right shape with any values, near-misses, or junk. */
const bodyArb: fc.Arbitrary<unknown> = fc.oneof(
    fc.record({ grid: gridNameArb, in_force: fc.boolean(), kind: fc.constantFrom<unknown>('nous', 'human', null) }),
    fc.record({ grid: gridNameArb, in_force: fc.constantFrom<unknown>('true', 1, 0, null, undefined), kind: kindArb }),
    fc.record({ grid: gridNameArb, in_force: fc.boolean(), kind: fc.constantFrom<unknown>('Nous', 'robot', 1, undefined) }),
    fc.anything(),
);
type Behaviour =
    | { t: 'reject' }
    | { t: 'hang' }
    | { t: 'status'; status: number; body: unknown }
    | { t: 'text'; text: string }
    | { t: 'big'; pad: number };
const behaviourArb: fc.Arbitrary<Behaviour> = fc.oneof(
    { arbitrary: fc.constant<Behaviour>({ t: 'reject' }), weight: 1 },
    { arbitrary: fc.constant<Behaviour>({ t: 'hang' }), weight: 1 },
    { arbitrary: fc.record({ t: fc.constant('status' as const), status: fc.constantFrom(200, 200, 200, 201, 204, 400, 404, 500, 503), body: bodyArb }), weight: 6 },
    { arbitrary: fc.record({ t: fc.constant('text' as const), text: fc.string({ maxLength: 20 }) }), weight: 1 },
    { arbitrary: fc.record({ t: fc.constant('big' as const), pad: fc.integer({ min: MAX_CITIZEN_ANSWER_BYTES - 60, max: MAX_CITIZEN_ANSWER_BYTES * 2 }) }), weight: 1 },
);
const listArb = fc.oneof(
    fc.constant<'throws'>('throws'),
    fc.array(fc.record({ name: gridNameArb, baseUrl: fc.constantFrom('http://a.test', 'http://b.test/', 'http://c.test') }), { maxLength: 4 }),
);

/** The oracle: P-IMM-02 stated directly over what was generated, independently of the code. */
function expected(did: string, claimedGrid: string, claimedKind: PassportKind, list: 'throws' | { name: string; baseUrl: string }[], b: Behaviour): ForeignResult {
    // The DID rule is Area A's (P-IMM-01 side); this property takes it as given.
    const m = EXISTENCE_DID_RE.exec(did);
    const didKind = did.length <= 255 && m ? (m[1]!.toLowerCase() as PassportKind) : null;
    if (didKind !== claimedKind) return { ok: false, reason: 'mismatch' };
    if (list === 'throws') return { ok: false, reason: 'issuer_unreachable' };
    const issuer = list.find((g) => g.name.toLowerCase() === claimedGrid.toLowerCase());
    if (!issuer) return { ok: false, reason: 'issuer_unreachable' };
    // A well-formed, confirming answer padded to `pad`: over 4 KiB = unreachable, else confirmed.
    if (b.t === 'big') {
        const size = new TextEncoder().encode(bigBody(claimedGrid, claimedKind, b.pad)).byteLength;
        return size > MAX_CITIZEN_ANSWER_BYTES ? { ok: false, reason: 'issuer_unreachable' } : { ok: true, grid: claimedGrid, kind: claimedKind };
    }
    if (b.t !== 'status' || b.status !== 200) return { ok: false, reason: 'issuer_unreachable' };
    const body = b.body as Record<string, unknown> | null;
    const wellFormed = typeof body === 'object' && body !== null && !Array.isArray(body)
        && typeof body['grid'] === 'string' && typeof body['in_force'] === 'boolean'
        && (body['kind'] === null || body['kind'] === 'nous' || body['kind'] === 'human');
    // JSON round trip: what the wire can carry (undefined fields vanish, -0 → 0, etc.).
    if (!wellFormed) return { ok: false, reason: 'issuer_unreachable' };
    if ((body['grid'] as string).toLowerCase() !== claimedGrid.toLowerCase()) return { ok: false, reason: 'mismatch' };
    if (body['in_force'] !== true) return { ok: false, reason: 'not_citizen' };
    if (body['kind'] !== claimedKind) return { ok: false, reason: 'mismatch' };
    return { ok: true, grid: claimedGrid, kind: claimedKind };
}

function bigBody(grid: string, kind: PassportKind, pad: number): string {
    return JSON.stringify({ grid, in_force: true, kind, pad: 'x'.repeat(pad) });
}

function fakeFetch(b: Behaviour, calls: { n: number }, claimedGrid: string, claimedKind: PassportKind): typeof fetch {
    return ((_url: unknown, init?: RequestInit) => {
        calls.n++;
        switch (b.t) {
            case 'reject': return Promise.reject(new TypeError('fetch failed'));
            case 'hang': return new Promise<Response>((_r, rej) => init?.signal?.addEventListener('abort', () => rej(new DOMException('aborted', 'AbortError'))));
            case 'text': return Promise.resolve(new Response(b.text, { status: 200 }));
            case 'big': {
                // Streamed, with no content-length, so the cap is enforced while reading.
                const bytes = new TextEncoder().encode(bigBody(claimedGrid, claimedKind, b.pad));
                return Promise.resolve(new Response(new ReadableStream({ start(c) { for (let i = 0; i < bytes.length; i += 1000) c.enqueue(bytes.slice(i, i + 1000)); c.close(); } }), { status: 200 }));
            }
            case 'status': {
                const text = JSON.stringify(b.body);
                return Promise.resolve(new Response(b.status === 204 ? null : (text ?? 'null'), { status: b.status }));
            }
        }
    }) as typeof fetch;
}

/** Normalise a generated body through JSON, as the wire does, so the oracle sees what the code sees. */
function wire(b: Behaviour): Behaviour {
    if (b.t !== 'status') return b;
    const text = JSON.stringify(b.body);
    return { ...b, body: text === undefined ? undefined : JSON.parse(text) };
}

describe('P-IMM-02: ok:true only when the issuing Grid answered in_force:true with the same kind', () => {
    it('P-IMM-02 — the confirmer agrees with the oracle on generated issuers, answers and claims', async () => {
        const seen = { ok: 0, issuer_unreachable: 0, not_citizen: 0, mismatch: 0 };
        // Bias toward the interesting case: the claimed Grid listed and the body naming it.
        const bias = fc.record({ list: fc.boolean(), name: fc.boolean(), kind: fc.boolean(), agree: fc.constantFrom('yes', 'no', 'raw') });
        await fc.assert(fc.asyncProperty(didArb, gridNameArb, kindArb, listArb, behaviourArb, bias, async (did, claimedGrid, kind0, list0, raw0, bias) => {
            const didKind = /^did:noesis:human:/i.test(did) ? 'human' : 'nous';
            const claimedKind: PassportKind = bias.kind ? didKind : kind0;
            const list = list0 !== 'throws' && bias.list ? [...list0, { name: claimedGrid, baseUrl: 'http://claimed.test' }] : list0;
            const isObj = raw0.t === 'status' && typeof raw0.body === 'object' && raw0.body !== null && !Array.isArray(raw0.body);
            const raw: Behaviour = isObj && bias.name
                ? { ...raw0, status: 200, body: { ...((raw0 as { body: object }).body), grid: claimedGrid, ...(bias.agree === 'yes' ? { in_force: true, kind: claimedKind } : bias.agree === 'no' ? { in_force: false } : {}) } }
                : raw0;
            const b = wire(raw);
            const calls = { n: 0 };
            const confirmer = createForeignConfirmer({
                portalGrids: async () => { if (list === 'throws') throw new Error('portal down'); return list; },
                fetch: fakeFetch(b, calls, claimedGrid, claimedKind),
                timeoutMs: 2,
            });
            const got = await confirmer.confirm(did, claimedGrid, claimedKind);
            expect(got).toEqual(expected(did, claimedGrid, claimedKind, list, b));
            seen[got.ok ? 'ok' : got.reason]++;
            if (got.ok) {
                // The headline: ok only after the issuer itself said in_force:true with the same kind.
                const body = b.t === 'big' ? JSON.parse(bigBody(claimedGrid, claimedKind, b.pad)) : (b as { body: Record<string, unknown> }).body;
                expect(['status', 'big']).toContain(b.t);
                expect(body['in_force']).toBe(true);
                expect(body['kind']).toBe(claimedKind);
                expect(calls.n).toBe(1);
            }
        }), opts);
        console.log(`[foreign-confirm properties] outcomes ${JSON.stringify(seen)}`);
        // The generators must reach every outcome, the confirmed one included.
        for (const n of Object.values(seen)) expect(n).toBeGreaterThan(RUNS / 200);
    }, 600_000);

    it('P-IMM-02 — stateful: random Join / Revoke / Freeze / RegistryDown / Confirm sequences over two in-process Grids', async () => {
        const DIDS = ['did:noesis:nous:a', 'did:noesis:nous:b', 'did:noesis:human:c'] as const;
        const GRIDS = ['genesis', 'testgrid'] as const;
        const action = fc.oneof(
            fc.record({ t: fc.constant('join' as const), grid: fc.constantFrom(...GRIDS), did: fc.constantFrom(...DIDS) }),
            fc.record({ t: fc.constant('revoke' as const), grid: fc.constantFrom(...GRIDS), did: fc.constantFrom(...DIDS) }),
            fc.record({ t: fc.constant('down' as const), grid: fc.constantFrom(...GRIDS), on: fc.boolean() }),
            // Police freeze / unfreeze: the raw column, including surprise values (all but 0 = frozen).
            fc.record({ t: fc.constant('freeze' as const), grid: fc.constantFrom(...GRIDS), did: fc.constantFrom(...DIDS), frozen: fc.constantFrom<unknown>(0, 0, 1, 1, '1', 2, null, true) }),
            fc.record({ t: fc.constant('confirm' as const), did: fc.constantFrom(...DIDS), grid: fc.constantFrom('testgrid', 'TestGrid', 'genesis', 'marsgrid'), kind: kindArb }),
        );
        const seen = { ok: 0, issuer_unreachable: 0, not_citizen: 0, mismatch: 0 };
        await fc.assert(fc.asyncProperty(fc.array(action, { minLength: 1, maxLength: 12 }), async (actions) => {
            // Each Grid has its own registry, as two real Grids would.
            const stores = { genesis: new MemCivicStore(), testgrid: new MemCivicStore() };
            const apps: Record<string, FastifyInstance> = {};
            apps['http://testgrid.test'] = makeGrid('testgrid', stores.testgrid);
            const confirmer = createForeignConfirmer({
                portalGrids: async () => [{ name: 'genesis', baseUrl: 'http://genesis.test' }, { name: 'testgrid', baseUrl: 'http://testgrid.test' }],
                fetch: inProcessFetch(apps),
                timeoutMs: 1000,
            });
            const genesis = makeGrid('genesis', stores.genesis, confirmer);
            apps['http://genesis.test'] = genesis;
            // The model: active citizenships per Grid, and which registries are down.
            const active = { genesis: new Set<string>(), testgrid: new Set<string>() };
            const down = { genesis: false, testgrid: false };
            const frozen = { genesis: new Set<string>(), testgrid: new Set<string>() };
            for (const a of actions) {
                if (a.t === 'join') { stores[a.grid].join(a.grid, a.did); active[a.grid].add(a.did); frozen[a.grid].delete(a.did); }
                else if (a.t === 'freeze') {
                    if (stores[a.grid].rows.has(`${a.grid}\u0000${a.did}`)) {
                        stores[a.grid].setFrozen(a.grid, a.did, a.frozen);
                        if (a.frozen === 0) frozen[a.grid].delete(a.did); else frozen[a.grid].add(a.did);
                    }
                }
                else if (a.t === 'revoke') { stores[a.grid].revoke(a.grid, a.did); active[a.grid].delete(a.did); }
                else if (a.t === 'down') { stores[a.grid].failing = a.on; down[a.grid] = a.on; }
                else {
                    const res = await genesis.inject({ method: 'POST', url: '/portal/api/v1/cross-grid/identity/confirm', payload: { existence_did: a.did, grid_name: a.grid, kind: a.kind } });
                    const got = res.json() as ForeignResult;
                    const didKind: PassportKind = a.did.startsWith('did:noesis:human:') ? 'human' : 'nous';
                    const issuer = (GRIDS as readonly string[]).find((g) => g === a.grid.toLowerCase()) as (typeof GRIDS)[number] | undefined;
                    let want: ForeignResult;
                    if (didKind !== a.kind) want = { ok: false, reason: 'mismatch' };
                    else if (!issuer || down[issuer]) want = { ok: false, reason: 'issuer_unreachable' };
                    else if (!active[issuer].has(a.did) || frozen[issuer].has(a.did)) want = { ok: false, reason: 'not_citizen' };
                    else want = { ok: true, grid: a.grid, kind: a.kind };
                    expect(got).toEqual(want);
                    seen[got.ok ? 'ok' : got.reason]++;
                    // Invariant after every step: ok ⇒ the issuer holds an in-force citizenship of that kind now.
                    if (got.ok) expect(issuer && active[issuer].has(a.did) && !frozen[issuer].has(a.did) && didKind === a.kind).toBe(true);
                }
            }
        }), opts);
        console.log(`[foreign-confirm properties] stateful outcomes ${JSON.stringify(seen)}`);
        for (const n of Object.values(seen)) expect(n).toBeGreaterThan(RUNS / 200);
    }, 600_000);
});
