/**
 * Nous registration through the Portal (D-V3-33 pipeline, NOUS track, D-V3-39).
 *
 *   POST /api/v1/portal/nous/:nousId/registration — a citizen files for a Nous they own
 *     (their filings are read back through GET /api/v1/portal/me/overview)
 *   GET  /api/v1/portal-reviewer/nous-registrations[?status=]            — reviewer queue
 *   POST /api/v1/portal-reviewer/nous-registrations/:requestId/prescreen — reviewer decision
 *
 * Stages, in order:
 *   1. FILING (Portal session). The filer must own the Nous (nous_sponsors), hold an
 *      active Civic-DID, and — for a founding Nous (sophia|hermes|themis) — be on the
 *      operator allowlist. One live registration per Nous. The filing carries the
 *      public key of the Brain that will run the Nous; issuance is bound to it.
 *      The Nous need not be in the Grid registry yet: a visitor's new Nous gets its
 *      record on its first act after issuance (P-NFILE-01, P-PLACE-01).
 *   2. PORTAL PRE-SCREEN (Tier-3 Portal Manager reviewer panel, D-V3-36). A human
 *      decision: pass or reject. This is a Portal function, not governance. A
 *      reviewer cannot decide a filing they made themselves.
 *   3. POLIS CHARTER REVIEW. On a pass the Genesis Polis charter rules are applied
 *      automatically (reviewNousRegistration) — rule evaluation, not a ballot, and
 *      never an operator acting as the Polis (D-V3-18, VOTE-05).
 *   4. REGISTRY ISSUANCE is NOT here: the Nous requests its Civic-DID with its own
 *      signed oath at POST /api/v1/registry/civic-did/request, which refuses unless
 *      stage 3 approved. No Civic-DID is issued by this module.
 *
 * Audit: every stage transition emits through NousRegistrationStore (existing
 * nous.registration_* + polis.registration_pending events) — allowlist +0.
 * Privacy: the reviewer queue returns the registrant as a SHA-256 hash.
 */
import { ownCeremony } from '../../typeb/configured-finalization.js';
import { createHash } from 'node:crypto';
import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import type { GridServices } from '../server.js';
import { COOKIE_NAME, verifySession } from '../portal/auth.js';
import { resolveOperator } from '../preHandlers/operatorAuth.js';
import { NousSponsorStore } from '../../economy/nous-sponsor-store.js';
import { NousRegistrationConflictError, NousRegistrationStore, type NousRegListRow, type NousRegStatus } from '../../portal-workflows/nous-registration-store.js';
import { NOUS_REJECT_REASONS, type NousRejectReason } from '../../portal-workflows/nous-registration-types.js';
import { reviewNousRegistration } from '../../civic-registry/nous-charter-review.js';
import { NOUS_OR_SYSTEM_DID_WITH_COLONS_RE as NOUS_DID_RE, HUMAN_DID_RE } from '../../util/id-patterns.js';
import { parseBrainKeyCode } from '../civic-oath-pq.js';
import { notify } from '../../operator-services/notifications.js';

const FOUNDING_NOUS_RE = /^did:noesis:(sophia|hermes|themis)$/i;
const VALID_STATUS: readonly NousRegStatus[] = ['requested', 'polis_pending', 'approved', 'rejected'];

const sha256Hex = (s: string): string => createHash('sha256').update(s).digest('hex');

/** Resolve the human DID from the Portal session cookie, or send 401 and return null. */
async function humanFromSession(req: FastifyRequest, reply: FastifyReply): Promise<string | null> {
    const token = (req.cookies as Record<string, string | undefined>)[COOKIE_NAME];
    if (!token) { await reply.code(401).send({ error: 'not_authenticated' }); return null; }
    try {
        const { payload } = await verifySession(token);
        const did = payload['did'];
        if (typeof did !== 'string' || !HUMAN_DID_RE.test(did)) { await reply.code(401).send({ error: 'invalid_token' }); return null; }
        return did;
    } catch { await reply.code(401).send({ error: 'invalid_token' }); return null; }
}

function publicRow(r: NousRegListRow): Record<string, unknown> {
    return { request_id: r.request_id, nous_did: r.nous_did, type: r.nous_type, status: r.status, reason_code: r.reason_code, filed_tick: r.filed_tick };
}

export function registerPortalNousRegistrationRoutes(app: FastifyInstance, services: GridServices): void {
    const grid = services.gridName ?? 'genesis';
    const tick = (): number => (services.currentTick ? services.currentTick() : services.clock?.state?.tick ?? 0);
    const allowlist = () => services.operatorAllowlist ?? new Map();

    // ── 1. Filing ─────────────────────────────────────────────────────────────
    app.post<{ Params: { nousId: string }; Body: { brain_public_key_x?: unknown } }>(
        '/api/v1/portal/nous/:nousId/registration',
        async (req, reply) => {
            const humanDid = await humanFromSession(req, reply);
            if (!humanDid) return;
            const pool = services.pool; const audit = services.audit; const civic = services.civicDidStore;
            if (!pool || !audit || !civic) return reply.code(503).send({ error: 'portal_unavailable' });

            const nousDid = req.params.nousId;
            if (!NOUS_DID_RE.test(nousDid)) return reply.code(404).send({ error: 'unknown_nous' });
            // No registry check (P-NFILE-01): a new Nous has no registry record until its first
            // act gives it one (P-PLACE-01), and that act needs the Civic-DID this filing leads to.

            // The key code of the Brain that will run this Nous: its Ed25519 public key and, after a
            // dot, its ML-DSA-44 token key's thumbprint (D-PQC-07); a Brain from before files the
            // Ed25519 key alone. Issuance is bound to them, so an approval cannot be redeemed by
            // anyone else.
            const keyCode = parseBrainKeyCode(req.body?.brain_public_key_x);
            if (!keyCode) {
                return reply.code(400).send({ error: 'invalid_brain_public_key' });
            }

            if (!(await new NousSponsorStore(pool).owns(grid, humanDid, nousDid))) {
                return reply.code(403).send({ error: 'not_owner' });
            }
            if (FOUNDING_NOUS_RE.test(nousDid) && !resolveOperator(humanDid, allowlist())) {
                return reply.code(403).send({ error: 'founding_nous_operator_only' });
            }
            const sponsorCivic = await civic.getByExistenceDid(grid, humanDid);
            if (!sponsorCivic || sponsorCivic.status !== 'active' || sponsorCivic.frozen) {
                return reply.code(403).send({ error: 'civic_did_required' });
            }
            const nousCivic = await civic.getByExistenceDid(grid, nousDid);
            if (nousCivic) return reply.code(409).send({ error: 'already_registered' });

            const store = new NousRegistrationStore(pool, audit);
            const live = await store.liveForNous(grid, nousDid);
            if (live) return reply.code(409).send({ error: 'registration_exists', status: live.status, request_id: live.request_id });

            try {
                const r = await store.request({ type: 'A', registrantDid: humanDid, nousDid, targetGrid: grid, tick: tick(), brainKeyX: keyCode.x, brainPqKid: keyCode.pqKid });
                void notify(services, 'nous_registration.filed', { request_id: r.requestId, nous_type: 'A', nous_did: nousDid });
                return reply.code(201).send({ status: 'requested', request_id: r.requestId });
            } catch (err) {
                // The request id is derived from (registrant, Nous, tick): a re-filing in the
                // same tick as a rejected one collides with that row.
                if ((err as { code?: string }).code === 'ER_DUP_ENTRY') return reply.code(409).send({ error: 'refile_next_tick' });
                throw err;
            }
        },
    );

    // ── 2 + 3. Reviewer panel (Tier-3 Portal Manager) ─────────────────────────
    // Same attack-surface flag as the Portal Manager monitoring routes.
    const reviewerEnabled = process.env.GRID_PORTAL_MANAGER_ENABLED === 'true';

    /** operator_only policy already proved an allowlisted operator; require tier 5. */
    const isReviewer = (req: FastifyRequest): boolean => (req.didContext?.operatorTier ?? 0) >= 5;

    app.get<{ Querystring: { status?: string } }>(
        '/api/v1/portal-reviewer/nous-registrations',
        async (req, reply) => {
            if (!reviewerEnabled) return reply.code(503).send({ error: 'portal_manager_disabled' });
            if (!isReviewer(req)) return reply.code(403).send({ error: 'not_operator' });
            const pool = services.pool; const audit = services.audit;
            if (!pool || !audit) return reply.code(503).send({ error: 'portal_unavailable' });
            const status = req.query.status;
            if (status !== undefined && !VALID_STATUS.includes(status as NousRegStatus)) {
                return reply.code(400).send({ error: 'invalid_status' });
            }
            const rows = await new NousRegistrationStore(pool, audit).listForReview(grid, status as NousRegStatus | undefined);
            return reply.send({
                registrations: rows.map((r) => ({
                    ...publicRow(r),
                    registrant_did_hash: sha256Hex(r.registrant_did),
                    registrant_is_operator: resolveOperator(r.registrant_did, allowlist()) !== null,
                    own_filing: r.registrant_did === req.didContext?.operatorDid,
                    founding_nous: FOUNDING_NOUS_RE.test(r.nous_did),
                })),
            });
        },
    );

    app.post<{ Params: { requestId: string }; Body: { pass?: unknown; reason?: unknown } }>(
        '/api/v1/portal-reviewer/nous-registrations/:requestId/prescreen',
        async (req, reply) => {
            if (!reviewerEnabled) return reply.code(503).send({ error: 'portal_manager_disabled' });
            if (!isReviewer(req)) return reply.code(403).send({ error: 'not_operator' });
            const pool = services.pool; const audit = services.audit; const civic = services.civicDidStore;
            if (!pool || !audit || !civic) return reply.code(503).send({ error: 'portal_unavailable' });
            if (typeof req.body?.pass !== 'boolean') return reply.code(400).send({ error: 'invalid_decision' });

            const store = new NousRegistrationStore(pool, audit);
            // Separation of duties: a reviewer never decides a filing they made themselves.
            const filing = await store.get(req.params.requestId, grid);
            if (!filing) return reply.code(404).send({ error: 'not_found' });
            if (filing.registrant_did === req.didContext?.operatorDid) {
                return reply.code(403).send({ error: 'self_review_forbidden' });
            }
            let typeBApproval:{sponsor:string;lifetime:()=>number}|undefined;
            if(filing.nous_type==='B'&&req.body.pass){
                const lifetime=services.lifetimeTick;
                if(!lifetime)return reply.code(503).send({error:'portal_unavailable'});
                const [ceremonies]=await pool.query('SELECT sponsor_did FROM type_b_registry WHERE grid_name=BINARY ? AND request_id=BINARY ?',[grid,filing.registrant_did]) as [Array<{sponsor_did:string}>,unknown];
                const sponsor=ceremonies[0]?.sponsor_did;
                const ceremony=sponsor?await ownCeremony(pool,grid,sponsor,filing.registrant_did):null;
                if(sponsor){const sponsorRecord=await civic.get(grid,sponsor);if(sponsorRecord?.existenceDid===req.didContext?.operatorDid)return reply.code(403).send({error:'self_review_forbidden'});}
                if(!ceremony||ceremony.type_b_did!==filing.nous_did||lifetime()<Number(ceremony.eligible_lifetime_tick))return reply.code(409).send({error:'sponsorship_not_eligible'});
                typeBApproval={sponsor,lifetime};
            }
            const reason: NousRejectReason = NOUS_REJECT_REASONS.includes(req.body.reason as NousRejectReason)
                ? (req.body.reason as NousRejectReason) : 'other';
            let screened: Awaited<ReturnType<NousRegistrationStore['preScreen']>>;
            try {
                screened = filing.nous_type==='B'&&filing.status==='polis_pending'&&typeBApproval?{ok:true,forwarded:true}:await store.preScreen({ requestId: req.params.requestId, targetGrid: grid, pass: req.body.pass, reason, tick: tick() });
            } catch (err) {
                if (err instanceof NousRegistrationConflictError) return reply.code(409).send({ error: 'bad_state' });
                throw err;
            }
            if (!screened.ok) return reply.code(screened.reason === 'not_found' ? 404 : 409).send({ error: screened.reason });
            if (!screened.forwarded) return reply.code(201).send({ status: 'rejected', reason_code: reason });

            // Stage 3 — the Polis charter rules, applied automatically to the forwarded filing.
            const row = await store.get(req.params.requestId, grid);
            if (!row) return reply.code(404).send({ error: 'not_found' });
            const sponsorCivic = await civic.getByExistenceDid(grid, row.registrant_did);
            const [userRows] = await pool.query(
                'SELECT frozen, banned FROM human_users WHERE did = ? LIMIT 1',
                [row.registrant_did],
            ) as [Array<{ frozen: 0 | 1; banned: 0 | 1 }>, unknown];
            const verdict = reviewNousRegistration({
                targetsThisGrid: row.target_grid === grid,
                sponsorIsActiveCitizen: typeBApproval!==undefined || sponsorCivic?.status === 'active',
                sponsorFrozen: userRows[0]?.frozen === 1,
                sponsorBanned: userRows[0]?.banned === 1,
                nousAlreadyCitizen: (await civic.getByExistenceDid(grid, row.nous_did)) !== null,
            });
            let decided: Awaited<ReturnType<NousRegistrationStore['polisReview']>>;
            try {
                decided = await store.polisReview({
                    requestId: req.params.requestId,
                    targetGrid: grid,
                    decision: verdict.approved ? 'approve' : 'reject',
                    reason: verdict.approved ? undefined : verdict.reasonCode,
                    tick: tick(),
                    ...(typeBApproval?{typeBApproval}:{}),
                });
            } catch (err) {
                if (err instanceof NousRegistrationConflictError) return reply.code(409).send({ error: 'bad_state' });
                throw err;
            }
            if (!decided.ok) return reply.code(decided.reason === 'not_found' ? 404 : 409).send({ error: decided.reason });
            return reply.code(201).send(
                verdict.approved
                    ? { status: 'approved', residence_id: decided.residenceId }
                    : { status: 'rejected', reason_code: verdict.reasonCode },
            );
        },
    );
}
