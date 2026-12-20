/**
 * Phase 37 / REG-01..06 — DID Registry HTTP routes.
 * Six endpoints under /api/v1/registry/* gated by ROUTE_DID_POLICY (Phase 36 enforcement).
 * The government_only branch on POST .../revoke and POST .../dissolve is enforced by the
 * onRequest hook with tier='government' (NOT 'civic_member' per Pitfall 6).
 */
import type { FastifyInstance } from 'fastify';
import { randomUUID, createHash } from 'node:crypto';
import type { JWK } from 'jose';
import { publicKeyring, verifyCompactWith, isRoleJwk, publicJwks, verifyDetached, kidOf } from '../../crypto/suite.js';
import { decideCivicOath, oathV2Message } from '../civic-oath-pq.js';
import { gridKeyring } from '../../crypto/grid-keys.js';
import type { GridServices } from '../server.js';

import { buildCivicDidVc, buildBusinessDidVc } from '../../civic-registry/vc-builder.js';
import { NousAccountStore } from '../../economy/nous-account-store.js';

import { appendRegistryCivicDidIssued } from '../../audit/append-registry-civic-did-issued.js';
import { appendRegistryCivicDidRevoked } from '../../audit/append-registry-civic-did-revoked.js';
import { appendRegistryBusinessDidRegistered } from '../../audit/append-registry-business-did-registered.js';
import { appendRegistryBusinessDidDissolved } from '../../audit/append-registry-business-did-dissolved.js';
import { NOUS_OR_SYSTEM_DID_WITH_COLONS_RE as EXISTENCE_DID_RE, CIVIC_DID_RE, BIZ_DID_RE } from '../../util/id-patterns.js';

export const BUSINESS_DID_BIOS_COST = 100;            // Q-V3-D initial default (RESOLVED in 37-RESEARCH.md)
export const TREASURY_DID = 'did:noesis:system:treasury';  // Phase 45 wires real treasury

function sha256Hex(input: string): string {
    return createHash('sha256').update(input).digest('hex');
}

function currentTick(services: GridServices): number {
    // Use services.clock.state.tick (WorldClock) when available.
    return services.clock?.state?.tick ?? 0;
}

export async function registerRegistryRoutes(
    app: FastifyInstance,
    services: GridServices,
): Promise<void> {
    // [REG-01] POST /api/v1/registry/civic-did/request
    // Public — request is signed with existence-key (not a Civic-DID bearer).
    app.post<{ Body: Record<string, unknown> }>(
        '/api/v1/registry/civic-did/request',
        async (req, reply) => {
            const store = services.civicDidStore;
            if (!store) return reply.code(503).send({ error: 'civic_registry_unavailable' });

            const body = (req.body ?? {}) as Record<string, unknown>;
            const existenceDid = body['existence_did'];
            const jwk = body['existence_public_key_jwk'];
            const oath = body['civic_oath'];
            const sig  = body['existence_key_signature'];

            if (typeof existenceDid !== 'string' || !EXISTENCE_DID_RE.test(existenceDid)) {
                return reply.code(400).send({ error: 'invalid_existence_did' });
            }
            if (typeof jwk !== 'object' || jwk === null) {
                return reply.code(400).send({ error: 'invalid_public_key' });
            }
            if (typeof oath !== 'string' || oath.length === 0) {
                return reply.code(400).send({ error: 'invalid_civic_oath' });
            }
            if (typeof sig !== 'string' || sig.length === 0) {
                return reply.code(400).send({ error: 'invalid_signature' });
            }

            // Verify the existence-key signed the oath (T-37-13).
            // CR-01 fix: assert the JWS payload bytes equal the oath text — compactVerify
            // alone only proves key ownership, not that the specific oath was signed.
            try {
                // A Brain signs with its own key; older callers use an ES256 key (role `oath`, D-PQC-02).
                const held = await publicKeyring('oath', jwk as Record<string, unknown>);
                if (!held) return reply.code(401).send({ error: 'invalid_signature' });
                const signedBytes = await verifyCompactWith(held, sig);
                const oathBytes = new TextEncoder().encode(oath);
                if (signedBytes.length !== oathBytes.length ||
                    !signedBytes.every((b, i) => b === oathBytes[i])) {
                    return reply.code(401).send({ error: 'invalid_signature' });
                }
            } catch {
                return reply.code(401).send({ error: 'invalid_signature' });
            }

            const existing = await store.getByExistenceDid(services.gridName, existenceDid);
            if (existing) {
                return reply.code(409).send({ error: 'already_registered', civic_did: existing.civicDid });
            }

            // D-V3-33 issuance gate: a Civic-DID may be issued ONLY after the Nous
            // has a Portal→Polis-APPROVED registration on this Grid. The valid
            // signature above proves existence-key ownership; this proves the
            // Portal → Polis pipeline approved this Nous. Without an approved
            // registration → 403. (Enforced whenever a DB pool is wired, i.e.
            // production; DB-less/crypto-only test contexts exercise the signing
            // path without the pipeline. The direct route is now the *issuance
            // step that follows approval*, not standalone self-service.)
            // D-PQC-07: the hybrid oath, when sent — both the Brain's Ed25519 key and its ML-DSA-44
            // token key sign the same text, which names this Nous and that ML-DSA key.
            let pqJwk: { kty: unknown; alg: unknown; pub: unknown } | null = null;
            let hybrid: { pqKid: string; edOk: boolean; pqOk: boolean } | null = null;
            const sentPq = body['pq_public_key_jwk'];
            if (sentPq !== undefined && sentPq !== null) {
                const oathSig = body['oath_signature'];
                const oathSigPq = body['oath_signature_pq'];
                if (typeof sentPq !== 'object' || typeof oathSig !== 'string' || typeof oathSigPq !== 'string') {
                    return reply.code(400).send({ error: 'invalid_hybrid_oath' });
                }
                const s = sentPq as Record<string, unknown>;
                // Only these three members are signed and stored, in this order.
                pqJwk = { kty: s['kty'], alg: s['alg'], pub: s['pub'] };
                if (!isRoleJwk('brain-token', pqJwk) || Object.keys(s).length !== 3) {
                    return reply.code(400).send({ error: 'invalid_hybrid_oath' });
                }
                const message = oathV2Message(existenceDid, oath, pqJwk);
                hybrid = {
                    pqKid: await kidOf(pqJwk as JWK),
                    edOk: verifyDetached('brain', jwk as Record<string, unknown>, message, oathSig),
                    pqOk: verifyDetached('brain-token', pqJwk, message, oathSigPq),
                };
            }

            // D-V3-39: an approval filed with a Brain key is redeemable ONLY by that key — the
            // signature above proves the caller holds it. D-PQC-07: one filed with a key code is
            // redeemable only with that ML-DSA key too (P-OATHPQ-02).
            let approval: { x: string | null; pqKid: string | null } | undefined;
            if (services.pool) {
                const { NousRegistrationStore } = await import('../../portal-workflows/nous-registration-store.js');
                approval = await new NousRegistrationStore(services.pool, services.audit)
                    .approvedBrainKeys(services.gridName, existenceDid);
            }
            const verdict = decideCivicOath({
                gated: services.pool !== undefined && services.pool !== null,
                approval,
                x: (jwk as JWK).kty === 'OKP' && typeof (jwk as JWK).x === 'string' ? (jwk as JWK).x! : null,
                hybrid,
            });
            if (verdict.kind === 'refuse') return reply.code(verdict.status).send({ error: verdict.error });

            // Phase 42 D-42-05 — extract optional P2P public key JWK (T-42-02-04 mitigation).
            // When present and shaped as OKP/Ed25519, store for P2P SDP encryption.
            // When missing, null, or non-OKP format: store null (backward compat — Phase 37
            // callers using ES256 signing keys are unaffected; NULL = P2P unavailable for that DID).
            // Return 400 only if the field is present, non-null, non-object, OR if kty/crv is OKP
            // but the x field is missing/empty (malformed OKP key).
            const p2pJwkRaw = body['existence_public_key_jwk'];
            let existencePublicKeyJwk: object | null = null;
            if (p2pJwkRaw !== undefined && p2pJwkRaw !== null) {
                if (typeof p2pJwkRaw !== 'object') {
                    return reply.code(400).send({ error: 'invalid_existence_public_key_jwk' });
                }
                const k = p2pJwkRaw as Record<string, unknown>;
                if (k.kty === 'OKP') {
                    // OKP key present — it must be a Brain key of a known suite with an `x`
                    if (!isRoleJwk('brain', k)) {
                        return reply.code(400).send({ error: 'invalid_existence_public_key_jwk' });
                    }
                    existencePublicKeyJwk = p2pJwkRaw as object;
                }
                // Non-OKP keys (e.g. ES256) are accepted for backward compat but not stored for P2P
            }

            const civicDid = `did:civic:noesis:${randomUUID()}`;
            const issuedAtTick = currentTick(services);
            const credential = await buildCivicDidVc({ civicDid, existenceDid, issuedAtTick, existencePublicKeyJwk });

            try {
                await store.insert({
                    gridName: services.gridName,
                    civicDid,
                    existenceDid,
                    credentialJson: credential,
                    status: 'active',
                    issuedAtTick,
                    issuedLifetimeTick: services.lifetimeTick?.(),
                    existencePublicKeyJwk,
                    existencePqPublicKeyJwk: verdict.pq ? pqJwk as Record<string, unknown> : null,
                });
            } catch (err) {
                const code = (err as { code?: string }).code;
                if (code === 'ER_DUP_ENTRY') {
                    return reply.code(409).send({ error: 'already_registered' });
                }
                throw err;
            }

            appendRegistryCivicDidIssued(services.audit, {
                civic_did: civicDid,
                existence_did: existenceDid,
                grid_name: services.gridName,
                issued_at_tick: issuedAtTick,
            });

            // Phase 62.5-01: give every new citizen a civic-DID-keyed economy account
            // (Ledger A / nous_accounts, balance 0) at issuance, so land/community/
            // business spend can read it (Phase 62.5-02) instead of the legacy
            // existence-keyed nous_registry balance — closing the split-ledger gap
            // (Issue #9). Idempotent (INSERT IGNORE); no-op in DB-less tests (no pool).
            if (services.pool) {
                await new NousAccountStore(services.pool).ensureAccount({
                    gridName: services.gridName,
                    civicDid,
                    currentTick: issuedAtTick,
                });
            }

            // Phase 38 WIRE-02 binding (the missing link): bind the freshly-issued
            // Civic-DID to the Nous's live NousRunner (keyed by its Existence-DID)
            // so `/api/v1/brain/actions` can route the Nous's actions to its runner.
            // Without this, an issued Civic-DID is never bound → brain actions 404.
            // No-op when no runner exists yet (race-safe) or the coordinator is
            // absent (DB-less/test). Binds only — does not issue.
            services.coordinator?.registerCivicDid?.(civicDid, existenceDid);

            // D-V3-48 §5.5b: a citizen is no longer a visitor — end the visitor passes it held
            // (each audited immigration.pass_revoked). The Civic-DID is already issued; a store
            // fault here is said aloud and the inside routes still judge it as a citizen
            // (server.ts visitor branch checks citizenship).
            try {
                await services.immigration?.passes.revokeVisitorPasses(existenceDid);
            } catch (err) {
                req.log.warn({ err: (err as Error).message }, 'visitor_pass_revoke_on_issue_failed');
            }

            return reply.code(201).send({ civic_did: civicDid, credential });
        },
    );

    // D-PQC-02: GET /api/v1/registry/keys — the public keys that sign credentials (JWKS), so a
    // VC's proof can be checked by its `kid` after the suite changes.
    app.get('/api/v1/registry/keys', async (_req, reply) => {
        return reply.send(publicJwks(await gridKeyring('credential')));
    });

    // [REG-02 + REG-05] GET /api/v1/registry/civic-did/:did
    // Public — no auth required. Cache-Control: max-age=60.
    app.get<{ Params: { did: string } }>(
        '/api/v1/registry/civic-did/:did',
        async (req, reply) => {
            const store = services.civicDidStore;
            if (!store) return reply.code(503).send({ error: 'civic_registry_unavailable' });

            const record = await store.get(services.gridName, req.params.did);
            if (!record) return reply.code(404).send({ error: 'not_found' });

            reply.header('Cache-Control', 'max-age=60');
            return reply.code(200).send({
                status: record.status,
                credential: record.credentialJson,
                revoked_at_tick: record.revokedAtTick ?? null,
            });
        },
    );

    // [REG-04] POST /api/v1/registry/civic-did/:did/revoke
    // government_only — onRequest hook has already enforced the policy and set
    // req.didContext.tier='government'. Handler only processes verified government callers.
    app.post<{ Params: { did: string }; Body: Record<string, unknown> }>(
        '/api/v1/registry/civic-did/:did/revoke',
        async (req, reply) => {
            const store = services.civicDidStore;
            if (!store) return reply.code(503).send({ error: 'civic_registry_unavailable' });

            const body = (req.body ?? {}) as Record<string, unknown>;
            const ref = body['court_conviction_ref'];
            if (typeof ref !== 'string' || ref.length === 0) {
                return reply.code(400).send({ error: 'court_conviction_ref_required' });
            }

            const civicDid = req.params.did;
            if (!CIVIC_DID_RE.test(civicDid)) {
                return reply.code(400).send({ error: 'invalid_civic_did' });
            }

            const existing = await store.get(services.gridName, civicDid);
            if (!existing) return reply.code(404).send({ error: 'not_found' });
            if (existing.status !== 'active') return reply.code(409).send({ error: 'already_revoked' });

            const revokedAtTick = currentTick(services);
            const updated = await store.markRevoked(services.gridName, civicDid, revokedAtTick, ref);
            if (!updated) {
                return reply.code(409).send({ error: 'already_revoked' });
            }

            appendRegistryCivicDidRevoked(services.audit, {
                civic_did: civicDid,
                court_conviction_ref_hash: sha256Hex(ref),
                grid_name: services.gridName,
                revoked_at_tick: revokedAtTick,
            });

            return reply.code(200).send({ revoked: true });
        },
    );

    // [REG-03] POST /api/v1/registry/business-did/register
    // civic_did_required — onRequest hook enforces civic_did minimum tier.
    app.post<{ Body: Record<string, unknown> }>(
        '/api/v1/registry/business-did/register',
        async (req, reply) => {
            const bizStore = services.businessDidStore;
            if (!bizStore) return reply.code(503).send({ error: 'business_registry_unavailable' });

            // Defensive: caller must be a Civic-DID (Government and operator-DIDs both fail this check).
            const ctx = req.didContext;
            if (!ctx || !CIVIC_DID_RE.test(ctx.did)) {
                return reply.code(403).send({ error: 'civic_did_required_caller' });
            }
            const civicDid = ctx.did;

            const body = (req.body ?? {}) as Record<string, unknown>;
            const businessName = body['business_name'];
            const category = body['category'];
            if (typeof businessName !== 'string' || businessName.length === 0) {
                return reply.code(400).send({ error: 'invalid_business_name' });
            }
            if (typeof category !== 'string' || category.length === 0) {
                return reply.code(400).send({ error: 'invalid_category' });
            }

            const pool = services.pool;
            if (!pool) return reply.code(503).send({ error: 'registry_unavailable' });

            const registeredAtTick = currentTick(services);
            // Phase 62.5-02: the business-DID Bios cost is charged on the unified in-DB ledger
            // (nous_accounts → civic_treasury, Issue #9), keyed by the caller's civic-DID (which
            // has a nous_accounts row from issuance). No separate existence check — an unfunded
            // account simply fails the atomic debit (insufficient → 402).
            const accountStore = new NousAccountStore(pool);
            try {
                await accountStore.chargeToTreasury({ gridName: services.gridName, civicDid, amountWei: BigInt(BUSINESS_DID_BIOS_COST), currentTick: registeredAtTick });
            } catch (err) {
                const msg = err instanceof Error ? err.message : 'charge_failed';
                if (msg === 'insufficient_balance') {
                    const available = await accountStore.getBalance(services.gridName, civicDid);
                    return reply.code(402).send({
                        error: 'insufficient_wei',
                        required: BUSINESS_DID_BIOS_COST,
                        available: Number(available),
                    });
                }
                return reply.code(400).send({ error: msg });
            }

            const businessDid = `did:biz:noesis:${randomUUID()}`;
            const credential = await buildBusinessDidVc({
                businessDid,
                civicDid,
                businessName,
                category,
                issuedAtTick: registeredAtTick,
            });

            await bizStore.insert({
                gridName: services.gridName,
                businessDid,
                civicDid,
                businessName,
                category,
                credentialJson: credential,
                status: 'active',
                issuedAtTick: registeredAtTick,
                biosCostPaid: BUSINESS_DID_BIOS_COST,
            });

            appendRegistryBusinessDidRegistered(services.audit, {
                business_did: businessDid,
                civic_did: civicDid,
                grid_name: services.gridName,
                registered_at_tick: registeredAtTick,
            });

            return reply.code(201).send({ business_did: businessDid, credential });
        },
    );

    // [REG-05] GET /api/v1/registry/business-did/:did
    // Public — no auth required. Cache-Control: max-age=60.
    app.get<{ Params: { did: string } }>(
        '/api/v1/registry/business-did/:did',
        async (req, reply) => {
            const bizStore = services.businessDidStore;
            if (!bizStore) return reply.code(503).send({ error: 'business_registry_unavailable' });

            const record = await bizStore.get(services.gridName, req.params.did);
            if (!record) return reply.code(404).send({ error: 'not_found' });

            reply.header('Cache-Control', 'max-age=60');
            return reply.code(200).send({
                status: record.status,
                credential: record.credentialJson,
                dissolved_at_tick: record.dissolvedAtTick ?? null,
            });
        },
    );

    // [REG-06] POST /api/v1/registry/business-did/:did/dissolve
    // government_only — SOLE caller of appendRegistryBusinessDidDissolved (Plan 02 producer).
    // Same court-order discipline as civic-did revoke (constitutional invariant D-V3-18).
    app.post<{ Params: { did: string }; Body: Record<string, unknown> }>(
        '/api/v1/registry/business-did/:did/dissolve',
        async (req, reply) => {
            const bizStore = services.businessDidStore;
            if (!bizStore) return reply.code(503).send({ error: 'business_registry_unavailable' });

            const body = (req.body ?? {}) as Record<string, unknown>;
            const ref = body['court_conviction_ref'];
            // court_conviction_ref is required (court-order discipline) even though the
            // dissolution audit payload omits it per Plan 02 EXPECTED_KEYS closed-tuple.
            if (typeof ref !== 'string' || ref.length === 0) {
                return reply.code(400).send({ error: 'court_conviction_ref_required' });
            }

            const businessDid = req.params.did;
            if (!BIZ_DID_RE.test(businessDid)) {
                return reply.code(400).send({ error: 'invalid_business_did' });
            }

            const existing = await bizStore.get(services.gridName, businessDid);
            if (!existing) return reply.code(404).send({ error: 'not_found' });
            if (existing.status !== 'active') return reply.code(409).send({ error: 'already_dissolved' });

            const dissolvedAtTick = currentTick(services);
            const updated = await bizStore.markDissolved(services.gridName, businessDid, dissolvedAtTick);
            if (!updated) {
                return reply.code(409).send({ error: 'already_dissolved' });
            }

            // Closed-tuple audit payload: civic_did is the OWNER (from BusinessDidRecord),
            // NOT the caller (caller is Government). court_conviction_ref intentionally NOT
            // in the audit payload per Plan 02 EXPECTED_KEYS (4-key closed tuple, privacy).
            appendRegistryBusinessDidDissolved(services.audit, {
                business_did: businessDid,
                civic_did: existing.civicDid,
                dissolved_at_tick: dissolvedAtTick,
                grid_name: services.gridName,
            });

            return reply.code(200).send({ dissolved: true });
        },
    );
}
