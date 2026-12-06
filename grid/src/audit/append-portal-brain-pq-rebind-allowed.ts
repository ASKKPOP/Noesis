/**
 * D-PQC-08 — sole producer for `portal.brain_pq_rebind_allowed` (P-PQREBIND-01).
 *
 * Emitted when a tier-5 Portal administrator allows one ML-DSA-44 key to replace a Brain's bound
 * bearer-token key (a Brain that lost its key). The Brain DID is hashed (HEX64) like the other
 * portal.* events; the two thumbprints are public (kids are hashes of public keys); the reason is
 * hashed, its text is never on the chain.
 *
 * Closed 6-key payload (alphabetical): { brain_did_hash, new_kid, old_kid, operator_id,
 * reason_hash, tick }. actorDid = brain_did_hash.
 */
import type { AuditChain } from './chain.js';
import type { AuditEntry } from './types.js';
import { payloadPrivacyCheck } from './broadcast-allowlist.js';
import { HEX64_RE } from '../util/id-patterns.js';
import { OPERATOR_ID_REGEX } from '../api/types.js';

/** An RFC 7638 thumbprint: 32 bytes, base64url without padding. */
export const KID_RE = /^[A-Za-z0-9_-]{43}$/;

/** Closed 6-key payload. Keys ALPHABETICAL. */
export interface PortalBrainPqRebindAllowedPayload {
    readonly brain_did_hash: string; // HEX64_RE — sha256 of the Brain DID
    readonly new_kid: string;        // KID_RE — the key allowed to replace it
    readonly old_kid: string;        // KID_RE — the key bound now
    readonly operator_id: string;    // OPERATOR_ID_REGEX — the administrator (GRID_OPERATOR_DIDS)
    readonly reason_hash: string;    // HEX64_RE — sha256 of the administrator's note
    readonly tick: number;           // non-negative integer
}

const EXPECTED_KEYS = ['brain_did_hash', 'new_kid', 'old_kid', 'operator_id', 'reason_hash', 'tick'] as const;

export function appendPortalBrainPqRebindAllowed(
    audit: AuditChain,
    payload: PortalBrainPqRebindAllowedPayload,
): AuditEntry {
    if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) {
        throw new TypeError('appendPortalBrainPqRebindAllowed: payload must be a plain object');
    }
    const actual = Object.keys(payload).sort();
    if (actual.length !== EXPECTED_KEYS.length || !actual.every((k, i) => k === EXPECTED_KEYS[i])) {
        throw new TypeError(`appendPortalBrainPqRebindAllowed: closed-tuple violation — expected ${JSON.stringify(EXPECTED_KEYS)}, got ${JSON.stringify(actual)}`);
    }
    for (const k of ['brain_did_hash', 'reason_hash'] as const) {
        if (typeof payload[k] !== 'string' || !HEX64_RE.test(payload[k])) {
            throw new TypeError(`appendPortalBrainPqRebindAllowed: ${k} must match HEX64_RE`);
        }
    }
    for (const k of ['new_kid', 'old_kid'] as const) {
        if (typeof payload[k] !== 'string' || !KID_RE.test(payload[k])) {
            throw new TypeError(`appendPortalBrainPqRebindAllowed: ${k} must be a 43-character thumbprint`);
        }
    }
    if (payload.new_kid === payload.old_kid) {
        throw new TypeError('appendPortalBrainPqRebindAllowed: new_kid must differ from old_kid');
    }
    if (typeof payload.operator_id !== 'string' || !OPERATOR_ID_REGEX.test(payload.operator_id)) {
        throw new TypeError('appendPortalBrainPqRebindAllowed: operator_id must match OPERATOR_ID_REGEX');
    }
    if (!Number.isInteger(payload.tick) || payload.tick < 0) {
        throw new TypeError('appendPortalBrainPqRebindAllowed: tick must be a non-negative integer');
    }
    const clean = {
        brain_did_hash: payload.brain_did_hash,
        new_kid: payload.new_kid,
        old_kid: payload.old_kid,
        operator_id: payload.operator_id,
        reason_hash: payload.reason_hash,
        tick: payload.tick,
    };
    const privacy = payloadPrivacyCheck(clean);
    if (!privacy.ok) {
        throw new TypeError(`appendPortalBrainPqRebindAllowed: privacy violation — path=${privacy.offendingPath}, keyword=${privacy.offendingKeyword}`);
    }
    return audit.append('portal.brain_pq_rebind_allowed', clean.brain_did_hash, clean);
}
