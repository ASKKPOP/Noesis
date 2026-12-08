/**
 * D-MONEY-14 — Sole-producer for procurement.design_returned.
 *
 * Emitted when the Grid Builder Crew's signed `return` verdict sends a built job's hall design back
 * to the Nous holding it (built → active; no money moves; the escrow is kept). The crew's reasons
 * stay on the contract (design_note) and never cross the audit boundary.
 *
 * Closed 4-key payload (alphabetical): { contract_id, design_sha256, returned_count, tick }.
 * actorDid = contract_id (the crew is not a citizen and has no DID).
 */
import type { AuditChain } from './chain.js';
import type { AuditEntry } from './types.js';
import { payloadPrivacyCheck } from './broadcast-allowlist.js';
import { HEX64_RE } from '../util/id-patterns.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Closed 4-key payload. Keys ALPHABETICAL. */
export interface ProcurementDesignReturnedPayload {
    readonly contract_id: string;     // UUID_RE
    readonly design_sha256: string;   // HEX64_RE — the design the crew sent back
    readonly returned_count: number;  // positive integer: how often this contract was returned
    readonly tick: number;            // non-negative integer
}

const EXPECTED_KEYS = ['contract_id', 'design_sha256', 'returned_count', 'tick'] as const;

export function appendProcurementDesignReturned(
    audit: AuditChain,
    payload: ProcurementDesignReturnedPayload,
): AuditEntry {
    if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) {
        throw new TypeError(`appendProcurementDesignReturned: payload must be a plain object`);
    }
    if (typeof payload.contract_id !== 'string' || !UUID_RE.test(payload.contract_id)) {
        throw new TypeError(`appendProcurementDesignReturned: contract_id must match UUID_RE, got ${JSON.stringify(payload.contract_id)}`);
    }
    if (typeof payload.design_sha256 !== 'string' || !HEX64_RE.test(payload.design_sha256)) {
        throw new TypeError(`appendProcurementDesignReturned: design_sha256 must match HEX64_RE, got ${JSON.stringify(payload.design_sha256)}`);
    }
    if (!Number.isInteger(payload.returned_count) || payload.returned_count < 1) {
        throw new TypeError(`appendProcurementDesignReturned: returned_count must be a positive integer, got ${JSON.stringify(payload.returned_count)}`);
    }
    if (!Number.isInteger(payload.tick) || payload.tick < 0) {
        throw new TypeError(`appendProcurementDesignReturned: tick must be non-negative integer, got ${JSON.stringify(payload.tick)}`);
    }
    const actualKeys = Object.keys(payload).sort();
    if (actualKeys.length !== EXPECTED_KEYS.length
        || !actualKeys.every((k, i) => k === EXPECTED_KEYS[i])) {
        throw new TypeError(`appendProcurementDesignReturned: closed-tuple violation — expected ${JSON.stringify(EXPECTED_KEYS)}, got ${JSON.stringify(actualKeys)}`);
    }
    const cleanPayload = {
        contract_id: payload.contract_id,
        design_sha256: payload.design_sha256,
        returned_count: payload.returned_count,
        tick: payload.tick,
    };
    const privacy = payloadPrivacyCheck(cleanPayload);
    if (!privacy.ok) {
        throw new TypeError(
            `appendProcurementDesignReturned: privacy violation — path=${privacy.offendingPath}, keyword=${privacy.offendingKeyword}`,
        );
    }
    return audit.append('procurement.design_returned', payload.contract_id, cleanPayload);
}
