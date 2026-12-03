/**
 * P-MAPCTL-03 / P-MAPCTL-04: the world map's arrows (map-pan.ts). Generated inputs (fast-check);
 * MAPPAN_SEED repeats a run, MAPPAN_RUNS sets the count; the seed is printed.
 * P-MAPCTL-04 is a stateful test: random presses, releases and waits against a fake clock, compared
 * with the model `stepsAfter` (verification/tla/MapPanHold.tla, verification/lean/Verification/MapControls.lean).
 */
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { keyDir, mapOwnsKey, PAN_DELAY_MS, PAN_DIRS, PAN_REPEAT_MS, PAN_STEP_PX, panDrag, PanHold, stepsAfter, type PanDir, type PanTimers } from '../map-pan';

const seed = Number(process.env.MAPPAN_SEED ?? Date.now() % 2 ** 31);
const runs = Number(process.env.MAPPAN_RUNS ?? 1000);
const dir = fc.constantFrom(...PAN_DIRS);
const OPPOSITE: Record<PanDir, PanDir> = { left: 'right', right: 'left', up: 'down', down: 'up' };

describe('P-MAPCTL-03 one step its way', () => {
    it('each arrow is one fixed step along one screen axis, its own way; opposite arrows undo each other', () => {
        console.log(`[P-MAPCTL-03] seed=${seed} runs=${runs}`);
        fc.assert(fc.property(fc.array(dir, { maxLength: 60 }), (seq) => {
            let x = 0;
            let y = 0;
            for (const d of seq) {
                const [dx, dy] = panDrag(d);
                expect(Math.abs(dx) + Math.abs(dy)).toBe(PAN_STEP_PX); // one step, on one axis
                expect(dx === 0 || dy === 0).toBe(true);
                // the world follows the drag: ← drags right (dx > 0), ↑ drags down (dy > 0)
                if (d === 'left') expect(dx).toBeGreaterThan(0);
                if (d === 'right') expect(dx).toBeLessThan(0);
                if (d === 'up') expect(dy).toBeGreaterThan(0);
                if (d === 'down') expect(dy).toBeLessThan(0);
                const [ox, oy] = panDrag(OPPOSITE[d]);
                expect([dx + ox, dy + oy]).toEqual([0, 0]);
                x += dx;
                y += dy;
            }
            const n = (d: PanDir): number => seq.filter((s) => s === d).length;
            expect(x).toBe(PAN_STEP_PX * (n('left') - n('right')));
            expect(y).toBe(PAN_STEP_PX * (n('up') - n('down')));
        }), { seed, numRuns: runs });
    });

    it('only the four arrow keys are arrows', () => {
        const arrows: Record<string, PanDir> = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' };
        fc.assert(fc.property(fc.oneof(fc.string(), fc.constantFrom(...Object.keys(arrows), 'Left', 'arrowleft', 'a', ' ', ''), fc.anything()), (k) => {
            expect(keyDir(k)).toBe(typeof k === 'string' && Object.hasOwn(arrows, k) ? arrows[k] : null);
        }), { seed, numRuns: runs });
        // regression (seed 1): a key named like an object's own method is no arrow
        for (const k of ['toString', 'constructor', '__proto__', 'hasOwnProperty']) expect(keyDir(k)).toBeNull();
    });

    it('the map takes a key only with no Ctrl/Alt/Meta and not while typing', () => {
        const tag = fc.constantFrom('INPUT', 'input', 'TEXTAREA', 'SELECT', 'BUTTON', 'CANVAS', 'DIV', 'BODY', undefined);
        fc.assert(fc.property(fc.boolean(), fc.boolean(), fc.boolean(), tag, fc.boolean(), (ctrlKey, altKey, metaKey, tagName, isContentEditable) => {
            const typing = isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(String(tagName).toUpperCase());
            expect(mapOwnsKey({ ctrlKey, altKey, metaKey, target: { tagName, isContentEditable } })).toBe(!(ctrlKey || altKey || metaKey || typing));
        }), { seed, numRuns: runs });
        expect(mapOwnsKey({ target: null })).toBe(true);
    });
});

/** A fake clock: timers run in time order as it advances. */
class Clock implements PanTimers {
    now = 0;
    private next = 1;
    timers = new Map<number, { at: number; f: () => void }>();
    setTimeout(f: () => void, ms: number): unknown {
        const id = this.next++;
        this.timers.set(id, { at: this.now + ms, f });
        return id;
    }
    clearTimeout(id: unknown): void {
        this.timers.delete(id as number);
    }
    advance(ms: number): void {
        const end = this.now + ms;
        for (;;) {
            let first: [number, { at: number; f: () => void }] | null = null;
            for (const e of this.timers) if (e[1].at <= end && (first === null || e[1].at < first[1].at)) first = e;
            if (first === null) break;
            this.timers.delete(first[0]);
            this.now = first[1].at;
            first[1].f();
        }
        this.now = end;
    }
}

type Op = { kind: 'press'; d: PanDir } | { kind: 'release'; d: PanDir | null } | { kind: 'wait'; ms: number };
const op: fc.Arbitrary<Op> = fc.oneof(
    dir.map((d): Op => ({ kind: 'press', d })),
    fc.option(dir, { nil: null }).map((d): Op => ({ kind: 'release', d })),
    fc.oneof(fc.integer({ min: 0, max: 80 }), fc.integer({ min: 0, max: 2_000 }), fc.constantFrom(PAN_DELAY_MS, PAN_REPEAT_MS, PAN_DELAY_MS - 1)).map((ms): Op => ({ kind: 'wait', ms })),
);

describe('P-MAPCTL-04 holding repeats, letting go stops', () => {
    it('steps match the model for any presses, releases and waits; one timer at most, none when nothing is held', () => {
        console.log(`[P-MAPCTL-04] seed=${seed} runs=${runs}`);
        fc.assert(fc.property(fc.array(op, { maxLength: 40 }), (ops) => {
            const clock = new Clock();
            const steps: PanDir[] = [];
            const hold = new PanHold((d) => steps.push(d), clock);
            // the model: the arrow held, when it was pressed, and the steps of the holds already let go
            let held: PanDir | null = null;
            let since = 0;
            const done: PanDir[] = [];
            const expected = (): PanDir[] => (held === null ? done : [...done, ...Array<PanDir>(stepsAfter(clock.now - since)).fill(held)]);
            for (const o of ops) {
                if (o.kind === 'press') {
                    if (held !== null) done.push(...Array<PanDir>(stepsAfter(clock.now - since)).fill(held));
                    hold.press(o.d);
                    held = o.d;
                    since = clock.now;
                } else if (o.kind === 'release') {
                    hold.release(o.d ?? undefined);
                    if (held !== null && (o.d === null || o.d === held)) {
                        done.push(...Array<PanDir>(stepsAfter(clock.now - since)).fill(held));
                        held = null;
                    }
                } else clock.advance(o.ms);
                expect(steps).toEqual(expected());
                expect(hold.current).toBe(held);
                expect(clock.timers.size).toBe(held === null ? 0 : 1);
            }
            // after a release, waiting never adds a step
            hold.release();
            const n = steps.length;
            clock.advance(10_000);
            expect(steps.length).toBe(n);
        }), { seed, numRuns: runs });
    });

    it('stepsAfter: one at the press, one more each repeat after the wait, never fewer as time goes on', () => {
        fc.assert(fc.property(fc.integer({ min: 0, max: 100_000 }), fc.integer({ min: 0, max: 100_000 }), (a, b) => {
            const [lo, hi] = a <= b ? [a, b] : [b, a];
            expect(stepsAfter(lo)).toBeLessThanOrEqual(stepsAfter(hi));
            expect(stepsAfter(lo)).toBeGreaterThanOrEqual(1);
            expect(stepsAfter(lo)).toBeLessThanOrEqual(2 + lo / PAN_REPEAT_MS);
        }), { seed, numRuns: runs });
        expect([stepsAfter(0), stepsAfter(PAN_DELAY_MS - 1), stepsAfter(PAN_DELAY_MS), stepsAfter(PAN_DELAY_MS + PAN_REPEAT_MS)]).toEqual([1, 1, 2, 3]);
        expect([stepsAfter(-1), stepsAfter(NaN), stepsAfter(Infinity)]).toEqual([0, 0, 1]);
    });
});
