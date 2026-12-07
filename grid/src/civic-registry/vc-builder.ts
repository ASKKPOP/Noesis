/**
 * Phase 37 / REG-02 — W3C VC v2.0 builder for Civic-DID and Business-DID credentials.
 *
 * Signs with the Grid's credential keys (D-PQC-02): their own keys in GRID_KEYS_DIR, never the
 * session key; each JWS header names its key by `kid`, and GET /api/v1/registry/keys publishes them.
 * Produces JsonWebSignature2020 compact JWS proofs. D-PQC-03 (P2): a credential outlives its key,
 * so it carries a PROOF SET — one proof per suite of the credential set (ES256 and ML-DSA-65 by
 * default), each over the same bytes, and a verifier requires all of them (P-HYBRID-01; checked by
 * crypto/suite.ts verifyProofSet). With a one-suite set the proof is a single object, as before.
 *
 * W3C VC Data Model v2.0 Recommendation (2025-05-15):
 *   https://www.w3.org/TR/vc-data-model-2.0/
 *
 * IMPORTANT: uses validFrom (v2.0 field). The v1.x deprecated field is NOT used.
 */

import { signProofSet, type Keyring } from '../crypto/suite.js';
import { gridKeyring } from '../crypto/grid-keys.js';
import { randomUUID } from 'node:crypto';

export const GRID_REGISTRY_DID = 'did:grid:noesis:genesis-registry';

export interface CredentialProof { readonly type: 'JsonWebSignature2020'; readonly jws: string }

/** The proof (one suite) or proof set (hybrid) over `payload`: one compact JWS per suite of the
 *  ring's set. Issuance and re-issue (D-PQC-11, civic-registry/reissue.ts) both make it here. */
export async function proofOver(ring: Keyring, payload: Uint8Array): Promise<CredentialProof | CredentialProof[]> {
    const proofs = (await signProofSet(ring, payload)).map((jws): CredentialProof => ({ type: 'JsonWebSignature2020', jws }));
    return proofs.length === 1 ? proofs[0]! : proofs;
}

/** The proof over the credential body's JSON bytes. */
async function proofFor(vcBody: object): Promise<object> {
    return proofOver(await gridKeyring('credential'), new TextEncoder().encode(JSON.stringify(vcBody)));
}

/**
 * Build a W3C VC v2.0 Civic-DID credential with JWS proof.
 */
export async function buildCivicDidVc(params: {
    civicDid: string;
    existenceDid: string;
    issuedAtTick: number;
    existencePublicKeyJwk?: object | null;   // Phase 42 D-42-05 — Ed25519 JWK for P2P SDP encryption
}): Promise<object> {
    const vcId = `urn:noesis:vc:${randomUUID()}`;
    const validFrom = new Date().toISOString();

    const vcBody = {
        '@context': ['https://www.w3.org/ns/credentials/v2'],
        id: vcId,
        type: ['VerifiableCredential', 'CivicDIDCredential'],
        issuer: GRID_REGISTRY_DID,
        validFrom,   // W3C VC v2.0 field (Recommendation 2025-05-15)
        credentialSubject: {
            id: params.civicDid,
            existenceDid: params.existenceDid,
            civicRole: 'resident',
            issuedAtTick: params.issuedAtTick,
            // Conditional spread: if JWK absent or null, key is OMITTED (not set to null).
            // Backward compat: Phase 37 callers that don't pass existencePublicKeyJwk get clean VCs.
            ...(params.existencePublicKeyJwk
                ? { existencePublicKeyJwk: params.existencePublicKeyJwk }
                : {}),
        },
        credentialStatus: {
            id: `${GRID_REGISTRY_DID}/status/${params.civicDid}`,
            type: 'RegistryStatus',
            registryEndpoint: `/api/v1/registry/civic-did/${params.civicDid}`,
        },
    };

    return { ...vcBody, proof: await proofFor(vcBody) };
}

/**
 * Build a W3C VC v2.0 Business-DID credential with JWS proof.
 */
export async function buildBusinessDidVc(params: {
    businessDid: string;
    civicDid: string;
    businessName: string;
    category: string;
    issuedAtTick: number;
}): Promise<object> {
    const vcId = `urn:noesis:vc:${randomUUID()}`;
    const validFrom = new Date().toISOString();

    const vcBody = {
        '@context': ['https://www.w3.org/ns/credentials/v2'],
        id: vcId,
        type: ['VerifiableCredential', 'BusinessDIDCredential'],
        issuer: GRID_REGISTRY_DID,
        validFrom,   // W3C VC v2.0 field (Recommendation 2025-05-15)
        credentialSubject: {
            id: params.businessDid,
            ownerCivicDid: params.civicDid,
            businessName: params.businessName,
            category: params.category,
            issuedAtTick: params.issuedAtTick,
        },
        credentialStatus: {
            id: `${GRID_REGISTRY_DID}/status/${params.businessDid}`,
            type: 'RegistryStatus',
            registryEndpoint: `/api/v1/registry/business-did/${params.businessDid}`,
        },
    };

    return { ...vcBody, proof: await proofFor(vcBody) };
}
