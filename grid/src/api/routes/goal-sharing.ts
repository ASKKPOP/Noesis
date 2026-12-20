import type { FastifyInstance } from 'fastify';
import type { GridServices } from '../server.js';
import { parseSharingCommand, validDid, type MeetingCommand, type WorkCommand } from '../../goal-sharing/logic.js';
import { encounterCommand, workCommand } from '../../goal-sharing/mysql-store.js';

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
        const cmd = parseSharingCommand(req.body);
        if (!cmd) return reply.code(400).send({ error: 'invalid_sharing_command' });
        const conn = await services.pool.getConnection().catch(() => null);
        if (!conn) return reply.code(503).send({ error: 'goal_sharing_unavailable' });
        try {
            await conn.beginTransaction();
            const result = cmd.action.startsWith('meeting_')
                ? await encounterCommand(conn, services, caller, cmd as MeetingCommand)
                : await workCommand(conn, services, caller, cmd as WorkCommand);
            if (!result.ok) {
                await conn.rollback();
                return reply.code(result.status).send({ error: result.error });
            }
            await conn.commit();
            return reply.send(result.value);
        } catch {
            // SQL errors can carry private briefing arguments. Return only a fixed reason.
            await conn.rollback().catch(() => {});
            return reply.code(503).send({ error: 'goal_sharing_unavailable' });
        } finally {
            conn.release();
        }
    });
}
