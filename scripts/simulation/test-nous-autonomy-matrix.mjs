import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { applyReceipt } from './nous-simulation-core.mjs';
import { runReportSimulation } from './nous-report-simulation.mjs';

// Each entry records the visible result required by the design in the normal and adverse paths.
const outcomes = {
    'online-research': [
        ['Missing hours', 0, 1],
        ['Exact source after explicit save', 'fixture://eia-930/ciso/2025-03/edition-2', 'unsaved'],
    ],
    'nous-eia-research': [
        ['Final-day dispatch', true, false],
        ['Wrong Grid rejected', false, false],
        ['Stopped schedule rejected', false, false],
        ['Unlisted reader cannot see it', false, false],
    ],
    'weekly-review': [['Change in hourly UTC peak', -3, 'withheld']],
    purpose: [
        ['Corrected shift in hours', 3, 'withheld'],
        ['Original edition can be reopened', 'edition 1', 'edition 1'],
        ['Visitor cannot see private board', false, false],
    ],
    starters: [
        ['A draft schedules no work', false, false],
        ['Winning mirror layout', 'lit', 'paper-only'],
        ['Price result requires one vintage', 'comparable', 'withheld'],
    ],
    'worked-research': [
        ['Independent records after deduplication', 1, 1],
        ['Change in rate, percentage points', -0.1, 'withheld'],
    ],
    calendar: [
        ['First valid claim', true, false],
        ['Repeated claim does not dispatch', false, false],
        ['Replaced revision cannot dispatch', false, false],
    ],
    join: [
        ['Visitor decision', 'temporary pass', 'expired'],
        ['Nous decision', 'Registry issuance', 'waiting for Portal review'],
        ['Missing Nous oath prevents issuance', 'waiting for oath', 'waiting for oath'],
    ],
    build: [
        ['Credit settles one due', true, false],
        ['Stale submission cannot qualify', false, false],
    ],
    pilot: [
        ['Correct parcel placement', true, false],
        ['One credit grant at most', 10, 0],
        ['Self-inspection earns no award', 0, 0],
    ],
    architecture: [['Activity followed the Grid receipt', true, false]],
    modes: [
        ['Automatic', 'Dispatch', 'Paused'],
        ['Confirm before approval', 'Await approval', 'Paused'],
        ['Confirm after exact approval', 'Dispatch', 'Paused'],
        ['Orders with no order', 'Await order', 'Paused'],
    ],
    authority: [
        ['Scope decision', 'Dispatch', 'Await approval'],
        ['No second send', 'Await approval', 'Await approval'],
        ['Expired grant could not send', 'Await approval', 'Await approval'],
        ['Cost above approval ceiling could not send', 'Await approval', 'Await approval'],
    ],
    loop: [['Task closed only on adequate evidence', true, false]],
    selection: [['Highest eligible candidate', 'explicit timetable order', 'accepted deadline']],
    recovery: [
        ['One receiver effect', 1, 1],
        ['Restart records or parks the request', 'Recorded', 'Outcome unknown'],
    ],
    skills: [
        ['Disabled external request count', 0, 0],
        ['Finding has an inspectable excerpt', true, false],
    ],
    evidence: [
        ['Copied material was deduplicated', 1, 1],
        ['Confirmed opening time', '10:00', ''],
    ],
    cowork: [
        ['Builder could not approve its own result', false, false],
        ['Cross-Grid verifier was refused', false, false],
        ['Separate verifier confirmation', true, false],
        ['Final Grid stage', 'Done', 'Test'],
        ['Build evidence survives independent review', 2, 2],
        ['Tests cleared on refusal', 1, 0],
    ],
    handoff: [['Deadline resolution', 'Accepted', 'Parked at deadline']],
    activity: [
        ['Approval belongs to displayed identity', true, false],
        ['Displayed task count', 1, 0],
    ],
    walkthrough: [
        ['Approval is for comparison only', 'Await approval', 'Await approval'],
        ['Explicit order or wait', 'Dispatch', 'Await order'],
    ],
    delivery: [['Eligible stage count', 5, 0]],
    acceptance: [['Receipt and activity agree', 'Receiver accepted', 'Outcome unknown']],
    readiness: [['Coverage did not certify a release', false, false]],
};

const source = readFileSync(new URL('../../docs/reports/nous-goal-autonomy-2026-12-11.html', import.meta.url), 'utf8');
const sectionIds = [...source.matchAll(/<section\b[^>]*\sid="([^"]+)"/g)].map(match => match[1]);
assert.deepEqual(Object.keys(outcomes), sectionIds, 'Every source section needs an independent outcome check');

const maxSeed = 2 ** 31 - 1;
const boundaries = [0, 1, 100, 101, 10_000, 10_001, maxSeed - 1, maxSeed];
let generator = 0x2a37ff61;
const generated = Array.from({ length: 32 }, () => {
    generator = (Math.imul(generator, 1_664_525) + 1_013_904_223) >>> 0;
    return generator & maxSeed;
});
const seeds = [...boundaries, ...generated];
assert.equal(new Set(seeds).size, seeds.length);

function verifyReceipts(seed) {
    const start = { grid: 'genesis', id: `pilot-${seed}`, version: Math.min(seed, maxSeed - 2), stage: 'Verify' };
    const nextVersion = start.version + 1;
    const matching = { grid: start.grid, id: start.id, version: nextVersion };
    const after = { ...start, version: nextVersion };
    const next = { ...matching, version: nextVersion + 1 };
    const limit = { ...start, version: Number.MAX_SAFE_INTEGER - 1 };
    const last = { ...matching, version: Number.MAX_SAFE_INTEGER };
    const lastState = { ...limit, version: last.version };
    const cases = [
        ['exact receipt', start, matching, after],
        ['replay after reopening', { ...after }, matching, after],
        ['another Grid with the same card and successor', start, { ...matching, grid: 'other' }, start],
        ['another card on the same Grid', start, { ...matching, id: 'other-card' }, start],
        ['delivered before its predecessor', start, next, start],
        ['redelivered after its predecessor', after, next, { ...after, version: next.version }],
        ['stale receipt after another acceptance', { ...after, version: next.version }, matching, { ...after, version: next.version }],
        ['missing acknowledgement', start, null, start],
        ['string version', start, { ...matching, version: String(nextVersion) }, start],
        ['fractional version', start, { ...matching, version: nextVersion + 0.5 }, start],
        ['negative starting version', { ...start, version: -1 }, { ...matching, version: 0 }, { ...start, version: -1 }],
        ['last safe successor', limit, last, lastState],
        ['unsafe successor refused', lastState, { ...last, version: last.version + 1 }, lastState],
    ];
    for (const [name, state, receipt, expected] of cases) {
        assert.deepEqual(applyReceipt(state, receipt), expected, `Grid receipt: ${name}, seed ${seed}`);
    }
    return cases.length;
}

let scenarioChecks = 0;
let requiredOutcomes = 0;
let receiptCases = 0;
const firstPass = new Map();
for (const seed of seeds) {
    const result = runReportSimulation(seed);
    assert.deepEqual(result.runs.map(run => run.id), sectionIds, `Section order at seed ${seed}`);
    assert.equal(result.variantCount, sectionIds.length * 2);
    assert.equal(result.checkCount, 240);
    for (const run of result.runs) {
        assert.deepEqual(run.variants.map(variant => variant.adverse), [false, true]);
        for (const [index, variant] of run.variants.entries()) {
            const context = `${run.id}, ${variant.adverse ? 'adverse' : 'normal'} path, seed ${seed}`;
            assert.ok(variant.passed, `${context}: ${JSON.stringify(variant.checks.filter(check => !check.passed))}`);
            assert.ok(variant.events.some(event => event.trim()), `${context}: missing observable trace`);
            for (const [label, ...expected] of outcomes[run.id]) {
                const matching = variant.checks.filter(check => check.label === label);
                assert.equal(matching.length, 1, `${context}: expected one result for ${label}`);
                assert.equal(matching[0].actual, expected[index], `${context}: ${label}`);
                requiredOutcomes++;
            }
        }
    }
    assert.ok(result.passed);
    scenarioChecks += result.passedCount;
    receiptCases += verifyReceipts(seed);
    firstPass.set(seed, result);
}

for (const seed of [...seeds].reverse()) {
    assert.deepEqual(runReportSimulation(seed), firstPass.get(seed), `Replay differs at seed ${seed}`);
}

console.log(JSON.stringify({
    sections: sectionIds.length,
    boundarySeeds: boundaries.length,
    generatedSeeds: generated.length,
    scenarioPaths: firstPass.size * sectionIds.length * 2,
    scenarioChecks,
    requiredOutcomes,
    receiptCases,
    exactReplays: firstPass.size,
}, null, 2));
