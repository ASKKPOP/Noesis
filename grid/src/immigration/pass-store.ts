/**
 * D-V3-48 Area B / Task B1 — where visitor passes are kept, so a pass can be revoked and so a
 * Nous's Brain (which carries no pass token, R-B1) can be found to hold a live one.
 *
 * Table immigration_passes (schema v84; token_hash since v94, D-PQC-05). A pass is live when it is not revoked and its expiry is
 * after "now". Every read error propagates: the caller refuses (fail-closed).
 */
import type { Pool, RowDataPacket, ResultSetHeader } from 'mysql2/promise';

export interface PassRow {
    readonly passId: string;
    readonly existenceDid: string;
    readonly gridName: string;
    readonly issuedAt: number;
    readonly expiresAt: number;
    readonly revokedAt: number | null;
    /** 'visitor' (the border admitted a non-citizen) or 'citizen' (a citizen person's pass). */
    readonly basis: PassBasis;
    /** SHA-256 (hex) of the pass token (D-PQC-05); null for a pass issued before, which no token opens. */
    readonly tokenHash: string | null;
}

export type PassBasis = 'visitor' | 'citizen';

export interface PassStore {
    insert(row: PassRow): Promise<void>;
    get(passId: string): Promise<PassRow | null>;
    /** The live passes held by this DID in this Grid at `now` (ms). */
    liveFor(existenceDid: string, gridName: string, now: number): Promise<PassRow[]>;
    /** Marks the pass revoked; false when there was no such unrevoked pass. */
    revoke(passId: string, at: number): Promise<boolean>;
    /** How many distinct DIDs hold a live VISITOR pass of this Grid at `now` (ms). A count only. */
    countVisitorsPresent(gridName: string, now: number): Promise<number>;
}

/** A pass is live iff not revoked and not yet expired. The one rule both stores use. */
export function isLive(row: PassRow, now: number): boolean {
    return row.revokedAt === null && row.expiresAt > now;
}

/**
 * P-IMMINFO-01 — visitors present: the number of distinct existence-DIDs holding at least one
 * live (isLive) pass of basis 'visitor' in `gridName`. Citizen passes, other Grids' passes,
 * revoked and expired passes never count; two passes of one DID count once.
 */
export function visitorsPresent(rows: Iterable<PassRow>, gridName: string, now: number): number {
    const dids = new Set<string>();
    for (const r of rows) {
        if (r.gridName === gridName && r.basis === 'visitor' && isLive(r, now)) dids.add(r.existenceDid);
    }
    return dids.size;
}

export const PASS_SQL = {
    insert: 'INSERT INTO immigration_passes (pass_id, existence_did, grid_name, issued_at, expires_at, revoked_at, basis, token_hash) VALUES (?, ?, ?, ?, ?, NULL, ?, ?)',
    get: 'SELECT pass_id, existence_did, grid_name, issued_at, expires_at, revoked_at, basis, token_hash FROM immigration_passes WHERE pass_id = ? LIMIT 1',
    liveFor: 'SELECT pass_id, existence_did, grid_name, issued_at, expires_at, revoked_at, basis, token_hash FROM immigration_passes '
        + 'WHERE existence_did = ? AND grid_name = ? AND revoked_at IS NULL AND expires_at > ?',
    revoke: 'UPDATE immigration_passes SET revoked_at = ? WHERE pass_id = ? AND revoked_at IS NULL',
    // P-IMMINFO-01: the same live rule as isLive (revoked_at IS NULL AND expires_at > now), visitor basis only.
    countVisitorsPresent: 'SELECT COUNT(DISTINCT existence_did) AS n FROM immigration_passes '
        + "WHERE grid_name = ? AND basis = 'visitor' AND revoked_at IS NULL AND expires_at > ?",
} as const;

interface Row extends RowDataPacket {
    pass_id: string; existence_did: string; grid_name: string;
    issued_at: number | string; expires_at: number | string; revoked_at: number | string | null; basis: string;
    token_hash: string | null;
}

function fromRow(r: Row): PassRow {
    return {
        passId: String(r.pass_id),
        existenceDid: String(r.existence_did),
        gridName: String(r.grid_name),
        issuedAt: Number(r.issued_at),
        expiresAt: Number(r.expires_at),
        revokedAt: r.revoked_at === null ? null : Number(r.revoked_at),
        // fail-closed: anything but exactly 'visitor' is the stricter citizen basis
        basis: r.basis === 'visitor' ? 'visitor' : 'citizen',
        tokenHash: typeof r.token_hash === 'string' && /^[0-9a-f]{64}$/.test(r.token_hash) ? r.token_hash : null,
    };
}

export class MySqlPassStore implements PassStore {
    constructor(private readonly pool: Pool) {}

    async insert(row: PassRow): Promise<void> {
        await this.pool.query(PASS_SQL.insert, [row.passId, row.existenceDid, row.gridName, row.issuedAt, row.expiresAt, row.basis, row.tokenHash]);
    }

    async get(passId: string): Promise<PassRow | null> {
        const [rows] = await this.pool.query<Row[]>(PASS_SQL.get, [passId]);
        return rows.length > 0 ? fromRow(rows[0]) : null;
    }

    async liveFor(existenceDid: string, gridName: string, now: number): Promise<PassRow[]> {
        const [rows] = await this.pool.query<Row[]>(PASS_SQL.liveFor, [existenceDid, gridName, now]);
        // The SQL already filters; the rule is applied again so a surprising row can never count.
        return rows.map(fromRow).filter((r) => isLive(r, now));
    }

    async revoke(passId: string, at: number): Promise<boolean> {
        const [res] = await this.pool.query<ResultSetHeader>(PASS_SQL.revoke, [at, passId]);
        return res.affectedRows > 0;
    }

    async countVisitorsPresent(gridName: string, now: number): Promise<number> {
        const [rows] = await this.pool.query<RowDataPacket[]>(PASS_SQL.countVisitorsPresent, [gridName, now]);
        const raw: unknown = rows[0]?.['n'];
        const n = typeof raw === 'number' || typeof raw === 'string' || typeof raw === 'bigint' ? Number(raw) : NaN;
        // a missing or malformed count is an unreadable count (null on the wall), never 0
        if (!Number.isSafeInteger(n) || n < 0 || (typeof raw === 'string' && raw.trim() === '')) throw new Error('bad visitor count');
        return n;
    }
}

/** In-process store: used when the Grid runs without a database (tests, a bare dev Grid). */
export class InMemoryPassStore implements PassStore {
    readonly rows = new Map<string, PassRow>();

    async insert(row: PassRow): Promise<void> {
        if (this.rows.has(row.passId)) throw new Error('duplicate pass_id');
        this.rows.set(row.passId, { ...row });
    }

    async get(passId: string): Promise<PassRow | null> {
        const r = this.rows.get(passId);
        return r ? { ...r } : null;
    }

    async liveFor(existenceDid: string, gridName: string, now: number): Promise<PassRow[]> {
        return [...this.rows.values()].filter((r) => r.existenceDid === existenceDid && r.gridName === gridName && isLive(r, now));
    }

    async revoke(passId: string, at: number): Promise<boolean> {
        const r = this.rows.get(passId);
        if (!r || r.revokedAt !== null) return false;
        this.rows.set(passId, { ...r, revokedAt: at });
        return true;
    }

    async countVisitorsPresent(gridName: string, now: number): Promise<number> {
        return visitorsPresent(this.rows.values(), gridName, now);
    }
}
