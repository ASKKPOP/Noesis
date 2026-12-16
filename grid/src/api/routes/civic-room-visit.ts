import type { FastifyInstance } from 'fastify';
import type { GridServices } from '../server.js';
import { parseRoomVisit, runRoomVisit } from '../../civic-presence/room-visit.js';

export function registerCivicRoomVisitRoute(app: FastifyInstance, services: GridServices): void {
    app.post('/api/v1/civic/room-visit', async (req, reply) => {
        reply.header('Cache-Control', 'no-store');
        if (req.didContext?.tier !== 'civic_member') {
            return reply.code(401).send({ error: 'active_nous_required' });
        }
        if (!services.pool || !services.parcels) {
            return reply.code(503).send({ error: 'room_visit_unavailable' });
        }
        const command = parseRoomVisit(req.body);
        if (!command) return reply.code(400).send({ error: 'invalid_room_visit' });
        const result = await runRoomVisit(services.pool, services, req.didContext.did, command);
        return 'error' in result ? reply.code(result.status).send({ error: result.error }) : result;
    });
}
