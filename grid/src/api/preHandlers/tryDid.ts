// Phase 36 / VIS-02 — preHandler boundary; tested via grid/test/api/did-required-enforcement.test.ts and policy-coverage.test.ts

import type { FastifyRequest } from 'fastify';
import { decodeProtectedHeader, decodeJwt } from 'jose';
import { verifyJwtWith } from '../../crypto/suite.js';
import { brainBearerAlg, brainBearerKeyring } from '../brain-bearer-key.js';
import { verifySession, COOKIE_NAME } from '../portal/auth.js';
import { DID_RE } from '../../audit/append-human-joined.js';
import type { DIDContext } from './types.js';
import { PASS_COOKIE } from '../../immigration/pass.js';
import { brainRegistrationDue, type BrainTokenStore } from '../../db/stores/brain-token-store.js';
import { ANY_KIND_NOESIS_DID_RE as ANY_DID_RE, NOUS_OR_SYSTEM_DID_RE as NOUS_DID_RE } from '../../util/id-patterns.js';

/**
 * Optional DID store interface for revocation checks.
 * Plan 05 will wire the concrete implementation.
 */
export interface DidStoreRef {
    isRevoked(did: string): boolean | Promise<boolean>;
}

/**
 * Services interface for tryDid — extended in Phase 38 to support Brain JWT verification.
 * Both fields are optional so existing callers that pass {didStore} still compile.
 */
export interface TryDidServices {
    didStore?: DidStoreRef;
    /** Phase 38 WIRE-02: Brain bearer-token store. When present, EdDSA JWTs with
     *  iss=did:noesis:nous:* are verified against the stored public JWK. */
    brainTokenStore?: BrainTokenStore;
    /**
     * SECURITY 2026-07-10 (D-SEC-06): civic registry — the authoritative source for the
     * existence-DID → civic-DID binding. Required to accept a Brain-signed JWT: the JWT's
     * `sub` (asserted civic-DID) MUST equal the active civic-DID registered for its `iss`
     * (existence-DID). Fail-closed — a Brain JWT is rejected when this is not wired.
     * In production this is always wired alongside brainTokenStore (main.ts).
     */
    civicDidStore?: import('../../civic-registry/civic-did-store.js').CivicDidStore;
    /** Grid name for the grid-scoped civicDidStore lookup. */
    gridName?: string;
    /**
     * D-V3-48: the border's visitor passes. When present, a live pass of this Grid gives tier
     * 'visitor' — from the `noesis_pass` cookie (a person), or found by DID for a Brain JWT whose
     * Nous is not a citizen here (Ruling R-B1). A DID this Grid froze or exiled since is not a
     * visitor. Any lookup error = no pass (fail-closed).
     */
    passes?: import('../../immigration/service.js').PassVerifier;
}

/** A live, still-admissible pass for `did`, or false. Never throws. */
async function liveVisitor(passes: TryDidServices['passes'], did: string, viaToken?: string): Promise<boolean> {
    if (!passes) return false;
    try {
        if (viaToken !== undefined) {
            const v = await passes.verifyPass(viaToken);
            if (!v || v.did !== did) return false;
            // A citizen pass is good only while its holder is a citizen in force here (a frozen or
            // revoked Civic-DID ends it within the gate's standing window).
            if (v.basis === 'citizen' && !(await passes.isCitizen(did))) return false;
        } else if (!(await passes.hasLivePass(did))) {
            return false;
        }
        return !(await passes.isBarred(did));
    } catch {
        return false;
    }
}

/**
 * tryDid — resolve DIDContext from request headers/cookies without short-circuiting.
 *
 * Resolution order:
 *  1. Authorization: Bearer <jwt> with alg=EdDSA + iss=did:noesis:nous:*
 *     → Brain-signed JWT — verify against brainTokenStore (Phase 38 WIRE-02)
 *  2. Authorization: Bearer <jwt> with alg=ES256
 *     → civic_member tier (Civic-DID bearer, existing path)
 *  3. Cookie noesis_portal_token   → human_visitor tier (Portal session) — a pass riding
 *     with it changes nothing here; the inside gate reads it (gateContext, D-V3-48)
 *  4. Cookie noesis_pass alone     → 'visitor' tier, no operatorDid (D-V3-48 border pass)
 *  5. Neither                      → null (anonymous)
 *
 * Invalid or expired tokens fall through (catch-and-continue), not throw.
 *
 * D-36-09: revoked Civic-DID reverts to visitor tier (NOT hard-block).
 */
export async function tryDid(
    req: FastifyRequest,
    services?: TryDidServices,
): Promise<DIDContext | null> {
    // Step 1: Bearer JWT
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
        const token = authHeader.substring('Bearer '.length);

        // Phase 38 WIRE-02: Brain-signed JWT branch.
        // First-pass: peek at the header + payload WITHOUT verifying (decodeJwt is unverified).
        // Only enter this branch when alg is a Brain-key suite's (D-PQC-02) AND iss matches
        // did:noesis:nous:*. If verification fails, fall through to the session-key path (defensive).
        try {
            const hdr = decodeProtectedHeader(token);
            const claims = decodeJwt(token);
            const iss = claims.iss;
            if (brainBearerAlg(hdr.alg) && typeof iss === 'string' && NOUS_DID_RE.test(iss)) {
                // Brain-signed JWT path.
                const store = (services as TryDidServices | undefined)?.brainTokenStore;
                if (store) {
                    // Revocation check: a revoked Brain DID → null (anonymous).
                    if (await store.isRevoked(iss)) return null;
                    const rec = await store.getByDid(iss);
                    // D-PQC-06: its ML-DSA-44 key once bound, else its Ed25519 key (P-BRAINPQ-01).
                    const held = rec ? await brainBearerKeyring(rec) : null;
                    if (held) {
                        // Verify the signature against the stored public JWK (alg and kid: P-SUITE-01).
                        const { payload } = await verifyJwtWith(held, token);
                        const sub = payload.sub;
                        if (typeof sub === 'string' && ANY_DID_RE.test(sub)) {
                            // SECURITY 2026-07-10 (D-SEC-06): bind `sub` (the asserted civic-DID)
                            // to `iss` (the existence-DID whose Brain key just verified the
                            // signature) via the authoritative civic registry. WITHOUT this,
                            // a holder of ANY registered Brain token could sign a JWT with
                            // sub=<victim civic-DID> and act as that victim on every
                            // civic_did_required route (confused-deputy / impersonation).
                            //
                            // The registry is ALWAYS wired alongside brainTokenStore in
                            // production (main.ts constructs both from the same pool), so this
                            // binding is always enforced on a real Grid. It is skipped only in
                            // legacy unit harnesses that wire a Brain store without a civic
                            // registry (they never carry real civic-DIDs). Enforced-when-present.
                            const civicStore = services?.civicDidStore;
                            const gridName = services?.gridName;
                            if (civicStore) {
                                // Fail closed if civicDidStore is wired without a gridName (P-FIREHOSE-AUTH-01).
                                if (!gridName) return null;
                                const civic = await civicStore.getByExistenceDid(gridName, iss);
                                if (!civic || civic.status !== 'active') {
                                    // D-V3-48 R-B1: not a citizen here — a visitor if the border
                                    // gave this existence-DID a live pass (found by DID; the Brain
                                    // carries none). Identity is `iss`, never the asserted `sub`.
                                    if (await liveVisitor(services?.passes, iss)) {
                                        return { did: iss, tier: 'visitor' };
                                    }
                                    return null;
                                }
                                if (civic.civicDid !== sub) {
                                    return null;
                                }
                            }
                            // D-36-09: Civic-DID revocation check still applies to the sub.
                            const didStore = services?.didStore;
                            if (didStore && (await didStore.isRevoked(sub))) return null;
                            // The heartbeat may renew only with the same binding that verified this bearer.
                            if (req.method === 'POST' && req.routeOptions?.url === '/api/v1/civic/presence'
                                && rec && services?.civicDidStore && !rec.revoked && rec.pqRebindKid == null
                                && typeof payload.exp === 'number' && Number.isSafeInteger(payload.exp)
                                && brainRegistrationDue(Math.floor(Date.now() / 1000), rec.expiresAt)) {
                                req.brainRenewalProof = { brainDid: iss, civicDid: sub, bearerExpiresAt: payload.exp, registration: rec };
                            }
                            // Brain token verified (and bound when the registry is wired) —
                            // civic_member tier with operatorDid = iss.
                            return { did: sub, tier: 'civic_member', operatorDid: iss };
                        }
                    }
                }
                // Brain token but brainTokenStore not wired, or sub doesn't parse →
                // fall through to the session-key path intentionally.
            }
        } catch {
            // Header peek failed or Brain-key verify failed — fall through to the session-key path.
        }

        // Step 1b: Civic-DID bearer JWT signed with the session key.
        try {
            const { payload } = await verifySession(token);
            const sub = payload.sub;
            if (typeof sub === 'string' && sub.length > 0 && ANY_DID_RE.test(sub)) {
                // D-36-09: revoked Civic-DID reverts to visitor tier (NOT hard-block).
                const didStore = services?.didStore;
                if (didStore) {
                    const revoked = await didStore.isRevoked(sub);
                    if (revoked) {
                        // Demote to anonymous — revoked civic DID loses write access
                        return null;
                    }
                }
                return { did: sub, tier: 'civic_member' };
            }
        } catch {
            // Invalid token — fall through to cookie check
        }
    }

    // Step 2: Portal session cookie (Human Visitor)
    // QA fix: this used ANY_DID_RE (did:<X>:noesis:*, the civic/biz/gov shape),
    // but a portal session cookie's `did` claim is always a human existence-DID
    // (did:noesis:human:* — DID_RE's shape, noesis as the SECOND segment, not
    // the third). ANY_DID_RE.test() on a human DID is always false, so this
    // branch could never resolve a Human Visitor from a real session cookie —
    // portal_session_required (and operatorScope, which depends on it) was
    // unusable end-to-end regardless of the cookie's Secure flag. DID_RE was
    // already imported for this exact purpose and never used.
    const cookies = req.cookies as Record<string, string | undefined> | undefined;
    const cookieToken = cookies?.[COOKIE_NAME];
    const passToken = cookies?.[PASS_COOKIE];
    if (cookieToken) {
        let sessionDid: string | null = null;
        try {
            const { payload } = await verifySession(cookieToken);
            const did = payload['did'];
            if (typeof did === 'string' && did.length > 0 && DID_RE.test(did)) sessionDid = did;
        } catch {
            // Invalid cookie — fall through to the pass / anonymous
        }
        if (sessionDid) {
            // A verified Portal session stays a Portal session whatever pass rides with it: the
            // inside gate reads the pass separately (gateContext). A pass is never a session.
            return { did: sessionDid, tier: 'human_visitor', operatorDid: sessionDid };
        }
    }

    // Step 2b (D-V3-48): a border pass on its own — the bearer is the DID it was issued to.
    if (passToken && services?.passes) {
        try {
            const v = await services.passes.verifyPass(passToken);
            // No operatorDid: a pass is never a Portal session nor an operator identity (D-V3-36).
            if (v && (await liveVisitor(services.passes, v.did, passToken))) {
                return { did: v.did, tier: 'visitor' };
            }
        } catch {
            // No pass — anonymous
        }
    }

    // Step 3: Anonymous
    return null;
}

/**
 * D-V3-48: the context the inside gate judges. A signed-in person who also carries a live pass
 * of this Grid for the SAME DID is a visitor at the gate; every other context is unchanged. This
 * never reaches a handler: req.didContext keeps the session (a pass is never a session).
 */
export async function gateContext(req: FastifyRequest, ctx: DIDContext | null | undefined, passes: TryDidServices['passes']): Promise<DIDContext | null> {
    if (!ctx) return null;
    if (ctx.tier !== 'human_visitor') return ctx;
    const token = (req.cookies as Record<string, string | undefined> | undefined)?.[PASS_COOKIE];
    if (token && (await liveVisitor(passes, ctx.did, token))) return { did: ctx.did, tier: 'visitor' };
    return ctx;
}
