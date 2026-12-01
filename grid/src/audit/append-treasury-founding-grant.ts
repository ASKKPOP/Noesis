/**
 * D-MONEY-11 founding base (operator 2026-12-01, "Founding grant") — sole producer for
 * treasury.founding_grant. Allowlist position 168.
 *
 * Closed 4-key payload: {amount_wei, grid_name, law_ref_hash, tick}.
 * actorDid = the civic treasury sentinel. Emitted once per Grid, when the founding law funds
 * the treasury with exactly the wage of the first civic build jobs (the written exception to
 * "no birth faucet"). No DID of any person or Nous is involved.
 */
import type { AuditChain } from './chain.js';
import type { AuditEntry } from './types.js';
import { payloadPrivacyCheck } from './broadcast-allowlist.js';
import { HEX64_RE } from '../util/id-patterns.js';

export const TREASURY_ACTOR_DID = 'did:civic:noesis:treasury';
const GRID_NAME_RE = /^[a-z0-9][a-z0-9_-]{0,62}$/;

/** Closed 4-key payload. Keys ALPHABETICAL. */
export interface TreasuryFoundingGrantPayload {
    readonly amount_wei: string;     // positive integer, decimal string (wei)
    readonly grid_name: string;
    readonly law_ref_hash: string;   // HEX64
    readonly tick: number;           // non-negative integer
}

const EXPECTED_KEYS = ['amount_wei', 'grid_name', 'law_ref_hash', 'tick'] as const;

export function appendTreasuryFoundingGrant(audit: AuditChain, payload: TreasuryFoundingGrantPayload): AuditEntry {
    if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) {
        throw new TypeError('appendTreasuryFoundingGrant: payload must be a plain object');
    }
    if (typeof payload.amount_wei !== 'string' || !/^[1-9]\d{0,77}$/.test(payload.amount_wei)) {
        throw new TypeError(`appendTreasuryFoundingGrant: amount_wei must be a positive decimal string, got ${JSON.stringify(payload.amount_wei)}`);
    }
    if (typeof payload.grid_name !== 'string' || !GRID_NAME_RE.test(payload.grid_name)) {
        throw new TypeError(`appendTreasuryFoundingGrant: grid_name invalid, got ${JSON.stringify(payload.grid_name)}`);
    }
    if (typeof payload.law_ref_hash !== 'string' || !HEX64_RE.test(payload.law_ref_hash)) {
        throw new TypeError(`appendTreasuryFoundingGrant: law_ref_hash must match HEX64_RE, got ${JSON.stringify(payload.law_ref_hash)}`);
    }
    if (!Number.isInteger(payload.tick) || payload.tick < 0) {
        throw new TypeError(`appendTreasuryFoundingGrant: tick must be a non-negative integer, got ${JSON.stringify(payload.tick)}`);
    }
    const actualKeys = Object.keys(payload).sort();
    if (actualKeys.length !== EXPECTED_KEYS.length || !actualKeys.every((k, i) => k === EXPECTED_KEYS[i])) {
        throw new TypeError(`appendTreasuryFoundingGrant: closed-tuple violation — expected ${JSON.stringify(EXPECTED_KEYS)}, got ${JSON.stringify(actualKeys)}`);
    }
    const cleanPayload = {
        amount_wei: payload.amount_wei,
        grid_name: payload.grid_name,
        law_ref_hash: payload.law_ref_hash,
        tick: payload.tick,
    };
    const privacy = payloadPrivacyCheck(cleanPayload);
    if (!privacy.ok) {
        throw new TypeError(`appendTreasuryFoundingGrant: privacy violation — ${JSON.stringify(privacy)}`);
    }
    return audit.append('treasury.founding_grant', TREASURY_ACTOR_DID, cleanPayload);
}
