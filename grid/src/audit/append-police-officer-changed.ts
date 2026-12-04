/**
 * D-POL-01 (operator 2026-12-04) — sole producer for police.officer_appointed and
 * police.officer_removed. The Polis appoints or removes a Police officer by an enacted law.
 * officer DID hashed (HEX64); law_id is the law that made the act (UUID).
 * actorDid = law_id (an act of the Polis). Closed 3-key payload (alphabetical).
 */
import type { AuditChain } from './chain.js';
import type { AuditEntry } from './types.js';
import { payloadPrivacyCheck } from './broadcast-allowlist.js';
import { type PoliceOfficerChangedPayload, POLICE_OFFICER_CHANGED_KEYS } from '../police/types.js';
import { HEX64_RE } from '../util/id-patterns.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type PoliceOfficerEvent = 'police.officer_appointed' | 'police.officer_removed';

export function appendPoliceOfficerChanged(
    audit: AuditChain, event: PoliceOfficerEvent, payload: PoliceOfficerChangedPayload,
): AuditEntry {
    const fn = `appendPoliceOfficerChanged(${event})`;
    if (event !== 'police.officer_appointed' && event !== 'police.officer_removed') {
        throw new TypeError(`${fn}: unknown event`);
    }
    if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) {
        throw new TypeError(`${fn}: payload must be a plain object`);
    }
    if (typeof payload.law_id !== 'string' || !UUID_RE.test(payload.law_id)) {
        throw new TypeError(`${fn}: law_id must be a UUID, got ${JSON.stringify(payload.law_id)}`);
    }
    if (typeof payload.officer_did_hash !== 'string' || !HEX64_RE.test(payload.officer_did_hash)) {
        throw new TypeError(`${fn}: officer_did_hash must match HEX64, got ${JSON.stringify(payload.officer_did_hash)}`);
    }
    if (!Number.isInteger(payload.tick) || payload.tick < 0) {
        throw new TypeError(`${fn}: tick must be non-negative integer, got ${JSON.stringify(payload.tick)}`);
    }
    const actualKeys = Object.keys(payload).sort();
    if (actualKeys.length !== POLICE_OFFICER_CHANGED_KEYS.length
        || !actualKeys.every((k, i) => k === POLICE_OFFICER_CHANGED_KEYS[i])) {
        throw new TypeError(`${fn}: closed-tuple violation — expected ${JSON.stringify(POLICE_OFFICER_CHANGED_KEYS)}, got ${JSON.stringify(actualKeys)}`);
    }
    const cleanPayload = { law_id: payload.law_id, officer_did_hash: payload.officer_did_hash, tick: payload.tick };
    const privacy = payloadPrivacyCheck(cleanPayload);
    if (!privacy.ok) {
        throw new TypeError(`${fn}: privacy violation — path=${privacy.offendingPath}, keyword=${privacy.offendingKeyword}`);
    }
    return audit.append(event, payload.law_id, cleanPayload);
}
