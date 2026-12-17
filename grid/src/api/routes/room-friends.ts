import { createHash, randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { Pool, PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';

import { referenceEntry } from '../../library/genesis-reference.js';
import type { GridServices } from '../server.js';
import { CREW_BUILT_GRID } from '../../civic/founding-law.js';
import { getSharedPilotRoom, lockActiveNous } from '../../civic-presence/room-visit.js';
import {
    referenceOffers, friendRole, FRIEND_OFFER_MS, nextFriendState, parseFriendCommand, projectFriend, roomGreetingDecision,
    type Friendship, type GreetingCommand, type RoomGreeting,
} from '../../civic-presence/room-friends.js';
import { CIVIC_DID_RE, NOUS_ACTOR_DID_RE } from '../../util/id-patterns.js';

interface FriendRow extends RowDataPacket, Omit<Friendship, 'offered_by_lower'> {
    offered_by_lower: number;
    receipt_hash: string | null;
    greeting_id: string | null;
    greeting_receipt_hash: string | null;
    greeting_by_lower: number | null;
    greeting_ack: number;
    current_lower_receipt?: string;
    current_upper_receipt?: string;
}

function friendship(row: FriendRow): Friendship {
    return { ...row, offered_by_lower: row.offered_by_lower === 1 };
}

function roomGreeting(row: FriendRow): RoomGreeting | null {
    return row.greeting_id && row.greeting_receipt_hash && row.greeting_by_lower !== null ? {
        id: row.greeting_id, visitHash: row.greeting_receipt_hash,
        fromLower: Number(row.greeting_by_lower) === 1, acknowledged: Number(row.greeting_ack) === 1,
    } : null;
}

async function list(pool: Pool, grid: string, caller: string) {
    const [rows] = await pool.execute<FriendRow[]>(
        `SELECT f.id, f.version, f.lower_did, f.upper_did, f.offered_by_lower, f.state, f.expires_at_ms,
                f.greeting_id, f.greeting_receipt_hash, f.greeting_by_lower, f.greeting_ack,
                l.receipt_id AS current_lower_receipt, h.receipt_id AS current_upper_receipt
           FROM room_pilot_friends f
      LEFT JOIN pilot_room_visits l ON l.grid_name = f.grid_name AND l.civic_did = f.lower_did
                AND l.sharing_active = 1 AND l.expires_at_ms > ?
      LEFT JOIN pilot_room_visits h ON h.grid_name = f.grid_name AND h.civic_did = f.upper_did
                AND h.sharing_active = 1 AND h.expires_at_ms > ?
          WHERE f.grid_name = ? AND (f.lower_did = ? OR f.upper_did = ?)
          ORDER BY f.updated_at_ms DESC, f.id`,
        [Date.now(), Date.now(), grid, caller, caller],
    );
    const now = Date.now();
    return { friendships: rows.flatMap(row => {
        const entry = projectFriend(friendship(row), caller, grid, now);
        if (!entry) return [];
        const greeting = roomGreeting(row);
        if (entry.state !== 'friends' || !greeting || !row.current_lower_receipt || !row.current_upper_receipt
            || greeting.visitHash !== receiptHash({ firstReceiptId: row.current_lower_receipt, secondReceiptId: row.current_upper_receipt })) {
            return [entry];
        }
        return [{ ...entry, greeting: {
            id: greeting.id,
            direction: greeting.fromLower === (caller === row.lower_did) ? 'sent' : 'received',
            state: greeting.acknowledged ? 'acknowledged' : 'offered',
        } }];
    }) };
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
    // Preserve every existing pair and its consent decision across retries or crossed offers.
    const now = Date.now();
    await conn.execute(
        `INSERT INTO room_pilot_friends
            (grid_name, id, lower_did, upper_did, offered_by_lower, receipt_hash, updated_at_ms, expires_at_ms, state, version)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'offered', 1)
         ON DUPLICATE KEY UPDATE id = id`,
        [grid, randomUUID(), lower, upper, caller === lower, receiptHash(overlap), now, now + FRIEND_OFFER_MS],
    );
    return true;
}

async function sharedFriend(conn: PoolConnection, services: GridServices, row: FriendRow) {
    const grid = services.gridName;
    const overlap = await getSharedPilotRoom(conn, services, row.lower_did, row.upper_did);
    if (!overlap) return null;
    const visitHash = receiptHash(overlap);
    const [rows] = await conn.execute<FriendRow[]>(
        `SELECT id, version, lower_did, upper_did, offered_by_lower, state, expires_at_ms,
                greeting_id, greeting_receipt_hash, greeting_by_lower, greeting_ack
           FROM room_pilot_friends WHERE grid_name = ? AND id = ? FOR UPDATE`, [grid, row.id],
    );
    const current = rows[0];
    if (!current || current.lower_did !== row.lower_did || current.upper_did !== row.upper_did) return null;
    return { current, visitHash };
}

async function exchangeGreeting(
    conn: PoolConnection, services: GridServices, row: FriendRow, caller: string, cmd: GreetingCommand,
): Promise<boolean> {
    const grid = services.gridName;
    const shared = await sharedFriend(conn, services, row);
    if (!shared) return false;
    const { current, visitHash } = shared;
    const decision = roomGreetingDecision(friendship(current), roomGreeting(current), caller, cmd, visitHash);
    if (decision === 'reject') return false;
    if (decision === 'keep') return true;
    if (decision === 'offer') {
        await conn.execute(
            `UPDATE room_pilot_friends SET greeting_id = ?, greeting_receipt_hash = ?,
                    greeting_by_lower = ?, greeting_ack = 0 WHERE grid_name = ? AND id = ?`,
            [randomUUID(), visitHash, caller === current.lower_did, grid, row.id],
        );
    } else {
        await conn.execute(
            `UPDATE room_pilot_friends SET greeting_ack = 1 WHERE grid_name = ? AND id = ?`, [grid, row.id],
        );
    }
    return true;
}

export function registerRoomFriendsRoute(app: FastifyInstance, services: GridServices): void {
    const offerReference = referenceOffers();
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
        if (cmd.action === 'exchange_reference') {
            if (!referenceEntry(grid, cmd.entry_id)) return reply.code(404).send({ error: 'unknown_entry' });
            const state = await transaction(pool, async conn => {
                const shared = await sharedFriend(conn, services, row);
                if (!shared) return null;
                return offerReference(friendship(shared.current), roomGreeting(shared.current), caller, cmd, shared.visitHash, Date.now());
            });
            if (!state) return reply.code(409).send({ error: 'reference_conflict' });
            return state === 'waiting' ? { state } : { state, entry_id: cmd.entry_id, greeting_id: cmd.greeting_id };
        }
        if (cmd.action === 'greet' || cmd.action === 'ack_greeting') {
            const changed = await transaction(pool, conn => exchangeGreeting(conn, services, row, caller, cmd));
            if (!changed) return reply.code(409).send({ error: 'greeting_conflict' });
            return list(pool, grid, caller);
        }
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
