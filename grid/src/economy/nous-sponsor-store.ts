/**
 * Join-a-Grid S2 — Type A pairing. A human owns/sponsors a Nous; the human joins a
 * Grid THROUGH that Nous (land is Nous-only, D-NH-07 — the human never owns land, the
 * Nous holds the home). Keyed by (grid_name, human_did, nous_did) with a unique
 * constraint on (grid_name, nous_did) (migration v113) so at most one human sponsors
 * a given Nous per Grid (P-SPONSOR-01..04).
 *
 * PRIVATE: an ownership relationship, not a civic broadcast. No audit events,
 * allowlist +0 (same posture as ConversationStore). nous_sponsors, migrations v55 & v113.
 */
import type { Pool, ResultSetHeader, RowDataPacket } from 'mysql2/promise';

export class NousAlreadyClaimedError extends Error {
    readonly code = 'nous_already_claimed' as const;
    constructor(readonly gridName: string, readonly nousDid: string) {
        super('nous_already_claimed');
        this.name = 'NousAlreadyClaimedError';
    }
}

function isDuplicateEntryError(err: unknown): boolean {
    if (typeof err !== 'object' || err === null) return false;
    const code = 'code' in err ? err.code : undefined;
    const errno = 'errno' in err ? err.errno : undefined;
    return code === 'ER_DUP_ENTRY' || errno === 1062;
}

export class NousSponsorStore {
    constructor(private readonly pool: Pool) {}

    /**
     * A human claims ownership of a Nous inside a transaction guarded by
     * SELECT ... FOR UPDATE and UNIQUE (grid_name, nous_did):
     * - Same human re-claiming is idempotent (no error, no duplicate row).
     * - Another human attempting to claim an already-sponsored Nous throws
     *   NousAlreadyClaimedError (P-SPONSOR-01..03).
     */
    async claim(gridName: string, humanDid: string, nousDid: string, tick: number): Promise<void> {
        const conn = await this.pool.getConnection();
        try {
            await conn.beginTransaction();
            const [rows] = await conn.query<({ human_did: string } & RowDataPacket)[]>(
                `SELECT human_did FROM nous_sponsors WHERE grid_name = ? AND nous_did = ? FOR UPDATE`,
                [gridName, nousDid],
            );
            if (rows.length > 0) {
                if (rows[0].human_did === humanDid) {
                    await conn.commit();
                    return;
                }
                await conn.rollback();
                throw new NousAlreadyClaimedError(gridName, nousDid);
            }
            try {
                await conn.query(
                    `INSERT INTO nous_sponsors (grid_name, human_did, nous_did, created_at)
                     VALUES (?, ?, ?, ?)`,
                    [gridName, humanDid, nousDid, tick],
                );
            } catch (insertErr) {
                if (!isDuplicateEntryError(insertErr)) throw insertErr;
                await conn.rollback();
                const owner = await this.sponsorOf(gridName, nousDid);
                if (owner === humanDid) return;
                throw new NousAlreadyClaimedError(gridName, nousDid);
            }
            await conn.commit();
        } catch (err) {
            try { await conn.rollback(); } catch { /* ignore rollback error */ }
            throw err;
        } finally {
            conn.release();
        }
    }

    /** Release a human's ownership of a Nous (only the current owner's row is removed). */
    async release(gridName: string, humanDid: string, nousDid: string): Promise<boolean> {
        const [result] = await this.pool.query<ResultSetHeader>(
            `DELETE FROM nous_sponsors WHERE grid_name = ? AND human_did = ? AND nous_did = ?`,
            [gridName, humanDid, nousDid],
        );
        return result.affectedRows > 0;
    }

    /** The Nous existence-DIDs a human owns. */
    async sponsorsOf(gridName: string, humanDid: string): Promise<string[]> {
        const [rows] = await this.pool.query<({ nous_did: string } & RowDataPacket)[]>(
            `SELECT nous_did FROM nous_sponsors WHERE grid_name = ? AND human_did = ? LIMIT 200`,
            [gridName, humanDid],
        );
        return rows.map((r) => r.nous_did);
    }

    /** The human who owns a Nous, or null. */
    async sponsorOf(gridName: string, nousDid: string): Promise<string | null> {
        const [rows] = await this.pool.query<({ human_did: string } & RowDataPacket)[]>(
            `SELECT human_did FROM nous_sponsors WHERE grid_name = ? AND nous_did = ? LIMIT 1`,
            [gridName, nousDid],
        );
        return rows.length ? rows[0].human_did : null;
    }

    /** Does this human own this Nous? (the authorization check for S3 recommendations) */
    async owns(gridName: string, humanDid: string, nousDid: string): Promise<boolean> {
        const [rows] = await this.pool.query<RowDataPacket[]>(
            `SELECT 1 FROM nous_sponsors WHERE grid_name = ? AND human_did = ? AND nous_did = ? LIMIT 1`,
            [gridName, humanDid, nousDid],
        );
        return rows.length > 0;
    }
}
