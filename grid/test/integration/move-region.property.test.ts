/**
 * P-MOVE-01, P-MOVE-02 — where a Nous stands is one fact. Over generated sequences of walks (to a
 * place next door, to where it already is, to a place with no road from here, to no place at all)
 * and Grid restarts, on the real launcher and runners (GENESIS_CONFIG's map):
 *   01  the roster's region (the registry, what `GET /api/v1/grid/nous` answers and what both
 *       Brains read to learn where they are) is always the map's region;
 *   02  a walk moves a Nous exactly when the map has a road from where it is to a place it is not
 *       at, and then it is audited once (`nous.moved`); any other walk changes nothing.
 * Before 2026-12-09 a walk moved the map and left the roster at the spawn region, so a Nous was
 * told it still stood there and walked to the same place for ever (Sophia, Agora ↔ Library).
 * Seed: MOVE_SEED (printed); 1,000 cases.
 */
import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { GenesisLauncher } from '../../src/genesis/launcher.js';
import { GENESIS_CONFIG } from '../../src/genesis/presets.js';
import { NousRunner } from '../../src/integration/nous-runner.js';
import type { IBrainBridge, BrainAction } from '../../src/integration/types.js';
import type { NousRecord } from '../../src/registry/types.js';
import type { NousPosition } from '../../src/space/types.js';

const SEED = Number(process.env['MOVE_SEED'] ?? Date.now() % 2147483647);
console.log(`[P-MOVE] seed=${SEED}`);
const RUNS = { numRuns: 1000, seed: SEED };

const NOUS = ['did:noesis:sophia', 'did:noesis:hermes', 'did:noesis:themis'];
const PLACES = [...GENESIS_CONFIG.regions.map((r) => r.id), 'nowhere'];

/** The roads, worked out here from the config, apart from the map's own code. */
function road(from: string, to: string): boolean {
    return GENESIS_CONFIG.connections.some((c) =>
        (c.fromRegion === from && c.toRegion === to) || (c.bidirectional && c.fromRegion === to && c.toRegion === from));
}

interface Saved { records: NousRecord[]; positions: NousPosition[] }

function boot(saved?: Saved): { launcher: GenesisLauncher; walk: (who: string, to: string) => Promise<void> } {
    const launcher = new GenesisLauncher(GENESIS_CONFIG);
    launcher.bootstrap({ skipSeedNous: true });
    if (saved) {
        launcher.registry.loadRecords(saved.records.map((r) => ({ ...r })));
        launcher.space.loadPositions(saved.positions.map((p) => ({ ...p })));
    } else {
        NOUS.forEach((did, i) => launcher.spawnNous(`N${i}`, did, `pk${i}`, 'agora'));
    }
    let next: BrainAction[] = [];
    const bridge: IBrainBridge = {
        connected: true, sendTick: async () => { const a = next; next = []; return a; }, sendMessage: async () => [],
        sendEvent: () => {}, getState: async () => ({}), queryMemory: async () => ({ entries: [] }),
        forceTelos: async () => ({ telos_hash_before: '', telos_hash_after: '' }),
    };
    const runners = new Map(NOUS.map((did, i) => [did, new NousRunner({
        nousDid: did, nousName: `N${i}`, bridge, space: launcher.space, audit: launcher.audit,
        registry: launcher.registry, economy: launcher.economy,
    })]));
    let tick = 1;
    const walk = async (who: string, to: string) => {
        next = [{ action_type: 'move', channel: '', text: '', metadata: { region: to } }];
        await runners.get(who)!.tick(tick++, 0);
    };
    return { launcher, walk };
}

type Step = { t: 'walk'; who: number; to: number } | { t: 'restart' };
const step: fc.Arbitrary<Step> = fc.oneof(
    { weight: 6, arbitrary: fc.record({ t: fc.constant('walk' as const), who: fc.nat(NOUS.length - 1), to: fc.nat(PLACES.length - 1) }) },
    { weight: 1, arbitrary: fc.record({ t: fc.constant('restart' as const) }) },
);

describe('P-MOVE: the roster says where a Nous really is', () => {
    it('P-MOVE-01, P-MOVE-02: walks and restarts keep the roster on the map', async () => {
        const seen = { moved: 0, refused: 0, restarts: 0, awayFromSpawn: 0 };
        await fc.assert(fc.asyncProperty(fc.array(step, { minLength: 4, maxLength: 30 }), async (steps) => {
            let world = boot();
            // where each Nous stands, worked out here
            const at = new Map(NOUS.map((d) => [d, 'agora']));
            let audited = 0;
            for (const s of steps) {
                if (s.t === 'restart') {
                    const saved = { records: world.launcher.registry.all(), positions: world.launcher.space.allPositions() };
                    world = boot(saved);
                    audited = 0; // a fresh audit chain in this test
                    seen.restarts++;
                } else {
                    const who = NOUS[s.who]!;
                    const to = PLACES[s.to]!;
                    const goes = to !== at.get(who) && road(at.get(who)!, to);
                    await world.walk(who, to);
                    if (goes) { at.set(who, to); seen.moved++; } else { seen.refused++; }
                    const moves = world.launcher.audit.query({ eventType: 'nous.moved' }).length;
                    expect(moves - audited, `P-MOVE-02: ${who} → ${to}`).toBe(goes ? 1 : 0);
                    audited = moves;
                }
                for (const did of NOUS) {
                    const roster = world.launcher.registry.get(did)?.region;
                    const map = world.launcher.space.getPosition(did)?.regionId;
                    expect(map, `P-MOVE-02: map of ${did}`).toBe(at.get(did));
                    expect(roster, `P-MOVE-01: roster of ${did}`).toBe(map);
                    seen.awayFromSpawn += Number(roster !== 'agora');
                }
            }
        }), RUNS);
        console.log(`[P-MOVE] reached: ${JSON.stringify(seen)}`);
        expect(seen.moved > 0 && seen.refused > 0 && seen.restarts > 0 && seen.awayFromSpawn > 0).toBe(true);
    });
});
