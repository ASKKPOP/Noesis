/**
 * D-V3-48 Area B / Task B4 — the Immigration Center's info wall and search terminal.
 * Outside-class (open, no DID): what a traveller may read before showing a passport.
 *
 *   GET /api/v1/immigration/info          → the Grid's profile, Polis, laws in force (title and
 *                                            public description), zones, land counts, home counts,
 *                                            people counts, Nous count, visibility
 *   GET /api/v1/immigration/search?q=…    → matches over laws, zones and public Nous names
 *                                            (q is 1–80 characters, matched case-insensitively)
 *
 * Counts (P-IMMINFO-01..03):
 *   homes   parcels / owned / for_sale, as `land` but only over parcels in a home-kind zone (D-V3-40:
 *           keyed on the zone's kind, never its name; on Genesis that is the Residential zone).
 *   people  visitors_present: distinct existence-DIDs holding a live (unrevoked, unexpired) VISITOR
 *           pass of this Grid now. residents_housed: distinct Civic-DIDs of this Grid with status
 *           exactly 'active' that hold a residence assignment here (keyed by the Civic-DID or by
 *           its existence-DID). Either one that cannot be read is null (never 0 — 0 is a real
 *           figure) and its part ('visitors' / 'residents') is named in `unavailable`.
 *
 * Never: a balance, a DID, a pass id, a residence id, an owner, a name of who holds what, a law's
 * proposer or rule internals, a private text (bill bodies, wiki, messages) (P-IMMINFO-04). A Nous
 * that hid itself, is quarantined, or is not active is not named. Each part is read on its own; a
 * part that cannot be read is left empty (people: null) and named in `unavailable`, so the wall
 * still answers (P-IMMINFO-05).
 */
import type { FastifyInstance } from 'fastify';
import type { GridServices } from '../server.js';
import { ZoneRegistry } from '../../zoning/zone-registry.js';
import { ResidenceStore } from '../../zoning/residence-store.js';

export const SEARCH_MAX_Q = 80;
const SEARCH_LIMIT = 25;

export interface ImmigrationInfo {
    grid: string;
    polis: string | null;
    description: string | null;
    visibility: 'public' | 'private';
    laws: { title: string; description: string }[];
    zones: { zone_id: string; label: string; kind: string }[];
    land: { parcels: number; owned: number; built: number; for_sale: number };
    homes: { parcels: number; owned: number; for_sale: number };
    people: { visitors_present: number | null; residents_housed: number | null };
    nous_count: number;
    unavailable: string[];
}

async function part<T>(name: string, unavailable: string[], fallback: T, fn: () => T | Promise<T>): Promise<T> {
    try {
        return await fn();
    } catch {
        unavailable.push(name);
        return fallback;
    }
}

export async function buildImmigrationInfo(services: GridServices): Promise<{ info: ImmigrationInfo; publicNames: string[] }> {
    const unavailable: string[] = [];
    const record = services.gridRegistry?.get(services.gridName.toLowerCase());
    const laws = await part('laws', unavailable, [] as ImmigrationInfo['laws'], () =>
        services.logos.activeLaws().map((l) => ({ title: String(l.title), description: typeof l.description === 'string' ? l.description : '' })));
    const zones = await part('zones', unavailable, [] as ImmigrationInfo['zones'], async () => {
        if (!services.pool) throw new Error('no pool');
        const list = await new ZoneRegistry(services.pool, services.audit).listZones(services.gridName);
        return list.map((z) => ({ zone_id: z.zone_id, label: z.label, kind: z.kind }));
    });
    const land = await part('land', unavailable, { parcels: 0, owned: 0, built: 0, for_sale: 0 }, () => {
        const reg = services.parcels?.registry;
        if (!reg) throw new Error('no parcels');
        const all = reg.list();
        return {
            parcels: all.length,
            owned: all.filter((p) => p.ownerDid !== null).length,
            built: all.filter((p) => p.structure !== null).length,
            for_sale: reg.list({ available: true }).length,
        };
    });
    const homes = await part('homes', unavailable, { parcels: 0, owned: 0, for_sale: 0 }, () => {
        const reg = services.parcels?.registry;
        if (!reg) throw new Error('no parcels');
        const homeZones = new Set(reg.zonesOfKind('home'));
        const all = reg.list().filter((p) => homeZones.has(p.zoneId));
        return {
            parcels: all.length,
            owned: all.filter((p) => p.ownerDid !== null).length,
            for_sale: all.filter((p) => p.ownerDid === null).length,
        };
    });
    const visitors = await part('visitors', unavailable, null as number | null, () => {
        if (!services.immigration) throw new Error('no immigration');
        return services.immigration.passes.visitorsPresent();
    });
    const residents = await part('residents', unavailable, null as number | null, () => {
        if (!services.pool) throw new Error('no pool');
        return new ResidenceStore(services.pool, services.audit).countResidentsHoused(services.gridName);
    });
    const publicNames = await part('nous', unavailable, [] as string[], () => {
        if (!services.registry) throw new Error('no registry');
        return services.registry.active()
            .filter((r) => !r.quarantineFlag && !r.hiddenFlag)
            .map((r) => r.name)
            .filter((n): n is string => typeof n === 'string' && n.length > 0);
    });
    const nousCount = services.registry ? services.registry.count : services.space.nousCount;
    const info: ImmigrationInfo = {
        grid: services.gridName,
        polis: record?.polisName ?? null,
        description: record?.description ?? null,
        visibility: record?.visibility === 'private' ? 'private' : 'public',
        laws,
        zones,
        land,
        homes,
        people: { visitors_present: visitors, residents_housed: residents },
        nous_count: nousCount,
        unavailable,
    };
    return { info, publicNames };
}

export function registerImmigrationInfoRoutes(app: FastifyInstance, services: GridServices): void {
    app.get('/api/v1/immigration/info', async (_req, reply) => {
        return reply.code(200).send((await buildImmigrationInfo(services)).info);
    });

    app.get<{ Querystring: { q?: unknown } }>('/api/v1/immigration/search', async (req, reply) => {
        const q = req.query?.q;
        if (typeof q !== 'string' || q.trim().length === 0 || q.length > SEARCH_MAX_Q) {
            return reply.code(400).send({ error: 'invalid_query', max_length: SEARCH_MAX_Q });
        }
        const needle = q.trim().toLowerCase();
        const has = (s: string) => s.toLowerCase().includes(needle);
        const { info, publicNames } = await buildImmigrationInfo(services);
        return reply.code(200).send({
            q: q.trim(),
            laws: info.laws.filter((l) => has(l.title)).slice(0, SEARCH_LIMIT),
            zones: info.zones.filter((z) => has(z.label) || has(z.zone_id) || has(z.kind)).slice(0, SEARCH_LIMIT),
            nous: publicNames.filter(has).sort().slice(0, SEARCH_LIMIT).map((name) => ({ name })),
            unavailable: info.unavailable,
        });
    });
}
