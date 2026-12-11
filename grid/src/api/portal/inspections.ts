/**
 * D-MONEY-12 (operator 2026-12-01): the inspector of IMPORTANT build jobs is the Portal
 * administrator — a tier-5 operator (GRID_OPERATOR_DIDS) signed in to the Portal. "Portal holds the
 * key": the administrator decides here, the Portal signs the verdict with its own server-held key
 * (civic/portal-inspector-key.ts) and applies it through the same checked path as the crew's
 * (pay the working time, debts first; fire on a fail; build the hall on a pass). The contract keeps
 * who decided (`portal:<operator id>`) and the signatures; anyone can check them against the
 * published public keys. D-PQC-03: every Portal verdict is hybrid (the v2 text signed with Ed25519
 * and ML-DSA-65, both required).
 *
 *   GET  /api/v1/portal-manager/inspections               — important jobs waiting (tier 5)
 *   POST /api/v1/portal-manager/inspections/:contractId   — {verdict: pass|fail, note} (tier 5; the note may be empty on a pass, P-INSPNOTE-01)
 *   GET  /api/v1/portal/inspector-key                     — the Portal's public inspector key (public)
 *
 * The Portal Manager flag (GRID_PORTAL_MANAGER_ENABLED) gates the two manager routes like the rest
 * of the console. P-DEBTWORK-11.
 */
import { SUITES, suiteOfKeyObject } from '../../crypto/suite.js';
import type { FastifyInstance } from 'fastify';
import type { GridServices } from '../server.js';
import { ProcurementStore } from '../../economy/procurement-store.js';
import { inspectionMessage, checkInspection, type InspectionClaim } from '../../civic/crew-inspector.js';
import { portalInspector, type PortalInspector } from '../../civic/portal-inspector-key.js';
import { applyVerdict } from '../routes/procurement.js';
import { operatorScope } from '../preHandlers/operatorScope.js';
import { resolveOperator } from '../preHandlers/operatorAuth.js';
import { passOperatorLadder } from './portal-manager.js';
import { portalVerdictNoteOk } from '../../civic/inspection-note.js';

const nameOf = (key: import('node:crypto').KeyObject): string => {
    const suite = SUITES[suiteOfKeyObject(key)!];
    return suite.crv ?? suite.alg;
};

const keyOf = (services: GridServices): Promise<PortalInspector> =>
    services.portalInspector ? Promise.resolve(services.portalInspector) : portalInspector();

export function registerPortalInspectionRoutes(app: FastifyInstance, services: GridServices): void {
    app.get('/api/v1/portal/inspector-key', async (_req, reply) => {
        const k = await keyOf(services).catch(() => null);
        if (!k) return reply.code(503).send({ error: 'portal_inspector_unavailable' });
        return reply.send({
            // `algorithm` keeps the value it had before D-PQC-03 (the curve name, "Ed25519").
            public_key: k.publicKeyB64, algorithm: nameOf(k.keys.classical),
            public_key_pq: k.publicKeyPqB64, algorithm_pq: nameOf(k.keys.pq),
            format: 'spki-der-base64', signed_text_first_line: 'noesis-portal-inspection-v2', both_required: true,
        });
    });

    const enabled = process.env.GRID_PORTAL_MANAGER_ENABLED === 'true';

    app.get('/api/v1/portal-manager/inspections', async (req, reply) => {
        if (!enabled) return reply.code(503).send({ error: 'portal_manager_disabled' });
        if (!(await passOperatorLadder(req, reply, services.operatorAllowlist ?? new Map()))) return reply;
        if (!services.pool) return reply.code(503).send({ error: 'db_unavailable' });
        const jobs = await new ProcurementStore(services.pool, services.audit).listImportantBuilt(services.gridName ?? 'genesis');
        return reply.send({ jobs, count: jobs.length });
    });

    app.post<{ Params: { contractId: string }; Body: { verdict?: unknown; note?: unknown } }>(
        '/api/v1/portal-manager/inspections/:contractId',
        async (req, reply) => {
            if (!enabled) return reply.code(503).send({ error: 'portal_manager_disabled' });
            if (!(await passOperatorLadder(req, reply, services.operatorAllowlist ?? new Map()))) return reply;
            const { verdict, note } = req.body ?? {};
            if (verdict !== 'pass' && verdict !== 'fail') return reply.code(400).send({ error: 'invalid_verdict' });
            if (!portalVerdictNoteOk(verdict, note)) return reply.code(400).send({ error: 'invalid_note' });
            // The ladder passed, so the session DID is an allowlisted tier-5 operator.
            const operatorDid = await operatorScope(req, reply);
            const grant = operatorDid ? resolveOperator(operatorDid, services.operatorAllowlist ?? new Map()) : undefined;
            if (!grant) return reply.code(403).send({ error: 'not_operator' });
            const k = await keyOf(services).catch(() => null);
            if (!k) return reply.code(503).send({ error: 'portal_inspector_unavailable' });
            const gridName = services.gridName ?? 'genesis';
            const claim: InspectionClaim = { gridName, contractId: req.params.contractId, verdict, timestamp: Math.floor(Date.now() / 1000), note };
            const { signature, signaturePq } = k.sign(inspectionMessage(claim, 'portal', 2));
            // Checked as anyone would check it, before anything moves.
            if (!checkInspection(k.keys, claim, { signature, signaturePq }, claim.timestamp, 'portal').ok) {
                return reply.code(500).send({ error: 'portal_signature_failed' });
            }
            const out = await applyVerdict(services, {
                contractId: req.params.contractId, verdict, note, timestamp: claim.timestamp,
                inspector: 'portal', inspectorRef: `portal:${grant.operatorId}`, signature, signaturePq,
            }, req.log);
            return reply.code(out.status).send(out.body);
        },
    );
}
