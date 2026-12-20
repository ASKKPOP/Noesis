// Phase 36 / VIS-02 — preHandler boundary; tested via grid/test/api/did-required-enforcement.test.ts and policy-coverage.test.ts

import type { FastifyRequest, FastifyReply } from 'fastify';
import type { DIDContext } from './types.js';
import type { DidStoreRef, TryDidServices } from './tryDid.js';
import { tryDid } from './tryDid.js';
import { HUMAN_DID_RE } from '../../util/id-patterns.js';

/**
 * Phase 41 SLEEP-04 frozen-DID deps — extends TryDidServices with optional
 * PresenceService for isFrozen() check.
 * Uses dynamic import type to avoid circular dependency with presence-service.ts
 * (mirrors firehose-hub.ts pattern).
 */
export interface RequireDidServices extends TryDidServices {
    presenceService?: import('../../civic-presence/presence-service.js').PresenceService;
    /** P-APPEAL-01: allow a frozen Civic-DID bearer through on the scoped /api/v1/gov/appeal routes only. */
    allowFrozen?: boolean;
}

export interface RequirePortalSessionServices extends TryDidServices {
    humanSanctionStore?: {
        getFlags(did: string): Promise<{ frozen: number; banned: number } | null>;
    };
}

/**
 * requireDid — enforce civic_did_required policy.
 *
 * Returns the DIDContext if the request carries a valid Civic-DID bearer JWT.
 * Returns null and sends 401 if the context is missing or has insufficient tier.
 * Returns null and sends 409 if the Civic-DID is frozen (Phase 41 T-41-04).
 *
 * Used by the global onRequest hook for civic_did_required (and higher) policies.
 */
export async function requireDid(
    req: FastifyRequest,
    reply: FastifyReply,
    services?: RequireDidServices,
): Promise<DIDContext | null> {
    const ctx = await tryDid(req, services);
    if (!ctx || ctx.tier !== 'civic_member') {
        reply.code(401).send({
            error: 'did_required',
            accepted_methods: ['civic_did_bearer', 'portal_session'],
        });
        return null;
    }
    // Phase 41 T-41-04: frozen Civic-DID gate — 409 before any handler runs
    // (unless allowFrozen is set for the scoped /api/v1/gov/appeal routes per P-APPEAL-01).
    if (services?.presenceService !== undefined && !services.allowFrozen) {
        const frozen = await services.presenceService.isFrozen(ctx.did);
        if (frozen) {
            await reply.code(409).send({ error: 'civic_did_frozen' });
            return null;
        }
    }
    return ctx;
}

/**
 * requirePortalSession — enforce portal_session_required policy.
 *
 * Returns the DIDContext for Human Visitor or Civic Member tiers.
 * Returns null and sends 401 only for Anonymous (null) contexts.
 *
 * Covers D-36-18 soft interaction routes: Human Visitors and Civic Members both pass.
 */
export async function requirePortalSession(
    req: FastifyRequest,
    reply: FastifyReply,
    services?: RequirePortalSessionServices,
): Promise<DIDContext | null> {
    const ctx = await tryDid(req, services);
    // D-V3-48: a visitor pass is not a Portal session (nor an operator identity, D-V3-36).
    if (!ctx || ctx.tier === 'visitor') {
        reply.code(401).send({
            error: 'portal_session_required',
            accepted_methods: ['portal_session'],
        });
        return null;
    }
    // P-BANENFORCE-02: enforce banned/frozen sanctions on portal_session_required routes.
    // Banned humans fail closed on ALL methods (403 human_banned, priority over frozen).
    // Frozen humans remain allowed on read-only GET/HEAD, and fail non-GET/HEAD writes (403 human_frozen).
    if (services?.humanSanctionStore) {
        const humanDid = ctx.operatorDid ?? ctx.did;
        if (HUMAN_DID_RE.test(humanDid)) {
            const flags = await services.humanSanctionStore.getFlags(humanDid);
            if (flags) {
                if (flags.banned === 1) {
                    await reply.code(403).send({ error: 'human_banned' });
                    return null;
                }
                if (flags.frozen === 1 && req.method !== 'GET' && req.method !== 'HEAD') {
                    await reply.code(403).send({ error: 'human_frozen' });
                    return null;
                }
            }
        }
    }
    return ctx;
}
