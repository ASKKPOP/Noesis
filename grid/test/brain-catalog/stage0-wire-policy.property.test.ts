import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { CATALOG } from '../../src/api/brain-catalog/index.js';
import type { BrainAction } from '../../src/integration/types.js';
import {
    STAGE0_WIRE_POLICY, canPlanStage0Wire, stage0WireDisposition, stage0WirePolicyViolations,
} from '../../src/api/brain-catalog/stage0-wire-policy.js';
import { stage0Disposition } from '../../src/api/brain-catalog/stage0-policy.js';

const seed = Number(process.env.PBT_SEED ?? '1729');
const numRuns = Number(process.env.PBT_RUNS ?? '1000');
const generated = { seed, numRuns };
console.log(`[P-GOALWIRE-01/02] seed=${seed} runs=${numRuns}`);

// A separate expected partition guards the reviewed policy against accidental reclassification.
const verbs = {
    allowed: ['move'],
    blocked: [
        'speak', 'direct_message', 'set_visibility', 'join_group', 'leave_group', 'trade_request',
        'whisper_send', 'skill_taught', 'lore_contribute', 'lore_cited', 'lore_request', 'lore_response',
    ],
    outside: ['propose', 'vote_commit', 'vote_reveal'],
    internal: [
        'noop', 'tool_used', 'telos_refined', 'drive_crossed', 'iris_belief_revised',
        'iris_context_invoked', 'iris_contradiction_detected', 'iris_prior_seeded',
        'skill_inferred', 'skill_rejected',
    ],
} as const satisfies Record<string, readonly BrainAction['action_type'][]>;
const wires = CATALOG.filter((entry) => entry.wire_action !== undefined);

describe('P-GOALWIRE-01 complete wire policy', () => {
    it('classifies all 26 variants once consistently with the catalog', () => {
        expect(stage0WirePolicyViolations()).toEqual([]);
        const names = Object.values(verbs).flat();
        expect(new Set(names).size).toBe(26);
        expect(Object.keys(STAGE0_WIRE_POLICY).sort()).toEqual([...names].sort());
        for (const [decision, actions] of Object.entries(verbs)) {
            for (const verb of actions) {
                expect(stage0WireDisposition(verb)).toBe(decision);
                expect(canPlanStage0Wire(verb)).toBe(decision === 'allowed');
            }
        }
    });

    it('denies unreviewed verbs, including prototype properties', () => {
        fc.assert(fc.property(fc.uuid(), (suffix) => {
            const verb = `new_${suffix}`;
            expect(stage0WireDisposition(verb)).toBe('unclassified');
            expect(canPlanStage0Wire(verb)).toBe(false);
        }), generated);
        for (const verb of ['__proto__', 'constructor', 'toString', '']) {
            expect(stage0WireDisposition(verb)).toBe('unclassified');
        }
    });
});

describe('P-GOALWIRE-02 wire names do not confer a separate grant', () => {
    it('linked action decisions equal the reviewed catalog decisions', () => {
        for (const entry of wires) {
            expect(stage0WireDisposition(entry.wire_action!)).toBe(stage0Disposition(entry));
        }
        for (const verb of [...verbs.outside, ...verbs.internal, ...verbs.blocked]) {
            expect(canPlanStage0Wire(verb)).toBe(false);
        }
    });

    it('fails closed after a known alias is removed, duplicated, replaced or its schema changed', () => {
        const linkedTools = CATALOG.filter((entry) => wires.includes(entry) || [
            'governance_propose', 'governance_ballot_commit', 'governance_ballot_reveal',
        ].includes(entry.name));
        fc.assert(fc.property(fc.constantFrom(...linkedTools), fc.uuid(), fc.integer({ min: 0, max: 3 }), (entry, suffix, op) => {
            const alias = (Object.entries(STAGE0_WIRE_POLICY).find(([, rule]) => 'tool' in rule && rule.tool === entry.name))![0];
            const changed = CATALOG.filter((candidate) => candidate.name !== entry.name);
            if (op !== 0) changed.push([
                entry,
                { ...entry, wire_action: suffix },
                { ...entry, input: { ...entry.input, additionalProperties: !entry.input.additionalProperties } },
            ][op - 1]!);
            if (op === 1) changed.push(entry);
            expect(stage0WirePolicyViolations(changed).length).toBeGreaterThan(0);
            expect(stage0WireDisposition(alias, changed)).toBe('unclassified');
            expect(canPlanStage0Wire(alias, changed)).toBe(false);
        }), generated);
    });
});
