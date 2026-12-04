/**
 * P-PLACE-01, P-PLACE-02, P-PLACE-03 (and P-PLACE-04 below) — a citizen Nous gets its place on its first act. Over generated sequences of
 * first acts (also two at once), operator deletes, suspensions, revocations and Grid restarts, on
 * the real launcher, coordinator and runners:
 *   01  a runner is given only to an active citizen Nous that is not deleted, suspended or exiled —
 *       never to a person or a system agent;
 *   02  a Nous is registered (nous.spawned) at most once ever, with a zero balance;
 *   03  after a delete its Civic-DID reaches no runner.
 * The audit chain is touched, so run with 10 seeds (PLACE_SEED), 1,000 cases each.
 */
import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { GenesisLauncher } from '../../src/genesis/launcher.js';
import { TEST_CONFIG } from '../../src/genesis/presets.js';
import { GridCoordinator } from '../../src/integration/grid-coordinator.js';
import { NousRunner } from '../../src/integration/nous-runner.js';
import { createPlacer, placeDecision, placeName, type CivicHolder } from '../../src/integration/first-act-place.js';
import type { IBrainBridge } from '../../src/integration/types.js';
import type { NousRecord } from '../../src/registry/types.js';
import type { NousPosition } from '../../src/space/types.js';
import { NOUS_EXISTENCE_DID_RE } from '../../src/util/id-patterns.js';

const SEED = Number(process.env['PLACE_SEED'] ?? Date.now() % 2147483647);
console.log(`[P-PLACE] seed=${SEED}`);
const RUNS = { numRuns: 1000, seed: SEED };

const IDS = [
    'did:noesis:nous:june', 'did:noesis:nous:June', 'did:noesis:nous:a:b', 'did:noesis:nous:iris',
    'did:noesis:human:pat', 'did:noesis:sophia',
];
const civicOf = (i: number) => `did:civic:noesis:c${i}`;

const stubBridge: IBrainBridge = {
    connected: false, sendTick: async () => [], sendMessage: async () => [], sendEvent: () => {},
    getState: async () => ({}), queryMemory: async () => ({ entries: [] }),
    forceTelos: async () => ({ telos_hash_before: '', telos_hash_after: '' }),
};

interface World { launcher: GenesisLauncher; coordinator: GridCoordinator; place: (c: string) => Promise<NousRunner | undefined> }
interface Saved { records: Map<string, NousRecord>; positions: Map<string, NousPosition> }

/** A Grid as booted: infrastructure, the saved registry restored, a coordinator with no enrolled runners. */
function boot(civic: Map<string, CivicHolder>, saved: Saved, lookups: () => Promise<void>): World {
    const launcher = new GenesisLauncher(TEST_CONFIG);
    launcher.bootstrap({ skipSeedNous: true });
    launcher.registry.loadRecords([...saved.records.values()]);
    launcher.space.loadPositions([...saved.positions.values()]);
    const coordinator = new GridCoordinator(launcher);
    const place = createPlacer({
        civicHolder: async (c) => { await lookups(); return civic.get(c) ?? null; },
        publicKey: async (d) => { await lookups(); return `pk-${d}`; },
        registry: launcher.registry,
        space: launcher.space,
        spawn: (n, d, k, r) => launcher.spawnNous(n, d, k, r),
        region: TEST_CONFIG.regions[0]!.id,
        coordinator,
        makeRunner: (nousDid, nousName) => new NousRunner({
            nousDid, nousName, bridge: stubBridge, space: launcher.space, audit: launcher.audit,
            registry: launcher.registry, economy: launcher.economy,
        }),
        persist: async (record, position) => {
            saved.records.set(record.did, { ...record });
            if (position) saved.positions.set(record.did, { ...position });
        },
    });
    return { launcher, coordinator, place };
}

type Step =
    | { t: 'act'; who: number } | { t: 'twice'; who: number; other: number }
    | { t: 'delete'; who: number } | { t: 'suspend'; who: number } | { t: 'revoke'; who: number } | { t: 'restart' };
const who = fc.nat(IDS.length - 1);
const step: fc.Arbitrary<Step> = fc.oneof(
    { weight: 4, arbitrary: fc.record({ t: fc.constant('act' as const), who }) },
    { weight: 2, arbitrary: fc.record({ t: fc.constant('twice' as const), who, other: who }) },
    fc.record({ t: fc.constant('delete' as const), who }),
    fc.record({ t: fc.constant('suspend' as const), who }),
    fc.record({ t: fc.constant('revoke' as const), who }),
    fc.record({ t: fc.constant('restart' as const) }),
);

describe('P-PLACE-01..03 — first act, over sequences', () => {
    const reached = { placed: 0, refused: 0, deletedThenAct: 0, restartedThenAct: 0, together: 0 };
    it('only the owed get a place, once, and a deleted Nous keeps none', async () => {
        await fc.assert(fc.asyncProperty(fc.array(step, { maxLength: 12 }), async (steps) => {
            const civic = new Map<string, CivicHolder>(IDS.map((d, i) => [civicOf(i), { existenceDid: d, status: 'active' }]));
            const saved: Saved = { records: new Map(), positions: new Map() };
            const spawnedEver: string[] = [];   // from every Grid's audit chain, across restarts
            const deleted = new Set<string>(), suspended = new Set<string>(), revoked = new Set<number>();
            let restarts = 0;
            const lookups = async () => { await Promise.resolve(); };
            let w = boot(civic, saved, lookups);
            const spawns = () => w.launcher.audit.all().filter((e) => e.eventType === 'nous.spawned').map((e) => e.actorDid);

            const owed = (i: number) => NOUS_EXISTENCE_DID_RE.test(IDS[i]!) && !revoked.has(i) && !deleted.has(IDS[i]!) && !suspended.has(IDS[i]!);
            const hasPlace = (i: number) => w.coordinator.getRunnerByCivicDid(civicOf(i));
            const act = async (i: number) => {
                const before = hasPlace(i);
                const r = await w.place(civicOf(i));
                // a binding made earlier stays until delete or restart (the route's gates judge it again)
                const want = before !== undefined || owed(i);
                expect(r !== undefined).toBe(want);
                if (r) {
                    reached.placed++;
                    expect(r.nousDid).toBe(IDS[i]);
                    const rec = w.launcher.registry.get(r.nousDid)!;
                    expect(rec.balance_wei).toBe(0);
                    expect(w.launcher.space.getPosition(r.nousDid)).toBeDefined();
                } else reached.refused++;
                if (deleted.has(IDS[i]!)) reached.deletedThenAct++;
                if (restarts) reached.restartedThenAct++;
            };

            for (const s of steps) {
                if (s.t === 'act') await act(s.who);
                else if (s.t === 'twice') {
                    const wants = [s.who, s.who, s.other].map((i) => hasPlace(i) !== undefined || owed(i));
                    const rs = await Promise.all([s.who, s.who, s.other].map((i) => w.place(civicOf(i))));
                    expect(rs.map((r) => r !== undefined)).toEqual(wants);
                    expect(rs[0]).toBe(rs[1]);          // the same runner, not two
                    reached.together++;
                } else if (s.t === 'delete') {
                    const d = IDS[s.who]!;
                    if (w.launcher.registry.get(d) && !deleted.has(d)) {
                        // as the operator delete route does
                        w.launcher.registry.tombstone(d, 1, w.launcher.space);
                        w.coordinator.despawnNous(d);
                        saved.records.set(d, { ...w.launcher.registry.get(d)! });
                        saved.positions.delete(d);
                        deleted.add(d);
                        expect(hasPlace(s.who)).toBeUndefined();
                    }
                } else if (s.t === 'suspend') {
                    const d = IDS[s.who]!;
                    if (!hasPlace(s.who) && w.launcher.registry.suspend(d)) {
                        saved.records.set(d, { ...w.launcher.registry.get(d)! });
                        suspended.add(d);
                    }
                } else if (s.t === 'revoke') {
                    if (!hasPlace(s.who)) { revoked.add(s.who); civic.set(civicOf(s.who), { existenceDid: IDS[s.who]!, status: 'revoked' }); }
                } else {
                    spawnedEver.push(...spawns());
                    w = boot(civic, saved, lookups);
                    restarts++;
                }
            }
            spawnedEver.push(...spawns());
            expect(new Set(spawnedEver).size).toBe(spawnedEver.length);   // at most once ever
            for (const d of spawnedEver) expect(NOUS_EXISTENCE_DID_RE.test(d)).toBe(true);
            for (const d of deleted) expect(w.coordinator.getRunner(d)).toBeUndefined();
        }), RUNS);
        console.log('[P-PLACE] reached', JSON.stringify(reached));
        for (const v of Object.values(reached)) expect(v).toBeGreaterThan(0);
    }, 600_000);
});

describe('P-PLACE-01 — the decision and the name, for any input', () => {
    it('spawns or binds only for an active citizen Nous with no record or an active one', () => {
        fc.assert(fc.property(
            fc.option(fc.record({
                existenceDid: fc.oneof(fc.constantFrom(...IDS), fc.string()),
                status: fc.constantFrom('active', 'revoked', 'frozen', ''),
            }), { nil: null }),
            fc.option(fc.record({ status: fc.constantFrom('active', 'suspended', 'exiled', 'deleted') }), { nil: undefined }),
            (civic, record) => {
                const d = placeDecision(civic, record);
                const citizen = !!civic && civic.status === 'active' && NOUS_EXISTENCE_DID_RE.test(civic.existenceDid);
                expect(d).toBe(!citizen ? 'refuse' : !record ? 'spawn' : record.status === 'active' ? 'runner' : 'refuse');
            }), RUNS);
    });
    it('picks a free, address-safe name', () => {
        fc.assert(fc.property(fc.stringMatching(/^[a-z0-9_\-:A-Z]{1,60}$/), fc.nat(4), (tail, taken) => {
            const base = placeName(`did:noesis:nous:${tail}`, () => false);
            const used = new Set([base, ...Array.from({ length: taken }, (_, i) => `${base}-${i + 2}`)]);
            const name = placeName(`did:noesis:nous:${tail}`, (n) => used.has(n));
            expect(used.has(name)).toBe(false);
            expect(name).toMatch(/^[a-z0-9_-]+$/);
        }), RUNS);
    });
});

// ── P-PLACE-04: placed, an enrolled Nous acts like any other ──────────────────────────────
const ACTIONS = [
    { action_type: 'speak', channel: 'agora', text: 'hello', metadata: {} },
    { action_type: 'move', channel: '', text: '', metadata: { region: TEST_CONFIG.regions[1]!.id } },
    { action_type: 'move', channel: '', text: '', metadata: { region: TEST_CONFIG.regions[0]!.id } },
    { action_type: 'set_visibility', channel: '', text: '', metadata: { hidden: true } },
    { action_type: 'tool_used', channel: '', text: '', metadata: { tool_name: 'grid_status', output_sha256: 'a'.repeat(64), is_error: false } },
    { action_type: 'join_group', channel: '', text: '', metadata: { group_id: 'g1' } },
    { action_type: 'leave_group', channel: '', text: '', metadata: { group_id: 'g1' } },
    { action_type: 'direct_message', channel: 'did:noesis:sophia', text: 'hi', metadata: {} },
    { action_type: 'noop', channel: '', text: '', metadata: {} },
];

describe('P-PLACE-04 — the existence-DID form acts as the first form does', () => {
    it('the same actions leave the same audit events', async () => {
        const run = async (did: string, picks: number[]) => {
            const launcher = new GenesisLauncher(TEST_CONFIG);
            launcher.bootstrap({ skipSeedNous: true });
            launcher.spawnNous('june', did, 'pk', TEST_CONFIG.regions[0]!.id);
            const runner = new NousRunner({
                nousDid: did, nousName: 'june', bridge: stubBridge, space: launcher.space, audit: launcher.audit,
                registry: launcher.registry, economy: launcher.economy,
            });
            for (const i of picks) await runner.executeActions([ACTIONS[i]!] as never, 1);
            return launcher.audit.all().map((e) => e.eventType);
        };
        let tools = 0;
        await fc.assert(fc.asyncProperty(fc.array(fc.nat(ACTIONS.length - 1), { maxLength: 8 }), async (picks) => {
            const first = await run('did:noesis:june', picks);
            const existence = await run('did:noesis:nous:june', picks);
            expect(existence).toEqual(first);
            if (existence.includes('tool.invoked')) tools++;
        }), RUNS);
        expect(tools).toBeGreaterThan(0);
    }, 600_000);
});
