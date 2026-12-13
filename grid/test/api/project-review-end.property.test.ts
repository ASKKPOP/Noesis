import { strict as assert } from 'node:assert';
import fc from 'fast-check';
import { it } from 'vitest';
import { decideEiaRun } from '../../src/project-eia.js';
import { changeSchedule, planDueReview } from '../../src/project-schedule.js';

const seed = Number(process.env.PBT_SEED ?? 240821);
const numRuns = Number(process.env.PBT_RUNS ?? 1000);
console.info({ seed, numRuns });

const day = 86_400_000;
const week = 7 * day;
const base = Date.UTC(2026, 11, 31);
const iso = (instant: number) => new Date(instant).toISOString();
const utcDay = (instant: number) => iso(instant).slice(0, 10);
const board = { ownerDid: 'owner', revisionId: 'current' };
const command = { did: board.ownerDid, active: true, revisionId: board.revisionId, enabled: true };

it('P-GEND-01 P-GEND-02 P-GEND-03: weekly review state matches the calendar through polling and retries', () => {
    const delays = fc.oneof(fc.integer({ min: 0, max: week * 3 }), fc.constantFrom(0, 1, day - 1, day, week - 1, week));
    const actions = fc.array(fc.tuple(
        fc.constantFrom('advance', 'poll', 'poll', 'pause', 'legacy_enable', 'set_end', 'freeze', 'restore'),
        delays,
    ), { minLength: 1, maxLength: 50 });
    fc.assert(fc.property(fc.constantFrom('saved', 'nous_eia'), fc.option(delays, { nil: null }), actions,
        (mode, initialEnd, steps) => {
            let now = base;
            let expectedDue: number | null = base;
            let nextRun: string | null = iso(base);
            let endDate = initialEnd === null ? null : utcDay(base + initialEnd);
            let active = true;
            let accepted = new Set<number>();
            for (const [op, delta] of steps) {
                if (op === 'advance') now += delta;
                if (op === 'freeze' || op === 'restore') active = op === 'restore';
                if (op === 'pause' || op === 'legacy_enable' || op === 'set_end') {
                    if (!active) continue;
                    const hadSchedule = expectedDue !== null && (endDate === null || utcDay(now) <= endDate);
                    const requestedEnd = op === 'set_end' ? utcDay(now + delta) : undefined;
                    const change = changeSchedule(nextRun, board, {
                        ...command, enabled: op !== 'pause', endDate: requestedEnd,
                    }, now, endDate);
                    assert.ok(typeof change !== 'string');
                    if (op === 'pause') expectedDue = null;
                    else if (op === 'legacy_enable' && endDate !== null) {
                        assert.equal(change.endDate, endDate);
                        if (!hadSchedule) expectedDue = null;
                    } else {
                        if (!hadSchedule) {
                            accepted = new Set();
                            expectedDue = now;
                        }
                        const expectedEnd = requestedEnd ?? (hadSchedule ? endDate : null);
                        assert.equal(change.endDate, expectedEnd);
                        if (expectedEnd !== null && utcDay(expectedDue!) > expectedEnd) expectedDue = null;
                    }
                    endDate = change.endDate;
                    nextRun = change.nextRun;
                }
                if (op === 'poll') {
                    const slot = nextRun;
                    const poll = (current: string | null) => mode === 'saved'
                        ? planDueReview(current, active, now, endDate)
                        : decideEiaRun({ mode, active, nextRun: current, endDate, grantId: 'grant', revisionId: 'current' },
                            { grantId: 'grant', parentId: 'current', nextRun: slot ?? '', startUtc: utcDay(now) }, now);
                    const result = poll(nextRun);
                    if (active && expectedDue !== null && expectedDue <= now && (endDate === null || utcDay(now) <= endDate)) {
                        assert.ok(!accepted.has(expectedDue));
                        accepted.add(expectedDue);
                        do { expectedDue += week; } while (expectedDue <= now);
                        if (endDate !== null && utcDay(expectedDue) > endDate) expectedDue = null;
                        assert.ok(result);
                        nextRun = result.nextRun;
                        assert.equal(poll(nextRun), null);
                    } else assert.equal(result, null);
                }
                assert.equal(nextRun, expectedDue === null ? null : iso(expectedDue));
            }
        }), { seed, numRuns });
});

it('P-GEND-01: accepts the last millisecond in the UTC end date and rejects the next instant', () => {
    fc.assert(fc.property(fc.integer({ min: 0, max: 3660 }), days => {
        const midnight = base + days * day;
        const endDate = utcDay(midnight);
        const oldDeadline = iso(midnight - week * 2);
        assert.deepEqual(planDueReview(oldDeadline, true, midnight + day - 1, endDate), { nextRun: null });
        assert.equal(planDueReview(oldDeadline, true, midnight + day, endDate), null);
    }), { seed, numRuns });
});
