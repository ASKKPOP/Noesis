import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { CATALOG } from '../../src/api/brain-catalog/index.js';
import type { CatalogEntry } from '../../src/api/brain-catalog/types.js';
import {
    STAGE0_ACTION_POLICY, canPlanStage0Action, stage0Disposition, stage0PolicyViolations,
} from '../../src/api/brain-catalog/stage0-policy.js';

const actions = CATALOG.filter((entry) => entry.kind === 'act');
const seed = Number(process.env.PBT_SEED ?? '1729');
const numRuns = Number(process.env.PBT_RUNS ?? '1000');
const generated = { seed, numRuns };
console.log(`[P-GOALCAT-01/02] seed=${seed} runs=${numRuns}`);

const allowed = new Set(['parcel_join', 'parcel_leave', 'physics_check', 'act_move']);
const outside = new Set([
    'dues_pay', 'iou_pay', 'police_complaint', 'police_investigate_complaint',
    'police_investigate_dispute', 'police_charge', 'police_execute_sanction', 'court_vote',
    'bill_draft', 'bill_cosponsor', 'session_argument', 'appeal_sanction',
    'procurement_bid', 'procurement_take', 'procurement_design', 'procurement_built',
    'work_create', 'work_answer', 'work_define', 'work_plan', 'work_plan_approve',
    'work_build', 'work_test', 'work_verify', 'work_deploy', 'work_notice', 'library_curate',
    'market_confirm_settlement', 'market_dispute', 'registry_type_b_finalize',
    'registry_type_b_bond_refund', 'governance_propose', 'governance_ballot_commit',
    'governance_ballot_reveal',
]);

function expected(entry: CatalogEntry) {
    if (entry.kind === 'read') return 'unclassified';
    return allowed.has(entry.name) ? 'allowed' : outside.has(entry.name) ? 'outside' : 'blocked';
}

const entryArb = fc.constantFrom(...actions);
const suffixArb = fc.uuid();

describe('P-GOALCAT-01 reviewed action catalog coverage', () => {
    it('matches the assembled catalog and keeps all independent executors pending', () => {
        expect(stage0PolicyViolations(CATALOG)).toEqual([]);
        expect(STAGE0_ACTION_POLICY).toHaveLength(75);
        const independent = STAGE0_ACTION_POLICY.flatMap((r) => r.classification === 'outside' ? [r.executor] : []);
        expect(independent).toHaveLength(34);
        expect(independent.filter((e) => e.strategy === 'adapt')).toHaveLength(15);
        expect(independent.filter((e) => e.strategy === 'new')).toHaveLength(19);
        expect(independent.every((e) => e.readiness === 'pending')).toBe(true);
    });

    it('catches invented actions, removed actions, duplicate actions and duplicate or missing policy rows', () => {
        fc.assert(fc.property(entryArb, suffixArb, fc.integer({ min: 0, max: 5 }), (entry, suffix, op) => {
            const row = STAGE0_ACTION_POLICY.find((r) => r.name === entry.name)!;
            const changes = [
                () => stage0PolicyViolations([...CATALOG, { ...entry, name: `new_${suffix}` }]),
                () => stage0PolicyViolations(CATALOG.filter((e) => e.name !== entry.name)),
                () => stage0PolicyViolations([...CATALOG, entry]),
                () => stage0PolicyViolations(CATALOG, [...STAGE0_ACTION_POLICY, row]),
                () => stage0PolicyViolations(CATALOG, STAGE0_ACTION_POLICY.filter((r) => r.name !== entry.name)),
                () => stage0PolicyViolations([...CATALOG, { ...entry, kind: 'read' }]),
            ];
            expect(changes[op]!().length).toBeGreaterThan(0);
        }), generated);
    });

    it('rejects empty reasons and falsely assigned independent executors', () => {
        fc.assert(fc.property(fc.constantFrom(...STAGE0_ACTION_POLICY.filter((r) => r.classification === 'outside')), suffixArb, (row, suffix) => {
            const rewrite = (replacement: typeof row) => STAGE0_ACTION_POLICY.map((old) => old.name === row.name ? replacement : old);
            expect(stage0PolicyViolations(CATALOG, rewrite({ ...row, reason: ' ' }))).not.toEqual([]);
            expect(stage0PolicyViolations(CATALOG, rewrite({ ...row, executor: { ...row.executor, id: suffix } }))).not.toEqual([]);
        }), generated);
    });

    it('detects route, wire or input-schema drift on an existing action', () => {
        fc.assert(fc.property(entryArb, suffixArb, fc.integer({ min: 0, max: 3 }), (entry, suffix, op) => {
            const changed: CatalogEntry = [
                { ...entry, route: `${entry.route}/${suffix}` },
                { ...entry, wire_action: suffix },
                { ...entry, input: { ...entry.input, properties: { ...entry.input.properties, [suffix]: { type: 'string' } } } },
                { ...entry, input: { ...entry.input, additionalProperties: !entry.input.additionalProperties } },
            ][op]!;
            expect(stage0PolicyViolations(CATALOG.map((e) => e.name === entry.name ? changed : e))).not.toEqual([]);
            expect(stage0Disposition(changed)).toBe('unclassified');
            expect(canPlanStage0Action(changed)).toBe(false);
        }), generated);
    });
});

describe('P-GOALCAT-02 planner classification', () => {
    it('matches the reviewed 4 allowed, 37 blocked and 34 outside actions without treating reads as actions', () => {
        expect(actions.filter(canPlanStage0Action).map((t) => t.name).sort()).toEqual([...allowed].sort());
        const count = { allowed: 0, outside: 0, blocked: 0, unclassified: 0 };
        for (const entry of CATALOG) {
            const decision = stage0Disposition(entry);
            expect(decision).toBe(expected(entry));
            count[decision]++;
        }
        expect(count).toEqual({ allowed: 4, outside: 34, blocked: 37, unclassified: 70 });
    });

    it('does not mistake an allowed tool name or wire verb for authority after a metadata substitution', () => {
        fc.assert(fc.property(fc.constantFrom(...actions.filter((e) => allowed.has(e.name))), suffixArb, fc.integer({ min: 0, max: 3 }), (entry, suffix, op) => {
            const changed: CatalogEntry = [
                { ...entry, name: suffix },
                { ...entry, kind: 'read' },
                { ...entry, route: `${entry.route}/${suffix}` },
                { ...entry, wire_action: suffix },
            ][op]!;
            expect(canPlanStage0Action(entry)).toBe(true);
            expect(stage0Disposition(changed)).toBe('unclassified');
            expect(canPlanStage0Action(changed)).toBe(false);
        }), generated);
    });

    it('allows object-key reordering without opening any classified-forbidden action', () => {
        fc.assert(fc.property(fc.constantFrom(...CATALOG), (entry) => {
            const input = { ...entry.input, properties: Object.fromEntries(Object.entries(entry.input.properties).reverse()) };
            expect(stage0Disposition({ ...entry, input })).toBe(expected(entry));
            expect(canPlanStage0Action({ ...entry, input })).toBe(expected(entry) === 'allowed');
        }), generated);
    });
});
