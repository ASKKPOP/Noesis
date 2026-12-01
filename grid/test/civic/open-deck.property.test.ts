/**
 * Opening deck 2 by Genesis Polis law ({action:'open_deck', deck}, 2026-12-01). Ownership follows a
 * parcel id and this is land law on a live Grid: correctness-critical, 10,000 cases × 10 seeds.
 * P-DECK-01…03 — verification/PROPERTIES.md. The crew's deck-2 rooms are the fixture
 * test/fixtures/crew-genesis-parcels-d2.json (published model, commit in the file). FC_SEED printed.
 */
import fc from 'fast-check';
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { buildGenesisCoreParcels } from '../../src/civic/parcel-store.js';
import { crewParcelOf, deckParcels, foundingStructureOf, registryParcelOf } from '../../src/civic/founding-law.js';
import { onLawEnacted } from '../../src/civic/ring-expansion.js';
import type { Parcel } from '../../src/civic/types.js';

const SEED = process.env.FC_SEED ? Number(process.env.FC_SEED) : Math.floor(Math.random() * 2 ** 31);
const RUNS = Number(process.env.FC_RUNS ?? 10_000);
console.log(`[open-deck properties] seed=${SEED} runs=${RUNS}`);
const opts = { seed: SEED, numRuns: RUNS };

const crew = JSON.parse(readFileSync(new URL('../fixtures/crew-genesis-parcels-d2.json', import.meta.url), 'utf8')) as {
    parcels: { id: string; wing: string; zone: string; offer?: string }[];
};
const seed = buildGenesisCoreParcels('genesis');
const seedMap = (): Map<string, Parcel> => new Map(seed.map(p => [p.id, p]));
const opened = deckParcels('genesis', 2, seedMap());
const d1Of = (room: string): string => registryParcelOf(room.replace(/-d2$/, '-d1'))!;

describe('P-DECK-01: the law opens exactly the crew\'s deck-2 rooms, one parcel each', () => {
    it('52 parcels, one per crew room of deck 2, each in the room\'s zone, mapping both ways', () => {
        expect(opened).toHaveLength(crew.parcels.length);
        expect(opened.map(p => crewParcelOf(p.id)).sort()).toEqual(crew.parcels.map(p => p.id).sort());
        fc.assert(fc.property(fc.constantFrom(...crew.parcels), (room) => {
            const id = registryParcelOf(room.id)!;
            expect(crewParcelOf(id)).toBe(room.id);
            const p = opened.find(q => q.id === id)!;
            expect(p.zoneId).toBe(room.zone);
            expect(seed.some(q => q.id === id)).toBe(false); // never a founding parcel
        }), opts);
    });
});

describe('P-DECK-02: each room opens as the crew built it, at its deck-1 room\'s terms', () => {
    it('homes sold empty; fitted rooms built; ring, price, sector of the room below; no owner', () => {
        fc.assert(fc.property(fc.constantFrom(...crew.parcels), (room) => {
            const p = opened.find(q => q.id === registryParcelOf(room.id))!;
            const below = seed.find(q => q.id === d1Of(room.id))!;
            if (room.offer === 'build_yourself') expect(p.structure).toBeNull();
            else expect(p.structure?.type).toBe(foundingStructureOf(below.id)?.type ?? below.structure?.type);
            expect([p.ring, p.priceWei, p.sector, p.level]).toEqual([below.ring, below.priceWei, below.sector, 1]);
            expect(p.ownerDid).toBeNull();
        }), opts);
    });
});

describe('P-DECK-03: enacting never changes land that exists, and opens nothing twice', () => {
    it('with any part of deck 2 already open (owned or not), only the missing rooms open', () => {
        fc.assert(fc.property(fc.subarray(opened), fc.array(fc.boolean(), { minLength: 52, maxLength: 52 }), (pre, owned) => {
            const m = seedMap();
            pre.forEach((p, i) => m.set(p.id, { ...p, ownerDid: owned[i] ? 'did:civic:noesis:someone' : null }));
            const again = deckParcels('genesis', 2, m);
            expect(again.length + pre.length).toBe(opened.length);
            for (const p of again) expect(m.has(p.id)).toBe(false);
            for (const p of again) m.set(p.id, p);
            expect(deckParcels('genesis', 2, m)).toEqual([]);
        }), opts);
    });

    it('deck 1, a deck the crew has not opened, a bad deck, another Grid → nothing', () => {
        fc.assert(fc.property(fc.oneof(fc.integer({ min: -5, max: 1 }), fc.integer({ min: 3, max: 50 }), fc.double()), fc.string(), (deck, g) => {
            expect(deckParcels('genesis', deck, seedMap())).toEqual([]);
            if (g !== 'genesis') expect(deckParcels(g, 2, seedMap())).toEqual([]);
        }), opts);
    });

    it('only an enacted {action:"open_deck", deck: integer ≥ 2} reaches the land; any other body does not', () => {
        const body = fc.oneof(
            fc.record({ action: fc.constantFrom('open_deck', 'seed_ring', 'other'), deck: fc.oneof(fc.integer({ min: -3, max: 6 }), fc.double(), fc.string()) }),
            fc.string(), fc.constant(null), fc.jsonValue(),
        );
        fc.assert(fc.property(body, fc.boolean(), (b, asText) => {
            const openDeck = vi.fn();
            onLawEnacted(asText ? JSON.stringify(b) : b, { openDeck });
            const ok = typeof b === 'object' && b !== null && (b as { action?: unknown }).action === 'open_deck'
                && Number.isInteger((b as { deck?: unknown }).deck) && ((b as { deck: number }).deck >= 2);
            expect(openDeck).toHaveBeenCalledTimes(ok ? 1 : 0);
            if (ok) expect(openDeck).toHaveBeenCalledWith((b as { deck: number }).deck);
        }), opts);
    });
});
