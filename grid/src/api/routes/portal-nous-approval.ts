/**
 * Phase 54 Portal Nous Approval Workflow (NOUS track) — routes.
 *
 *   POST /portal/api/v1/nous/request              — a Nous registration enters the pipeline
 *   POST /portal/api/v1/nous/:requestId/prescreen — Portal pre-screen (forward to Polis / reject)
 *   POST /api/v1/gov/charter/review/:requestId    — target-Grid Polis charter decision
 *
 * Every Nous registration is Portal-gated (D-V3-33).
 */
import { ownCeremony } from '../../typeb/configured-finalization.js';
import { parseBrainKeyCode } from '../civic-oath-pq.js';
import type { FastifyInstance } from 'fastify';
import type { GridServices } from '../server.js';
import { NousRegistrationConflictError, NousRegistrationStore } from '../../portal-workflows/nous-registration-store.js';
import { NOUS_REJECT_REASONS, type NousRejectReason } from '../../portal-workflows/nous-registration-types.js';
import { NOESIS_OR_CIVIC_DID_RE as DID_RE } from '../../util/id-patterns.js';
import { notify } from '../../operator-services/notifications.js';

const FOUNDING_NOUS_RE = /^did:noesis:(sophia|hermes|themis)$/i;

export function registerPortalNousApprovalRoutes(app: FastifyInstance, services: GridServices): void {
    const grid = services.gridName ?? 'genesis';
    const tick = (): number => (services.currentTick ? services.currentTick() : 0);

    app.post<{ Body: { type?: unknown; nous_did?: unknown; operator_did?: unknown; ceremony_ref?: unknown; target_grid_id?: unknown; civic_oath_signature?: unknown; brain_public_key_x?: unknown } }>(
        '/portal/api/v1/nous/request',
        async (req, reply) => {
            const verifiedDid = req.didContext?.operatorDid ?? req.didContext?.did;
            if (!verifiedDid) return reply.code(401).send({ error: 'civic_did_required' });
            const pool = services.pool; const audit = services.audit;
            if (!pool || !audit) return reply.code(503).send({ error: 'portal_unavailable' });
            const type = req.body?.type;
            if (type !== 'A' && type !== 'B') return reply.code(400).send({ error: 'invalid_type' });
            const nousDid = typeof req.body?.nous_did === 'string' ? req.body.nous_did.trim() : '';
            if (!DID_RE.test(nousDid)) return reply.code(400).send({ error: 'invalid_nous_did' });
            if (FOUNDING_NOUS_RE.test(nousDid)) return reply.code(403).send({ error: 'founding_nous_forbidden' });
            // Type A binds registrant strictly to the verified session identity (P-NOUSREQ-AUTH-01);
            // Type B needs ceremony_ref. Plus a civic oath signature.
            let registrant: string;
            if (type === 'A') {
                const claimedOperator = typeof req.body?.operator_did === 'string' ? req.body.operator_did.trim() : '';
                if (!claimedOperator) return reply.code(400).send({ error: 'missing_operator_did' });
                if (claimedOperator !== verifiedDid) return reply.code(403).send({ error: 'operator_did_mismatch' });
                registrant = verifiedDid;
            } else {
                const ceremonyRef = typeof req.body?.ceremony_ref === 'string' ? req.body.ceremony_ref.trim() : '';
                if (!ceremonyRef) return reply.code(400).send({ error: 'missing_ceremony_ref' });
                registrant = ceremonyRef;
            }
            if (typeof req.body?.civic_oath_signature !== 'string' || req.body.civic_oath_signature.length === 0) return reply.code(400).send({ error: 'missing_oath' });
            if (type === 'A' && services.nousSponsorStore) {
                const owned = await services.nousSponsorStore.owns(grid, registrant, nousDid);
                if (!owned) return reply.code(403).send({ error: 'not_owner' });
            }
            const targetGrid = typeof req.body?.target_grid_id === 'string' && req.body.target_grid_id.trim() ? req.body.target_grid_id.trim() : grid;
            const store=new NousRegistrationStore(pool,audit);
            let brainKeyX:string|undefined,brainPqKid:string|null|undefined;
            if(type==='B'){
                if(targetGrid!==grid||req.didContext?.tier!=='civic_member')return reply.code(403).send({error:'sponsor_required'});
                const ceremony=await ownCeremony(pool,grid,verifiedDid,registrant),key=parseBrainKeyCode(req.body?.brain_public_key_x);
                if(!ceremony||ceremony.type_b_did!==nousDid||!key)return reply.code(403).send({error:'invalid_sponsorship'});
                brainKeyX=key.x;brainPqKid=key.pqKid;
                if(await store.liveForNous(grid,nousDid))return reply.code(409).send({error:'registration_exists'});
            }
            let r:{requestId:string};try{r=await store.request({type,registrantDid:registrant,nousDid,targetGrid,tick:tick(),brainKeyX,brainPqKid,...(type==='B'?{typeBSponsor:verifiedDid}:{})});}
            catch(err){if(err instanceof NousRegistrationConflictError)return reply.code(409).send({error:'registration_exists_or_sponsorship_changed'});throw err;}
            void notify(services, 'nous_registration.filed', { request_id: r.requestId, nous_type: type, nous_did: nousDid });
            return reply.code(201).send({ status: 'requested', request_id: r.requestId });
        },
    );

    app.post<{ Params: { requestId: string }; Body: { pass?: unknown; reason?: unknown } }>(
        '/portal/api/v1/nous/:requestId/prescreen',
        async (req, reply) => {
            if (req.didContext?.tier !== 'government') return reply.code(403).send({ error: 'portal_reviewer_only' });
            const pool = services.pool; const audit = services.audit;
            if (!pool || !audit) return reply.code(503).send({ error: 'portal_unavailable' });
            const pass = req.body?.pass === true;
            const reason = NOUS_REJECT_REASONS.includes(req.body?.reason as NousRejectReason) ? (req.body?.reason as NousRejectReason) : undefined;
            try {
                const r = await new NousRegistrationStore(pool, audit).preScreen({ requestId: req.params.requestId, targetGrid: grid, pass, reason, tick: tick() });
                if (!r.ok) return reply.code(r.reason === 'not_found' ? 404 : 409).send({ error: r.reason });
                return reply.code(201).send({ status: r.forwarded ? 'polis_pending' : 'rejected' });
            } catch (err) {
                if (err instanceof NousRegistrationConflictError) return reply.code(409).send({ error: 'bad_state' });
                throw err;
            }
        },
    );

    app.post<{ Params: { requestId: string }; Body: { decision?: unknown; reason?: unknown } }>(
        '/api/v1/gov/charter/review/:requestId',
        async (req, reply) => {
            if (req.didContext?.tier !== 'government') return reply.code(403).send({ error: 'government_required' });
            const pool = services.pool; const audit = services.audit;
            if (!pool || !audit) return reply.code(503).send({ error: 'portal_unavailable' });
            const decision = req.body?.decision;
            if (decision !== 'approve' && decision !== 'reject') return reply.code(400).send({ error: 'invalid_decision' });
            const reason = NOUS_REJECT_REASONS.includes(req.body?.reason as NousRejectReason) ? (req.body?.reason as NousRejectReason) : undefined;
            try {
                const r = await new NousRegistrationStore(pool, audit).polisReview({ requestId: req.params.requestId, targetGrid: grid, decision, reason, tick: tick() });
                if (!r.ok) return reply.code(r.reason === 'not_found' ? 404 : 409).send({ error: r.reason });
                return reply.code(201).send({ status: decision === 'approve' ? 'approved' : 'rejected', residence_id: r.residenceId });
            } catch (err) {
                if (err instanceof NousRegistrationConflictError) return reply.code(409).send({ error: 'bad_state' });
                throw err;
            }
        },
    );
}
