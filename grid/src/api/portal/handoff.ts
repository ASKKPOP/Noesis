/**
 * Sign-in hand-off to the Nous app: a wallet or email sign-in done in the browser lands in the app.
 *
 *   POST /api/v1/portal/auth/handoff/start     — no auth; 201 { handoff, expires_in_s }
 *   POST /api/v1/portal/auth/handoff/complete  — a live Portal session completes a pending id; 204
 *   GET  /api/v1/portal/auth/handoff/:handoff  — no auth; { status: 'pending' } until completed, then
 *                                                 once { status: 'ready', token, did, eth_address, email }
 *
 * The app starts a hand-off, opens the Portal's sign-in page with the id, and polls the GET. The
 * token it receives is a new 24 h session carrying the completing session's claims.
 */

import type { FastifyInstance } from 'fastify';
import type { GridServices } from '../server.js';
import { COOKIE_NAME, startSession, verifySession } from './auth.js';
import { createHandoffStore, type HandoffStore } from './handoff-store.js';
import type { SessionClaims } from './session-store.js';
import { HANDOFF_ID_RE, HUMAN_DID_RE } from '../../util/id-patterns.js';

const HANDOFF_TTL_S = 5 * 60;

/** The completing person's session claims without its own iat/exp, or null when there is no live person session. */
async function personClaims(cookies: Record<string, string | undefined> | undefined): Promise<SessionClaims | null> {
    const token = cookies?.[COOKIE_NAME];
    if (!token) return null;
    try {
        const { payload } = await verifySession(token);
        const { iat: _iat, exp: _exp, ...claims } = payload;
        return typeof claims['did'] === 'string' && HUMAN_DID_RE.test(claims['did']) ? claims : null;
    } catch {
        return null;
    }
}

export function registerHandoffRoutes(
    app: FastifyInstance,
    store: HandoffStore = createHandoffStore(Date.now, HANDOFF_TTL_S * 1000),
    services?: Pick<GridServices, 'humanSanctionStore'>,
): void {
    app.post('/api/v1/portal/auth/handoff/start', async (_req, reply) => {
        return reply.status(201).send({ handoff: store.start(), expires_in_s: HANDOFF_TTL_S });
    });

    app.post<{ Body: { handoff?: unknown } | undefined }>('/api/v1/portal/auth/handoff/complete', async (req, reply) => {
        const id = req.body?.handoff;
        if (typeof id !== 'string' || !HANDOFF_ID_RE.test(id)) {
            return reply.status(400).send({ error: 'invalid_request' });
        }
        const claims = await personClaims(req.cookies as Record<string, string | undefined> | undefined);
        if (!claims) return reply.status(401).send({ error: 'Unauthorized' });

        const humanDid = claims['did'];
        if (typeof humanDid === 'string' && services?.humanSanctionStore) {
            const flags = await services.humanSanctionStore.getFlags(humanDid);
            if (flags?.banned === 1) {
                return reply.status(403).send({ error: 'human_banned' });
            }
        }

        const result = store.complete(id, claims);
        if (result === 'unknown') return reply.status(404).send({ error: 'handoff_unknown' });
        if (result === 'done') return reply.status(409).send({ error: 'handoff_done' });
        return reply.status(204).send();
    });

    app.get<{ Params: { handoff: string } }>('/api/v1/portal/auth/handoff/:handoff', async (req, reply) => {
        const id = req.params.handoff;
        if (!HANDOFF_ID_RE.test(id)) return reply.status(400).send({ error: 'invalid_request' });

        const taken = store.take(id);
        if (taken.status === 'unknown') return reply.status(404).send({ error: 'handoff_unknown' });
        if (taken.status === 'pending') return reply.send({ status: 'pending' });

        const { claims } = taken;
        const humanDid = claims['did'];
        if (typeof humanDid === 'string' && services?.humanSanctionStore) {
            const flags = await services.humanSanctionStore.getFlags(humanDid);
            if (flags?.banned === 1) {
                return reply.status(403).send({ error: 'human_banned' });
            }
        }

        const token = await startSession(claims);
        return reply.send({
            status: 'ready',
            token,
            did: claims['did'],
            eth_address: claims['eth_address'] ?? null,
            email: claims['email'] ?? null,
        });
    });
}
