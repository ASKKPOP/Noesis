/**
 * D-PQC-11 — credentials issued before D-PQC-03 carry one classical proof (ES256). Re-issue gives
 * each one the proof set a credential issued now carries (ES256 + ML-DSA-65, both required) and
 * changes nothing else: same DID, subject, claims, id and validFrom, same row, same status. It is
 * not an issuance: it never builds a credential body (vc-builder's buildCivicDidVc /
 * buildBusinessDidVc are called only by the issuance routes, CI gate
 * scripts/check-civic-did-issuance-path.mjs), adds no row and appends no audit event.
 *
 * What is signed: the exact bytes the old proof signed — its JWS payload — once they parse to the
 * stored body (the credential without `proof`). A credential whose payload and body differ, or
 * whose proof cannot be read, is refused and left as it is.
 *
 * Trigger: the Grid runs reissueCredentials at every start (main.ts). Each row is one conditional
 * write that sets `$.proof` and nothing else, only while the row is still in force and still holds
 * exactly the credential that was read (the stores' replaceProof). So a run is safe to repeat, to
 * crash anywhere and to run beside another: a re-issued row has a proof set and is never chosen
 * again; a row revoked, frozen, dissolved or changed in between is not written and the next run
 * decides again from what is there.
 *
 * Properties P-REISSUE-01..03 (verification/PROPERTIES.md).
 */
import { isDeepStrictEqual } from 'node:util';
import { SUITES, suiteSetOf, verifyProofSet, type Keyring } from '../crypto/suite.js';
import { proofOver } from './vc-builder.js';

/** A credential as a registry row holds it, and whether the row is in force (a Civic-DID active
 *  and not frozen, a Business-DID active). */
export interface CredentialRow {
    readonly did: string;
    readonly inForce: boolean;
    readonly credential: Record<string, unknown>;
}

/** A registry's side of the re-issue (CivicDidStore, BusinessDidStore). */
export interface ReissueRegistry {
    /** Every credential whose proof is not a proof set, in force or not. */
    singleProofRows(gridName: string): Promise<CredentialRow[]>;
    /** Sets `$.proof` to `proof` and nothing else, only while the row is in force and its credential
     *  is still exactly `credential`. True when it did. */
    replaceProof(gridName: string, did: string, credential: Record<string, unknown>, proof: unknown): Promise<boolean>;
}

/** skip: nothing to do. refuse: the stored credential is not what its proof signed, or unreadable. */
export type ReissueVerdict =
    | { readonly kind: 'reissue'; readonly payload: Uint8Array }
    | { readonly kind: 'skip'; readonly why: 'no_pq_suite' | 'not_in_force' | 'proof_set' | 'post_quantum' }
    | { readonly kind: 'refuse'; readonly why: 'no_proof' | 'bad_proof' | 'body_mismatch' };

const B64URL = /^[A-Za-z0-9_-]+$/;

function jsonOf(segment: string): unknown {
    if (!B64URL.test(segment)) return undefined;
    try { return JSON.parse(Buffer.from(segment, 'base64url').toString('utf8')); } catch { return undefined; }
}

function isObject(v: unknown): v is Record<string, unknown> {
    return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/**
 * P-REISSUE-01/02, the decision (pure): re-issue only when the Grid signs credentials with a
 * post-quantum suite (`pq`), the row is in force, its proof is one proof whose algorithm is
 * classical, and that proof's payload parses to exactly the stored body. Checked in this order.
 */
export function decideReissue(row: { inForce: boolean; credential: Record<string, unknown> }, pq: boolean): ReissueVerdict {
    if (!pq) return { kind: 'skip', why: 'no_pq_suite' };
    if (!row.inForce) return { kind: 'skip', why: 'not_in_force' };
    const { proof, ...body } = row.credential;
    if (Array.isArray(proof)) return { kind: 'skip', why: 'proof_set' };
    if (proof === undefined) return { kind: 'refuse', why: 'no_proof' };
    const parts = isObject(proof) && typeof proof['jws'] === 'string' ? proof['jws'].split('.') : [];
    if (parts.length !== 3) return { kind: 'refuse', why: 'bad_proof' };
    const header = jsonOf(parts[0]!);
    if (!isObject(header) || typeof header['alg'] !== 'string') return { kind: 'refuse', why: 'bad_proof' };
    if (Object.values(SUITES).some((s) => s.pq && s.alg === header['alg'])) return { kind: 'skip', why: 'post_quantum' };
    const signed = jsonOf(parts[1]!);
    if (!isObject(signed)) return { kind: 'refuse', why: 'bad_proof' };
    if (!isDeepStrictEqual(signed, body)) return { kind: 'refuse', why: 'body_mismatch' };
    return { kind: 'reissue', payload: new Uint8Array(Buffer.from(parts[1]!, 'base64url')) };
}

/** The proof set over `payload`, in the shape a credential issued now carries, checked before it
 *  is written: it verifies under the ring's keys with every suite of the ring's set, over exactly
 *  `payload` (P-REISSUE-01). */
export async function reissuedProof(ring: Keyring, payload: Uint8Array): Promise<unknown> {
    const proof = await proofOver(ring, payload);
    const signed = await verifyProofSet(ring, (Array.isArray(proof) ? proof : [proof]).map((p) => p.jws), suiteSetOf(ring));
    if (Buffer.compare(Buffer.from(signed), Buffer.from(payload)) !== 0) throw new Error('re-issued proof does not sign the original bytes');
    return proof;
}

export interface ReissueReport {
    /** Proof sets written. */
    reissued: number;
    /** Chosen, but the row changed before the write (revoked, frozen, dissolved, or another run
     *  wrote it first): not written; the next run decides again. */
    lost: number;
    skipped: number;
    refused: { registry: string; did: string; why: string }[];
}

/** P-REISSUE-03: one pass over every registry. Safe to run again, after a crash, or beside another. */
export async function reissueCredentials(o: {
    gridName: string;
    ring: Keyring;
    registries: Readonly<Record<string, ReissueRegistry>>;
}): Promise<ReissueReport> {
    const pq = suiteSetOf(o.ring).some((s) => SUITES[s].pq);
    const report: ReissueReport = { reissued: 0, lost: 0, skipped: 0, refused: [] };
    for (const [registry, store] of Object.entries(o.registries)) {
        for (const row of await store.singleProofRows(o.gridName)) {
            const v = decideReissue(row, pq);
            if (v.kind === 'skip') { report.skipped += 1; continue; }
            if (v.kind === 'refuse') { report.refused.push({ registry, did: row.did, why: v.why }); continue; }
            const proof = await reissuedProof(o.ring, v.payload);
            if (await store.replaceProof(o.gridName, row.did, row.credential, proof)) report.reissued += 1;
            else report.lost += 1;
        }
    }
    return report;
}
