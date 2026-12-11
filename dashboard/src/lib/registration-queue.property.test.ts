/**
 * P-REGQUEUE-01, P-REGQUEUE-02 — the registration review queue's pure view (audit 2026-12-10, C1).
 * Generated rows; PBT_SEED picks the seed (2 seeds in CI review, 101 and 202).
 */
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
    bucketOf, countByFilter, matches, QUEUE_FILTERS, REJECT_REASON_CODES, rejectReasonToSend, viewQueue,
    type QueueRow,
} from './registration-queue';

const SEED = Number(process.env.PBT_SEED ?? 101);
const RUNS = 2000;
console.log(`[registration-queue] seed=${SEED} runs=${RUNS}`);

const status = fc.constantFrom('requested', 'polis_pending', 'approved', 'rejected' as const);
const rowsArb = fc.uniqueArray(fc.record({ request_id: fc.string({ minLength: 1, maxLength: 6 }), status }), {
    selector: (r) => r.request_id, maxLength: 80,
}) as fc.Arbitrary<QueueRow[]>;
const filterArb = fc.constantFrom(...QUEUE_FILTERS);

describe('P-REGQUEUE-01: what the queue shows', () => {
    it('shows only rows of its tab, at most one page, in the Grid order, and counts the whole tab', () => {
        fc.assert(fc.property(rowsArb, filterArb, fc.integer({ min: -50, max: 200 }), fc.integer({ min: 1, max: 30 }),
            (rows, filter, offset, limit) => {
                const v = viewQueue(rows, { filter, offset, focus: null, limit });
                const tab = rows.filter((r) => matches(v.filter, r.status));
                expect(v.filter).toBe(filter);
                expect(v.total).toBe(tab.length);
                expect(v.rows.length).toBeLessThanOrEqual(limit);
                expect(v.offset % limit).toBe(0);
                expect(v.offset).toBeGreaterThanOrEqual(0);
                if (tab.length > 0) expect(v.offset).toBeLessThan(tab.length);
                expect(v.rows).toEqual(tab.slice(v.offset, v.offset + limit));
                if (tab.length > 0) expect(v.rows.length).toBeGreaterThan(0);
            }), { seed: SEED, numRuns: RUNS });
    });

    it('a focused filing that is in the list is always on screen, on its own tab unless the asked tab holds it', () => {
        fc.assert(fc.property(rowsArb.filter((r) => r.length > 0), filterArb, fc.nat(), fc.integer({ min: 1, max: 30 }), fc.nat(),
            (rows, filter, pick, limit, offset) => {
                const target = rows[pick % rows.length];
                const v = viewQueue(rows, { filter, offset, focus: target.request_id, limit });
                expect(v.rows).toContain(target);
                expect(v.filter).toBe(matches(filter, target.status) ? filter : bucketOf(target.status));
            }), { seed: SEED, numRuns: RUNS });
    });

    it('a focus that is not in the list changes nothing', () => {
        fc.assert(fc.property(rowsArb, filterArb, fc.nat(100), (rows, filter, offset) => {
            const missing = '\u0000missing';
            expect(viewQueue(rows, { filter, offset, focus: missing })).toEqual(viewQueue(rows, { filter, offset, focus: null }));
        }), { seed: SEED, numRuns: RUNS });
    });

    it('the tab counts partition the list', () => {
        fc.assert(fc.property(rowsArb, (rows) => {
            const c = countByFilter(rows);
            expect(c.waiting + c.polis + c.approved + c.rejected).toBe(c.all);
            expect(c.all).toBe(rows.length);
        }), { seed: SEED, numRuns: RUNS });
    });
});

describe('P-REGQUEUE-02: a rejection carries a reason the reviewer picked', () => {
    it('sends exactly one of the Grid reasons, and nothing for anything else or no pick', () => {
        fc.assert(fc.property(fc.oneof(fc.constantFrom(...REJECT_REASON_CODES, null, undefined, ''), fc.string()), (picked) => {
            const sent = rejectReasonToSend(picked);
            if ((REJECT_REASON_CODES as readonly unknown[]).includes(picked)) expect(sent).toBe(picked);
            else expect(sent).toBeNull();
        }), { seed: SEED, numRuns: RUNS });
    });
});
