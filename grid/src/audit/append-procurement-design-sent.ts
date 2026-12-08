/**
 * D-MONEY-14 — Sole-producer for procurement.design_sent.
 *
 * Emitted when the Nous holding a build job sends its hall design on the contract. The design
 * itself never crosses the audit boundary: only its sha256 and its item count. The sender's DID is
 * hashed (actor_did_hash = SHA-256 of the Civic-DID).
 *
 * Closed 5-key payload (alphabetical): { actor_did_hash, contract_id, design_sha256, items, tick }.
 * actorDid = actor_did_hash (HEX64).
 */
import type { AuditChain } from './chain.js';
import type { AuditEntry } from './types.js';
import { payloadPrivacyCheck } from './broadcast-allowlist.js';
import { HEX64_RE } from '../util/id-patterns.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Closed 5-key payload. Keys ALPHABETICAL. */
export interface ProcurementDesignSentPayload {
    readonly actor_did_hash: string;  // HEX64_RE — sha256 of the sender's Civic-DID
    readonly contract_id: string;     // UUID_RE
    readonly design_sha256: string;   // HEX64_RE — sha256 of the canonical design text
    readonly items: number;           // 1..400
    readonly tick: number;            // non-negative integer
}

const EXPECTED_KEYS = ['actor_did_hash', 'contract_id', 'design_sha256', 'items', 'tick'] as const;

export function appendProcurementDesignSent(
    audit: AuditChain,
    payload: ProcurementDesignSentPayload,
): AuditEntry {
    if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) {
        throw new TypeError(`appendProcurementDesignSent: payload must be a plain object`);
    }
    if (typeof payload.actor_did_hash !== 'string' || !HEX64_RE.test(payload.actor_did_hash)) {
        throw new TypeError(`appendProcurementDesignSent: actor_did_hash must match HEX64_RE, got ${JSON.stringify(payload.actor_did_hash)}`);
    }
    if (typeof payload.contract_id !== 'string' || !UUID_RE.test(payload.contract_id)) {
        throw new TypeError(`appendProcurementDesignSent: contract_id must match UUID_RE, got ${JSON.stringify(payload.contract_id)}`);
    }
    if (typeof payload.design_sha256 !== 'string' || !HEX64_RE.test(payload.design_sha256)) {
        throw new TypeError(`appendProcurementDesignSent: design_sha256 must match HEX64_RE, got ${JSON.stringify(payload.design_sha256)}`);
    }
    if (!Number.isInteger(payload.items) || payload.items < 1 || payload.items > 400) {
        throw new TypeError(`appendProcurementDesignSent: items must be an integer 1..400, got ${JSON.stringify(payload.items)}`);
    }
    if (!Number.isInteger(payload.tick) || payload.tick < 0) {
        throw new TypeError(`appendProcurementDesignSent: tick must be non-negative integer, got ${JSON.stringify(payload.tick)}`);
    }
    const actualKeys = Object.keys(payload).sort();
    if (actualKeys.length !== EXPECTED_KEYS.length
        || !actualKeys.every((k, i) => k === EXPECTED_KEYS[i])) {
        throw new TypeError(`appendProcurementDesignSent: closed-tuple violation — expected ${JSON.stringify(EXPECTED_KEYS)}, got ${JSON.stringify(actualKeys)}`);
    }
    const cleanPayload = {
        actor_did_hash: payload.actor_did_hash,
        contract_id: payload.contract_id,
        design_sha256: payload.design_sha256,
        items: payload.items,
        tick: payload.tick,
    };
    const privacy = payloadPrivacyCheck(cleanPayload);
    if (!privacy.ok) {
        throw new TypeError(
            `appendProcurementDesignSent: privacy violation — path=${privacy.offendingPath}, keyword=${privacy.offendingKeyword}`,
        );
    }
    return audit.append('procurement.design_sent', payload.actor_did_hash, cleanPayload);
}
