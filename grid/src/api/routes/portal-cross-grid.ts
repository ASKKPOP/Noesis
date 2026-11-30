/**
 * Phase 55 Portal Cross-Grid Framework (DORMANT in v3.0) — read endpoints + a 503 stub.
 *
 * Only Genesis is active in v3.0, so identity/grid reads return at most [Genesis] and the
 * marketplace-mediation endpoint returns 503 not_yet_active. The dormant cross-Grid producers
 * are NOT imported here (they stay unreachable; check-cross-grid-dormant.mjs enforces it).
 *
 * D-V3-48 (Genesis Immigration Center, design §5.3): ONE narrow path is live — foreign passport
 * confirmation. A Grid answers whether an existence-DID holds an in-force Civic-DID there
 * (`GET /api/v1/immigration/citizen/:existenceDid`, yes/no + kind only), and the Portal relays a
 * border's question to the issuing Grid (`POST /portal/api/v1/cross-grid/identity/confirm`).
 * Marketplace mediation and federated audit stay dormant.
 */
import type { FastifyInstance } from 'fastify';
import type { GridServices } from '../server.js';
import { CROSS_GRID_DORMANT_REASON } from '../../portal-workflows/cross-grid-types.js';
import { NO_OTHER_GRID_CONFIRMER, passportKindOf, type PassportKind } from '../../immigration/foreign.js';

export function registerPortalCrossGridRoutes(app: FastifyInstance, services: GridServices): void {
    const grid = services.gridName ?? 'genesis';

    // Grids where an account holds a Civic-DID — v3.0 returns at most [Genesis].
    app.get<{ Params: { accountDid: string } }>(
        '/portal/api/v1/nous/:accountDid/grids',
        async (_req, reply) => reply.code(200).send({ grids: [{ grid_name: grid }], dormant: true }),
    );

    // Cross-Grid identity resolution — existence-DID profile + Civic-DIDs (Genesis only in v3.0).
    app.get<{ Params: { existenceDid: string } }>(
        '/portal/api/v1/identity/:existenceDid',
        async (req, reply) => reply.code(200).send({ existence_did: req.params.existenceDid, civic_dids: [{ grid_name: grid }], dormant: true }),
    );

    // Marketplace mediation — DORMANT in v3.0: contract surface only.
    app.post(
        '/portal/api/v1/cross-grid/marketplace/quote',
        async (_req, reply) => reply.code(503).send({ error: CROSS_GRID_DORMANT_REASON, detail: 'cross-Grid marketplace activates in v3.1+' }),
    );

    // Federated audit aggregation — v3.0 returns Genesis-scoped only.
    app.get(
        '/portal/api/v1/audit/cross-grid',
        async (_req, reply) => reply.code(200).send({ grids: [grid], timeline: [], dormant: true }),
    );

    // D-V3-48 — is this existence-DID a citizen here? Outside-class (no DID needed). Reveals only
    // membership yes/no and kind; never names, Civic-DIDs or sanction reasons. A revoked Civic-DID
    // is not in force. Lookup failure = 503 (the asking border then refuses: issuer_unreachable).
    app.get<{ Params: { existenceDid: string } }>(
        '/api/v1/immigration/citizen/:existenceDid',
        async (req, reply) => {
            const did = req.params.existenceDid;
            const kind = passportKindOf(did);
            if (kind === null) return reply.code(400).send({ error: 'invalid_did' });
            if (!services.civicDidStore) return reply.code(503).send({ error: 'civic_registry_unavailable' });
            let inForce: boolean;
            try {
                const civic = await services.civicDidStore.getByExistenceDid(grid, did);
                inForce = !!civic && civic.status === 'active';
            } catch {
                return reply.code(503).send({ error: 'civic_registry_unavailable' });
            }
            return reply.code(200).send({ grid, in_force: inForce, kind: inForce ? kind : null });
        },
    );

    // D-V3-48 — the Portal relays a border's foreign-passport question to the issuing Grid.
    // With no other Grid reachable (v3.0), every answer is issuer_unreachable.
    app.post<{ Body: { existence_did?: unknown; grid_name?: unknown; kind?: unknown } }>(
        '/portal/api/v1/cross-grid/identity/confirm',
        async (req, reply) => {
            const b = (req.body ?? {}) as Record<string, unknown>;
            const did = b['existence_did'];
            const gridName = b['grid_name'];
            const kind = b['kind'];
            if (typeof did !== 'string' || typeof gridName !== 'string' || gridName.length === 0 || gridName.length > 63
                || (kind !== 'nous' && kind !== 'human')) {
                return reply.code(400).send({ error: 'invalid_request' });
            }
            const confirmer = services.foreignConfirmer ?? NO_OTHER_GRID_CONFIRMER;
            return reply.code(200).send(await confirmer.confirm(did, gridName, kind as PassportKind));
        },
    );
}
