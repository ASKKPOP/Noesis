/**
 * P-LAWSHAPE-01, P-LAWSHAPE-02, P-LAWSHAPE-03 — what a passed bill puts into the law engine.
 * Generated bills: well-formed laws, laws with one thing broken, the template bills (police, deck,
 * ring) and arbitrary JSON objects, enacted one after another through the real sole producer into
 * one engine. Whether a bill is a law is known from how it was generated, not asked of the code.
 */
import { describe, expect, it, vi } from 'vitest';
import fc from 'fast-check';
import { AuditChain } from '../../src/audit/chain.js';
import { LogosEngine } from '../../src/logos/engine.js';
import { appendLawTriggered } from '../../src/governance/appendLawTriggered.js';

const RUNS = Number(process.env['PBT_RUNS'] ?? 10_000);
const SEED = Number(process.env['PBT_SEED'] ?? (Math.random() * 2 ** 31) | 0);

const word = fc.constantFrom('a', 'b', 'actor_role', 'x');
const leaf = fc.oneof(
    fc.constant({ type: 'true' }),
    fc.record({ type: fc.constant('has_role'), role: word }),
    fc.record({ type: fc.constant('in_region'), region: word }),
    fc.record({ type: fc.constant('reputation_above'), tier: word }),
    fc.record({ type: fc.constant('lifecycle_phase'), phase: word }),
    fc.record({ type: fc.constant('compare'), field: word, op: fc.constantFrom('==', '!=', '>', '<', '>=', '<=', 'contains', 'starts_with'), value: fc.oneof(word, fc.integer(), fc.boolean()) }),
);
const { condition } = fc.letrec((tie) => ({
    condition: fc.oneof(
        { maxDepth: 3, withCrossShrink: true },
        leaf,
        fc.record({ type: fc.constantFrom('and', 'or'), conditions: fc.array(tie('condition'), { maxLength: 3 }) }),
        fc.record({ type: fc.constant('not'), condition: tie('condition') }),
    ),
}));
const law = fc.record(
    {
        id: fc.constantFrom('law-1', 'law-2', 'law-3'),
        title: word,
        description: word,
        severity: fc.constantFrom('info', 'warning', 'major'),
        status: fc.constantFrom('proposed', 'active', 'repealed'),
        ruleLogic: fc.record({ condition, action: fc.constantFrom('allow', 'deny', 'warn', 'require_vote'), sanction_on_violation: fc.constantFrom('none', 'warning', 'exile') }),
        proposedBy: word,
    },
    { requiredKeys: ['id', 'title', 'description', 'severity', 'status', 'ruleLogic'] },
);

const wrong = fc.constantFrom<unknown>(undefined, null, 7, true, [], {});
const badCondition = fc.oneof(
    fc.constantFrom<unknown>(null, 'true', 7, {}, { type: 'unheard_of' }, { type: 'and' }, { type: 'or', conditions: 'x' }, { type: 'not' }, { type: 'compare', op: '==', value: 1 }, { type: 'compare', field: 'a', value: 1 }),
    fc.constantFrom<unknown>({ type: 'and', conditions: [{ type: 'true' }, null] }, { type: 'not', condition: { type: 'or' } }),
);
/** A law with exactly one thing wrong: no longer a law. Keeps status 'active' unless status is the break. */
const broken = fc.oneof(
    fc.tuple(law, fc.constantFrom('id', 'title', 'description', 'severity', 'status', 'ruleLogic'), wrong).map(([l, k, v]) => ({ ...l, status: 'active', [k]: v })),
    law.map((l) => ({ ...l, id: '', status: 'active' })),
    fc.tuple(law, fc.constantFrom('action', 'sanction_on_violation'), wrong).map(([l, k, v]) => ({ ...l, status: 'active', ruleLogic: { ...l.ruleLogic, [k]: v } })),
    fc.tuple(law, badCondition).map(([l, c]) => ({ ...l, status: 'active', ruleLogic: { ...l.ruleLogic, condition: c } })),
);
const template = fc.constantFrom<object>(
    { action: 'open_deck', deck: 2 },
    { action: 'seed_ring', ring: 4 },
    { action: 'appoint_police_officer', officer: 'did:civic:noesis:abc' },
    { category: 'procurement', title: 't', status: 'active' },
    { status: 'active' },
);

type Bill = { isLaw: boolean; body: object };
const bill: fc.Arbitrary<Bill> = fc.oneof(
    { weight: 3, arbitrary: law.map((body) => ({ isLaw: true, body })) },
    { weight: 3, arbitrary: broken.map((body) => ({ isLaw: false, body })) },
    { weight: 1, arbitrary: template.map((body) => ({ isLaw: false, body })) },
    // Arbitrary JSON objects have no ruleLogic.condition, so none of them is a law.
    { weight: 1, arbitrary: fc.dictionary(fc.constantFrom('id', 'status', 'title', 'k'), fc.constantFrom<unknown>('active', 'law-1', 1, null)).map((body) => ({ isLaw: false, body })) },
);

describe('what a passed bill puts into the law engine', () => {
    it(`P-LAWSHAPE-01..03 (seed ${SEED}, ${RUNS} runs)`, async () => {
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        const reached = { laws: 0, notLaws: 0 };
        await fc.assert(
            fc.asyncProperty(fc.array(bill, { minLength: 1, maxLength: 6 }), word, async (bills, role) => {
                const audit = new AuditChain();
                const logos = new LogosEngine();
                const expected = new Map<string, unknown>();
                let tick = 0;
                for (const { isLaw, body } of bills) {
                    const parsed = JSON.parse(JSON.stringify(body)); // as the tally parses body_text
                    await appendLawTriggered(audit, { law: parsed, proposalId: `proposal-${++tick}`, enacted_by: 'collective', currentTick: tick, logos });
                    if (isLaw) { expected.set(parsed.id, parsed); reached.laws++; } else reached.notLaws++;

                    // P-LAWSHAPE-01: only laws are in the engine, and evaluating them never throws.
                    // P-LAWSHAPE-02: each law is there exactly as passed.
                    const inEngine = logos.activeLaws();
                    expect(inEngine).toEqual([...expected.values()].filter((l) => (l as { status: string }).status === 'active'));
                    for (const id of ['law-1', 'law-2', 'law-3']) expect(logos.getLaw(id)).toEqual(expected.get(id));
                    expect(logos.getLaw(undefined as never)).toBeUndefined();
                    expect(() => logos.evaluate({ action_type: 'a', actor_did: 'd', actor_role: role, a: 1 })).not.toThrow();
                    // P-LAWSHAPE-03: law or not, the enactment is recorded once, as before.
                    const records = audit.query({ eventType: 'law.triggered' });
                    expect(records).toHaveLength(tick);
                    // …and names the bill's own id, else the proposal, so it can always be stored.
                    const name = typeof parsed.id === 'string' && parsed.id !== '' ? parsed.id : `proposal-${tick}`;
                    expect([records.at(-1)!.actorDid, records.at(-1)!.payload['law_id']]).toEqual([name, name]);
                }
            }),
            { numRuns: RUNS, seed: SEED },
        );
        console.log(`[P-LAWSHAPE] ${JSON.stringify(reached)}`);
        expect(reached.laws).toBeGreaterThan(RUNS / 4);
        expect(reached.notLaws).toBeGreaterThan(RUNS / 4);
        vi.restoreAllMocks();
    }, 600_000);
});
