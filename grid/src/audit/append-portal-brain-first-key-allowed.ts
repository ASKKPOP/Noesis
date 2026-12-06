/**
 * D-SEC-13 — sole producer for `portal.brain_first_key_allowed` (P-FIRSTKEY-01).
 *
 * Emitted when a tier-5 Portal administrator allows the first Brain key of a Nous whose Civic-DID
 * names none. The Brain DID is hashed (HEX64) like the other portal.* events; the Ed25519 key is
 * named by its RFC 7638 thumbprint and the ML-DSA-44 key by its own (both public: hashes of public
 * keys), `pq_kid` null for a key code without one; the reason is hashed, its text is never on the
 * chain.
 *
 * Closed 6-key payload (alphabetical): { brain_did_hash, key_kid, operator_id, pq_kid, reason_hash,
 * tick }. actorDid = brain_did_hash.
 */
import type { AuditChain } from './chain.js';
import type { AuditEntry } from './types.js';
import { payloadPrivacyCheck } from './broadcast-allowlist.js';
import { KID_RE } from './append-portal-brain-pq-rebind-allowed.js';
import { HEX64_RE } from '../util/id-patterns.js';
import { OPERATOR_ID_REGEX } from '../api/types.js';

/** Closed 6-key payload. Keys ALPHABETICAL. */
export interface PortalBrainFirstKeyAllowedPayload {
    readonly brain_did_hash: string;  // HEX64_RE — sha256 of the Brain DID
    readonly key_kid: string;         // KID_RE — the thumbprint of the Ed25519 key allowed
    readonly operator_id: string;     // OPERATOR_ID_REGEX — the administrator (GRID_OPERATOR_DIDS)
    readonly pq_kid: string | null;   // KID_RE — the ML-DSA-44 key that must bind; null: none named
    readonly reason_hash: string;     // HEX64_RE — sha256 of the administrator's note
    readonly tick: number;            // non-negative integer
}

const EXPECTED_KEYS = ['brain_did_hash', 'key_kid', 'operator_id', 'pq_kid', 'reason_hash', 'tick'] as const;

export function appendPortalBrainFirstKeyAllowed(
    audit: AuditChain,
    payload: PortalBrainFirstKeyAllowedPayload,
): AuditEntry {
    if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) {
        throw new TypeError('appendPortalBrainFirstKeyAllowed: payload must be a plain object');
    }
    const actual = Object.keys(payload).sort();
    if (actual.length !== EXPECTED_KEYS.length || !actual.every((k, i) => k === EXPECTED_KEYS[i])) {
        throw new TypeError(`appendPortalBrainFirstKeyAllowed: closed-tuple violation — expected ${JSON.stringify(EXPECTED_KEYS)}, got ${JSON.stringify(actual)}`);
    }
    for (const k of ['brain_did_hash', 'reason_hash'] as const) {
        if (typeof payload[k] !== 'string' || !HEX64_RE.test(payload[k])) {
            throw new TypeError(`appendPortalBrainFirstKeyAllowed: ${k} must match HEX64_RE`);
        }
    }
    if (typeof payload.key_kid !== 'string' || !KID_RE.test(payload.key_kid)) {
        throw new TypeError('appendPortalBrainFirstKeyAllowed: key_kid must be a 43-character thumbprint');
    }
    if (payload.pq_kid !== null && (typeof payload.pq_kid !== 'string' || !KID_RE.test(payload.pq_kid))) {
        throw new TypeError('appendPortalBrainFirstKeyAllowed: pq_kid must be a 43-character thumbprint or null');
    }
    if (typeof payload.operator_id !== 'string' || !OPERATOR_ID_REGEX.test(payload.operator_id)) {
        throw new TypeError('appendPortalBrainFirstKeyAllowed: operator_id must match OPERATOR_ID_REGEX');
    }
    if (!Number.isInteger(payload.tick) || payload.tick < 0) {
        throw new TypeError('appendPortalBrainFirstKeyAllowed: tick must be a non-negative integer');
    }
    const clean = {
        brain_did_hash: payload.brain_did_hash,
        key_kid: payload.key_kid,
        operator_id: payload.operator_id,
        pq_kid: payload.pq_kid,
        reason_hash: payload.reason_hash,
        tick: payload.tick,
    };
    const privacy = payloadPrivacyCheck(clean);
    if (!privacy.ok) {
        throw new TypeError(`appendPortalBrainFirstKeyAllowed: privacy violation — path=${privacy.offendingPath}, keyword=${privacy.offendingKeyword}`);
    }
    return audit.append('portal.brain_first_key_allowed', clean.brain_did_hash, clean);
}
