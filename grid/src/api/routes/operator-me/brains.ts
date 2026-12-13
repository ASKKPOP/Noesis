/**
 * Phase 39 — POST /api/v1/operator/me/brains
 * Claim ownership of a registered Brain-DID (D-39-01 two-step claim model).
 * Policy: portal_session_required (D-39-05).
 * Quota: DB-authoritative COUNT check (D-39-06). Atomic UPDATE WHERE IS NULL (anti-race).
 */
import type { FastifyInstance } from 'fastify';
import type { GridServices } from '../../server.js';
import { operatorScope } from '../../preHandlers/operatorScope.js';
import { claimBrainWithinQuota } from '../../../operator/data/operator-brain-store.js';
import { getQuotaLimit } from '../../../operator/data/operator-quota-store.js';
import { NOUS_OR_SYSTEM_DID_RE as BRAIN_DID_RE } from '../../../util/id-patterns.js';

export async function registerOperatorMeBrainsRoute(
    app: FastifyInstance,
    services: GridServices,
): Promise<void> {
    app.post<{ Body: Record<string, unknown> }>('/api/v1/operator/me/brains', async (req, reply) => {
        const operatorDid = await operatorScope(req, reply);
        if (!operatorDid) return; // 403 already sent

        const { pool, gridName, brainTokenStore } = services;
        if (!pool) return reply.code(503).send({ error: 'db_unavailable' });

        const body = (req.body ?? {}) as Record<string, unknown>;
        const brainDid = body['brain_did'];

        if (typeof brainDid !== 'string' || !BRAIN_DID_RE.test(brainDid)) {
            return reply.code(400).send({ error: 'invalid_request', field: 'brain_did' });
        }

        // Verify Brain is registered (Phase 38 step 1 must be complete first)
        if (brainTokenStore) {
            const rec = await brainTokenStore.getByDid(brainDid);
            if (!rec) return reply.code(404).send({ error: 'unknown_brain_did' });
        }

        // DB-authoritative transactional quota check + claim (D-39-06 / P-BRAINQUOTA-01)
        const limit = await getQuotaLimit(pool, gridName, operatorDid);
        const claim = await claimBrainWithinQuota(pool, gridName, operatorDid, brainDid, limit);
        if (!claim.ok) {
            if (claim.reason === 'quota_exceeded') {
                return reply.code(429).send({
                    error: 'quota_exceeded',
                    resource: 'brain_processes',
                    current: claim.current,
                    limit: claim.limit,
                });
            }
            if (claim.reason === 'type_b_forbidden' || claim.reason === 'not_brain_sponsor') {
                return reply.code(403).send({ error: claim.reason, brain_did: brainDid });
            }
            return reply.code(409).send({ error: 'already_claimed', brain_did: brainDid });
        }

        req.log.info({ event: 'operator_me.brain_claimed', operator_did: operatorDid, brain_did: brainDid });
        return reply.code(200).send({ ok: true, brain_did: brainDid, operator_did: operatorDid });
    });
}
