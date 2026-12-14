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
 *
 * D-PQC-06: POST /api/v1/brain/token/register-pq — PUBLIC — binds the Brain's ML-DSA-44
 * bearer-token key once, next to its Ed25519 key; from then on its bearer tokens verify only
 * under the ML-DSA key (api/brain-bearer-key.ts, P-BRAINPQ-01/02).
 */

import { createHash, createPrivateKey, createPublicKey } from 'node:crypto';
import { verifyDetached, isRoleJwk, kidOf } from '../../crypto/suite.js';
import { decidePqBind, PQ_BIND_PURPOSE } from '../brain-bearer-key.js';
import type { FastifyInstance } from 'fastify';
import type { GridServices } from '../server.js';
import { brainRegistrationEnd, type BrainTokenStore, type FirstKeyAllowance } from '../../db/stores/brain-token-store.js';
import { NousRegistrationStore } from '../../portal-workflows/nous-registration-store.js';
import { claimBrainWithinQuota } from '../../operator/data/operator-brain-store.js';
import { getQuotaLimit } from '../../operator/data/operator-quota-store.js';
import { NOUS_OR_SYSTEM_DID_RE as BRAIN_DID_RE, CIVIC_DID_RE } from '../../util/id-patterns.js';
import { admitVerified, type RefusalReason } from '../../immigration/border.js';
import { notify } from '../../operator-services/notifications.js';

function currentTick(services: GridServices): number {
    return services.clock?.state?.tick ?? 0;
}

/** The signature of `message` by the Brain key `publicKeyJwk` (suite: crypto/suite.ts role `brain`). False on any error. */
function verifyEd25519Sig(publicKeyJwk: Record<string, unknown>, message: Buffer, signatureB64url: string): boolean {
    return verifyDetached('brain', publicKeyJwk, message, signatureB64url);
}

/** PKCS#8 DER prefix of a raw 32-byte Ed25519 seed (RFC 8410). */
const ED25519_PKCS8_PREFIX = Buffer.from('302e020100300506032b657004220420', 'hex');

/**
 * D-PQC-01 — the Ed25519 public key (JWK `x`) that anyone can compute from a DID: the key of
 * seed SHA-256(UTF-8(did)). The Brain used it as a fallback signing key until 2026-12-05
 * (finding F-2 of the post-quantum analysis); since the DID is public, a token signed with it
 * proves nothing. The register route refuses it.
 */
export function didDerivedEd25519X(did: string): string {
    const seed = createHash('sha256').update(did, 'utf8').digest();
    const priv = createPrivateKey({ key: Buffer.concat([ED25519_PKCS8_PREFIX, seed]), format: 'der', type: 'pkcs8' });
    return createPublicKey(priv).export({ format: 'jwk' }).x as string;
}

export type FirstRegistrationVerdict =
    | { readonly kind: 'enrolled' }
    | { readonly kind: 'registered' }
    | { readonly kind: 'allowed'; readonly pqKid: string | null }
    | { readonly kind: 'refuse'; readonly status: 403; readonly error: 'brain_key_not_enrolled' | 'brain_key_not_allowed' };

/**
 * P-FIRSTKEY-02, the decision itself (pure): may this key (`x`, the JWK `x` it signed with) register
 * a citizen's Brain? `enrolledX`: the Brain key its Civic-DID was issued to (D-V3-39), null for a
 * Civic-DID issued without one. `rowExists`: the Brain already has a token row (registering again
 * changes nothing, D-SEC-05). `allowance`: the first key a tier-5 administrator allowed (D-SEC-13).
 * A Civic-DID with a key takes only that key, as before; one without takes, for its first row, only
 * the key the administrator allowed — never whoever comes first.
 */
export function decideFirstRegistration(i: {
    readonly enrolledX: string | null;
    readonly rowExists: boolean;
    readonly allowance: FirstKeyAllowance | null;
    readonly x: unknown;
}): FirstRegistrationVerdict {
    if (i.enrolledX !== null) {
        return i.x === i.enrolledX ? { kind: 'enrolled' } : { kind: 'refuse', status: 403, error: 'brain_key_not_enrolled' };
    }
    if (i.rowExists) return { kind: 'registered' };
    if (i.allowance !== null && i.x === i.allowance.x) return { kind: 'allowed', pqKid: i.allowance.pqKid };
    return { kind: 'refuse', status: 403, error: 'brain_key_not_allowed' };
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
    signaturePq?: unknown,
): Promise<{ status: number; body: Record<string, unknown> } | null> {
    const immigration = services.immigration;
    if (!immigration) return null;
    const existing = await store.getByDid(brainDid);
    if (!existing || existing.revoked) return null;
    // D-SEC-13 (P-BORDERPQ-01): pre-bind lockout while first-key PQ thumbprint is pinned.
    if (existing.pqPublicKeyJwk == null && typeof existing.pqRebindKid === 'string') {
        return { status: 403, body: { error: 'pq_key_required' } };
    }
    const boundX = (existing.publicKeyJwk as { x?: unknown }).x;
    if (typeof boundX !== 'string' || boundX !== jwk['x']) {
        return { status: 403, body: { error: 'brain_key_not_enrolled' } };
    }
    const message = Buffer.from(JSON.stringify(canonical), 'utf8');
    let replaySig = signature;
    if (existing.pqPublicKeyJwk != null) {
        // D-PQC-06 (P-BORDERPQ-01): once PQ key is bound, require valid post-quantum signature;
        // classical downgrade is strictly refused.
        const pqSig = typeof signaturePq === 'string' && signaturePq.length > 0 ? signaturePq : signature;
        if (!verifyDetached('brain-token', existing.pqPublicKeyJwk, message, pqSig)) {
            return { status: 401, body: { error: 'invalid_signature' } };
        }
        replaySig = pqSig;
    } else if (!verifyEd25519Sig(jwk, message, signature)) {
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
    if (!immigration.registrations.firstUse(replaySig, (issuedAt + REGISTRATION_SKEW_S) * 1000)) {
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

            // D-PQC-01: a key computable from the public DID proves nothing — never bind it.
            if (jwk['x'] === didDerivedEd25519X(brain_did)) {
                return reply.code(403).send({ error: 'brain_key_derivable' });
            }

            // Verify civic_did is active in the registry (when store is wired)
            const civicStore = services.civicDidStore;
            let issuedPq: Record<string, unknown> | null = null;
            let firstKey: FirstRegistrationVerdict | null = null;
            if (civicStore) {
                const civicRecord = await civicStore.get(services.gridName, civic_did);
                if (!civicRecord || civicRecord.status !== 'active') {
                    // D-V3-48 Ruling R-B1: a Nous that is not a citizen here passes the border
                    // when its Brain registers. Only a key already bound to brain_did can prove it
                    // (this route never binds a new key for a non-citizen); then `admit` decides.
                    const visitor = await admitNonCitizenBrain(services, store, brain_did, jwk, {
                        brain_did, civic_did, public_key_jwk, issued_at, expires_at,
                    }, signature, body['signature_pq']);
                    if (visitor === null) return reply.code(403).send({ error: 'civic_did_not_active' });
                    return reply.code(visitor.status).send(visitor.body);
                }
                // SECURITY 2026-12-01: the citizenship must be this Brain's own Nous. Without it, anyone
                // holding any active Civic-DID (a person's included) could bind their key to a Nous
                // brain_did no Brain had registered yet, and then act as that Nous.
                if (civicRecord.existenceDid !== brain_did) {
                    return reply.code(403).send({ error: 'civic_did_not_this_nous' });
                }
                // D-V3-39: when the Civic-DID was issued to an enrolled Brain key, only that
                // key may register the Brain token. D-SEC-13: when it was issued without one, the
                // first registration takes only the key a tier-5 administrator allowed (the Nous
                // existence DID is public, so first-come would let anyone bind their own key).
                const enrolledX = (civicRecord.existencePublicKeyJwk as { x?: unknown } | null | undefined)?.x;
                const enrolled = typeof enrolledX === 'string' ? enrolledX : null;
                const rowExists = enrolled === null && (await store.getByDid(brain_did)) !== null;
                firstKey = decideFirstRegistration({
                    enrolledX: enrolled,
                    rowExists,
                    allowance: enrolled === null && !rowExists ? await store.getFirstKeyAllowance(brain_did) : null,
                    x: jwk['x'],
                });
                if (firstKey.kind === 'refuse') {
                    // D-SITE-03: tell the administrators a Brain waits for an allowance (once a day per Nous).
                    if (firstKey.error === 'brain_key_not_allowed') void notify(services, 'brain_key.requested', { brain_did, reason: 'first_key' }, { dedupeKey: `brain_key.first_key:${brain_did}:${new Date().toISOString().slice(0, 10)}` });
                    return reply.code(firstKey.status).send({ error: firstKey.error });
                }
                // D-PQC-07: issued on the hybrid oath — the token row starts with that ML-DSA key bound.
                issuedPq = civicRecord.existencePqPublicKeyJwk ?? null;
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
            const registeredAt = Math.floor(Date.now() / 1000);
            // A captured old proof cannot initialize a new six-month term.
            if (!Number.isSafeInteger(issued_at) || !Number.isSafeInteger(expires_at)
                || Math.abs(issued_at - registeredAt) > REGISTRATION_SKEW_S
                || expires_at <= Math.max(issued_at, registeredAt)) {
                return reply.code(400).send({ error: 'stale_request' });
            }
            const rec = {
                brainDid: brain_did,
                publicKeyJwk: jwk,
                pqPublicKeyJwk: issuedPq,
                issuedAt: registeredAt,
                expiresAt: brainRegistrationEnd(registeredAt),
                revoked: false,
                operatorDid: null,
            };
            if (firstKey?.kind === 'allowed') {
                // D-SEC-13: inserted only while the allowance still names this key (one statement),
                // with its ML-DSA thumbprint pinned; the allowance is used up. A row that appeared
                // meanwhile is answered like every re-registration.
                if (!(await store.insertFirstKey(rec, jwk['x'] as string)) && (await store.getByDid(brain_did)) === null) {
                    return reply.code(403).send({ error: 'brain_key_not_allowed' });
                }
            } else {
                await store.insert(rec);
            }

            // D-V3-39: the approved Portal registration already names this Nous's sponsor, so
            // ownership is bound here rather than left to a separate first-come claim. The
            // brain-process quota (D-39-06) still applies; over quota the Brain stays unclaimed.
            if (services.pool) {
                const pool = services.pool;
                const sponsor = await new NousRegistrationStore(pool, services.audit)
                    .approvedSponsor(services.gridName, brain_did);
                if (sponsor) {
                    const limit = await getQuotaLimit(pool, services.gridName, sponsor);
                    await claimBrainWithinQuota(pool, services.gridName, sponsor, brain_did, limit);
                }
            }

            // Structured log (no audit event — Phase 38 allowlist delta is 0)
            req.log.info({ event: 'brain_token.registered', brain_did, civic_did });

            return reply.code(200).send({ ok: true, brain_did, expires_at });
        },
    );

    // ── POST /api/v1/brain/token/register-pq (D-PQC-06) ──────────────────────
    // PUBLIC (ROUTE_DID_POLICY 'public'): the body is signed twice over the same text
    //   JSON.stringify({ purpose, brain_did, pq_public_key_jwk: {kty, alg, pub}, issued_at })
    // by the Brain's bound Ed25519 key (`signature`) and by the new ML-DSA-44 key (`signature_pq`).
    app.post<{ Body: Record<string, unknown> }>(
        '/api/v1/brain/token/register-pq',
        async (req, reply) => {
            const store = services.brainTokenStore;
            if (!store) return reply.code(503).send({ error: 'brain_token_store_unavailable' });
            const body = (req.body ?? {}) as Record<string, unknown>;
            const brain_did = body['brain_did'];
            const sent = body['pq_public_key_jwk'] as Record<string, unknown> | null | undefined;
            const issued_at = body['issued_at'];
            const signature = body['signature'];
            const signature_pq = body['signature_pq'];
            if (typeof brain_did !== 'string' || !BRAIN_DID_RE.test(brain_did)
                || typeof sent !== 'object' || sent === null || typeof issued_at !== 'number'
                || typeof signature !== 'string' || typeof signature_pq !== 'string') {
                return reply.code(400).send({ error: 'invalid_request' });
            }
            // Only these three members are signed and stored, in this order.
            const pq_public_key_jwk = { kty: sent['kty'], alg: sent['alg'], pub: sent['pub'] };
            if (!isRoleJwk('brain-token', pq_public_key_jwk) || Object.keys(sent).length !== 3) {
                return reply.code(400).send({ error: 'invalid_request' });
            }
            const message = Buffer.from(JSON.stringify({ purpose: PQ_BIND_PURPOSE, brain_did, pq_public_key_jwk, issued_at }), 'utf8');
            const rec = await store.getByDid(brain_did);
            const kid = await kidOf(pq_public_key_jwk as Parameters<typeof kidOf>[0]);
            const verdict = decidePqBind({
                rec,
                nowS: Math.floor(Date.now() / 1000),
                issuedAt: issued_at,
                edOk: rec !== null && verifyEd25519Sig(rec.publicKeyJwk, message, signature),
                pqOk: verifyDetached('brain-token', pq_public_key_jwk, message, signature_pq),
                pub: pq_public_key_jwk.pub as string,
                kid,
            });
            if (verdict.kind === 'refuse') {
                // D-SITE-03: both signatures held and a key is bound: the Brain lost its key and asks for a rebind.
                if (verdict.error === 'pq_key_already_bound') void notify(services, 'brain_key.requested', { brain_did, reason: 'pq_rebind' }, { dedupeKey: `brain_key.pq_rebind:${brain_did}:${new Date().toISOString().slice(0, 10)}` });
                return reply.code(verdict.status).send({ error: verdict.error });
            }
            if (verdict.kind === 'bind' && !(await store.bindPqKey(brain_did, pq_public_key_jwk, kid))) {
                // Lost a race with another binding (or a revoke): answer by what is stored now.
                const now = await store.getByDid(brain_did);
                if (!now || now.revoked || now.pqPublicKeyJwk?.['pub'] !== pq_public_key_jwk.pub) {
                    return reply.code(409).send({ error: 'pq_key_already_bound' });
                }
            }
            req.log.info({ event: 'brain_token.pq_key_bound', brain_did, again: verdict.kind === 'same', replaced: verdict.kind === 'bind' && !!rec?.pqPublicKeyJwk });
            return reply.code(200).send({ ok: true, brain_did, suite: 'ml-dsa-44' });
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
