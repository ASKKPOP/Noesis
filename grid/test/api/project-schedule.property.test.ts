import { strict as assert } from 'node:assert';
import fc from 'fast-check';
import { it } from 'vitest';
import { changeSchedule, planDueReview } from '../../src/project-schedule.js';

const seed = Number(process.env.PBT_SEED ?? 30101);
const numRuns = Number(process.env.PBT_RUNS ?? 1000);
console.info({ seed, numRuns });

it('P-GREV-01: paused or suspended boards never run, repeated enables and retries preserve cadence', () => {
    const week = 604800000;
    const action = fc.constantFrom('enable', 'pause', 'freeze', 'restore', 'tick', 'tick', 'save', 'foreign', 'stale');
    const delay = fc.constantFrom(0, 1, week - 1, week, week + 1, week * 5, week * 10 + 200);
    fc.assert(fc.property(fc.array(fc.tuple(action, delay), { minLength: 1, maxLength: 60 }), steps => {
        let now = Date.UTC(2026, 11, 12);
        let next: string | null = null;
        let expected: number | null = null;
        let active = true;
        let head = 1;
        for (const [op, delta] of steps) {
            now += delta;
            if (op === 'freeze' || op === 'restore') active = op === 'restore';
            if (op === 'save' && active) head++;
            if (op === 'enable' || op === 'pause' || op === 'foreign' || op === 'stale') {
                const change = changeSchedule(next, { ownerDid: 'owner', revisionId: String(head) }, {
                    did: op === 'foreign' ? 'reader' : 'owner', active, enabled: op !== 'pause',
                    revisionId: String(op === 'stale' ? head - 1 : head),
                }, now);
                if (op === 'foreign') assert.equal(change, 'board_not_found');
                else if (!active) assert.equal(change, 'inactive_account');
                else if (op === 'stale') assert.equal(change, 'stale_parent');
                else {
                    assert.ok(typeof change !== 'string');
                    next = change.nextRun;
                    if (op === 'pause') expected = null;
                    else expected ??= now;
                }
            }
            if (op === 'tick') {
                const after = planDueReview(next, active, now, null);
                if (active && expected !== null && expected <= now) {
                    do { expected += week; } while (expected <= now);
                    assert.ok(after);
                    next = after.nextRun;
                    assert.equal(planDueReview(next, active, now, null), null);
                } else assert.equal(after, null);
            }
            assert.equal(next, expected === null ? null : new Date(expected).toISOString());
        }
    }), { seed, numRuns });
});

it('ends at the last supported UTC date when the next weekly slot is in year 10000', () => {
    const slot = '9999-12-31T00:00:00.000Z';
    const lastInstant = Date.parse('9999-12-31T23:59:59.999Z');
    assert.deepEqual(planDueReview(slot, true, lastInstant, '9999-12-31'), { nextRun: null });
    assert.equal(planDueReview(slot, true, lastInstant + 1, '9999-12-31'), null);
});
