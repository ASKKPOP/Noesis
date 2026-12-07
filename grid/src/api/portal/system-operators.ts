/**
 * D-SITE-02: the system users of system.noesiis.com, managed by a super user.
 *
 * A super user is an entry of GRID_OPERATOR_DIDS (grant source 'env'); those are fixed: no route
 * adds over or removes one. A super user adds a person by the email of their noesiis.com account
 * with a permission H1..H5 and may remove anyone they or another super user added (source 'db').
 * Added users are rows of system_operators AND entries of the one allowlist every route reads, so a
 * change takes effect on the next request.
 *
 *   GET    /api/v1/portal-manager/system-operators                — the system users (no raw DID)
 *   POST   /api/v1/portal-manager/system-operators  {email, tier, note}
 *   DELETE /api/v1/portal-manager/system-operators/:operatorId
 *
 * All three need a tier-5 Portal session (passOperatorLadder) whose grant is a super user, else 403
 * super_user_required. A refused call writes nothing. Each change appends one operator.* event
 * (P-SYSOPS-01..04).
 */
import { createHash, randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { GridServices } from '../server.js';
import { operatorScope } from '../preHandlers/operatorScope.js';
import { resolveOperator, type OperatorGrant } from '../preHandlers/operatorAuth.js';
import { passOperatorLadder } from './portal-manager.js';
import { appendOperatorEvent } from '../../audit/operator-events.js';
import { notify } from '../../operator-services/notifications.js';

const sha256 = (s: string): string => createHash('sha256').update(s, 'utf8').digest('hex');

export interface SystemOperatorView {
    readonly operator_id: string;
    readonly tier: number;
    readonly source: 'env' | 'db';
    readonly email: string | null;
    readonly did_hash: string;
    readonly added_at_ms: number | null;
    readonly added_by_operator_id: string | null;
}

export type AddVerdict =
    | { readonly kind: 'add'; readonly by: OperatorGrant; readonly did: string }
    | { readonly kind: 'refuse'; readonly status: number; readonly error: string };

/** P-SYSOPS-01/02, the decision itself (pure). `target` is the person's existing grant, if any. */
export function decideAddSystemOperator(caller: OperatorGrant | null, targetDid: string | null, target: OperatorGrant | undefined): AddVerdict {
    if (caller?.source !== 'env') return { kind: 'refuse', status: 403, error: 'super_user_required' };
    if (targetDid === null) return { kind: 'refuse', status: 404, error: 'no_account_for_email' };
    if (target?.source === 'env') return { kind: 'refuse', status: 409, error: 'super_user' };
    if (target) return { kind: 'refuse', status: 409, error: 'already_operator' };
    return { kind: 'add', by: caller, did: targetDid };
}

export type RemoveVerdict =
    | { readonly kind: 'remove'; readonly by: OperatorGrant; readonly did: string; readonly grant: OperatorGrant }
    | { readonly kind: 'refuse'; readonly status: number; readonly error: string };

/** P-SYSOPS-01/03, the decision itself (pure): find the grant by operator id; only a 'db' one goes. */
export function decideRemoveSystemOperator(
    caller: OperatorGrant | null,
    operatorId: string,
    allowlist: ReadonlyMap<string, OperatorGrant>,
): RemoveVerdict {
    if (caller?.source !== 'env') return { kind: 'refuse', status: 403, error: 'super_user_required' };
    for (const [did, grant] of allowlist) {
        if (grant.operatorId !== operatorId) continue;
        if (grant.source === 'env') return { kind: 'refuse', status: 403, error: 'super_user_fixed' };
        if (grant.source !== 'db') return { kind: 'refuse', status: 404, error: 'not_found' };
        return { kind: 'remove', by: caller, did, grant };
    }
    return { kind: 'refuse', status: 404, error: 'not_found' };
}

function isDuplicateKey(err: unknown): boolean {
    const e = err as { code?: unknown; message?: unknown } | null;
    return e?.code === 'ER_DUP_ENTRY' || (typeof e?.message === 'string' && e.message.includes('duplicate key'));
}

export function registerSystemOperatorRoutes(app: FastifyInstance, services: GridServices): void {
    const enabled = process.env.GRID_PORTAL_MANAGER_ENABLED === 'true';
    const allowlist = (): Map<string, OperatorGrant> => {
        services.operatorAllowlist ??= new Map();
        return services.operatorAllowlist;
    };
    /** The ladder (tier-5 Portal session), then the caller's grant; null after a reply was sent. */
    const callerGrant = async (
        req: import('fastify').FastifyRequest,
        reply: import('fastify').FastifyReply,
    ): Promise<OperatorGrant | null> => {
        if (!(await passOperatorLadder(req, reply, allowlist()))) return null;
        const did = await operatorScope(req, reply);
        return did ? resolveOperator(did, allowlist()) : null;
    };

    app.get('/api/v1/portal-manager/system-operators', async (req, reply) => {
        if (!enabled) return reply.code(503).send({ error: 'portal_manager_disabled' });
        const caller = await callerGrant(req, reply);
        if (reply.sent) return reply;
        if (caller?.source !== 'env') return reply.code(403).send({ error: 'super_user_required' });
        const rows = services.systemOperatorStore ? await services.systemOperatorStore.list(services.gridName) : [];
        const byDid = new Map(rows.map((r) => [r.did, r]));
        const operators: SystemOperatorView[] = [];
        for (const [did, grant] of allowlist()) {
            const row = byDid.get(did);
            const source = grant.source === 'env' ? 'env' : grant.source === 'db' ? 'db' : null;
            if (source === null) continue;
            operators.push({
                operator_id: grant.operatorId,
                tier: grant.tier,
                source,
                email: source === 'db' && row ? row.email : (services.humanRegistry?.findByDid(services.gridName, did)?.email ?? null),
                did_hash: sha256(did),
                added_at_ms: source === 'db' ? (row?.addedAtMs ?? null) : null,
                added_by_operator_id: source === 'db' ? (row?.addedByOperatorId ?? null) : null,
            });
        }
        operators.sort((a, b) =>
            (a.source === b.source ? 0 : a.source === 'env' ? -1 : 1)
            || (a.added_at_ms ?? 0) - (b.added_at_ms ?? 0)
            || a.operator_id.localeCompare(b.operator_id));
        return reply.code(200).send({ operators });
    });

    app.post<{ Body: { email?: unknown; tier?: unknown; note?: unknown } }>(
        '/api/v1/portal-manager/system-operators',
        async (req, reply) => {
            if (!enabled) return reply.code(503).send({ error: 'portal_manager_disabled' });
            const caller = await callerGrant(req, reply);
            if (reply.sent) return reply;
            if (caller?.source !== 'env') return reply.code(403).send({ error: 'super_user_required' });
            const { email, tier, note } = req.body ?? {};
            if (typeof email !== 'string' || !email.includes('@') || email.trim().length > 255) return reply.code(400).send({ error: 'invalid_email' });
            if (typeof tier !== 'number' || !Number.isInteger(tier) || tier < 1 || tier > 5) return reply.code(400).send({ error: 'invalid_tier' });
            if (typeof note !== 'string' || note.trim().length === 0 || note.length > 500) return reply.code(400).send({ error: 'invalid_note' });
            const store = services.systemOperatorStore;
            if (!store) return reply.code(503).send({ error: 'system_operator_store_unavailable' });
            if (!services.humanRegistry) return reply.code(503).send({ error: 'human_registry_unavailable' });

            const person = services.humanRegistry.findByEmail(services.gridName, email.trim().toLowerCase());
            const verdict = decideAddSystemOperator(caller, person?.did ?? null, person ? allowlist().get(person.did) : undefined);
            if (verdict.kind === 'refuse') return reply.code(verdict.status).send({ error: verdict.error });
            const { by, did } = verdict;
            const operatorId = `op:${randomUUID()}`;
            try {
                await store.add(services.gridName, {
                    did,
                    operatorId,
                    tier,
                    email: person?.email ?? email.trim().toLowerCase(),
                    addedByOperatorId: by.operatorId,
                    addedAtMs: Date.now(),
                });
            } catch (err) {
                // Two adds of one person at once: the table's key refuses the second.
                if (isDuplicateKey(err)) return reply.code(409).send({ error: 'already_operator' });
                throw err;
            }
            allowlist().set(did, { operatorId, tier, source: 'db' });
            appendOperatorEvent(services.audit, 'operator.system_operator_added', by.operatorId, {
                tier: 'H5',
                action: 'added',
                operator_id: by.operatorId,
                target_operator_id: operatorId,
                target_did_hash: sha256(did),
                granted_tier: tier,
            });
            req.log.info({ event: 'system_operator.added', operator: by.operatorId, target_operator_id: operatorId, tier });
            void notify(services, 'system_user.added', { operator_id: operatorId, tier });
            return reply.code(200).send({ ok: true, operator_id: operatorId, tier });
        },
    );

    app.delete<{ Params: { operatorId: string } }>(
        '/api/v1/portal-manager/system-operators/:operatorId',
        async (req, reply) => {
            if (!enabled) return reply.code(503).send({ error: 'portal_manager_disabled' });
            const caller = await callerGrant(req, reply);
            if (reply.sent) return reply;
            const verdict = decideRemoveSystemOperator(caller, req.params.operatorId, allowlist());
            if (verdict.kind === 'refuse') return reply.code(verdict.status).send({ error: verdict.error });
            const store = services.systemOperatorStore;
            if (!store) return reply.code(503).send({ error: 'system_operator_store_unavailable' });
            await store.removeByOperatorId(services.gridName, verdict.grant.operatorId);
            allowlist().delete(verdict.did);
            const { by } = verdict;
            appendOperatorEvent(services.audit, 'operator.system_operator_removed', by.operatorId, {
                tier: 'H5',
                action: 'removed',
                operator_id: by.operatorId,
                target_operator_id: verdict.grant.operatorId,
                target_did_hash: sha256(verdict.did),
                granted_tier: verdict.grant.tier,
            });
            req.log.info({ event: 'system_operator.removed', operator: by.operatorId, target_operator_id: verdict.grant.operatorId });
            return reply.code(200).send({ ok: true });
        },
    );
}
