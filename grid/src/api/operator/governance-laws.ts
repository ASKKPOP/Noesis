/**
 * Operator governance CRUD: POST / PUT / DELETE /api/v1/operator/governance/laws.
 *
 * Phase 6 AGENCY-02 H3 actions (D-09). Each mutation emits exactly one
 * operator.law_changed audit event via appendOperatorEvent — the sanctioned
 * producer boundary from Plan 01 that enforces tier-required (D-13) and
 * payload-privacy (D-12) invariants at a single chokepoint.
 *
 * PRIVACY INVARIANT (D-11, T-6-06 closure): the audit payload is a closed
 * tuple {tier, action, operator_id, law_id, change_type}. Law body fields
 * (title, description, ruleLogic, severity, status) NEVER appear in the
 * payload literal. Any review PR that adds a new key here MUST pass the
 * governance.test.ts Test 8 structural assertion, which would fail the moment
 * an extra key appears.
 *
 * Law body text is still accessible through GET /api/v1/governance/laws/:id
 * (the existing Phase 4 read endpoint, not broadcast-scoped). Operators who
 * need to see what was changed request the law directly.
 *
 * AUTH MODEL (D-25b-NEW-1, Wave 0 header-auth migration):
 *   tier and operator_id are derived from server-trusted request headers
 *   (x-operator-tier, x-operator-id) — NOT from the request body. Body-supplied
 *   tier/operator_id fields are ignored. Non-auth body fields (law, updates) are
 *   preserved.
 *
 * ERROR LADDER (no 500s):
 *   400 — invalid_law (body law shape invalid), invalid_updates (body updates missing),
 *          invalid_operator_id (x-operator-id header missing or bad format)
 *   401 — tier_missing (x-operator-tier header absent / non-numeric)
 *   403 — tier_too_low (x-operator-tier < 3)
 *   404 — law_not_found (PUT/DELETE on unknown law id)
 *   200 — success with audit emit
 */

import type { FastifyInstance, FastifyReply } from 'fastify';
import type { GridServices } from '../server.js';
import type { Law } from '../../logos/types.js';
import { InvalidLawError, isLaw } from '../../logos/law-shape.js';
import type { ApiError } from '../types.js';
import { appendOperatorEvent } from '../../audit/operator-events.js';

interface AddBody {
    law?: unknown;
}

interface AmendBody {
    updates?: unknown;
}

function notSaved(reply: FastifyReply, e: unknown): ApiError {
    console.error('[logos] could not store the law change:', e instanceof Error ? e.message : e);
    reply.code(503);
    return { error: 'law_not_saved' };
}

export function registerGovernanceOperatorRoutes(
    app: FastifyInstance,
    services: GridServices,
): void {
    // --- POST /api/v1/operator/governance/laws (add) ---
    app.post<{ Body: AddBody }>(
        '/api/v1/operator/governance/laws',
        async (req, reply) => {
            // 1. Tier gate — server-trusted operator context (set by the operator_only gate).
            //    Body fields tier/operator_id are NOT trusted.
            const tier = req.didContext?.operatorTier ?? 0;
            if (tier < 3) {
                reply.code(403);
                return { error: 'tier_too_low' } satisfies ApiError;
            }
            const resolvedTier: 'H3' = 'H3';
            const resolvedOperatorId = req.didContext?.operatorId;
            if (!resolvedOperatorId) {
                reply.code(403);
                return { error: 'not_operator' } satisfies ApiError;
            }

            const body = req.body ?? {};
            if (!isLaw(body.law)) {
                reply.code(400);
                return { error: 'invalid_law' } satisfies ApiError;
            }
            // Stored first (D-LAW-02): a law that cannot be stored is not added.
            try {
                await services.logos.enact(body.law);
            } catch (e) {
                if (e instanceof InvalidLawError) {
                    reply.code(400);
                    return { error: 'invalid_law' } satisfies ApiError;
                }
                return notSaved(reply, e);
            }
            appendOperatorEvent(services.audit, 'operator.law_changed', resolvedOperatorId, {
                tier: resolvedTier,
                action: 'add',
                operator_id: resolvedOperatorId,
                law_id: body.law.id,
                change_type: 'added',
            });
            return { ok: true, law_id: body.law.id };
        },
    );

    // --- PUT /api/v1/operator/governance/laws/:id (amend) ---
    app.put<{ Params: { id: string }; Body: AmendBody }>(
        '/api/v1/operator/governance/laws/:id',
        async (req, reply) => {
            // 1. Tier gate — server-trusted operator context (set by the operator_only gate).
            const tier = req.didContext?.operatorTier ?? 0;
            if (tier < 3) {
                reply.code(403);
                return { error: 'tier_too_low' } satisfies ApiError;
            }
            const resolvedTier: 'H3' = 'H3';
            const resolvedOperatorId = req.didContext?.operatorId;
            if (!resolvedOperatorId) {
                reply.code(403);
                return { error: 'not_operator' } satisfies ApiError;
            }

            const body = req.body ?? {};
            const updates = body.updates;
            if (!updates || typeof updates !== 'object' || Array.isArray(updates)) {
                reply.code(400);
                return { error: 'invalid_updates' } satisfies ApiError;
            }
            let amended: Law | undefined;
            try {
                amended = await services.logos.amend(req.params.id, updates as Partial<Omit<Law, 'id'>>);
            } catch (e) {
                if (e instanceof InvalidLawError) {
                    reply.code(400);
                    return { error: 'invalid_updates' } satisfies ApiError;
                }
                return notSaved(reply, e);
            }
            if (!amended) {
                reply.code(404);
                return { error: 'law_not_found' } satisfies ApiError;
            }
            appendOperatorEvent(services.audit, 'operator.law_changed', resolvedOperatorId, {
                tier: resolvedTier,
                action: 'amend',
                operator_id: resolvedOperatorId,
                law_id: req.params.id,
                change_type: 'amended',
            });
            return { ok: true, law_id: req.params.id };
        },
    );

    // --- DELETE /api/v1/operator/governance/laws/:id (repeal) ---
    app.delete<{ Params: { id: string }; Body: never }>(
        '/api/v1/operator/governance/laws/:id',
        async (req, reply) => {
            // 1. Tier gate — server-trusted operator context (set by the operator_only gate).
            const tier = req.didContext?.operatorTier ?? 0;
            if (tier < 3) {
                reply.code(403);
                return { error: 'tier_too_low' } satisfies ApiError;
            }
            const resolvedTier: 'H3' = 'H3';
            const resolvedOperatorId = req.didContext?.operatorId;
            if (!resolvedOperatorId) {
                reply.code(403);
                return { error: 'not_operator' } satisfies ApiError;
            }

            let removed: boolean;
            try { removed = await services.logos.repeal(req.params.id); } catch (e) { return notSaved(reply, e); }
            if (!removed) {
                reply.code(404);
                return { error: 'law_not_found' } satisfies ApiError;
            }
            appendOperatorEvent(services.audit, 'operator.law_changed', resolvedOperatorId, {
                tier: resolvedTier,
                action: 'repeal',
                operator_id: resolvedOperatorId,
                law_id: req.params.id,
                change_type: 'repealed',
            });
            return { ok: true, law_id: req.params.id };
        },
    );
}
