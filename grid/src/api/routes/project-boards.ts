import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import type { GridServices } from '../server.js';
import { COOKIE_NAME, verifySession } from '../portal/auth.js';
import { HUMAN_DID_RE, NOUS_EXISTENCE_DID_RE } from '../../util/id-patterns.js';
import { changeSchedule, lockSchedule } from '../../project-schedule.js';
import { type Board, canRead, changeReaders, makeRevision, parseSave } from '../../project-boards.js';

// A claim alone is self-service. A private board needs the approved sponsor, a live
// pairing and the registered Brain key. Recheck all three on every Brain read.
async function pairs(db: PoolConnection, grid: string, did: string, brain: boolean) {
    const [rows] = await db.execute<RowDataPacket[]>(`
        SELECT DISTINCT r.registrant_did AS ownerDid, r.nous_did AS nousDid
        FROM nous_registrations r
        JOIN nous_sponsors s ON s.grid_name = r.target_grid AND BINARY s.human_did = r.registrant_did
            AND BINARY s.nous_did = r.nous_did
        JOIN civic_did_registry c ON c.grid_name = r.target_grid AND BINARY c.existence_did = r.nous_did
            AND c.status = 'active' AND c.frozen = 0
        JOIN brain_tokens t ON t.grid_name = r.target_grid AND BINARY t.brain_did = r.nous_did
            AND t.revoked = 0 AND BINARY t.operator_did = r.registrant_did
            AND BINARY JSON_UNQUOTE(JSON_EXTRACT(t.public_key_jwk, '$.x')) = r.brain_key_x
        JOIN human_users h ON h.grid_name = r.target_grid AND BINARY h.did = r.registrant_did
            AND h.banned = 0 AND h.frozen = 0
        WHERE r.target_grid = ? AND r.status = 'approved' AND r.nous_type = 'A'
            AND BINARY ${brain ? 'r.nous_did' : 'r.registrant_did'} = ?`, [grid, did]);
    return rows.filter(row => NOUS_EXISTENCE_DID_RE.test(row.nousDid));
}

async function activeHuman(db: PoolConnection, grid: string, did: string): Promise<boolean> {
    const [rows] = await db.execute<RowDataPacket[]>(
        'SELECT did FROM human_users WHERE grid_name = ? AND did = ? AND frozen = 0 AND banned = 0', [grid, did]);
    return rows[0]?.did === did;
}

function summary({ id, ownerDid, nousDid, revisionId, savedAt }: Board, did: string) {
    return { id, owner: ownerDid === did, nousDid, revisionId, savedAt };
}

export function registerProjectBoardRoutes(app: FastifyInstance, services: GridServices): void {
    const grid = services.gridName;
    const portal = '/api/v1/portal/project-boards';
    const schedulePath = portal + '/:id/schedule';
    const brainPath = '/api/v1/project-boards';

    async function handle(req: FastifyRequest, reply: FastifyReply) {
        reply.header('Cache-Control', 'private, no-store');
        const fail = (status: number, error: string) => reply.code(status).send({ error });
        const brain = req.routeOptions.url?.startsWith(brainPath) === true;
        const ctx = req.didContext;
        const did = brain ? ctx?.operatorDid : ctx?.did;
        if (!did || (brain ? ctx?.tier !== 'civic_member' || !NOUS_EXISTENCE_DID_RE.test(did) || !services.civicDidStore
            : ctx?.tier !== 'human_visitor' || !HUMAN_DID_RE.test(did))) return fail(401, 'not_authenticated');
        if (!brain) {
            const session = await verifySession(req.cookies[COOKIE_NAME]).catch(() => null);
            if (session?.payload.did !== did || session.payload.grid_name !== grid) return fail(401, 'not_authenticated');
        }
        if (!services.pool) return fail(503, 'db_unavailable');
        const db = await services.pool.getConnection().catch(() => null);
        if (!db) return fail(503, 'db_unavailable');
        let committed = false;
        try {
            await db.beginTransaction();
            if (!brain && !await activeHuman(db, grid, did)) return fail(403, 'inactive_account');
            const { id } = req.params as { id?: string };
            if (req.method === 'GET' || req.method === 'HEAD') {
                const verified = await pairs(db, grid, did, brain);
                const [rows] = await db.execute<(Board & RowDataPacket)[]>(
                    `SELECT id, ownerDid, nousDid, readers, revisionId, savedAt FROM project_boards
                     WHERE grid_name = ? AND ${id !== undefined ? 'id = ?' : brain
                        ? 'nousDid = ?' : '(ownerDid = ? OR JSON_CONTAINS(readers, JSON_QUOTE(?)))'}
                     ORDER BY savedAt DESC`, id !== undefined ? [grid, id] : brain ? [grid, did] : [grid, did, did]);
                const visible = rows.filter(b => canRead(b, did, brain && verified.some(p => p.ownerDid === b.ownerDid)));
                if (id === undefined) return {
                    boards: visible.map(b => summary(b, did)), nous: brain ? [] : verified.map(r => r.nousDid),
                };
                const board = visible[0];
                if (!board) return fail(404, 'board_not_found');
                const [history] = await db.execute<RowDataPacket[]>(
                    'SELECT revision FROM project_board_revisions WHERE grid_name = ? AND board_id = ? ORDER BY seq DESC',
                    [grid, id]);
                const [rowsDue] = await db.execute<RowDataPacket[]>(
                    'SELECT nextRun, lastRun, result FROM project_board_schedules WHERE grid_name = ? AND board_id = ?',
                    [grid, id]);
                const { nextRun = null, lastRun = null, result = null } = rowsDue[0] ?? {};
                return { schedule: { enabled: nextRun !== null, nextRun, lastRun, result },
                    board: summary(board, did), revisions: history.map(row => JSON.parse(row.revision)),
                    readers: board.ownerDid === did ? board.readers : [] };
            }

            const save = id === undefined ? parseSave(req.body) : null;
            if (id === undefined && !save) return fail(400, 'invalid_input');
            const boardId = id ?? save?.id ?? randomUUID();
            let board: Board | null = null;
            if (id !== undefined || save?.id !== undefined) {
                const [rows] = await db.execute<(Board & RowDataPacket)[]>(
                    'SELECT * FROM project_boards WHERE grid_name = ? AND id = ? FOR UPDATE', [grid, boardId]);
                board = rows[0];
                if (!board || board.ownerDid !== did) return fail(404, 'board_not_found');
            }
            if (board && req.routeOptions.url === schedulePath) {
                const body = req.body as { enabled?: unknown; revisionId?: unknown } | null;
                if (typeof body?.enabled !== 'boolean' || typeof body.revisionId !== 'string')
                    return fail(400, 'invalid_schedule');
                const { active, nextRun } = await lockSchedule(db, grid, boardId, board.ownerDid);
                const change = changeSchedule(nextRun, board,
                    { did, active, revisionId: body.revisionId, enabled: body.enabled }, Date.now());
                if (typeof change === 'string')
                    return fail(change === 'stale_parent' ? 409 : change === 'inactive_account' ? 403 : 404, change);
                const next = change.nextRun;
                await db.execute(`
                    INSERT INTO project_board_schedules (grid_name, board_id, nextRun) VALUES (?, ?, ?)
                    ON DUPLICATE KEY UPDATE nextRun = ?`, [grid, boardId, next, next]);
                await db.commit();
                committed = true;
                return { ok: true };
            }
            if (!save) {
                const reader = req.body as { did?: unknown; grant?: unknown } | null;
                if (!board || typeof reader?.did !== 'string' || reader.did.length > 255 || typeof reader.grant !== 'boolean')
                    return fail(400, 'invalid_reader');
                const readers = changeReaders(board, did, reader.did, reader.grant);
                if (!readers || (reader.grant && !await activeHuman(db, grid, reader.did))) return fail(400, 'invalid_reader');
                await db.execute('UPDATE project_boards SET readers = ? WHERE grid_name = ? AND id = ?',
                    [JSON.stringify(readers), grid, boardId]);
                await db.commit();
                committed = true;
                return { ok: true };
            }

            if (save.nousDid && !(await pairs(db, grid, did, false)).some(p => p.nousDid === save.nousDid))
                return fail(403, 'not_your_nous');
            const revision = makeRevision(board, did, save);
            if (typeof revision === 'string') return fail(revision === 'stale_parent' ? 409 : 404, revision);
            const { revisionId, savedAt } = revision;
            if (board) {
                await db.execute('UPDATE project_boards SET revisionId = ?, savedAt = ? WHERE grid_name = ? AND id = ?',
                    [revisionId, savedAt, grid, boardId]);
            } else {
                await db.execute(`INSERT INTO project_boards (grid_name, id, ownerDid, nousDid, readers, revisionId, savedAt)
                    VALUES (?, ?, ?, ?, JSON_ARRAY(), ?, ?)`, [grid, boardId, did, save.nousDid, revisionId, savedAt]);
            }
            await db.execute('INSERT INTO project_board_revisions (grid_name, board_id, revision) VALUES (?, ?, ?)',
                [grid, boardId, JSON.stringify(revision)]);
            await db.commit();
            committed = true;
            return { id: boardId, revisionId };
        } catch {
            return fail(503, 'db_unavailable');
        } finally {
            try {
                if (!committed) await db.rollback();
                db.release();
            } catch {
                db.destroy();
            }
        }
    }

    app.get(portal, handle);
    app.get(portal + '/:id', handle);
    app.post(portal, handle);
    app.post(portal + '/:id/readers', handle);
    app.post(schedulePath, handle);
    app.get(brainPath, handle);
    app.get(brainPath + '/:id', handle);
}
