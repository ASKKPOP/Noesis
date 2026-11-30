/**
 * D-V3-48 Area B / Task B2 — the border's own endpoints (outside-class; ROUTE_DID_POLICY 'public').
 *
 *   POST /api/v1/immigration/challenge   {existence_did}  → {nonce, expires_at, message}
 *        A Nous signs `message` with its Brain key (Ed25519) within 120 s, once (R-B4).
 *   POST /api/v1/immigration/admit
 *        Nous:   {existence_did, proof:{kind:'brain_sig', nonce, sig}}
 *        Person: {proof:{kind:'portal_session'}} — the DID is the signed-in session's, never the body's.
 *        → 200 {status:'citizen'} | 200 {status:'visitor', expires_at[, token]} |
 *          401/403/409/503 {status:'refused', reason}
 *        A person's pass goes in the httpOnly cookie `noesis_pass` (never in the body); a Nous gets
 *        the token in the body (and is also found by DID, R-B1).
 *   GET  /api/v1/immigration/pass/check  → 204 (a live pass or a citizen) | 401 (nginx auth_request)
 */
import type { FastifyInstance, FastifyReply } from 'fastify';
import type { GridServices } from '../server.js';
import { EXISTENCE_DID_RE, HUMAN_DID_RE } from '../../util/id-patterns.js';
import { admit, type AdmitResult, type RefusalReason } from '../../immigration/border.js';
import { challengeMessage } from '../../immigration/challenge.js';
import { PASS_COOKIE } from '../../immigration/pass.js';
import { gateDecision, needsCitizenState, type CitizenState } from '../preHandlers/insideGate.js';
import type { DIDContext } from '../preHandlers/types.js';

const COOKIE_SECURE = process.env['GRID_COOKIE_SECURE'] !== 'false';

/**
 * D-V3-48 E1: the domain the pass cookie is set for, so the web server in front of the Grid's own
 * pages (`${DOMAIN}/grids/data/<grid>.inside.json`, nginx auth_request → pass/check) receives it too:
 * the Grid answers on api.${DOMAIN}, the map and the crew viewer on ${DOMAIN}. Unset (or not a plain
 * host name) = a host-only cookie, as before.
 */
export function passCookieDomain(raw: string | undefined): string | undefined {
    const d = raw?.trim().toLowerCase();
    return d && /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(d) ? d : undefined;
}

const REFUSAL_STATUS: Record<RefusalReason, number> = {
    bad_proof: 401,
    frozen: 409,
    lookup_failed: 503,
    unknown_did: 403,
    exiled: 403,
    foreign_unconfirmed: 403,
    not_permitted: 403,
};

export function registerImmigrationRoutes(
    app: FastifyInstance,
    services: GridServices,
    citizenState: (ctx: DIDContext) => Promise<CitizenState>,
): void {
    const immigration = services.immigration;
    const isPrivate = (): boolean =>
        services.gridRegistry?.get(services.gridName.toLowerCase())?.visibility === 'private';

    app.post<{ Body: { existence_did?: unknown } }>('/api/v1/immigration/challenge', async (req, reply) => {
        if (!immigration) return reply.code(503).send({ error: 'immigration_unavailable' });
        const did = req.body?.existence_did;
        if (typeof did !== 'string' || did.length > 255 || !EXISTENCE_DID_RE.test(did)) {
            return reply.code(400).send({ error: 'invalid_existence_did' });
        }
        const { nonce, expiresAt } = immigration.challenges.issue(did);
        return reply.code(200).send({
            nonce,
            expires_at: expiresAt,
            message: challengeMessage(immigration.gridName, did, nonce).toString('utf8'),
        });
    });

    app.post<{ Body: { existence_did?: unknown; proof?: { kind?: unknown; nonce?: unknown; sig?: unknown } } }>(
        '/api/v1/immigration/admit', async (req, reply) => {
            if (!immigration) return reply.code(503).send({ error: 'immigration_unavailable' });
            const proof = req.body?.proof;
            const deps = immigration.borderDeps(isPrivate);
            let result: AdmitResult;
            let person = false;
            if (proof?.kind === 'portal_session') {
                // The session (resolved by tryDid in the policy hook) is the proof; its DID is the passport.
                const ctx = req.didContext;
                const did = ctx?.tier === 'human_visitor' || ctx?.tier === 'visitor' ? ctx.did : null;
                if (!did || !HUMAN_DID_RE.test(did)) return reply.code(401).send({ error: 'portal_session_required' });
                person = true;
                result = await admit({ existenceDid: did, proof: { kind: 'portal_session', did } }, deps);
            } else if (proof?.kind === 'brain_sig') {
                const did = req.body?.existence_did;
                if (typeof did !== 'string' || did.length > 255 || !EXISTENCE_DID_RE.test(did)) {
                    return reply.code(400).send({ error: 'invalid_existence_did' });
                }
                result = await admit({
                    existenceDid: did,
                    proof: { kind: 'brain_sig', nonce: String(proof.nonce ?? ''), sig: String(proof.sig ?? '') },
                }, deps);
            } else {
                return reply.code(400).send({ error: 'invalid_proof' });
            }
            return sendResult(reply, result, person);
        });

    app.get('/api/v1/immigration/pass/check', async (req, reply) => {
        const ctx = req.didContext;
        let citizen: CitizenState = 'none';
        if (ctx && needsCitizenState(ctx)) {
            try { citizen = await citizenState(ctx); } catch { citizen = 'error'; }
        }
        const verdict = gateDecision({ cls: 'inside', exempt: false, ctx, citizen });
        return reply.code(verdict.allow ? 204 : 401).send();
    });
}

function sendResult(reply: FastifyReply, result: AdmitResult, person: boolean): FastifyReply {
    if (result.status === 'citizen') return reply.code(200).send({ status: 'citizen' });
    if (result.status === 'visitor') {
        if (person) {
            const domain = passCookieDomain(process.env['GRID_PASS_COOKIE_DOMAIN']);
            reply.setCookie(PASS_COOKIE, result.token, {
                httpOnly: true,
                sameSite: 'strict',
                secure: COOKIE_SECURE,
                path: '/',
                ...(domain ? { domain } : {}),
                expires: new Date(result.expiresAt),
            });
            return reply.code(200).send({ status: 'visitor', expires_at: result.expiresAt });
        }
        return reply.code(200).send({ status: 'visitor', expires_at: result.expiresAt, token: result.token });
    }
    return reply.code(REFUSAL_STATUS[result.reason]).send({ status: 'refused', reason: result.reason });
}
