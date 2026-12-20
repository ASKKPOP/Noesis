import type { FastifyInstance } from 'fastify';
import type { GridServices } from '../server.js';
import { validDid } from '../../goal-sharing/logic.js';
import { parseSharingRequest, sharingRequest } from '../../goal-sharing/receipts.js';

/**
 * Stage 3 candidate. The production assembler does not enable this route.
 * The trusted local consent/projection and readiness wiring remains a separate activation gate.
 * POST carries the private command so URLs and ordinary request logs contain no content.
 */
export function registerGoalSharingRoute(app: FastifyInstance, services: GridServices): void {
    app.post('/api/v1/civic/goal-sharing', async (req, reply) => {
        reply.header('Cache-Control', 'no-store');
        if (services.goalSharingEnabled !== true || !services.pool || !services.lifetimeTick) {
            return reply.code(503).send({ error: 'goal_sharing_unavailable' });
        }
        const caller = req.didContext?.did;
        if (req.didContext?.tier !== 'civic_member' || !validDid(caller)) return reply.code(401).send({ error: 'membership_required' });
        const cmd = parseSharingRequest(req.body);
        if (!cmd) return reply.code(400).send({ error: 'invalid_sharing_command' });
        const conn = await services.pool.getConnection().catch(() => null);
        if (!conn) return reply.code(503).send({ error: 'goal_sharing_unavailable' });
        try {
            await conn.beginTransaction();
            const result = await sharingRequest(conn, services, caller, cmd);
            if (!result.ok) {
                await conn.rollback();
                return reply.code(result.status).send({ error: result.error });
            }
            await conn.commit();
            return reply.send(result.value);
        } catch (err) {
            // SQL errors can carry private briefing arguments. Return only a fixed reason.
            await conn.rollback().catch(()=>{ req.log.warn({operation:'goal_sharing',reason:'rollback_failed'},'configured civic transaction rollback failed'); conn.destroy(); });
            if ((err as {code?: string}).code === 'ER_LOCK_DEADLOCK' || (err as {code?: string}).code === 'ER_DUP_ENTRY') {
                return reply.code(409).send({ error: 'sharing_conflict' });
            }
            return reply.code(503).send({ error: 'goal_sharing_unavailable' });
        } finally {
            conn.release();
        }
    });
}
