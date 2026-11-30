/**
 * D-V3-48 — sole producer of immigration.foreign_refused.
 *
 * A foreign citizenship could not be confirmed: the issuing Grid was unreachable, said the
 * holder is not its citizen, or answered for a different kind. actorDid = did_hash.
 * 5-key closed tuple (alpha).
 */
import type { AuditChain } from './chain.js';
import type { AuditEntry } from './types.js';
import { payloadPrivacyCheck } from './broadcast-allowlist.js';
import { FOREIGN_REFUSAL_REASONS, checkGrid, checkHash, checkObject, checkOneOf, checkTick } from './immigration-audit-shared.js';

export const IMMIGRATION_FOREIGN_REFUSED_KEYS = ['did_hash', 'grid', 'issuer_grid', 'reason', 'tick'] as const;

export interface ImmigrationForeignRefusedPayload {
    did_hash: string;
    grid: string;
    issuer_grid: string;
    reason: (typeof FOREIGN_REFUSAL_REASONS)[number];
    tick: number;
}

const FN = 'appendImmigrationForeignRefused';

export function appendImmigrationForeignRefused(audit: AuditChain, payload: ImmigrationForeignRefusedPayload): AuditEntry {
    checkObject(FN, payload);
    checkHash(FN, 'did_hash', payload.did_hash);
    checkGrid(FN, 'grid', payload.grid);
    checkGrid(FN, 'issuer_grid', payload.issuer_grid);
    checkOneOf(FN, 'reason', payload.reason, FOREIGN_REFUSAL_REASONS);
    checkTick(FN, payload.tick);
    const actualKeys = Object.keys(payload).sort();
    if (actualKeys.length !== IMMIGRATION_FOREIGN_REFUSED_KEYS.length || !actualKeys.every((k, i) => k === IMMIGRATION_FOREIGN_REFUSED_KEYS[i])) {
        throw new TypeError(`${FN}: closed-tuple violation — expected ${JSON.stringify(IMMIGRATION_FOREIGN_REFUSED_KEYS)}, got ${JSON.stringify(actualKeys)}`);
    }
    const cleanPayload = { did_hash: payload.did_hash, grid: payload.grid, issuer_grid: payload.issuer_grid, reason: payload.reason, tick: payload.tick };
    const privacy = payloadPrivacyCheck(cleanPayload);
    if (!privacy.ok) throw new TypeError(`${FN}: privacy violation — path=${privacy.offendingPath}, keyword=${privacy.offendingKeyword}`);
    return audit.append('immigration.foreign_refused', payload.did_hash, cleanPayload);
}
