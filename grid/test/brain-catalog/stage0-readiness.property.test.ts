import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { STAGE0_ACTION_POLICY, type Stage0PolicyEntry } from '../../src/api/brain-catalog/stage0-policy.js';
import { evaluateStage0Readiness, requiredReadinessCases, STAGE0_MODE, STAGE0_RELEASE_REGISTRATIONS,
    type BrainRuntime, type ExecutorRegistration, type ReadinessReceipt } from '../../src/api/brain-catalog/stage0-readiness.js';

type Outside = Extract<Stage0PolicyEntry, { classification: 'outside' }>;
const reviewed = STAGE0_ACTION_POLICY.filter((row): row is Outside => row.classification === 'outside');
const seed = Number(process.env.PBT_SEED ?? 1729);
const numRuns = Number(process.env.PBT_RUNS ?? 1000);
console.log(`[P-GOALREADY-01/02] seed=${seed} runs=${numRuns}`);

// Synthetic registrations test the gate's rejection behavior. None are production evidence.
function fixture(row: Outside, runtime: BrainRuntime, bounded = true): ExecutorRegistration {
    const identity = {
        runtime, mode: STAGE0_MODE, executorId: row.executor.id, action: row.name,
        route: row.route, schemaHash: row.schemaHash, handler: `test-${row.name}`,
        role: 'test-eligible-role', trigger: 'test-event',
        deadline: { kind: bounded ? 'bounded' as const : 'not-applicable' as const, source: 'test-deadline-source' },
        receiptCheck: 'test-receipt',
    };
    return {
        ...identity,
        async runFixtures() {
            return requiredReadinessCases(identity.deadline).map(testCase => ({
                ...identity, case: testCase, plannerDisabled: true, passed: true, fixture: `fake-fixture:${testCase}`,
            }));
        },
    };
}

async function reference(runtime: BrainRuntime, bounded = true): Promise<ExecutorRegistration[]> {
    return reviewed.map(row => fixture(row, runtime, bounded));
}

describe('P-GOALREADY-01 readiness requires all actual registrations', () => {
    it('fails closed for all 34 pending executors per runtime in the real release registry', async () => {
        expect(reviewed).toHaveLength(34);
        const result = await evaluateStage0Readiness(STAGE0_RELEASE_REGISTRATIONS);
        expect(result.ready).toBe(false);
        expect(result.executors).toHaveLength(68);
        expect(result.executors.every(row => row.blockers.includes('missing actual executor registration'))).toBe(true);
        expect(result.unexpected).toEqual([]);
    });

    it('a complete synthetic registration suite with all receipts passes the shape gate only', async () => {
        const result = await evaluateStage0Readiness([...await reference('rust'), ...await reference('python', false)]);
        expect(result.shapeReady).toBe(true);
        expect(result.ready).toBe(false);
        expect(result.executors.every(row => !row.certified)).toBe(true);
        expect(result.executors).toHaveLength(68);
        expect((await evaluateStage0Readiness([], [])).ready).toBe(false);
        expect((await evaluateStage0Readiness(await reference('rust'), ['rust', 'rust'])).ready).toBe(false);
    });

    it('retains the duplicate dues registration counterexample', async () => {
        // Seed 1729, path 5:0:1:1:1:1, from removing the exact registration count guard.
        const registrations = await reference('rust');
        registrations.push(registrations[0]!);
        const report = await evaluateStage0Readiness(registrations, ['rust']);
        expect(report.shapeReady).toBe(false);
        expect(report.executors[0]!.blockers).toContain('duplicate executor registrations');
    });

    it('fails removal, duplication, identity/mode drift, unknown candidate and wrong runtime', async () => {
        await fc.assert(fc.asyncProperty(fc.constantFrom<BrainRuntime>('rust', 'python'),
            fc.integer({ min: 0, max: reviewed.length - 1 }), fc.integer({ min: 0, max: 7 }), fc.uuid(),
            async (runtime, index, mutation, id) => {
                const registrations = await reference(runtime);
                const original = registrations[index]!;
                switch (mutation) {
                    case 0: registrations.splice(index, 1); break;
                    case 1: registrations.push(original); break;
                    case 2: registrations[index] = { ...original, action: id }; break;
                    case 3: registrations[index] = { ...original, route: `/new/${id}` }; break;
                    case 4: registrations[index] = { ...original, schemaHash: id }; break;
                    case 5: registrations[index] = { ...original, runtime: runtime === 'rust' ? 'python' : 'rust' }; break;
                    case 6: registrations.push({ ...original, executorId: id }); break;
                    case 7: registrations[index] = { ...original, mode: 'legacy' as typeof STAGE0_MODE }; break;
                }
                const result = await evaluateStage0Readiness(registrations, [runtime]);
                expect(result.shapeReady).toBe(false);
                expect(result.executors.some(row => row.blockers.length > 0) || result.unexpected.length > 0).toBe(true);
            }), { seed, numRuns });
    });
});

describe('P-GOALREADY-02 readiness requires each concrete fixture receipt', () => {
    it('fails missing, duplicate, wrong-binding, disabled-mode, negative and unexecuted cases', async () => {
        await fc.assert(fc.asyncProperty(fc.boolean(), fc.integer({ min: 0, max: reviewed.length - 1 }),
            fc.integer({ min: 0, max: 10 }), fc.integer({ min: 0, max: 14 }), fc.uuid(),
            async (bounded, index, testIndex, mutation, id) => {
                const registrations = await reference('rust', bounded);
                const original = registrations[index]!;
                const receipts = [...await original.runFixtures()];
                const receipt = receipts[testIndex]!;
                let modified: ReadinessReceipt = receipt;
                switch (mutation) {
                    case 0: receipts.splice(testIndex, 1); break;
                    case 1: receipts.push(receipt); break;
                    case 2: modified = { ...receipt, passed: false }; break;
                    case 3: modified = { ...receipt, plannerDisabled: false }; break;
                    case 4: modified = { ...receipt, role: id }; break;
                    case 5: modified = { ...receipt, trigger: id }; break;
                    case 6: modified = { ...receipt, handler: id }; break;
                    case 7: modified = { ...receipt, receiptCheck: id }; break;
                    case 8: modified = { ...receipt, deadline: { ...receipt.deadline, source: id } }; break;
                    case 9: modified = { ...receipt, fixture: '' }; break;
                    case 10: modified = { ...receipt, route: id }; break;
                    case 11: modified = { ...receipt, schemaHash: id }; break;
                    case 12: modified = { ...receipt, runtime: 'python' }; break;
                    case 13: modified = { ...receipt, executorId: id }; break;
                    case 14: modified = { ...receipt, mode: 'legacy' as typeof STAGE0_MODE }; break;
                }
                if (mutation >= 2) receipts[testIndex] = modified;
                registrations[index] = { ...original, runFixtures: async () => receipts };
                const result = await evaluateStage0Readiness(registrations, ['rust']);
                expect(result.shapeReady).toBe(false);
                expect(result.executors[index]!.blockers).toHaveLength(1);
            }), { seed, numRuns });
    });

    it('fails a missing role, runner exception, empty receipt list and wrong deadline applicability', async () => {
        const registrations = await reference('rust');
        registrations[0] = { ...registrations[0]!, role: '' };
        registrations[1] = { ...registrations[1]!, runFixtures: async () => { throw new Error('fixture failed'); } };
        registrations[2] = { ...registrations[2]!, runFixtures: async () => [] };
        registrations[3] = { ...registrations[3]!, deadline: { kind: 'not-applicable', source: 'test' } };
        const result = await evaluateStage0Readiness(registrations, ['rust']);
        expect(result.ready).toBe(false);
        expect(result.executors.slice(0, 4).every(row => row.blockers.length > 0)).toBe(true);
    });
});
