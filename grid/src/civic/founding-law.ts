/**
 * Phase 58 HOUSE-1 — Founding Law: gravity pricing + Genesis Core seed plan.
 *
 * The SINGLE patch point for the Genesis Core's economic + spatial constants.
 * Phase 60 Polis amendments edit THIS file (and only this file) to change land
 * pricing or the ring/zone layout — nothing downstream hard-codes a price or a
 * per-ring count.
 *
 * D-58-04 (gravity pricing, D-NH-08): price = 100 × (5 − ring)².
 *   ring 3 (residential) = 400 Bios, ring 2 (business/shopping/manufacture) = 900 Bios.
 *   Civic rings 0–1 are not for sale (PURCHASABLE_RINGS).
 * D-58-03 (Genesis Core seed, D-NH-04/09): exactly 53 parcels (48 purchasable + 5 civic).
 */

import type { StructureType, Visibility, Parcel, Structure } from './types.js';
import type { ZoneType } from '../zoning/zone-types.js';

/**
 * Gravity pricing (D-58-04 / D-NH-08): land nearer the Government Core (lower ring)
 * costs more. `price = 100 × (5 − ring)²`. ring 3 → 400, ring 2 → 900.
 */
export function gravityPrice(ring: number): number {
    return 100 * (5 - ring) ** 2;
}

/** Rings a Nous may buy a parcel in. Rings 0–1 are civic land (not for sale). */
export const PURCHASABLE_RINGS: readonly number[] = [2, 3];

/** A single Genesis Core seed instruction: a ring/zone band with a fixed parcel count. */
export interface SeedPlanEntry {
    /** Vector-address ring (0 = Government Core, larger = farther out). */
    ring: number;
    /** The template zone every parcel in this band belongs to. */
    zoneId: ZoneType;
    /** How many parcels to seed in this band. */
    count: number;
    /**
     * For civic commons (rings 0–1) a structure is pre-built at seed time on every Grid
     * that seeds this plan (e.g. the Polis venue floors).
     */
    prebuiltStructure?: FoundingStructure;
    /**
     * D-V3-46 (2026-11-29): the room the Grid Builder Crew built for this band — seeded on the
     * crew-built Grid (`CREW_BUILT_GRID`) only; another Grid seeding this plan gets empty land
     * here. Always a value of CREW_WING_STRUCTURE (checked by the P-CREWBUILT property tests).
     * A band without it is built by its owner after purchase.
     */
    crewBuilt?: FoundingStructure;
}

/** A structure that exists at founding: its type and who may enter. */
export interface FoundingStructure {
    type: StructureType;
    visibility: Visibility;
}

/**
 * D-V3-46 (operator decision 2026-11-29, "Registry = crew rooms"): what the Grid Builder Crew
 * built in each wing of Genesis. No new StructureType: offices are `venue` (fits business land),
 * the Government Core hall is `venue`. Wing D was sold empty until 2026-12-07; the operator then
 * chose "the Grid sells them built", matching the crew, which draws every home ready-built.
 */
export const CREW_WING_STRUCTURE: Readonly<Record<string, FoundingStructure | null>> = Object.freeze({
    hub: { type: 'venue', visibility: 'open' },     // the Government Core hall (civic)
    A: { type: 'home', visibility: 'private' },     // ready-built homes; the owner opens one
    B: { type: 'venue', visibility: 'open' },       // offices
    C: { type: 'shop', visibility: 'open' },        // market halls
    D: { type: 'home', visibility: 'private' },     // ready-built homes (operator 2026-12-07; was build-yourself)
    E: { type: 'workshop', visibility: 'open' },    // workshops
    P: { type: 'venue', visibility: 'open' },       // plant modules round the power plant section (civic; crew plan C)
});

/**
 * GENESIS_CORE_SEED_PLAN (D-58-03 / D-NH-04/09) — exactly 53 parcels:
 *   ring 0  government_quarter ×1                          (civic, no sale)
 *   ring 1  infrastructure ×4 (pre-built open venue floors) (civic, no sale)
 *   ring 2  business ×8 + shopping ×8 + manufacture ×8 = 24 (purchasable @ 900)
 *   ring 3  residential ×24                               (purchasable @ 400)
 *   = 48 purchasable + 5 civic = 53.
 *
 * D-V3-46 (2026-11-29): on Genesis every parcel the Grid Builder Crew built is seeded built
 * (`crewBuilt`): the hub hall, offices, market halls, workshops and the ready-built homes of
 * Wings A and D (Wing D since 2026-12-07). No deck-1 parcel is empty land an owner builds on;
 * an owner builds on land a Polis law opens later.
 *
 * This is the SINGLE patch point Phase 60 Polis ring-expansion bills edit.
 */
export const GENESIS_CORE_SEED_PLAN: readonly SeedPlanEntry[] = [
    // Ring 0 — Government Core monument (civic land, not for sale): the crew's hub hall.
    { ring: 0, zoneId: 'government_quarter', count: 1, crewBuilt: CREW_WING_STRUCTURE.hub! },
    // Ring 1 — infrastructure commons: pre-built open Polis venue floors (civic) = the plant modules (P).
    { ring: 1, zoneId: 'infrastructure', count: 4, prebuiltStructure: { type: 'venue', visibility: 'open' } },
    // Ring 2 — business / shopping / manufacture (purchasable @ gravityPrice(2) = 900),
    // sold with the crew's interiors: offices (B), market halls (C), workshops (E).
    { ring: 2, zoneId: 'business', count: 8, crewBuilt: CREW_WING_STRUCTURE.B! },
    { ring: 2, zoneId: 'shopping', count: 8, crewBuilt: CREW_WING_STRUCTURE.C! },
    { ring: 2, zoneId: 'manufacture', count: 8, crewBuilt: CREW_WING_STRUCTURE.E! },
    // Ring 3 — residential homes (purchasable @ gravityPrice(3) = 400). One zone, two bands:
    // 0001–0012 Wing A, 0013–0024 Wing D, both ready-built (Wing D since 2026-12-07).
    // Parcels are numbered and spread around the ring per ZONE, so the split keeps every id,
    // sector, ring, price and order (P-CREWBUILT-04).
    { ring: 3, zoneId: 'residential', count: 12, crewBuilt: CREW_WING_STRUCTURE.A! },
    { ring: 3, zoneId: 'residential', count: 12, crewBuilt: CREW_WING_STRUCTURE.D! },
];

/* ───────────────────── Crew-built parcels (D-V3-46, 2026-11-28) ─────────────────────
 * Genesis is drawn as the Grid Builder Crew built it: a hub, and wings of wing-section-deck
 * parcels. Each Genesis Core seed slot above IS one crew-built parcel — a fixed table, part of the
 * founding plan (operator: "the parcel registry follows the crew's parcels"). Registry ids, prices,
 * rings and the audit chain are unchanged; the table only says which room each parcel is.
 *   government_quarter 0001       → hub (the gravity generator / Government Core)
 *   infrastructure 0001–0004      → P-01-d1 … P-04-d1 (the four plant modules round the power plant
 *                                   section, crew plan C 2026-12-06; wing F's old rooms are empty shells
 *                                   with no zone, so no registry parcel is any of them)
 *   business 0001–0008            → B-01-d1 … B-08-d1
 *   shopping 0001–0008            → C-01-d1 … C-08-d1
 *   manufacture 0001–0008         → E-01-d1 … E-08-d1
 *   residential 0001–0012         → A-01-d1 … A-12-d1 (sold ready-built)
 *   residential 0013–0024         → D-01-d1 … D-12-d1 (sold ready-built since 2026-12-07)
 * Land a Polis law opens later (seq past the table) has no crew-built parcel yet: null.
 */
const wing = (w: string, n: number): string[] => Array.from({ length: n }, (_, i) => `${w}-${String(i + 1).padStart(2, '0')}-d1`);
export const GENESIS_CREW_PARCELS: Readonly<Record<string, readonly string[]>> = {
    government_quarter: ['hub'],
    infrastructure: wing('P', 4),
    business: wing('B', 8),
    shopping: wing('C', 8),
    manufacture: wing('E', 8),
    residential: [...wing('A', 12), ...wing('D', 12)],
};
/** The only Grid the crew has built. */
export const CREW_BUILT_GRID = 'genesis';

/**
 * Decks the crew has opened on every wing (2026-12-01: decks 2 and 3, operator "open deck 2"). A wing's
 * deck-d parcels repeat its deck-1 rooms: zone seq n·(d−1)+k is room <wing>-<kk>-d<d>, where n is the
 * zone's deck-1 count. The hub is one hall, never decked. The registry holds deck-d land only once
 * a Genesis Polis law opens it ({action:'open_deck', deck:d}, ring-expansion.ts).
 */
export const GENESIS_DECKS_OPEN = 3;

/** Room `room` (a deck-1 id like A-01-d1) on deck `deck`. */
const onDeck = (room: string, deck: number): string => room.replace(/-d1$/, `-d${deck}`);

/** The crew-built parcel a registry parcel is (e.g. genesis:residential:0013 → D-01-d1,
 *  genesis:residential:0025 → A-01-d2), or null. */
export function crewParcelOf(parcelId: string): string | null {
    const m = /^([a-z0-9_-]+):([a-z0-9_]+):(\d{4})$/.exec(parcelId);
    if (!m || m[1] !== CREW_BUILT_GRID || !Object.hasOwn(GENESIS_CREW_PARCELS, m[2]!)) return null;
    const seq = Number(m[3]);
    const table = GENESIS_CREW_PARCELS[m[2]!]!;
    if (seq < 1) return null;
    if (seq <= table.length) return table[seq - 1]!;
    if (m[2] === 'government_quarter') return null; // the hub is not decked
    const deck = Math.floor((seq - 1) / table.length) + 1;
    if (deck > GENESIS_DECKS_OPEN) return null;
    return onDeck(table[(seq - 1) % table.length]!, deck);
}

/** The deck of a crew room id (`…-d<n>`), or 1 for the hub. */
export function deckOf(room: string): number {
    const m = /-d(\d+)$/.exec(room);
    return m ? Number(m[1]) : 1;
}

/**
 * What the crew built on a registry parcel (D-V3-46, 2026-11-29): the founding structure of a
 * crew-built Genesis parcel, or null — a home above deck 1, another Grid, land a Polis
 * opened later, or any other id. Derived from GENESIS_CREW_PARCELS (the room) and
 * CREW_WING_STRUCTURE (what its wing is), never from a second list.
 */
export function crewBuiltStructureOf(parcelId: string): FoundingStructure | null {
    const room = crewParcelOf(parcelId);
    if (room === null) return null;
    const wing = room === 'hub' ? 'hub' : room.slice(0, 1);
    // Every deck repeats its deck-1 rooms: homes above deck 1 are built too (D-NH-16, since
    // 2026-12-07; they were sold empty before, when the crew built only a reception lobby).
    if (!Object.hasOwn(CREW_WING_STRUCTURE, wing)) return null;
    const s = CREW_WING_STRUCTURE[wing];
    return s ? { type: s.type, visibility: s.visibility } : null;
}

/** The structure name seeding gives a founding structure (`<zone>-<type>-<seq>`, Grid-side only). */
export function foundingStructureName(zoneId: string, type: StructureType, seq: string): string {
    return `${zoneId}-${type}-${seq}`;
}

/**
 * The crew-built structure of a parcel as it stands at founding (built at tick 0, no place name,
 * no interior), or null when the crew built nothing there. Used by the boot reconcile and by a
 * reclaim, so a crew-built room is never razed to empty land.
 */
export function foundingStructureOf(parcelId: string): Structure | null {
    const s = crewBuiltStructureOf(parcelId);
    if (s === null) return null;
    const [, zoneId, seq] = parcelId.split(':');
    return { name: foundingStructureName(zoneId!, s.type, seq!), type: s.type, visibility: s.visibility, builtAtTick: 0, namedAddress: null };
}

/** The registry parcel a crew-built parcel is (e.g. D-01-d1 → genesis:residential:0013), or null. */
export function registryParcelOf(crewParcel: string): string | null {
    const deck = deckOf(crewParcel);
    if (!Number.isInteger(deck) || deck < 1 || deck > GENESIS_DECKS_OPEN) return null;
    const first = deck === 1 ? crewParcel : crewParcel.replace(/-d\d+$/, '-d1');
    for (const [zone, ids] of Object.entries(GENESIS_CREW_PARCELS)) {
        const i = ids.indexOf(first);
        if (i < 0) continue;
        if (deck > 1 && zone === 'government_quarter') return null;
        return `${CREW_BUILT_GRID}:${zone}:${String((deck - 1) * ids.length + i + 1).padStart(4, '0')}`;
    }
    return null;
}

/**
 * The land a Genesis Polis law opens for deck `deck` (`{action:'open_deck', deck}`): one parcel per
 * crew room of that deck, each copying its deck-1 room's ring, price and sector, one level up, with the
 * crew's structure where the crew fitted the room out (homes, offices, market halls, workshops, plant
 * rooms; homes since 2026-12-07, D-NH-16). Parcels already in `existing` are left out (enacting twice opens
 * nothing new). Returns [] for deck 1, a deck the crew has not opened, or another Grid.
 */
export function deckParcels(gridName: string, deck: number, existing: ReadonlyMap<string, Parcel>): Parcel[] {
    if (gridName !== CREW_BUILT_GRID || !Number.isInteger(deck) || deck < 2 || deck > GENESIS_DECKS_OPEN) return [];
    const out: Parcel[] = [];
    for (const [zone, ids] of Object.entries(GENESIS_CREW_PARCELS)) {
        if (zone === 'government_quarter') continue;
        ids.forEach((room, i) => {
            const base = existing.get(`${CREW_BUILT_GRID}:${zone}:${String(i + 1).padStart(4, '0')}`);
            const id = registryParcelOf(onDeck(room, deck));
            if (!base || id === null || existing.has(id)) return;
            out.push({
                id, gridId: gridName, zoneId: zone, ring: base.ring, sector: base.sector, level: deck - 1,
                ownerDid: null, priceWei: base.priceWei, structure: foundingStructureOf(id),
                entryPolicy: { policy: 'open', allowlist: [] }, acquiredAtTick: null,
                condition: 'maintained', missedPeriods: 0,
            });
        });
    }
    return out;
}

/* ───────────────── Founding base: the first civic build jobs (D-MONEY-11, 2026-12-01) ─────────────────
 * Operator: "make base — It's time to initialize" and "Founding grant". Jobs come from the PPS (Public
 * Procurement Service), not from law. At founding, the PPS opens
 * free civic land in the Government Quarter beside the hub (seq 0002 on: never a crew room, the hub is
 * not decked) and posts one paid build job on each: an open civic hall. It funds the treasury once with
 * exactly the jobs' total wage — the one written exception to "no birth faucet", at founding only. After
 * this, the PPS posts further jobs (and laws the Nous enact may still name civic land).
 */
export const GENESIS_BASE = Object.freeze({
    zoneId: 'government_quarter',
    firstSeq: 2,
    count: 8,
    /** The cap of one base job, in wei: 10 hours of work. */
    wageWei: 200n,
    /** Working time is paid (operator 2026-12-01): this much per hour of work, up to the cap. */
    rateWeiPerHour: 20n,
    /** The PPS's founding notice set; the grant is made once per Grid (idempotent on this ref). */
    lawRef: 'pps:genesis-base-v1',
});
/** The one-time founding grant: exactly the base jobs' total cap (8 × 200 = 1,600 wei). */
export const GENESIS_FOUNDING_GRANT_WEI = GENESIS_BASE.wageWei * BigInt(GENESIS_BASE.count);

/** The base parcel ids (genesis:government_quarter:0002 … 0009). */
export function genesisBaseParcelIds(gridName: string): string[] {
    if (gridName !== CREW_BUILT_GRID) return [];
    return Array.from({ length: GENESIS_BASE.count }, (_, i) =>
        `${gridName}:${GENESIS_BASE.zoneId}:${String(GENESIS_BASE.firstSeq + i).padStart(4, '0')}`);
}

/**
 * The base land not yet in the registry: free civic parcels around the hub (ring 0, evenly spaced,
 * no owner, nothing built), priced like the hub (civic land is never for sale). [] on another Grid.
 */
export function genesisBaseParcels(gridName: string, existing: ReadonlyMap<string, Parcel>): Parcel[] {
    const hub = existing.get(`${gridName}:${GENESIS_BASE.zoneId}:0001`);
    if (gridName !== CREW_BUILT_GRID || !hub) return [];
    return genesisBaseParcelIds(gridName).filter((id) => !existing.has(id)).map((id) => {
        const i = Number(id.slice(-4)) - GENESIS_BASE.firstSeq;
        return {
            id, gridId: gridName, zoneId: GENESIS_BASE.zoneId, ring: 0, sector: (i * 360) / GENESIS_BASE.count, level: 0,
            ownerDid: null, priceWei: hub.priceWei, structure: null,
            entryPolicy: { policy: 'open', allowlist: [] }, acquiredAtTick: null,
            condition: 'maintained', missedPeriods: 0,
        };
    });
}

/* ───────────────────────── Upkeep (D-59-05 / D-NH-03) ─────────────────────────
 * Ownership carries an ongoing upkeep burden. These constants are the SINGLE patch
 * point — Phase 60 Polis amendments edit only this file; nothing downstream
 * hard-codes a rate, period, or grace window. All periods are tick-based (the
 * wallclock CI gate forbids NY-calendar arithmetic outside the display boundary).
 */

/** One upkeep period = 10080 ticks (1 week @ 1 tick/min; matches the gov debate window). */
export const UPKEEP_PERIOD_TICKS = 10080;

/** Upkeep charge per period = 2% (200 bps) of the parcel's price_wei. */
export const UPKEEP_RATE_BPS = 200;

/* ──────────────── Polis amendment read-through (D-60-08 / D-NH-03 / R-60-10) ────────────────
 * The ring-expansion template's sibling hook: a `{action:'amend_law', key, value}` enacted bill
 * records a Polis override here, and the read-through accessors below return that override if set,
 * else the founding-law constant (the DEFAULT FALLBACK). The single patch point is preserved —
 * downstream reads go through getUpkeepRateBps() / getZoneTaxBps(zoneId), never the raw constant.
 */
const polisOverrides = new Map<string, number>();
let saveOverride: ((key: string, value: number) => Promise<void>) | undefined;

/** Store every later `enactPolisOverride` with `save` (D-LAW-02, P-LAWKEEP-06). */
export function subscribePolisOverrides(save: (key: string, value: number) => Promise<void>): void {
    saveOverride = save;
}

/** Off-list keys and non-whole or negative values are no amendment. */
function amendable(key: string, value: number): boolean {
    return Number.isInteger(value) && value >= 0 &&
        (key === 'UPKEEP_RATE_BPS' || key === 'IMPORTANT_JOB_BUDGET_WEI' || /^ZONE_TAX_BPS\.[a-z][a-z0-9_]{1,30}$/.test(key));
}

/**
 * Record a Polis override of an amendable founding-law constant (ring-expansion `amend_law` hook).
 * `key` is `UPKEEP_RATE_BPS` (scalar) or `ZONE_TAX_BPS.<zoneId>` (per-zone). Off-list keys are
 * ignored so a malformed bill can never patch an unintended value.
 */
export function recordPolisOverride(key: string, value: number): void {
    if (amendable(key, value)) polisOverrides.set(key, value);
}

/**
 * As `recordPolisOverride`, stored first (D-LAW-02): it takes effect only once `save` has resolved,
 * and rejects if the value cannot be stored. A voted amendment to a running Grid uses this.
 */
export async function enactPolisOverride(key: string, value: number): Promise<void> {
    if (!amendable(key, value)) return;
    await saveOverride?.(key, value);
    polisOverrides.set(key, value);
}

/**
 * D-MONEY-12 (3): a build job whose budget is above this is important (needs the Portal
 * administrator's verdict). Only a Genesis Polis law sets it (`amend_law` key
 * IMPORTANT_JOB_BUDGET_WEI); with no such law there is no threshold — null, never a default.
 */
export function getImportantJobBudgetWei(): bigint | null {
    const v = polisOverrides.get('IMPORTANT_JOB_BUDGET_WEI');
    return v === undefined ? null : BigInt(v);
}

/** Test/replay isolation helper — clears all Polis overrides (production never calls this). */
export function _resetPolisOverrides(): void {
    polisOverrides.clear();
    saveOverride = undefined;
}

/** Read-through: the Polis override of UPKEEP_RATE_BPS if amended, else the constant default. */
export function getUpkeepRateBps(): number {
    return polisOverrides.get('UPKEEP_RATE_BPS') ?? UPKEEP_RATE_BPS;
}

/**
 * Condition-ladder grace thresholds, keyed by the number of MISSED periods at which
 * each transition fires: worn at 1 missed, derelict at 2, reclaim at 3 (D-NH-03/05).
 */
export const RECLAIM_GRACE_PERIODS = { worn: 1, derelict: 2, reclaim: 3 } as const;

/**
 * Upkeep owed per period for a parcel = floor(price_wei × UPKEEP_RATE_BPS / 10000).
 * Commons (price 0 / treasury-owned) yield 0 and are exempt at the scanner.
 */
export function upkeepDue(parcel: Parcel): number {
    return Math.floor((parcel.priceWei * getUpkeepRateBps()) / 10000);
}

/* ──────────────── Mutual-credit IOU caps (D-60-05 / D-NH-06 / R-60-07) ────────────────
 * v1 mutual-credit bookkeeping (WIR/Sardex/LETS-grounded) is bilateral payables with NO
 * interest and NO transferability — it is bounded ONLY by two credit limits, kept here as
 * the single Polis-amendable patch point (mirroring UPKEEP_RATE_BPS / future ZONE_TAX_BPS).
 * Nothing downstream hard-codes a cap; credit-ledger.ts reads exclusively from these.
 */

/* ──────────────── The civic duty (D-MONEY-10, refines D-MONEY-08) ────────────────
 * Every Nous that joins a Grid owes its Polis. The amount is fixed, the same for every
 * Nous, and set by the Polis (operator decision 2026-11-22). These are the founding
 * values until the Polis legislates its own (D-V3-34); they live ONLY here.
 * It is never a debt: a missed period is not carried forward (see CivicDueStore.standing).
 */

/** One duty period = 10080 ticks, counted over the life of the Grid, not on the clock. */
export const CIVIC_DUTY_PERIOD_TICKS = 10_080;

/** The duty met by tax: wei per period. In the scale land and accounts are in (a parcel is 400–900). */
export const CIVIC_DUTY_WEI = 20n;

/** The duty met by building for the Polis: civic-labor credits per period. */
export const CIVIC_DUTY_CREDIT = 10n;

/**
 * Building for the Polis: one piece of public work done UNPAID (a bid of 0 wei) and
 * accepted by the Polis earns this much civic-labor credit — one period of the duty.
 * Paid public work is a job, not a contribution, and earns none.
 */
export const CIVIC_WORK_CREDIT = CIVIC_DUTY_CREDIT;

/**
 * Transferring property: a parcel handed to the Polis earns, in civic-labor credit, what
 * its price would have paid in tax (a 400-wei parcel = 20 periods of the duty).
 */
export function parcelDutyCredit(priceWei: number): bigint {
    if (!Number.isSafeInteger(priceWei) || priceWei <= 0) return 0n;
    return (BigInt(priceWei) * CIVIC_DUTY_CREDIT) / CIVIC_DUTY_WEI;
}

/** Per-pair credit limit: the max outstanding a single (creditor, debtor) pair may carry. */
export const IOU_PAIR_CAP_BIOS = 1000;

/** Global per-Nous cap: the max a single debtor may owe across ALL counterparties. */
export const IOU_GLOBAL_CAP_BIOS = 5000;

/* ──────────────── Structure revenue / zone tax (D-60-04 / D-V3-34 / R-60-06) ────────────────
 * A sale at a parcel-bound shop skims a per-zone tax at settlement (streaming, never filed).
 * The rates MIRROR the v3.0 Polis tax table (D-V3-34) and live ONLY here — the SINGLE
 * Polis-amendable patch point. Wave 5 Polis amendments edit this table and nothing else;
 * the marketplace settlement path reads structureRevenueDue exclusively. Civic zones
 * (infrastructure / government_quarter) carry no commercial shops, so they are not taxed.
 */
export const ZONE_TAX_BPS = {
    business: 1200,
    shopping: 1000,
    manufacture: 900,
    residential: 500,
} as const;

/** A zone with a defined structure-revenue tax rate (the 4 purchasable, commerce-bearing zones). */
type TaxableZoneId = keyof typeof ZONE_TAX_BPS;

/**
 * Read-through: the per-zone tax rate, returning the Polis override (`ZONE_TAX_BPS.<zoneId>`)
 * if amended, else the constant default. Zones with no table entry — civic zones, and a zone a
 * Polis added (D-V3-40) until it legislates a rate with an `amend_law` bill — return 0 (untaxed).
 * The constants stay the DEFAULT FALLBACK; this is the single patch point downstream reads use.
 */
export function getZoneTaxBps(zoneId: string): number {
    const override = polisOverrides.get(`ZONE_TAX_BPS.${zoneId}`);
    if (override !== undefined) return override;
    return ZONE_TAX_BPS[zoneId as TaxableZoneId] ?? 0;
}

/**
 * Structure revenue owed on a sale at a parcel-bound shop =
 *   floor(saleAmountBios × ZONE_TAX_BPS[parcel.zoneId] / 10000).
 * Untaxed (civic) zones with no entry in the table yield 0.
 */
export function structureRevenueDue(parcel: Parcel, saleAmountBios: number): number {
    const bps = getZoneTaxBps(parcel.zoneId);
    if (bps === 0) return 0;
    return Math.floor((saleAmountBios * bps) / 10000);
}
