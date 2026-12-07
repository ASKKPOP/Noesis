/**
 * D-SITE-03: the operator services behind system.noesiis.com's own pages. Every route is
 * operator_only (a Portal session whose DID is a system user; the gate sets operatorId,
 * operatorTier and operatorDid) and lives under /api/v1/operator/, which the border exempts.
 *
 *   GET  /api/v1/operator/whoami
 *   GET  /api/v1/operator/notifications?limit=&unread=        P-NOTIF-02, -03
 *   POST /api/v1/operator/notifications/:id/read              P-NOTIF-03
 *   POST /api/v1/operator/notifications/read-all              P-NOTIF-03
 *   GET  /api/v1/operator/sessions                            P-SESS-01
 *   POST /api/v1/operator/sessions/:id/revoke                 P-SESS-02 (operator.session_revoked)
 *   POST /api/v1/operator/sessions/revoke-others              P-SESS-03 (operator.session_revoked)
 *   GET  /api/v1/operator/me/preferences, PUT the same        P-SYSSET-04
 *   GET  /api/v1/operator/system-settings, PUT the same       P-SYSSET-01..03 (super user writes;
 *                                                             operator.system_settings_changed)
 *   GET  /api/v1/operator/support/tickets?status=&limit=&offset=, GET …/:id
 *   POST /api/v1/operator/support/tickets/:id/replies|close|reopen   P-SUPPORT-01, -02
 *
 * D-V3-36: these are the service's own operations (an operator's sessions, preferences, the
 * site's settings, answering a person who asked for help); none of them governs the Grid.
 */
import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { GridServices } from '../server.js';
import type { HumanAgencyTier } from '../types.js';
import { appendOperatorEvent } from '../../audit/operator-events.js';
import { resolveOperator } from '../preHandlers/operatorAuth.js';
import { COOKIE_NAME } from '../portal/auth.js';
import { listSessionsOf, revokeSessionHash, sessionIdHashOf } from '../portal/session-store.js';
import type { OperatorServices } from '../../operator-services/index.js';
import { decideRevoke, othersOf, sessionViews } from '../../operator-services/sessions.js';
import { changedKeys, parsePreferences, parseSettingsPatch } from '../../operator-services/settings.js';
import { REPLY_MAX, TICKET_LIST_MAX, TICKET_TRANSITIONS, type TicketAction, type TicketStatus } from '../../operator-services/support.js';

export const NOTIFICATION_LIST_MAX = 200;

interface Caller {
    readonly operatorId: string;
    readonly tier: number;
    readonly did: string;
    readonly superUser: boolean;
}

/** The caller the operator_only gate resolved; null (and 403 sent) if it did not. */
function callerOf(req: FastifyRequest, reply: FastifyReply, services: GridServices): Caller | null {
    const ctx = req.didContext;
    const did = ctx?.operatorDid;
    const operatorId = ctx?.operatorId;
    const tier = ctx?.operatorTier;
    if (!did || !operatorId || tier === undefined) {
        void reply.code(403).send({ error: 'not_operator' });
        return null;
    }
    const grant = resolveOperator(did, services.operatorAllowlist ?? new Map());
    return { operatorId, tier, did, superUser: grant?.source === 'env' };
}

const tierOf = (c: Caller): HumanAgencyTier => `H${Math.min(5, Math.max(1, c.tier))}` as HumanAgencyTier;

/** A query integer in [min, max]; `fallback` when absent; null when present but not one. */
function intParam(raw: unknown, fallback: number, min: number, max: number): number | null {
    if (raw === undefined || raw === '') return fallback;
    if (typeof raw !== 'string' || !/^\d{1,6}$/.test(raw)) return null;
    const n = Number(raw);
    return n >= min && n <= max ? n : null;
}

export function registerOperatorServiceRoutes(app: FastifyInstance, services: GridServices): void {
    const svc = (reply: FastifyReply): OperatorServices | null => {
        if (services.operatorServices) return services.operatorServices;
        void reply.code(503).send({ error: 'operator_services_unavailable' });
        return null;
    };
    const grid = services.gridName;

    // ── whoami ────────────────────────────────────────────────────────────────────────────────
    app.get('/api/v1/operator/whoami', async (req, reply) => {
        const c = callerOf(req, reply, services);
        if (!c) return reply;
        return reply.send({
            operator_id: c.operatorId,
            did: c.did,
            email: services.humanRegistry?.findByDid(grid, c.did)?.email ?? null,
            tier: c.tier,
            super_user: c.superUser,
        });
    });

    // ── notifications ─────────────────────────────────────────────────────────────────────────
    app.get<{ Querystring: { limit?: string; unread?: string } }>('/api/v1/operator/notifications', async (req, reply) => {
        const c = callerOf(req, reply, services);
        const s = c && svc(reply);
        if (!c || !s) return reply;
        const limit = intParam(req.query.limit, 50, 1, NOTIFICATION_LIST_MAX);
        if (limit === null) return reply.code(400).send({ error: 'invalid_limit' });
        const unread = req.query.unread;
        if (unread !== undefined && !['0', '1', 'true', 'false'].includes(unread)) return reply.code(400).send({ error: 'invalid_unread' });
        const prefs = await s.settings.getPreferences(grid, c.operatorId);
        return reply.send(await s.notifications.list(grid, c.operatorId, {
            limit, unreadOnly: unread === '1' || unread === 'true', muted: new Set(prefs.muted_kinds),
        }));
    });

    app.post<{ Params: { id: string } }>('/api/v1/operator/notifications/:id/read', async (req, reply) => {
        const c = callerOf(req, reply, services);
        const s = c && svc(reply);
        if (!c || !s) return reply;
        if (!(await s.notifications.markRead(grid, c.operatorId, req.params.id, Date.now()))) {
            return reply.code(404).send({ error: 'notification_not_found' });
        }
        return reply.send({ ok: true });
    });

    app.post('/api/v1/operator/notifications/read-all', async (req, reply) => {
        const c = callerOf(req, reply, services);
        const s = c && svc(reply);
        if (!c || !s) return reply;
        const prefs = await s.settings.getPreferences(grid, c.operatorId);
        const marked = await s.notifications.markAllRead(grid, c.operatorId, new Set(prefs.muted_kinds), Date.now());
        return reply.send({ ok: true, marked });
    });

    // ── sessions ──────────────────────────────────────────────────────────────────────────────
    const currentHash = (req: FastifyRequest): string | null =>
        sessionIdHashOf((req.cookies as Record<string, string | undefined> | undefined)?.[COOKIE_NAME]);

    app.get('/api/v1/operator/sessions', async (req, reply) => {
        const c = callerOf(req, reply, services);
        if (!c) return reply;
        return reply.send({ items: sessionViews(await listSessionsOf(c.did), currentHash(req)) });
    });

    app.post<{ Params: { id: string } }>('/api/v1/operator/sessions/:id/revoke', async (req, reply) => {
        const c = callerOf(req, reply, services);
        if (!c) return reply;
        const v = decideRevoke(await listSessionsOf(c.did), req.params.id);
        if (v.kind === 'refuse') return reply.code(v.status).send({ error: v.error });
        await revokeSessionHash(v.idHash);
        appendOperatorEvent(services.audit, 'operator.session_revoked', c.operatorId, {
            tier: tierOf(c), action: 'revoke', operator_id: c.operatorId, count: 1,
        });
        return reply.send({ ok: true });
    });

    app.post('/api/v1/operator/sessions/revoke-others', async (req, reply) => {
        const c = callerOf(req, reply, services);
        if (!c) return reply;
        const others = othersOf(await listSessionsOf(c.did), currentHash(req));
        for (const h of others) await revokeSessionHash(h);
        if (others.length > 0) {
            appendOperatorEvent(services.audit, 'operator.session_revoked', c.operatorId, {
                tier: tierOf(c), action: 'revoke_others', operator_id: c.operatorId, count: others.length,
            });
        }
        return reply.send({ ok: true, revoked: others.length });
    });

    // ── preferences ───────────────────────────────────────────────────────────────────────────
    app.get('/api/v1/operator/me/preferences', async (req, reply) => {
        const c = callerOf(req, reply, services);
        const s = c && svc(reply);
        if (!c || !s) return reply;
        return reply.send(await s.settings.getPreferences(grid, c.operatorId));
    });

    app.put('/api/v1/operator/me/preferences', async (req, reply) => {
        const c = callerOf(req, reply, services);
        const s = c && svc(reply);
        if (!c || !s) return reply;
        const v = parsePreferences(req.body);
        if (v.kind === 'refuse') return reply.code(400).send({ error: v.error });
        await s.settings.putPreferences(grid, c.operatorId, v.prefs, Date.now());
        return reply.send(await s.settings.getPreferences(grid, c.operatorId));
    });

    // ── system settings ───────────────────────────────────────────────────────────────────────
    app.get('/api/v1/operator/system-settings', async (req, reply) => {
        const c = callerOf(req, reply, services);
        const s = c && svc(reply);
        if (!c || !s) return reply;
        return reply.send(await s.settings.getSystem(grid));
    });

    app.put('/api/v1/operator/system-settings', async (req, reply) => {
        const c = callerOf(req, reply, services);
        const s = c && svc(reply);
        if (!c || !s) return reply;
        if (!c.superUser) return reply.code(403).send({ error: 'super_user_required' });
        const v = parseSettingsPatch(req.body);
        if (v.kind === 'refuse') return reply.code(400).send({ error: v.error, ...(v.key !== undefined ? { key: v.key } : {}) });
        const current = await s.settings.getSystem(grid);
        const keys = changedKeys(current.settings, v.patch);
        if (keys.length === 0) return reply.send(current);
        await s.settings.putSystem(grid, { ...current.settings, ...v.patch }, c.operatorId, Date.now());
        appendOperatorEvent(services.audit, 'operator.system_settings_changed', c.operatorId, {
            tier: tierOf(c), action: 'changed', operator_id: c.operatorId, keys,
        });
        return reply.send(await s.settings.getSystem(grid));
    });

    // ── support (the operator side) ───────────────────────────────────────────────────────────
    app.get<{ Querystring: { status?: string; limit?: string; offset?: string } }>('/api/v1/operator/support/tickets', async (req, reply) => {
        const c = callerOf(req, reply, services);
        const s = c && svc(reply);
        if (!c || !s) return reply;
        const status = req.query.status || 'all'; // absent or empty: all, as limit and offset
        if (status !== 'open' && status !== 'closed' && status !== 'all') return reply.code(400).send({ error: 'invalid_status' });
        const limit = intParam(req.query.limit, 50, 1, TICKET_LIST_MAX);
        const offset = intParam(req.query.offset, 0, 0, 1_000_000);
        if (limit === null) return reply.code(400).send({ error: 'invalid_limit' });
        if (offset === null) return reply.code(400).send({ error: 'invalid_offset' });
        return reply.send(await s.support.list({ status, limit, offset }));
    });

    app.get<{ Params: { id: string } }>('/api/v1/operator/support/tickets/:id', async (req, reply) => {
        const c = callerOf(req, reply, services);
        const s = c && svc(reply);
        if (!c || !s) return reply;
        const t = await s.support.get(req.params.id);
        if (!t) return reply.code(404).send({ error: 'ticket_not_found' });
        return reply.send(t);
    });

    /** One lifecycle step (P-SUPPORT-01/02): the table decides; only an applied step is audited. */
    const step = (action: TicketAction) => async (req: FastifyRequest<{ Params: { id: string }; Body: { body?: unknown } }>, reply: FastifyReply) => {
        const c = callerOf(req, reply, services);
        const s = c && svc(reply);
        if (!c || !s) return reply;
        let body = '';
        if (action === 'reply') {
            const raw = req.body?.body;
            body = typeof raw === 'string' ? raw.trim() : '';
            if (body.length < 1 || body.length > REPLY_MAX) return reply.code(400).send({ error: 'invalid_body' });
        }
        const t = await s.support.get(req.params.id);
        if (!t) return reply.code(404).send({ error: 'ticket_not_found' });
        const v = TICKET_TRANSITIONS[t.ticket.status][action];
        if (v.kind === 'refuse') return reply.code(v.status).send({ error: v.error });
        if (v.kind === 'same') return reply.send({ ticket: t.ticket });
        const nowMs = Date.now();
        const base = { tier: tierOf(c), operator_id: c.operatorId, ticket_id: t.ticket.id };
        if (action === 'reply') {
            const r = { id: randomUUID(), ticket_id: t.ticket.id, author: 'operator' as const, author_id: c.operatorId, body, created_at_ms: nowMs };
            // Closed between the read and the write: answered as a reply to a closed ticket.
            if (!(await s.support.addReply(r))) return reply.code(409).send({ error: 'ticket_closed' });
            appendOperatorEvent(services.audit, v.event, c.operatorId, { ...base, action: 'replied', reply_id: r.id });
            return reply.send({ reply: { id: r.id, author: r.author, author_id: r.author_id, body: r.body, created_at_ms: r.created_at_ms } });
        }
        if (await s.support.setStatus(t.ticket.id, t.ticket.status as TicketStatus, v.next, nowMs)) {
            appendOperatorEvent(services.audit, v.event, c.operatorId, { ...base, action: action === 'close' ? 'closed' : 'reopened' });
        }
        // Moved by someone else meanwhile: answered with the ticket as it is now, nothing appended.
        return reply.send({ ticket: (await s.support.get(t.ticket.id))!.ticket });
    };
    app.post('/api/v1/operator/support/tickets/:id/replies', step('reply'));
    app.post('/api/v1/operator/support/tickets/:id/close', step('close'));
    app.post('/api/v1/operator/support/tickets/:id/reopen', step('reopen'));
}
