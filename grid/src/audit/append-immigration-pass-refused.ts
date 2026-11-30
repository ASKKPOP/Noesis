/**
 * D-V3-48 — sole producer of immigration.pass_refused.
 *
 * The border refused a passport. `reason` is the closed public enum REFUSAL_AUDIT_REASONS: a
 * Genesis freeze or exile is told only as `sanctioned`, never which or why.
 * actorDid = did_hash. 4-key closed tuple (alpha).
 */
import type { AuditChain } from './chain.js';
import type { AuditEntry } from './types.js';
import { payloadPrivacyCheck } from './broadcast-allowlist.js';
import { REFUSAL_AUDIT_REASONS, type RefusalAuditReason, checkGrid, checkHash, checkObject, checkOneOf, checkTick } from './immigration-audit-shared.js';

export const IMMIGRATION_PASS_REFUSED_KEYS = ['did_hash', 'grid', 'reason', 'tick'] as const;

export interface ImmigrationPassRefusedPayload {
    did_hash: string;
    grid: string;
    reason: RefusalAuditReason;
    tick: number;
}

const FN = 'appendImmigrationPassRefused';

export function appendImmigrationPassRefused(audit: AuditChain, payload: ImmigrationPassRefusedPayload): AuditEntry {
    checkObject(FN, payload);
    checkHash(FN, 'did_hash', payload.did_hash);
    checkGrid(FN, 'grid', payload.grid);
    checkOneOf(FN, 'reason', payload.reason, REFUSAL_AUDIT_REASONS);
    checkTick(FN, payload.tick);
    const actualKeys = Object.keys(payload).sort();
    if (actualKeys.length !== IMMIGRATION_PASS_REFUSED_KEYS.length || !actualKeys.every((k, i) => k === IMMIGRATION_PASS_REFUSED_KEYS[i])) {
        throw new TypeError(`${FN}: closed-tuple violation — expected ${JSON.stringify(IMMIGRATION_PASS_REFUSED_KEYS)}, got ${JSON.stringify(actualKeys)}`);
    }
    const cleanPayload = { did_hash: payload.did_hash, grid: payload.grid, reason: payload.reason, tick: payload.tick };
    const privacy = payloadPrivacyCheck(cleanPayload);
    if (!privacy.ok) throw new TypeError(`${FN}: privacy violation — path=${privacy.offendingPath}, keyword=${privacy.offendingKeyword}`);
    return audit.append('immigration.pass_refused', payload.did_hash, cleanPayload);
}
