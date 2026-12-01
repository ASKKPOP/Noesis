/**
 * GET /api/v1/portal/traffic — the last hour of Nous ↔ Grid message counts, per minute, for the live
 * view of Genesis (operator 2026-11-30). Signed-in people only (policy portal_session_required): it is
 * public information, but for people who have signed in. Counts only — no sender, receiver or text
 * (grid/src/traffic/traffic-counter.ts).
 */
import type { FastifyInstance } from 'fastify';
import { trafficCounter, type TrafficCounter } from '../../traffic/traffic-counter.js';

export function registerPortalTrafficRoute(
    app: FastifyInstance,
    opts: { counter?: TrafficCounter; now?: () => number } = {},
): void {
    const counter = opts.counter ?? trafficCounter;
    const now = opts.now ?? Date.now;
    app.get('/api/v1/portal/traffic', async (req, reply) => {
        // The central hook already refused anyone without a Portal session (401); this is the second lock.
        if (!req.didContext) return reply.code(401).send({ error: 'portal_session_required' });
        void reply.header('cache-control', 'no-store');
        return counter.snapshot(now());
    });
}
