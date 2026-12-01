/**
 * Phase 38 WIRE-02 — Brain bearer-token registration + revocation routes.
 *
 * Two endpoints:
 *   POST /api/v1/brain/token/register  — PUBLIC (existence-key signature gate in handler)
 *   POST /api/v1/brain/token/revoke    — government_only (onRequest hook enforces policy)
 *
 * Registration mirrors the Phase 37 REG-01 pattern: the request body carries an
 * Ed25519 signature over the canonical message so the route can be public while
 * still being cryptographically authenticated.
 *
 * Canonical message for the signature (UTF-8 of JSON.stringify with fixed key order):
 *   JSON.stringify({ brain_did, civic_did, public_key_jwk, issued_at, expires_at })
 *
 * Verification uses Node.js built-in crypto (KeyObject from JWK, verify(null, ...))
 * so no extra npm packages are needed.
 */

import { createPublicKey, verify as cryptoVerify } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { GridServices } from '../server.js';
import type { BrainTokenStore } from '../../db/stores/brain-token-store.js';
import { NousRegistrationStore } from '../../portal-workflows/nous-registration-store.js';
import { setOwner, countActiveByOperator } from '../../operator/data/operator-brain-store.js';
import { getQuotaLimit } from '../../operator/data/operator-quota-store.js';
import { NOUS_OR_SYSTEM_DID_RE as BRAIN_DID_RE, CIVIC_DID_RE } from '../../util/id-patterns.js';
import { admitVerified, type RefusalReason } from '../../immigration/border.js';

function currentTick(services: GridServices): number {
    return services.clock?.state?.tick ?? 0;
}

/**
 * Verify that `signatureB64url` is the Ed25519 signature of `message`
 * produced by the private key whose public component is the Ed25519 JWK
 * `{ kty:"OKP", crv:"Ed25519", x:"<b64url>" }`.
 *
 * Uses Node.js built-in crypto.verify (available from Node 15+, well-tested on 18+).
 * Returns false on any error (invalid JWK, wrong key type, bad signature).
 */
function verifyEd25519Sig(
    publicKeyJwk: Record<string, unknown>,
    message: Buffer,
    signatureB64url: string,
): boolean {
    try {
        if (
            publicKeyJwk['kty'] !== 'OKP' ||
            publicKeyJwk['crv'] !== 'Ed25519' ||
            typeof publicKeyJwk['x'] !== 'string'
        ) {
            return false;
        }

        // createPublicKey accepts { key: jwk, format: 'jwk' } directly (Node 15+)
        // Use 'unknown as ...' to satisfy the TypeScript overload for JsonWebKeyInput
        const jwkInput = {
            key: {
                kty: publicKeyJwk['kty'] as string,
                crv: publicKeyJwk['crv'] as string,
                x: publicKeyJwk['x'] as string,
            },
            format: 'jwk' as const,
        };
        const keyObject = createPublicKey(jwkInput as unknown as import('node:crypto').JsonWebKeyInput);

        const sigBuf = Buffer.from(signatureB64url, 'base64url');
        // crypto.verify(algo, data, key, signature) — null algo → uses key type algorithm
        return cryptoVerify(null, message, keyObject, sigBuf);
    } catch {
        return false;
    }
}

/** How far a Brain's issued_at may be from the Grid clock, in seconds (a replay window). */
const REGISTRATION_SKEW_S = 300;

const REFUSAL_STATUS: Record<RefusalReason, number> = {
    bad_proof: 401, frozen: 409, lookup_failed: 503,
    unknown_did: 403, exiled: 403, foreign_unconfirmed: 403, not_permitted: 403,
};

/**
 * R-B1 — the border for a non-citizen Nous's Brain. Returns null when there is no bound key to
 * prove with (the caller answers as before: civic_did_not_active). The signed registration body is
 * the proof: it must verify under the key already registered for brain_did. Nothing is inserted;
 * the Brain's JWT then resolves to tier 'visitor' through the pass found by its DID (tryDid).
 */
async function admitNonCitizenBrain(
    services: GridServices,
    store: BrainTokenStore,
    brainDid: string,
    jwk: Record<string, unknown>,
    canonical: Record<string, unknown>,
    signature: string,
): Promise<{ status: number; body: Record<string, unknown> } | null> {
    const immigration = services.immigration;
    if (!immigration) return null;
    const existing = await store.getByDid(brainDid);
    if (!existing || existing.revoked) return null;
    const boundX = (existing.publicKeyJwk as { x?: unknown }).x;
    if (typeof boundX !== 'string' || boundX !== jwk['x']) {
        return { status: 403, body: { error: 'brain_key_not_enrolled' } };
    }
    if (!verifyEd25519Sig(jwk, Buffer.from(JSON.stringify(canonical), 'utf8'), signature)) {
        return { status: 401, body: { error: 'invalid_signature' } };
    }
    // A registration body is a proof once: issued within the last REGISTRATION_SKEW_S (and not
    // ahead of now by more), unexpired, and never seen before — a replay cannot mint passes.
    const nowS = Math.floor(immigration.now() / 1000);
    const issuedAt = canonical['issued_at'] as number;
    const expiresAt = canonical['expires_at'] as number;
    if (!Number.isFinite(issuedAt) || !Number.isFinite(expiresAt)
        || Math.abs(nowS - issuedAt) > REGISTRATION_SKEW_S || expiresAt <= nowS) {
        return { status: 401, body: { error: 'stale_registration' } };
    }
    if (!immigration.registrations.firstUse(signature, (issuedAt + REGISTRATION_SKEW_S) * 1000)) {
        return { status: 401, body: { error: 'registration_replayed' } };
    }
    const isPrivate = (): boolean =>
        services.gridRegistry?.get(services.gridName.toLowerCase())?.visibility === 'private';
    const result = await admitVerified(brainDid, immigration.borderDeps(isPrivate));
    if (result.status === 'citizen') return null; // a citizen registers with its own Civic-DID
    if (result.status === 'refused') {
        return { status: REFUSAL_STATUS[result.reason], body: { error: 'immigration_refused', reason: result.reason } };
    }
    return {
        status: 200,
        body: { ok: true, brain_did: brainDid, expires_at: canonical['expires_at'], tier: 'visitor', pass_expires_at: result.expiresAt },
    };
}

export type BrainRegistrationRefusal = 'not_your_civic_did' | 'brain_key_not_enrolled';

/**
 * P-BRAINKEY-01 / P-BRAINKEY-02 — may `keyX` be registered as the Brain key of `brainDid` under a
 * Civic-DID whose record names `civicExistenceDid`? Returns null to go on, or the refusal.
 *
 *   1. The Civic-DID must be this Nous's own (its record's existence DID is `brainDid`) — never a
 *      person's or another Nous's.
 *   2. The key must be the one already bound to this Nous, taken from the first source that has
 *      one: the key enrolled on the Civic-DID, the key on the approved registration, the key
 *      already registered. With no source, the registration is refused.
 */
export function decideBrainRegistration(p: {
    readonly brainDid: string;
    readonly civicExistenceDid: string;
    readonly keyX: unknown;
    readonly enrolledX: string | null;
    readonly approvedX: string | null;
    readonly registeredX: string | null;
}): BrainRegistrationRefusal | null {
    if (p.civicExistenceDid !== p.brainDid) return 'not_your_civic_did';
    const bound = p.enrolledX ?? p.approvedX ?? p.registeredX;
    if (bound === null || typeof p.keyX !== 'string' || p.keyX !== bound) return 'brain_key_not_enrolled';
    return null;
}

export async function registerBrainTokenRoutes(
    app: FastifyInstance,
    services: GridServices,
): Promise<void> {
    // ── POST /api/v1/brain/token/register ────────────────────────────────────
    // PUBLIC — ROUTE_DID_POLICY entry is 'public'; signature verification is
    // inside the handler via the existence-key signed request body.
    app.post<{ Body: Record<string, unknown> }>(
        '/api/v1/brain/token/register',
        async (req, reply) => {
            const store = services.brainTokenStore;
            if (!store) return reply.code(503).send({ error: 'brain_token_store_unavailable' });

            const body = (req.body ?? {}) as Record<string, unknown>;
            const brain_did = body['brain_did'];
            const civic_did = body['civic_did'];
            const public_key_jwk = body['public_key_jwk'];
            const issued_at = body['issued_at'];
            const expires_at = body['expires_at'];
            const signature = body['signature'];

            // Shape validation — all fields must be present and well-typed
            if (typeof brain_did !== 'string' || !BRAIN_DID_RE.test(brain_did)) {
                return reply.code(400).send({ error: 'invalid_request' });
            }
            if (typeof civic_did !== 'string' || !CIVIC_DID_RE.test(civic_did)) {
                return reply.code(400).send({ error: 'invalid_request' });
            }
            if (typeof public_key_jwk !== 'object' || public_key_jwk === null) {
                return reply.code(400).send({ error: 'invalid_request' });
            }
            if (typeof issued_at !== 'number') {
                return reply.code(400).send({ error: 'invalid_request' });
            }
            if (typeof expires_at !== 'number') {
                return reply.code(400).send({ error: 'invalid_request' });
            }
            if (typeof signature !== 'string' || signature.length === 0) {
                return reply.code(400).send({ error: 'invalid_request' });
            }

            const jwk = public_key_jwk as Record<string, unknown>;

            // Verify civic_did is active in the registry (when store is wired)
            const civicStore = services.civicDidStore;
            if (civicStore) {
                const civicRecord = await civicStore.get(services.gridName, civic_did);
                if (!civicRecord || civicRecord.status !== 'active') {
                    // D-V3-48 Ruling R-B1: a Nous that is not a citizen here passes the border
                    // when its Brain registers. Only a key already bound to brain_did can prove it
                    // (this route never binds a new key for a non-citizen); then `admit` decides.
                    const visitor = await admitNonCitizenBrain(services, store, brain_did, jwk, {
                        brain_did, civic_did, public_key_jwk, issued_at, expires_at,
                    }, signature);
                    if (visitor === null) return reply.code(403).send({ error: 'civic_did_not_active' });
                    return reply.code(visitor.status).send(visitor.body);
                }
                // SECURITY 2026-11-30 (D-SEC-09, P-BRAINKEY-01/02): the signature below proves only
                // that the caller holds the key it submits, and a Nous's DID and Civic-DID are
                // public. So the Civic-DID must be this Nous's own, and the key must be one already
                // bound to this Nous — the key enrolled on its Civic-DID (D-V3-39), else the key on
                // its approved registration, else the key already registered. With nothing bound,
                // nothing is registered: there is no first-come binding.
                const enrolledX = (civicRecord.existencePublicKeyJwk as { x?: unknown } | null | undefined)?.x;
                const keyX = (id: unknown): string | null => (typeof id === 'string' && id.length > 0 ? id : null);
                const approvedX = keyX(enrolledX) === null && services.pool
                    ? await new NousRegistrationStore(services.pool, services.audit).approvedBrainKey(services.gridName, brain_did)
                    : null;
                const registered = await store.getByDid(brain_did);
                const refusal = decideBrainRegistration({
                    brainDid: brain_did,
                    civicExistenceDid: civicRecord.existenceDid,
                    keyX: jwk['x'],
                    enrolledX: keyX(enrolledX),
                    approvedX: keyX(approvedX),
                    registeredX: keyX((registered?.publicKeyJwk as { x?: unknown } | undefined)?.x),
                });
                if (refusal !== null) {
                    return reply.code(403).send({ error: refusal });
                }
            }

            // Verify Ed25519 signature over the canonical message.
            // Canonical message: JSON.stringify with keys in exact order:
            //   { brain_did, civic_did, public_key_jwk, issued_at, expires_at }
            const canonicalMessage = Buffer.from(
                JSON.stringify({ brain_did, civic_did, public_key_jwk, issued_at, expires_at }),
                'utf8',
            );

            const sigValid = verifyEd25519Sig(jwk, canonicalMessage, signature);
            if (!sigValid) {
                return reply.code(401).send({ error: 'invalid_signature' });
            }

            // SECURITY 2026-07-10 (D-SEC-05): this route is PUBLIC and only proves the
            // caller holds the key it just submitted — NOT that it controls brain_did.
            // It must therefore be FIRST-REGISTRATION-ONLY (INSERT IGNORE): it may never
            // overwrite an existing brain_did's key (key-hijack) nor clear a prior
            // revocation (upsert reset revoked=0, defeating the government_only court-order
            // revoke, D-V3-18). insert() no-ops when the row exists, so a re-registration
            // attempt against a known brain_did changes nothing (idempotent same-key boot
            // re-register still returns 200; a different-key hijack silently no-ops).
            // Authenticated key ROTATION / re-admission must go through a Portal-gated path
            // (follow-up), never this anonymous route.
            // operatorDid is not set by the insert (D-39-01): it is bound just below from the
            // approved Portal registration (D-V3-39), or claimed via POST /api/v1/operator/me/brains.
            await store.insert({
                brainDid: brain_did,
                publicKeyJwk: jwk,
                issuedAt: issued_at,
                expiresAt: expires_at,
                revoked: false,
                operatorDid: null,
            });

            // D-V3-39: the approved Portal registration already names this Nous's sponsor, so
            // ownership is bound here rather than left to a separate first-come claim. The
            // brain-process quota (D-39-06) still applies; over quota the Brain stays unclaimed.
            if (services.pool) {
                const pool = services.pool;
                const sponsor = await new NousRegistrationStore(pool, services.audit)
                    .approvedSponsor(services.gridName, brain_did);
                if (sponsor
                    && await countActiveByOperator(pool, services.gridName, sponsor) < await getQuotaLimit(pool, services.gridName, sponsor)) {
                    await setOwner(pool, services.gridName, sponsor, brain_did);
                }
            }

            // Structured log (no audit event — Phase 38 allowlist delta is 0)
            req.log.info({ event: 'brain_token.registered', brain_did, civic_did });

            return reply.code(200).send({ ok: true, brain_did, expires_at });
        },
    );

    // ── POST /api/v1/brain/token/revoke ──────────────────────────────────────
    // government_only — the onRequest hook (policy.ts) enforces this policy and
    // sets req.didContext.tier='government' before the handler runs.
    app.post<{ Body: Record<string, unknown> }>(
        '/api/v1/brain/token/revoke',
        async (req, reply) => {
            const store = services.brainTokenStore;
            if (!store) return reply.code(503).send({ error: 'brain_token_store_unavailable' });

            const body = (req.body ?? {}) as Record<string, unknown>;
            const brain_did = body['brain_did'];

            if (typeof brain_did !== 'string' || !BRAIN_DID_RE.test(brain_did)) {
                return reply.code(400).send({ error: 'invalid_request' });
            }

            const tick = currentTick(services);
            const updated = await store.revoke(brain_did, tick);
            if (!updated) {
                return reply.code(404).send({ error: 'unknown_brain_did' });
            }

            req.log.info({ event: 'brain_token.revoked', brain_did, tick });

            return reply.code(200).send({ ok: true, brain_did, revoked: true });
        },
    );
}

// Re-export BrainTokenStore for server.ts convenience
export type { BrainTokenStore };
