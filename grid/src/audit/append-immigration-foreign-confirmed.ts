/**
 * D-V3-48 — sole producer of immigration.foreign_confirmed.
 *
 * The Grid holding a passport's citizenship confirmed, through the Portal, which Grid and who
 * (kind) — and that the citizenship is in force. actorDid = did_hash. 5-key closed tuple (alpha).
 */
import type { AuditChain } from './chain.js';
import type { AuditEntry } from './types.js';
import { payloadPrivacyCheck } from './broadcast-allowlist.js';
import { PASSPORT_KINDS, checkGrid, checkHash, checkObject, checkOneOf, checkTick } from './immigration-audit-shared.js';

export const IMMIGRATION_FOREIGN_CONFIRMED_KEYS = ['did_hash', 'grid', 'issuer_grid', 'kind', 'tick'] as const;

export interface ImmigrationForeignConfirmedPayload {
    did_hash: string;
    grid: string;
    issuer_grid: string;
    kind: 'human' | 'nous';
    tick: number;
}

const FN = 'appendImmigrationForeignConfirmed';

export function appendImmigrationForeignConfirmed(audit: AuditChain, payload: ImmigrationForeignConfirmedPayload): AuditEntry {
    checkObject(FN, payload);
    checkHash(FN, 'did_hash', payload.did_hash);
    checkGrid(FN, 'grid', payload.grid);
    checkGrid(FN, 'issuer_grid', payload.issuer_grid);
    checkOneOf(FN, 'kind', payload.kind, PASSPORT_KINDS);
    checkTick(FN, payload.tick);
    const actualKeys = Object.keys(payload).sort();
    if (actualKeys.length !== IMMIGRATION_FOREIGN_CONFIRMED_KEYS.length || !actualKeys.every((k, i) => k === IMMIGRATION_FOREIGN_CONFIRMED_KEYS[i])) {
        throw new TypeError(`${FN}: closed-tuple violation — expected ${JSON.stringify(IMMIGRATION_FOREIGN_CONFIRMED_KEYS)}, got ${JSON.stringify(actualKeys)}`);
    }
    const cleanPayload = { did_hash: payload.did_hash, grid: payload.grid, issuer_grid: payload.issuer_grid, kind: payload.kind, tick: payload.tick };
    const privacy = payloadPrivacyCheck(cleanPayload);
    if (!privacy.ok) throw new TypeError(`${FN}: privacy violation — path=${privacy.offendingPath}, keyword=${privacy.offendingKeyword}`);
    return audit.append('immigration.foreign_confirmed', payload.did_hash, cleanPayload);
}
