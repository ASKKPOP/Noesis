/**
 * D-V3-48 Area B / Task B2 — the border's own endpoints (outside-class; ROUTE_DID_POLICY 'public').
 *
 *   POST /api/v1/immigration/challenge   {existence_did}  → {nonce, expires_at, message}
 *        A Nous signs `message` with its Brain key (Ed25519) within 120 s, once (R-B4).
 *   POST /api/v1/immigration/admit
 *        Nous:   {existence_did, proof:{kind:'brain_sig', nonce, sig}}
 *        Person: {proof:{kind:'portal_session'}} — the DID is the signed-in session's, never the body's.
 *        → 200 {status:'citizen'} | 200 {status:'visitor', expires_at} |
 *          401/403/409/503 {status:'refused', reason}
 *        A person's pass goes in the httpOnly cookie `noesis_pass` (never in the body); a Nous gets
 *        no token at all: its pass is found by its DID when its Brain JWT arrives (R-B1/R-B2).
 *        The portal_session proof is a verified noesis_portal_token only — never a pass.
 *   GET  /api/v1/immigration/pass/check  → 204 (a live pass or a citizen) | 401 (nginx auth_request)
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { GridServices } from '../server.js';
import { EXISTENCE_DID_RE, HUMAN_DID_RE, NOUS_EXISTENCE_DID_RE } from '../../util/id-patterns.js';
import { admit, type AdmitResult, type RefusalReason } from '../../immigration/border.js';
import { challengeMessage } from '../../immigration/challenge.js';
import { PASS_COOKIE } from '../../immigration/pass.js';
import { gateDecision, needsCitizenState, type CitizenState } from '../preHandlers/insideGate.js';
import type { DIDContext } from '../preHandlers/types.js';
import { gateContext } from '../preHandlers/tryDid.js';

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

/**
 * May this request read the inside of this Grid? A live visitor pass of this Grid, or a citizen of
 * it — the one rule for the crew's inside file (nginx → pass/check) and for what is shown there.
 */
export async function mayReadInside(
    req: FastifyRequest,
    immigration: GridServices['immigration'],
    citizenState: (ctx: DIDContext) => Promise<CitizenState>,
): Promise<boolean> {
    const ctx = await gateContext(req, req.didContext, immigration?.verifier);
    let citizen: CitizenState = 'none';
    if (ctx && needsCitizenState(ctx)) {
        try { citizen = await citizenState(ctx); } catch { citizen = 'error'; }
    }
    return gateDecision({ cls: 'inside', exempt: false, ctx, citizen }).allow;
}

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
        // Humans admit via portal_session, never brain_sig — only Nous existence-DIDs may request a challenge.
        if (typeof did !== 'string' || did.length > 255 || !NOUS_EXISTENCE_DID_RE.test(did)) {
            return reply.code(400).send({ error: 'invalid_existence_did' });
        }
        if (services.brainTokenStore) {
            const rec = await services.brainTokenStore.getByDid(did);
            if (!rec || rec.revoked) {
                return reply.code(403).send({ error: 'unknown_did' });
            }
        }
        const issued = immigration.challenges.issue(did);
        if (!issued) return reply.code(429).send({ error: 'too_many_challenges' });
        const { nonce, expiresAt } = issued;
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
            let person: { did: string; immigration: typeof immigration } | null = null;
            if (proof?.kind === 'portal_session') {
                // The session (resolved by tryDid in the policy hook) is the proof; its DID is the passport.
                // Only a verified Portal session (noesis_portal_token) is this proof: never a pass,
                // so a pass can never renew itself.
                const ctx = req.didContext;
                const did = ctx?.tier === 'human_visitor' ? ctx.did : null;
                if (!did || !HUMAN_DID_RE.test(did)) return reply.code(401).send({ error: 'portal_session_required' });
                person = { did, immigration };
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

    app.get<{ Querystring: { grid?: unknown } }>('/api/v1/immigration/pass/check', async (req, reply) => {
        // D-V3-48 E1: nginx names the Grid whose inside file is asked for; a pass opens only its own Grid
        // (absent = this Grid; anything else, empty or repeated included, is refused).
        const asked = req.query?.grid;
        if (asked !== undefined && (typeof asked !== 'string' || asked.toLowerCase() !== services.gridName.toLowerCase())) {
            return reply.code(401).send();
        }
        const allow = await mayReadInside(req, immigration, citizenState);
        return reply.code(allow ? 204 : 401).send();
    });
}

function setPassCookie(reply: FastifyReply, token: string, expiresAt: number): void {
    const domain = passCookieDomain(process.env['GRID_PASS_COOKIE_DOMAIN']);
    reply.setCookie(PASS_COOKIE, token, {
        httpOnly: true,
        sameSite: 'strict',
        secure: COOKIE_SECURE,
        path: '/',
        ...(domain ? { domain } : {}),
        expires: new Date(expiresAt),
    });
}

async function sendResult(
    reply: FastifyReply, result: AdmitResult, person: { did: string; immigration: NonNullable<GridServices['immigration']> } | null,
): Promise<FastifyReply> {
    if (result.status === 'citizen') {
        // A citizen person also gets a citizen pass: the web server in front of the Grid's pages
        // (nginx auth_request → pass/check) cannot see the Portal session cookie. Good only while
        // the holder stays a citizen in force here (re-checked on every use).
        if (person) {
            try {
                const p = await person.immigration.passes.issuePass(person.did, person.immigration.gridName, 'citizen');
                setPassCookie(reply, p.token, p.expiresAt);
                return reply.code(200).send({ status: 'citizen', expires_at: p.expiresAt });
            } catch {
                // no cookie: the citizen still passes on its Portal session at the Grid itself
            }
        }
        return reply.code(200).send({ status: 'citizen' });
    }
    if (result.status === 'visitor') {
        if (person) {
            setPassCookie(reply, result.token, result.expiresAt);
            return reply.code(200).send({ status: 'visitor', expires_at: result.expiresAt });
        }
        // A Nous gets no token (R-B2): its pass is found by its DID when its Brain JWT arrives.
        return reply.code(200).send({ status: 'visitor', expires_at: result.expiresAt });
    }
    return reply.code(REFUSAL_STATUS[result.reason]).send({ status: 'refused', reason: result.reason });
}
