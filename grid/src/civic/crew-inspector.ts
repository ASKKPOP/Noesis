/**
 * The Grid Builder Crew's inspection verdicts are signed (operator 2026-12-01: "Crew inspects,
 * then pay"). The crew keeps its private keys on its own machine; the Grid holds only the public
 * keys (env, base64 SPKI DER). No key → no inspection → no pay.
 *
 * Signed text (UTF-8), one field per line:
 *   noesis-crew-inspection-v<1|2>
 *   <grid name>
 *   <contract id>
 *   <pass|fail|return>
 *   <unix seconds>
 *   <note>
 * The timestamp must be within ±300 s of the Grid's clock. A verdict only applies to a contract
 * waiting for inspection, so replaying one later does nothing. Property P-DEBTWORK-06.
 *
 * D-MONEY-12: an IMPORTANT job is judged by the inspector, the Portal administrator, whose verdict
 * is signed the same way under the Portal's own server-held keys (civic/portal-inspector-key.ts) and
 * its own first line, `noesis-portal-inspection-v…` — so a crew signature can never stand for the
 * Portal's, nor the reverse. P-DEBTWORK-10.
 *
 * D-PQC-03 (post-quantum plan P2): a verdict moves money, so it is HYBRID — a classical (Ed25519)
 * signature and a post-quantum (ML-DSA-65) signature over the v2 text, both required
 * (P-HYBRID-01). The checker decides which: with an ML-DSA key configured only a v2 verdict with
 * both signatures counts, and a v1 verdict is refused (P-HYBRID-02: the sender cannot choose the
 * weaker rule). D-MONEY-14: `return` (the hall design goes back to its Nous, no money moves) is a
 * crew verdict only; a Portal claim of `return` is never valid. The Portal always signs v2. The crew signs v1 (Ed25519 only) until the operator
 * sets GRID_CREW_INSPECTOR_PQ_PUBKEY, which the crew's own release goes with.
 */
import { createPublicKey, type KeyObject } from 'node:crypto';
import { SUITES, suiteOfKeyObject, isRoleKeyObject, verifyHybridNode, verifyNodeSignature } from '../crypto/suite.js';

export const INSPECTION_MAX_SKEW_S = 300;

export interface InspectionClaim {
    gridName: string;
    contractId: string;
    verdict: 'pass' | 'fail' | 'return';
    timestamp: number;
    note: string;
}

export type Inspector = 'crew' | 'portal';
/** 1: classical signature only. 2: hybrid (classical + post-quantum), D-PQC-03. */
export type InspectionVersion = 1 | 2;

export function inspectionMessage(c: InspectionClaim, inspector: Inspector = 'crew', version: InspectionVersion = 1): string {
    return [`noesis-${inspector}-inspection-v${version}`, c.gridName, c.contractId, c.verdict, String(c.timestamp), c.note].join('\n');
}

/** The keys a checker holds: a classical one, and a post-quantum one once configured. */
export interface InspectorKeys {
    readonly classical: KeyObject;
    readonly pq: KeyObject | null;
}

function parseSpki(raw: string, pq: boolean): KeyObject | null {
    try {
        const key = createPublicKey({ key: Buffer.from(raw.trim(), 'base64'), format: 'der', type: 'spki' });
        const suite = suiteOfKeyObject(key);
        return suite !== null && SUITES[suite].pq === pq && isRoleKeyObject('inspector', key) ? key : null;
    } catch {
        return null;
    }
}

/** The crew's configured public keys; null when the classical key is unset or invalid, or when a
 *  post-quantum key is set but invalid (never a silent fall back to classical only). */
export function crewInspectorKeys(classicalRaw: string | undefined, pqRaw: string | undefined): InspectorKeys | null {
    if (!classicalRaw || classicalRaw.trim() === '') return null;
    const classical = parseSpki(classicalRaw, false);
    if (!classical) return null;
    if (!pqRaw || pqRaw.trim() === '') return { classical, pq: null };
    const pq = parseSpki(pqRaw, true);
    return pq ? { classical, pq } : null;
}

export type InspectionCheck =
    | { ok: true; version: InspectionVersion }
    | { ok: false; reason: 'stale_timestamp' | 'bad_signature' | 'pq_signature_required' | 'pq_key_not_configured' };

/**
 * Check a verdict under the checker's keys. With a post-quantum key: the v2 text, both signatures,
 * both valid. Without one: the v1 text and the classical signature only (a post-quantum signature
 * the checker cannot check is refused, not ignored).
 */
export function checkInspection(
    keys: InspectorKeys, c: InspectionClaim,
    sigs: { signature: unknown; signaturePq?: unknown }, nowS: number, inspector: Inspector = 'crew',
): InspectionCheck {
    if (!Number.isInteger(c.timestamp) || Math.abs(nowS - c.timestamp) > INSPECTION_MAX_SKEW_S) {
        return { ok: false, reason: 'stale_timestamp' };
    }
    if (typeof sigs.signature !== 'string') return { ok: false, reason: 'bad_signature' };
    if (c.verdict === 'return' && inspector !== 'crew') return { ok: false, reason: 'bad_signature' };
    const classical = Buffer.from(sigs.signature, 'base64');
    if (keys.pq) {
        if (typeof sigs.signaturePq !== 'string' || sigs.signaturePq.length === 0) return { ok: false, reason: 'pq_signature_required' };
        const msg = Buffer.from(inspectionMessage(c, inspector, 2), 'utf8');
        return verifyHybridNode('inspector', [keys.classical, keys.pq], msg, [classical, Buffer.from(sigs.signaturePq, 'base64')])
            ? { ok: true, version: 2 } : { ok: false, reason: 'bad_signature' };
    }
    if (sigs.signaturePq !== undefined && sigs.signaturePq !== null) return { ok: false, reason: 'pq_key_not_configured' };
    if (suiteOfKeyObject(keys.classical) === null || SUITES[suiteOfKeyObject(keys.classical)!].pq) return { ok: false, reason: 'bad_signature' };
    return verifyNodeSignature('inspector', keys.classical, Buffer.from(inspectionMessage(c, inspector, 1), 'utf8'), classical)
        ? { ok: true, version: 1 } : { ok: false, reason: 'bad_signature' };
}
