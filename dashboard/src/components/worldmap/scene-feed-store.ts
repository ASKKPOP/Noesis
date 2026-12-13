/**
 * SceneFeedStore — external live-feed store for OrbitalStation3D, consumed via
 * `useSyncExternalStore`.
 *
 * Owns:
 *   - Initial + reactive fetches of parcels, zones, orbital objects, and Nous roster.
 *   - Polling `/api/v1/scene/events` (D-V3-43) with cursor tracking and visibility gating.
 *   - Pushing parcel/zone/object updates and event pulses/actions directly to the
 *     mounted OrbitalHandle and DistrictHandle without React effect round-trips.
 */

import { GENESIS_SEED, type ParcelFeedEntry } from './OrbitalGenesisMap';
import type { OrbitalHandle, OrbitalObjectEntry } from './orbital-station-scene';
import type { DistrictHandle } from './district-scene';
import { parseSceneEvents, refreshNeeded, type SceneEvent, type SceneKind } from './scene-events';
import { applySceneEvents, parseRoster, type NousView } from './nous-places';
import { TEMPLATE_ZONES, parseZones, type GridZoneView } from './zone-view';

/** How often the map asks the Grid what has happened (the Grid ticks far slower). */
const FEED_EVERY_MS = 5000;
/** How many recent events the list keeps on screen. */
const FEED_LINES = 6;
/** The sign shown above a Nous for a moment when it does something. */
const ACT_SIGN: Partial<Record<SceneKind, string>> = {
    spoke: '…',
    traded: '⇄',
    proposed: '✎',
    used_tool: '⚙',
    slept: 'z z',
    woke: '☀',
    arrived: '✦',
};

export interface SceneFeedSnapshot {
    readonly parcels: ParcelFeedEntry[];
    readonly objects: OrbitalObjectEntry[];
    readonly zones: readonly GridZoneView[];
    readonly source: 'seed' | 'live';
    readonly happened: SceneEvent[];
    readonly feedLive: boolean | null;
    readonly nous: NousView[];
}

export interface SceneFeedDeps {
    readonly origin: string;
    readonly getHandle: () => OrbitalHandle | null;
    readonly getDistrict: () => DistrictHandle | null;
}

export interface SceneFeedStore {
    subscribe: (listener: () => void) => () => void;
    getSnapshot: () => SceneFeedSnapshot;
    getServerSnapshot: () => SceneFeedSnapshot;
}

const INITIAL_SNAPSHOT: SceneFeedSnapshot = {
    parcels: GENESIS_SEED,
    objects: [],
    zones: TEMPLATE_ZONES,
    source: 'seed',
    happened: [],
    feedLive: null,
    nous: [],
};

export function createSceneFeedStore(deps: SceneFeedDeps): SceneFeedStore {
    let snapshot: SceneFeedSnapshot = INITIAL_SNAPSHOT;
    const listeners = new Set<() => void>();
    const emit = (patch: Partial<SceneFeedSnapshot>): void => {
        snapshot = { ...snapshot, ...patch };
        for (const l of listeners) l();
    };
    let teardown: (() => void) | null = null;

    function start(): () => void {
        let stopped = false;
        let cursor: number | null = null;

        // Live parcels — the same source of truth the Nous act on. Seed = offline fallback.
        const loadParcels = async (): Promise<void> => {
            try {
                const res = await fetch(`${deps.origin}/api/v1/civic/parcels`, { cache: 'no-store', credentials: 'include' });
                if (!res.ok) throw new Error(`feed ${res.status}`);
                const payload = (await res.json()) as { parcels?: ParcelFeedEntry[] };
                if (stopped) return;
                if (Array.isArray(payload.parcels) && payload.parcels.length > 0) {
                    emit({ parcels: payload.parcels, source: 'live' });
                    deps.getHandle()?.setParcels(payload.parcels);
                }
            } catch { /* unreachable — the map keeps what it last had (the founding seed at first) */ }
        };

        // The Grid's current zones — its Polis may have added, relabeled or removed some.
        const loadZones = async (): Promise<void> => {
            try {
                const res = await fetch(`${deps.origin}/api/v1/zoning/zones`, { cache: 'no-store', credentials: 'include' });
                if (!res.ok) return;
                const live = parseZones(await res.json());
                if (stopped) return;
                if (live) {
                    emit({ zones: live });
                    deps.getHandle()?.setZones(live);
                }
            } catch { /* zones unreachable — the map keeps what it last had */ }
        };

        // Built orbital objects — the economy-built world the Nous now perceives too.
        const loadObjects = async (): Promise<void> => {
            try {
                const res = await fetch(`${deps.origin}/api/v1/orbital/objects`, { cache: 'no-store', credentials: 'include' });
                if (!res.ok) return;
                const payload = (await res.json()) as { objects?: OrbitalObjectEntry[] };
                if (stopped) return;
                if (Array.isArray(payload.objects)) {
                    emit({ objects: payload.objects });
                    deps.getHandle()?.setObjects(payload.objects);
                }
            } catch { /* objects are optional — map still renders without them */ }
        };

        // The Grid's public list of Nous: names and where each one is.
        const loadNous = async (): Promise<void> => {
            try {
                const res = await fetch(`${deps.origin}/api/v1/grid/nous`, { cache: 'no-store', credentials: 'include' });
                const list = res.ok ? parseRoster(await res.json()) : null;
                if (stopped) return;
                // Sleep is known only from events, so keep what has been seen for a Nous still listed.
                if (list) {
                    const was = snapshot.nous;
                    emit({
                        nous: list.map((n) => ({
                            ...n,
                            asleep: was.find((w) => w.did === n.did)?.asleep ?? false,
                        })),
                    });
                }
            } catch { /* unreachable — the roster keeps what it last had */ }
        };

        // The scene feed (D-V3-43): poll what has happened in the Grid.
        // Each new event is listed, pulses the place it happened, and makes the map re-read
        // whatever it changed. The first answer is recent history: listed, but not replayed.
        const ask = async (): Promise<void> => {
            if (typeof document !== 'undefined' && document.hidden) return;
            try {
                const res = await fetch(
                    `${deps.origin}/api/v1/scene/events${cursor === null ? '' : `?since=${cursor}`}`,
                    { cache: 'no-store', credentials: 'include' },
                );
                const page = res.ok ? parseSceneEvents(await res.json()) : null;
                if (stopped) return;
                if (!page) { emit({ feedLive: false }); return; }
                const first = cursor === null;
                cursor = page.cursor;
                if (page.events.length === 0) {
                    if (snapshot.feedLive !== true) emit({ feedLive: true });
                    return;
                }
                const nextHappened = [...page.events].reverse().concat(snapshot.happened).slice(0, FEED_LINES);
                if (first) {
                    emit({ feedLive: true, happened: nextHappened });
                    return;
                }
                // Follow each Nous: where it moved, whether it sleeps; re-read the list for a newcomer.
                const followed = applySceneEvents(snapshot.nous, page.events);
                emit({ feedLive: true, happened: nextHappened, nous: followed.nous });
                if (followed.unknown) void loadNous();
                for (const e of page.events) {
                    const sign = ACT_SIGN[e.kind];
                    if (sign && e.actor) deps.getDistrict()?.act(e.actor.did, sign);
                }
                page.events.forEach((e, i) => {
                    const delayMs = i * 400;
                    deps.getHandle()?.pulse(e.parcel_id, delayMs);
                    deps.getDistrict()?.pulse(e.parcel_id, delayMs);
                });
                const changed = refreshNeeded(page.events);
                if (changed.has('parcels')) void loadParcels();
                if (changed.has('objects')) void loadObjects();
                if (changed.has('zones')) void loadZones();
            } catch {
                if (!stopped) emit({ feedLive: false });
            }
        };

        void loadParcels();
        void loadZones();
        void loadObjects();
        void loadNous();
        void ask();
        const id = setInterval(() => { void ask(); }, FEED_EVERY_MS);

        return () => {
            stopped = true;
            clearInterval(id);
        };
    }

    return {
        subscribe(listener: () => void): () => void {
            listeners.add(listener);
            if (listeners.size === 1) {
                teardown = start();
            }
            return () => {
                listeners.delete(listener);
                if (listeners.size === 0 && teardown) {
                    const stop = teardown;
                    teardown = null;
                    stop();
                }
            };
        },
        getSnapshot: (): SceneFeedSnapshot => snapshot,
        getServerSnapshot: (): SceneFeedSnapshot => INITIAL_SNAPSHOT,
    };
}
