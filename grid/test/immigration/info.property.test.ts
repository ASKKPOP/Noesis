/**
 * P-IMMINFO-01..05 — the Immigration Center's open counts (grid/src/api/routes/immigration-info.ts),
 * run on the real buildImmigrationInfo over generated pass sets, times, residence and Civic-DID
 * tables, zone sets and land. Only I/O is faked: the database answers from the generated tables.
 * Seed: FC_SEED (printed). Runs: FC_RUNS (default 1000).
 */
import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { buildImmigrationInfo } from '../../src/api/routes/immigration-info.js';
import { InMemoryPassStore, type PassRow } from '../../src/immigration/pass-store.js';
import { createPassService, generateImmigrationKey } from '../../src/immigration/pass.js';
import { ParcelRegistry } from '../../src/civic/parcel-registry.js';
import { LogosEngine } from '../../src/logos/engine.js';
import { AuditChain } from '../../src/audit/chain.js';
import { SpatialMap } from '../../src/space/map.js';
import type { GridServices } from '../../src/api/server.js';
import type { ZoneKind } from '../../src/zoning/zone-types.js';
import { infoPool, type InfoTables } from './helpers.js';

const seed = Number(process.env.FC_SEED ?? Date.now() % 2 ** 31);
console.log(`[immigration-info.property] FC_SEED=${seed}`);
const runs = Number(process.env.FC_RUNS ?? 1000);
const opts = { seed, numRuns: runs };

const GRID = 'Genesis';
const key = generateImmigrationKey();

// identifiers: distinctive enough that "absent from the JSON" is a real check
const hex = fc.stringMatching(/^[0-9a-f]{10}$/);
const existenceDid = fc.oneof(hex.map((x) => `did:noesis:human:${x}`), hex.map((x) => `did:noesis:nous:${x}`));
const civicDid = hex.map((x) => `did:civic:noesis:genesis:${x}`);
const ms = fc.integer({ min: 0, max: 2_000_000 });

const passRow = (dids: string[]) => fc.record({
    passId: fc.uuid(),
    existenceDid: fc.constantFrom(...dids),
    gridName: fc.constantFrom('genesis', 'commerce'),
    issuedAt: ms,
    expiresAt: ms,
    revokedAt: fc.option(ms, { nil: null }),
    basis: fc.constantFrom('visitor' as const, 'citizen' as const),
});
const passes = fc.uniqueArray(existenceDid, { minLength: 1, maxLength: 6 })
    .chain((dids) => fc.uniqueArray(passRow(dids), { maxLength: 30, selector: (r) => r.passId }));

// Civic-DID table (PK grid+civic_did, unique grid+existence_did) and residence assignments keyed by
// a civic DID, an existence DID, or a stray DID; statuses include hostile values.
const status = fc.constantFrom<unknown>('active', 'revoked', 'ACTIVE', null, 1, '');
const civicTables = fc.uniqueArray(fc.record({ civic: civicDid, existence: existenceDid, status, grid: fc.constantFrom(GRID, 'Commerce') }),
    { maxLength: 12, selector: (r) => r.civic })
    .filter((rows) => new Set(rows.map((r) => r.existence)).size === rows.length)
    .chain((rows) => {
        const keys = [...rows.flatMap((r) => [r.civic, r.existence]), 'did:civic:noesis:genesis:stray00000'];
        return fc.record({
            rows: fc.constant(rows),
            housed: fc.uniqueArray(fc.record({ key: fc.constantFrom(...keys), grid: fc.constantFrom(GRID, 'Commerce') }),
                { maxLength: 16, selector: (h) => `${h.grid}|${h.key}` }),
        });
    });

const zoneSet = fc.uniqueArray(fc.record({ zone_id: fc.stringMatching(/^[a-z]{3,8}$/), kind: fc.constantFrom<ZoneKind>('home', 'business', 'civic') }),
    { minLength: 1, maxLength: 5, selector: (z) => z.zone_id });
const landSpec = zoneSet.chain((zones) => fc.record({
    zones: fc.constant(zones),
    // parcels in each zone (and in a zone the Grid no longer has), each owned or not
    parcels: fc.array(fc.record({ zone: fc.constantFrom(...zones.map((z) => z.zone_id), 'gone'), owner: fc.option(existenceDid, { nil: null }) }), { maxLength: 30 }),
}));

function landRegistry(spec: { zones: { zone_id: string; kind: ZoneKind }[]; parcels: { zone: string; owner: string | null }[] }): ParcelRegistry {
    const reg = new ParcelRegistry('genesis');
    reg.setZones(spec.zones.map((z) => ({ ...z, label: z.zone_id })));
    const seq = new Map<string, number>();
    for (const p of spec.parcels) {
        const n = (seq.get(p.zone) ?? 0) + 1; seq.set(p.zone, n);
        const id = `genesis:${p.zone}:${String(n).padStart(4, '0')}`;
        reg.upsert({ id, gridId: 'genesis', zoneId: p.zone as never, ring: 3, sector: 0, level: 0, ownerDid: p.owner, priceWei: 400,
            structure: null, entryPolicy: { policy: 'open', allowlist: [] }, acquiredAtTick: null, condition: 'maintained', missedPeriods: 0 });
    }
    return reg;
}

function services(o: { rows?: PassRow[]; now?: number; tables?: InfoTables; land?: ParcelRegistry; logos?: LogosEngine; passesDown?: boolean; noPool?: boolean }): GridServices {
    const store = new InMemoryPassStore();
    for (const r of o.rows ?? []) store.rows.set(r.passId, r);
    if (o.passesDown) store.countVisitorsPresent = async () => { throw new Error('db down'); };
    const passesSvc = createPassService({ gridName: GRID, store, key, now: () => o.now ?? 0 });
    return {
        gridName: GRID, logos: o.logos ?? new LogosEngine(), audit: new AuditChain(), space: new SpatialMap(),
        immigration: { passes: passesSvc } as never,
        ...(o.land ? { parcels: { registry: o.land } as never } : {}),
        ...(o.noPool ? {} : { pool: infoPool(o.tables ?? {}) }),
    } as unknown as GridServices;
}

const toTables = (t: { rows: { civic: string; existence: string; status: unknown; grid: string }[]; housed: { key: string; grid: string }[] }): InfoTables => ({
    civic: t.rows.map((r) => ({ grid_name: r.grid, civic_did: r.civic, existence_did: r.existence, status: r.status })),
    housed: t.housed.map((h) => ({ grid_name: h.grid, civic_did: h.key })),
});

describe('immigration info — open counts', () => {
    it('P-IMMINFO-01: visitors_present = distinct DIDs with a live visitor pass of this Grid at now', async () => {
        await fc.assert(fc.asyncProperty(passes, ms, async (rows, now) => {
            const { info } = await buildImmigrationInfo(services({ rows, now }));
            const expected = new Set(rows
                .filter((r) => r.gridName === 'genesis' && r.basis === 'visitor' && r.revokedAt === null && now < r.expiresAt)
                .map((r) => r.existenceDid)).size;
            expect(info.people.visitors_present).toBe(expected);
            expect(info.unavailable).not.toContain('visitors');
        }), opts);
    });

    it('P-IMMINFO-02: residents_housed = distinct active Civic-DIDs of this Grid holding a residence here', async () => {
        await fc.assert(fc.asyncProperty(civicTables, async (t) => {
            const { info } = await buildImmigrationInfo(services({ tables: toTables(t) }));
            const housedHere = new Set(t.housed.filter((h) => h.grid === GRID).map((h) => h.key));
            const expected = t.rows.filter((r) => r.grid === GRID && r.status === 'active'
                && (housedHere.has(r.civic) || housedHere.has(r.existence))).length;
            expect(info.people.residents_housed).toBe(expected);
            expect(info.unavailable).not.toContain('residents');
        }), opts);
    });

    it('P-IMMINFO-03: homes = land counts over home-kind zones only, never more than land', async () => {
        await fc.assert(fc.asyncProperty(landSpec, async (spec) => {
            const { info } = await buildImmigrationInfo(services({ land: landRegistry(spec) }));
            const homeZones = new Set(spec.zones.filter((z) => z.kind === 'home').map((z) => z.zone_id));
            const homes = spec.parcels.filter((p) => homeZones.has(p.zone));
            expect(info.homes).toEqual({
                parcels: homes.length,
                owned: homes.filter((p) => p.owner !== null).length,
                for_sale: homes.filter((p) => p.owner === null).length,
            });
            expect(info.homes.parcels).toBeLessThanOrEqual(info.land.parcels);
            expect(info.homes.owned).toBeLessThanOrEqual(info.land.owned);
            expect(info.homes.for_sale).toBeLessThanOrEqual(info.land.for_sale);
        }), opts);
    });

    it('P-IMMINFO-04: the wall never carries a DID, pass id, residence key, owner, law id, proposer or rule', async () => {
        const law = fc.record({ id: hex.map((x) => `law-${x}`), title: fc.stringMatching(/^[A-Za-z ]{0,20}$/), description: fc.option(fc.stringMatching(/^[A-Za-z .]{0,40}$/), { nil: undefined }), proposedBy: existenceDid });
        await fc.assert(fc.asyncProperty(passes, ms, civicTables, landSpec, fc.array(law, { maxLength: 4 }), async (rows, now, t, spec, laws) => {
            const logos = new LogosEngine();
            for (const l of laws) {
                logos.addLaw({ ...l, severity: 'minor', status: 'active', ruleLogic: { condition: { type: 'rulecond' }, action: 'warn', sanction_on_violation: 'sanctionsecret' } } as never);
            }
            const { info } = await buildImmigrationInfo(services({ rows, now, tables: toTables(t), land: landRegistry(spec), logos }));
            const text = JSON.stringify(info);
            const secrets = [
                ...rows.flatMap((r) => [r.passId, r.existenceDid]),
                ...t.rows.flatMap((r) => [r.civic, r.existence]), ...t.housed.map((h) => h.key),
                ...spec.parcels.flatMap((p) => (p.owner ? [p.owner] : [])),
                ...laws.flatMap((l) => [l.id, l.proposedBy]), 'rulecond', 'sanctionsecret', 'did:',
            ];
            for (const s of secrets) expect(text).not.toContain(s);
            // laws carry exactly title + description (public text), in force order
            expect(info.laws).toEqual(laws.map((l) => ({ title: l.title, description: l.description ?? '' })));
        }), { ...opts, numRuns: Math.max(1000, runs) });
    });

    it('P-IMMINFO-05: an unreadable part is empty (people: null, never 0) and named; a readable one is never named', async () => {
        const failure = fc.record({ passesDown: fc.boolean(), dbDown: fc.boolean(), noPool: fc.boolean(), noLand: fc.boolean() });
        await fc.assert(fc.asyncProperty(failure, passes, ms, civicTables, landSpec, async (f, rows, now, t, spec) => {
            const tables = { ...toTables(t), down: f.dbDown };
            const { info } = await buildImmigrationInfo(services({ rows, now, tables, passesDown: f.passesDown, noPool: f.noPool, ...(f.noLand ? {} : { land: landRegistry(spec) }) }));
            const residentsDown = f.dbDown || f.noPool;
            expect(info.people.visitors_present === null).toBe(f.passesDown);
            expect(info.unavailable.includes('visitors')).toBe(f.passesDown);
            expect(info.people.residents_housed === null).toBe(residentsDown);
            expect(info.unavailable.includes('residents')).toBe(residentsDown);
            expect(info.unavailable.includes('homes')).toBe(f.noLand);
            if (!f.passesDown) expect(Number.isInteger(info.people.visitors_present)).toBe(true);
            if (!residentsDown) expect(Number.isInteger(info.people.residents_housed)).toBe(true);
            // each part named at most once
            expect(new Set(info.unavailable).size).toBe(info.unavailable.length);
        }), opts);
    });
});
