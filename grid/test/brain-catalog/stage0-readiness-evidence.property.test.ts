import { existsSync } from 'node:fs';
import { execFile, spawnSync } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, mkdir, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { fixtureEnvironment, fixturePassed, runRuntimeFixtures, runtimeFixtureRegistrations, type RuntimeFixtureManifest } from '../../src/api/brain-catalog/stage0-readiness-evidence.js';
import { evaluateStage0Readiness, requiredReadinessCases, STAGE0_MODE } from '../../src/api/brain-catalog/stage0-readiness.js';
import { STAGE0_ACTION_POLICY } from '../../src/api/brain-catalog/stage0-policy.js';

const seed = Number(process.env.PBT_SEED ?? 1729);
const numRuns = Number(process.env.PBT_RUNS ?? 1000);
console.log(`[P-GOALRUNTIME-01/02/03] seed=${seed} runs=${numRuns}`);
const executor = STAGE0_ACTION_POLICY.find(row => row.name === 'governance_ballot_reveal')!;
const marker = 'NOESIS_STAGE0_FIXTURE_PASS governance_ballot_reveal eligible';

const execute = promisify(execFile);

function manifest(cases: RuntimeFixtureManifest['cases']): RuntimeFixtureManifest {
    return { runtime: 'python', mode: STAGE0_MODE, executorId: executor.name, action: executor.name,
        route: executor.route, schemaHash: executor.schemaHash, handler: 'synthetic-adapter-fixture-only',
        role: 'test-role', trigger: 'test-trigger', deadline: { kind: 'bounded', source: 'test-deadline' },
        receiptCheck: 'test-check', cases };
}

// Actual Python subprocess against an isolated synthetic checkout. These cases test the adapter,
// and are deliberately never included in the reviewed executor manifest registry.
async function syntheticCheckout(): Promise<string> {
    const root = await mkdtemp(resolve(tmpdir(), 'noesis-stage0-adapter-test-'));
    const brain = resolve(root, 'brain');
    const original = resolve(process.cwd(), '../brain/.venv');
    try {
        await mkdir(resolve(brain, '.venv/bin'), { recursive: true });
        await mkdir(resolve(brain, 'src'), { recursive: true });
        await mkdir(resolve(brain, 'test'), { recursive: true });
        await symlink(await realpath(resolve(original, 'bin/python')), resolve(brain, '.venv/bin/python'));
        await symlink(await realpath(resolve(original, 'lib')), resolve(brain, '.venv/lib'));
        await writeFile(resolve(brain, '.venv/pyvenv.cfg'), await readFile(resolve(original, 'pyvenv.cfg')));
        await writeFile(resolve(brain, 'pyproject.toml'), '[tool.pytest.ini_options]\n');
        await writeFile(resolve(brain, 'uv.lock'), 'test-only');
        await writeFile(resolve(brain, 'src/identity.py'), '# unchanged source\n');
        const otherCases = requiredReadinessCases({ kind: 'bounded', source: 'test' }).filter(testCase => testCase !== 'eligible');
        const otherFixtures = otherCases.map(testCase => `def test_${testCase.replaceAll('-', '_')}():\n    print('NOESIS_STAGE0_FIXTURE_PASS governance_ballot_reveal ${testCase}')\n`).join('\n');
        await writeFile(resolve(brain, 'test/test_adapter.py'), `import os, pathlib, pytest

def test_good():
    assert os.environ['NOESIS_STAGE0_FIXTURE_ONLY'] == '1'
    assert 'NOESIS_FAKE_PRODUCTION_TOKEN' not in os.environ
    assert 'GRID_TEST_ENDPOINT' not in os.environ
    print('${marker}')

def test_skip():
    print('${marker}')
    pytest.skip('deliberate skip')

def test_failure():
    print('${marker}')
    assert False

def test_mutation():
    pathlib.Path('src/identity.py').write_text('# changed source')
    print('${marker}')

${otherFixtures}
`);
        return root;
    } catch (error) { await rm(root, { recursive: true, force: true }); throw error; }
}

async function rustSyntheticCheckout(): Promise<string> {
    const root = await mkdtemp(resolve(tmpdir(), 'noesis-stage0-rust-evidence-'));
    const rust = resolve(root, 'brain-rs');
    try {
        for (const dir of ['src', 'tests', 'server/src', 'server/tests'])
            await mkdir(resolve(rust, dir), { recursive: true });
        await writeFile(resolve(rust, 'Cargo.toml'), '[workspace]\nmembers = ["server"]\nresolver = "2"\n');
        await writeFile(resolve(rust, 'server/Cargo.toml'), '[package]\nname = "noesis-brain-server"\nversion = "0.0.0"\nedition = "2021"\n');
        await writeFile(resolve(rust, 'server/src/lib.rs'), `#[test]
fn good() {
    assert_eq!(std::env::var("NOESIS_STAGE0_FIXTURE_ONLY").unwrap(), "1");
    assert!(std::env::var("NOESIS_FAKE_PRODUCTION_TOKEN").is_err());
    println!("${marker}");
}
`);
        await execute('cargo', ['generate-lockfile', '--offline'], { cwd: rust });
        return root;
    } catch (error) { await rm(root, { recursive: true, force: true }); throw error; }
}

const nodeid = (name: string) => `test/test_adapter.py::test_${name}`;

describe('P-GOALRUNTIME-01 and P-GOALRUNTIME-02 actual bounded evidence', () => {
    it('accepts only exact selected successful fixture with exactly one marker', () => {
        fc.assert(fc.property(fc.boolean(), fc.uuid(), fc.integer({ min: 0, max: 5 }), (rust, id, mutation) => {
            const selector = `test_${id.replaceAll('-', '_')}`;
            const target = rust ? `test ${selector} ... ${marker}\nok\n` : `${marker}\n.\n`;
            const summary = rust ? 'test result: ok. 1 passed; 0 failed; 0 ignored; 0 measured; 9 filtered out; finished in 0.00s' : '1 passed in 0.01s';
            let output = target + summary;
            if (mutation === 1) output = output.replace(marker, `${marker} ${id}`);
            if (mutation === 2) output += `\n${marker}`;
            if (mutation === 3) output = output.replace('1 passed', '0 passed');
            if (mutation === 4) output = output.replace(marker, 'wrong marker');
            if (mutation === 5) output = output.replace(summary, '1 skipped in 0.01s');
            expect(fixturePassed(rust ? 'rust' : 'python', selector, output, marker)).toBe(mutation === 0);
        }), { seed, numRuns });
    });

    it('retains duplicate marker defect caught by the generated property', () => {
        const duplicated = `${marker}\n.\n1 passed in 0.01s\n${marker}`;
        expect(fixturePassed('python', 'test_00000000_0000_1000_8000_000000000000', duplicated, marker)).toBe(false);
    });

    it.skipIf(!existsSync(resolve(process.cwd(), '../brain/.venv/bin/python')) && process.env.NOESIS_REQUIRE_RUNTIME_EVIDENCE_TESTS !== '1')(
        'runs exact Python fixture, rejects failure, skips, duplicates, changed source; incomplete row is held', async () => {
        const root = await syntheticCheckout();
        const good = manifest({ eligible: nodeid('good') });
        process.env.NOESIS_FAKE_PRODUCTION_TOKEN = 'do-not-inherit';
        process.env.GRID_TEST_ENDPOINT = 'https://example.invalid';
        try {
            const receipts = await runRuntimeFixtures(root, good);
            expect(receipts).toHaveLength(1);
            expect(receipts[0]).toMatchObject({ fixture: nodeid('good'), case: 'eligible', passed: true, plannerDisabled: true });
            expect(receipts[0]!.artifactDigest).toMatch(/^[0-9a-f]{64}$/);
            expect(receipts[0]!.sourceDigest).toMatch(/^[0-9a-f]{64}$/);
            expect(receipts[0]!.fixtureRunId).toMatch(/^[0-9a-f-]{36}$/);
            const report = await evaluateStage0Readiness(runtimeFixtureRegistrations(root, [good]), ['python']);
            const row = report.executors.find(candidate => candidate.executorId === executor.name)!;
            expect(row.registered).toBe(true);
            expect(row.binding?.schemaHash).toBe(executor.schemaHash);
            expect(row.certified).toBe(false);
            expect(row.evidence).toHaveLength(0);
            expect(report.ready).toBe(false);
            const extraCases = Object.fromEntries(requiredReadinessCases(good.deadline).filter(testCase => testCase !== 'eligible')
                .map(testCase => [testCase, nodeid(testCase.replaceAll('-', '_'))]));
            const complete = manifest({ eligible: nodeid('good'), ...extraCases });
            const [registration] = runtimeFixtureRegistrations(root, [complete]);
            const completeReport = await evaluateStage0Readiness([registration!], ['python']);
            const completeRow = completeReport.executors.find(candidate => candidate.executorId === executor.name)!;
            expect(completeRow.shapeValid).toBe(true);
            expect(completeRow.certified).toBe(false);
            expect(await registration!.runFixtures()).toHaveLength(11);
            expect(completeRow.evidence).toHaveLength(0);
            expect(completeReport.ready).toBe(false);
            const fake = { ...registration!, runFixtures: async () => (await registration!.runFixtures()).map(receipt => ({ ...receipt })) };
            const fakeReport = await evaluateStage0Readiness([fake], ['python']);
            const fakeRow = fakeReport.executors.find(candidate => candidate.executorId === executor.name)!;
            expect(fakeRow.shapeValid).toBe(true);
            expect(fakeRow.certified).toBe(false);
            expect(fakeRow.evidence).toEqual([]);
            const [single] = runtimeFixtureRegistrations(root, [good]);
            const firstProof = (await single!.runFixtures())[0]!;
            await writeFile(resolve(root, 'brain/src/identity.py'), '# changed between evaluations');
            const secondProof = (await single!.runFixtures())[0]!;
            expect(secondProof.fixtureRunId).not.toBe(firstProof.fixtureRunId);
            expect(secondProof.sourceDigest).not.toBe(firstProof.sourceDigest);
            for (const name of ['skip', 'failure', 'missing', 'mutation']) {
                expect(await runRuntimeFixtures(root, manifest({ eligible: nodeid(name) }))).toEqual([]);
            }
            expect(await runRuntimeFixtures(root, manifest({ eligible: nodeid('good'), pause: nodeid('good') }))).toEqual([]);
        } finally {
            delete process.env.NOESIS_FAKE_PRODUCTION_TOKEN;
            delete process.env.GRID_TEST_ENDPOINT;
            await rm(root, { recursive: true, force: true });
        }
    }, 30_000);

    it.skipIf(spawnSync('cargo', ['--version']).status !== 0 && process.env.NOESIS_REQUIRE_RUNTIME_EVIDENCE_TESTS !== '1')(
        'builds a fresh Rust test binary and executes an exact selector with real marker', async () => {
        const root = await rustSyntheticCheckout();
        try {
            const receipts = await runRuntimeFixtures(root, { ...manifest({ eligible: 'good', pause: 'does_not_exist' }),
                runtime: 'rust', target: 'lib' });
            expect(receipts).toHaveLength(1);
            expect(receipts[0]).toMatchObject({ case: 'eligible', fixture: 'good', passed: true });
            expect(receipts[0]!.artifactDigest).toMatch(/^[0-9a-f]{64}$/);
        } finally { await rm(root, { recursive: true, force: true }); }
    }, 45_000);

    it('P-GOALRUNTIME-03 supplies only isolated fixture environment', () => {
        fc.assert(fc.property(fc.string(), fc.string(), (home, path) => {
            const environment = fixtureEnvironment(home, path);
            expect(environment).toEqual({ HOME: home, TMPDIR: home, PATH: path, LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8',
                NOESIS_STAGE0_FIXTURE_ONLY: '1', PYTHONDONTWRITEBYTECODE: '1', PYTEST_DISABLE_PLUGIN_AUTOLOAD: '1' });
        }), { seed, numRuns });
    });
});
