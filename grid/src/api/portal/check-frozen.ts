/**
 * Portal preHandler — frozen/banned check for portal action routes.
 *
 * Phase 25b plan 13 (D-25b-NEW-4, D-25b-NEW-5).
 *
 * Blocks portal write-action routes for humans whose human_users.frozen=1 (frozen)
 * or human_users.banned=1 (banned). SIWE sign-in routes are explicitly excluded so
 * frozen humans can still authenticate to see their read-only frozen status.
 *
 * Hook registration order MATTERS: registerFrozenCheck must be called AFTER
 * registerPortalAuthRoutes. The person is read from the verified Portal session cookie
 * (2026-12-01: it used to read session.humanDid, which nothing set).
 *
 * Forward-compat: PORTAL_ACTION_PATTERNS will be extended when phases 26 (chat, tip)
 * and 27 (spawn) land their portal routes.
 */

import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { GridServices } from '../server.js';
import { COOKIE_NAME, verifySession } from './auth.js';
import { HUMAN_DID_RE } from '../../util/id-patterns.js';

/**
 * The signed-in person, from their verified Portal session cookie (2026-12-01: this hook used to read
 * `req.session.humanDid`, which nothing sets, so no freeze or ban was ever applied). Null when there
 * is no valid person session.
 */
export async function sessionHumanDid(req: FastifyRequest): Promise<string | null> {
    const token = (req.cookies as Record<string, string | undefined> | undefined)?.[COOKIE_NAME];
    if (!token) return null;
    try {
        const { payload } = await verifySession(token);
        const did = payload['did'];
        return typeof did === 'string' && HUMAN_DID_RE.test(did) ? did : null;
    } catch {
        return null;
    }
}

// Routes that constitute portal "actions" (write-side). Auth-only routes excluded.
const PORTAL_ACTION_PATTERNS: RegExp[] = [
    /^\/api\/v1\/portal\/wallet\//,          // Phase 23/24 wallet write actions
    /^\/api\/v1\/portal\/chat\//,             // Phase 26 onboarding chat
    /^\/api\/v1\/portal\/auth\/me$/,          // Phase 26 PATCH /me (goal storage)
    /^\/api\/v1\/portal\/nous\/spawn$/,       // Phase 28 SPAWN-03 — spawn POST only (status/config/check-name are read-only GETs)
    // Phase 29 COM-02/COM-04 — write actions blocked for frozen/banned humans
    /^\/api\/v1\/portal\/community\/posts$/,              // POST new post
    /^\/api\/v1\/portal\/community\/posts\/\d+\/replies$/, // POST new reply
    /^\/api\/v1\/portal\/community\/follow\//,            // POST/DELETE follow
    // Human Civic-DID application (2026-06-10) — sanctioned humans cannot apply
    // (belt-and-suspenders: the Polis charter review also rejects account_sanctioned).
    /^\/api\/v1\/portal\/civic\/apply$/,
];

/**
 * Normalize a request URL for portal action route matching (P-FROZEN-GATE-01):
 * strip query string (`?`), strip fragment (`#`), and remove trailing slashes
 * (except for bare `'/'`).
 */
export function normalizePortalPath(url: string): string {
    const withoutQuery = url.split('?')[0] ?? url;
    const rawPath = withoutQuery.split('#')[0] ?? withoutQuery;
    return rawPath.length > 1 ? rawPath.replace(/\/+$/, '') : rawPath;
}

export function isPortalActionRoute(url: string): boolean {
    const pathname = normalizePortalPath(url);
    return PORTAL_ACTION_PATTERNS.some((re) => re.test(pathname));
}

export function registerFrozenCheck(app: FastifyInstance, services: GridServices): void {
    app.addHook('preHandler', async (req: FastifyRequest, reply) => {
        // Only intercept portal action routes
        if (!isPortalActionRoute(req.url)) return;

        // No humanSanctionStore wired (test/dev stub missing) → pass through
        if (!services.humanSanctionStore) return;

        // The person signed in (their verified session cookie); a test may still inject session.humanDid
        const humanDid = (await sessionHumanDid(req))
            ?? (req as FastifyRequest & { session?: { humanDid?: string } }).session?.humanDid;
        if (!humanDid) return;  // unauthenticated — auth middleware handles this

        const flags = await services.humanSanctionStore.getFlags(humanDid);
        if (!flags) return;  // human not found → pass through (auth handles 401)

        if (flags.banned === 1) {
            reply.code(403);
            return reply.send({ error: 'human_banned' });
        }
        if (flags.frozen === 1) {
            reply.code(403);
            return reply.send({ error: 'human_frozen' });
        }
    });
}
