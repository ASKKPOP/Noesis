/**
 * The Grid Builder Crew's inspection verdicts are signed (operator 2026-12-01: "Crew inspects,
 * then pay"). The crew keeps an Ed25519 private key on its own machine; the Grid holds only the
 * public key (env GRID_CREW_INSPECTOR_PUBKEY, base64 SPKI DER). No key → no inspection → no pay.
 *
 * Signed text (UTF-8), one field per line:
 *   noesis-crew-inspection-v1
 *   <grid name>
 *   <contract id>
 *   <pass|fail>
 *   <unix seconds>
 *   <note>
 * The timestamp must be within ±300 s of the Grid's clock. A verdict only applies to a contract
 * waiting for inspection, so replaying one later does nothing. Property P-DEBTWORK-06.
 *
 * D-MONEY-12: an IMPORTANT job is judged by the inspector, the Portal administrator, whose verdict
 * is signed the same way under the Portal's own server-held key (civic/portal-inspector-key.ts) and its own first
 * line, `noesis-portal-inspection-v1` — so a crew signature can never stand for the Portal's, nor
 * the reverse. P-DEBTWORK-10.
 */
import { isRoleKeyObject } from '../crypto/suite.js';
import { createPublicKey, verify, type KeyObject } from 'node:crypto';

export const INSPECTION_MAX_SKEW_S = 300;

export interface InspectionClaim {
    gridName: string;
    contractId: string;
    verdict: 'pass' | 'fail';
    timestamp: number;
    note: string;
}

export type Inspector = 'crew' | 'portal';

export function inspectionMessage(c: InspectionClaim, inspector: Inspector = 'crew'): string {
    const head = inspector === 'portal' ? 'noesis-portal-inspection-v1' : 'noesis-crew-inspection-v1';
    return [head, c.gridName, c.contractId, c.verdict, String(c.timestamp), c.note].join('\n');
}

/** Parse the configured public key; null when unset or not a valid Ed25519 key. */
export function crewInspectorKey(raw: string | undefined): KeyObject | null {
    if (!raw || raw.trim() === '') return null;
    try {
        const key = createPublicKey({ key: Buffer.from(raw.trim(), 'base64'), format: 'der', type: 'spki' });
        return isRoleKeyObject('inspector', key) ? key : null;
    } catch {
        return null;
    }
}

export type InspectionCheck = { ok: true } | { ok: false; reason: 'stale_timestamp' | 'bad_signature' };

export function checkInspection(key: KeyObject, c: InspectionClaim, signatureB64: string, nowS: number, inspector: Inspector = 'crew'): InspectionCheck {
    if (!Number.isInteger(c.timestamp) || Math.abs(nowS - c.timestamp) > INSPECTION_MAX_SKEW_S) {
        return { ok: false, reason: 'stale_timestamp' };
    }
    let sig: Buffer;
    try {
        sig = Buffer.from(signatureB64, 'base64');
    } catch {
        return { ok: false, reason: 'bad_signature' };
    }
    if (sig.length !== 64) return { ok: false, reason: 'bad_signature' };
    return verify(null, Buffer.from(inspectionMessage(c, inspector), 'utf8'), key, sig) ? { ok: true } : { ok: false, reason: 'bad_signature' };
}
