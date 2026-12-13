import type { FastifyInstance } from 'fastify';
import { latestDemand } from '../../research/eia-import.js';

export function registerEiaResearchRoute(app: FastifyInstance) {
    app.get('/api/v1/research/eia', async (_req, reply) => {
        try {
            return await latestDemand();
        } catch {
            return reply.code(502).send({ error: 'eia_unavailable' });
        }
    });
}
