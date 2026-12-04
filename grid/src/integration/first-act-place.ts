/**
 * A citizen Nous gets its place in the Grid the first time it acts (operator 2026-12-04:
 * "Yes, on first act"; P-PLACE-01..03).
 *
 * Until then only the seeded Nous had a NousRunner, so every enrolled Nous's acts through
 * POST /api/v1/brain/actions answered 404 nous_runner_not_found. The place is: one registry
 * record (zero balance — no money is made), a position in the Grid's first region, and a
 * headless runner bound to its Civic-DID. A person, a system agent, a revoked Civic-DID and a
 * Nous that was deleted, suspended or exiled get none.
 *
 * The check-and-create step has no await in it, so two first acts arriving together make one
 * place. The record is saved at once, so a restart does not register the Nous again.
 */
import { NOUS_EXISTENCE_DID_RE } from '../util/id-patterns.js';
import type { NousRegistry } from '../registry/registry.js';
import type { SpatialMap } from '../space/map.js';
import type { NousRecord } from '../registry/types.js';
import type { NousPosition } from '../space/types.js';
import type { GridCoordinator } from './grid-coordinator.js';
import type { NousRunner } from './nous-runner.js';

export interface CivicHolder { readonly existenceDid: string; readonly status: string }

export type PlaceDecision = 'refuse' | 'runner' | 'spawn';

/** What a first act is owed. `record` is the Nous's registry record, if it has one. */
export function placeDecision(civic: CivicHolder | null, record: { readonly status: string } | undefined): PlaceDecision {
    if (!civic || civic.status !== 'active' || !NOUS_EXISTENCE_DID_RE.test(civic.existenceDid)) return 'refuse';
    if (!record) return 'spawn';
    return record.status === 'active' ? 'runner' : 'refuse';
}

/** A free registry name from the Nous's own ID: its last part, made safe for an address. */
export function placeName(existenceDid: string, taken: (name: string) => boolean): string {
    const slug = existenceDid.slice('did:noesis:nous:'.length).toLowerCase().replace(/[^a-z0-9_-]/g, '-').slice(0, 40) || 'nous';
    let name = slug;
    for (let n = 2; taken(name); n++) name = `${slug}-${n}`;
    return name;
}

export interface PlacerDeps {
    readonly civicHolder: (civicDid: string) => Promise<CivicHolder | null>;
    readonly publicKey: (existenceDid: string) => Promise<string>;
    readonly registry: NousRegistry;
    readonly space: SpatialMap;
    /** The Grid's own spawn (`GenesisLauncher.spawnNous`): registry, position, nous.spawned, zero balance. */
    readonly spawn: (name: string, did: string, publicKey: string, region: string) => void;
    readonly region: string;
    readonly coordinator: GridCoordinator;
    readonly makeRunner: (did: string, name: string) => NousRunner;
    readonly persist?: (record: NousRecord, position: NousPosition | undefined) => Promise<void>;
    readonly warn?: (message: string) => void;
}

/** The runner for this Civic-DID, made now if its holder is owed one; undefined otherwise. */
export function createPlacer(deps: PlacerDeps): (civicDid: string) => Promise<NousRunner | undefined> {
    const warn = deps.warn ?? ((m: string) => console.warn(m));
    return async (civicDid) => {
        let civic: CivicHolder | null;
        let publicKey = '';
        try {
            civic = await deps.civicHolder(civicDid);
            if (civic && NOUS_EXISTENCE_DID_RE.test(civic.existenceDid)) publicKey = await deps.publicKey(civic.existenceDid);
        } catch (err) {
            warn(`[place] lookup failed: ${err instanceof Error ? err.message : String(err)}`);
            return undefined;
        }

        // ── check and create: no await from here to the binding ─────────────────────────
        const bound = deps.coordinator.getRunnerByCivicDid(civicDid);
        if (bound) return bound;
        const record = civic ? deps.registry.get(civic.existenceDid) : undefined;
        const decision = placeDecision(civic, record);
        if (decision === 'refuse' || !civic) return undefined;
        const did = civic.existenceDid;
        if (decision === 'spawn') {
            deps.spawn(placeName(did, (n) => deps.registry.findByName(n) !== undefined), did, publicKey, deps.region);
        } else if (!deps.space.getPosition(did)) {
            deps.space.placeNous(did, record!.region);
        }
        const placed = deps.registry.get(did)!;
        let runner = deps.coordinator.getRunner(did);
        if (!runner) {
            runner = deps.makeRunner(did, placed.name);
            deps.coordinator.addRunner(runner);
        }
        deps.coordinator.registerCivicDid(civicDid, did);
        // ────────────────────────────────────────────────────────────────────────────────

        if (decision === 'spawn' && deps.persist) {
            try {
                await deps.persist(placed, deps.space.getPosition(did));
            } catch (err) {
                warn(`[place] ${did} placed but not saved yet: ${err instanceof Error ? err.message : String(err)}`);
            }
        }
        return runner;
    };
}
