/**
 * D-PQC-08 (post-quantum plan P2): recovery for a Brain that lost its ML-DSA-44 token key.
 *
 * Once a Brain's ML-DSA key is bound (D-PQC-06, or at issuance, D-PQC-07), its bearer tokens verify
 * only under that key and the key is never replaced by the Brain alone. A Brain whose key file is
 * lost makes a new key, prints its key code (`x.kid`) and is refused (409 pq_key_already_bound).
 * The owner gives the key code to the Portal administrator, who allows exactly that key here. The
 * Brain's next bind (POST /api/v1/brain/token/register-pq, both signatures as always) replaces
 * the bound key and uses the allowance up.
 *
 * The old key stays bound until then, so no Ed25519 token opens anything at any point (P-BRAINPQ-01
 * holds unchanged), and only the key the administrator named can come in: someone who breaks
 * Ed25519 cannot bind a key of their own (P-PQREBIND-02). The administrator's word is the trust:
 * the key code must reach them by a channel they trust (the owner, signed in).
 *
 *   POST /api/v1/portal-manager/brain-tokens/allow-pq-rebind — {brain_did, key_code, note} (tier 5)
 *
 * Every allowance is on the audit chain (portal.brain_pq_rebind_allowed, P-PQREBIND-01).
 */
import { createHash } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { GridServices } from '../server.js';
import { kidOf } from '../../crypto/suite.js';
import { parseBrainKeyCode, type BrainKeyCode } from '../civic-oath-pq.js';
import { operatorScope } from '../preHandlers/operatorScope.js';
import { resolveOperator } from '../preHandlers/operatorAuth.js';
import { passOperatorLadder } from './portal-manager.js';
import { appendPortalBrainPqRebindAllowed } from '../../audit/append-portal-brain-pq-rebind-allowed.js';
import { NOUS_OR_SYSTEM_DID_RE as BRAIN_DID_RE } from '../../util/id-patterns.js';

export type RebindAllowVerdict =
    | { readonly kind: 'allow'; readonly newKid: string }
    | { readonly kind: 'refuse'; readonly status: number; readonly error: string };

/**
 * P-PQREBIND-01, the decision itself (pure): may the administrator allow the key in `code` to
 * replace this Brain's bound key? Only a full key code (`x.kid`) of this Brain (its Ed25519 key
 * `x`), for a live Brain that has a key bound, naming a different key.
 */
export function decidePqRebindAllow(i: {
    readonly rec: {
        readonly revoked: boolean;
        readonly publicKeyJwk: Record<string, unknown>;
        readonly pqPublicKeyJwk?: Record<string, unknown> | null;
    } | null;
    readonly code: BrainKeyCode | null;
    /** The thumbprint of the bound key (null: none bound). */
    readonly boundKid: string | null;
}): RebindAllowVerdict {
    if (!i.code || i.code.pqKid === null) return { kind: 'refuse', status: 400, error: 'invalid_key_code' };
    if (!i.rec) return { kind: 'refuse', status: 404, error: 'unknown_brain_did' };
    if (i.rec.revoked) return { kind: 'refuse', status: 403, error: 'brain_revoked' };
    if (!i.rec.pqPublicKeyJwk || i.boundKid === null) return { kind: 'refuse', status: 409, error: 'no_pq_key_bound' };
    if (i.rec.publicKeyJwk['x'] !== i.code.x) return { kind: 'refuse', status: 409, error: 'key_code_not_this_brain' };
    if (i.code.pqKid === i.boundKid) return { kind: 'refuse', status: 409, error: 'same_pq_key' };
    return { kind: 'allow', newKid: i.code.pqKid };
}

const sha256 = (s: string): string => createHash('sha256').update(s, 'utf8').digest('hex');

export function registerBrainPqRebindRoutes(app: FastifyInstance, services: GridServices): void {
    const enabled = process.env.GRID_PORTAL_MANAGER_ENABLED === 'true';

    app.post<{ Body: { brain_did?: unknown; key_code?: unknown; note?: unknown } }>(
        '/api/v1/portal-manager/brain-tokens/allow-pq-rebind',
        async (req, reply) => {
            if (!enabled) return reply.code(503).send({ error: 'portal_manager_disabled' });
            if (!(await passOperatorLadder(req, reply, services.operatorAllowlist ?? new Map()))) return reply;
            const store = services.brainTokenStore;
            if (!store) return reply.code(503).send({ error: 'brain_token_store_unavailable' });
            const { brain_did, key_code, note } = req.body ?? {};
            if (typeof brain_did !== 'string' || !BRAIN_DID_RE.test(brain_did)) return reply.code(400).send({ error: 'invalid_brain_did' });
            if (typeof note !== 'string' || note.trim().length === 0 || note.length > 500) return reply.code(400).send({ error: 'invalid_note' });
            // The ladder passed, so the session DID is an allowlisted tier-5 operator.
            const operatorDid = await operatorScope(req, reply);
            const grant = operatorDid ? resolveOperator(operatorDid, services.operatorAllowlist ?? new Map()) : undefined;
            if (!grant) return reply.code(403).send({ error: 'not_operator' });

            const rec = await store.getByDid(brain_did);
            const bound = rec?.pqPublicKeyJwk ?? null;
            const boundKid = bound ? await kidOf(bound).catch(() => null) : null;
            const verdict = decidePqRebindAllow({ rec, code: parseBrainKeyCode(key_code), boundKid });
            if (verdict.kind === 'refuse') return reply.code(verdict.status).send({ error: verdict.error });
            if (!(await store.allowPqRebind(brain_did, verdict.newKid))) {
                return reply.code(409).send({ error: 'brain_changed' }); // revoked or unbound meanwhile
            }
            appendPortalBrainPqRebindAllowed(services.audit, {
                brain_did_hash: sha256(brain_did),
                new_kid: verdict.newKid,
                old_kid: boundKid!,
                operator_id: grant.operatorId,
                reason_hash: sha256(note),
                tick: services.clock?.state?.tick ?? 0,
            });
            req.log.info({ event: 'brain_token.pq_rebind_allowed', brain_did, new_kid: verdict.newKid, operator: grant.operatorId });
            return reply.code(200).send({ ok: true, brain_did, old_kid: boundKid, new_kid: verdict.newKid });
        },
    );
}
