/**
 * Phase 39 — Operator Brain data accessors (TENANT-01 / D-39-10)
 * CI gate: check-operator-scope-typing.mjs requires operatorDid: string in all exports.
 */
import type { Pool, RowDataPacket, ResultSetHeader } from 'mysql2/promise';
import type { BrainTokenRecord } from '../../db/stores/brain-token-store.js';

interface BrainTokenRow extends RowDataPacket {
    brain_did: string;
    public_key_jwk: string | Record<string, unknown>;
    issued_at: number;
    expires_at: number;
    revoked: number;
    operator_did: string | null;
}

function rowToRecord(row: BrainTokenRow): BrainTokenRecord {
    const publicKeyJwk = typeof row.public_key_jwk === 'string'
        ? (JSON.parse(row.public_key_jwk) as Record<string, unknown>)
        : row.public_key_jwk;
    return {
        brainDid: row.brain_did,
        publicKeyJwk,
        issuedAt: row.issued_at,
        expiresAt: row.expires_at,
        revoked: row.revoked === 1,
        operatorDid: row.operator_did,
    };
}

export async function findByOperator(
    pool: Pool,
    gridName: string,
    operatorDid: string,
): Promise<BrainTokenRecord[]> {
    const [rows] = await pool.query<BrainTokenRow[]>(
        `SELECT brain_did, public_key_jwk, issued_at, expires_at, revoked, operator_did
         FROM brain_tokens
         WHERE grid_name = ? AND operator_did = ? AND revoked = 0`,
        [gridName, operatorDid],
    );
    return rows.map(rowToRecord);
}

export async function countActiveByOperator(
    pool: Pool,
    gridName: string,
    operatorDid: string,
): Promise<number> {
    const [rows] = await pool.query<Array<{ cnt: number } & RowDataPacket>>(
        `SELECT COUNT(*) AS cnt FROM brain_tokens
         WHERE grid_name = ? AND operator_did = ? AND revoked = 0
           AND expires_at > UNIX_TIMESTAMP()`,
        [gridName, operatorDid],
    );
    return rows[0]?.cnt ?? 0;
}

export async function setOwner(
    pool: Pool,
    gridName: string,
    operatorDid: string,
    brainDid: string,
): Promise<boolean> {
    const [result] = await pool.query<ResultSetHeader>(
        `UPDATE brain_tokens SET operator_did = ?
         WHERE grid_name = ? AND brain_did = ? AND operator_did IS NULL`,
        [operatorDid, gridName, brainDid],
    );
    return result.affectedRows === 1;
}

export type ClaimBrainResult =
    | { ok: true }
    | { ok: false; reason: 'quota_exceeded'; current: number; limit: number }
    | { ok: false; reason: 'already_claimed' }
    | { ok: false; reason: 'type_b_forbidden' }
    | { ok: false; reason: 'not_brain_sponsor' };

/**
 * Atomically check the operator's active Brain quota and claim ownership of `brainDid`
 * inside a single transaction with `FOR UPDATE` locking (P-BRAINQUOTA-01 / P-BRAINCLAIM-01 / D-39-06).
 * Rejects Type B Nous (`type_b_registry`, `mobility_records` converted, or Type B registration)
 * and rejects claiming a Brain bound to a different human in `nous_sponsors` or `nous_registrations`.
 */
export async function claimBrainWithinQuota(
    pool: Pool,
    gridName: string,
    operatorDid: string,
    brainDid: string,
    limit: number,
): Promise<ClaimBrainResult> {
    const conn = await pool.getConnection();
    try {
        await conn.beginTransaction();
        const [activeRows] = await conn.query<Array<{ brain_did: string } & RowDataPacket>>(
            `SELECT brain_did FROM brain_tokens
             WHERE grid_name = ? AND operator_did = ? AND revoked = 0
               AND expires_at > UNIX_TIMESTAMP()
             FOR UPDATE`,
            [gridName, operatorDid],
        );
        const current = activeRows.length;
        if (current >= limit) {
            await conn.rollback();
            return { ok: false, reason: 'quota_exceeded', current, limit };
        }
        const [targetRows] = await conn.query<Array<{ operator_did: string | null } & RowDataPacket>>(
            `SELECT operator_did FROM brain_tokens
             WHERE grid_name = ? AND brain_did = ?
             FOR UPDATE`,
            [gridName, brainDid],
        );
        const target = targetRows[0];
        if (!target || target.operator_did !== null) {
            await conn.rollback();
            return { ok: false, reason: 'already_claimed' };
        }
        const [typeBRows] = await conn.query<RowDataPacket[]>(
            `SELECT 1 FROM type_b_registry
             WHERE grid_name = ? AND type_b_did = ? AND \`status\` <> 'rejected'
             LIMIT 1 FOR UPDATE`,
            [gridName, brainDid],
        );
        if (typeBRows.length > 0) {
            await conn.rollback();
            return { ok: false, reason: 'type_b_forbidden' };
        }
        const [mobRows] = await conn.query<Array<{ status: string } & RowDataPacket>>(
            `SELECT \`status\` FROM mobility_records
             WHERE grid_name = ? AND nous_did = ?
             LIMIT 1 FOR UPDATE`,
            [gridName, brainDid],
        );
        if (mobRows[0]?.status === 'converted') {
            await conn.rollback();
            return { ok: false, reason: 'type_b_forbidden' };
        }
        const [sponsorRows] = await conn.query<Array<{ human_did: string } & RowDataPacket>>(
            `SELECT human_did FROM nous_sponsors
             WHERE grid_name = ? AND nous_did = ?
             LIMIT 1 FOR UPDATE`,
            [gridName, brainDid],
        );
        if (sponsorRows[0] && sponsorRows[0].human_did !== operatorDid) {
            await conn.rollback();
            return { ok: false, reason: 'not_brain_sponsor' };
        }
        const [regRows] = await conn.query<Array<{ nous_type: string; registrant_did: string } & RowDataPacket>>(
            `SELECT nous_type, registrant_did FROM nous_registrations
             WHERE target_grid = ? AND nous_did = ? AND \`status\` <> 'rejected'
             LIMIT 1 FOR UPDATE`,
            [gridName, brainDid],
        );
        if (regRows[0]) {
            if (regRows[0].nous_type === 'B') {
                await conn.rollback();
                return { ok: false, reason: 'type_b_forbidden' };
            }
            if (regRows[0].registrant_did !== operatorDid) {
                await conn.rollback();
                return { ok: false, reason: 'not_brain_sponsor' };
            }
        }
        const [result] = await conn.query<ResultSetHeader>(
            `UPDATE brain_tokens SET operator_did = ?
             WHERE grid_name = ? AND brain_did = ? AND operator_did IS NULL`,
            [operatorDid, gridName, brainDid],
        );
        if (result.affectedRows !== 1) {
            await conn.rollback();
            return { ok: false, reason: 'already_claimed' };
        }
        await conn.commit();
        return { ok: true };
    } catch (err) {
        try { await conn.rollback(); } catch { /* surface the primary error */ }
        throw err;
    } finally {
        conn.release();
    }
}

export async function ownsBrain(
    pool: Pool,
    gridName: string,
    operatorDid: string,
    brainDid: string,
): Promise<boolean> {
    const [rows] = await pool.query<RowDataPacket[]>(
        `SELECT 1 FROM brain_tokens
         WHERE grid_name = ? AND brain_did = ? AND operator_did = ?
         LIMIT 1`,
        [gridName, brainDid, operatorDid],
    );
    return rows.length > 0;
}
