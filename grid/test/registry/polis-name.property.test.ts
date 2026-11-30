/**
 * P-POLIS-01 (D-V3-31): `polisNameOf` names a Grid's government `<GridName> Polis` with the name capitalised;
 * only the first character changes. Generated inputs, seed printed (FC_SEED / PBT_SEED; PBT_RUNS).
 */
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { gridRecordFromConfig, polisNameOf } from '../../src/registry/grid-record-from-config.js';

const SEED_ENV = process.env.FC_SEED ?? process.env.PBT_SEED;
const SEED = SEED_ENV !== undefined ? Number(SEED_ENV) : Date.now() % 2147483647;
const RUNS = Number(process.env.PBT_RUNS ?? 1000);
console.log(`[polis name] seed=${SEED} runs=${RUNS}`);

describe('P-POLIS-01 polis name', () => {
    it('names the Genesis government "Genesis Polis" (the prod config name is lower case)', () => {
        expect(polisNameOf('genesis')).toBe('Genesis Polis');
        expect(polisNameOf('Genesis')).toBe('Genesis Polis');
        expect(polisNameOf('moon')).toBe('Moon Polis');
    });

    it('the record built from a config carries the capitalised name', () => {
        const r = gridRecordFromConfig({ gridName: 'genesis', gridDomain: 'g', environment: 'earth_orbit' } as never);
        expect(r.polisName).toBe('Genesis Polis');
        expect(r.name).toBe('genesis');
    });

    it('capitalises only the first character and always ends " Polis"', () => {
        fc.assert(fc.property(fc.string({ minLength: 1, maxLength: 40 }), (name) => {
            const p = polisNameOf(name);
            expect(p.endsWith(' Polis')).toBe(true);
            const body = p.slice(0, -' Polis'.length);
            expect(body.toLowerCase()).toBe(`${name.charAt(0).toUpperCase()}${name.slice(1)}`.toLowerCase());
            expect(body.slice(name.charAt(0).toUpperCase().length)).toBe(name.slice(1));
            expect(body.startsWith(name.charAt(0).toUpperCase())).toBe(true);
        }), { seed: SEED, numRuns: RUNS });
    });
});
