import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = fileURLToPath(new URL('../../', import.meta.url));
const brain = path.join(root, 'brain');
const python = process.env.NOESIS_BRAIN_PYTHON ?? path.join(brain, '.venv', 'bin', 'python');
const env = { ...process.env, PYTHONPATH: path.join(brain, 'src') };
const rustReplay = process.env.NOESIS_RUST_REPLAY ?? path.join(root, 'brain-rs', 'target', 'debug', 'noesis-brain-replay');
const seeds = ['20261213', '20261214'];

// Run the actual scheduler handler against disposable persistent state. Exit the
// child without cleanup at the named boundary, then start a fresh handler.
const probe = String.raw`
import asyncio
import json
import os
from pathlib import Path
import sqlite3
import subprocess
import sys
import tempfile

from noesis_brain.memory.sqlite_store import MemoryStore
from noesis_brain.memory.stream import MemoryStream
from test.test_scheduler_integration import SOPHIA_YAML, _handler


def handler(directory):
    return _handler(MemoryStream(MemoryStore(directory / 'memory.db')), str(directory))


def enqueue(h, note, tick, priority=0):
    scheduled = h.schedule_task({
        'kind': 'remember', 'due_tick': tick, 'priority': priority, 'payload': {'note': note},
    })
    assert scheduled['ok'], scheduled
    return scheduled['id']


def effects(h, note):
    return sum(item.content == 'Scheduled task: ' + note for item in h.memory.recent(limit=50))


async def worker(boundary, directory):
    h = handler(directory)
    work_id = enqueue(h, 'interrupted', 1)
    enqueue(h, 'unrelated', 2)
    (directory / 'work.json').write_text(json.dumps(work_id))
    if boundary == 'before claim':
        os._exit(81)
    if boundary == 'after claim, before effect':
        mark_started = h._task_queue.mark_started

        def interrupt_after_claim(task_id):
            mark_started(task_id)
            os._exit(81)

        h._task_queue.mark_started = interrupt_after_claim
    else:
        def interrupt_before_completion(_task_id):
            assert effects(h, 'interrupted') == 1
            os._exit(81)

        h._task_queue.mark_done = interrupt_before_completion
    await h.on_tick({'tick': 1})
    raise AssertionError('fault injection was never reached')


results = []


def start_interrupted(boundary, directory):
    child = subprocess.run([sys.executable, '-c', sys.argv[1], sys.argv[1], boundary, str(directory)], timeout=25)
    assert child.returncode == 81, (boundary, child.returncode)


async def interruption(boundary, directory):
    start_interrupted(boundary, directory)
    h = handler(directory)
    work_id = json.loads((directory / 'work.json').read_text())
    before = h._task_queue.get(work_id).status
    first_done = None
    for tick in range(2, 258):
        await h.on_tick({'tick': tick})
        if first_done is None and h._task_queue.get(work_id).status == 'done':
            first_done = tick
    after = h._task_queue.get(work_id).status
    observed_effects = effects(h, 'interrupted')
    assert effects(h, 'unrelated') == 1, 'unrelated work did not continue'
    progress = f'first completed at tick {first_done}' if first_done else 'no completion in 256 ticks'
    results.append({
        'case': boundary,
        'ok': after == 'done' and observed_effects == 1,
        'observed': f'{before} → {after}; {progress}; effects={observed_effects}; unrelated work completed',
    })


def rust_restart(replay, directory):
    start_interrupted('after claim, before effect', directory)
    request = directory / 'ticks.json'
    request.write_text(json.dumps({
        'yaml': SOPHIA_YAML.read_text(), 'did': 'did:noesis:sophia',
        'data_dir': str(directory), 'ticks': list(range(2, 258)),
    }))
    completed = subprocess.run([replay, str(request)], check=True, capture_output=True, text=True, timeout=45)
    last = json.loads(json.loads(completed.stdout)[-1]['state'])['scheduler']
    with sqlite3.connect(directory / 'nous.db') as database:
        def effect(note):
            return database.execute('SELECT COUNT(*) FROM memories WHERE content = ?', ('Scheduled task: ' + note,)).fetchone()[0]
        interrupted, control = effect('interrupted'), effect('unrelated')
    assert control == 1, 'unrelated Rust work did not continue'
    results.append({
        'case': 'Rust restarts over the same persisted claim',
        'ok': last['counts']['started'] == 0 and interrupted == 1,
        'observed': f"after 256 ticks: {last['counts']['started']} still started; effects={interrupted}; unrelated work completed",
    })


async def load(directory):
    h = handler(directory)
    work_id = enqueue(h, 'old due work', 1)
    for tick in range(1, 257):
        enqueue(h, 'new high priority work', tick, priority=9)
        await h.on_tick({'tick': tick})
    after = h._task_queue.get(work_id).status
    finished = h.get_state()['scheduler']['counts']['done']
    await h.on_tick({'tick': 257})
    drained = h._task_queue.get(work_id).status
    results.append({
        'case': 'continuous higher-priority arrivals',
        'ok': after == 'done',
        'observed': f'{after} after 256 ticks; {finished} scheduled tasks completed',
    })
    results.append({
        'case': 'higher-priority arrivals cease',
        'ok': drained == 'done' and effects(h, 'old due work') == 1,
        'observed': f'{drained} after one unopposed tick',
    })


if len(sys.argv) == 4:
    asyncio.run(worker(sys.argv[2], Path(sys.argv[3])))
else:
    for boundary in ('before claim', 'after claim, before effect', 'after effect, before completion'):
        with tempfile.TemporaryDirectory() as directory:
            asyncio.run(interruption(boundary, Path(directory)))
    with tempfile.TemporaryDirectory() as directory:
        asyncio.run(load(Path(directory)))
    if len(sys.argv) == 3:
        with tempfile.TemporaryDirectory() as directory:
            rust_restart(sys.argv[2], Path(directory))
    print(json.dumps(results))
`;

function run(program, args, options) {
    const result = spawnSync(program, args, { ...options, timeout: 150_000, maxBuffer: 2 * 1024 * 1024 });
    if (result.error) throw result.error;
    if (result.status !== 0) throw new Error(`${program} exited with ${result.status}${result.stderr ?? ''}`);
    return result;
}

const suite = [
    'test/test_clock_follower.py',
    'test/test_own_clock_properties.py',
    'test/test_wire_tick_driver.py',
    'test/test_scheduler.py',
    'test/test_scheduler_integration.py',
    'test/test_work_cycle_guard.py',
    'test/test_work_properties.py',
    'test/test_peer_inbox.py',
];
if (!process.argv.includes('--probes-only')) {
    for (const seed of seeds) {
        run(python, ['-m', 'pytest', '-q', ...suite], {
            cwd: brain, stdio: 'inherit', env: { ...env, PBT_SEED: seed, PBT_CASES: '1000' },
        });
        run('npm', ['run', 'test', '-w', 'grid', '--', 'test/api/works-route.test.ts', 'test/work/work.property.test.ts'], {
            cwd: root, stdio: 'inherit', env: { ...process.env, PBT_SEED: seed, PBT_RUNS: '1000' },
        });
    }
}

const hasRustReplay = existsSync(rustReplay);
if (!hasRustReplay) process.stdout.write('SKIP Rust persisted-claim probe | build noesis-brain-replay or set NOESIS_RUST_REPLAY\n');
const result = run(python, ['-c', probe, probe, ...(hasRustReplay ? [path.resolve(rustReplay)] : [])], {
    cwd: brain, env, encoding: 'utf8',
});
const cases = JSON.parse(result.stdout.trim().split('\n').at(-1));
for (const item of cases) {
    process.stdout.write(`${item.ok ? 'PASS' : 'FAIL'} ${item.case} | ${item.observed}\n`);
}
if (cases.some(item => !item.ok)) process.exitCode = 1;
