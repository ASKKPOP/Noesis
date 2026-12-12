/**
 * Portal support routes — help center progress + support tickets.
 *
 * Phase 30 HELP-02: GET /api/v1/portal/human/me/progress
 * Phase 30 HELP-05: POST /api/v1/portal/support/tickets
 *                   GET  /api/v1/portal/support/tickets
 * D-SITE-03:        GET  /api/v1/portal/support/tickets/:id (one's own ticket and its answers)
 */

import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { GridServices } from '../server.js';
import { sessionHumanDid } from './check-frozen.js';
import { notify } from '../../operator-services/notifications.js';

export function registerSupportRoutes(
    app: FastifyInstance,
    services: GridServices,
): void {

    /**
     * GET /api/v1/portal/human/me/progress
     *
     * Returns onboarding progress flags for the authenticated human.
     * Used by /portal/help/guide to show step completion checkmarks.
     *
     * Response: { onboarded: boolean, hasNous: boolean, hasChatted: boolean, hasTipped: boolean }
     *
     * Auth: a verified Portal session (D-SITE-03; it read a field nothing set). Returns 401 if not signed in.
     * Allowlist: NO audit event emitted (user-service action, D-15).
     */
    app.get('/api/v1/portal/human/me/progress', async (request, reply) => {
        const humanDid = await sessionHumanDid(request);
        if (!humanDid) {
            return reply.status(401).send({ error: 'Unauthorized' });
        }
        if (!services.humanPool) {
            // Grid not fully initialised — return zeroed flags
            return reply.send({ onboarded: false, hasNous: false, hasChatted: false, hasTipped: false });
        }

        // Check onboarded: onboarding_goal IS NOT NULL
        const [humanRows] = await services.humanPool.query(
            'SELECT onboarding_goal FROM human_users WHERE did = ? LIMIT 1',
            [humanDid],
        ) as [Array<{ onboarding_goal: string | null }>, unknown];
        const onboarded = humanRows.length > 0 && humanRows[0]!.onboarding_goal !== null;

        // Check hasNous: owns at least one Nous in nous_registry
        const [nousRows] = await services.humanPool.query(
            'SELECT 1 FROM nous_registry WHERE human_owner = ? LIMIT 1',
            [humanDid],
        ) as [unknown[], unknown];
        const hasNous = nousRows.length > 0;

        // hasChatted and hasTipped: check audit_trail for human.spoke and human.transferred
        // Use the actor_did column — human DID is the actor for these events.
        // Default false if audit trail query fails or grid_name unknown.
        let hasChatted = false;
        let hasTipped = false;
        try {
            const gridName = services.gridName;
            const [spokeRows] = await services.humanPool.query(
                'SELECT 1 FROM audit_trail WHERE grid_name = ? AND actor_did = ? AND event_type = ? LIMIT 1',
                [gridName, humanDid, 'human.spoke'],
            ) as [unknown[], unknown];
            hasChatted = spokeRows.length > 0;

            const [tipRows] = await services.humanPool.query(
                'SELECT 1 FROM audit_trail WHERE grid_name = ? AND actor_did = ? AND event_type = ? LIMIT 1',
                [gridName, humanDid, 'human.transferred'],
            ) as [unknown[], unknown];
            hasTipped = tipRows.length > 0;
        } catch {
            // Audit trail check failed — non-fatal, flags stay false
        }

        return reply.send({ onboarded, hasNous, hasChatted, hasTipped });
    });

    // Ticket routes added in Phase 30 Plan 05. D-SITE-03: the person is read from their verified
    // Portal session (these routes used to read `request.session.humanDid`, which nothing sets, so
    // every call answered 401), tickets go through the shared support store, opening one raises a
    // notification for the system users, and a person can read one ticket with its answers.

    const VALID_SUBJECTS = new Set([
        'Bug Report',
        'Feature Request',
        'Account Issue',
        'Payment Issue',
        'Brain key',
        'Other',
    ]);

    /**
     * POST /api/v1/portal/support/tickets
     *
     * Creates a support ticket for the signed-in person.
     * Body: { subject: string, message: string, attachment_url?: string }
     * Returns: { id: string, status: 'open' }
     *
     * Validation:
     * - subject must be one of VALID_SUBJECTS
     * - message must be 1-1000 characters
     * - attachment_url: ignored in v1 (D-14: file upload deferred)
     *
     * No audit event emitted (D-15); the system users are notified (support.ticket_opened).
     */
    app.post('/api/v1/portal/support/tickets', async (request, reply) => {
        const humanDid = await sessionHumanDid(request);
        if (!humanDid) {
            return reply.status(401).send({ error: 'Unauthorized' });
        }
        const store = services.operatorServices?.support;
        if (!store) {
            return reply.status(503).send({ error: 'Service unavailable' });
        }

        const body = request.body as Record<string, unknown>;
        const subject = typeof body?.subject === 'string' ? body.subject.trim() : '';
        const message = typeof body?.message === 'string' ? body.message.trim() : '';

        if (!VALID_SUBJECTS.has(subject)) {
            return reply.status(400).send({
                error: `Invalid subject. Must be one of: ${[...VALID_SUBJECTS].join(', ')}`,
            });
        }
        if (message.length < 1 || message.length > 1000) {
            return reply.status(400).send({ error: 'Message must be 1-1000 characters.' });
        }

        const id = randomUUID();
        await store.create({ id, humanDid, subject, message, nowMs: Date.now() });
        void notify(services, 'support.ticket_opened', { ticket_id: id, subject });

        return reply.status(201).send({ id, status: 'open' });
    });

    /**
     * GET /api/v1/portal/support/tickets
     *
     * Returns the signed-in person's own support tickets (last 20, newest first).
     * Returns: { tickets: Array<{ id, subject, status, created_at, created_at_ms, reply_count, last_activity_ms }> }
     */
    app.get('/api/v1/portal/support/tickets', async (request, reply) => {
        const humanDid = await sessionHumanDid(request);
        if (!humanDid) {
            return reply.status(401).send({ error: 'Unauthorized' });
        }
        const store = services.operatorServices?.support;
        if (!store) {
            return reply.send({ tickets: [] });
        }
        const rows = await store.listForPerson(humanDid, 20);
        return reply.send({
            tickets: rows.map((t) => ({
                id: t.id, subject: t.subject, status: t.status, created_at: new Date(t.created_at_ms).toISOString(),
                created_at_ms: t.created_at_ms, reply_count: t.reply_count, last_activity_ms: t.last_activity_ms,
            })),
        });
    });

    /**
     * GET /api/v1/portal/support/tickets/:id (D-SITE-03, P-SUPPORT-03)
     *
     * One of the signed-in person's own tickets with its answers, oldest first. Another person's
     * ticket answers 404, as an unknown one. Which system user answered is not shown.
     */
    app.get<{ Params: { id: string } }>('/api/v1/portal/support/tickets/:id', async (request, reply) => {
        const humanDid = await sessionHumanDid(request);
        if (!humanDid) {
            return reply.status(401).send({ error: 'Unauthorized' });
        }
        const store = services.operatorServices?.support;
        if (!store) {
            return reply.status(503).send({ error: 'Service unavailable' });
        }
        const t = await store.get(request.params.id);
        if (!t || t.ticket.human_did !== humanDid) {
            return reply.status(404).send({ error: 'ticket_not_found' });
        }
        const { id, subject, message, status, created_at_ms, last_activity_ms } = t.ticket;
        return reply.send({
            ticket: { id, subject, message, status, created_at_ms, last_activity_ms },
            replies: t.replies.map((r) => ({ id: r.id, author: r.author, body: r.body, created_at_ms: r.created_at_ms })),
        });
    });
}
