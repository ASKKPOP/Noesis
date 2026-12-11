/**
 * P-INSPNOTE-01 (audit 2026-12-10 C2): the Portal administrator's note rule. A pass may carry any
 * note of at most 500 characters, the empty one included; a fail needs a note with something in it.
 * PBT_SEED picks the seed.
 */
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { INSPECTION_NOTE_MAX, portalVerdictNoteOk } from '../../src/civic/inspection-note.js';

const SEED = Number(process.env.PBT_SEED ?? 101);
const RUNS = 5000;
console.log(`[inspection-note] seed=${SEED} runs=${RUNS}`);

const noteArb = fc.oneof(
    fc.string({ maxLength: 520 }),
    fc.constantFrom('', ' ', '\n\t', 'x'.repeat(500), 'x'.repeat(501)),
);

describe('P-INSPNOTE-01', () => {
    it('a pass takes any string note up to the limit, empty included', () => {
        fc.assert(fc.property(noteArb, (note) => {
            expect(portalVerdictNoteOk('pass', note)).toBe(note.length <= INSPECTION_NOTE_MAX);
        }), { seed: SEED, numRuns: RUNS });
    });

    it('a fail takes a note only when it has something besides spaces and is within the limit', () => {
        fc.assert(fc.property(noteArb, (note) => {
            expect(portalVerdictNoteOk('fail', note)).toBe(note.length <= INSPECTION_NOTE_MAX && note.trim().length > 0);
        }), { seed: SEED, numRuns: RUNS });
    });

    it('anything that is not a string is never a note', () => {
        fc.assert(fc.property(fc.anything().filter((v) => typeof v !== 'string'), fc.constantFrom('pass', 'fail' as const), (v, verdict) => {
            expect(portalVerdictNoteOk(verdict, v)).toBe(false);
        }), { seed: SEED, numRuns: RUNS });
    });

    it('whatever a fail accepts, a pass accepts too', () => {
        fc.assert(fc.property(noteArb, (note) => {
            if (portalVerdictNoteOk('fail', note)) expect(portalVerdictNoteOk('pass', note)).toBe(true);
        }), { seed: SEED, numRuns: RUNS });
    });
});
