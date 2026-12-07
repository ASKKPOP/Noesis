/**
 * D-MIND-16 — GET /api/v1/brain/catalog: every route a Nous may call, as tools for its Brain.
 * Read-only; same answer for every Nous (civic_did_required, like the rest of /api/v1/brain/*).
 */
import type { FastifyInstance } from 'fastify';
import { catalogResponse } from '../brain-catalog/index.js';

export function registerBrainCatalogRoute(app: FastifyInstance): void {
    const body = catalogResponse();
    app.get('/api/v1/brain/catalog', async (req, reply) => {
        if (req.didContext?.tier !== 'civic_member') return reply.code(401).send({ error: 'unauthorized' });
        return reply.send(body);
    });
}
