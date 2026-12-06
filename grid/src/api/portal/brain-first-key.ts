/**
 * D-SEC-13: the first Brain key of a Nous whose Civic-DID was issued without one.
 *
 * A Civic-DID issued to an enrolled Brain key (D-V3-39) takes only that key's Brain token. One
 * issued without a key (an older filing, or before D-V3-39) used to take whoever registered first:
 * `POST /api/v1/brain/token/register` is public, the Nous's DID is public, and its signature proves
 * only that the caller holds the key it sends (D-SEC-05). Now such a Nous's first registration takes
 * only the key a tier-5 Portal administrator allowed here. The owner reads their Brain's key code in
 * the Nous app (the Brain writes it before it registers) and gives it to the administrator.
 *
 * A full key code (`x.kid`) also pins the ML-DSA-44 key: the token row starts with its thumbprint
 * pinned, no Ed25519 token opens, and only that ML-DSA key binds (P-FIRSTKEY-03), as with a Civic-DID
 * issued on the hybrid oath (D-PQC-07). A key alone (43 characters, a Brain from before D-PQC-06)
 * registers as before and is only as safe as Ed25519.
 *
 *   POST /api/v1/portal-manager/brain-tokens/allow-first-key — {brain_did, key_code, note} (tier 5)
 *
 * Every allowance is on the audit chain (portal.brain_first_key_allowed, P-FIRSTKEY-01).
 */
import { createHash } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { GridServices } from '../server.js';
import { kidOf, SUITES } from '../../crypto/suite.js';
import { parseBrainKeyCode, type BrainKeyCode } from '../civic-oath-pq.js';
import { didDerivedEd25519X } from '../routes/brain-token.js';
import { operatorScope } from '../preHandlers/operatorScope.js';
import { resolveOperator } from '../preHandlers/operatorAuth.js';
import { passOperatorLadder } from './portal-manager.js';
import { appendPortalBrainFirstKeyAllowed } from '../../audit/append-portal-brain-first-key-allowed.js';
import type { FirstKeyAllowance } from '../../db/stores/brain-token-store.js';
import { NOUS_OR_SYSTEM_DID_RE as BRAIN_DID_RE } from '../../util/id-patterns.js';

export type FirstKeyAllowVerdict =
    | { readonly kind: 'allow'; readonly allowance: FirstKeyAllowance }
    | { readonly kind: 'refuse'; readonly status: number; readonly error: string };

/**
 * P-FIRSTKEY-01, the decision itself (pure): may the administrator allow the key in `code` as this
 * Nous's first Brain key? Only a key code (a key alone, or a key and a thumbprint) whose key is not
 * computable from the DID, for a Nous with an active Civic-DID that names no Brain key and that has
 * no Brain token yet.
 */
export function decideFirstKeyAllow(i: {
    readonly code: BrainKeyCode | null;
    /** The key anyone can compute from the DID (D-PQC-01). */
    readonly derivedX: string;
    /** The Nous's Civic-DID here: its status and the Brain key it was issued to (null: none). */
    readonly civic: { readonly active: boolean; readonly enrolledX: string | null } | null;
    readonly rowExists: boolean;
}): FirstKeyAllowVerdict {
    if (!i.code) return { kind: 'refuse', status: 400, error: 'invalid_key_code' };
    if (i.code.x === i.derivedX) return { kind: 'refuse', status: 403, error: 'brain_key_derivable' };
    if (!i.civic || !i.civic.active) return { kind: 'refuse', status: 409, error: 'civic_did_not_active' };
    if (i.civic.enrolledX !== null) return { kind: 'refuse', status: 409, error: 'brain_key_enrolled' };
    if (i.rowExists) return { kind: 'refuse', status: 409, error: 'brain_already_registered' };
    return { kind: 'allow', allowance: { x: i.code.x, pqKid: i.code.pqKid } };
}

const sha256 = (s: string): string => createHash('sha256').update(s, 'utf8').digest('hex');

export function registerBrainFirstKeyRoutes(app: FastifyInstance, services: GridServices): void {
    const enabled = process.env.GRID_PORTAL_MANAGER_ENABLED === 'true';

    app.post<{ Body: { brain_did?: unknown; key_code?: unknown; note?: unknown } }>(
        '/api/v1/portal-manager/brain-tokens/allow-first-key',
        async (req, reply) => {
            if (!enabled) return reply.code(503).send({ error: 'portal_manager_disabled' });
            if (!(await passOperatorLadder(req, reply, services.operatorAllowlist ?? new Map()))) return reply;
            const store = services.brainTokenStore;
            const civicStore = services.civicDidStore;
            if (!store || !civicStore) return reply.code(503).send({ error: 'brain_token_store_unavailable' });
            const { brain_did, key_code, note } = req.body ?? {};
            if (typeof brain_did !== 'string' || !BRAIN_DID_RE.test(brain_did)) return reply.code(400).send({ error: 'invalid_brain_did' });
            if (typeof note !== 'string' || note.trim().length === 0 || note.length > 500) return reply.code(400).send({ error: 'invalid_note' });
            // The ladder passed, so the session DID is an allowlisted tier-5 operator.
            const operatorDid = await operatorScope(req, reply);
            const grant = operatorDid ? resolveOperator(operatorDid, services.operatorAllowlist ?? new Map()) : undefined;
            if (!grant) return reply.code(403).send({ error: 'not_operator' });

            const civic = await civicStore.getByExistenceDid(services.gridName, brain_did);
            const enrolledX = (civic?.existencePublicKeyJwk as { x?: unknown } | null | undefined)?.x;
            const verdict = decideFirstKeyAllow({
                code: parseBrainKeyCode(key_code),
                derivedX: didDerivedEd25519X(brain_did),
                civic: civic ? { active: civic.status === 'active', enrolledX: typeof enrolledX === 'string' ? enrolledX : null } : null,
                rowExists: (await store.getByDid(brain_did)) !== null,
            });
            if (verdict.kind === 'refuse') return reply.code(verdict.status).send({ error: verdict.error });
            await store.allowFirstKey(brain_did, verdict.allowance);
            const keyKid = await kidOf({ kty: SUITES.ed25519.kty, crv: SUITES.ed25519.crv, x: verdict.allowance.x });
            appendPortalBrainFirstKeyAllowed(services.audit, {
                brain_did_hash: sha256(brain_did),
                key_kid: keyKid,
                operator_id: grant.operatorId,
                pq_kid: verdict.allowance.pqKid,
                reason_hash: sha256(note),
                tick: services.clock?.state?.tick ?? 0,
            });
            req.log.info({ event: 'brain_token.first_key_allowed', brain_did, key_kid: keyKid, pq_kid: verdict.allowance.pqKid, operator: grant.operatorId });
            return reply.code(200).send({ ok: true, brain_did, key_kid: keyKid, pq_kid: verdict.allowance.pqKid });
        },
    );
}
