/**
 * D-SITE-03 — the Grid Manager oversight API: read-only views of every Grid domain for the system
 * users of system.noesiis.com. GET only; nothing here changes state (D-V3-36: the Grid Manager runs
 * the service and has no governance power).
 *
 *   GET /api/v1/grid-manager/overview        the Grid's clock and the counts of each domain
 *   GET /api/v1/grid-manager/nous            Nous records          GET /api/v1/grid-manager/nous/:did
 *   GET /api/v1/grid-manager/humans          people               GET /api/v1/grid-manager/laws
 *   GET /api/v1/grid-manager/proposals       open proposals       GET /api/v1/grid-manager/bills
 *   GET /api/v1/grid-manager/economy         treasury, dues, trades
 *   GET /api/v1/grid-manager/justice         officers, court cases, exiles
 *   GET /api/v1/grid-manager/works           notices, contracts, built jobs, Work cards
 *   GET /api/v1/grid-manager/registry        civic and business DIDs
 *   GET /api/v1/grid-manager/immigration     passes, refusals     GET /api/v1/grid-manager/brain-keys
 *   GET /api/v1/grid-manager/regions         regions              GET /api/v1/grid-manager/audit
 *
 * Every route is `operator_only` in ROUTE_DID_POLICY: the policy hook resolves the caller's grant from
 * the Portal session (never a header) and refuses no session (401) and a non-operator (403). The
 * border exempts the /api/v1/grid-manager/ prefix. The handler checks the grant once more, so a route
 * that lost its policy line still answers nobody else (P-OVERSIGHT-04).
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { GenesisDuty } from '../routes/genesis-duty.js';
import type { GridServices } from '../server.js';
import type { DIDContext } from '../preHandlers/types.js';
import { parseOversightQuery, type OversightQuery } from './oversight-query.js';
import {
    readAudit, readBills, readBrainKeys, readEconomy, readHumans, readImmigration, readJustice, readLaws,
    readHumanDetail, readNous, readNousDetail, readOverview, readProposals, readRegions, readRegistry, readWorks, type ReadCtx,
} from './oversight-sources.js';

/** P-OVERSIGHT-04: a system user is a caller the operator gate resolved to a grant of tier 1..5. */
export function isSystemUser(ctx: DIDContext | null | undefined): boolean {
    const tier = ctx?.operatorTier;
    return typeof ctx?.operatorId === 'string' && typeof tier === 'number' && Number.isInteger(tier) && tier >= 1 && tier <= 5;
}

/** The filters a route reads beyond limit/offset. A filter it does not read is refused, not ignored. */
type Filter = 'q' | 'type' | 'actor' | 'time';

function refusedFilter(query: OversightQuery, accepts: ReadonlySet<Filter>): Filter | null {
    if (query.q !== null && !accepts.has('q')) return 'q';
    if (query.type !== null && !accepts.has('type')) return 'type';
    if (query.actor !== null && !accepts.has('actor')) return 'actor';
    if ((query.fromMs !== null || query.toMs !== null) && !accepts.has('time')) return 'time';
    return null;
}

const NONE: ReadonlySet<Filter> = new Set();
const TEXT: ReadonlySet<Filter> = new Set(['q']);
const AUDIT: ReadonlySet<Filter> = new Set(['type', 'actor', 'time']);

export interface OversightOptions {
    /** When this Grid process started (epoch ms), for uptime. */
    readonly startedAtMs: number;
    readonly now?: () => number;
    readonly duty?: GenesisDuty;
}

export function registerGridManagerOversightRoutes(app: FastifyInstance, services: GridServices, opts: OversightOptions): void {
    const now = opts.now ?? Date.now;

    const answer = (accepts: ReadonlySet<Filter>, read: (ctx: ReadCtx) => Promise<object>) =>
        async (req: FastifyRequest, reply: FastifyReply) => {
            if (!isSystemUser(req.didContext)) return reply.code(403).send({ error: 'system_user_required' });
            const parsed = parseOversightQuery(req.query);
            if (!parsed.ok) return reply.code(400).send({ error: parsed.error });
            const refused = refusedFilter(parsed.query, accepts);
            if (refused) return reply.code(400).send({ error: `unsupported_filter_${refused}` });
            const body = await read({ services, query: parsed.query, operatorTier: req.didContext?.operatorTier });
            return reply.code(200).send({ ...body, as_of_ms: now() });
        };

    app.get('/api/v1/grid-manager/overview', answer(NONE, async () => {
        const overview = await readOverview(services, opts.startedAtMs, now());
        if (services.gridName.toLowerCase() !== 'genesis' || !opts.duty) return overview;
        return { ...overview, genesis_duty: await opts.duty.overview() };
    }));
    app.get('/api/v1/grid-manager/nous', answer(TEXT, readNous));
    app.get<{ Params: { did: string } }>('/api/v1/grid-manager/nous/:did', async (req, reply) => {
        if (!isSystemUser(req.didContext)) return reply.code(403).send({ error: 'system_user_required' });
        const detail = await readNousDetail(services, req.params.did, req.didContext?.operatorTier);
        if (!detail) return reply.code(404).send({ error: 'nous_not_found' });
        return reply.code(200).send({ ...detail, as_of_ms: now() });
    });
    app.get('/api/v1/grid-manager/humans', answer(TEXT, readHumans));
    // audit C3/C4 (P-PERSON-01): one person, for the admin site's person page; no email; wallet redacted for < H5 (D-SEC-12 / P-OVERSIGHT-05).
    app.get<{ Params: { did: string } }>('/api/v1/grid-manager/humans/:did', async (req, reply) => {
        if (!isSystemUser(req.didContext)) return reply.code(403).send({ error: 'system_user_required' });
        const detail = await readHumanDetail(services, req.params.did, req.didContext?.operatorTier);
        if (!detail) return reply.code(404).send({ error: 'person_not_found' });
        return reply.code(200).send({ ...detail, as_of_ms: now() });
    });
    app.get('/api/v1/grid-manager/laws', answer(TEXT, readLaws));
    app.get('/api/v1/grid-manager/proposals', answer(TEXT, readProposals));
    app.get('/api/v1/grid-manager/bills', answer(TEXT, readBills));
    app.get('/api/v1/grid-manager/economy', answer(NONE, async (ctx) => {
        const economy = await readEconomy(ctx);
        return economy ? { economy } : { economy: null, available: false };
    }));
    app.get('/api/v1/grid-manager/justice', answer(TEXT, readJustice));
    app.get('/api/v1/grid-manager/works', answer(TEXT, readWorks));
    app.get('/api/v1/grid-manager/registry', answer(TEXT, readRegistry));
    app.get('/api/v1/grid-manager/immigration', answer(TEXT, (ctx) => readImmigration(ctx, now())));
    app.get('/api/v1/grid-manager/brain-keys', answer(TEXT, readBrainKeys));
    app.get('/api/v1/grid-manager/regions', answer(TEXT, readRegions));
    app.get('/api/v1/grid-manager/audit', answer(AUDIT, readAudit));
}
