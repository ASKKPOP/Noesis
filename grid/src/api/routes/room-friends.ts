import { createHash, randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { Pool, PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';

import type { GridServices } from '../server.js';
import { CREW_BUILT_GRID } from '../../civic/founding-law.js';
import { getSharedPilotRoom, lockActiveNous } from '../../civic-presence/room-visit.js';
import {
    friendRole, FRIEND_OFFER_MS, nextFriendState, parseFriendCommand, projectFriend, type Friendship,
} from '../../civic-presence/room-friends.js';
import { CIVIC_DID_RE, NOUS_ACTOR_DID_RE } from '../../util/id-patterns.js';

interface FriendRow extends RowDataPacket, Omit<Friendship, 'offered_by_lower'> {
    offered_by_lower: number;
    receipt_hash: string | null;
}

function friendship(row: FriendRow): Friendship {
    return { ...row, offered_by_lower: row.offered_by_lower === 1 };
}

async function list(pool: Pool, grid: string, caller: string) {
    const [rows] = await pool.execute<FriendRow[]>(
        `SELECT id, version, lower_did, upper_did, offered_by_lower, state, expires_at_ms
           FROM room_pilot_friends WHERE grid_name = ? AND (lower_did = ? OR upper_did = ?)
          ORDER BY updated_at_ms DESC, id`,
        [grid, caller, caller],
    );
    const now = Date.now();
    return { friendships: rows.flatMap(row => projectFriend(friendship(row), caller, grid, now) ?? []) };
}

async function transaction<T>(pool: Pool, operation: (conn: PoolConnection) => Promise<T>): Promise<T> {
    const conn = await pool.getConnection();
    try {
        await conn.beginTransaction();
        const result = await operation(conn);
        await conn.commit();
        return result;
    } catch (error) {
        await conn.rollback();
        throw error;
    } finally {
        conn.release();
    }
}

function receiptHash(overlap: { firstReceiptId: string; secondReceiptId: string }): string {
    return createHash('sha256').update(JSON.stringify([overlap.firstReceiptId, overlap.secondReceiptId])).digest('hex');
}

async function offer(conn: PoolConnection, services: GridServices, caller: string, peer: string): Promise<boolean> {
    const grid = services.gridName;
    const [lower, upper] = caller < peer ? [caller, peer] : [peer, caller];
    // The shared room check locks both members in canonical order throughout this transaction.
    const overlap = await getSharedPilotRoom(conn, services, lower, upper);
    if (!overlap) return false;
    const [rows] = await conn.execute<FriendRow[]>(
        `SELECT id FROM room_pilot_friends WHERE grid_name = ? AND lower_did = ? AND upper_did = ? FOR UPDATE`,
        [grid, lower, upper],
    );
    // Retain earlier consent decisions. Delayed or crossed offers cannot reopen this pair.
    if (rows.length > 0) return true;
    const now = Date.now();
    await conn.execute(
        `INSERT INTO room_pilot_friends
            (grid_name, id, lower_did, upper_did, offered_by_lower, receipt_hash, updated_at_ms, expires_at_ms, state, version)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'offered', 1)`,
        [grid, randomUUID(), lower, upper, caller === lower, receiptHash(overlap), now, now + FRIEND_OFFER_MS],
    );
    return true;
}

export function registerRoomFriendsRoute(app: FastifyInstance, services: GridServices): void {
    app.post('/api/v1/civic/room-friends', async (req, reply) => {
        reply.header('Cache-Control', 'no-store');
        const caller = req.didContext?.did;
        if (req.didContext?.tier !== 'civic_member' || !caller || caller.length > 255 || !CIVIC_DID_RE.test(caller)) {
            return reply.code(401).send({ error: 'membership_required' });
        }
        const { gridName: grid, pool, civicDidStore: store } = services;
        if (grid !== CREW_BUILT_GRID || !pool || !store) return reply.code(503).send({ error: 'pilot_unavailable' });
        const civic = await store.get(grid, caller);
        if (!civic || civic.status !== 'active' || civic.frozen || !NOUS_ACTOR_DID_RE.test(civic.existenceDid)) {
            return reply.code(403).send({ error: 'active_nous_required' });
        }
        const cmd = parseFriendCommand(req.body);
        if (!cmd) return reply.code(400).send({ error: 'invalid_friend_command' });
        if (cmd.action === 'list') return list(pool, grid, caller);
        if (cmd.action === 'offer') {
            if (cmd.peer === caller) return reply.code(400).send({ error: 'other_nous_required' });
            const sent = await transaction(pool, conn => offer(conn, services, caller, cmd.peer));
            if (!sent) return reply.code(409).send({ error: 'shared_room_required' });
            return list(pool, grid, caller);
        }

        const [rows] = await pool.execute<FriendRow[]>(
            `SELECT id, version, lower_did, upper_did, offered_by_lower, state, expires_at_ms,
                    receipt_hash FROM room_pilot_friends
              WHERE grid_name = ? AND id = ? AND (lower_did = ? OR upper_did = ?)`,
            [grid, cmd.id, caller, caller],
        );
        const row = rows[0];
        if (!row) return reply.code(404).send({ error: 'unknown_friendship' });
        const role = friendRole(friendship(row), caller);
        const changed = await transaction(pool, async conn => {
            let sameReceipts = false;
            if (cmd.action === 'accept') {
                const overlap = await getSharedPilotRoom(conn, services, row.lower_did, row.upper_did);
                sameReceipts = !!overlap && receiptHash(overlap) === row.receipt_hash;
            } else if (!(await lockActiveNous(conn, grid, caller))) {
                return false;
            }
            const now = Date.now();
            const fresh = (row.expires_at_ms ?? 0) > now;
            const next = nextFriendState(row.state, cmd.action, role, sameReceipts,
                row.version === cmd.version, fresh);
            if (next === null) return false;

            const [result] = await conn.execute<ResultSetHeader>(
                `UPDATE room_pilot_friends SET state = ?, version = version + 1, updated_at_ms = ?,
                    receipt_hash = NULL, expires_at_ms = NULL
                  WHERE grid_name = ? AND id = ? AND version = ?`,
                [next, now, grid, cmd.id, cmd.version],
            );
            return result.affectedRows === 1;
        });
        if (!changed) return reply.code(409).send({ error: 'friendship_conflict' });
        return list(pool, grid, caller);
    });
}
