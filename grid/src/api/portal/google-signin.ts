/**
 * Google sign-in → Portal account, for people only (operator 2026-11-30: "Nous doesn't use
 * human sign in"; "Portal webservice is for human user"). A Nous never uses this path: its
 * Brain proves itself with its own key.
 *
 *   POST /portal/auth/oauth/google  { id_token }  → the same Portal session as email sign-in
 *
 * The Grid checks Google's proof itself: the ID token's signature against Google's published
 * keys, then `judgeGoogleClaims` (issuer, one of our client IDs, not expired, a verified email).
 * Our client IDs: the website's (GRID_GOOGLE_CLIENT_ID) and the Nous Mac app's native client
 * (GRID_GOOGLE_NATIVE_CLIENT_IDS, comma-separated) — the app gets its ID token itself, with PKCE. The
 * account with that email is linked, or one is created (did:noesis:human:email:<uuid>).
 * Design: docs/superpowers/specs/2026-11-30-google-portal-bridge-design.md (P-GOOGLE-01…04).
 * The route path is one of the five counted no-DID auth exceptions (D-36-21) — unchanged.
 */
import { createHash } from 'node:crypto';
import { createRemoteJWKSet, type JWTVerifyGetKey } from 'jose';
import type { FastifyInstance } from 'fastify';
import type { GridServices } from '../server.js';
import { appendHumanIdentified } from '../../audit/append-human-identified.js';
import { appendPortalAuthLogin } from '../../audit/append-portal-auth-login.js';
import { appendPortalAuthRegister } from '../../audit/append-portal-auth-register.js';
import { issuePortalSession, persistHuman } from './auth.js';
import { verifyEcosystemJwt } from '../../crypto/suite.js';

export const GOOGLE_ISSUERS = ['accounts.google.com', 'https://accounts.google.com'] as const;
const GOOGLE_JWKS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export type GoogleVerdict = { ok: true; email: string } | { ok: false };

/** The client IDs a token may be issued for: every non-empty, trimmed ID in the two settings. */
export function googleClientIds(web: string | undefined, native: string | undefined): string[] {
    return [web ?? '', ...(native ?? '').split(',')].map((id) => id.trim()).filter((id) => id.length > 0);
}

/**
 * P-GOOGLE-01: a session only for a token from Google's issuer, for one of our client IDs, not expired,
 * whose email Google marked verified (boolean true — the string "true" does not count).
 * The email is returned lowercased and trimmed. Pure: no I/O, no clock of its own.
 */
export function judgeGoogleClaims(claims: Record<string, unknown>, cfg: { clientIds: readonly string[] }, nowSec: number): GoogleVerdict {
    const ours = (a: unknown): boolean => typeof a === 'string' && a.length > 0 && cfg.clientIds.includes(a);
    const iss = claims['iss'];
    if (typeof iss !== 'string' || !(GOOGLE_ISSUERS as readonly string[]).includes(iss)) return { ok: false };
    const aud = claims['aud'];
    const audOk = typeof aud === 'string' ? ours(aud) : Array.isArray(aud) && aud.some(ours);
    if (!audOk) return { ok: false };
    const exp = claims['exp'];
    if (typeof exp !== 'number' || !Number.isFinite(exp) || exp <= nowSec) return { ok: false };
    if (claims['email_verified'] !== true) return { ok: false };
    const raw = claims['email'];
    if (typeof raw !== 'string') return { ok: false };
    const email = raw.trim().toLowerCase();
    if (!EMAIL_RE.test(email)) return { ok: false };
    return { ok: true, email };
}

/** Verifies a Google ID token's signature and returns its claims; throws when it does not verify. */
export type GoogleTokenVerifier = (idToken: string) => Promise<Record<string, unknown>>;

/** The verifier over a key set (Google's published JWKS in production). D-PQC-10: the token's
 *  algorithm must be in the `google-id-token` set of crypto/ecosystem.ts (P-ALGSET-01), never
 *  whichever algorithm the token names. */
export function googleTokenVerifier(keys: JWTVerifyGetKey): GoogleTokenVerifier {
    return async (idToken) => (await verifyEcosystemJwt('google-id-token', idToken, keys)).payload as Record<string, unknown>;
}

let defaultJwks: ReturnType<typeof createRemoteJWKSet> | null = null;
const defaultVerifier: GoogleTokenVerifier = async (idToken) => {
    defaultJwks ??= createRemoteJWKSet(new URL(GOOGLE_JWKS_URL));
    return googleTokenVerifier(defaultJwks)(idToken);
};

export function registerGoogleSignInRoute(
    app: FastifyInstance,
    services: GridServices,
    opts: { verifier?: GoogleTokenVerifier; clientIds?: readonly string[]; nowSec?: () => number } = {},
): void {
    const verify = opts.verifier ?? defaultVerifier;
    const nowSec = opts.nowSec ?? (() => Math.floor(Date.now() / 1000));

    app.post<{ Body: { id_token?: unknown } }>('/portal/auth/oauth/google', async (req, reply) => {
        const clientIds = opts.clientIds
            ?? googleClientIds(process.env['GRID_GOOGLE_CLIENT_ID'], process.env['GRID_GOOGLE_NATIVE_CLIENT_IDS']);
        if (clientIds.length === 0) return reply.status(503).send({ error: 'google_signin_unconfigured' });
        if (!services.humanRegistry) return reply.status(503).send({ error: 'human_registry_unavailable' });

        const idToken = req.body?.id_token;
        if (typeof idToken !== 'string' || idToken.length === 0 || idToken.length > 8192) {
            return reply.status(401).send({ error: 'invalid_google_token' });
        }
        let claims: Record<string, unknown>;
        try {
            claims = await verify(idToken);
        } catch {
            return reply.status(401).send({ error: 'invalid_google_token' });
        }
        const verdict = judgeGoogleClaims(claims, { clientIds }, nowSec());
        if (!verdict.ok) return reply.status(401).send({ error: 'invalid_google_token' });

        const gridName = services.gridName;
        const registry = services.humanRegistry;
        const tick = services.clock.state.tick;
        let human = registry.findByEmail(gridName, verdict.email);
        const isNew = human === undefined;
        if (human) {
            const flags = await services.humanSanctionStore?.getFlags(human.did);
            if (flags?.banned === 1) {
                return reply.status(403).send({ error: 'human_banned' });
            }
        }
        if (!human) {
            human = registry.createHuman({ email: verdict.email, grid_name: gridName });
            await persistHuman(services.humanPool, human, null);
            const identity_hash = createHash('sha256').update(verdict.email).digest('hex');
            appendHumanIdentified(services.audit, { grid_name: gridName, human_did: human.did, identity_hash, identity_method: 'google', tick });
            appendPortalAuthRegister(services.audit, { human_did: human.did, method: 'google', tick });
        }
        // P-GOOGLE-03: only a person's DID ever comes out of this path.
        if (!human.did.startsWith('did:noesis:human:')) return reply.status(401).send({ error: 'invalid_google_token' });
        // P-GOOGLE-05 (SECURITY 2026-12-01): an email sign-up never proved the address, so whoever made
        // it may not own it. Google has just proved it: the password set without that proof is dropped
        // (database first, so a restart cannot bring it back), before anyone is signed in.
        if (!isNew && registry.getPasswordHash(gridName, verdict.email) !== undefined) {
            if (services.humanPool) {
                try {
                    await services.humanPool.query('UPDATE human_users SET password_hash = NULL WHERE grid_name = ? AND did = ?', [gridName, human.did]);
                } catch {
                    return reply.status(503).send({ error: 'account_update_failed' });
                }
            }
            registry.clearPassword(gridName, verdict.email);
        }
        appendPortalAuthLogin(services.audit, { human_did: human.did, method: 'google', tick });

        await issuePortalSession(reply, human, gridName);
        return reply.status(isNew ? 201 : 200).send({
            did: human.did,
            eth_address: human.eth_address,
            region: human.region,
            created_at: human.created_at.toISOString(),
            is_new: isNew,
        });
    });
}
