/**
 * Phase 37 / REG-04 — Government session JWT validator stub.
 *
 * Phase 46 (Government v3) will replace this with the real Polis session validator.
 * The iss-claim discipline (did:gov:noesis:genesis-polis) is permanent — only the
 * underlying key verification may change in Phase 46.
 *
 * Constitutional invariant (D-V3-18 + D-V3-21):
 * - Operator-DIDs (did:noesis:human:*) CANNOT revoke Civic-DIDs.
 * - Revocation requires a valid government session JWT signed by the Polis.
 * - This stub verifies with the Portal session key (Phase 37 bootstrap; D-PQC-02 suite).
 */

import { verifySession } from '../api/portal/auth.js';

export const GOV_SESSION_ISSUER_DID = 'did:gov:noesis:genesis-polis';

export type GovernmentSessionResult =
    | { ok: true; courtConvictionRef: string }
    | { ok: false; reason: 'court_order_required' | 'court_conviction_ref_required' };

/**
 * Verify a government session bearer JWT.
 *
 * Returns ok: true with courtConvictionRef when:
 *   - authHeader is 'Bearer <jwt>'
 *   - jwt verifies with the Portal session key
 *   - payload.iss === GOV_SESSION_ISSUER_DID
 *   - payload.court_conviction_ref is a non-empty string
 *
 * Returns ok: false with reason in all other cases.
 * Operator-DID JWTs are explicitly rejected with court_order_required.
 */
export async function verifyGovernmentSession(
    authHeader: string | undefined,
): Promise<GovernmentSessionResult> {
    if (!authHeader?.startsWith('Bearer ')) {
        return { ok: false, reason: 'court_order_required' };
    }
    const token = authHeader.substring('Bearer '.length);
    try {
        const { payload } = await verifySession(token);
        if (payload.iss !== GOV_SESSION_ISSUER_DID) {
            return { ok: false, reason: 'court_order_required' };
        }
        const ref = payload['court_conviction_ref'];
        if (typeof ref !== 'string' || ref.length === 0) {
            return { ok: false, reason: 'court_conviction_ref_required' };
        }
        return { ok: true, courtConvictionRef: ref };
    } catch {
        return { ok: false, reason: 'court_order_required' };
    }
}

/**
 * Phase 45 (IRS-03) — Government disbursement authorization.
 *
 * Mirrors verifyGovernmentSession() exactly but checks payload.legislation_ref
 * instead of court_conviction_ref. Disbursements are legislative authorizations,
 * not court orders (D-V3-21 — Nous-only legislative VOTE-05 in Phase 46).
 *
 * In Phase 45, Phase 46 Government has not shipped yet — IRS disburse tests use
 * a test-fixture JWT signed with the same session key. Phase 46
 * will replace the stub keypair with the elected-Speaker keypair.
 */
export type DisbursementAuthResult =
    | { ok: true; legislationRef: string }
    | { ok: false; reason: 'legislation_auth_required' | 'legislation_ref_required' };

export async function verifyDisbursementAuth(
    authHeader: string | undefined,
): Promise<DisbursementAuthResult> {
    if (!authHeader?.startsWith('Bearer ')) {
        return { ok: false, reason: 'legislation_auth_required' };
    }
    const token = authHeader.substring('Bearer '.length);
    try {
        const { payload } = await verifySession(token);
        if (payload.iss !== GOV_SESSION_ISSUER_DID) {
            return { ok: false, reason: 'legislation_auth_required' };
        }
        const ref = payload['legislation_ref'];
        if (typeof ref !== 'string' || ref.length === 0) {
            return { ok: false, reason: 'legislation_ref_required' };
        }
        return { ok: true, legislationRef: ref };
    } catch {
        return { ok: false, reason: 'legislation_auth_required' };
    }
}

/**
 * The government_only gate (P-GOVGATE-01..03, 2026-12-09). A Polis session must carry the
 * authority its route acts under: a court-order route (revoking a Civic-DID or a Brain token,
 * dissolving a business) needs a `court_conviction_ref`; every other Polis act is done under a
 * law and is let through with a `legislation_ref` (or a court order). Before this, every route
 * demanded a court order, so the treasury could not pay under a law (/irs/disburse refused).
 * Handlers still check what they need themselves (e.g. verifyDisbursementAuth → legislation_ref).
 */
export const COURT_ORDER_ROUTES: ReadonlySet<string> = new Set([
    'POST /api/v1/registry/civic-did/:did/revoke',
    'POST /api/v1/registry/business-did/:did/dissolve',
    'POST /api/v1/brain/token/revoke',
]);

export type PolisGateResult =
    | { ok: true }
    | { ok: false; reason: 'court_order_required' | 'court_conviction_ref_required' | 'legislation_ref_required' };

const nonEmpty = (v: unknown): boolean => typeof v === 'string' && v.length > 0;

// A route key is a template ("…/:did/revoke") or, for a request no route matched, the raw path:
// both are tested, so a raw court-order path is never taken for a law route.
const COURT_ORDER_PATTERNS = [...COURT_ORDER_ROUTES].map(
    (t) => new RegExp('^' + t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/:[A-Za-z]+/g, '[^/]+') + '$'),
);
export function isCourtOrderRoute(routeKey: string): boolean {
    return COURT_ORDER_ROUTES.has(routeKey) || COURT_ORDER_PATTERNS.some((r) => r.test(routeKey));
}

/** Pure: may a session with these claims pass the government_only gate of `routeKey`? */
export function polisGate(claims: Record<string, unknown> | null, routeKey: string): PolisGateResult {
    if (claims === null || claims['iss'] !== GOV_SESSION_ISSUER_DID) return { ok: false, reason: 'court_order_required' };
    const court = nonEmpty(claims['court_conviction_ref']);
    if (isCourtOrderRoute(routeKey)) return court ? { ok: true } : { ok: false, reason: 'court_conviction_ref_required' };
    return court || nonEmpty(claims['legislation_ref']) ? { ok: true } : { ok: false, reason: 'legislation_ref_required' };
}

/** The gate on a bearer header: reads the Portal session, then polisGate. */
export async function verifyPolisGate(authHeader: string | undefined, routeKey: string): Promise<PolisGateResult> {
    if (!authHeader?.startsWith('Bearer ')) return { ok: false, reason: 'court_order_required' };
    let claims: Record<string, unknown> | null = null;
    try {
        ({ payload: claims } = await verifySession(authHeader.substring('Bearer '.length)));
    } catch {
        claims = null;
    }
    return polisGate(claims, routeKey);
}
