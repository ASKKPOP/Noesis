/**
 * P-ZONE-01..05 — Polis Zone-Set Governance state machine (D-V3-40 / Phase 57).
 *
 * Class A, correctness-critical civic zone-law governance:
 *   - >= 1,000 stateful sequences & validation cases per property per seed
 *   - Verified across 10 seeds (Rule 0.4 / V-5)
 *
 * Exercises the REAL:
 *   - ZoneRegistry (grid/src/zoning/zone-registry.ts)
 *   - templateGridZones / ZONE_TYPES / ZONE_KINDS / CANONICAL_ZONES (grid/src/zoning/zone-types.ts)
 *   - AuditChain hash-chained zoning.* events (grid/src/audit/chain.ts)
 */
import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import type { Pool } from 'mysql2/promise';
import { ZoneRegistry, ZoneError } from '../../src/zoning/zone-registry.js';
import {
    ZONE_TYPES,
    ZONE_KINDS,
    templateGridZones,
    isZoneType,
    type ZoneKind,
} from '../../src/zoning/zone-types.js';
import { AuditChain } from '../../src/audit/chain.js';

const SEED = Number(process.env.FC_SEED ?? 20261213);
const PURE_RUNS = Number(process.env.FC_RUNS ?? 1_000);
const SEQ_RUNS = Number(process.env.FC_SEQ_RUNS ?? 1_000);

console.log(`[P-ZONE-01..05] seed=${SEED} pureRuns=${PURE_RUNS} seqRuns=${SEQ_RUNS}`);

const HEX64_RE = /^[0-9a-f]{64}$/;
const GOV_DID = 'did:gov:noesis:genesis-polis';

interface StoredZoneRow {
    grid_name: string;
    zone_id: string;
    label: string;
    zone_kind: string;
    tax_modifier_bps: number;
    allowed_activities: string;
    active: number;
    changed_tick: number;
}

/**
 * Faithful multi-Grid in-memory SQL interpreter for the four tables ZoneRegistry touches:
 *   grid_zones (PK: grid_name, zone_id)
 *   zone_config (PK: grid_name, zone_id)
 *   civic_parcels (count of owned/built parcels per grid_name, zone_id)
 *   residence_assignments (count per grid_name)
 */
function makeInMemoryZoneDb() {
    const gridZones = new Map<string, StoredZoneRow>();
    const zoneConfig = new Map<string, number>();
    const occupiedParcels = new Map<string, number>();
    const residences = new Map<string, number>();

    const key = (g: string, z: string) => `${g}::${z}`;

    const pool = {
        async query(sql: string, params: unknown[] = []): Promise<[unknown[], unknown]> {
            const s = sql.replace(/\s+/g, ' ').trim();

            if (s.includes('FROM grid_zones')) {
                const gridName = String(params[0]);
                const rows = [...gridZones.values()].filter((r) => r.grid_name === gridName);
                return [rows, {}];
            }
            if (s.startsWith('INSERT INTO grid_zones')) {
                const [grid_name, zone_id, label, zone_kind, tax_modifier_bps, allowed_activities, active, changed_tick] =
                    params as [string, string, string, string, number, string, number, number];
                gridZones.set(key(grid_name, zone_id), {
                    grid_name,
                    zone_id,
                    label,
                    zone_kind,
                    tax_modifier_bps,
                    allowed_activities,
                    active,
                    changed_tick,
                });
                return [[], {}];
            }
            if (s.includes('FROM zone_config') && s.includes('zone_id = ?')) {
                const gridName = String(params[0]);
                const zoneId = String(params[1]);
                const v = zoneConfig.get(key(gridName, zoneId));
                return [v === undefined ? [] : [{ tax_modifier_bps: v }], {}];
            }
            if (s.includes('FROM zone_config')) {
                const gridName = String(params[0]);
                const prefix = `${gridName}::`;
                const rows: { zone_id: string; tax_modifier_bps: number }[] = [];
                for (const [k, v] of zoneConfig.entries()) {
                    if (k.startsWith(prefix)) {
                        rows.push({ zone_id: k.slice(prefix.length), tax_modifier_bps: v });
                    }
                }
                return [rows, {}];
            }
            if (s.startsWith('INSERT INTO zone_config')) {
                const gridName = String(params[0]);
                const zoneId = String(params[1]);
                const bps = Number(params[2]);
                zoneConfig.set(key(gridName, zoneId), bps);
                return [[], {}];
            }
            if (s.startsWith('DELETE FROM civic_parcels')) {
                return [[], {}];
            }
            // P-ZONE-06: removeZone locks the zone's lots (FOR UPDATE); the occupied ones are held.
            if (s.includes('FROM civic_parcels') && s.includes('FOR UPDATE')) {
                const n = occupiedParcels.get(key(String(params[0]), String(params[1]))) ?? 0;
                return [Array.from({ length: n }, (_, i) => ({ parcel_id: `p${i}`, owner_civic_did: 'did:civic:noesis:o', structure_type: null })), {}];
            }
            if (s.includes('FROM civic_parcels')) {
                const gridName = String(params[0]);
                const zoneId = String(params[1]);
                return [[{ n: occupiedParcels.get(key(gridName, zoneId)) ?? 0 }], {}];
            }
            if (s.includes('FROM residence_assignments')) {
                const gridName = String(params[0]);
                return [[{ n: residences.get(gridName) ?? 0 }], {}];
            }
            throw new Error(`Unexpected SQL in ZoneRegistry property test: ${s}`);
        },
        // removeZone runs in one transaction (P-ZONE-06).
        async getConnection() {
            return { query: pool.query, beginTransaction: async () => {}, commit: async () => {}, rollback: async () => {}, release: () => {} };
        },
    } as unknown as Pool & { query: (sql: string, params?: unknown[]) => Promise<[unknown[], unknown]> };

    return {
        pool,
        setOccupied: (g: string, z: string, count: number) => occupiedParcels.set(key(g, z), count),
        getOccupied: (g: string, z: string) => occupiedParcels.get(key(g, z)) ?? 0,
        setResidences: (g: string, count: number) => residences.set(g, count),
        getResidences: (g: string) => residences.get(g) ?? 0,
    };
}

const ZONE_POOL = [
    ...ZONE_TYPES,
    'harbor',
    'terraces',
    'archive',
    'foundry',
] as const;

type ZoneAction =
    | { kind: 'add'; zoneId: string; label: string; zoneKind: ZoneKind; taxBps: number }
    | { kind: 'relabel'; zoneId: string; label: string }
    | { kind: 'remove'; zoneId: string }
    | { kind: 'amend'; zoneId: string; taxBps: number }
    | { kind: 'occupy'; zoneId: string; count: number }
    | { kind: 'set_residents'; count: number };

const zoneActionArb: fc.Arbitrary<ZoneAction> = fc.oneof(
    {
        weight: 4,
        arbitrary: fc.record({
            kind: fc.constant('add' as const),
            zoneId: fc.constantFrom(...ZONE_POOL),
            label: fc.constantFrom('Harbor District', 'Sky Terraces', 'Civic Archive', 'Old Foundry'),
            zoneKind: fc.constantFrom<ZoneKind>(...ZONE_KINDS),
            taxBps: fc.integer({ min: 0, max: 10_000 }),
        }),
    },
    {
        weight: 3,
        arbitrary: fc.record({
            kind: fc.constant('relabel' as const),
            zoneId: fc.constantFrom(...ZONE_POOL),
            label: fc.constantFrom('Bazaar', 'North Quarter', 'Commons', 'Plaza'),
        }),
    },
    {
        weight: 4,
        arbitrary: fc.record({
            kind: fc.constant('remove' as const),
            zoneId: fc.constantFrom(...ZONE_POOL),
        }),
    },
    {
        weight: 3,
        arbitrary: fc.record({
            kind: fc.constant('amend' as const),
            zoneId: fc.constantFrom(...ZONE_POOL),
            taxBps: fc.integer({ min: 0, max: 10_000 }),
        }),
    },
    {
        weight: 2,
        arbitrary: fc.record({
            kind: fc.constant('occupy' as const),
            zoneId: fc.constantFrom(...ZONE_POOL),
            count: fc.constantFrom(0, 1, 3),
        }),
    },
    {
        weight: 2,
        arbitrary: fc.record({
            kind: fc.constant('set_residents' as const),
            count: fc.constantFrom(0, 2),
        }),
    },
);

describe('P-ZONE-01..05 — Polis Zone-Set Governance (D-V3-40)', () => {
    it('P-ZONE-02: addZone rejects invalid zoneId, label, kind, activities, and taxModifierBps with zero state/audit change', async () => {
        const badCaseArb = fc.oneof(
            fc.constantFrom('Bad Id', 'A', '1bad', '', 'x'.repeat(32)).map((zoneId) => ({
                expected: 'invalid_zone_id',
                zoneId,
                label: 'Valid',
                kind: 'business' as ZoneKind,
                activities: ['trade'] as readonly string[],
                tax: 0,
            })),
            fc.constantFrom('', '   ', 'x'.repeat(64)).map((label) => ({
                expected: 'invalid_label',
                zoneId: 'harbor',
                label,
                kind: 'business' as ZoneKind,
                activities: ['trade'] as readonly string[],
                tax: 0,
            })),
            fc.constantFrom(['DROP TABLE'], ['BadAct'], Array.from({ length: 13 }, (_, i) => `act_${i}`)).map((activities) => ({
                expected: 'invalid_activities',
                zoneId: 'harbor',
                label: 'Harbor',
                kind: 'business' as ZoneKind,
                activities,
                tax: 0,
            })),
            fc.oneof(fc.integer({ min: -5000, max: -1 }), fc.integer({ min: 10_001, max: 50_000 })).map((tax) => ({
                expected: 'invalid_tax_modifier',
                zoneId: 'harbor',
                label: 'Harbor',
                kind: 'business' as ZoneKind,
                activities: ['trade'] as readonly string[],
                tax,
            })),
        );

        await fc.assert(
            fc.asyncProperty(badCaseArb, async (c) => {
                const db = makeInMemoryZoneDb();
                const audit = new AuditChain();
                const reg = new ZoneRegistry(db.pool, audit);

                let caught: unknown = null;
                try {
                    await reg.addZone({
                        gridName: 'Genesis',
                        zoneId: c.zoneId,
                        label: c.label,
                        kind: c.kind,
                        allowedActivities: c.activities,
                        taxModifierBps: c.tax,
                        changedByDid: GOV_DID,
                        tick: 1,
                    });
                } catch (err) {
                    caught = err;
                }

                expect(caught).toBeInstanceOf(ZoneError);
                expect((caught as ZoneError).code).toBe(c.expected);
                expect(audit.all().length).toBe(0);
                expect((await reg.listZones('Genesis')).length).toBe(6);
            }),
            { seed: SEED, numRuns: PURE_RUNS },
        );
    });

    it('P-ZONE-04: draining a Grid in any order always blocks removing the last remaining zone (last_zone)', async () => {
        await fc.assert(
            fc.asyncProperty(
                fc.shuffledSubarray([...ZONE_TYPES], { minLength: ZONE_TYPES.length, maxLength: ZONE_TYPES.length }),
                async (order) => {
                    const db = makeInMemoryZoneDb();
                    const audit = new AuditChain();
                    const reg = new ZoneRegistry(db.pool, audit);

                    for (let i = 0; i < order.length - 1; i++) {
                        await reg.removeZone({
                            gridName: 'Genesis',
                            zoneId: order[i],
                            changedByDid: GOV_DID,
                            tick: i + 1,
                        });
                    }

                    const lastId = order[order.length - 1];
                    const remaining = await reg.listZones('Genesis');
                    expect(remaining.length).toBe(1);
                    expect(remaining[0].zone_id).toBe(lastId);

                    const auditBefore = audit.all().length;
                    await expect(
                        reg.removeZone({
                            gridName: 'Genesis',
                            zoneId: lastId,
                            changedByDid: GOV_DID,
                            tick: order.length + 1,
                        }),
                    ).rejects.toMatchObject({ code: 'last_zone' });
                    expect(audit.all().length).toBe(auditBefore);
                    expect((await reg.listZones('Genesis')).length).toBe(1);
                },
            ),
            { seed: SEED, numRuns: PURE_RUNS },
        );
    });

    it('P-ZONE-01..05: stateful zone-set sequences preserve template isolation, kind-keyed for_sale, relabel, removal guards, and audit privacy', async () => {
        const baselineTemplate = templateGridZones();

        await fc.assert(
            fc.asyncProperty(
                fc.array(zoneActionArb, { minLength: 4, maxLength: 16 }),
                async (actions) => {
                    const db = makeInMemoryZoneDb();
                    const audit = new AuditChain();
                    const reg = new ZoneRegistry(db.pool, audit);

                    let tick = 10;
                    let expectedAuditCount = 0;
                    const seenLabels = new Set<string>();

                    for (const act of actions) {
                        tick += 1;
                        const beforeZones = await reg.listZones('Genesis');
                        const auditBefore = audit.all().length;

                        if (act.kind === 'occupy') {
                            // Only occupy an active zone (models live parcel ownership)
                            if (beforeZones.some((z) => z.zone_id === act.zoneId)) {
                                db.setOccupied('Genesis', act.zoneId, act.count);
                            }
                            continue;
                        }

                        if (act.kind === 'set_residents') {
                            // Only assign residents when at least one home zone exists
                            if (act.count === 0 || beforeZones.some((z) => z.kind === 'home')) {
                                db.setResidences('Genesis', act.count);
                            }
                            continue;
                        }

                        if (act.kind === 'add') {
                            seenLabels.add(act.label);
                            const already = beforeZones.some((z) => z.zone_id === act.zoneId);
                            if (already) {
                                await expect(
                                    reg.addZone({
                                        gridName: 'Genesis',
                                        zoneId: act.zoneId,
                                        label: act.label,
                                        kind: act.zoneKind,
                                        allowedActivities: ['trade'],
                                        taxModifierBps: act.taxBps,
                                        changedByDid: GOV_DID,
                                        tick,
                                    }),
                                ).rejects.toMatchObject({ code: 'zone_exists' });
                                expect(audit.all().length).toBe(auditBefore);
                            } else {
                                await reg.addZone({
                                    gridName: 'Genesis',
                                    zoneId: act.zoneId,
                                    label: act.label,
                                    kind: act.zoneKind,
                                    allowedActivities: ['trade'],
                                    taxModifierBps: act.taxBps,
                                    changedByDid: GOV_DID,
                                    tick,
                                });
                                expectedAuditCount += 1;
                                const added = await reg.getZone('Genesis', act.zoneId);
                                expect(added).toBeDefined();
                                expect(added?.kind).toBe(act.zoneKind);
                                expect(added?.for_sale).toBe(act.zoneKind !== 'civic');
                                expect(added?.template).toBe(isZoneType(act.zoneId));
                                expect(audit.all().length).toBe(expectedAuditCount);
                            }
                        } else if (act.kind === 'relabel') {
                            seenLabels.add(act.label);
                            const prev = beforeZones.find((z) => z.zone_id === act.zoneId);
                            if (!prev) {
                                await expect(
                                    reg.relabelZone({
                                        gridName: 'Genesis',
                                        zoneId: act.zoneId,
                                        label: act.label,
                                        changedByDid: GOV_DID,
                                        tick,
                                    }),
                                ).rejects.toMatchObject({ code: 'unknown_zone' });
                                expect(audit.all().length).toBe(auditBefore);
                            } else {
                                await reg.relabelZone({
                                    gridName: 'Genesis',
                                    zoneId: act.zoneId,
                                    label: act.label,
                                    changedByDid: GOV_DID,
                                    tick,
                                });
                                expectedAuditCount += 1;
                                const after = await reg.getZone('Genesis', act.zoneId);
                                // P-ZONE-03: relabel changes only label; kind/rules/count preserved
                                expect(after?.label).toBe(act.label.trim());
                                expect(after?.kind).toBe(prev.kind);
                                expect(after?.for_sale).toBe(prev.for_sale);
                                expect(after?.tax_modifier_bps).toBe(prev.tax_modifier_bps);
                                expect(after?.current_tax_modifier_bps).toBe(prev.current_tax_modifier_bps);
                                expect(after?.allowed_activities).toEqual(prev.allowed_activities);
                                expect((await reg.listZones('Genesis')).length).toBe(beforeZones.length);
                                expect(audit.all().length).toBe(expectedAuditCount);
                            }
                        } else if (act.kind === 'remove') {
                            const prev = beforeZones.find((z) => z.zone_id === act.zoneId);
                            const isLast = beforeZones.length <= 1;
                            const isOccupied = db.getOccupied('Genesis', act.zoneId) > 0;
                            const homeCount = beforeZones.filter((z) => z.kind === 'home').length;
                            const isLastHomeWithRes =
                                prev !== undefined && prev.kind === 'home' && homeCount <= 1 && db.getResidences('Genesis') > 0;

                            if (!prev) {
                                await expect(
                                    reg.removeZone({ gridName: 'Genesis', zoneId: act.zoneId, changedByDid: GOV_DID, tick }),
                                ).rejects.toMatchObject({ code: 'unknown_zone' });
                                expect(audit.all().length).toBe(auditBefore);
                            } else if (isLast) {
                                await expect(
                                    reg.removeZone({ gridName: 'Genesis', zoneId: act.zoneId, changedByDid: GOV_DID, tick }),
                                ).rejects.toMatchObject({ code: 'last_zone' });
                                expect(audit.all().length).toBe(auditBefore);
                            } else if (isOccupied || isLastHomeWithRes) {
                                await expect(
                                    reg.removeZone({ gridName: 'Genesis', zoneId: act.zoneId, changedByDid: GOV_DID, tick }),
                                ).rejects.toMatchObject({ code: 'zone_occupied' });
                                expect(audit.all().length).toBe(auditBefore);
                            } else {
                                await reg.removeZone({ gridName: 'Genesis', zoneId: act.zoneId, changedByDid: GOV_DID, tick });
                                expectedAuditCount += 1;
                                expect(await reg.hasZone('Genesis', act.zoneId)).toBe(false);
                                expect(audit.all().length).toBe(expectedAuditCount);
                            }
                        } else if (act.kind === 'amend') {
                            const prev = beforeZones.find((z) => z.zone_id === act.zoneId);
                            if (!prev) {
                                await expect(
                                    reg.amendZone({
                                        gridName: 'Genesis',
                                        zoneId: act.zoneId,
                                        taxModifierBps: act.taxBps,
                                        amendedByDid: GOV_DID,
                                        tick,
                                    }),
                                ).rejects.toMatchObject({ code: 'unknown_zone' });
                                expect(audit.all().length).toBe(auditBefore);
                            } else {
                                await reg.amendZone({
                                    gridName: 'Genesis',
                                    zoneId: act.zoneId,
                                    taxModifierBps: act.taxBps,
                                    amendedByDid: GOV_DID,
                                    tick,
                                });
                                expectedAuditCount += 1;
                                // P-ZONE-05: amended tax modifier reflected in both taxModifierBps and listZones
                                expect(await reg.taxModifierBps('Genesis', act.zoneId)).toBe(act.taxBps);
                                expect((await reg.getZone('Genesis', act.zoneId))?.current_tax_modifier_bps).toBe(act.taxBps);
                                expect(audit.all().length).toBe(expectedAuditCount);
                            }
                        }

                        // Step-level invariants on Genesis
                        const afterZones = await reg.listZones('Genesis');
                        // P-ZONE-04: never empty; residents always have a home zone
                        expect(afterZones.length).toBeGreaterThanOrEqual(1);
                        if (db.getResidences('Genesis') > 0) {
                            expect(afterZones.some((z) => z.kind === 'home')).toBe(true);
                        }
                        // P-ZONE-02: for_sale matches kind !== 'civic' for every active zone
                        for (const z of afterZones) {
                            expect(z.for_sale).toBe(z.kind !== 'civic');
                        }
                    }

                    // P-ZONE-01: Unmutated second Grid ("Moon") stays at exact 6-zone template
                    const moonZones = await reg.listZones('Moon');
                    expect(moonZones).toEqual(baselineTemplate);

                    // P-ZONE-05: Audit events hash actor DIDs & labels (HEX64), never leaking raw DID or label
                    const events = audit.all();
                    expect(events.length).toBe(expectedAuditCount);
                    const serialized = JSON.stringify(events);
                    expect(serialized).not.toContain(GOV_DID);
                    for (const lbl of seenLabels) {
                        expect(serialized).not.toContain(lbl);
                    }
                    for (const ev of events) {
                        const payload = ev.payload as Record<string, unknown>;
                        if (ev.eventType === 'zoning.zone_set_changed') {
                            expect(String(payload.changed_by_did_hash)).toMatch(HEX64_RE);
                            expect(String(payload.label_hash)).toMatch(HEX64_RE);
                        } else if (ev.eventType === 'zoning.zone_amended') {
                            expect(String(payload.amended_by_did_hash)).toMatch(HEX64_RE);
                        }
                    }
                },
            ),
            { seed: SEED, numRuns: SEQ_RUNS },
        );
    });
});
