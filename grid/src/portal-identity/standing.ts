/**
 * D-V3-48 Area A / Task A1 — the Portal identity service: a passport's standing.
 *
 * Reads, never writes. One existence-DID in, its standing out:
 *   exists      a Portal record of it: a person's account (human_users), a Nous's registered Brain key
 *               (brain_tokens, not revoked) or Grid registry entry (nous_registry), or any Civic-DID or
 *               recorded exile for it (both are only ever made for a Portal-known DID).
 *   citizenOf   Grids where its Civic-DID is in force: status exactly 'active' AND frozen exactly 0.
 *   frozenIn    Grids where its Civic-DID is frozen (any status; a frozen-then-revoked one stays here).
 *   exiledFrom  Grids that exiled it (portal_sanction_register, written by the police exile path).
 *
 * Fail-closed: a value that is not plainly "not frozen" counts as frozen; a status that is not
 * exactly 'active' is not citizenship. A malformed DID throws `invalid_did` before any query; a
 * database error propagates. The caller (the border) refuses on any throw.
 *
 * Citizenship is classified here in code (computeStanding), not in SQL, so the property test runs
 * the rule itself: P-IMM-01 — verification/PROPERTIES.md.
 */
import type { Pool, RowDataPacket } from 'mysql2/promise';
import { EXISTENCE_DID_RE } from '../util/id-patterns.js';
import type { PassportKind, PassportStanding, PortalIdentityService } from './types.js';

export type { PassportKind, PassportStanding, PortalIdentityService } from './types.js';

export class PortalIdentityError extends Error {
    constructor(readonly code: 'invalid_did') {
        super(code);
        this.name = 'PortalIdentityError';
    }
}

/** Longest existence-DID accepted (the DID columns are VARCHAR(255)). */
export const MAX_EXISTENCE_DID_LENGTH = 255;

/** The passport kind of a well-formed existence-DID; throws `invalid_did` otherwise. */
export function passportKindOf(existenceDid: unknown): PassportKind {
    if (typeof existenceDid !== 'string' || existenceDid.length > MAX_EXISTENCE_DID_LENGTH) {
        throw new PortalIdentityError('invalid_did');
    }
    const m = EXISTENCE_DID_RE.exec(existenceDid);
    if (!m) throw new PortalIdentityError('invalid_did');
    return m[1].toLowerCase() === 'human' ? 'human' : 'nous';
}

/** One civic_did_registry row for the DID, as read. */
export interface CitizenshipRow { readonly grid_name: unknown; readonly status: unknown; readonly frozen: unknown }
/** One portal_sanction_register row for the DID, as read. */
export interface SanctionRegisterRow { readonly grid_name: unknown; readonly kind: unknown }

/** Not frozen only when the column plainly says 0 (mysql2 gives a number; a string or boolean is
 *  tolerated). Anything else — 1, null, a surprise — is frozen. */
export function isUnfrozen(frozen: unknown): boolean {
    return frozen === 0 || frozen === '0' || frozen === false;
}

/** In force = status exactly 'active' and not frozen. */
export function isInForce(row: CitizenshipRow): boolean {
    return row.status === 'active' && isUnfrozen(row.frozen);
}

const gridOf = (v: unknown): string | null => (typeof v === 'string' && v.length > 0 ? v : null);
const sortedUnique = (xs: (string | null)[]): string[] =>
    [...new Set(xs.filter((x): x is string => x !== null))].sort();

/** The standing rule, pure. `accountKnown` = a Portal account / Brain key / registry entry exists. */
export function computeStanding(input: {
    readonly kind: PassportKind;
    readonly accountKnown: boolean;
    readonly citizenship: readonly CitizenshipRow[];
    readonly register: readonly SanctionRegisterRow[];
}): PassportStanding {
    const exists = input.accountKnown || input.citizenship.length > 0 || input.register.length > 0;
    if (!exists) return { exists: false, kind: null, citizenOf: [], frozenIn: [], exiledFrom: [] };
    const citizenOf = sortedUnique(input.citizenship.filter(isInForce).map((r) => gridOf(r.grid_name)));
    const frozenIn = sortedUnique(input.citizenship.filter((r) => !isUnfrozen(r.frozen)).map((r) => gridOf(r.grid_name)));
    const exiledFrom = sortedUnique(input.register.filter((r) => r.kind === 'exile').map((r) => gridOf(r.grid_name)))
        .map((grid) => ({ grid, kind: 'exile' as const }));
    return { exists, kind: input.kind, citizenOf, frozenIn, exiledFrom };
}

export const STANDING_SQL = {
    human: 'SELECT 1 AS found FROM human_users WHERE grid_name = ? AND did = ? LIMIT 1',
    brain: 'SELECT 1 AS found FROM brain_tokens WHERE grid_name = ? AND brain_did = ? AND revoked = 0 LIMIT 1',
    nous: 'SELECT 1 AS found FROM nous_registry WHERE grid_name = ? AND did = ? LIMIT 1',
    civic: 'SELECT grid_name, status, frozen FROM civic_did_registry WHERE existence_did = ?',
    register: 'SELECT grid_name, kind FROM portal_sanction_register WHERE existence_did = ?',
} as const;

/**
 * The Portal is hosted by this Grid's process: Portal accounts (human_users) and Brain keys
 * (brain_tokens) are kept under `gridName`. Civic-DIDs and exiles are read for every Grid.
 */
export function createPortalIdentityService(deps: { db: Pool; gridName: string }): PortalIdentityService {
    const { db, gridName } = deps;
    const found = async (sql: string, params: unknown[]): Promise<boolean> => {
        const [rows] = await db.query<RowDataPacket[]>(sql, params);
        return rows.length > 0;
    };
    return {
        async standing(existenceDid: string): Promise<PassportStanding> {
            const kind = passportKindOf(existenceDid);
            const accountKnown = kind === 'human'
                ? await found(STANDING_SQL.human, [gridName, existenceDid])
                : (await found(STANDING_SQL.brain, [gridName, existenceDid]))
                    || (await found(STANDING_SQL.nous, [gridName, existenceDid]));
            const [civicRows] = await db.query<(RowDataPacket & CitizenshipRow)[]>(STANDING_SQL.civic, [existenceDid]);
            const [registerRows] = await db.query<(RowDataPacket & SanctionRegisterRow)[]>(STANDING_SQL.register, [existenceDid]);
            return computeStanding({ kind, accountKnown, citizenship: civicRows, register: registerRows });
        },
    };
}
