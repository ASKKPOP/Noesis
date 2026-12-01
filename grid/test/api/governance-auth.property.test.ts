/**
 * P-VOTEAUTH-01…03 (verification/PROPERTIES.md) on the real code: `resolveGovernanceActor`,
 * `ballotWindowOpen` and the three governance write routes with the in-memory store.
 *
 * The stateful test replays the actions of verification/tla/VoteAuth.tla — Open, Commit, Reveal,
 * Advance, Tally — in generated order, by generated callers, with bodies that claim any voter and
 * any tick, and checks after every step that the store holds exactly what a model that reads only
 * the verified caller and the Grid clock predicts.
 *
 * Generated inputs, seed printed (FC_SEED / PBT_SEED; PBT_RUNS). Correctness-critical: 10,000 runs.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import fc from 'fast-check';
import Fastify, { type FastifyInstance } from 'fastify';
import { AuditChain } from '../../src/audit/chain.js';
import { createInMemoryStore, type GovernanceStore } from '../../src/governance/store.js';
import { computeCommitHash } from '../../src/governance/commit-reveal.js';
import { registerGovernanceRoutes } from '../../src/api/governance/index.js';
import { ballotWindowOpen, resolveGovernanceActor, DID_REGEX } from '../../src/api/governance/_validation.js';
import type { DIDContext } from '../../src/api/preHandlers/types.js';

const SEED_ENV = process.env.FC_SEED ?? process.env.PBT_SEED;
const SEED = SEED_ENV !== undefined ? Number(SEED_ENV) : Date.now() % 2147483647;
const RUNS = Number(process.env.PBT_RUNS ?? 10000);
console.log(`[governance auth] seed=${SEED} runs=${RUNS}`);

// The registry: three live Nous, one deleted Nous. Everything else is unknown to it.
const LIVE = ['did:noesis:alice', 'did:noesis:bob', 'did:noesis:carol'];
const DELETED = 'did:noesis:dave';
const registry = {
    get: (did: string) => (LIVE.includes(did) ? { did, status: 'active' } : did === DELETED ? { did, status: 'deleted', deletedAtTick: 1 } : undefined),
    isTombstoned: (did: string) => did === DELETED,
};
const isLiveNous = (did: unknown): did is string => typeof did === 'string' && LIVE.includes(did);

const anyDid = fc.oneof(
    fc.constantFrom(...LIVE, DELETED, 'did:noesis:mallory', 'did:noesis:human:email:1', 'did:civic:noesis:alice', 'DID:NOESIS:ALICE', ' did:noesis:alice', '', 'alice'),
    fc.string(),
    fc.string({ unit: 'grapheme' }),
);
const tier = fc.oneof(fc.constantFrom('civic_member', 'visitor', 'human_visitor', 'government', 'anonymous', 'CIVIC_MEMBER', ''), fc.string());

describe('P-VOTEAUTH-01 / P-VOTEAUTH-02 resolveGovernanceActor', () => {
    it('gives an actor exactly for a civic-member credential of a live registered Nous, and it is that DID', () => {
        const caller = fc.oneof(
            fc.constant(null),
            fc.constant(undefined),
            fc.record({ tier, operatorDid: fc.oneof(anyDid, fc.anything()) }, { requiredKeys: ['tier'] }),
            fc.anything(),
        );
        fc.assert(fc.property(caller, (c) => {
            const r = resolveGovernanceActor(c as never, registry);
            const o = (c ?? {}) as { tier?: unknown; operatorDid?: unknown };
            const expected = typeof c === 'object' && c !== null && o.tier === 'civic_member'
                && typeof o.operatorDid === 'string' && DID_REGEX.test(o.operatorDid) && isLiveNous(o.operatorDid);
            expect(r.ok).toBe(expected);
            if (r.ok) expect(r.did).toBe(o.operatorDid);
            else expect([403, 404, 410]).toContain(r.status);
        }), { seed: SEED, numRuns: RUNS });
    });
});

describe('P-VOTEAUTH-03 ballotWindowOpen', () => {
    it('is open exactly when the proposal is open and the tick is not past the deadline', () => {
        const n = fc.oneof(fc.integer({ min: -3, max: 6 }), fc.constantFrom(0, 1, -1, 2 ** 31 - 1, 2 ** 31, Number.MAX_SAFE_INTEGER), fc.integer());
        fc.assert(fc.property(fc.oneof(fc.constantFrom('open', 'tallied', 'OPEN', ''), fc.string()), n, n, (status, deadline, tick) => {
            expect(ballotWindowOpen({ status, deadline_tick: deadline }, tick)).toBe(status === 'open' && tick <= deadline);
        }), { seed: SEED, numRuns: RUNS });
    });
});

// ── Stateful: the TLA+ actions against the real routes ──────────────────────

type Caller = { ctx: DIDContext | null; actor: string | null };
const CALLERS: Caller[] = [
    ...LIVE.map((did) => ({ ctx: { did: `did:civic:noesis:${did.slice(11)}`, tier: 'civic_member' as const, operatorDid: did }, actor: did })),
    { ctx: { did: 'did:civic:noesis:dave', tier: 'civic_member', operatorDid: DELETED }, actor: null },
    { ctx: { did: 'did:civic:noesis:mallory', tier: 'civic_member', operatorDid: 'did:noesis:mallory' }, actor: null },
    { ctx: { did: 'did:civic:noesis:human:1', tier: 'civic_member', operatorDid: 'did:noesis:human:email:1' }, actor: null },
    { ctx: { did: 'did:civic:noesis:x', tier: 'civic_member' }, actor: null },
    { ctx: { did: 'did:noesis:human:email:1', tier: 'human_visitor', operatorDid: 'did:noesis:human:email:1' }, actor: null },
    // A visitor pass held by a real Nous DID is still not a Civic-DID.
    { ctx: { did: LIVE[0], tier: 'visitor' }, actor: null },
    { ctx: null, actor: null },
];
const NONCES = ['00000000000000000000000000000000', 'ffffffffffffffffffffffffffffffff'];
const CHOICES = ['yes', 'no', 'abstain'] as const;

// Mostly live Nous, so sequences get far enough to hold ballots; outsiders on about a third of requests.
const callerIx = fc.oneof({ weight: 2, arbitrary: fc.nat({ max: LIVE.length - 1 }) }, { weight: 1, arbitrary: fc.nat({ max: CALLERS.length - 1 }) });
const claim = fc.constantFrom(...LIVE, DELETED, 'did:noesis:mallory');
const claimTick = fc.oneof(fc.constantFrom(0, -1, 1), fc.integer({ min: -5, max: 50 }));
// Which proposal: 0, 1, or one that does not exist. Deadlines are near and the clock moves often,
// so runs reach "past the deadline" and "tallied".
const slot = fc.constantFrom(0, 0, 0, 1, 2);

const action = fc.oneof(
    { weight: 2, arbitrary: fc.record({ t: fc.constant('open' as const), c: callerIx, claim, claimTick, ahead: fc.constantFrom(-1, 0, 1, 1, 2, 2, 3) }) },
    { weight: 5, arbitrary: fc.record({ t: fc.constant('commit' as const), c: callerIx, p: slot, claim, claimTick, choice: fc.constantFrom(...CHOICES), nonce: fc.constantFrom(...NONCES), hashFor: fc.constantFrom('self' as const, 'self' as const, 'self' as const, 'claim' as const) }) },
    { weight: 4, arbitrary: fc.record({ t: fc.constant('reveal' as const), c: callerIx, p: slot, claim, claimTick, choice: fc.constantFrom(...CHOICES), nonce: fc.constantFrom(...NONCES), secret: fc.constantFrom('mine' as const, 'mine' as const, 'claimed' as const, 'guess' as const) }) },
    { weight: 3, arbitrary: fc.record({ t: fc.constant('advance' as const) }) },
    { weight: 2, arbitrary: fc.record({ t: fc.constant('tally' as const), p: slot }) },
);

interface ModelBallot { hash: string; tick: number; revealed: boolean; choice: string | null; revealTick: number | null; secret: { choice: string; nonce: string } }
interface ModelProposal { id: string; proposer: string; openedAt: number; deadline: number; open: boolean; ballots: Map<string, ModelBallot> }

describe('P-VOTEAUTH-01…03 the governance write routes, as a sequence', () => {
    let app: FastifyInstance;
    let store: GovernanceStore;
    let ctx: DIDContext | null = null;
    let tick = 0;

    beforeAll(async () => {
        app = Fastify({ logger: false });
        app.addHook('onRequest', async (req) => { req.didContext = ctx; });
        await registerGovernanceRoutes(app, {
            audit: new AuditChain(),
            // The routes read the store through this object, so each run can start from an empty one.
            store: new Proxy({} as GovernanceStore, { get: (_t, k) => (store as unknown as Record<string | symbol, unknown>)[k] }),
            registry,
            logos: { addLaw: () => {}, activeLaws: () => [] },
            currentTick: () => tick,
        });
        await app.ready();
    });
    afterAll(async () => { await app.close(); });

    it('the store always equals a model that reads only the verified caller and the Grid clock', async () => {
        // Most runs start with a proposal a live Nous opened, so the ballot actions have something to
        // act on; the rest start empty and must open one themselves.
        const firstOpen = fc.option(fc.record({ c: fc.nat({ max: LIVE.length - 1 }), ahead: fc.constantFrom(1, 2, 3) }), { freq: 5 });
        await fc.assert(fc.asyncProperty(firstOpen, fc.array(action, { minLength: 1, maxLength: 24 }), async (first, actions) => {
            store = createInMemoryStore('test-grid');
            tick = 0;
            const model: ModelProposal[] = [];
            const idOf = (p: number): string => model[p]?.id ?? 'no-such-proposal';
            if (first) {
                ctx = CALLERS[first.c].ctx;
                const res = await app.inject({ method: 'POST', url: '/api/v1/governance/proposals', payload: { body_text: 'first law', deadline_tick: first.ahead } });
                expect(res.statusCode).toBe(201);
                model.push({ id: JSON.parse(res.body).proposal_id, proposer: LIVE[first.c], openedAt: 0, deadline: first.ahead, open: true, ballots: new Map() });
            }

            for (const a of actions) {
                if (a.t === 'advance') { tick += 1; continue; }
                if (a.t === 'tally') {
                    const m = model[a.p];
                    if (m && m.open && tick >= m.deadline) {
                        await store.updateProposalTallied({ proposal_id: m.id, outcome: 'rejected', tallied_at_tick: tick });
                        m.open = false;
                    }
                    continue;
                }
                const who = CALLERS[a.c];
                ctx = who.ctx;
                if (a.t === 'open') {
                    const deadline = tick + a.ahead;
                    const res = await app.inject({
                        method: 'POST', url: '/api/v1/governance/proposals',
                        payload: { proposer_did: a.claim, body_text: `law ${model.length}`, deadline_tick: deadline, opened_at_tick: a.claimTick },
                    });
                    const ok = who.actor !== null && model.length < 2 && deadline > tick && deadline > 0;
                    if (model.length < 2) expect(res.statusCode === 201).toBe(ok);
                    if (res.statusCode === 201) {
                        expect(who.actor).not.toBeNull();
                        model.push({ id: JSON.parse(res.body).proposal_id, proposer: who.actor as string, openedAt: tick, deadline, open: true, ballots: new Map() });
                    }
                } else if (a.t === 'commit') {
                    const m = model[a.p];
                    const hash = computeCommitHash(a.choice, a.nonce, a.hashFor === 'self' && who.actor ? who.actor : a.claim);
                    const res = await app.inject({
                        method: 'POST', url: `/api/v1/governance/proposals/${idOf(a.p)}/ballots/commit`,
                        payload: { voter_did: a.claim, commit_hash: hash, committed_at_tick: a.claimTick },
                    });
                    const ok = who.actor !== null && m !== undefined && m.open && tick <= m.deadline && !m.ballots.has(who.actor);
                    expect(res.statusCode === 201).toBe(ok);
                    if (ok) m.ballots.set(who.actor as string, { hash, tick, revealed: false, choice: null, revealTick: null, secret: { choice: a.choice, nonce: a.nonce } });
                } else {
                    const m = model[a.p];
                    const mine = who.actor !== null && m !== undefined ? m.ballots.get(who.actor) : undefined;
                    // The reveal opens the caller's own commit, or the commit of the voter the body
                    // names (an attempt to reveal for someone else), or is a guess.
                    const known = a.secret === 'mine' ? mine : a.secret === 'claimed' ? m?.ballots.get(a.claim) : undefined;
                    const choice = known ? known.secret.choice : a.choice;
                    const nonce = known ? known.secret.nonce : a.nonce;
                    const res = await app.inject({
                        method: 'POST', url: `/api/v1/governance/proposals/${idOf(a.p)}/ballots/reveal`,
                        payload: { voter_did: a.claim, choice, nonce, revealed_at_tick: a.claimTick },
                    });
                    const ok = mine !== undefined && m !== undefined && m.open && tick <= m.deadline
                        && mine.hash === computeCommitHash(choice, nonce, who.actor as string);
                    expect(res.statusCode === 201).toBe(ok);
                    if (ok && mine) { mine.revealed = true; mine.choice = choice; mine.revealTick = tick; }
                }

                // After every step: the store is exactly the model.
                for (const m of model) {
                    const row = await store.getProposal(m.id);
                    expect(row?.proposer_did).toBe(m.proposer);            // P-VOTEAUTH-01
                    expect(isLiveNous(row?.proposer_did)).toBe(true);      // P-VOTEAUTH-02
                    expect(row?.opened_at_tick).toBe(m.openedAt);          // P-VOTEAUTH-03
                    expect(row?.status).toBe(m.open ? 'open' : 'tallied');
                    const voters = (await store.getCommittedDidsForProposal(m.id)).slice().sort();
                    expect(voters).toEqual([...m.ballots.keys()].sort());  // P-VOTEAUTH-01, P-VOTEAUTH-02
                    for (const [did, b] of m.ballots) {
                        const r = await store.getBallot(m.id, did);
                        expect(isLiveNous(did)).toBe(true);                // P-VOTEAUTH-02
                        expect(r?.commit_hash).toBe(b.hash);
                        expect(r?.committed_tick).toBe(b.tick);            // P-VOTEAUTH-03
                        expect((r?.committed_tick ?? Infinity) <= m.deadline).toBe(true);
                        expect(r?.revealed === 1).toBe(b.revealed);
                        expect(r?.choice ?? null).toBe(b.choice);
                        expect(r?.revealed_tick ?? null).toBe(b.revealTick);
                    }
                }
            }
        }), { seed: SEED, numRuns: RUNS });
    }, 600_000);
});
