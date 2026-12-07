/**
 * D-V3-46 (operator 2026-11-29, "Registry = crew rooms"): the parcel registry records the rooms the
 * Grid Builder Crew built, so an owner can build only on land a Polis opens later with no crew room
 * on it. Wing D (residential 0013–0024) was empty land too until 2026-12-07 (D-NH-16). Land law on a live Grid: correctness-critical, 10,000 cases × 10 seeds.
 * P-CREWBUILT-01…04 — verification/PROPERTIES.md, verification/tla/CrewBuilt.tla,
 * verification/lean/Verification/CrewBuilt.lean. Generated inputs; FC_SEED or random, printed.
 *
 * The stateful test runs random interleavings of the TLA+ actions (Boot = seed + hydrate +
 * reconcile, Reconcile, Buy, Build, Reclaim) against the REAL ParcelRegistry and ParcelStore.
 * Only the database is replaced: an in-memory civic_parcels table that executes the store's own
 * statements (INSERT IGNORE, SELECT, guarded UPDATE), so a restart really reloads what was written.
 */
import fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import { AuditChain } from '../../src/audit/chain.js';
import { ParcelRegistry } from '../../src/civic/parcel-registry.js';
import { ParcelStore, buildGenesisCoreParcels } from '../../src/civic/parcel-store.js';
import {
    CREW_WING_STRUCTURE,
    GENESIS_CORE_SEED_PLAN,
    GENESIS_CREW_PARCELS,
    crewBuiltStructureOf,
    crewParcelOf,
    foundingStructureOf,
    type SeedPlanEntry,
} from '../../src/civic/founding-law.js';
import type { Parcel, StructureType } from '../../src/civic/types.js';

const SEED = process.env.FC_SEED ? Number(process.env.FC_SEED) : Math.floor(Math.random() * 2 ** 31);
const RUNS = process.env.PBT_RUNS ? Number(process.env.PBT_RUNS) : 10_000;
console.log(`[crew-built properties] seed=${SEED} runs=${RUNS}`);
const opts = { seed: SEED, numRuns: RUNS };

const GRID = 'genesis';
const SEED_IDS = buildGenesisCoreParcels(GRID).map((p) => p.id);

/* ───────────── The founding plan before the split (2026-11-29), and its old builder ───────────── */
const OLD_PLAN: readonly SeedPlanEntry[] = [
    { ring: 0, zoneId: 'government_quarter', count: 1 },
    { ring: 1, zoneId: 'infrastructure', count: 4, prebuiltStructure: { type: 'venue', visibility: 'open' } },
    { ring: 2, zoneId: 'business', count: 8 },
    { ring: 2, zoneId: 'shopping', count: 8 },
    { ring: 2, zoneId: 'manufacture', count: 8 },
    { ring: 3, zoneId: 'residential', count: 24 },
];
/** The builder as it was before this change (numbering and sectors per band). */
function oldBuild(gridName: string, plan: readonly SeedPlanEntry[]): Parcel[] {
    const out: Parcel[] = [];
    for (const entry of plan) {
        const priceWei = [2, 3].includes(entry.ring) ? 100 * (5 - entry.ring) ** 2 : 0;
        for (let i = 0; i < entry.count; i++) {
            const seq = String(i + 1).padStart(4, '0');
            out.push({
                id: `${gridName}:${entry.zoneId}:${seq}`, gridId: gridName, zoneId: entry.zoneId, ring: entry.ring,
                sector: entry.count > 0 ? (360 * i) / entry.count : 0, level: 0, ownerDid: null, priceWei,
                structure: entry.prebuiltStructure
                    ? { name: `${entry.zoneId}-venue-${seq}`, type: entry.prebuiltStructure.type, visibility: entry.prebuiltStructure.visibility, builtAtTick: 0, namedAddress: null }
                    : null,
                entryPolicy: { policy: 'open', allowlist: [] }, acquiredAtTick: null, condition: 'maintained', missedPeriods: 0,
            });
        }
    }
    return out;
}
const identity = (p: Parcel) => ({ id: p.id, zoneId: p.zoneId, ring: p.ring, priceWei: p.priceWei, sector: p.sector, level: p.level });

/* ───────────────────────────── An in-memory civic_parcels table ───────────────────────────── */
type Row = Record<string, unknown>;
function blankRow(p: Parcel): Row {
    return {
        parcel_id: p.id, grid_name: p.gridId, zone_id: p.zoneId, ring: p.ring, sector_deg: String(p.sector), level: p.level,
        owner_civic_did: p.ownerDid, price_wei: String(p.priceWei), acquired_at_tick: p.acquiredAtTick,
        structure_name: p.structure?.name ?? null, structure_type: p.structure?.type ?? null,
        visibility: p.structure?.visibility ?? null, built_at_tick: p.structure?.builtAtTick ?? null,
        named_address: p.structure?.namedAddress ?? null, entry_policy: p.entryPolicy.policy,
        entry_allowlist: JSON.stringify(p.entryPolicy.allowlist), structure_interior: null, condition: 'maintained',
        last_upkeep_tick: null, missed_periods: 0, bound_shop_id: null,
    };
}
function fakeDb() {
    const rows = new Map<string, Row>();
    const literal = (v: string): unknown => (v === 'NULL' ? null : /^\d+$/.test(v) ? Number(v) : v.replace(/'/g, ''));
    function run(sqlRaw: string, params: unknown[] = []): [unknown, unknown] {
        const q = sqlRaw.replace(/\s+/g, ' ').trim();
        if (q.startsWith('INSERT IGNORE INTO civic_parcels')) {
            const [parcel_id, grid_name, zone_id, ring, sector_deg, level, owner, price, acq, sname, stype, vis, built, named, policy, allow] = params;
            if (rows.has(String(parcel_id))) return [{ affectedRows: 0 }, []];
            rows.set(String(parcel_id), {
                parcel_id, grid_name, zone_id, ring, sector_deg: String(sector_deg), level, owner_civic_did: owner, price_wei: String(price),
                acquired_at_tick: acq, structure_name: sname, structure_type: stype, visibility: vis, built_at_tick: built,
                named_address: named, entry_policy: policy, entry_allowlist: allow, structure_interior: null,
                condition: 'maintained', last_upkeep_tick: null, missed_periods: 0, bound_shop_id: null,
            });
            return [{ affectedRows: 1 }, []];
        }
        if (q === 'SELECT * FROM civic_parcels WHERE grid_name = ?') {
            return [[...rows.values()].filter((r) => r.grid_name === params[0]).map((r) => ({ ...r })), []];
        }
        if (q.startsWith('SELECT')) return [[], []];
        if (q.startsWith('UPDATE civic_parcel_roles')) return [{ affectedRows: 0 }, []];
        const m = /^UPDATE civic_parcels SET (.+) WHERE (.+)$/.exec(q);
        if (!m) throw new Error(`fakeDb: unexpected statement: ${q}`);
        let i = 0;
        const sets = m[1]!.split(',').map((c) => c.trim()).map((c) => {
            const [name, value] = c.split('=').map((x) => x.trim());
            return [name!.replace(/`/g, ''), value === '?' ? params[i++] : literal(value!)] as const;
        });
        const conds = m[2]!.split(' AND ').map((c) => c.trim());
        const tests = conds.map((c): ((r: Row) => boolean) => {
            if (c === '(structure_name IS NULL OR structure_type IS NULL)') return (r) => r.structure_name === null || r.structure_type === null;
            const isNull = /^(\w+) IS NULL$/.exec(c);
            if (isNull) return (r) => r[isNull[1]!] === null;
            const eq = /^(\w+) = \?$/.exec(c);
            if (!eq) throw new Error(`fakeDb: unexpected condition: ${c}`);
            const v = params[i++];
            return (r) => r[eq[1]!] === v;
        });
        let n = 0;
        for (const r of rows.values()) {
            if (tests.every((t) => t(r))) { for (const [k, v] of sets) r[k] = v; n++; }
        }
        return [{ affectedRows: n }, []];
    }
    const query = async (sql: string, params?: unknown[]) => run(sql, params);
    const conn = { query, beginTransaction: async () => {}, commit: async () => {}, rollback: async () => {}, release: () => {} };
    return { rows, pool: { query, getConnection: async () => conn } as never };
}

/** A Grid seeded by the old plan, as prod was: some parcels owned, some built on by their owners. */
async function legacyDb(owned: readonly number[], built: readonly number[]) {
    const db = fakeDb();
    const old = oldBuild(GRID, OLD_PLAN);
    const reg = new ParcelRegistry(GRID);
    for (const [k, p] of old.entries()) {
        const kind = reg.zoneInfo(p.zoneId)?.kind;
        const row = blankRow(p);
        if (owned.includes(k) && (kind === 'home' || kind === 'business')) {
            row.owner_civic_did = `did:civic:noesis:legacy${k}`;
            row.acquired_at_tick = 1;
            if (built.includes(k)) {
                const type: StructureType = kind === 'home' ? 'home' : 'workshop';
                Object.assign(row, { structure_name: `own-${k}`, structure_type: type, visibility: 'open', built_at_tick: 2 });
            }
        }
        db.rows.set(p.id, row);
    }
    return db;
}

/* ───────────────────────────── The actions (named as in CrewBuilt.tla) ───────────────────────────── */
type Action =
    | { a: 'Boot' }
    | { a: 'Reconcile' }
    | { a: 'Buy'; parcel: number; nous: number }
    | { a: 'Build'; parcel: number; type: StructureType }
    | { a: 'Reclaim'; parcel: number };
const actionArb: fc.Arbitrary<Action> = fc.oneof(
    fc.constant<Action>({ a: 'Boot' }),
    fc.constant<Action>({ a: 'Reconcile' }),
    fc.record({ a: fc.constant('Buy' as const), parcel: fc.nat({ max: SEED_IDS.length - 1 }), nous: fc.nat({ max: 40 }) }),
    fc.record({ a: fc.constant('Build' as const), parcel: fc.nat({ max: 4 * SEED_IDS.length }), type: fc.constantFrom<StructureType>('home', 'shop', 'workshop', 'venue') }),
    fc.record({ a: fc.constant('Reclaim' as const), parcel: fc.nat({ max: 4 * SEED_IDS.length }) }),
);

interface World {
    db: ReturnType<typeof fakeDb>;
    store: ParcelStore;
    registry: ParcelRegistry;
    /** Crew-built parcels owned with no structure at some reconcile: the reconcile leaves them alone. */
    exempt: Set<string>;
    reconciled: boolean;
}

/** How often each outcome happened over the stateful run (printed: a check that never fires proves nothing). */
const stats = { boots: 0, reconcileSet: 0, ownedUnbuilt: 0, buys: 0, builds: 0, refusedBuilt: 0, buildsLegacy: 0, reclaimsCrew: 0, reclaimsOwnerBuilt: 0 };

async function boot(w: World): Promise<void> {
    stats.boots++;
    w.registry = new ParcelRegistry(GRID);
    await w.store.seedGenesisCore(w.registry);
    await w.store.hydrate(w.registry);
    await reconcile(w);
}

const snap = (r: ParcelRegistry) => new Map(r.list().map((p) => [p.id, { owner: p.ownerDid, structure: p.structure }]));

async function reconcile(w: World): Promise<void> {
    const before = snap(w.registry);
    const res = await w.store.reconcileCrewBuilt(w.registry);
    const after = snap(w.registry);
    for (const id of res.ownedUnbuilt) w.exempt.add(id);
    stats.reconcileSet += res.set;
    stats.ownedUnbuilt += res.ownedUnbuilt.length;
    let changed = 0;
    for (const [id, b] of before) {
        const a = after.get(id)!;
        // P-CREWBUILT-03: an owned parcel or an existing structure is never changed.
        if (b.owner !== null || b.structure !== null) expect(a).toEqual(b);
        else if (JSON.stringify(a) !== JSON.stringify(b)) {
            changed++;
            // ...and what it does set is exactly the founding structure of a crew-built parcel.
            expect(a.structure).toEqual(foundingStructureOf(id));
        }
    }
    expect(res.set).toBe(changed);
    // P-CREWBUILT-03: reconcile ∘ reconcile = reconcile — a second run changes nothing.
    const again = await w.store.reconcileCrewBuilt(w.registry);
    expect(again.set).toBe(0);
    expect(snap(w.registry)).toEqual(after);
    w.reconciled = true;
}

/** P-CREWBUILT-01 after a reconcile, and memory = database (what a restart would load). */
async function checkInvariants(w: World): Promise<void> {
    if (w.reconciled) {
        for (const p of w.registry.list()) {
            const f = crewBuiltStructureOf(p.id);
            if (f === null) continue;
            // P-CREWBUILT-01: a crew-built parcel has a structure unless it was owned and unbuilt at reconcile.
            if (!w.exempt.has(p.id)) expect(p.structure).not.toBeNull();
        }
    }
    const reloaded = new ParcelRegistry(GRID);
    await w.store.hydrate(reloaded);
    expect(snap(reloaded)).toEqual(snap(w.registry));
}

/** Build and Reclaim aim at an owned parcel three times in four (any parcel otherwise), so they act often. */
function target(w: World, n: number): string {
    const owned = w.registry.list().filter((p) => p.ownerDid !== null).map((p) => p.id).sort();
    return owned.length > 0 && n % 4 !== 0 ? owned[n % owned.length]! : SEED_IDS[n % SEED_IDS.length]!;
}

async function step(w: World, act: Action): Promise<void> {
    switch (act.a) {
        case 'Boot': await boot(w); return;
        case 'Reconcile': await reconcile(w); return;
        case 'Buy': {
            const id = SEED_IDS[act.parcel]!;
            const r = w.registry.purchase(id, `did:civic:noesis:n${act.nous}`, 1_000_000);
            if (!r.ok) return;
            stats.buys++;
            await w.store.persistPurchase(r.parcel);
            w.registry.stampAcquired(id, 5);
            return;
        }
        case 'Build': {
            const id = target(w, act.parcel);
            const before = w.registry.get(id)!;
            if (before.ownerDid === null) { expect(w.registry.build(id, 'did:civic:noesis:nobody', { name: 'x', type: act.type, visibility: 'open' }, 6).ok).toBe(false); return; }
            const r = w.registry.build(id, before.ownerDid, { name: 'Mine', type: act.type, visibility: 'open' }, 6);
            if (before.structure !== null) { expect(r).toEqual({ ok: false, reason: 'already_built' }); stats.refusedBuilt++; }
            if (!r.ok) return;
            // P-CREWBUILT-02: a build succeeds only on a parcel with no structure; every Genesis Core
            // parcel is crew-built (Wing D too since 2026-12-07), so once reconciled that is only a
            // crew-built parcel the reconcile had to leave alone (owned, unbuilt).
            expect(before.structure).toBeNull();
            if (w.reconciled) expect(w.exempt.has(id)).toBe(true);
            stats.builds++;
            stats.buildsLegacy++;
            await w.store.persistBuild(r.parcel);
            return;
        }
        case 'Reclaim': {
            const id = target(w, act.parcel);
            const p = w.registry.get(id)!;
            if (p.ownerDid === null) return;
            if (foundingStructureOf(id) !== null) stats.reclaimsCrew++; else if (p.structure !== null) stats.reclaimsOwnerBuilt++;
            await w.store.persistReclaim(p, 7);   // database first, as the upkeep scanner does
            w.registry.reclaimToTreasury(id, 7);
            // A crew-built room goes back as the crew built it; land the owner built on goes back empty.
            expect(w.registry.get(id)!.structure).toEqual(foundingStructureOf(id));
            w.exempt.delete(id);
            return;
        }
    }
}

describe('P-CREWBUILT-04: splitting the seed plan changes no parcel id, ring, zone, price or order', () => {
    it('the Genesis plan seeds exactly the parcels the old plan seeded, in the same order (any Grid name)', () => {
        fc.assert(
            fc.property(fc.oneof(fc.constant(GRID), fc.stringMatching(/^[a-z][a-z0-9-]{0,11}$/)), (g) => {
                expect(buildGenesisCoreParcels(g).map(identity)).toEqual(oldBuild(g, OLD_PLAN).map(identity));
            }),
            opts,
        );
    });
    it('any plan split into bands, anywhere, numbers and spreads every zone as the unsplit plan does', () => {
        const band = fc.record({ zoneId: fc.constantFrom('residential', 'business', 'shopping', 'habitat_2'), ring: fc.integer({ min: 0, max: 4 }), count: fc.integer({ min: 1, max: 30 }) });
        fc.assert(
            fc.property(fc.array(band, { maxLength: 6 }), fc.array(fc.nat(), { maxLength: 12 }), (plan, cuts) => {
                // A zone appears once in the unsplit plan; the split plan cuts each band into pieces in place.
                const seen = new Set<string>();
                const unsplit = plan.filter((b) => !seen.has(b.zoneId) && seen.add(b.zoneId));
                const split: SeedPlanEntry[] = [];
                let c = 0;
                for (const b of unsplit) {
                    let left = b.count;
                    while (left > 0) {
                        const take = Math.min(left, 1 + ((cuts[c++ % Math.max(cuts.length, 1)] ?? left) % left));
                        split.push({ ...b, count: take } as SeedPlanEntry);
                        left -= take;
                    }
                }
                const a = buildGenesisCoreParcels('g', unsplit as SeedPlanEntry[]).map(identity);
                expect(buildGenesisCoreParcels('g', split).map(identity)).toEqual(a);
                expect(new Set(a.map((p) => p.id)).size).toBe(a.length); // no id twice
            }),
            opts,
        );
    });
});

describe('P-CREWBUILT-01: every crew-built Genesis parcel is seeded with its founding structure', () => {
    it('a fresh Genesis seed: the structure is the crew-built one, and no parcel is empty (Wing D built since 2026-12-07)', () => {
        const seed = buildGenesisCoreParcels(GRID);
        fc.assert(
            fc.property(fc.constantFrom(...seed), (p) => {
                const f = crewBuiltStructureOf(p.id);
                expect(f).not.toBeNull();
                expect(p.structure).toEqual(foundingStructureOf(p.id));
            }),
            opts,
        );
    });
    it('the wing map: hub/B/P venue, A and D home private, C shop, E workshop', () => {
        fc.assert(
            fc.property(fc.constantFrom(...Object.values(GENESIS_CREW_PARCELS).flat()), (room) => {
                const id = SEED_IDS.find((s) => crewParcelOf(s) === room)!;
                const wing = room === 'hub' ? 'hub' : room[0]!;
                expect(crewBuiltStructureOf(id)).toEqual(CREW_WING_STRUCTURE[wing]);
            }),
            opts,
        );
        expect(CREW_WING_STRUCTURE).toEqual({
            hub: { type: 'venue', visibility: 'open' }, A: { type: 'home', visibility: 'private' }, B: { type: 'venue', visibility: 'open' },
            C: { type: 'shop', visibility: 'open' }, D: { type: 'home', visibility: 'private' }, E: { type: 'workshop', visibility: 'open' }, P: { type: 'venue', visibility: 'open' },
        });
    });
    it('another Grid seeding the same plan gets no crew rooms (only the civic venue floors), and other ids map to nothing', () => {
        fc.assert(
            fc.property(fc.stringMatching(/^[a-z][a-z0-9-]{0,11}$/).filter((g) => g !== GRID), fc.string(), (g, junk) => {
                for (const p of buildGenesisCoreParcels(g)) expect(p.structure === null).toBe(p.zoneId !== 'infrastructure');
                if (!SEED_IDS.includes(junk)) expect(crewBuiltStructureOf(junk)).toBeNull();
            }),
            { ...opts, numRuns: Math.max(1, Math.floor(RUNS / 10)) },
        );
    });
});

describe('P-CREWBUILT-01/02/03: random seed, reconcile, buy, build, reclaim and restart on the real registry and store', () => {
    const start = fc.oneof(
        fc.constant({ legacy: false, owned: [] as number[], built: [] as number[] }),
        fc.record({ legacy: fc.constant(true), owned: fc.uniqueArray(fc.nat({ max: SEED_IDS.length - 1 }), { maxLength: 20 }), built: fc.uniqueArray(fc.nat({ max: SEED_IDS.length - 1 }), { maxLength: 20 }) }),
    );
    it('every invariant holds after every step', async () => {
        await fc.assert(
            fc.asyncProperty(start, fc.array(actionArb, { maxLength: 14 }), async (s, actions) => {
                const db = s.legacy ? await legacyDb(s.owned, s.built) : fakeDb();
                const w: World = { db, store: new ParcelStore(db.pool, GRID), registry: new ParcelRegistry(GRID), exempt: new Set(), reconciled: false };
                await boot(w);   // the Grid starts: seed (fresh) or nothing new (legacy), hydrate, reconcile
                await checkInvariants(w);
                for (const act of actions) {
                    await step(w, act);
                    await checkInvariants(w);
                }
            }),
            opts,
        );
        console.log(`[crew-built properties] stateful outcomes ${JSON.stringify(stats)}`);
        expect(stats.builds > 0 && stats.refusedBuilt > 0 && stats.reconcileSet > 0 && stats.reclaimsCrew > 0).toBe(true);
    }, 3_600_000);
});

describe('a bought crew room is used like any structure', () => {
    it('build is refused already_built; furnish, join and leave work; a ready-built home stays shut until its owner opens it', () => {
        const reg = new ParcelRegistry(GRID);
        for (const p of buildGenesisCoreParcels(GRID)) reg.upsert(p);
        const A = 'did:civic:noesis:alice', B = 'did:civic:noesis:bob';
        for (const id of ['genesis:business:0001', 'genesis:shopping:0001', 'genesis:manufacture:0001', 'genesis:residential:0001']) {
            const owner = `${A}-${id}`;
            expect(reg.purchase(id, owner, 10_000).ok).toBe(true);
            expect(reg.build(id, owner, { name: 'Second', type: crewBuiltStructureOf(id)!.type, visibility: 'open' }, 1))
                .toEqual({ ok: false, reason: 'already_built' });
            expect(reg.extendInterior(id, owner, { area: 'floor', kind: 'work_desk' }).interior!.areas[0]!.objects).toHaveLength(1);
            const visitor = reg.join(id, B);
            expect(visitor.ok).toBe(id !== 'genesis:residential:0001'); // a home is private
            expect(reg.join(id, owner).ok).toBe(true);
            expect(reg.leave(id, owner).ok).toBe(true);
        }
        // Wing D is a ready-built home too (D-NH-16, 2026-12-07): bought built, a second building is refused.
        expect(reg.purchase('genesis:residential:0013', B, 10_000).ok).toBe(true);
        expect(reg.build('genesis:residential:0013', B, { name: 'Mine', type: 'home', visibility: 'open' }, 1))
            .toEqual({ ok: false, reason: 'already_built' });
    });
});

describe('regression cases', () => {
    async function replay(start: { legacy: boolean; owned: number[]; built: number[] }, actions: Action[]) {
        const db = start.legacy ? await legacyDb(start.owned, start.built) : fakeDb();
        const w: World = { db, store: new ParcelStore(db.pool, GRID), registry: new ParcelRegistry(GRID), exempt: new Set(), reconciled: false };
        await boot(w);
        await checkInvariants(w);
        for (const act of actions) { await step(w, act); await checkInvariants(w); }
        return w;
    }
    it('mutation check (reconcile with no owner guard), seed 11: a legacy owned office with no structure is left alone', async () => {
        // Counterexample [{"legacy":true,"owned":[5],"built":[]},[]] — parcel 5 = genesis:business:0001.
        const w = await replay({ legacy: true, owned: [5], built: [] }, []);
        expect(w.registry.get('genesis:business:0001')!.structure).toBeNull();
        expect(w.exempt).toEqual(new Set(['genesis:business:0001']));
    });
    it('mutation check (reclaim razes a crew room), seed 12: the reclaimed office returns as the crew built it', async () => {
        // Counterexample [{"legacy":true,"owned":[5],"built":[]},[{"a":"Reclaim","parcel":61}]].
        const w = await replay({ legacy: true, owned: [5], built: [] }, [{ a: 'Reclaim', parcel: 61 }]);
        expect(w.registry.get('genesis:business:0001')!.structure).toEqual(foundingStructureOf('genesis:business:0001'));
        expect(w.registry.get('genesis:business:0001')!.ownerDid).toBeNull();
    });
    it('legacy prod (53 parcels, none owned): the reconcile sets 49 rooms, then 0; nothing stays empty', async () => {
        const db = await legacyDb([], []);
        const store = new ParcelStore(db.pool, GRID);
        const reg = new ParcelRegistry(GRID);
        await store.seedGenesisCore(reg);
        await store.hydrate(reg);
        // 53 parcels − 4 venue floors already built = 49 rooms set (Wing D's 12 homes too since
        // 2026-12-07, as on prod, where all 12 were unowned and empty); like seeding,
        // the reconcile writes nothing to the audit chain (R-31-01 zero-diff; no allowlist change).
        const append = vi.spyOn(AuditChain.prototype, 'append');
        expect(await store.reconcileCrewBuilt(reg)).toEqual({ set: 49, ownedUnbuilt: [] });
        expect(append).not.toHaveBeenCalled();
        append.mockRestore();
        expect(await store.reconcileCrewBuilt(reg)).toEqual({ set: 0, ownedUnbuilt: [] });
        for (const p of reg.list()) expect(p.structure).not.toBeNull();
    });
});
