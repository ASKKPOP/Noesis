/**
 * D-V3-48 — sole producer of immigration.pass_revoked.
 *
 * A visitor pass was revoked before its expiry. actorDid = did_hash. 4-key closed tuple (alpha).
 */
import type { AuditChain } from './chain.js';
import type { AuditEntry } from './types.js';
import { payloadPrivacyCheck } from './broadcast-allowlist.js';
import { PASS_ID_RE, checkGrid, checkHash, checkObject, checkTick } from './immigration-audit-shared.js';

export const IMMIGRATION_PASS_REVOKED_KEYS = ['did_hash', 'grid', 'pass_id', 'tick'] as const;

export interface ImmigrationPassRevokedPayload {
    did_hash: string;
    grid: string;
    pass_id: string;
    tick: number;
}

const FN = 'appendImmigrationPassRevoked';

export function appendImmigrationPassRevoked(audit: AuditChain, payload: ImmigrationPassRevokedPayload): AuditEntry {
    checkObject(FN, payload);
    checkHash(FN, 'did_hash', payload.did_hash);
    checkGrid(FN, 'grid', payload.grid);
    if (typeof payload.pass_id !== 'string' || !PASS_ID_RE.test(payload.pass_id)) {
        throw new TypeError(`${FN}: pass_id must be a UUID, got ${JSON.stringify(payload.pass_id)}`);
    }
    checkTick(FN, payload.tick);
    const actualKeys = Object.keys(payload).sort();
    if (actualKeys.length !== IMMIGRATION_PASS_REVOKED_KEYS.length || !actualKeys.every((k, i) => k === IMMIGRATION_PASS_REVOKED_KEYS[i])) {
        throw new TypeError(`${FN}: closed-tuple violation — expected ${JSON.stringify(IMMIGRATION_PASS_REVOKED_KEYS)}, got ${JSON.stringify(actualKeys)}`);
    }
    const cleanPayload = { did_hash: payload.did_hash, grid: payload.grid, pass_id: payload.pass_id, tick: payload.tick };
    const privacy = payloadPrivacyCheck(cleanPayload);
    if (!privacy.ok) throw new TypeError(`${FN}: privacy violation — path=${privacy.offendingPath}, keyword=${privacy.offendingKeyword}`);
    return audit.append('immigration.pass_revoked', payload.did_hash, cleanPayload);
}
