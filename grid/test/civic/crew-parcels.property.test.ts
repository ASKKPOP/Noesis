/**
 * D-V3-46: each Genesis Core parcel is one crew-built parcel (founding-law GENESIS_CREW_PARCELS).
 * Ownership follows a parcel id, so a wrong table would sell the wrong room: correctness-critical.
 * P-CREWPARCEL-01…04 — verification/PROPERTIES.md. Generated inputs; FC_SEED or random, printed.
 * The crew's own parcel list is the fixture test/fixtures/crew-genesis-parcels.json (published model).
 */
import fc from 'fast-check';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildGenesisCoreParcels } from '../../src/civic/parcel-store.js';
import {
    crewParcelOf,
    GENESIS_CORE_SEED_PLAN,
    GENESIS_CREW_PARCELS,
    registryParcelOf,
} from '../../src/civic/founding-law.js';

const SEED = process.env.FC_SEED ? Number(process.env.FC_SEED) : Math.floor(Math.random() * 2 ** 31);
const RUNS = 10_000;
console.log(`[crew-parcels properties] seed=${SEED} runs=${RUNS}`);
const opts = { seed: SEED, numRuns: RUNS };

const crew = JSON.parse(readFileSync(new URL('../fixtures/crew-genesis-parcels.json', import.meta.url), 'utf8')) as {
    parcels: { id: string; wing: string; zone: string | null; offer?: string }[];
};
// Crew plan C: a room with no zone (wing F's empty shells) is not land: no registry parcel is it.
const zoned = crew.parcels.filter(p => p.zone !== null);
const unzoned = crew.parcels.filter(p => p.zone === null).map(p => p.id);
const seed = buildGenesisCoreParcels('genesis');
const seedIds = seed.map(p => p.id);
// decks 2 and 3 (opened 2026-12-01): genesis:<zone>:<n·(d−1)+k> is room k on deck d
const deck2Ids = [2, 3].flatMap(d => seed.filter(p => p.zoneId !== 'government_quarter').map(p => {
    const [g, z, n] = p.id.split(':');
    const perZone = seed.filter(q => q.zoneId === z).length;
    return `${g}:${z}:${String(Number(n) + perZone * (d - 1)).padStart(4, '0')}`;
}));
const crewIds = [...zoned.map(p => p.id), 'hub'];
const zoneOfCrew = new Map<string, string>([...zoned.map(p => [p.id, p.zone!] as const), ['hub', 'government_quarter']]);

describe('P-CREWPARCEL-01: the table is one-to-one', () => {
    it('every seed parcel maps to a distinct crew parcel, and back', () => {
        fc.assert(
            fc.property(fc.constantFrom(...seedIds), fc.constantFrom(...seedIds), (a, b) => {
                const ca = crewParcelOf(a), cb = crewParcelOf(b);
                expect(ca).not.toBeNull();
                expect(registryParcelOf(ca!)).toBe(a);
                if (a !== b) expect(ca).not.toBe(cb);
            }),
            opts,
        );
    });
    it('every crew parcel maps to a seed parcel, and back', () => {
        fc.assert(
            fc.property(fc.constantFrom(...crewIds), c => {
                const r = registryParcelOf(c);
                expect(r).not.toBeNull();
                expect(seedIds).toContain(r);
                expect(crewParcelOf(r!)).toBe(c);
            }),
            opts,
        );
    });
});

describe('P-CREWPARCEL-02: a parcel is a room of its own zone', () => {
    it('the crew parcel has the zone of the registry parcel (checked against the crew model)', () => {
        fc.assert(
            fc.property(fc.constantFrom(...seed), p => {
                expect(zoneOfCrew.get(crewParcelOf(p.id)!)).toBe(p.zoneId);
            }),
            opts,
        );
    });
    it('homes 0001-0012 are Wing A, 0013-0024 Wing D, all ready-built (Wing D since 2026-12-07, D-NH-16)', () => {
        const offer = new Map(crew.parcels.map(p => [p.id, p.offer]));
        fc.assert(
            fc.property(fc.integer({ min: 1, max: 24 }), n => {
                const c = crewParcelOf(`genesis:residential:${String(n).padStart(4, '0')}`)!;
                expect(c.startsWith(n <= 12 ? 'A-' : 'D-')).toBe(true);
                expect(offer.get(c)).toBe('ready_built');
            }),
            opts,
        );
    });
});

describe('P-CREWPARCEL-03: the table covers exactly the founding plan and the crew model', () => {
    it('per zone, as many crew parcels as seed parcels; every crew parcel listed once', () => {
        // A zone may span several bands (residential: Wing A, then Wing D): compare per zone.
        const perZone = new Map<string, number>();
        for (const e of GENESIS_CORE_SEED_PLAN) perZone.set(e.zoneId, (perZone.get(e.zoneId) ?? 0) + e.count);
        for (const [zone, n] of perZone) expect(GENESIS_CREW_PARCELS[zone]!.length).toBe(n);
        expect([...perZone.keys()].sort()).toEqual(Object.keys(GENESIS_CREW_PARCELS).sort());
        const all = Object.values(GENESIS_CREW_PARCELS).flat();
        expect(new Set(all).size).toBe(all.length);
        expect([...all].sort()).toEqual([...crewIds].sort());
    });
});

describe('P-CREWPARCEL-03: a room with no zone is no registry parcel (crew plan C)', () => {
    it('the fixture has wing F\'s unzoned shells, and none of them maps to or from the registry', () => {
        expect(unzoned.length).toBeGreaterThan(0);
        expect(unzoned.every(id => id.startsWith('F-'))).toBe(true);
        fc.assert(
            fc.property(fc.constantFrom(...unzoned), fc.constantFrom(...seedIds, ...deck2Ids), (shell, reg) => {
                expect(registryParcelOf(shell)).toBeNull();
                expect(crewParcelOf(reg)).not.toBe(shell);
            }),
            opts,
        );
    });
});

describe('P-CREWPARCEL-04: anything else maps to nothing and never throws', () => {
    it('other Grids, unknown zones, seq past deck 3, malformed ids → null', () => {
        const id = fc.oneof(
            fc.string(),
            fc.tuple(fc.stringMatching(/^[a-z0-9_-]{1,10}$/), fc.stringMatching(/^[a-z_]{1,20}$/), fc.integer({ min: 0, max: 9999 }))
                .map(([g, z, n]) => `${g}:${z}:${String(n).padStart(4, '0')}`),
            fc.integer({ min: 0, max: 9999 }).map(n => `genesis:residential:${String(n).padStart(4, '0')}`),
        );
        fc.assert(
            fc.property(id, s => {
                const c = crewParcelOf(s);
                // deck 2 (opened 2026-12-01) is part of the table: genesis:<zone>:<n+k> is room k on deck 2
                if (!seedIds.includes(s) && !deck2Ids.includes(s)) expect(c).toBeNull();
                else expect(c).not.toBeNull();
            }),
            opts,
        );
        fc.assert(fc.property(fc.string(), s => { if (!crewIds.includes(s)) expect(registryParcelOf(s)).toBeNull(); }), opts);
    });
});

describe('the Lean model checks this exact table', () => {
    it('verification/lean/Verification/CrewParcels.lean genesisTable equals GENESIS_CREW_PARCELS', () => {
        const lean = readFileSync(new URL('../../../verification/lean/Verification/CrewParcels.lean', import.meta.url), 'utf8');
        const body = lean.slice(lean.indexOf('def genesisTable'), lean.indexOf('def seedPlan'));
        const rows = [...body.matchAll(/\("([a-z_]+)", \[([^\]]*)\]\)/g)].map(m => [m[1], [...m[2]!.matchAll(/"([^"]+)"/g)].map(x => x[1])]);
        expect(Object.fromEntries(rows)).toEqual(GENESIS_CREW_PARCELS);
    });
});
