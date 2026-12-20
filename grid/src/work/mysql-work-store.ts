/**
 * WorkStore on MySQL — table `works` (migration v82). The card is kept as text, not as a
 * JSON column: MySQL rewrites JSON values, and `card_hash` is the sha256 of the exact
 * text. `replace` is the version check: the row changes only while it still holds the
 * version the write was based on.
 */
import { beginConfiguredStandingTransaction, hasCurrentGridExile } from '../portal-identity/configured-standing.js';
import type { Pool, PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import type { WorkCard } from './work-logic.js';
import { workMemberKind, workRow, type WorkListOptions, type WorkRow, type WorkStore } from './work-service.js';
import type { WorkActionReceipt } from './work-cas.js';

interface StoredRow extends RowDataPacket { card_json: string; card_hash: string; clock_epoch?: number | string | null; clock_started_at?: number | string | null; clock_lifetime_origin?: number | string | null }

const toRow = (r: StoredRow): WorkRow => ({ card: JSON.parse(r.card_json) as WorkCard, json: r.card_json, hash: r.card_hash,
    ...(r.clock_epoch != null && r.clock_started_at != null && r.clock_lifetime_origin != null ? { clockBinding: {
        epoch: Number(r.clock_epoch), started_at: Number(r.clock_started_at), lifetime_origin: Number(r.clock_lifetime_origin),
    } } : {}) });

export class MysqlWorkStore implements WorkStore {
    constructor(private readonly pool: Pool) {}

    async insert(row: WorkRow): Promise<void> {
        const c = row.card;
        await this.pool.query(
            `INSERT INTO works
               (grid_name, work_id, stage, owner_civic_did, builder_civic_did, version, card_json, card_hash, created_tick, updated_tick)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [c.grid, c.work_id, c.stage, c.owner, c.builder, c.version, row.json, row.hash, c.created_tick, c.updated_tick],
        );
    }

    async get(gridName: string, workId: string): Promise<WorkRow | null> {
        const [rows] = await this.pool.query<StoredRow[]>(
            `SELECT card_json, card_hash, clock_epoch, clock_started_at, clock_lifetime_origin FROM works WHERE grid_name = ? AND work_id = ? LIMIT 1`,
            [gridName, workId],
        );
        return rows[0] ? toRow(rows[0]) : null;
    }

    async replace(expectedVersion: number, row: WorkRow): Promise<boolean> {
        const c = row.card;
        const [res] = await this.pool.query<ResultSetHeader>(
            `UPDATE works SET stage = ?, version = ?, card_json = ?, card_hash = ?, updated_tick = ?
              WHERE grid_name = ? AND work_id = ? AND version = ?`,
            [c.stage, c.version, row.json, row.hash, c.updated_tick, c.grid, c.work_id, expectedVersion],
        );
        return res.affectedRows === 1;
    }

    private async withReceipt(row: WorkRow, receipt: WorkActionReceipt,
        change: (conn: PoolConnection) => Promise<boolean>, guard?: () => boolean,
        additionalNous: readonly string[] = []): Promise<boolean> {
        const conn = await this.pool.getConnection();
        try {
            await beginConfiguredStandingTransaction(conn);
            // P-GRIDWORKCAS-01: lock the exact acting Nous (and assigned builder on
            // creation) before changing the card. A concurrent freeze/revocation
            // either wins before this check or waits until the atomic write commits.
            const members = [...new Set([receipt.civic_did, ...additionalNous])].sort();
            for (const did of members) {
                const [rows] = await conn.query<RowDataPacket[]>(
                    'SELECT existence_did, status, frozen FROM civic_did_registry WHERE grid_name = BINARY ? AND civic_did = BINARY ? FOR UPDATE',
                    [row.card.grid, did],
                );
                const member = rows[0];
                if (workMemberKind(member && { existenceDid: member.existence_did, status: member.status, frozen: member.frozen }) !== 'nous' ||
                    await hasCurrentGridExile(conn,row.card.grid,member.existence_did,true)) {
                    await conn.rollback();
                    return false;
                }
            }
            if (!await change(conn) || (guard && !guard())) { await conn.rollback(); return false; }
            await conn.execute('INSERT INTO work_action_receipts (grid_name,civic_did,operation_key,receipt_json) VALUES (?,?,?,?)',
                [row.card.grid, receipt.civic_did, receipt.operation_key, JSON.stringify(receipt)]);
            if (guard && !guard()) { await conn.rollback(); return false; }
            await conn.commit();
            return true;
        } catch (err) {
            try { await conn.rollback(); } catch { /* preserve first error */ }
            if ((err as { code?: string }).code === 'ER_DUP_ENTRY') return false;
            throw err;
        } finally { conn.release(); }
    }

    async insertWithReceipt(row: WorkRow, receipt: WorkActionReceipt, guard?: () => boolean): Promise<boolean> {
        const c = row.card;
        return this.withReceipt(row, receipt, async conn => {
            await conn.execute(`INSERT INTO works (grid_name, work_id, stage, owner_civic_did, builder_civic_did, version, card_json, card_hash, created_tick, updated_tick, clock_epoch, clock_started_at, clock_lifetime_origin)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                [c.grid, c.work_id, c.stage, c.owner, c.builder, c.version, row.json, row.hash, c.created_tick, c.updated_tick,
                    row.clockBinding?.epoch ?? null,row.clockBinding?.started_at ?? null,row.clockBinding?.lifetime_origin ?? null]);
            return true;
        }, guard, [c.builder]);
    }

    async replaceWithReceipt(expectedVersion: number, expectedHash: string, row: WorkRow, receipt: WorkActionReceipt, guard?: () => boolean): Promise<boolean> {
        const c = row.card;
        return this.withReceipt(row, receipt, async conn => {
            const [res] = await conn.execute<ResultSetHeader>(`UPDATE works SET stage = ?, version = ?, card_json = ?, card_hash = ?, updated_tick = ?
                WHERE grid_name = BINARY ? AND work_id = BINARY ? AND version = ? AND card_hash = BINARY ?`,
                [c.stage, c.version, row.json, row.hash, c.updated_tick, c.grid, c.work_id, expectedVersion, expectedHash]);
            return res.affectedRows === 1;
        }, guard);
    }

    async readReceipt(gridName: string, civicDid: string, key: string): Promise<WorkActionReceipt | null> {
        const [rows] = await this.pool.execute<RowDataPacket[]>('SELECT receipt_json FROM work_action_receipts WHERE grid_name = BINARY ? AND civic_did = BINARY ? AND operation_key = BINARY ?', [gridName,civicDid,key]);
        if (!rows[0]) return null;
        const receipt = JSON.parse(String(rows[0].receipt_json)) as WorkActionReceipt;
        if (receipt.civic_did !== civicDid || receipt.operation_key !== key || receipt.work?.grid !== gridName || receipt.work?.work_id !== receipt.work_id ||
            receipt.work?.version !== receipt.result_version || workRow(receipt.work).hash !== receipt.result_work_sha256) throw new Error('work_receipt_corrupt');
        return receipt;
    }

    async list(gridName: string, opts: WorkListOptions): Promise<WorkRow[]> {
        const where = ['grid_name = ?'];
        const params: Array<string | number> = [gridName];
        if (opts.stage !== undefined) { where.push('stage = ?'); params.push(opts.stage); }
        if (opts.owner !== undefined) { where.push('owner_civic_did = ?'); params.push(opts.owner); }
        if (opts.builder !== undefined) { where.push('builder_civic_did = ?'); params.push(opts.builder); }
        if (opts.notBuilder !== undefined) { where.push('builder_civic_did <> ?'); params.push(opts.notBuilder); }
        params.push(opts.limit);
        const [rows] = await this.pool.query<StoredRow[]>(
            `SELECT card_json, card_hash FROM works WHERE ${where.join(' AND ')} ORDER BY updated_tick DESC, work_id ASC LIMIT ?`,
            params,
        );
        return rows.map(toRow);
    }
}
