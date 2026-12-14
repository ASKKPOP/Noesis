import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { fictionalJob, runContinuityCases, tickFictionalJob } from '../../../scripts/simulation/nous-continuity-sandbox.mjs';

const seed = Number(process.env.PBT_SEED ?? 121335);
const numRuns = Number(process.env.PBT_RUNS ?? 1_000);
const config = { seed, numRuns };
const startTick = fc.integer({ min: 0, max: 1_000_000 });
console.info('Continuity simulator property tests', config);

describe('Fictional Nous continuity', () => {
    it('P-CONTINUITYSIM-01/02 reconciles the same effect once after a lease and temporary outage', () => {
        fc.assert(fc.property(startTick, fc.boolean(), fc.integer({ min: 0, max: 20 }),
            fc.integer({ min: 0, max: 20 }), (start, sent, offlineTicks, lostReceiptTicks) => {
                const [claimed] = tickFictionalJob(fictionalJob(start), start, {
                    crash: sent ? 'after-effect' : 'before-effect',
                });
                expect(claimed.status).toBe('claimed');
                expect(claimed.effects).toBe(sent ? 1 : 0);
                const recoveryTick = start + Math.max(2, offlineTicks + 1) + lostReceiptTicks;
                let job = claimed;
                for (let tick = start + 1; tick < recoveryTick; tick++) {
                    [job] = tickFictionalJob(job, tick, {
                        online: tick > start + offlineTicks,
                        receiverAvailable: false,
                    });
                    expect(job).toEqual(claimed);
                }
                [job] = tickFictionalJob(job, recoveryTick);
                expect(job).toMatchObject({ status: 'done', effects: 1, leaseUntil: null });
                const [replay] = tickFictionalJob(job, recoveryTick + 1);
                expect(replay).toEqual(job);
            }), config);
    });

    it('P-CONTINUITYSIM-02 serves the oldest ready job at the first allowed opportunity after four ticks', () => {
        fc.assert(fc.property(startTick, fc.array(fc.boolean(), { minLength: 4, maxLength: 24 }),
            (start, eligibleTicks) => {
                const eligible = [...eligibleTicks, true];
                const expected = eligible.findIndex((allowed, age) => allowed && age >= 4);
                let job = fictionalJob(start);
                for (const [age, allowed] of eligible.entries()) {
                    [job] = tickFictionalJob(job, start + age, { authorized: allowed, higherPriority: true });
                    expect(job.status).toBe(age < expected ? 'queued' : 'done');
                    expect(job.effects).toBe(age < expected ? 0 : 1);
                }
            }), config);
    });

    it('P-CONTINUITYSIM-01/02 distinguishes the deliberately faulty profile on every generated seed', () => {
        const failureIds = ['before-effect', 'after-effect', 'unknown-receipt', 'priority-pressure'];
        fc.assert(fc.property(fc.integer({ min: 0, max: 2_147_483_647 }), value => {
            const clean = runContinuityCases({ seed: value, profile: 'recovery' });
            const faulty = runContinuityCases({ seed: value, profile: 'pending-only' });
            expect(clean).toHaveLength(8);
            expect(clean.every((result: { passed: boolean }) => result.passed)).toBe(true);
            expect(faulty.filter((result: { passed: boolean }) => !result.passed).map((result: { id: string }) => result.id))
                .toEqual(failureIds);
            expect(runContinuityCases({ seed: value, profile: 'recovery' })).toEqual(clean);
        }), config);
    });
});
