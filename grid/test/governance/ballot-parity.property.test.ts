/**
 * P-NOUSVOTE-01, P-NOUSVOTE-02, P-NOUSVOTE-03 — a Nous voting on its own (Brain action → NousRunner) is judged by the same
 * law as the HTTP governance routes. Two worlds get the same generated sequence of proposals,
 * commits, reveals and clock steps: one over the routes, one over the runner. After every step
 * their records must agree; the runner's batch tick (the Brain's) is generated and must not count.
 */
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import Fastify from 'fastify';
import { AuditChain } from '../../src/audit/chain.js';
import { createInMemoryStore } from '../../src/governance/store.js';
import { registerGovernanceRoutes } from '../../src/api/governance/index.js';
import { computeCommitHash } from '../../src/governance/commit-reveal.js';
import { NousRunner } from '../../src/integration/nous-runner.js';
import type { BrainAction } from '../../src/integration/types.js';
import type { BallotBoxDeps } from '../../src/governance/ballot-box.js';

const RUNS = Number(process.env['PBT_RUNS'] ?? 10_000);
const SEED = Number(process.env['PBT_SEED'] ?? (Math.random() * 2 ** 31) | 0);

// ada and bob are Nous of the Grid, cy is deleted, dee is not in the registry.
const NOUS = ['did:noesis:ada', 'did:noesis:nous:bob', 'did:noesis:cy', 'did:noesis:dee'] as const;
const registry = {
    get: (d: string) => (d === NOUS[3] ? undefined : { did: d, status: d === NOUS[2] ? 'deleted' : 'active' }),
    isTombstoned: (d: string) => d === NOUS[2],
};
const NONCE = ['0'.repeat(32), 'f'.repeat(32)];
const CHOICE = ['yes', 'no', 'abstain'] as const;

function world() {
    const clock = { tick: 1 };
    const deps: BallotBoxDeps = { audit: new AuditChain(), store: createInMemoryStore('g'), registry, currentTick: () => clock.tick };
    const ids: string[] = [];
    return { clock, deps, ids };
}
type World = ReturnType<typeof world>;

async function routesOf(w: World) {
    const app = Fastify();
    app.addHook('onRequest', async (req) => {
        const did = req.headers['x-test-nous'] as string;
        req.didContext = { did, tier: 'civic_member' };
    });
    await registerGovernanceRoutes(app, { ...w.deps, logos: { addLaw() {}, activeLaws: () => [] } });
    return app;
}

function runnerFor(did: string, deps: BallotBoxDeps) {
    return new NousRunner({
        nousDid: did, nousName: 'n', audit: deps.audit, governanceDeps: deps,
        bridge: { connected: false } as never, space: {} as never, registry: registry as never, economy: {} as never,
    });
}

/** The record, with each world's random proposal ids replaced by their order. */
function record(w: World): string {
    const out = w.deps.audit.all().map((e) => {
        const id = e.payload['proposal_id'] as string;
        if (e.eventType === 'proposal.opened') w.ids.includes(id) || w.ids.push(id);
        return [e.eventType, e.actorDid, { ...e.payload, proposal_id: w.ids.indexOf(id) }];
    });
    return JSON.stringify(out);
}

const junk = fc.oneof(fc.constant(undefined), fc.constant(null), fc.integer({ min: -2, max: 2 }), fc.string({ maxLength: 8 }), fc.constant({}));
const mostly = <T>(good: fc.Arbitrary<T>) => fc.oneof({ weight: 6, arbitrary: good }, { weight: 1, arbitrary: junk });
const who = fc.oneof({ weight: 12, arbitrary: fc.constant(0) }, { weight: 3, arbitrary: fc.constant(1) }, { weight: 1, arbitrary: fc.constantFrom(2, 3) });
const pct = fc.oneof({ weight: 20, arbitrary: fc.constant(undefined) }, { weight: 3, arbitrary: fc.integer({ min: 0, max: 101 }) }, { weight: 1, arbitrary: junk });
const which = fc.oneof({ weight: 8, arbitrary: fc.constant(0) }, { weight: 1, arbitrary: fc.integer({ min: 1, max: 3 }) });
const op = fc.oneof(
    { weight: 2, arbitrary: fc.record({
        kind: fc.constant('propose' as const), who,
        body_text: mostly(fc.oneof({ weight: 8, arbitrary: fc.constantFrom('a library', '법안 🌍') }, { weight: 1, arbitrary: fc.constantFrom('x'.repeat(32 * 1024 + 1), '') })),
        ahead: fc.oneof({ weight: 6, arbitrary: fc.integer({ min: 4, max: 20 }) }, { weight: 1, arbitrary: fc.integer({ min: -2, max: 3 }) }), quorum_pct: pct, supermajority_pct: pct,
    }) },
    { weight: 4, arbitrary: fc.record({ kind: fc.constant('commit' as const), who, p: which, c: fc.oneof({ weight: 4, arbitrary: fc.constant(0) }, { weight: 1, arbitrary: fc.nat(2) }), n: fc.oneof({ weight: 4, arbitrary: fc.constant(0) }, { weight: 1, arbitrary: fc.constant(1) }), badHash: fc.option(junk, { freq: 8 }) }) },
    // mostly one choice and nonce, so a reveal often matches what was committed
    { weight: 5, arbitrary: fc.record({
        kind: fc.constant('reveal' as const), who, p: which,
        choice: mostly(fc.oneof({ weight: 4, arbitrary: fc.constant(CHOICE[0]) }, { weight: 1, arbitrary: fc.constantFrom(...CHOICE) })),
        nonce: mostly(fc.oneof({ weight: 4, arbitrary: fc.constant(NONCE[0]!) }, { weight: 1, arbitrary: fc.constant(NONCE[1]!) })),
    }) },
    { weight: 1, arbitrary: fc.record({ kind: fc.constant('wait' as const), by: fc.oneof(fc.integer({ min: 1, max: 6 }), fc.constantFrom(119, 120, 121)) }) },
    // to just past the first proposal's deadline, where reveals are taken
    { weight: 3, arbitrary: fc.constant({ kind: 'close' as const }) },
);
type Op = typeof op extends fc.Arbitrary<infer T> ? T : never;

// A vote's shape with anything allowed anywhere: usually a good proposal, then acts, the clock
// moving past its deadline, then more acts. A third of the runs are any ops in any order.
const opening: Op = { kind: 'propose', who: 0, body_text: 'a library', ahead: 8, quorum_pct: undefined, supermajority_pct: undefined } as Op;
const some = fc.array(op, { maxLength: 11, size: 'max' });
const sequence: fc.Arbitrary<Op[]> = fc.oneof(
    { weight: 2, arbitrary: fc.tuple(some, some).map(([a, b]) => [opening, ...a, { kind: 'close' } as Op, ...b]) },
    { weight: 1, arbitrary: fc.array(op, { minLength: 1, maxLength: 24, size: 'max' }) },
);


/** The action's fields for one world (its own proposal ids). */
function fields(o: Exclude<Op, { kind: 'wait' } | { kind: 'close' }>, w: World): Record<string, unknown> {
    if (o.kind === 'propose') {
        return { body_text: o.body_text, deadline_tick: w.clock.tick + o.ahead, quorum_pct: o.quorum_pct, supermajority_pct: o.supermajority_pct };
    }
    const proposal_id = w.ids[o.p] ?? 'no-such-proposal';
    if (o.kind === 'commit') return { proposal_id, commit_hash: o.badHash ?? computeCommitHash(CHOICE[o.c]!, NONCE[o.n]!, NOUS[o.who]!) };
    return { proposal_id, choice: o.choice, nonce: o.nonce };
}
/** As it crosses the wire: undefined fields are absent. */
const wire = (x: object) => JSON.parse(JSON.stringify(x)) as Record<string, unknown>;

describe('P-NOUSVOTE-01..03: the Brain-action path and the HTTP routes keep one law', () => {
    it(`same records for the same acts (${RUNS} sequences, seed ${SEED})`, async () => {
        console.log(`[P-NOUSVOTE] seed ${SEED}, runs ${RUNS}`);
        const warn = console.warn;
        const seen: Record<string, number> = {};
        console.warn = () => {};
        try {
            await fc.assert(
                fc.asyncProperty(sequence, fc.array(fc.nat(10_000), { minLength: 24, maxLength: 24 }), fc.constantFrom(...NOUS), async (ops, brainTicks, spoof) => {
                    const r = world(), n = world();
                    const app = await routesOf(r);
                    for (const [i, o] of ops.entries()) {
                        if (o.kind === 'wait') { r.clock.tick += o.by; n.clock.tick += o.by; continue; }
                        if (o.kind === 'close') {
                            const first = r.ids[0] ? await r.deps.store.getProposal(r.ids[0]) : null;
                            if (first) r.clock.tick = n.clock.tick = Math.max(r.clock.tick, first.deadline_tick + 1);
                            continue;
                        }
                        const did = NOUS[o.who]!;
                        const url = o.kind === 'propose'
                            ? '/api/v1/governance/proposals'
                            : `/api/v1/governance/proposals/${r.ids[o.p] ?? 'no-such-proposal'}/ballots/${o.kind}`;
                        await app.inject({ method: 'POST', url, headers: { 'x-test-nous': did }, payload: wire(fields(o, r)) });
                        const type = o.kind === 'propose' ? 'propose' : o.kind === 'commit' ? 'vote_commit' : 'vote_reveal';
                        // metadata names another Nous and another tick: neither may count (P-NOUSVOTE-02/03)
                        const metadata = { ...wire(fields(o, n)), voter_did: spoof, proposer_did: spoof, currentTick: brainTicks[i] };
                        await runnerFor(did, n.deps).executeActions([{ action_type: type, channel: '', text: '', metadata } as unknown as BrainAction], brainTicks[i]!);
                        const a = record(r), b = record(n);
                        if (a !== b) throw new Error(`after step ${i} ${o.kind}\nroutes ${a}\nrunner ${b}`);
                        for (const id of n.ids) {
                            const [x, y] = [await n.deps.store.getProposal(id), await r.deps.store.getProposal(r.ids[n.ids.indexOf(id)]!)];
                            if (x!.opened_at_tick !== y!.opened_at_tick || x!.quorum_pct < 50 || x!.supermajority_pct < 67) throw new Error('proposal row differs or is under the floor');
                        }
                    }
                    await app.close();
                    for (const e of n.deps.audit.all()) seen[e.eventType] = (seen[e.eventType] ?? 0) + 1;
                }),
                { numRuns: RUNS, seed: SEED },
            );
        } finally {
            console.warn = warn;
        }
        console.log(`[P-NOUSVOTE] recorded ${JSON.stringify(seen)}`);
        // not vacuous: whole votes happen
        for (const type of ['proposal.opened', 'ballot.committed', 'ballot.revealed']) expect(seen[type] ?? 0).toBeGreaterThan(RUNS / 20);
    }, 600_000);
});
