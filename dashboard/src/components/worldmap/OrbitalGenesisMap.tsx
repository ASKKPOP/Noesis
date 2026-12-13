'use client';

/**
 * Phase 58 HOUSE-1 · Wave 5 (R-58-11 / D-58-09, D-NH-01/11/12) — OrbitalGenesisMap.
 *
 * The canonical orbital Genesis Core view, ported from docs/noesis-genesis-core-map.html
 * into a live React/SVG component (the .html port is a Three.js canvas; this DOM/SVG
 * rendering keeps the same orbital language — radial shells, Earth below, the
 * Government Core monument, ghost vs lit modules — while staying inspectable and
 * testable). Makes the land VISIBLE (D-NH-01).
 *
 * Data:
 *   - Live-fetches GET /api/v1/civic/parcels (the public map feed: ring/sector/level,
 *     owner_civic_did_hash HEX64, occupant_count) and falls back to the embedded
 *     53-parcel GENESIS_SEED when the fetch fails (offline/dev/CI render).
 *   - Ghost frames flip to a LIT SOLID module when owner_civic_did_hash is present;
 *     unowned parcels stay ghost (data-owned reflects this for tests + styling).
 *   - Occupancy lights are driven by occupant_count from the feed.
 *
 * Privacy (D-58-08): a raw owner DID is NEVER rendered — only owner_civic_did_hash.
 *
 * Display boundary (D-NH-11): the NY clock (Date / NY-calendar conversion) lives ONLY
 * here, at the dashboard display boundary. The wallclock CI gate scopes grid/audit/
 * consensus + the replay viewer — NOT this map (see scripts/check-wallclock-forbidden.mjs).
 *
 * Additive (D-58-09): rendered at /worldmap/orbital, beside the kept /worldmap city view.
 */

import { useMemo, useState, useSyncExternalStore } from 'react';
import { InsideGridNotice } from '@/components/immigration/InsideGridNotice';
import { responseIsRefusal } from '@/lib/immigration-refusal';

const GRID_ORIGIN = process.env.NEXT_PUBLIC_GRID_ORIGIN ?? 'http://localhost:8080';

// ── Feed shape (matches grid/src/api/routes/civic-parcels.ts publicView) ───────
export interface ParcelFeedEntry {
    id: string;
    zone: string;
    // D-V3-40: zones are free per Grid — the feed carries the zone's kind + the Polis's label.
    zone_kind?: 'home' | 'business' | 'civic' | null;
    zone_label?: string | null;
    ring: number;
    sector: number;
    level: number;
    status: string; // 'available' | 'owned'
    price_bios: number;
    owner_civic_did_hash: string | null; // HEX64 or null — NEVER a raw DID
    structure: { type: string; visibility: string } | null;
    occupant_count: number;
    // Phase 59 HOUSE-2 (D-59-08): the public feed exposes the upkeep condition.
    // exterior + condition only; the interior tree is NEVER on this feed.
    condition?: 'maintained' | 'worn' | 'derelict';
    // Phase 60 HOUSE-3 (D-60-14): optional commerce surfaces the Grid feed MAY
    // serve for an owned parcel. All privacy-safe — place name (public), the
    // bound-shop flag, role counts + trust, board status counts, IOU totals.
    // Raw board/task CONTENT and raw DIDs are NEVER on this feed (Grid-side).
    place_name?: string | null; // the place:// name when registered
    bound_shop?: boolean; // a shop structure bound to this parcel
    roles?: RoleEdgeView[]; // granted staff/guest edges (owner is implicit)
    board?: BoardSummary; // co-work board status counts (no task text)
    // Optional orbital/frontier display metadata attached by orbital-station-scene / orbital-bevy
    future?: boolean;
    name?: string;
    body?: string;
    isObject?: boolean;
    object_id?: string;
    function_type?: string;
    output_rate?: string;
    physics_spec?: { altitude_km?: number } | null;
    ious?: IouView[]; // outstanding bilateral IOU balances
    // Phase 61 HOUSE-4 (D-61-09): optional construction surfaces the Grid feed
    // MAY serve for an owned parcel. All privacy-safe — held blueprint hashes
    // (HEX64 skill hashes), a build view (build-from-blueprint skill-held status
    // + material cost), and the co-build sub-task DAG (per-node claim/complete
    // state + DAG-weighted attribution shares). The recipe BODY, raw sub-task
    // content, and raw DIDs are NEVER on this feed (Grid-side, D-61-06).
    held_blueprints?: string[]; // HEX64 skill hashes the Nous HOLDS
    build?: BuildView; // build-from-blueprint skill-held status + material cost
    cobuild?: CoBuildDag; // the sub-task DAG (per-node state + attribution)
}

// Build-from-blueprint view: the skill-held check status + the recipe material
// cost. No recipe body — only whether the builder holds the blueprint skill and
// what the build costs in Bios.
export interface BuildView {
    blueprint_hash: string; // HEX64 skill hash being built
    skill_held: boolean; // does the builder HOLD the blueprint skill?
    material_cost_bios: number; // recipe material_cost_bios
}

// Co-build sub-task DAG: per-node claim/complete state + the DAG-weighted
// attribution shares. NEVER carries the recipe body or raw sub-task content.
export interface CoBuildNode {
    node_id: string;
    weight: number; // the node's DAG weight (drives attribution)
    state: 'open' | 'claimed' | 'completed';
}
export interface CoBuildShare {
    holder_civic_did_hash: string; // HEX64 — NEVER a raw DID
    share: number; // DAG-weighted attribution share (0..1)
}
export interface CoBuildDag {
    nodes: CoBuildNode[];
    attribution: CoBuildShare[];
}

// Granted role edge as served by the feed — hashed holder + derived trust.
// NEVER a raw holder DID; the owner edge is implicit and not listed here.
export interface RoleEdgeView {
    role: 'staff' | 'guest';
    holder_civic_did_hash: string; // HEX64 — NEVER a raw DID
    trust_score: number;
}

// Co-work board status counts ONLY (D-60-12) — no task_ref / scope text.
export interface BoardSummary {
    posted: number;
    claimed: number;
    completed: number;
}

// Outstanding bilateral IOU balance — hashed counterparty + total only.
export interface IouView {
    counterparty_civic_did_hash: string; // HEX64 — NEVER a raw DID
    outstanding_bios: number;
}

// ── Interior tree shape (matches GET :id/interior in civic-parcels.ts) ──────────
// Served ONLY via the entry-policy-gated GET route; never on the public feed.
interface InteriorObject {
    kind: string;
    class: 'mirror' | 'functional';
    state?: string;
}
interface InteriorArea {
    name: string;
    objects: InteriorObject[];
}
interface InteriorView {
    parcel_id: string;
    condition: 'maintained' | 'worn' | 'derelict';
    interior: { areas: InteriorArea[] };
}

// ── Zone colours (mirror docs/noesis-genesis-core-map.html ZCOL) ───────────────
const ZONE_COLOR: Record<string, string> = {
    government_quarter: '#8e54b8',
    infrastructure: '#8a98ac',
    business: '#c2a878',
    shopping: '#3fa6bd',
    manufacture: '#9a5a44',
    residential: '#5a84c4',
};

// Orbital shell pixel radii (ported scale; ring 0 sits at the centre).
const RING_RADIUS: Record<number, number> = { 0: 0, 1: 90, 2: 165, 3: 240 };

// ── Embedded 53-parcel Genesis seed (D-NH-09 fallback) ─────────────────────────
// Mirrors the seed in docs/noesis-genesis-core-map.html: ring 0 government_quarter ×1,
// ring 1 infrastructure ×4, ring 2 business/shopping/manufacture 8+8+8, ring 3
// residential ×24. 48 purchasable + 5 civic = 53.
function buildSeed(): ParcelFeedEntry[] {
    const seed: ParcelFeedEntry[] = [];
    const civic = (
        id: string,
        zone: string,
        ring: number,
        sector: number,
    ): ParcelFeedEntry => ({
        id,
        zone,
        ring,
        sector,
        level: 0,
        status: 'civic',
        price_bios: 0,
        owner_civic_did_hash: null,
        structure: ring === 1 ? { type: 'venue', visibility: 'open' } : null,
        occupant_count: 0,
    });
    const buy = (
        id: string,
        zone: string,
        ring: number,
        sector: number,
        price: number,
    ): ParcelFeedEntry => ({
        id,
        zone,
        ring,
        sector,
        level: 0,
        status: 'available',
        price_bios: price,
        owner_civic_did_hash: null,
        structure: null,
        occupant_count: 0,
    });

    const n4 = (n: number) => String(n).padStart(4, '0');

    // ring 0 — government quarter (1)
    seed.push(civic('genesis:government_quarter:0001', 'government_quarter', 0, 180));
    // ring 1 — infrastructure commons (4) — pre-built venues, open
    for (let i = 0; i < 4; i++) {
        seed.push(civic(`genesis:infrastructure:${n4(i + 1)}`, 'infrastructure', 1, 45 + i * 90));
    }
    // ring 2 — business ×8, shopping ×8, manufacture ×8 (price 900)
    const ring2: [string, number][] = [
        ['business', 8],
        ['shopping', 8],
        ['manufacture', 8],
    ];
    let r2sector = 7.5;
    for (const [zone, count] of ring2) {
        for (let i = 0; i < count; i++) {
            seed.push(buy(`genesis:${zone}:${n4(i + 1)}`, zone, 2, r2sector, 900));
            r2sector += 15;
        }
    }
    // ring 3 — residential ×24 (price 400)
    for (let i = 0; i < 24; i++) {
        seed.push(buy(`genesis:residential:${n4(i + 1)}`, 'residential', 3, 7.5 + i * 15, 400));
    }
    return seed;
}

export const GENESIS_SEED: ParcelFeedEntry[] = buildSeed();

// ── NY clock (D-NH-11) — Genesis Epoch NY 1 · DAY 1 = 2026-06-01 00:00 PT (UTC-7).
// Date usage is permitted ONLY here, at the dashboard display boundary.
const NY_EPOCH = Date.UTC(2026, 5, 1, 7);
function noesisNow(): string {
    const days = Math.floor((Date.now() - NY_EPOCH) / 86_400_000);
    return `NY ${Math.floor(days / 365) + 1} · DAY ${(days % 365) + 1}`;
}

// ── Geometry helpers ───────────────────────────────────────────────────────────
const CX = 320;
const CY = 300;

function parcelXY(p: ParcelFeedEntry): { x: number; y: number } {
    const r = RING_RADIUS[p.ring] ?? 240;
    const th = (p.sector * Math.PI) / 180;
    return { x: CX + Math.cos(th) * r, y: CY + Math.sin(th) * r };
}

function isOwned(p: ParcelFeedEntry): boolean {
    return p.owner_civic_did_hash !== null && p.owner_civic_did_hash !== undefined;
}

// ── Condition styling (D-59-11): maintained normal / worn faded / derelict closed.
// Applied additively to the exterior module fill — the Phase 58 ghost-vs-lit
// language is preserved; condition only tints the OWNED (lit) modules.
function conditionOpacity(condition?: string): number {
    if (condition === 'derelict') return 0.4; // boarded / dimmed
    if (condition === 'worn') return 0.6; // faded / cracked
    return 0.92; // maintained — full Phase 58 lit opacity
}

// A structure is browsable (humans can enter) only when it is OPEN and NOT
// derelict (D-NH-07 + D-59-07). Derelict structures are CLOSED to all visitors.
function isBrowsable(p: ParcelFeedEntry): boolean {
    return (
        p.structure !== null &&
        p.structure.visibility === 'open' &&
        p.condition !== 'derelict'
    );
}

// ── External feed + NY clock store (consumed via useSyncExternalStore) ─────────
interface OrbitalFeedSnapshot {
    readonly parcels: ParcelFeedEntry[];
    readonly source: 'live' | 'seed';
    readonly clock: string;
    readonly refused: boolean;
}

function createOrbitalFeedStore() {
    let snapshot: OrbitalFeedSnapshot = {
        parcels: GENESIS_SEED,
        source: 'seed',
        clock: noesisNow(),
        refused: false,
    };
    const listeners = new Set<() => void>();
    const emit = (patch: Partial<OrbitalFeedSnapshot>): void => {
        snapshot = { ...snapshot, ...patch };
        for (const l of listeners) l();
    };
    let teardown: (() => void) | null = null;

    function start(): () => void {
        let cancelled = false;
        const clockId = setInterval(() => emit({ clock: noesisNow() }), 60_000);
        void (async () => {
            try {
                const res = await fetch(`${GRID_ORIGIN}/api/v1/civic/parcels`, {
                    cache: 'no-store',
                    credentials: 'include',
                });
                if (await responseIsRefusal(res)) {
                    if (!cancelled) emit({ refused: true });
                }
                if (!res.ok) throw new Error(`feed ${res.status}`);
                const payload = (await res.json()) as { parcels?: ParcelFeedEntry[] };
                if (cancelled) return;
                if (Array.isArray(payload.parcels) && payload.parcels.length > 0) {
                    emit({ parcels: payload.parcels, source: 'live' });
                }
            } catch {
                // Fetch failed — keep the embedded 53-parcel seed (graceful fallback).
                if (!cancelled) emit({ source: 'seed' });
            }
        })();
        return () => {
            cancelled = true;
            clearInterval(clockId);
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
        getSnapshot: (): OrbitalFeedSnapshot => snapshot,
        getServerSnapshot: (): OrbitalFeedSnapshot => snapshot,
    };
}

// ── Component ───────────────────────────────────────────────────────────────────
export function OrbitalGenesisMap(): React.ReactElement {
    const [feedStore] = useState(createOrbitalFeedStore);
    const { parcels, source, clock, refused } = useSyncExternalStore(
        feedStore.subscribe,
        feedStore.getSnapshot,
        feedStore.getServerSnapshot,
    );
    // Phase 59 (D-59-11): click-to-enter interior overlay state (additive).
    // `interior` holds the fetched tree; `closed` marks a derelict/closed click.
    const [interior, setInterior] = useState<InteriorView | null>(null);
    const [closed, setClosed] = useState<string | null>(null);

    // Click-to-enter: fetch GET :id/interior for a browsable (open, non-derelict)
    // structure; a derelict/closed structure shows the "closed" state and does
    // NOT open. Capability-gated read — never opens a private interior to humans.
    async function enterInterior(p: ParcelFeedEntry): Promise<void> {
        if (!isBrowsable(p)) {
            // Derelict or non-open structure → closed; do not open the interior.
            setInterior(null);
            setClosed(p.id);
            return;
        }
        setClosed(null);
        try {
            const res = await fetch(
                `${GRID_ORIGIN}/api/v1/civic/parcels/${p.id}/interior`,
                { cache: 'no-store', credentials: 'include' },
            );
            if (!res.ok) {
                // Entry-policy refused (403) or no structure (404) → closed.
                setInterior(null);
                setClosed(p.id);
                return;
            }
            const view = (await res.json()) as InteriorView;
            setInterior(view);
        } catch {
            setInterior(null);
            setClosed(p.id);
        }
    }

    const gov = useMemo(() => parcels.find((p) => p.ring === 0) ?? null, [parcels]);
    const orbitals = useMemo(() => parcels.filter((p) => p.ring !== 0), [parcels]);
    const purchasable = useMemo(
        () => parcels.filter((p) => p.ring === 2 || p.ring === 3).length,
        [parcels],
    );

    // Phase 60 HOUSE-3 (D-60-14): owned parcels that carry any commerce surface
    // (a bound shop / place name / role edges / board / IOUs). Additive — when
    // the feed omits these fields (the Phase 58/59 feed, or an offline seed),
    // the commerce overlay simply does not render.
    const commerceParcels = useMemo(
        () =>
            parcels.filter(
                (p) =>
                    isOwned(p) &&
                    (p.bound_shop ||
                        (p.place_name != null && p.place_name !== '') ||
                        (p.roles != null && p.roles.length > 0) ||
                        p.board != null ||
                        (p.ious != null && p.ious.length > 0)),
            ),
        [parcels],
    );

    // Phase 61 HOUSE-4 (D-61-09): owned parcels that carry any construction
    // surface (held blueprints / a build view / a co-build DAG). Additive — when
    // the feed omits these fields (the Phase 58/59/60 feed, or an offline seed),
    // the construction overlay simply does not render.
    const constructionParcels = useMemo(
        () =>
            parcels.filter(
                (p) =>
                    isOwned(p) &&
                    ((p.held_blueprints != null && p.held_blueprints.length > 0) ||
                        p.build != null ||
                        (p.cobuild != null && p.cobuild.nodes.length > 0)),
            ),
        [parcels],
    );

    return (
        <div
            data-testid="orbital-genesis-map"
            data-source={source}
            style={{
                position: 'relative',
                height: '100%',
                width: '100%',
                minHeight: 560,
                overflow: 'hidden',
                background: 'radial-gradient(circle at 50% 32%, #061427 0%, #020610 70%)',
                color: '#f5f0ea',
                fontFamily: '"DM Sans", "Inter Tight", sans-serif',
            }}
        >
            {refused && (
                <div style={{ position: 'absolute', bottom: 18, left: 22, zIndex: 11, maxWidth: 420 }}>
                    <InsideGridNotice compact />
                </div>
            )}
            {/* ── HUD: title + NY clock (D-NH-11 display boundary) ── */}
            <div style={{ position: 'absolute', top: 18, left: 22, zIndex: 10, pointerEvents: 'none' }}>
                <div
                    style={{
                        fontFamily: '"DM Sans", "Inter Tight", sans-serif',
                        fontSize: 22,
                        fontWeight: 900,
                        letterSpacing: '0.16em',
                        color: 'rgba(4,12,20,0.85)',
                        WebkitTextStroke: '1.4px #4fd2f2',
                        textShadow: '0 0 8px rgba(63,209,255,0.8), 0 0 22px rgba(27,180,230,0.5)',
                    }}
                >
                    NOĒSIS
                </div>
                <div style={{ fontSize: 10, letterSpacing: '0.16em', color: '#da7a4e', textTransform: 'uppercase' }}>
                    Genesis Core · Orbital Station
                </div>
                <div data-testid="ny-clock" style={{ marginTop: 8, fontSize: 11, color: '#8a93a6' }}>
                    {clock} · Genesis Epoch 2026-06-01 PT
                </div>
                <div style={{ fontSize: 10.5, color: '#8a93a6', marginTop: 2 }}>
                    {purchasable} purchasable slots · 5 civic · {source === 'live' ? 'live feed' : 'seed'}
                </div>
            </div>

            {/* ── Orbital station + Earth below ── */}
            <svg
                viewBox="0 0 640 600"
                width="100%"
                height="100%"
                role="img"
                aria-label="Genesis Core orbital map"
                style={{ display: 'block' }}
            >
                {/* Earth below (D-NH-12) — the human world the Genesis Core orbits. */}
                <defs>
                    <radialGradient id="earth-marble" cx="42%" cy="38%" r="75%">
                        <stop offset="0%" stopColor="#3a8bd5" />
                        <stop offset="55%" stopColor="#123a5c" />
                        <stop offset="100%" stopColor="#061427" />
                    </radialGradient>
                    <radialGradient id="earth-atmo" cx="50%" cy="50%" r="50%">
                        <stop offset="80%" stopColor="rgba(58,139,213,0)" />
                        <stop offset="100%" stopColor="rgba(58,139,213,0.35)" />
                    </radialGradient>
                </defs>
                <circle cx="360" cy="760" r="360" fill="url(#earth-atmo)" />
                <circle data-testid="earth-below" cx="360" cy="770" r="320" fill="url(#earth-marble)" />

                {/* Orbital shell guides (rings 1-3). */}
                {[1, 2, 3].map((ring) => (
                    <circle
                        key={`guide-${ring}`}
                        data-testid="orbit-guide"
                        cx={CX}
                        cy={CY}
                        r={RING_RADIUS[ring]}
                        fill="none"
                        stroke={ring === 3 ? '#5a84c4' : ring === 2 ? '#3fa6bd' : '#8a98ac'}
                        strokeOpacity={0.28}
                        strokeWidth={1.2}
                    />
                ))}

                {/* Orbital parcel modules (ghost vs lit). */}
                {orbitals.map((p) => {
                    const { x, y } = parcelXY(p);
                    const owned = isOwned(p);
                    const color = ZONE_COLOR[p.zone] ?? '#8a98ac';
                    const size = p.ring === 1 ? 11 : p.ring === 2 ? 8 : 6.5;
                    const browsable = isBrowsable(p);
                    return (
                        <g
                            key={p.id}
                            data-testid="parcel-module"
                            data-parcel-id={p.id}
                            data-zone={p.zone}
                            data-ring={p.ring}
                            data-owned={owned ? 'true' : 'false'}
                            data-occupants={p.occupant_count}
                            data-owner-hash={p.owner_civic_did_hash ?? ''}
                            data-condition={p.condition ?? 'maintained'}
                            data-browsable={browsable ? 'true' : 'false'}
                            onClick={() => void enterInterior(p)}
                            style={{ cursor: browsable ? 'pointer' : 'not-allowed' }}
                        >
                            {/* spoke from the shell anchor */}
                            <line
                                x1={CX + Math.cos((p.sector * Math.PI) / 180) * (RING_RADIUS[p.ring] ?? 240)}
                                y1={CY + Math.sin((p.sector * Math.PI) / 180) * (RING_RADIUS[p.ring] ?? 240)}
                                x2={x}
                                y2={y}
                                stroke={color}
                                strokeOpacity={0.25}
                                strokeWidth={0.8}
                            />
                            {/* module body: owned = SOLID lit; unowned = ghost frame */}
                            <rect
                                x={x - size}
                                y={y - size}
                                width={size * 2}
                                height={size * 2}
                                rx={size * 0.45}
                                fill={owned ? color : 'none'}
                                fillOpacity={owned ? conditionOpacity(p.condition) : 0.12}
                                stroke={color}
                                strokeOpacity={owned ? 1 : 0.45}
                                strokeWidth={owned ? 1.6 : 1}
                                strokeDasharray={owned ? undefined : '3 2'}
                                style={
                                    owned
                                        ? { filter: `drop-shadow(0 0 6px ${color})` }
                                        : undefined
                                }
                            />
                            {/* occupancy lights (one per occupant) */}
                            {Array.from({ length: Math.min(p.occupant_count, 6) }).map((_, i) => (
                                <circle
                                    key={i}
                                    data-testid="occupancy-light"
                                    cx={x - size + 2 + i * 3}
                                    cy={y + size - 2}
                                    r={1.3}
                                    fill="#7fe0a0"
                                    style={{ filter: 'drop-shadow(0 0 3px #7fe0a0)' }}
                                />
                            ))}
                            {/* Phase 61 (D-61-09): teach-here indicator — a workshop is a
                                school (a skill taught here diffuses to the Nous present). A
                                small mortarboard mark sits above the module. Additive — only
                                workshop structures carry it. */}
                            {p.structure?.type === 'workshop' && (
                                <g
                                    data-testid="teach-here-indicator"
                                    data-parcel-id={p.id}
                                    aria-label="teach here · school"
                                >
                                    <circle
                                        cx={x + size - 1}
                                        cy={y - size + 1}
                                        r={2.6}
                                        fill="#e7c75a"
                                        stroke="#020610"
                                        strokeWidth={0.6}
                                        style={{ filter: 'drop-shadow(0 0 3px #e7c75a)' }}
                                    />
                                </g>
                            )}
                        </g>
                    );
                })}

                {/* Government Core monument at ring 0 (gravity centre). */}
                {gov && (
                    <g
                        data-testid="government-core"
                        data-parcel-id={gov.id}
                        data-zone={gov.zone}
                        data-ring={0}
                    >
                        <circle cx={CX} cy={CY} r={26} fill={ZONE_COLOR.government_quarter} fillOpacity={0.18} />
                        <circle
                            cx={CX}
                            cy={CY}
                            r={16}
                            fill={ZONE_COLOR.government_quarter}
                            fillOpacity={0.55}
                            stroke="#bac4ce"
                            strokeOpacity={0.6}
                            strokeWidth={1.4}
                            style={{ filter: `drop-shadow(0 0 10px ${ZONE_COLOR.government_quarter})` }}
                        />
                        <circle cx={CX} cy={CY - 26} r={2.6} fill="#cdd6df" />
                    </g>
                )}
            </svg>

            {/* ── Legend ── */}
            <div
                style={{
                    position: 'absolute',
                    bottom: 18,
                    left: 22,
                    fontSize: 11,
                    lineHeight: 1.9,
                    color: '#8a93a6',
                    pointerEvents: 'none',
                }}
            >
                {(
                    [
                        ['Government Core', 'government_quarter'],
                        ['Infrastructure', 'infrastructure'],
                        ['Business', 'business'],
                        ['Shopping', 'shopping'],
                        ['Manufacture', 'manufacture'],
                        ['Residential', 'residential'],
                    ] as [string, string][]
                ).map(([label, zone]) => (
                    <div key={zone}>
                        <span
                            style={{
                                display: 'inline-block',
                                width: 9,
                                height: 9,
                                borderRadius: 2,
                                marginRight: 7,
                                verticalAlign: 'middle',
                                background: ZONE_COLOR[zone],
                            }}
                        />
                        {label}
                    </div>
                ))}
            </div>

            {/* ── Commerce surfaces (D-60-14) — ADDITIVE panel, top-right. ──
                Shop badge + place:// name, roles + trust, co-work board status,
                and the IOU strip. Renders ONLY when the feed serves commerce
                fields for an owned parcel; the Phase 58 exterior + Phase 59
                interior viewer are untouched. No raw DID / no raw task text. */}
            {commerceParcels.length > 0 && (
                <div
                    data-testid="commerce-overlay"
                    style={{
                        position: 'absolute',
                        top: 18,
                        right: 18,
                        zIndex: 12,
                        width: 252,
                        maxHeight: 'calc(100% - 36px)',
                        overflowY: 'auto',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 12,
                        fontSize: 11,
                    }}
                >
                    {commerceParcels.map((p) => (
                        <div
                            key={`commerce-${p.id}`}
                            data-testid="commerce-card"
                            data-parcel-id={p.id}
                            style={{
                                border: '1px solid rgba(63,209,255,0.28)',
                                borderRadius: 8,
                                padding: 12,
                                background: 'rgba(4,12,24,0.82)',
                                color: '#cdd6df',
                            }}
                        >
                            {/* Shop module: place:// name + bound-shop badge */}
                            <div data-testid="shop-module" data-parcel-id={p.id}>
                                <div
                                    style={{
                                        fontSize: 10,
                                        letterSpacing: '0.14em',
                                        textTransform: 'uppercase',
                                        color: '#8a93a6',
                                    }}
                                >
                                    {p.zone.replace(/_/g, ' ')} · shop
                                </div>
                                <div style={{ marginTop: 4, display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                                    {p.place_name && (
                                        <span style={{ color: '#4fd2f2', fontWeight: 600 }}>
                                            place://{p.place_name}
                                        </span>
                                    )}
                                    {p.bound_shop && (
                                        <span
                                            data-testid="bound-shop-badge"
                                            style={{
                                                fontSize: 9.5,
                                                letterSpacing: '0.1em',
                                                textTransform: 'uppercase',
                                                color: '#7fe0a0',
                                                border: '1px solid rgba(127,224,160,0.5)',
                                                borderRadius: 4,
                                                padding: '1px 6px',
                                            }}
                                        >
                                            shop bound
                                        </span>
                                    )}
                                </div>
                            </div>

                            {/* Roles panel: staff/guest edges + trust_score */}
                            {p.roles && p.roles.length > 0 && (
                                <div data-testid="roles-panel" style={{ marginTop: 10 }}>
                                    <div
                                        style={{
                                            fontSize: 9.5,
                                            letterSpacing: '0.12em',
                                            textTransform: 'uppercase',
                                            color: '#8a93a6',
                                            marginBottom: 4,
                                        }}
                                    >
                                        Roles
                                    </div>
                                    {p.roles.map((edge) => (
                                        <div
                                            key={`${p.id}:${edge.role}:${edge.holder_civic_did_hash}`}
                                            data-testid="role-edge"
                                            data-role={edge.role}
                                            style={{
                                                display: 'flex',
                                                justifyContent: 'space-between',
                                                gap: 8,
                                                padding: '2px 0',
                                            }}
                                        >
                                            <span style={{ textTransform: 'capitalize' }}>{edge.role}</span>
                                            <span style={{ color: '#8a93a6', fontFamily: '"DM Sans", "Inter Tight", sans-serif' }}>
                                                {edge.holder_civic_did_hash.slice(0, 8)} · trust {edge.trust_score.toFixed(2)}
                                            </span>
                                        </div>
                                    ))}
                                </div>
                            )}

                            {/* Co-work board panel: posted/claimed/completed status only */}
                            {p.board && (
                                <div data-testid="cowork-board" style={{ marginTop: 10 }}>
                                    <div
                                        style={{
                                            fontSize: 9.5,
                                            letterSpacing: '0.12em',
                                            textTransform: 'uppercase',
                                            color: '#8a93a6',
                                            marginBottom: 4,
                                        }}
                                    >
                                        Co-work board
                                    </div>
                                    <div style={{ display: 'flex', gap: 10 }}>
                                        <span data-testid="board-posted">posted {p.board.posted}</span>
                                        <span data-testid="board-claimed">claimed {p.board.claimed}</span>
                                        <span data-testid="board-completed">completed {p.board.completed}</span>
                                    </div>
                                </div>
                            )}

                            {/* IOU strip: outstanding bilateral balances */}
                            {p.ious && p.ious.length > 0 && (
                                <div data-testid="iou-strip" style={{ marginTop: 10 }}>
                                    <div
                                        style={{
                                            fontSize: 9.5,
                                            letterSpacing: '0.12em',
                                            textTransform: 'uppercase',
                                            color: '#8a93a6',
                                            marginBottom: 4,
                                        }}
                                    >
                                        Outstanding IOUs
                                    </div>
                                    {p.ious.map((iou) => (
                                        <div
                                            key={`${p.id}:${iou.counterparty_civic_did_hash}`}
                                            data-testid="iou-entry"
                                            style={{
                                                display: 'flex',
                                                justifyContent: 'space-between',
                                                gap: 8,
                                                padding: '2px 0',
                                            }}
                                        >
                                            <span style={{ color: '#8a93a6', fontFamily: '"DM Sans", "Inter Tight", sans-serif' }}>
                                                {iou.counterparty_civic_did_hash.slice(0, 8)}
                                            </span>
                                            <span style={{ color: '#da7a4e' }}>{iou.outstanding_bios} Bios</span>
                                        </div>
                                    ))}
                                </div>
                            )}
                        </div>
                    ))}
                </div>
            )}

            {/* ── Construction surfaces (D-61-09) — ADDITIVE panel, bottom-right. ──
                Blueprint library (held HEX64 skill hashes, short labels), a build
                panel (build-from-blueprint skill-held status + material cost), and
                a co-build DAG board (per-node claim/complete state + DAG-weighted
                attribution shares). Renders ONLY when the feed serves construction
                fields for an owned parcel; the Phase 58 exterior, Phase 59 interior
                viewer, and Phase 60 commerce overlay are untouched. No recipe body,
                no raw sub-task content, no raw DID. */}
            {constructionParcels.length > 0 && (
                <div
                    data-testid="construction-overlay"
                    style={{
                        position: 'absolute',
                        bottom: 18,
                        right: 18,
                        zIndex: 12,
                        width: 252,
                        maxHeight: 'calc(100% - 36px)',
                        overflowY: 'auto',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 12,
                        fontSize: 11,
                    }}
                >
                    {constructionParcels.map((p) => (
                        <div
                            key={`construction-${p.id}`}
                            data-testid="construction-card"
                            data-parcel-id={p.id}
                            style={{
                                border: '1px solid rgba(231,199,90,0.32)',
                                borderRadius: 8,
                                padding: 12,
                                background: 'rgba(4,12,24,0.82)',
                                color: '#cdd6df',
                            }}
                        >
                            <div
                                style={{
                                    fontSize: 10,
                                    letterSpacing: '0.14em',
                                    textTransform: 'uppercase',
                                    color: '#8a93a6',
                                }}
                            >
                                {p.zone.replace(/_/g, ' ')} · construction
                            </div>

                            {/* Blueprint library: held HEX64 skill hashes (short labels) */}
                            {p.held_blueprints && p.held_blueprints.length > 0 && (
                                <div data-testid="blueprint-library" style={{ marginTop: 10 }}>
                                    <div
                                        style={{
                                            fontSize: 9.5,
                                            letterSpacing: '0.12em',
                                            textTransform: 'uppercase',
                                            color: '#8a93a6',
                                            marginBottom: 4,
                                        }}
                                    >
                                        Blueprint library
                                    </div>
                                    {p.held_blueprints.map((hash) => (
                                        <div
                                            key={`${p.id}:bp:${hash}`}
                                            data-testid="blueprint-entry"
                                            data-blueprint-hash={hash}
                                            style={{
                                                fontFamily: '"DM Sans", "Inter Tight", sans-serif',
                                                color: '#e7c75a',
                                                padding: '2px 0',
                                            }}
                                        >
                                            {hash.slice(0, 12)}
                                        </div>
                                    ))}
                                </div>
                            )}

                            {/* Build panel: build-from-blueprint skill-held status + cost */}
                            {p.build && (
                                <div data-testid="build-panel" style={{ marginTop: 10 }}>
                                    <div
                                        style={{
                                            fontSize: 9.5,
                                            letterSpacing: '0.12em',
                                            textTransform: 'uppercase',
                                            color: '#8a93a6',
                                            marginBottom: 4,
                                        }}
                                    >
                                        Build from blueprint
                                    </div>
                                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                                        <span style={{ fontFamily: '"DM Sans", "Inter Tight", sans-serif', color: '#8a93a6' }}>
                                            {p.build.blueprint_hash.slice(0, 12)}
                                        </span>
                                        <span
                                            data-testid="skill-held-status"
                                            data-skill-held={p.build.skill_held ? 'true' : 'false'}
                                            style={{ color: p.build.skill_held ? '#7fe0a0' : '#da7a4e' }}
                                        >
                                            {p.build.skill_held ? 'skill held' : 'not held'}
                                        </span>
                                    </div>
                                    <div
                                        data-testid="material-cost"
                                        style={{ marginTop: 2, color: '#da7a4e' }}
                                    >
                                        material cost: {p.build.material_cost_bios} Bios
                                    </div>
                                </div>
                            )}

                            {/* Co-build DAG board: per-node claim/complete + attribution */}
                            {p.cobuild && p.cobuild.nodes.length > 0 && (
                                <div data-testid="cobuild-board" style={{ marginTop: 10 }}>
                                    <div
                                        style={{
                                            fontSize: 9.5,
                                            letterSpacing: '0.12em',
                                            textTransform: 'uppercase',
                                            color: '#8a93a6',
                                            marginBottom: 4,
                                        }}
                                    >
                                        Co-build DAG
                                    </div>
                                    {p.cobuild.nodes.map((node) => (
                                        <div
                                            key={`${p.id}:node:${node.node_id}`}
                                            data-testid="cobuild-node"
                                            data-node-id={node.node_id}
                                            data-state={node.state}
                                            style={{
                                                display: 'flex',
                                                justifyContent: 'space-between',
                                                gap: 8,
                                                padding: '2px 0',
                                            }}
                                        >
                                            <span>{node.node_id}</span>
                                            <span
                                                style={{
                                                    color:
                                                        node.state === 'completed'
                                                            ? '#7fe0a0'
                                                            : node.state === 'claimed'
                                                              ? '#4fd2f2'
                                                              : '#8a93a6',
                                                }}
                                            >
                                                {node.state} · w{node.weight}
                                            </span>
                                        </div>
                                    ))}
                                    {p.cobuild.attribution.length > 0 && (
                                        <div
                                            data-testid="cobuild-attribution"
                                            style={{ marginTop: 6 }}
                                        >
                                            <div
                                                style={{
                                                    fontSize: 9,
                                                    letterSpacing: '0.1em',
                                                    textTransform: 'uppercase',
                                                    color: '#8a93a6',
                                                    marginBottom: 2,
                                                }}
                                            >
                                                Attribution (DAG-weighted)
                                            </div>
                                            {p.cobuild.attribution.map((s) => (
                                                <div
                                                    key={`${p.id}:attr:${s.holder_civic_did_hash}`}
                                                    data-testid="attribution-share"
                                                    data-holder-hash={s.holder_civic_did_hash}
                                                    style={{
                                                        display: 'flex',
                                                        justifyContent: 'space-between',
                                                        gap: 8,
                                                        padding: '1px 0',
                                                    }}
                                                >
                                                    <span style={{ fontFamily: '"DM Sans", "Inter Tight", sans-serif', color: '#8a93a6' }}>
                                                        {s.holder_civic_did_hash.slice(0, 8)}
                                                    </span>
                                                    <span style={{ color: '#e7c75a' }}>
                                                        {(s.share * 100).toFixed(0)}%
                                                    </span>
                                                </div>
                                            ))}
                                        </div>
                                    )}
                                </div>
                            )}
                        </div>
                    ))}
                </div>
            )}

            {/* ── Interior viewer overlay (D-59-11) — click-to-enter, additive. ── */}
            {closed && (
                <div
                    data-testid="interior-closed"
                    onClick={() => setClosed(null)}
                    style={{
                        position: 'absolute',
                        inset: 0,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        background: 'rgba(2,6,16,0.82)',
                        zIndex: 30,
                        cursor: 'pointer',
                    }}
                >
                    <div
                        style={{
                            border: '1.4px dashed #9a5a44',
                            borderRadius: 8,
                            padding: '20px 28px',
                            color: '#da7a4e',
                            fontSize: 13,
                            letterSpacing: '0.12em',
                            textTransform: 'uppercase',
                            background: 'repeating-linear-gradient(45deg, rgba(154,90,68,0.12) 0 8px, transparent 8px 16px)',
                        }}
                    >
                        Closed · structure boarded up
                    </div>
                </div>
            )}

            {interior && (
                <div
                    data-testid="interior-viewer"
                    data-condition={interior.condition}
                    onClick={() => setInterior(null)}
                    style={{
                        position: 'absolute',
                        inset: 0,
                        background: 'rgba(2,6,16,0.9)',
                        zIndex: 30,
                        overflowY: 'auto',
                        padding: 28,
                        cursor: 'pointer',
                    }}
                >
                    <div
                        onClick={(e) => e.stopPropagation()}
                        style={{ maxWidth: 520, margin: '0 auto', cursor: 'default' }}
                    >
                        <div style={{ fontSize: 11, color: '#8a93a6', letterSpacing: '0.16em', textTransform: 'uppercase' }}>
                            Interior · {interior.condition}
                        </div>
                        {interior.interior.areas.map((area) => (
                            <div key={area.name} data-testid="interior-area" style={{ marginTop: 16 }}>
                                <div style={{ fontSize: 12, color: '#cdd6df', marginBottom: 8 }}>
                                    {area.name}
                                </div>
                                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
                                    {area.objects.map((obj) => {
                                        const highlighted = obj.class === 'functional';
                                        return (
                                            <div
                                                key={`${area.name}:${obj.kind}`}
                                                data-testid={`interior-object-${obj.kind}`}
                                                data-furniture-class={obj.class}
                                                data-highlighted={highlighted ? 'true' : 'false'}
                                                style={{
                                                    // Functional = HIGHLIGHTED (affordance-carrying);
                                                    // mirror = STATIC mesh (render-only, dimmed).
                                                    border: highlighted
                                                        ? '1.6px solid #4fd2f2'
                                                        : '1px solid rgba(138,147,166,0.4)',
                                                    borderRadius: 6,
                                                    padding: '8px 12px',
                                                    fontSize: 12,
                                                    color: highlighted ? '#4fd2f2' : '#8a93a6',
                                                    background: highlighted
                                                        ? 'rgba(63,209,255,0.12)'
                                                        : 'rgba(138,147,166,0.06)',
                                                    boxShadow: highlighted
                                                        ? '0 0 8px rgba(63,209,255,0.4)'
                                                        : 'none',
                                                }}
                                            >
                                                {obj.kind}
                                            </div>
                                        );
                                    })}
                                </div>
                            </div>
                        ))}
                    </div>
                </div>
            )}
        </div>
    );
}

export default OrbitalGenesisMap;
