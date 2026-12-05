/**
 * P-VOTE-01, P-VOTE-02, P-VOTE-03, P-VOTE-04, P-VOTE-06 — the times of a vote (D-VOTE-01) on the real ballot box, producers,
 * in-memory store and engine: generated proposals, ballots, reveals and clock steps, with the
 * engine called on every tick as the Grid clock does, checked after each step against a record
 * kept here. Some proposals cannot be tallied (the store fails for them), some bodies are no Law.
 */
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { AuditChain } from '../../src/audit/chain.js';
import { LogosEngine } from '../../src/logos/engine.js';
import { NousRegistry } from '../../src/registry/registry.js';
import { createInMemoryStore } from '../../src/governance/store.js';
import { GovernanceEngine } from '../../src/governance/engine.js';
import { openProposal, commitBallot, revealBallot, type BallotBoxDeps } from '../../src/governance/ballot-box.js';
import { computeCommitHash } from '../../src/governance/commit-reveal.js';

const RUNS = Number(process.env['PBT_RUNS'] ?? 10_000);
const SEED = Number(process.env['PBT_SEED'] ?? (Math.random() * 2 ** 31) | 0);
const WINDOW = 120; // the ruling (D-VOTE-01), written here so a changed constant is noticed

const VOTERS = ['did:noesis:v0', 'did:noesis:v1', 'did:noesis:v2'];
const CHOICES = ['yes', 'no', 'abstain'] as const;
type Choice = (typeof CHOICES)[number];
const LAW = JSON.stringify({
    id: 'law-w', title: 't', description: 'd', severity: 'info', status: 'active',
    ruleLogic: { condition: { type: 'true' }, action: 'allow', sanction_on_violation: 'none' },
});
const nonceOf = (v: number, c: number) => `${v}${c}`.repeat(16);

type Op =
    | { kind: 'open'; ahead: number; law: boolean; broken: boolean }
    | { kind: 'commit'; p: number; v: number; c: number }
    | { kind: 'reveal'; p: number; v: number; at: number | null; honest: boolean }
    | { kind: 'tick'; by: number };

const p = fc.nat(2);
const v = fc.nat(2);
const c = fc.nat(2);
const op: fc.Arbitrary<Op> = fc.oneof(
    { weight: 2, arbitrary: fc.record({ kind: fc.constant('open' as const), ahead: fc.integer({ min: 1, max: 6 }), law: fc.boolean(), broken: fc.integer({ min: 0, max: 5 }).map((n) => n === 0) }) },
    { weight: 5, arbitrary: fc.record({ kind: fc.constant('commit' as const), p, v, c }) },
    { weight: 7, arbitrary: fc.record({ kind: fc.constant('reveal' as const), p, v, at: fc.option(fc.nat(8), { freq: 5 }), honest: fc.integer({ min: 0, max: 6 }).map((n) => n > 0) }) },
    { weight: 5, arbitrary: fc.record({ kind: fc.constant('tick' as const), by: fc.integer({ min: 1, max: 3 }) }) },
    { weight: 1, arbitrary: fc.record({ kind: fc.constant('tick' as const), by: fc.constantFrom(WINDOW - 2, WINDOW - 1, WINDOW, WINDOW + 1) }) },
);

// A proposal and some ballots to begin with, so that most runs get as far as reveals.
const opening: fc.Arbitrary<Op[]> = fc.tuple(
    fc.integer({ min: 1, max: 6 }), fc.boolean(), fc.array(fc.record({ kind: fc.constant('commit' as const), p: fc.constant(0), v, c }), { maxLength: 4 }),
).map(([ahead, law, casts]) => [{ kind: 'open', ahead, law, broken: false } as Op, ...casts]);

interface Model {
    id: string;
    deadline: number;
    broken: boolean;
    ballots: Map<number, { c: number; castAt: number; shownAt: number | null }>;
    talliedAt: number | null;
}

async function accepted(act: Promise<unknown>): Promise<boolean> {
    return act.then(() => true, () => false);
}

describe('P-VOTE-01..04, P-VOTE-06: cast, reveal, tally', () => {
    it(`keeps the times of a vote (${RUNS} sequences, seed ${SEED})`, async () => {
        console.log(`[P-VOTE] seed ${SEED}, runs ${RUNS}`);
        const seen = { cast: 0, shown: 0, tallied: 0, early: 0, late: 0, broken: 0 };
        const error = console.error;
        console.error = () => {};
        try {
            await fc.assert(
                fc.asyncProperty(opening, fc.array(op, { minLength: 4, maxLength: 28, size: 'max' }), async (first, rest) => {
                    const ops: Op[] = [...first, ...rest];
                    const audit = new AuditChain();
                    const store = createInMemoryStore('g');
                    const registry = new NousRegistry();
                    VOTERS.forEach((did, i) => registry.spawn({ did, name: `v${i}`, publicKey: 'pk', region: 'genesis' }, 'test.grid', 0, 0));
                    const broken = new Set<string>();
                    const reveals = store.getRevealsForProposal.bind(store);
                    store.getRevealsForProposal = async (id) => {
                        if (broken.has(id)) throw new Error('store down for this proposal');
                        return reveals(id);
                    };
                    const clock = { tick: 1 };
                    const deps: BallotBoxDeps = {
                        audit, store, currentTick: () => clock.tick,
                        registry: { get: (d) => registry.get(d) as never, isTombstoned: () => false },
                    };
                    const engine = new GovernanceEngine(audit, store, registry, new LogosEngine());
                    const models: Model[] = [];

                    const tallies = () => audit.query({ eventType: 'proposal.tallied' });
                    const tickOnce = async () => {
                        clock.tick += 1;
                        const t = clock.tick;
                        // P-VOTE-03/04/06: exactly the due proposals that can be tallied, are.
                        const due = models.filter((m) => {
                            const all = [...m.ballots.values()].every((b) => b.shownAt !== null);
                            return m.talliedAt === null && !m.broken && (t > m.deadline + WINDOW || (t > m.deadline && all));
                        });
                        const before = tallies().length;
                        await engine.onTickClosed(t);
                        const now = tallies().slice(before);
                        expect(now.map((e) => e.payload['proposal_id']).sort()).toEqual(due.map((m) => m.id).sort());
                        for (const m of due) {
                            m.talliedAt = t;
                            seen.tallied++;
                            if (t <= m.deadline + WINDOW) seen.early++; else seen.late++;
                            const shown = [...m.ballots.values()].filter((b) => b.shownAt !== null);
                            const count = (x: Choice) => shown.filter((b) => CHOICES[b.c] === x).length;
                            const payload = now.find((e) => e.payload['proposal_id'] === m.id)!.payload;
                            expect([payload['yes_count'], payload['no_count'], payload['abstain_count']])
                                .toEqual([count('yes'), count('no'), count('abstain')]);
                        }
                    };

                    for (const o of ops) {
                        if (o.kind === 'tick') {
                            for (let i = 0; i < o.by; i++) await tickOnce();
                            continue;
                        }
                        if (o.kind === 'open') {
                            if (models.length === 3) continue;
                            const deadline = clock.tick + o.ahead;
                            const made = await openProposal(deps, VOTERS[0]!, { body_text: o.law ? LAW : 'not a law', deadline_tick: deadline });
                            models.push({ id: made.proposal_id, deadline, broken: o.broken, ballots: new Map(), talliedAt: null });
                            if (o.broken) { broken.add(made.proposal_id); seen.broken++; }
                            continue;
                        }
                        if (models.length === 0) continue;
                        // most reveals aim at a ballot that was cast
                        const cast = models.flatMap((x) => [...x.ballots.keys()].map((voter) => [x, voter] as const));
                        const aimed = o.kind === 'reveal' && o.at !== null && cast.length > 0 ? cast[o.at % cast.length]! : null;
                        const m = aimed ? aimed[0] : models[o.p % models.length]!;
                        const who = aimed ? aimed[1] : o.v;
                        const t = clock.tick;
                        const mine = m.ballots.get(who);
                        if (o.kind === 'commit') {
                            const want = m.talliedAt === null && t <= m.deadline && !mine;
                            const hash = computeCommitHash(CHOICES[o.c]!, nonceOf(who, o.c), VOTERS[who]!);
                            expect(await accepted(commitBallot(deps, VOTERS[who]!, m.id, hash))).toBe(want);
                            if (want) { m.ballots.set(who, { c: o.c, castAt: t, shownAt: null }); seen.cast++; }
                        } else {
                            const real = mine?.c ?? 0;
                            const said = o.honest ? real : (real + 1) % 3;
                            const want = m.talliedAt === null && !!mine && o.honest
                                && t > m.deadline && t <= m.deadline + WINDOW && mine.shownAt === null;
                            // a store that fails for a proposal fails its tally, not its reveals
                            expect(await accepted(revealBallot(deps, VOTERS[who]!, m.id, CHOICES[said], nonceOf(who, real)))).toBe(want);
                            if (want) { mine!.shownAt = t; seen.shown++; }
                        }
                    }

                    // P-VOTE-04: the clock goes on; everything that can be tallied is.
                    const end = Math.max(0, ...models.map((m) => m.deadline)) + WINDOW + 1;
                    while (clock.tick < end) await tickOnce();
                    expect(models.filter((m) => !m.broken && m.talliedAt === null)).toEqual([]);

                    // P-VOTE-01..03 on the record itself, in order.
                    const castSeen = new Set<string>(), shownSeen = new Set<string>(), done = new Set<string>();
                    const shownOn = new Set<string>();
                    for (const e of audit.all()) {
                        const id = e.payload['proposal_id'] as string;
                        const key = `${id} ${e.actorDid}`;
                        if (e.eventType === 'ballot.committed') {
                            expect(shownOn.has(id) || done.has(id) || castSeen.has(key)).toBe(false);
                            castSeen.add(key);
                        } else if (e.eventType === 'ballot.revealed') {
                            expect(done.has(id) || shownSeen.has(key) || !castSeen.has(key)).toBe(false);
                            shownSeen.add(key);
                            shownOn.add(id);
                        } else if (e.eventType === 'proposal.tallied') {
                            expect(done.has(id)).toBe(false);
                            done.add(id);
                        }
                    }
                }),
                { numRuns: RUNS, seed: SEED },
            );
        } finally {
            console.error = error;
        }
        console.log(`[P-VOTE] ${JSON.stringify(seen)}`);
        // not vacuous: every part of a vote happens often
        for (const n of Object.values(seen)) expect(n).toBeGreaterThan(RUNS / 20);
    }, 900_000);
});
