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

export type NousClaimForbiddenReason = 'type_b_forbidden' | 'registrant_mismatch';

export class NousClaimForbiddenError extends Error {
    readonly code: NousClaimForbiddenReason;
    constructor(
        readonly gridName: string,
        readonly nousDid: string,
        reason: NousClaimForbiddenReason,
    ) {
        super(reason);
        this.code = reason;
        this.name = 'NousClaimForbiddenError';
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
     * - Rejects converted Type B (`mobility_records`), Foundation/ceremony Type B (`type_b_registry`),
     *   and live `nous_registrations` where `nous_type = 'B'` or `registrant_did <> humanDid`
     *   (P-BRAINCLAIM-02 / D-V3-28 / D-V3-33).
     * - Same human re-claiming is idempotent (no error, no duplicate row).
     * - Another human attempting to claim an already-sponsored Nous throws
     *   NousAlreadyClaimedError (P-SPONSOR-01..03).
     */
    async claim(gridName: string, humanDid: string, nousDid: string, tick: number): Promise<void> {
        const conn = await this.pool.getConnection();
        try {
            await conn.beginTransaction();
            const [mobRows] = await conn.query<({ status: string } & RowDataPacket)[]>(
                `SELECT nous_did, status, abandoned_by_human_did, window_end_tick FROM mobility_records WHERE grid_name = ? AND nous_did = ? LIMIT 1 FOR UPDATE`,
                [gridName, nousDid],
            );
            if (mobRows[0]?.status === 'converted') {
                await conn.rollback();
                throw new NousClaimForbiddenError(gridName, nousDid, 'type_b_forbidden');
            }
            const [typeBRows] = await conn.query<RowDataPacket[]>(
                `SELECT 1 FROM type_b_registry WHERE grid_name = ? AND type_b_did = ? AND \`status\` <> 'rejected' LIMIT 1 FOR UPDATE`,
                [gridName, nousDid],
            );
            if (typeBRows.length > 0) {
                await conn.rollback();
                throw new NousClaimForbiddenError(gridName, nousDid, 'type_b_forbidden');
            }
            const [regRows] = await conn.query<({ nous_type: string; registrant_did: string } & RowDataPacket)[]>(
                `SELECT nous_type, registrant_did FROM nous_registrations WHERE target_grid = ? AND nous_did = ? AND \`status\` <> 'rejected' LIMIT 1 FOR UPDATE`,
                [gridName, nousDid],
            );
            if (regRows[0]) {
                if (regRows[0].nous_type === 'B') {
                    await conn.rollback();
                    throw new NousClaimForbiddenError(gridName, nousDid, 'type_b_forbidden');
                }
                if (regRows[0].registrant_did !== humanDid) {
                    await conn.rollback();
                    throw new NousClaimForbiddenError(gridName, nousDid, 'registrant_mismatch');
                }
            }
            const [brainRows] = await conn.query<({ operator_did: string | null } & RowDataPacket)[]>(
                `SELECT operator_did FROM brain_tokens WHERE grid_name = ? AND brain_did = ? LIMIT 1 FOR UPDATE`,
                [gridName, nousDid],
            );
            if (brainRows[0]?.operator_did != null && brainRows[0].operator_did !== humanDid) {
                await conn.rollback();
                throw new NousAlreadyClaimedError(gridName, nousDid);
            }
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
