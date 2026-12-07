/**
 * D-PQC-09 (post-quantum plan P3) — a Brain's ML-KEM-768 key for hybrid whispers and P2P offers.
 *
 * POST /api/v1/brain/token/register-kem — PUBLIC (outside, like register-pq): binds the key once.
 *   Body: { brain_did, kem_public_key_jwk: {kty: AKP, alg: ML-KEM-768, pub}, issued_at,
 *           signature (Ed25519, bound brain key), signature_pq (ML-DSA-44, required once bound) }
 *   over JSON.stringify({purpose: 'noesis-brain-kem-key-v1', brain_did, kem_public_key_jwk, issued_at}).
 *   200 bound (or the same key again) · 400 invalid_request · 401 stale_registration /
 *   invalid_signature / invalid_signature_pq · 403 brain_not_registered / brain_revoked ·
 *   409 kem_key_already_bound / pq_key_not_bound (D-SEC-13: a pin waits for its ML-DSA key) · 503 no store. No audit event (as register-pq): a log line.
 *
 * GET /api/v1/brain/keys/:did — the key directory (inside, public policy): a Brain's Ed25519 key
 *   and its ML-KEM-768 key, by its Nous DID or by its Civic-DID. A sender takes a peer's KEM key
 *   from here only (never from the peer). 200 {brain_did, public_key_jwk, kem_public_key_jwk|null}
 *   · 400 invalid_did · 404 unknown_brain (none, or revoked) · 503 no store.
 *
 * The rules are pure functions in ../brain-kem-key.ts (P-KEMPQ-03..05).
 */
import type { FastifyInstance } from 'fastify';
import type { GridServices } from '../server.js';
import { isKemJwk, verifyDetached } from '../../crypto/suite.js';
import { decideKemBind, KEM_BIND_PURPOSE } from '../brain-kem-key.js';
import { NOUS_OR_SYSTEM_DID_RE as BRAIN_DID_RE, CIVIC_DID_RE } from '../../util/id-patterns.js';

/** The Nous DID a directory lookup names: itself, or the existence DID of a Civic-DID. */
export async function brainDidOf(services: GridServices, did: string): Promise<string | null> {
    if (BRAIN_DID_RE.test(did)) return did;
    if (CIVIC_DID_RE.test(did)) return (await services.civicDidStore?.get(services.gridName, did))?.existenceDid ?? null;
    return null;
}

/** True when the Brain behind `did` (Nous DID or Civic-DID) has an ML-KEM-768 key bound. */
export async function kemBoundFor(services: GridServices, did: string): Promise<boolean> {
    const store = services.brainTokenStore;
    if (!store) return false;
    const brainDid = await brainDidOf(services, did);
    if (!brainDid) return false;
    const rec = await store.getByDid(brainDid);
    return rec !== null && rec.kemPublicKeyJwk !== undefined && rec.kemPublicKeyJwk !== null;
}

export async function registerBrainKemRoutes(app: FastifyInstance, services: GridServices): Promise<void> {
    app.post<{ Body: Record<string, unknown> }>('/api/v1/brain/token/register-kem', async (req, reply) => {
        const store = services.brainTokenStore;
        if (!store) return reply.code(503).send({ error: 'brain_token_store_unavailable' });
        const body = (req.body ?? {}) as Record<string, unknown>;
        const brain_did = body['brain_did'];
        const sent = body['kem_public_key_jwk'];
        const issued_at = body['issued_at'];
        const signature = body['signature'];
        const signature_pq = body['signature_pq'];
        if (typeof brain_did !== 'string' || !BRAIN_DID_RE.test(brain_did) || typeof issued_at !== 'number'
            || typeof signature !== 'string' || (signature_pq !== undefined && typeof signature_pq !== 'string')
            || !isKemJwk(sent)) {
            return reply.code(400).send({ error: 'invalid_request' });
        }
        // Only these three members are signed and stored, in this order (isKemJwk allows no others).
        const kem_public_key_jwk = { kty: sent.kty, alg: sent.alg, pub: sent.pub };
        const message = Buffer.from(JSON.stringify({ purpose: KEM_BIND_PURPOSE, brain_did, kem_public_key_jwk, issued_at }), 'utf8');
        const rec = await store.getByDid(brain_did);
        const verdict = decideKemBind({
            rec,
            nowS: Math.floor(Date.now() / 1000),
            issuedAt: issued_at,
            edOk: rec !== null && verifyDetached('brain', rec.publicKeyJwk, message, signature),
            pqOk: rec !== null && typeof signature_pq === 'string' && !!rec.pqPublicKeyJwk
                && verifyDetached('brain-token', rec.pqPublicKeyJwk, message, signature_pq),
            pub: kem_public_key_jwk.pub,
        });
        if (verdict.kind === 'refuse') return reply.code(verdict.status).send({ error: verdict.error });
        if (verdict.kind === 'bind' && !(await store.bindKemKey(brain_did, kem_public_key_jwk))) {
            // Lost a race with another binding (or a revoke): answer by what is stored now.
            const now = await store.getByDid(brain_did);
            if (!now || now.revoked || now.kemPublicKeyJwk?.['pub'] !== kem_public_key_jwk.pub) {
                return reply.code(409).send({ error: 'kem_key_already_bound' });
            }
        }
        req.log.info({ event: 'brain_token.kem_key_bound', brain_did, again: verdict.kind === 'same' });
        return reply.code(200).send({ ok: true, brain_did, suite: 'ml-kem-768' });
    });

    app.get<{ Params: { did: string } }>('/api/v1/brain/keys/:did', async (req, reply) => {
        const store = services.brainTokenStore;
        if (!store) return reply.code(503).send({ error: 'brain_token_store_unavailable' });
        const { did } = req.params;
        if (!BRAIN_DID_RE.test(did) && !CIVIC_DID_RE.test(did)) return reply.code(400).send({ error: 'invalid_did' });
        const brainDid = await brainDidOf(services, did);
        const rec = brainDid ? await store.getByDid(brainDid) : null;
        if (!rec || rec.revoked) return reply.code(404).send({ error: 'unknown_brain' });
        return reply.code(200).send({
            brain_did: rec.brainDid,
            public_key_jwk: rec.publicKeyJwk,
            kem_public_key_jwk: rec.kemPublicKeyJwk ?? null,
        });
    });
}
