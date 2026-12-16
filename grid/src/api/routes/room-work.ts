import { createHash, randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { Pool, PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';

import type { GridServices } from '../server.js';
import { getSharedPilotRoom } from '../../civic-presence/room-visit.js';
import {
    nextRoomWorkState, parseRoomWorkCommand, ROOM_WORK_KIND, ROOM_WORK_ROOM, type RoomWorkState,
} from '../../civic-presence/room-work.js';
import { CIVIC_DID_RE, NOUS_ACTOR_DID_RE } from '../../util/id-patterns.js';

const WORK_TTL_MS = 15 * 60_000;

interface RoomWorkRow extends RowDataPacket {
    id: string;
    proposer_did: string;
    peer_did: string;
    state: RoomWorkState;
    version: number;
    expires_at_ms: number;
    proposer_receipt_id: string;
    peer_receipt_id: string;
    scope_hash: string;
}

function project(row: RoomWorkRow, caller: string) {
    const sent = row.proposer_did === caller;
    return {
        id: row.id,
        version: row.version,
        room: ROOM_WORK_ROOM,
        scope_hash: row.scope_hash,
        expires_at_ms: row.expires_at_ms,
        kind: ROOM_WORK_KIND,
        peer: sent ? row.peer_did : row.proposer_did,
        state: row.state,
        direction: sent ? 'sent' : 'received',
        ...(row.state === 'verified' ? { verified: { room: ROOM_WORK_ROOM, arrival_count: 2 } } : {}),
    };
}

async function list(pool: Pool, grid: string, caller: string) {
    const [rows] = await pool.query<RoomWorkRow[]>(
        `SELECT id, proposer_did, peer_did, state, version, scope_hash, expires_at_ms
           FROM room_pilot_work WHERE grid_name = ? AND (proposer_did = ? OR peer_did = ?)
          ORDER BY created_at_ms DESC, id LIMIT 50`,
        [grid, caller, caller],
    );
    return { works: rows.map(row => project(row, caller)) };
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

export function registerRoomWorkRoute(app: FastifyInstance, services: GridServices): void {
    app.post('/api/v1/civic/room-work', async (req, reply) => {
        reply.header('Cache-Control', 'no-store');
        const caller = req.didContext?.did;
        if (req.didContext?.tier !== 'civic_member' || !caller || !CIVIC_DID_RE.test(caller)) {
            return reply.code(401).send({ error: 'membership_required' });
        }
        const grid = services.gridName;
        const pool = services.pool;
        const store = services.civicDidStore;
        if (grid !== 'genesis' || !pool || !store) return reply.code(503).send({ error: 'pilot_unavailable' });
        const civic = await store.get(grid, caller);
        if (!civic || civic.status !== 'active' || civic.frozen || !NOUS_ACTOR_DID_RE.test(civic.existenceDid)) {
            return reply.code(403).send({ error: 'active_nous_required' });
        }
        const cmd = parseRoomWorkCommand(req.body);
        if (!cmd) return reply.code(400).send({ error: 'invalid_room_work_command' });
        if (cmd.action === 'list') return list(pool, grid, caller);

        if (cmd.action === 'offer') {
            if (cmd.peer === caller) return reply.code(400).send({ error: 'other_nous_required' });
            const offered = await transaction(pool, async conn => {
                const overlap = await getSharedPilotRoom(conn, services, caller, cmd.peer);
                if (!overlap) return false;
                const now = Date.now();
                const scope = [ROOM_WORK_KIND, grid, ROOM_WORK_ROOM, caller, cmd.peer,
                    overlap.firstReceiptId, overlap.secondReceiptId, now + WORK_TTL_MS, 'participants_only'];
                const scopeHash = createHash('sha256').update(JSON.stringify(scope)).digest('hex');
                // One fixed scope for each directed pair in this pilot. Duplicate requests return the existing consent.
                await conn.query(`INSERT INTO room_pilot_work
                    (grid_name, id, proposer_did, peer_did, proposer_receipt_id, peer_receipt_id,
                     scope_hash, state, version, created_at_ms, expires_at_ms)
                    VALUES (?, ?, ?, ?, ?, ?, ?, 'offered', 1, ?, ?)
                    ON DUPLICATE KEY UPDATE version = version`,
                [grid, randomUUID(), caller, cmd.peer, overlap.firstReceiptId, overlap.secondReceiptId,
                    scopeHash, now, now + WORK_TTL_MS]);
                return true;
            });
            if (!offered) return reply.code(409).send({ error: 'shared_room_required' });
            return list(pool, grid, caller);
        }

        const [rows] = await pool.query<RoomWorkRow[]>(
            `SELECT id, state, version, proposer_did, peer_did, proposer_receipt_id, peer_receipt_id, expires_at_ms
               FROM room_pilot_work
              WHERE grid_name = ? AND id = ? AND (proposer_did = ? OR peer_did = ?)`,
            [grid, cmd.id, caller, caller],
        );
        const row = rows[0];
        if (!row) return reply.code(404).send({ error: 'unknown_room_work' });
        const actor = caller === row.proposer_did ? 'proposer' : 'peer';
        const changed = await transaction(pool, async conn => {
            const needsSharedRoom = cmd.action === 'accept' || cmd.action === 'verify';
            const overlap = needsSharedRoom
                ? await getSharedPilotRoom(conn, services, row.proposer_did, row.peer_did)
                : null;
            const sameReceipts = overlap?.firstReceiptId === row.proposer_receipt_id
                && overlap?.secondReceiptId === row.peer_receipt_id;
            const next = nextRoomWorkState(
                row.state, cmd.action, actor, sameReceipts, row.version === cmd.version, Date.now() < row.expires_at_ms,
            );
            if (next === null) return false;

            const [result] = await conn.query<ResultSetHeader>(
                `UPDATE room_pilot_work
                    SET state = ?, version = version + 1
                  WHERE grid_name = ? AND id = ? AND version = ?`,
                [next, grid, row.id, cmd.version],
            );
            return result.affectedRows === 1;
        });

        if (!changed) return reply.code(409).send({ error: 'room_work_conflict' });
        return list(pool, grid, caller);
    });
}
