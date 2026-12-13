import { compareChecks } from './nous-simulation-core.mjs';
import { gridScenarios } from './nous-grid-scenarios.mjs';
import { workScenarios } from './nous-work-scenarios.mjs';

export const scenarios = [...gridScenarios, ...workScenarios];

export function runReportSimulation(seed) {
    const runs = scenarios.map(scenario => {
        const variants = [false, true].map(adverse => {
            try {
                const result = scenario.run({ adverse, seed });
                const checks = compareChecks(result);
                if (checks.length === 0) throw new Error('The scenario produced no checks.');
                return { adverse, events: result.events, checks, passed: checks.every(check => check.passed) };
            } catch (error) {
                return {
                    adverse,
                    events: [],
                    checks: [{ label: 'Scenario executes', expected: true, actual: String(error), passed: false }],
                    passed: false,
                };
            }
        });
        return { id: scenario.id, title: scenario.title, summary: scenario.summary, variants };
    });
    const variants = runs.flatMap(run => run.variants);
    const checks = variants.flatMap(variant => variant.checks);
    return {
        runs,
        variantCount: variants.length,
        checkCount: checks.length,
        passedCount: checks.filter(check => check.passed).length,
        passed: checks.length > 0 && checks.every(check => check.passed),
    };
}
