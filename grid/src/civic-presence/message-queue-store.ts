import type { Pool, RowDataPacket, ResultSetHeader } from 'mysql2/promise';
import type { QueuedMessage } from './types.js';
import { QUEUE_DEPTH_MAX } from './types.js';

interface MessageRow extends RowDataPacket {
    id: number;
    grid_name: string;
    recipient_civic_did: string;
    sender_civic_did: string;
    message_json: string | object;
    sent_at_tick: number;
    sent_at: Date;
    status: 'pending' | 'delivered';
}

function rowToMessage(row: MessageRow): QueuedMessage {
    return {
        id: row.id,
        gridName: row.grid_name,
        recipientCivicDid: row.recipient_civic_did,
        senderCivicDid: row.sender_civic_did,
        messageJson: typeof row.message_json === 'string'
            ? JSON.parse(row.message_json)
            : row.message_json,
        sentAtTick: row.sent_at_tick,
        sentAt: row.sent_at,
        status: row.status,
    };
}

/**
 * Per-(Pool, gridName, recipientCivicDid) async mutex so concurrent in-process enqueue
 * bursts serialize cleanly on both real mysql2 pools and mock test pools (P-CIVICMSG-01).
 */
const recipientEnqueueLocks = new WeakMap<object, Map<string, Promise<void>>>();

async function withRecipientEnqueueLock<T>(
    pool: Pool,
    gridName: string,
    recipientCivicDid: string,
    fn: () => Promise<T>,
): Promise<T> {
    let byKey = recipientEnqueueLocks.get(pool);
    if (!byKey) {
        byKey = new Map<string, Promise<void>>();
        recipientEnqueueLocks.set(pool, byKey);
    }
    const key = `${gridName}\0${recipientCivicDid}`;
    const prev = byKey.get(key) ?? Promise.resolve();
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const tail = prev.then(() => gate);
    byKey.set(key, tail);
    await prev;
    try {
        return await fn();
    } finally {
        release();
        if (byKey.get(key) === tail) {
            byKey.delete(key);
        }
    }
}

export class MessageQueueStore {
    constructor(
        private readonly pool: Pool,
        private readonly maxDepth: number = QUEUE_DEPTH_MAX,
        private readonly lifetimeTick?: () => number,
    ) {}

    /**
     * Returns the inserted row id, or null if queue depth cap (T-41-02 / P-CIVICMSG-01) hit.
     * Serializes per (gridName, recipientCivicDid) and, when `pool.getConnection` is available,
     * locks the recipient's `civic_did_registry` row `FOR UPDATE` inside a transaction so
     * concurrent multi-worker bursts never exceed `maxDepth`.
     */
    async enqueue(
        gridName: string,
        recipientCivicDid: string,
        senderCivicDid: string,
        messageJson: unknown,
        sentAtTick: number,
        verifiedPeer = false,
    ): Promise<number | null> {
        const peerTick = verifiedPeer ? this.lifetimeTick?.() : undefined;
        const tracked = peerTick !== undefined;
        const sql = `INSERT INTO civic_message_queue
            (grid_name, recipient_civic_did, sender_civic_did, message_json, sent_at_tick${tracked ? ", peer_sent_lifetime_tick" : ""})
            VALUES (?, ?, ?, ?, ?${tracked ? ", ?" : ""})`;
        const values = [gridName, recipientCivicDid, senderCivicDid, JSON.stringify(messageJson), sentAtTick, ...(tracked ? [peerTick] : [])];
        return withRecipientEnqueueLock(this.pool, gridName, recipientCivicDid, async () => {
            const hasGetConn = typeof (this.pool as { getConnection?: unknown }).getConnection === 'function';
            if (hasGetConn) {
                const conn = await this.pool.getConnection();
                try {
                    await conn.beginTransaction();
                    await conn.query(
                        `SELECT civic_did FROM civic_did_registry WHERE grid_name = ? AND civic_did = ? FOR UPDATE`,
                        [gridName, recipientCivicDid],
                    );
                    const [rows] = await conn.query<RowDataPacket[]>(
                        `SELECT COUNT(*) AS n FROM civic_message_queue
                         WHERE grid_name = ? AND recipient_civic_did = ? AND status='pending'`,
                        [gridName, recipientCivicDid],
                    );
                    const depth = Number(rows[0]?.n ?? 0);
                    if (depth >= this.maxDepth) {
                        await conn.rollback();
                        return null;
                    }
                    const [result] = await conn.query<ResultSetHeader>(
                        sql, values,
                    );
                    await conn.commit();
                    return result.insertId;
                } catch (err) {
                    try { await conn.rollback(); } catch { /* preserve original error */ }
                    throw err;
                } finally {
                    conn.release();
                }
            }

            // Lightweight mock-pool fallback (serialized via withRecipientEnqueueLock).
            const depth = await this.depth(gridName, recipientCivicDid);
            if (depth >= this.maxDepth) return null;
            const [result] = await this.pool.query<ResultSetHeader>(
                sql, values,
            );
            return result.insertId;
        });
    }

    /** Pending message count for the recipient (used by depth-cap + Steward Console). */
    async depth(gridName: string, recipientCivicDid: string): Promise<number> {
        const [rows] = await this.pool.query<RowDataPacket[]>(
            `SELECT COUNT(*) AS n FROM civic_message_queue
             WHERE grid_name = ? AND recipient_civic_did = ? AND status='pending'`,
            [gridName, recipientCivicDid],
        );
        return Number(rows[0]?.n ?? 0);
    }

    /**
     * Inbox endpoint backing query — pending messages for caller Civic-DID, oldest
     * first. `limit` (when given) caps how many rows come back.
     */
    async listPending(
        gridName: string,
        recipientCivicDid: string,
        sinceTick: number | undefined,
        limit?: number,
    ): Promise<QueuedMessage[]> {
        const sinceClause = sinceTick !== undefined ? ' AND sent_at_tick >= ?' : '';
        const limitClause = limit !== undefined ? ' LIMIT ?' : '';
        const params: (string | number)[] = sinceTick !== undefined
            ? [gridName, recipientCivicDid, sinceTick]
            : [gridName, recipientCivicDid];
        if (limit !== undefined) params.push(limit);
        const [rows] = await this.pool.query<MessageRow[]>(
            `SELECT id, grid_name, recipient_civic_did, sender_civic_did, message_json,
                    sent_at_tick, sent_at, status
             FROM civic_message_queue
             WHERE grid_name = ? AND recipient_civic_did = ? AND status='pending'${sinceClause}
             ORDER BY sent_at_tick ASC, id ASC${limitClause}`,
            params,
        );
        return rows.map(rowToMessage);
    }

    /**
     * Batch mark delivered. recipientCivicDid REQUIRED — prevents cross-DID ack (T-41-05).
     * Returns count of rows updated: a row counts only if it was still pending and is
     * addressed to this recipient, so a message can be claimed once (P-DM-01, P-DM-02).
     * The stored message is emptied in the same statement — the Grid keeps the text of a
     * message only until the recipient has claimed it (P-DM-05).
     */
    async markDelivered(
        gridName: string,
        recipientCivicDid: string,
        messageIds: number[],
    ): Promise<number> {
        if (messageIds.length === 0) return 0;
        const placeholders = messageIds.map(() => '?').join(',');
        const ackTick = this.lifetimeTick?.();
        const [result] = await this.pool.query<ResultSetHeader>(
            `UPDATE civic_message_queue
             SET status='delivered', message_json='{}'${ackTick === undefined ? '' : ', peer_ack_lifetime_tick = CASE WHEN peer_sent_lifetime_tick IS NOT NULL THEN ? ELSE NULL END'}
             WHERE grid_name = ? AND recipient_civic_did = ?
               AND status='pending' AND id IN (${placeholders})`,
            [...(ackTick === undefined ? [] : [ackTick]), gridName, recipientCivicDid, ...messageIds],
        );
        return result.affectedRows;
    }

    /**
     * Steward Console / Grid Manager — depth per recipient. Returns map of
     * civic_did → pending_count for the entire grid.
     */
    async depthByRecipient(gridName: string): Promise<Record<string, number>> {
        const [rows] = await this.pool.query<RowDataPacket[]>(
            `SELECT recipient_civic_did, COUNT(*) AS n
             FROM civic_message_queue
             WHERE grid_name = ? AND status='pending'
             GROUP BY recipient_civic_did`,
            [gridName],
        );
        const out: Record<string, number> = {};
        for (const row of rows) {
            out[row.recipient_civic_did as string] = Number(row.n);
        }
        return out;
    }
}
