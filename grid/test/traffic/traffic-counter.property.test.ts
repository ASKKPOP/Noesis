/**
 * P-TRAFFIC-01..03 — the traffic counter (grid/src/traffic/traffic-counter.ts), on generated
 * sequences of messages and clock steps (a stateful model test). Seed: FC_SEED (printed).
 */
import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { TrafficCounter, WINDOW_MINUTES, MINUTE_MS } from '../../src/traffic/traffic-counter.js';

const seed = Number(process.env.FC_SEED ?? Date.now() % 2 ** 31);
console.log(`[traffic-counter.property] FC_SEED=${seed}`);
const runs = Number(process.env.FC_RUNS ?? 1000);

// a step: a message now, or the clock moving forward by 0..3 minutes (in ms)
const step = fc.oneof(
    fc.constant({ kind: 'msg' as const }),
    fc.integer({ min: 0, max: 3 * MINUTE_MS }).map((ms) => ({ kind: 'tick' as const, ms })),
);
const start = fc.integer({ min: 0, max: 2 ** 40 });

describe('traffic counter', () => {
    it('P-TRAFFIC-01: a snapshot is WINDOW_MINUTES consecutive minutes, oldest first, ending at now', () => {
        fc.assert(fc.property(start, fc.array(step, { maxLength: 200, size: "max" }), (t0, steps) => {
            const c = new TrafficCounter();
            let now = t0;
            for (const s of steps) {
                if (s.kind === 'msg') c.record('nous_grid', now); else now += s.ms;
            }
            const per = c.snapshot(now).channels[0]!.per_minute;
            expect(per).toHaveLength(WINDOW_MINUTES);
            const last = Math.floor(now / MINUTE_MS);
            per.forEach((p, i) => expect(Date.parse(p.minute)).toBe((last - WINDOW_MINUTES + 1 + i) * MINUTE_MS));
        }), { seed, numRuns: runs });
    });

    it('P-TRAFFIC-02: each minute counts exactly the messages recorded in it (model-based)', () => {
        fc.assert(fc.property(start, fc.array(step, { minLength: 50, maxLength: 300, size: "max" }), (t0, steps) => {
            const c = new TrafficCounter();
            const model: number[] = []; // minute of every message
            let now = t0;
            for (const s of steps) {
                if (s.kind === 'msg') { c.record('nous_grid', now); model.push(Math.floor(now / MINUTE_MS)); } else now += s.ms;
            }
            for (const p of c.snapshot(now).channels[0]!.per_minute) {
                const m = Date.parse(p.minute) / MINUTE_MS;
                expect(p.count).toBe(model.filter((x) => x === m).length);
            }
        }), { seed, numRuns: runs });
    });

    it('P-TRAFFIC-03: never more than WINDOW_MINUTES minutes kept, even when the clock goes back', () => {
        // whole-minute steps (so a message lands in every minute of a long run) and a clock that may go back
        const minuteStep = fc.integer({ min: -2, max: 2 }).map((k) => ({ kind: 'tick' as const, ms: k * MINUTE_MS }));
        const anyStep = fc.oneof(step, minuteStep, fc.constant({ kind: 'msg' as const }), fc.constant({ kind: 'tick' as const, ms: MINUTE_MS }));
        fc.assert(fc.property(start, fc.array(anyStep, { minLength: 200, maxLength: 500 }), (t0, steps) => {
            const c = new TrafficCounter();
            let now = t0 + 10 * MINUTE_MS;
            for (const s of steps) {
                if (s.kind === 'msg') c.record('nous_grid', now); else now += s.ms;
                expect(c.kept('nous_grid')).toBeLessThanOrEqual(WINDOW_MINUTES);
            }
        }), { seed, numRuns: runs });
    });

    it('P-TRAFFIC-03: a message every minute for over an hour, then the clock steps back — still ≤ WINDOW_MINUTES kept', () => {
        fc.assert(fc.property(start, fc.array(fc.integer({ min: 0, max: MINUTE_MS - 1 }), { minLength: WINDOW_MINUTES + 1, maxLength: 200 }),
            fc.integer({ min: 1, max: 120 }), (t0, offsets, back) => {
                const c = new TrafficCounter();
                const m0 = Math.floor(t0 / MINUTE_MS);
                offsets.forEach((o, i) => {
                    c.record('nous_grid', (m0 + i) * MINUTE_MS + o);
                    expect(c.kept('nous_grid')).toBeLessThanOrEqual(WINDOW_MINUTES);
                });
                const end = (m0 + offsets.length - 1) * MINUTE_MS;
                expect(c.snapshot(end).channels[0]!.per_minute.reduce((a, p) => a + p.count, 0)).toBe(WINDOW_MINUTES);
                // the clock went back `back` minutes; an hour of messages from there on
                for (let i = 0; i < WINDOW_MINUTES; i++) {
                    c.record('nous_grid', end + (i - back) * MINUTE_MS);
                    expect(c.kept('nous_grid')).toBeLessThanOrEqual(WINDOW_MINUTES);
                }
            }), { seed, numRuns: runs });
    });

    it('regression: a message an hour old is gone; one 59 minutes old is still counted', () => {
        const c = new TrafficCounter();
        c.record('nous_grid', 0);
        c.record('nous_grid', 60_000);
        const per = c.snapshot(60 * MINUTE_MS).channels[0]!.per_minute;
        expect(per.reduce((a, p) => a + p.count, 0)).toBe(1);
        expect(per[0]!.count).toBe(1);
    });
});
