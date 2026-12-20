/** Run from grid/: npm exec -- tsx scripts/check-stage0-readiness.ts [--runtime rust|python] */
import { resolve } from 'node:path';
import { runtimeFixtureRegistrations, STAGE0_RUNTIME_FIXTURES } from '../src/api/brain-catalog/stage0-readiness-evidence.js';
import { evaluateStage0Readiness, STAGE0_RUNTIMES, type BrainRuntime } from '../src/api/brain-catalog/stage0-readiness.js';

async function main(): Promise<void> {
    const args = process.argv.slice(2);
    let runtimes: readonly BrainRuntime[] = STAGE0_RUNTIMES;
    if (args.length > 0) {
        if (args.length !== 2 || args[0] !== '--runtime' || !['rust', 'python'].includes(args[1]!)) {
            throw new Error('Usage: check-stage0-readiness.ts [--runtime rust|python]');
        }
        runtimes = [args[1] as BrainRuntime];
    }
    const fixtures = STAGE0_RUNTIME_FIXTURES.filter(row => runtimes.includes(row.runtime));
    const registrations = runtimeFixtureRegistrations(resolve(process.cwd(), '..'), fixtures);
    const report = await evaluateStage0Readiness(registrations, runtimes);
    for (const row of report.executors) {
        console.log(`${row.runtime}:${row.executorId} ${row.route} — ${row.blockers.length ? row.blockers.join('; ') : 'ready'}`);
        for (const receipt of row.evidence) console.log(JSON.stringify({ binding: row.binding, ...receipt }));
    }
    for (const message of report.unexpected) console.error(message);
    if (runtimes.length !== STAGE0_RUNTIMES.length) console.log('Runtime-filtered inspection cannot certify the paired release.');
    const ready = report.executors.filter(row => row.certified).length;
    const registered = report.executors.filter(row => row.registered).length;
    console.log(`${registered}/${report.executors.length} executor/runtime registrations are present.`);
    console.log(`${report.ready ? 'READY' : 'HOLD'} — ${ready}/${report.executors.length} executor/runtime registrations have complete evidence.`);
    if (!report.ready) process.exitCode = 1;
}

void main().catch(error => { console.error(error); process.exitCode = 1; });
