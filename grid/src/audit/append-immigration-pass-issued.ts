/**
 * D-V3-48 — sole producer of immigration.pass_issued.
 *
 * The border issued a visitor pass. `foreign_exile_grid` names the other Grids (comma-joined,
 * sorted; '' when none) that exiled the holder — the Portal tells only {grid, kind}, never why;
 * Genesis admits and records it (default law). `home_citizenship_not_in_force` names the other
 * Grids that answered the holder's citizenship there is not in force — ignored, never a refusal
 * (lead ruling 2026-11-29). actorDid = did_hash. 8-key closed tuple (alpha).
 */
import type { AuditChain } from './chain.js';
import type { AuditEntry } from './types.js';
import { payloadPrivacyCheck } from './broadcast-allowlist.js';
import { GRID_SLUG_RE, PASS_ID_RE, PASSPORT_KINDS, checkGrid, checkHash, checkObject, checkOneOf, checkTick } from './immigration-audit-shared.js';

export const IMMIGRATION_PASS_ISSUED_KEYS = ['did_hash', 'expires_at', 'foreign_exile_grid', 'grid', 'home_citizenship_not_in_force', 'kind', 'pass_id', 'tick'] as const;

export interface ImmigrationPassIssuedPayload {
    did_hash: string;
    /** Pass expiry, ms since the epoch. */
    expires_at: number;
    foreign_exile_grid: string;
    grid: string;
    /** Other Grids (comma-joined, sorted; '' when none) whose citizenship the holder's home Grid
     *  reported not in force: ignored at this border (no reason, no sanction kind). */
    home_citizenship_not_in_force: string;
    kind: 'human' | 'nous';
    pass_id: string;
    tick: number;
}

const FN = 'appendImmigrationPassIssued';

export function appendImmigrationPassIssued(audit: AuditChain, payload: ImmigrationPassIssuedPayload): AuditEntry {
    checkObject(FN, payload);
    checkHash(FN, 'did_hash', payload.did_hash);
    if (!Number.isSafeInteger(payload.expires_at) || payload.expires_at <= 0) {
        throw new TypeError(`${FN}: expires_at must be a positive integer, got ${JSON.stringify(payload.expires_at)}`);
    }
    if (typeof payload.foreign_exile_grid !== 'string'
        || (payload.foreign_exile_grid !== '' && !payload.foreign_exile_grid.split(',').every((g) => GRID_SLUG_RE.test(g)))) {
        throw new TypeError(`${FN}: foreign_exile_grid must be '' or comma-joined Grid slugs, got ${JSON.stringify(payload.foreign_exile_grid)}`);
    }
    if (typeof payload.home_citizenship_not_in_force !== 'string'
        || (payload.home_citizenship_not_in_force !== '' && !payload.home_citizenship_not_in_force.split(',').every((g) => GRID_SLUG_RE.test(g)))) {
        throw new TypeError(`${FN}: home_citizenship_not_in_force must be '' or comma-joined Grid slugs, got ${JSON.stringify(payload.home_citizenship_not_in_force)}`);
    }
    checkGrid(FN, 'grid', payload.grid);
    checkOneOf(FN, 'kind', payload.kind, PASSPORT_KINDS);
    if (typeof payload.pass_id !== 'string' || !PASS_ID_RE.test(payload.pass_id)) {
        throw new TypeError(`${FN}: pass_id must be a UUID, got ${JSON.stringify(payload.pass_id)}`);
    }
    checkTick(FN, payload.tick);
    const actualKeys = Object.keys(payload).sort();
    if (actualKeys.length !== IMMIGRATION_PASS_ISSUED_KEYS.length || !actualKeys.every((k, i) => k === IMMIGRATION_PASS_ISSUED_KEYS[i])) {
        throw new TypeError(`${FN}: closed-tuple violation — expected ${JSON.stringify(IMMIGRATION_PASS_ISSUED_KEYS)}, got ${JSON.stringify(actualKeys)}`);
    }
    const cleanPayload = {
        did_hash: payload.did_hash, expires_at: payload.expires_at, foreign_exile_grid: payload.foreign_exile_grid,
        grid: payload.grid, home_citizenship_not_in_force: payload.home_citizenship_not_in_force,
        kind: payload.kind, pass_id: payload.pass_id, tick: payload.tick,
    };
    const privacy = payloadPrivacyCheck(cleanPayload);
    if (!privacy.ok) throw new TypeError(`${FN}: privacy violation — path=${privacy.offendingPath}, keyword=${privacy.offendingKeyword}`);
    return audit.append('immigration.pass_issued', payload.did_hash, cleanPayload);
}
