/**
 * Phase 51 Type Mobility (Plan 1) — abandon + adopt. The abandoning operator is the human
 * who owns the Nous (the Join-a-Grid nous_sponsors pairing); on adoption the ownership is
 * transferred to the new human and the Nous stays Type A. Raw DIDs in the tables; the audit
 * chain carries only hashes (the sole-producer append functions).
 */
import { createHash } from 'node:crypto';
import type { Pool, PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import type { AuditChain } from '../audit/chain.js';
import { appendMobilityOperatorAbandoned } from '../audit/append-mobility-operator-abandoned.js';
import { appendMobilityAdoptionAttempted } from '../audit/append-mobility-adoption-attempted.js';
import { appendMobilityAdoptionSucceeded } from '../audit/append-mobility-adoption-succeeded.js';
import { appendMobilityConvertedToTypeB } from '../audit/append-mobility-converted-to-type-b.js';
import { appendMobilityDormancyEntered } from '../audit/append-mobility-dormancy-entered.js';
import { autoTypeBCivicDid } from './types.js';

const sha256Hex = (s: string): string => createHash('sha256').update(s).digest('hex');

export interface MobilityRow {
    nous_did: string; status: string; abandoned_by_human_did: string; window_end_tick: number;
}

export type AbandonResult = { ok: true } | { ok: false; reason: 'forbidden_in_v3.0' };
export type AdoptResult = { ok: true } | { ok: false; reason: 'not_adoptable' | 'window_expired' | 'forbidden_in_v3.0' };

export class MobilityStore {
    constructor(private readonly pool: Pool, private readonly audit: AuditChain) {}

    private async withTx<T>(
        fn: (exec: Pick<Pool, 'query'>) => Promise<{ commit: boolean; value: T }>,
    ): Promise<T> {
        if (typeof this.pool.getConnection !== 'function') {
            const out = await fn(this.pool);
            return out.value;
        }
        const conn: PoolConnection = await this.pool.getConnection();
        try {
            await conn.beginTransaction();
            const out = await fn(conn);
            if (out.commit) {
                await conn.commit();
            } else {
                await conn.rollback();
            }
            return out.value;
        } catch (err) {
            try { await conn.rollback(); } catch { /* surface primary error */ }
            throw err;
        } finally {
            conn.release();
        }
    }

    /** The owning operator declares it will stop hosting → open the adoption window.
     *  Refuses with forbidden_in_v3.0 if the Nous has already converted to Type B (D-V3-28). */
    async abandon(p: { gridName: string; nousDid: string; operatorDid: string; windowEndTick: number; tick: number }): Promise<AbandonResult> {
        const existing = await this.getRecord(p.gridName, p.nousDid);
        // B→A is blocked (D-V3-28): a converted Type B Nous can never be reset to adoption_pending.
        if (existing && existing.status === 'converted') {
            return { ok: false, reason: 'forbidden_in_v3.0' };
        }
        await this.pool.query(
            `INSERT INTO mobility_records (grid_name, nous_did, status, abandoned_by_human_did, abandoned_tick, window_end_tick)
             VALUES (?, ?, 'adoption_pending', ?, ?, ?)
             ON DUPLICATE KEY UPDATE
               status = IF(status = 'converted', 'converted', 'adoption_pending'),
               abandoned_by_human_did = IF(status = 'converted', abandoned_by_human_did, VALUES(abandoned_by_human_did)),
               abandoned_tick = IF(status = 'converted', abandoned_tick, VALUES(abandoned_tick)),
               window_end_tick = IF(status = 'converted', window_end_tick, VALUES(window_end_tick)),
               adopted_by_human_did = IF(status = 'converted', adopted_by_human_did, NULL),
               resolved_tick = IF(status = 'converted', resolved_tick, NULL)`,
            [p.gridName, p.nousDid, p.operatorDid, p.tick, p.windowEndTick],
        );
        appendMobilityOperatorAbandoned(this.audit, {
            nous_did_hash: sha256Hex(p.nousDid), operator_did_hash: sha256Hex(p.operatorDid), tick: p.tick, window_end_tick: p.windowEndTick,
        });
        return { ok: true };
    }

    async getRecord(gridName: string, nousDid: string): Promise<MobilityRow | null> {
        const [rows] = await this.pool.query<(MobilityRow & RowDataPacket)[]>(
            `SELECT nous_did, status, abandoned_by_human_did, window_end_tick FROM mobility_records WHERE grid_name = ? AND nous_did = ? LIMIT 1`,
            [gridName, nousDid],
        );
        return rows[0] ?? null;
    }

    /** Adopt an abandoned Nous. ALWAYS emits mobility.adoption_attempted (transparency).
     *  On success (record pending + within window) it atomically locks mobility_records FOR UPDATE,
     *  guards the status transition with status = 'adoption_pending' + affectedRows === 1,
     *  transfers ownership in nous_sponsors AND brain_tokens.operator_did (P-MOBILITY-07..08),
     *  and emits mobility.adoption_succeeded. Returns the outcome. */
    async adopt(p: { gridName: string; nousDid: string; adopterDid: string; tick: number }): Promise<AdoptResult> {
        appendMobilityAdoptionAttempted(this.audit, { adopter_did_hash: sha256Hex(p.adopterDid), nous_did_hash: sha256Hex(p.nousDid), tick: p.tick });
        const result = await this.withTx<AdoptResult>(async (exec) => {
            const [rows] = await exec.query<(MobilityRow & RowDataPacket)[]>(
                `SELECT nous_did, status, abandoned_by_human_did, window_end_tick FROM mobility_records WHERE grid_name = ? AND nous_did = ? LIMIT 1 FOR UPDATE`,
                [p.gridName, p.nousDid],
            );
            const rec = rows[0] ?? null;
            // B→A is blocked (D-V3-28): a converted Type B Nous can never be adopted back to Type A.
            if (rec && rec.status === 'converted') return { commit: false, value: { ok: false, reason: 'forbidden_in_v3.0' } };
            if (!rec || rec.status !== 'adoption_pending') return { commit: false, value: { ok: false, reason: 'not_adoptable' } };
            if (p.tick > rec.window_end_tick) return { commit: false, value: { ok: false, reason: 'window_expired' } };

            const [upd] = await exec.query<ResultSetHeader>(
                `UPDATE mobility_records SET status = 'adopted', adopted_by_human_did = ?, resolved_tick = ? WHERE grid_name = ? AND nous_did = ? AND status = 'adoption_pending'`,
                [p.adopterDid, p.tick, p.gridName, p.nousDid],
            );
            if (!Array.isArray(upd) && typeof upd?.affectedRows === 'number' && upd.affectedRows !== 1) {
                return { commit: false, value: { ok: false, reason: 'not_adoptable' } };
            }

            // Transfer ownership: drop any previous sponsor pairing for (grid_name, nous_did), seat the adopter,
            // and transfer brain_tokens.operator_did so the ex-operator loses fork / brain-settings access.
            await exec.query(`DELETE FROM nous_sponsors WHERE grid_name = ? AND nous_did = ?`, [p.gridName, p.nousDid]);
            await exec.query(
                `INSERT INTO nous_sponsors (grid_name, human_did, nous_did, created_at) VALUES (?, ?, ?, ?)
                 ON DUPLICATE KEY UPDATE human_did = VALUES(human_did), created_at = VALUES(created_at)`,
                [p.gridName, p.adopterDid, p.nousDid, p.tick],
            );
            await exec.query(
                `UPDATE brain_tokens SET operator_did = ? WHERE grid_name = ? AND brain_did = ?`,
                [p.adopterDid, p.gridName, p.nousDid],
            );
            return { commit: true, value: { ok: true } };
        });
        if (!result.ok) return result;
        appendMobilityAdoptionSucceeded(this.audit, { adopter_did_hash: sha256Hex(p.adopterDid), nous_did_hash: sha256Hex(p.nousDid), tick: p.tick });
        return { ok: true };
    }

    /** Window expired with no adopter → convert to Foundation-hosted Type B. The Existence-DID
     *  is preserved; a new auto Civic-DID is issued; the old human's nous_sponsors pairing is
     *  deleted and brain_tokens.operator_did is cleared to NULL atomically with setting
     *  status = 'converted' (D-V3-28 / P-MOBILITY-07..08); the Nous enters dormancy
     *  awaiting its Type B endowment. Emits mobility.converted_to_type_b + mobility.dormancy_entered.
     *  Returns the new Civic-DID, or null if the record isn't an expired pending abandonment. */
    async convertToTypeB(p: { gridName: string; nousDid: string; tick: number }): Promise<string | null> {
        const autoCivicDid = await this.withTx<string | null>(async (exec) => {
            const [rows] = await exec.query<(MobilityRow & RowDataPacket)[]>(
                `SELECT nous_did, status, abandoned_by_human_did, window_end_tick FROM mobility_records WHERE grid_name = ? AND nous_did = ? LIMIT 1 FOR UPDATE`,
                [p.gridName, p.nousDid],
            );
            const rec = rows[0] ?? null;
            if (!rec || rec.status !== 'adoption_pending' || p.tick <= rec.window_end_tick) {
                return { commit: false, value: null };
            }
            const [upd] = await exec.query<ResultSetHeader>(
                `UPDATE mobility_records SET status = 'converted', resolved_tick = ? WHERE grid_name = ? AND nous_did = ? AND status = 'adoption_pending'`,
                [p.tick, p.gridName, p.nousDid],
            );
            if (!Array.isArray(upd) && typeof upd?.affectedRows === 'number' && upd.affectedRows !== 1) {
                return { commit: false, value: null };
            }
            const issued = autoTypeBCivicDid(p.nousDid, sha256Hex(p.nousDid).slice(0, 16));
            // D-V3-28 + P-MOBILITY-08: sever the old operator's Type A sponsor pairing and clear
            // brain_tokens.operator_did atomically with Type B conversion.
            await exec.query(
                `DELETE FROM nous_sponsors WHERE grid_name = ? AND nous_did = ?`,
                [p.gridName, p.nousDid],
            );
            await exec.query(
                `UPDATE brain_tokens SET operator_did = NULL WHERE grid_name = ? AND brain_did = ?`,
                [p.gridName, p.nousDid],
            );
            return { commit: true, value: issued };
        });
        if (!autoCivicDid) return null;
        appendMobilityConvertedToTypeB(this.audit, { auto_civic_did_hash: sha256Hex(autoCivicDid), nous_did_hash: sha256Hex(p.nousDid), tick: p.tick });
        appendMobilityDormancyEntered(this.audit, { nous_did_hash: sha256Hex(p.nousDid), tick: p.tick });
        return autoCivicDid;
    }
}
