/**
 * D-POL-03 (operator 2026-12-04) — the jury court's routes. All civic_did_required but `open`.
 *
 *   GET  /api/v1/court/open          — the Court hall's screen (P-COURT-08): open and recently
 *                                      decided cases, no names; whoever may read the inside file
 *   GET  /api/v1/court/duties        — the cases the calling Nous was drawn for and has not voted in
 *   GET  /api/v1/court/:caseId       — a case: stage and counts only until the verdict (P-COURT-06)
 *   POST /api/v1/court/:caseId/vote  — a drawn juror's sealed vote, once, before the deadline
 *
 * A person never sits (VOTE-05): their Civic-DID is never in the eligible pool, so they are never
 * a juror and every vote they send is refused as not_a_juror.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { GridServices } from '../server.js';
import { CIVIC_DID_RE } from '../../util/id-patterns.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const VOTE_STATUS: Record<string, number> = {
    unknown_case: 404, not_a_juror: 403, not_voting: 409, already_voted: 409, invalid_vote: 400,
};

async function citizen(req: FastifyRequest, reply: FastifyReply): Promise<string | null> {
    const did = req.didContext?.did;
    if (!did || req.didContext?.tier !== 'civic_member' || !CIVIC_DID_RE.test(did)) {
        await reply.code(401).send({ error: 'civic_did_required' });
        return null;
    }
    return did;
}

export function registerCourtRoutes(
    app: FastifyInstance,
    services: GridServices,
    mayRead?: (req: FastifyRequest) => Promise<boolean>,
): void {
    // Open to the same readers as the inside file; with no way to check, nobody (fail-closed).
    app.get('/api/v1/court/open', async (req, reply) => {
        if (!mayRead || !(await mayRead(req))) return reply.code(401).send({ error: 'immigration_required' });
        if (!services.court) return reply.code(503).send({ error: 'court_unavailable' });
        const screen = await services.court.screen();
        return reply.send({ ...screen, count: screen.cases.length });
    });

    app.get('/api/v1/court/duties', async (req, reply) => {
        const me = await citizen(req, reply);
        if (!me) return reply;
        if (!services.court) return reply.code(503).send({ error: 'court_unavailable' });
        const duties = await services.court.duties(me);
        return reply.send({ duties, count: duties.length });
    });

    app.get<{ Params: { caseId: string } }>('/api/v1/court/:caseId', async (req, reply) => {
        const me = await citizen(req, reply);
        if (!me) return reply;
        if (!services.court) return reply.code(503).send({ error: 'court_unavailable' });
        if (!UUID_RE.test(req.params.caseId)) return reply.code(400).send({ error: 'invalid_case_id' });
        const view = await services.court.view(req.params.caseId);
        if (!view) return reply.code(404).send({ error: 'unknown_case' });
        return reply.send(view);
    });

    app.post<{ Params: { caseId: string }; Body: { vote?: unknown } }>('/api/v1/court/:caseId/vote', async (req, reply) => {
        const me = await citizen(req, reply);
        if (!me) return reply;
        if (!services.court) return reply.code(503).send({ error: 'court_unavailable' });
        if (!UUID_RE.test(req.params.caseId)) return reply.code(400).send({ error: 'invalid_case_id' });
        const result = await services.court.vote(req.params.caseId, me, req.body?.vote);
        if (result !== 'accepted') return reply.code(VOTE_STATUS[result] ?? 400).send({ error: result });
        return reply.code(201).send({ case_id: req.params.caseId, status: 'vote_sealed' });
    });
}
